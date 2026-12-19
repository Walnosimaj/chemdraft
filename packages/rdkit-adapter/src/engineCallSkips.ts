/**
 * Recovery from a stack overflow in one engine call, for the analysis run only.
 *
 * Why: the analysis worker runs the engine on a worker thread, and WebKit (macOS, and the Linux
 * webview) gives worker threads a smaller JavaScript stack than the main thread. For a big structure
 * one engine call then throws `RangeError` (InChI on a graphene-like sheet of about 240 carbons and up,
 * SMILES on a chain of about 275 carbons and up). The engine guard (engineGuard.ts) correctly retires
 * the instance, since the call was abandoned midway, and the analysis rejected the whole report.
 *
 * What this module gives the run instead:
 *
 * - `withSkippedRdkitCalls(module, plan)` is a view of the engine front whose module functions and
 *   handle methods the plan names throw `RdkitCallStackExceededError` WITHOUT entering the engine.
 *   That error is a size refusal, so the method that needed the call declines as `unsupported` with
 *   "This structure is too large for … on this computer" and every other method runs normally.
 * - Two memories, both bounded and both living as long as the realm (the worker):
 *   - a learned size ceiling per engine call: 90% (`RDKIT_STACK_OVERFLOW_CEILING_MARGIN`) of the
 *     smallest heavy-atom count on which the call overflowed, never below
 *     `RDKIT_STACK_OVERFLOW_CEILING_FLOOR`. A later structure with at least that many heavy atoms skips
 *     the call up front, so editing a big sheet (each edit is new text, and deleting a few atoms keeps
 *     it above the margin) costs no replacement after the first;
 *   - a small LRU memo keyed on the request's exact input (format and text), which also remembers a
 *     structure that could not recover at all.
 *
 * The size measure is the heavy-atom count of the structure as drawn, from RDKit's own composition,
 * which the run computes right after the parse and before any call that has been seen to overflow. It
 * is used rather than the chain bound of `RDKIT_CHAIN_ATOM_LIMIT` because that bound is calibrated for
 * the depth-first writers (SMILES, SMARTS, the tautomer) only, while what drives InChI's recursion on a
 * fused sheet was never measured; the heavy-atom count assumes nothing about the call's recursion. It
 * is never smaller than the chain bound, so a structure with fewer heavy atoms than every learned
 * ceiling is never affected. The cost is conservative: a structure at or above a ceiling that would
 * not have overflowed (many small fragments) is declined as too large rather than tried.
 *
 * `analysis.ts` owns the retry loop (`recoverFromStackOverflow`). Only a `RangeError` is recovered, by
 * class: a WebAssembly trap or exception is never retried, because it says nothing about which call a
 * smaller run could avoid, and the guard's pause for repeated crashes must keep seeing it. Judging by
 * class means a `RangeError` that is not a stack overflow is recovered too; the floor keeps such an
 * error on a small structure from teaching a ceiling that would decline mid-size molecules for the
 * rest of the session (it still recovers that run and is remembered by its exact input).
 */
import { RdkitCallStackExceededError } from "./engineGuard";

/**
 * Stack overflows one analysis request recovers from before giving up with the plain failure.
 *
 * Each overflow costs one engine replacement, and the guard pauses after five in a minute
 * (`RDKIT_ENGINE_MAX_REPLACEMENTS`). The worst case for one new structure is therefore four
 * replacements: three recovered overflows, then a fourth that ends the recovery. That is one short of
 * the pause, so a second such structure within the minute does pause the engine. The learned ceilings
 * make a later structure of the same size or larger skip every call already seen to overflow, at no
 * cost, so only a structure that overflows in a call not yet seen spends a replacement.
 */
export const RDKIT_STACK_OVERFLOW_MAX_SKIPPED_CALLS = 3;

/** Structures remembered by the exact-input memo (least recently used dropped first). */
export const RDKIT_STACK_OVERFLOW_MEMO_SIZE = 32;

/** Engine calls that can carry a learned size ceiling (least recently learned dropped first). */
export const RDKIT_STACK_OVERFLOW_MAX_CEILINGS = 32;

/**
 * No learned ceiling is ever below this many heavy atoms. The smallest overflows measured on a worker
 * thread (WebKit, Apple silicon) were InChI on graphene-like sheets of about 240 carbons and SMILES on
 * chains of about 275 carbons, while 218-carbon sheets work there; 150 sits well under all of them. An
 * overflow on a structure under the floor still recovers that run and is remembered by its exact input,
 * but teaches no ceiling.
 */
export const RDKIT_STACK_OVERFLOW_CEILING_FLOOR = 150;

/**
 * The learned ceiling is this fraction of the overflowing structure's heavy-atom count (rounded down,
 * and never below the floor). The margin makes the usual shrinking edits of a structure that overflowed
 * (deleting an atom or a ring) fall at or above the ceiling, so they are declined up front instead of
 * each spending a replacement and lowering the ceiling by a little. The cost: a structure between the
 * ceiling and its real limit is declined rather than tried.
 */
export const RDKIT_STACK_OVERFLOW_CEILING_MARGIN = 0.9;

/**
 * Times one recovering request waits for the engine and runs again after another request's failure
 * retired the instance under it (`RdkitEngineRetiredError`) or it found the replacement still loading
 * (`RdkitEngineRestartingError`). Waiting costs no replacement; a paused engine is never waited for.
 */
export const RDKIT_STACK_OVERFLOW_ENGINE_WAITS = 1;

export const RDKIT_STACK_OVERFLOW_REFUSED_MESSAGE =
  "This structure is too large to analyse on this computer: one this size stopped the chemistry engine " +
  "earlier in this session, so it was not tried again. Nothing was changed.";

/**
 * A recovering analysis refused without entering the engine: a structure that could not recover (the
 * same input earlier, or one at least as large as a learned ceiling that needs a call no report can
 * lack). Not an engine-state error: the engine was not touched, let alone restarted, on this attempt.
 */
export class RdkitStackOverflowRefusedError extends Error {
  constructor() {
    super(RDKIT_STACK_OVERFLOW_REFUSED_MESSAGE);
    this.name = "RdkitStackOverflowRefusedError";
  }
}

/** A recovering analysis whose caller cancelled it between passes; nothing is posted for it. */
export class RdkitAnalysisCancelledError extends Error {
  constructor() {
    super("The analysis was cancelled.");
    this.name = "RdkitAnalysisCancelledError";
  }
}

// --- the exact-input memo --------------------------------------------------------

/** What the memo holds for one structure. */
export interface StackOverflowMemoEntry {
  /** Engine calls that overflowed on this structure, in the order they did. */
  readonly skipped: readonly string[];
  /** True once the structure is known not to recover (past the bound, or a skipped call it cannot lack). */
  readonly refused: boolean;
}

const memo = new Map<string, StackOverflowMemoEntry>();

/** The memo key: the input exactly as it arrived, format included (no engine call needed). */
export function stackOverflowMemoKey(format: string, value: string): string {
  return `${format}\u0000${value}`;
}

/** The memo entry for a structure, refreshed as most recently used. */
export function readStackOverflowMemo(key: string): StackOverflowMemoEntry | undefined {
  const entry = memo.get(key);
  if (!entry) return undefined;
  memo.delete(key);
  memo.set(key, entry);
  return entry;
}

export function writeStackOverflowMemo(key: string, entry: StackOverflowMemoEntry): void {
  memo.delete(key);
  memo.set(key, entry);
  while (memo.size > RDKIT_STACK_OVERFLOW_MEMO_SIZE) {
    const oldest = memo.keys().next();
    if (oldest.done) break;
    memo.delete(oldest.value);
  }
}

// --- the learned size ceilings ----------------------------------------------------

/** Engine call → the heavy-atom count from which a structure skips it (see the margin and floor). */
const ceilings = new Map<string, number>();

/** Test-only override of `RDKIT_STACK_OVERFLOW_CEILING_FLOOR`, so a test can learn from small structures. */
let floorOverride: number | undefined;

/** The ceiling an overflow on a structure of `heavyAtoms` heavy atoms teaches, or none under the floor. */
export function stackOverflowCeilingFor(heavyAtoms: number): number | undefined {
  const floor = floorOverride ?? RDKIT_STACK_OVERFLOW_CEILING_FLOOR;
  if (!Number.isInteger(heavyAtoms) || heavyAtoms < floor) return undefined;
  return Math.max(floor, Math.floor(heavyAtoms * RDKIT_STACK_OVERFLOW_CEILING_MARGIN));
}

/**
 * Remember that `call` overflowed on a structure of `heavyAtoms` heavy atoms. The ceiling learned is
 * `stackOverflowCeilingFor(heavyAtoms)`; a structure under the floor teaches nothing, and a ceiling
 * only falls.
 */
export function learnStackOverflowCeiling(call: string, heavyAtoms: number): void {
  const ceiling = stackOverflowCeilingFor(heavyAtoms);
  if (ceiling === undefined) return;
  const known = ceilings.get(call);
  ceilings.delete(call);
  ceilings.set(call, known === undefined ? ceiling : Math.min(known, ceiling));
  while (ceilings.size > RDKIT_STACK_OVERFLOW_MAX_CEILINGS) {
    const oldest = ceilings.keys().next();
    if (oldest.done) break;
    ceilings.delete(oldest.value);
  }
}

/** The engine calls a structure of `heavyAtoms` heavy atoms skips up front: every ceiling it reaches. */
export function callsSkippedAtSize(heavyAtoms: number): string[] {
  return [...ceilings].filter(([, ceiling]) => heavyAtoms >= ceiling).map(([call]) => call);
}

/** Test-only: forget every remembered structure and every learned ceiling, and restore the floor. */
export function resetStackOverflowMemoForTesting(): void {
  memo.clear();
  ceilings.clear();
  floorOverride = undefined;
}

/** Test-only: learn ceilings from structures as small as `floor` heavy atoms (until the next reset). */
export function setStackOverflowCeilingFloorForTesting(floor: number): void {
  floorOverride = floor;
}

/** Test-only: the number of remembered structures. */
export function stackOverflowMemoSizeForTesting(): number {
  return memo.size;
}

/** Test-only: the learned ceilings. */
export function stackOverflowCeilingsForTesting(): ReadonlyMap<string, number> {
  return new Map(ceilings);
}

// --- the skip plan ------------------------------------------------------------------

/**
 * The calls one recovering request skips. It starts with the exact-input memo's calls; once the run
 * has measured the structure (`measured`), every call whose learned ceiling the structure reaches is
 * added before any of them is made. The skipping view reads it at call time, so additions take effect
 * at once.
 */
export class StackOverflowSkipPlan {
  readonly skipped: Set<string>;
  /** The structure's heavy-atom count, once the run has measured it. */
  heavyAtoms: number | undefined;

  constructor(initial: Iterable<string> = []) {
    this.skipped = new Set(initial);
  }

  has(call: string): boolean {
    return this.skipped.has(call);
  }

  measured(heavyAtoms: number): void {
    this.heavyAtoms = heavyAtoms;
    for (const call of callsSkippedAtSize(heavyAtoms)) this.skipped.add(call);
  }
}

// --- the skipping view ---------------------------------------------------------

type AnyFunction = (...args: unknown[]) => unknown;

/** Every view proxy, to the object it wraps (a guarded front or handle). */
const viewTargets = new WeakMap<object, object>();

function isHandle(value: unknown): value is { delete(): void } {
  return typeof value === "object" && value !== null && typeof (value as { delete?: unknown }).delete === "function";
}

/**
 * A view of `module` (normally the guarded engine front) in which every module function and every
 * handle method `skipped` names throws `RdkitCallStackExceededError` instead of entering the engine.
 * `skipped` is read at call time, so a call added later is skipped from then on. Handles returned
 * through the view are views too, and views passed back as arguments are unwrapped, so the guard below
 * still sees its own handles. `delete` is never skipped.
 */
export function withSkippedRdkitCalls<T extends object>(module: T, skipped: { has(call: string): boolean }): T {
  const views = new WeakMap<object, object>();

  const unwrap = (args: readonly unknown[]): unknown[] =>
    args.map((arg) => (typeof arg === "object" && arg !== null ? viewTargets.get(arg) ?? arg : arg));

  const wrap = (value: unknown): unknown => {
    if (typeof value !== "object" || value === null) return value;
    if (isHandle(value)) return view(value);
    if (Array.isArray(value)) return value.some(isHandle) ? value.map(wrap) : value;
    if (Object.getPrototypeOf(value) === Object.prototype && Object.values(value).some(isHandle)) {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, wrap(item)]));
    }
    return value;
  };

  const view = (target: object): object => {
    const known = views.get(target);
    if (known) return known;
    const gated = new Map<PropertyKey, { source: unknown; gate: unknown }>();
    const proxy = new Proxy(target, {
      get(inner, key) {
        // The inner object is its own receiver, exactly as if the caller held it directly.
        const value: unknown = Reflect.get(inner, key);
        if (typeof value !== "function" || key === "delete" || key === "constructor" || typeof key === "symbol") {
          return value;
        }
        const cached = gated.get(key);
        if (cached && cached.source === value) return cached.gate;
        const call = String(key);
        const fn = value as AnyFunction;
        const gate = (...args: unknown[]): unknown => {
          if (skipped.has(call)) throw new RdkitCallStackExceededError(call);
          return wrap(Reflect.apply(fn, inner, unwrap(args)));
        };
        gated.set(key, { source: value, gate });
        return gate;
      }
    });
    views.set(target, proxy);
    viewTargets.set(proxy, target);
    return proxy;
  };

  return view(module) as T;
}
