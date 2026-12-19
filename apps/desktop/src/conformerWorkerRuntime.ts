/**
 * Conformer generation Web Worker — keeps OpenChemLib's embed + MMFF94 work off
 * the main thread so the canvas never freezes, and streams results in two stages:
 *
 *   request          → { kind: "generate" | "prefetch", id, molfile, originalAtomCount }
 *   stage "started"  → a generate (or Workspace seed refinement) left the queue and its
 *                      synchronous, uninterruptible engine work is running; a client
 *                      that cancels it from here on must terminate the worker.
 *   stage "embedded" → usable conformer (collision-free, parities correct): the UI
 *                      shows the spin overlay NOW.
 *   stage "refined"  → capped MMFF94-minimised coordinates for the same conformer:
 *                      the UI hot-swaps them under the live overlay.
 *   stage "complete" → terminal bookkeeping when no "refined" follows (refinement skipped,
 *                      a queued job cancelled or superseded).
 *
 * Jobs run strictly sequentially (OCL is synchronous); results are LRU-cached by
 * molfile so a prefetch issued when the user selects a molecule makes the actual
 * spin click (and any re-spin) effectively instant.
 */
import {
  ensureOclResources,
  generate3DConformerProgressive as oclGenerate3DConformerProgressive,
  setOclResourcesUrl,
  withOclConformerTrace
} from "@chemdraft/ocl-adapter";
import {
  ensureRdkit,
  generate3DConformerProgressive as rdkitGenerate3DConformerProgressive,
  type RdkitGenerate3DConformerOptions
} from "@chemdraft/rdkit-adapter";
import { handleChemistry3dRequest, type Chemistry3dWorkRequest, type Chemistry3dWorkResponse } from "./chemistry3d/protocol";
import { SPIN3D_EMBED_CANDIDATES } from "./chemistry3d/settings";
import type {
  ChemistryWarning,
  ConformerEngineName,
  ConformerRefineOptions,
  Generate3DConformerOptions,
  Generate3DConformerResult,
  ProgressiveConformerResult
} from "@chemdraft/chemistry-adapter";
import type { Spin3dEnginePreference } from "./spin3dSettings";
import { oclResourcesUrl } from "./oclResources";
import { registerRdkitWasmLoader } from "./rdkitWasmLoader";
import { qualityRefineIterationsFor } from "./spin3dRefineCaps";
import { effectiveRefineForceField, refinementKeyFor, type ConformerWorkRequest, type ConformerWorkResponse } from "./conformerWorkerShared";
import { beginWorkerActivity, profileWorkerActivity } from "./workers/entryEvaluation";
import {
  createSpin3dTraceEvent,
  createSpin3dTraceEventFromOcl,
  startSpin3dTraceSpan
} from "./conformerDebug";

/** Speculative work only: structures above this never prefetch-refine in the
 *  background — the (size-capped) refine runs on demand when actually spun. */
const BACKGROUND_REFINE_MAX_ATOMS = 40;
/** On the OCL engine, structures above this are not prefetch-EMBEDDED either: OCL's embed
 *  is ~45 s and uninterruptible, so a speculative one would block a click. RDKit embeds are
 *  fast and have no such cap. */
const OCL_PREFETCH_MAX_ATOMS = 40;
const CACHE_LIMIT = 6;

interface CacheEntry {
  embedded: Generate3DConformerResult;
  /** Which engine produced this embed. A cached entry is reused only when it satisfies the
   *  engine currently in effect (see cacheEntrySatisfies) so an OCL-fallback embed is never
   *  served as a fresh RDKit one — except a `rdkitFallback` entry, which an RDKit/auto
   *  request reuses (re-running RDKit would just fail again). */
  engine: ConformerEngineName;
  /** The adapter's refinement closure captures this flag at embed time. Never reuse that closure
   * for the opposite interaction mode, even when the input coordinates are identical. */
  ignoreInterfragInteractions?: boolean;
  /** This OCL embed was produced because the RDKit embed FAILED for this molfile (RDKit
   *  ETKDG can't embed some large/flexible structures). Lets an RDKit/auto request reuse it
   *  instead of pointlessly re-failing RDKit and re-running the slow OCL fallback each spin. */
  rdkitFallback?: boolean;
  traceSessionId?: string;
  traceRequestId?: number;
  /** Refined coordinates memoised per refinement mode (see refinementKeyFor). */
  refinedByMode: Map<string, Generate3DConformerResult>;
  /** Re-runnable minimisation from the embedded coordinates (each run starts from the
   *  pristine embed), so different modes/force fields can be derived from the one embed
   *  without re-embedding. Absent only when the embed itself failed. */
  refineFromEmbedded?: (maxIts?: number, options?: ConformerRefineOptions) => Generate3DConformerResult;
  /** Release any engine-held native/WASM resources for this entry. Called on eviction.
   *  (RDKit keeps no long-lived handle, so this is a no-op there; the contract is kept so
   *  an engine that DOES hold handles can free them deterministically.) */
  dispose?: () => void;
}

const cache = new Map<string, CacheEntry>();

function cachePut(molfile: string, entry: CacheEntry): void {
  const existing = cache.get(molfile);
  if (existing && existing !== entry) existing.dispose?.(); // replaced by a different entry
  cache.delete(molfile);
  cache.set(molfile, entry);
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.get(oldest)?.dispose?.(); // free engine-held resources before eviction
    cache.delete(oldest);
    if (pendingRefine?.molfile === oldest) pendingRefine = null; // evicted — nothing left to refine
  }
}

const post = (response: ConformerWorkResponse) =>
  (globalThis as unknown as { postMessage(message: ConformerWorkResponse): void }).postMessage(response);

function traceSessionId(request: Pick<ConformerWorkRequest, "id" | "kind" | "sessionId">): string {
  return request.sessionId ?? `${request.kind}:${request.id}`;
}

function queueDepth(): number {
  return pendingGenerates.length +
    (pendingPrefetch ? 1 : 0) +
    (pendingRefine ? 1 : 0) +
    pendingWarmups.size;
}

/** Human-readable composition for the debugger, so "queue 3" never reads as three
 *  user-blocking jobs when two of them are idle polish/boot work. */
function queueBreakdown(): string {
  const parts: string[] = [];
  if (pendingGenerates.length > 0) parts.push(`${pendingGenerates.length} generate`);
  if (pendingPrefetch) parts.push("1 prefetch");
  if (pendingRefine) parts.push("1 idle refine");
  if (pendingWarmups.size > 0) parts.push(`${pendingWarmups.size} warmup`);
  return parts.length > 0 ? `queue ${queueDepth()} = ${parts.join(" · ")}` : "queue 0";
}

function postTrace(request: ConformerWorkRequest, input: Omit<Parameters<typeof createSpin3dTraceEvent>[0], "sessionId" | "requestId">): void {
  post({
    id: request.id,
    stage: "trace",
    trace: createSpin3dTraceEvent({
      ...input,
      sessionId: traceSessionId(request),
      requestId: request.id,
      path: "worker"
    })
  });
}

function postOclTrace(request: ConformerWorkRequest, event: Parameters<typeof createSpin3dTraceEventFromOcl>[0]): void {
  post({
    id: request.id,
    stage: "trace",
    trace: createSpin3dTraceEventFromOcl(event, {
      sessionId: traceSessionId(request),
      requestId: request.id,
      path: "worker"
    })
  });
}

// Single-consumer scheduler with PRIORITY + COALESCING. OCL/RDKit embeds and minimisations
// are synchronous and uninterruptible once started, so inside the worker the lever is
// ordering: the work the user is actively waiting on (`generate`) must run before any
// speculative work, and speculative work must never pile up behind a click. (From outside,
// the client can still stop a running generate or Workspace seed refinement it no longer
// wants, by terminating this worker after the job's "started"; speculative jobs post no
// "started" and are never stopped that way.)
//
//   • generates  → FIFO queue (usually 0–1 deep), always taken first
//   • prefetch   → only the NEWEST is kept; a burst of selection changes collapses to
//                  one job instead of stacking multi-second embeds ahead of a click
//   • refine     → a SINGLE slot (newest wins): only the most recently prefetched
//                  molecule gets an idle MMFF94 polish. Superseded molecules keep their
//                  refine thunk in the cache and refine on demand if actually spun —
//                  browsing across N molecules must not park N multi-second jobs
//                  (that was the `worker.submit queue 3/4` backlog).
//   • warmup     → coalesced per preference, lowest priority; engine changes keep their job
let running = false;
const pendingGenerates: ConformerWorkRequest[] = [];
let pendingPrefetch: ConformerWorkRequest | null = null;
// molfile with a cached entry awaiting idle refinement, plus the mode to refine it in
let pendingRefine: { molfile: string; options?: Generate3DConformerOptions } | null = null;
const pendingWarmups = new Map<Spin3dEnginePreference, ConformerWorkRequest>();

type WorkItem =
  | { kind: "request"; request: ConformerWorkRequest }
  | { kind: "refine"; molfile: string; options?: Generate3DConformerOptions };

function takeNextWorkItem(): WorkItem | null {
  const generate = pendingGenerates.shift();
  if (generate) return { kind: "request", request: generate };
  if (pendingPrefetch) {
    const prefetch = pendingPrefetch;
    pendingPrefetch = null;
    return { kind: "request", request: prefetch };
  }
  if (pendingRefine !== null) {
    const { molfile: refineMolfile, options: refineOptions } = pendingRefine;
    pendingRefine = null;
    return { kind: "refine", molfile: refineMolfile, options: refineOptions };
  }
  const nextWarmup = pendingWarmups.entries().next().value;
  if (nextWarmup) {
    const [preference, warmup] = nextWarmup;
    pendingWarmups.delete(preference);
    return { kind: "request", request: warmup };
  }
  return null;
}

/**
 * Invoke the requested mode's refinement once from the worker, memoising the result on
 * the entry (per mode). `cap` is the total requested iteration budget for that public call.
 *
 * CRITICAL: OCL's `ForceFieldMMFF94.minimise()` runs to termination in one synchronous,
 * uninterruptible call; the earlier attempt to chunk it left raw/warped aromatics. OCL
 * therefore receives the whole budget once. RDKit may divide the same total budget into
 * a primary pass and at most two focused continuations on its private transient conformer.
 * The worker remains engine-neutral and calls `refineFromEmbedded(cap)` only once.
 *
 *   • cap  — total iteration budget for this mode (request options, else the size default).
 *
 * `preemptible` only governs whether we START: if a user `generate` is already queued we
 * skip and KEEP the embed's refine capability (an on-demand re-spin refines then), rather
 * than block the click behind a minimisation we can't interrupt once begun. The embedded
 * conformer is already on screen, so this stage-2 polish hot-swaps under the live overlay.
 */
async function runRefine(
  entry: CacheEntry,
  request: ConformerWorkRequest,
  options: { preemptible: boolean; stage: string }
): Promise<Generate3DConformerResult | undefined> {
  if ((request.options?.optimize ?? "auto") === "none") return undefined; // Fast — no refine stage
  // A queued background refine may outlive replacement of its embed by the opposite mode.
  // Its closure captured the old flag; never memoize that closure under another flag's key.
  if ((entry.ignoreInterfragInteractions !== false) !== (request.options?.ignoreInterfragInteractions !== false)) return undefined;

  const atomCount = entry.embedded.originalAtomCount;
  const key = refinementKeyFor(request.options, atomCount, entry.engine);
  const cached = entry.refinedByMode.get(key);
  if (cached) return cached; // this mode already refined for this embed

  const refine = entry.refineFromEmbedded;
  if (!refine) return undefined; // embed produced no refinement capability
  if (options.preemptible && pendingGenerates.length > 0) {
    return undefined; // a click is waiting — refine this on demand instead of blocking it
  }

  const cap = request.options?.maxMinimiseIterations ?? qualityRefineIterationsFor(atomCount);
  const forceField = effectiveRefineForceField(request.options, entry.engine);
  const span = startSpin3dTraceSpan({
    sessionId: traceSessionId(request),
    requestId: request.id,
    kind: "worker",
    stage: options.stage,
    path: "worker",
    atomCount
  }, (trace) => post({ id: request.id, stage: "trace", trace }));

  const startedAt = Date.now();
  let status: "converged" | "capped" | "error" = "capped";
  let errorMessage: string | undefined;
  let refined: Generate3DConformerResult | undefined;
  try {
    refined = refine(cap, { forceField });
    entry.refinedByMode.set(key, refined);
    // Use the engine-reported status, not returnCode: OCL sets returnCode but RDKit only
    // reports `status`, so keying on returnCode mislabelled every converged RDKit refine.
    status = refined.forceField?.status === "converged" ? "converged" : "capped";
  } catch (error) {
    status = "error"; // leave the entry at its embedded coords (refinement is cosmetic)
    errorMessage = error instanceof Error ? error.message : String(error);
  }
  const reportedIterations = refined?.forceField?.iterations;
  const iterationSummary = reportedIterations === undefined ? `≤${cap} iters` : `${reportedIterations}/${cap} iters`;
  span.complete({
    message: `${iterationSummary} · ${status} · ${Date.now() - startedAt}ms · ${key}${errorMessage ? ` · ${errorMessage}` : ""}`,
    warningCount: refined?.warnings.length
  });
  return refined;
}

function scheduleBackgroundRefine(molfile: string, options: Generate3DConformerOptions | undefined): void {
  // Newest wins: a superseded molecule keeps its embed (and refine capability) in the
  // cache and refines on demand if the user actually spins it.
  pendingRefine = { molfile, options };
}

async function drain(): Promise<void> {
  if (running) return;
  running = true;
  try {
    let item: WorkItem | null;
    while ((item = takeNextWorkItem()) !== null) {
      const finish = beginWorkerActivity(`worker.scheduler.${item.kind === "refine" ? "background-refine" : item.request.kind}`,
        item.kind === "request" ? { requestId: item.request.id } : undefined);
      try {
        if (item.kind === "refine") {
          const entry = cache.get(item.molfile);
          if (entry) {
            const request: ConformerWorkRequest = {
              kind: "prefetch",
              id: entry.traceRequestId ?? 0,
              sessionId: entry.traceSessionId ?? "background-refine",
              molfile: item.molfile,
              originalAtomCount: entry.embedded.originalAtomCount,
              options: item.options
            };
            await runRefine(entry, request, {
              preemptible: true,
              stage: "worker.background-refine"
            });
          }
        } else if (item.request.kind === "warmup") {
          await runWarmup(item.request);
        } else if (item.request.kind === "refine-workspace-seed") {
          await runRefineWorkspaceSeed(item.request);
        } else {
          await runGenerate(item.request);
        }
      } finally { finish?.(); }
      // Macrotask yield between jobs: message events can't interleave with the
      // synchronous OCL work above, so without this a queued generate posted
      // mid-backlog would wait out every remaining speculative job.
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  } finally {
    running = false;
  }
}

function submit(request: ConformerWorkRequest): void {
  if (request.kind === "cancel") {
    // Drop the job if it is still queued; a running engine call cannot be interrupted (the
    // client terminates the worker for that, after it has seen the job's "started").
    const queuedIndex = pendingGenerates.findIndex((queued) => queued.id === request.id);
    if (queuedIndex >= 0) {
      const [cancelled] = pendingGenerates.splice(queuedIndex, 1);
      // Terminal bookkeeping: the client forgets the id instead of waiting for "started".
      post({ id: cancelled.id, stage: "complete" });
      postTrace(cancelled, {
        kind: "worker",
        stage: "worker.cancelled",
        status: "info",
        atomCount: cancelled.originalAtomCount,
        queueDepth: queueDepth()
      });
    } else if (pendingPrefetch?.id === request.id) {
      pendingPrefetch = null;
    }
    return;
  }
  if (request.kind === "generate") {
    // Coalesce duplicate explicit requests: repeated Spin 3D clicks for the same
    // structure must not stack multi-second engine jobs. The newest request keeps
    // the queue slot (its caller token is the only live one); superseded entries
    // finish immediately with a terminal "complete" so the client forgets them.
    for (let i = pendingGenerates.length - 1; i >= 0; i--) {
      if (pendingGenerates[i].kind === "generate" && pendingGenerates[i].molfile === request.molfile) {
        const [superseded] = pendingGenerates.splice(i, 1);
        post({ id: superseded.id, stage: "complete" });
        postTrace(superseded, {
          kind: "worker",
          stage: "worker.superseded",
          status: "info",
          atomCount: superseded.originalAtomCount,
          queueDepth: queueDepth()
        });
      }
    }
    pendingGenerates.push(request);
  } else if (request.kind === "refine-workspace-seed") {
    pendingGenerates.push(request);
  } else if (request.kind === "prefetch") {
    // Already computed UNDER THE ENGINE this prefetch would use? Nothing to do. A cached
    // embed produced by a DIFFERENT engine (e.g. after the user switched the Engine setting)
    // must NOT short-circuit the re-prefetch — let it through so runGenerate re-embeds under
    // the now-selected engine. When the engine can't be resolved without probing, don't skip.
    const cached = request.molfile ? cache.get(request.molfile) : undefined;
    const resolvedEngine = resolvedEngineForPreference(request.enginePreference);
    if (cached && resolvedEngine !== undefined && cacheEntrySatisfies(cached, resolvedEngine, request.options?.ignoreInterfragInteractions)) {
      postTrace(request, {
        kind: "worker",
        stage: "worker.prefetch.skip",
        status: "info",
        cacheStatus: "hit",
        atomCount: request.originalAtomCount,
        queueDepth: queueDepth()
      });
      return;
    }
    pendingPrefetch = request;
  } else if (request.kind === "warmup") {
    // Keep different preferences: the client dedupes each after dispatch, so dropping one
    // here could leave that engine cold even when the user switches back to it later.
    pendingWarmups.set(request.enginePreference ?? "auto", request);
  } else return; // An unrelated message must never be interpreted as a warm-up request.
  postTrace(request, {
    kind: "worker",
    stage: "worker.submit",
    status: "info",
    message: queueBreakdown(),
    atomCount: request.originalAtomCount,
    queueDepth: queueDepth()
  });
  void drain();
}

async function runRefineWorkspaceSeed(request: ConformerWorkRequest): Promise<void> {
  // A seed refinement is a full minimisation of any size and is never preempted. Tell the
  // client it is running, so a timed-out one terminates the worker instead of leaving a
  // core busy (as for a cancelled generate, see runGenerate).
  post({ id: request.id, stage: "started" });
  const entry = cache.get(request.molfile ?? "");
  const embedded = entry?.embedded.mapping.coords3dByOriginalAtom;
  const seed = request.workspaceSeed;
  if (!entry || !embedded || seed?.length !== embedded.length || !seed.every((value, index) => value === embedded[index])) {
    post({ id: request.id, stage: "complete" });
    return;
  }

  // Opening Workspace always runs native UFF. Seed it from the same quality
  // refinement as default Spin 3D, including when Spin's preview was set to Fast.
  const refined = await runRefine(entry, {
    ...request,
    options: { optimize: "mmff94s", ignoreInterfragInteractions: entry.ignoreInterfragInteractions }
  }, { preemptible: false, stage: "worker.refine-workspace-seed" });
  const status = refined?.forceField?.status;
  if (status === "converged" || status === "not-converged") {
    post({ id: request.id, stage: "refined", result: refined });
  } else {
    post({ id: request.id, stage: "error" });
  }
}

// Engine selection. RDKit ETKDG is the fast embed; it is used when its WASM module is
// available (a loader has been registered and initialised). Otherwise — including when no
// loader is registered (the default until the WASM ships) — OpenChemLib is used. The probe
// runs once: an init/load failure permanently selects OCL (a transparent fallback). NOTE: an
// RDKit *embed* failure is NOT a fallback trigger — it surfaces as a failed embed so the slow
// OCL embed is never silently re-run behind the user's back.
//
// The user's Engine setting overrides this: "openchemlib" forces the legacy engine (and
// skips the RDKit probe entirely); "auto"/"rdkit" prefer RDKit when available (neither can
// conjure RDKit if its WASM won't load, so both fall back to OCL in that case).
let rdkitState: "unknown" | "available" | "unavailable" = "unknown";
/** Message from the one-time RDKit probe failure (if any), surfaced to the UI so a packaged
 *  build without devtools can still show WHY Spin 3D fell back to OpenChemLib. */
let rdkitLoadError: string | undefined;

/** A user-facing warning when RDKit was the preferred engine but its WASM could not load, so
 *  Spin 3D silently fell back to OpenChemLib — which disables atom/chain tug, MMFF94s planar
 *  cleanup, and best-of-K. Returns undefined when RDKit is available or the user explicitly
 *  chose OpenChemLib (then OCL is intentional, not a degradation). */
function rdkitFallbackWarning(
  preference: Spin3dEnginePreference = "auto"
): ChemistryWarning | undefined {
  if (preference === "openchemlib" || rdkitState !== "unavailable") return undefined;
  return {
    code: "rdkit.unavailable",
    severity: "error",
    message:
      "RDKit 3D engine unavailable — Spin 3D is using OpenChemLib, so atom/chain tug and MMFF94s " +
      "planar cleanup are off." + (rdkitLoadError ? ` Cause: ${rdkitLoadError}` : "")
  };
}

/** Append the RDKit-unavailable warning to an embedded result without mutating the cached one. */
function withRdkitFallbackWarning(
  result: Generate3DConformerResult,
  preference: Spin3dEnginePreference | undefined
): Generate3DConformerResult {
  const warning = rdkitFallbackWarning(preference);
  if (!warning || result.warnings.some((existing) => existing.code === warning.code)) return result;
  return { ...result, warnings: [...result.warnings, warning] };
}

/** The engine `currentEngine(preference)` would resolve to RIGHT NOW without probing, or
 *  `undefined` when it can't be known yet (an "auto"/"rdkit" preference whose RDKit probe
 *  hasn't run). Lets synchronous callers (the prefetch dedupe) compare a cached entry's
 *  engine against the selected one without forcing the async probe. */
function resolvedEngineForPreference(
  preference: Spin3dEnginePreference = "auto"
): ConformerEngineName | undefined {
  if (preference === "openchemlib") return "openchemlib";
  if (rdkitState === "available") return "rdkit-wasm";
  if (rdkitState === "unavailable") return "openchemlib";
  return undefined; // "unknown" — needs the async probe below to decide
}

async function currentEngine(preference: Spin3dEnginePreference = "auto"): Promise<ConformerEngineName> {
  const resolved = resolvedEngineForPreference(preference);
  if (resolved !== undefined) return resolved;
  // preference is "auto"/"rdkit" and RDKit hasn't been probed yet — probe once.
  try {
    await ensureRdkit();
    rdkitState = "available";
  } catch (error) {
    rdkitState = "unavailable";
    // Surface WHY RDKit could not load. Swallowing this hid a total feature failure: a webview
    // that can't load the RDKit WASM silently falls back to the slower, less-planar OpenChemLib
    // engine, which ALSO disables every RDKit-only feature — Spin 3D atom/chain tug (gated on
    // engine === "rdkit-wasm"), MMFF94s planar cleanup, and best-of-K conformer selection.
    // Captured for UI surfacing (rdkitFallbackWarning) AND logged unconditionally (not behind the
    // spin3d trace flag). The probe only runs once, so this never spams.
    rdkitLoadError = error instanceof Error ? error.message : String(error);
    console.error(
      "[spin3d] RDKit WASM failed to load in the conformer worker — falling back to OpenChemLib. " +
        "Spin 3D tug and MMFF94s/best-of-K are unavailable until this is resolved. Cause:",
      error
    );
  }
  return rdkitState === "available" ? "rdkit-wasm" : "openchemlib";
}

/** Whether a cached entry can serve a request resolving to `engine`. An exact engine match
 *  always qualifies; additionally an RDKit/auto request reuses a `rdkitFallback` OCL entry,
 *  since re-running RDKit on that molfile would just fail again and re-incur the OCL embed. */
function cacheEntrySatisfies(entry: CacheEntry, engine: ConformerEngineName, ignoreInterfragInteractions?: boolean): boolean {
  return (entry.ignoreInterfragInteractions !== false) === (ignoreInterfragInteractions !== false) &&
    (entry.engine === engine || (engine === "rdkit-wasm" && entry.rdkitFallback === true));
}

// Best-of-K initial embedding: ask the RDKit adapter to rank a few deterministic ETKDG
// candidates and keep the lowest-energy one (Slice B). The adapter tapers/skips this for large
// molecules; the tug rebuild path does not request candidates, so it stays single-embed.
async function embedConformer(
  request: ConformerWorkRequest,
  engine: ConformerEngineName
): Promise<ProgressiveConformerResult> {
  const input = { molfile: request.molfile ?? "", originalAtomCount: request.originalAtomCount };
  // Embedding is force-field-independent; always request the refine capability so any mode
  // can be derived from this one embed. The per-mode iteration cap is applied in runRefine.
  // Preserve the UI-level deterministic seed; the worker used to drop it here.
  const embedOptions: RdkitGenerate3DConformerOptions = {
    optimize: "auto",
    seed: request.options?.seed,
    embedCandidates: SPIN3D_EMBED_CANDIDATES,
    ignoreInterfragInteractions: request.options?.ignoreInterfragInteractions
  };
  if (engine === "rdkit-wasm") {
    return rdkitGenerate3DConformerProgressive(input, embedOptions);
  }
  return withOclConformerTrace(
    (event) => postOclTrace(request, event),
    () => oclGenerate3DConformerProgressive(input, embedOptions)
  );
}

async function runGenerate(request: ConformerWorkRequest): Promise<void> {
  const molfile = request.molfile ?? "";
  const isPrefetch = request.kind === "prefetch";
  // From here until this request's terminal stage (the embed, then its own refinement), the
  // worker is busy with synchronous engine work a "cancel" can no longer reach. Tell the
  // client, so cancelling it terminates the worker instead of leaving a core busy.
  if (!isPrefetch) post({ id: request.id, stage: "started" });
  const runSpan = startSpin3dTraceSpan({
    sessionId: traceSessionId(request),
    requestId: request.id,
    kind: "worker",
    stage: isPrefetch ? "worker.prefetch" : "worker.generate",
    path: "worker",
    atomCount: request.originalAtomCount
  }, (trace) => post({ id: request.id, stage: "trace", trace }));
  try {
    const engine = await currentEngine(request.enginePreference);
    const hit = cache.get(molfile);
    if (hit && cacheEntrySatisfies(hit, engine, request.options?.ignoreInterfragInteractions)) {
      cachePut(molfile, hit); // refresh LRU position
      postTrace(request, {
        kind: "worker",
        stage: "worker.cache",
        status: "info",
        message: queueBreakdown(),
        cacheStatus: "hit",
        atomCount: request.originalAtomCount,
        queueDepth: queueDepth()
      });
      if (isPrefetch) {
        runSpan.complete({ cacheStatus: "hit" });
        return; // already computed (or computing in background)
      }
      // The embedded stage goes out immediately — the user can start spinning.
      post({
        id: request.id,
        stage: "embedded",
        result: withRdkitFallbackWarning(hit.embedded, request.enginePreference)
      });
      // If the background refine hasn't landed yet, run it NOW (we're the
      // user-priority job) so double bonds/conjugation reach planar MMFF94
      // geometry; it hot-swaps under the live overlay. The user spun THIS molecule,
      // so refine it even if another generate is queued (not preemptible).
      if (pendingRefine?.molfile === molfile) pendingRefine = null; // consuming it here
      const refined = await runRefine(hit, request, {
        preemptible: false,
        stage: "worker.refine"
      });
      if (refined) post({ id: request.id, stage: "refined", result: refined });
      else post({ id: request.id, stage: "complete" }); // no refined stage will follow
      runSpan.complete({ cacheStatus: "hit", warningCount: refined?.warnings.length ?? hit.embedded.warnings.length });
      return;
    }

    postTrace(request, {
      kind: "worker",
      stage: "worker.cache",
      status: "info",
      message: queueBreakdown(),
      cacheStatus: "miss",
      atomCount: request.originalAtomCount,
      queueDepth: queueDepth()
    });
    // Speculative embeds are cheap on RDKit (~1 s) but ~45 s and uninterruptible on OCL.
    // For a large structure on the OCL engine, skip the prefetch embed entirely so it can
    // never park a multi-second job ahead of a click; it embeds on demand when actually spun.
    if (isPrefetch && engine === "openchemlib" && (request.originalAtomCount ?? 0) > OCL_PREFETCH_MAX_ATOMS) {
      postTrace(request, {
        kind: "worker",
        stage: "worker.prefetch.skip-large-ocl",
        status: "info",
        atomCount: request.originalAtomCount,
        queueDepth: queueDepth()
      });
      runSpan.complete({ cacheStatus: "miss" });
      return;
    }
    let { embedded, refineFromEmbedded } = await embedConformer(request, engine);
    let effectiveEngine = engine;
    let rdkitFallback = false;
    // RDKit ETKDG cannot embed some large / highly flexible structures (e.g. long peptides)
    // that the legacy OCL ConformerGenerator still handles. For a real (non-speculative) spin,
    // fall back to OCL so the user gets a conformer instead of a hard failure. Prefetches stay
    // cheap — they never trigger the slow, uninterruptible OCL embed speculatively; the
    // on-demand generate does the fallback when the user actually clicks. A forced
    // "openchemlib" preference is already on OCL, so there is nothing to fall back to.
    if (embedded.embed.status !== "ok" && engine === "rdkit-wasm" && !isPrefetch) {
      postTrace(request, {
        kind: "worker",
        stage: "worker.embed.rdkit-failed-ocl-fallback",
        status: "info",
        atomCount: request.originalAtomCount,
        queueDepth: queueDepth()
      });
      const fallback = await embedConformer(request, "openchemlib");
      embedded = fallback.embedded;
      refineFromEmbedded = fallback.refineFromEmbedded;
      if (fallback.embedded.embed.status === "ok") {
        effectiveEngine = "openchemlib";
        rdkitFallback = true;
      }
    }
    if (embedded.embed.status !== "ok") {
      if (!isPrefetch) post({ id: request.id, stage: "embedded", result: embedded });
      runSpan.complete({ cacheStatus: "miss", warningCount: embedded.warnings.length });
      return; // never cache failures — a retry should re-attempt
    }
    if (!isPrefetch) {
      post({
        id: request.id,
        stage: "embedded",
        result: withRdkitFallbackWarning(embedded, request.enginePreference)
      });
    }
    const entry: CacheEntry = {
      embedded,
      engine: effectiveEngine,
      ignoreInterfragInteractions: request.options?.ignoreInterfragInteractions,
      rdkitFallback,
      refineFromEmbedded,
      refinedByMode: new Map(),
      traceSessionId: traceSessionId(request),
      traceRequestId: request.id
    };
    cachePut(molfile, entry);

    if (isPrefetch) {
      // Don't block the queue with the expensive MMFF94 pass — a click must be able
      // to jump in after the embed. Small/medium structures refine as a lowest-
      // priority background job; large ones only refine on demand when actually
      // spun, so speculative work can never occupy the worker for many seconds.
      if ((request.originalAtomCount ?? 0) <= BACKGROUND_REFINE_MAX_ATOMS) {
        scheduleBackgroundRefine(molfile, request.options);
      } else {
        postTrace(request, {
          kind: "worker",
          stage: "worker.refine.deferred",
          status: "info",
          atomCount: request.originalAtomCount,
          queueDepth: queueDepth()
        });
      }
      runSpan.complete({ cacheStatus: "stored", warningCount: embedded.warnings.length });
      return;
    }
    const refined = await runRefine(entry, request, {
      preemptible: false, // the user spun this molecule — refine it (the embed is already shown)
      stage: "worker.refine"
    });
    if (refined) post({ id: request.id, stage: "refined", result: refined });
    else post({ id: request.id, stage: "complete" });
    runSpan.complete({ cacheStatus: "stored", warningCount: refined?.warnings.length ?? embedded.warnings.length });
  } catch (error) {
    if (!isPrefetch) post({ id: request.id, stage: "error", message: (error as Error).message });
    runSpan.fail(error);
  }
}

async function runWarmup(request: ConformerWorkRequest): Promise<void> {
  const span = startSpin3dTraceSpan({
    sessionId: traceSessionId(request),
    requestId: request.id,
    kind: "worker",
    stage: "worker.warmup",
    path: "worker"
  }, (trace) => post({ id: request.id, stage: "trace", trace }));
  const warmupMolfile = [
    "", "  warmup", "",
    "  3  2  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    2.2500    1.2990    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "  2  3  1  0  0  0  0",
    "M  END"
  ].join("\n");
  try {
    // Warm whichever engine is in effect first, so the first real embed skips its
    // first-call cost (RDKit: WASM module init + JIT; OCL: torsion tables + JIT).
    const engine = await profileWorkerActivity("worker.warmup.engine", () => currentEngine(request.enginePreference));
    if (engine === "rdkit-wasm") {
      await profileWorkerActivity("worker.warmup.rdkit-embed", () =>
        rdkitGenerate3DConformerProgressive({ molfile: warmupMolfile }, { optimize: "none" }));
    }
    await withOclConformerTrace((event) => postOclTrace(request, event), async () => {
      await profileWorkerActivity("worker.warmup.ocl-resources", () => ensureOclResources());
      // A tiny throwaway embed warms OCL's lazily-built torsion tables + JIT so the first
      // real molecule doesn't pay the ~1s first-call cost (OCL is always the fallback).
      await profileWorkerActivity("worker.warmup.ocl-embed", () =>
        oclGenerate3DConformerProgressive({ molfile: warmupMolfile }, { optimize: "none" }));
    });
    span.complete();
  } catch (error) {
    // Warmup is best-effort; real requests will surface real errors.
    span.fail(error);
  }
  post({ id: request.id, stage: "warmed" });
}

export function startConformerWorker(): void {
  const finish = beginWorkerActivity("worker.startup.register");
  setOclResourcesUrl(oclResourcesUrl);
  // Register the RDKit ETKDG WASM loader so currentEngine() can select it. If the vendored
  // module is absent or fails to init, currentEngine() falls back to OCL (transparently).
  registerRdkitWasmLoader();

  // Defensive listener replacement retained from 7bc8b50f. Production build checks now
  // forbid importing worker entries; replacement is still harmless under test/HMR reevaluation.
  const messageHandlerKey = Symbol.for("org.chemdraft.conformerWorker.messageHandler");
  const workerScope = globalThis as typeof globalThis & {
    [messageHandlerKey]?: (event: MessageEvent<ConformerWorkRequest | Chemistry3dWorkRequest>) => void;
  };
  const previousMessageHandler = workerScope[messageHandlerKey];
  if (previousMessageHandler) workerScope.removeEventListener?.("message", previousMessageHandler as EventListener);
  const handleMessage = (event: MessageEvent<ConformerWorkRequest | Chemistry3dWorkRequest>) => {
    const request = event.data;
    if (request.kind === "chemistry3d") {
      void profileWorkerActivity("worker.request.chemistry3d", () =>
        handleChemistry3dRequest(request, (message: Chemistry3dWorkResponse) =>
          (globalThis as unknown as { postMessage(message: Chemistry3dWorkResponse): void }).postMessage(message)),
        { requestId: request.id, method: request.job.method });
      return;
    }
    submit(request);
  };
  workerScope[messageHandlerKey] = handleMessage;
  workerScope.addEventListener("message", handleMessage as EventListener);
  finish?.();
}
