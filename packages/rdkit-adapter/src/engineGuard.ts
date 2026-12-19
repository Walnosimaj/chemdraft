/**
 * The engine guard: what every caller holds when it holds "the RDKit module".
 *
 * A fatal error inside the WASM engine can leave the instance damaged for every later call on any
 * molecule (see `engineStack.ts` for the root cause and its fix). This module makes such an error
 * cost one call instead of the session:
 *
 * - `ensureRdkit()` returns a STABLE FRONT. It forwards to the current engine instance, so callers that
 *   captured it once (Spin 3D, Clean Up, MOL paste, naming, the stereo references, the identity
 *   worker) keep working after the instance behind it is replaced.
 * - `WebAssembly.RuntimeError`, `WebAssembly.Exception` and `RangeError` thrown out of an engine call
 *   (a module function or a molecule-handle method), judged by class and never by message, RETIRE the
 *   instance. The failed call throws `RdkitEngineFailureError` and is not retried. A replacement
 *   starts at once from the loader's compiled module; at most five replacements are made in a minute,
 *   after which the engine reports itself unavailable until the minute has passed.
 * - Handles of a retired instance refuse with `RdkitEngineRetiredError` without entering the engine,
 *   and `delete()` on them is a quiet no-op, so `finally` blocks never mask the real error.
 * - A synchronous caller that reaches the front while the replacement loads gets
 *   `RdkitEngineRestartingError`.
 * - An Embind `BindingError`, a null from `get_mol`, or an error our own JavaScript throws outside an
 *   engine call are ordinary and retire nothing.
 * - A `RangeError` still retires the instance even when the analysis run recovers from it
 *   (`engineCallSkips.ts`). That recovery reruns on the replacement with the call skipped, and
 *   remembers the call with the structure's size, so a repeat or a structure at least as large costs
 *   no replacement. The pause below is unchanged: it guards against an engine that keeps crashing,
 *   which no rerun can fix.
 *
 * The typed errors carry a plain sentence. The raw engine error is their `cause` and is written to the
 * console when the instance retires; it never becomes user-facing text.
 *
 * One measured limit is enforced before the call (README "Engine stack and limits"): the SMILES and
 * SMARTS writers and the canonical tautomer still overflow the JavaScript engine's own call stack on
 * the 8 MB WASM stack once a chain is a little under 3,000 atoms deep, so a structure whose longest
 * chain can exceed `RDKIT_CHAIN_ATOM_LIMIT` atoms is refused for those calls with a plain sentence.
 */
import type { RdkitMinimalModule, RdkitModuleLoader } from "./conformer";

export const RDKIT_ENGINE_FAILURE_MESSAGE =
  "The chemistry engine stopped working on this structure and was restarted. Nothing was changed.";
export const RDKIT_ENGINE_RESTARTING_MESSAGE = "The chemistry engine is restarting. Try again in a moment.";
export const RDKIT_ENGINE_UNAVAILABLE_MESSAGE =
  "The chemistry engine stopped working several times in the last minute and is paused. Try again in a minute.";
export const RDKIT_ENGINE_RETIRED_MESSAGE =
  "The chemistry engine was restarted while this step was running. Nothing was changed. Try again.";

/** Replacements allowed within `RDKIT_ENGINE_REPLACEMENT_WINDOW_MS` before the engine pauses. */
export const RDKIT_ENGINE_MAX_REPLACEMENTS = 5;
export const RDKIT_ENGINE_REPLACEMENT_WINDOW_MS = 60_000;

/**
 * Longest chain, in atoms, the SMILES/SMARTS writers and the canonical tautomer are given.
 *
 * Measured on the 8 MB stack in Node 26 (README): a 2,800-atom chain works for all five calls; 2,900
 * throws `RangeError` from the JavaScript engine's own stack for `get_cxsmiles` and the tautomer, and
 * 3,001 for all five. 2,100 keeps a quarter in reserve, and it is above
 * twice the 1,011-atom depth at which these calls overflowed the old 64 KB stack, so no chain or tree
 * that works on 1.2.4 is refused: a tree whose longest path exceeds 2,100 atoms is more than 1,050 atoms
 * deep from any root. A large compact fused-ring system can be (the bound counts all of a ring system's
 * atoms); see the README.
 */
export const RDKIT_CHAIN_ATOM_LIMIT = 2_100;

export type RdkitEngineErrorKind = "failure" | "retired" | "restarting" | "unavailable";

const ENGINE_ERROR_BRAND = Symbol.for("chemdraft.rdkit-engine-error");
const FRONT_SLOT = Symbol("chemdraft.rdkit-engine-slot");

/** Base class of every typed engine-state error. Callers must never record one as a chemistry result. */
export class RdkitEngineError extends Error {
  readonly kind: RdkitEngineErrorKind;
  constructor(kind: RdkitEngineErrorKind, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "RdkitEngineError";
    this.kind = kind;
  }
}
// A brand rather than `instanceof` alone, so two bundled copies of this module still recognise each other.
Object.defineProperty(RdkitEngineError.prototype, ENGINE_ERROR_BRAND, { value: true });

/** The engine failed inside this call; the instance was retired and is being replaced. */
export class RdkitEngineFailureError extends RdkitEngineError {
  /** The engine call that failed (for the console). */
  readonly call: string;
  constructor(cause: unknown, call: string) {
    super("failure", RDKIT_ENGINE_FAILURE_MESSAGE, { cause });
    this.name = "RdkitEngineFailureError";
    this.call = call;
  }
}

/** A handle (or captured function) of an instance that has since been retired. */
export class RdkitEngineRetiredError extends RdkitEngineError {
  constructor() {
    super("retired", RDKIT_ENGINE_RETIRED_MESSAGE);
    this.name = "RdkitEngineRetiredError";
  }
}

/** A synchronous caller arrived while the replacement instance was still loading. */
export class RdkitEngineRestartingError extends RdkitEngineError {
  constructor() {
    super("restarting", RDKIT_ENGINE_RESTARTING_MESSAGE);
    this.name = "RdkitEngineRestartingError";
  }
}

/** Too many replacements in the last minute; no new instance until `retryAt`. */
export class RdkitEngineUnavailableError extends RdkitEngineError {
  /** Epoch milliseconds after which a new instance may be created. */
  readonly retryAt: number;
  constructor(retryAt: number) {
    super("unavailable", RDKIT_ENGINE_UNAVAILABLE_MESSAGE);
    this.name = "RdkitEngineUnavailableError";
    this.retryAt = retryAt;
  }
}

/**
 * An ordinary refusal, before entering the engine, of a call measured to fail on a structure this
 * large. Not an engine-state error: the engine is untouched and other calls on the same structure run.
 */
export class RdkitStructureTooLargeError extends Error {
  readonly operation: string;
  readonly size: number;
  readonly limit: number;
  constructor(operation: string, size: number, limit: number, message?: string) {
    super(message ?? `This structure is too large for ${operation} in this version of ChemDraft ` +
      `(a chain of up to ${groupDigits(size)} atoms; the limit is ${groupDigits(limit)}).`);
    this.name = "RdkitStructureTooLargeError";
    this.operation = operation;
    this.size = size;
    this.limit = limit;
  }
}

/** Plain names of the engine calls a stack overflow is known to hit, for the decline sentence. */
const STACK_LIMITED_OPERATIONS: Readonly<Record<string, string>> = {
  get_inchi: "InChI",
  get_inchikey_for_inchi: "the InChIKey",
  get_smiles: "SMILES",
  get_cxsmiles: "SMILES",
  get_smarts: "SMARTS",
  get_cxsmarts: "SMARTS",
  get_canonical_tautomer_molblock: "the canonical tautomer",
  get_molblock: "a molfile",
  get_v2Kmolblock: "a molfile",
  get_v3Kmolblock: "a molfile",
  get_substruct_match: "a substructure search",
  get_substruct_matches: "a substructure search",
  set_new_coords: "2D coordinates"
};

/** The plain name of an engine call, for a sentence ("InChI", "SMILES", "this calculation"). */
export function rdkitCallOperationName(call: string): string {
  return STACK_LIMITED_OPERATIONS[call] ?? "this calculation";
}

/**
 * An engine call refused BEFORE it ran, because the same call threw a stack-overflow `RangeError`
 * earlier on this structure or on one with no more heavy atoms (the analysis run's recovery,
 * `engineCallSkips.ts`). A size refusal like `RdkitStructureTooLargeError`, whose subclass it is, so
 * every place that declines for size declines
 * for this too; it carries no measured size or limit (both 0), because there is none: the limit is the
 * JavaScript stack of the thread the engine runs on, which differs by browser engine and thread.
 *
 * Unlike its parent it also escapes `throwIfRdkitEngineError`: a catch block that turns an ordinary
 * refusal into "found nothing" (a SMARTS pattern that matched no atom) must not turn a skipped call into
 * an empty answer. It reaches the method loop, which declines that one method.
 */
export class RdkitCallStackExceededError extends RdkitStructureTooLargeError {
  /** The engine call that was skipped. */
  readonly call: string;
  constructor(call: string) {
    const operation = rdkitCallOperationName(call);
    super(operation, 0, 0, `This structure is too large for ${operation} on this computer, so it was not calculated.`);
    this.name = "RdkitCallStackExceededError";
    this.call = call;
  }
}

/**
 * The engine call whose stack-overflow `RangeError` retired the instance, or undefined for any other
 * error (a WebAssembly trap or exception, an ordinary error, a refusal). Judged by class, never by
 * message text.
 */
export function rdkitStackOverflowCall(error: unknown): string | undefined {
  return error instanceof RdkitEngineFailureError && error.cause instanceof RangeError ? error.call : undefined;
}

function groupDigits(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** True for every typed engine-state error (failure, retired, restarting, unavailable). */
export function isRdkitEngineError(error: unknown): error is RdkitEngineError {
  return typeof error === "object" && error !== null &&
    (error as Record<symbol, unknown>)[ENGINE_ERROR_BRAND] === true;
}

/**
 * For catch blocks that turn an ordinary engine refusal into a decline or a fallback: an engine-state
 * error must escape instead, so it can never become a per-method result, a parse failure or an empty
 * identity.
 */
export function throwIfRdkitEngineError(error: unknown): void {
  if (isRdkitEngineError(error)) throw error;
  // A call skipped after a stack overflow is not "this pattern found nothing" either. Only an analysis
  // run that recovers from an overflow ever sees one, so every other caller is unaffected.
  if (error instanceof RdkitCallStackExceededError) throw error;
}

/** The three error classes that retire an instance when they come out of an engine call. */
export function isFatalRdkitEngineError(error: unknown): boolean {
  if (error instanceof RangeError) return true;
  const wasm = (globalThis as { WebAssembly?: typeof WebAssembly }).WebAssembly;
  if (!wasm) return false;
  if (typeof wasm.RuntimeError === "function" && error instanceof wasm.RuntimeError) return true;
  const exception = (wasm as unknown as { Exception?: abstract new (...args: never[]) => unknown }).Exception;
  return typeof exception === "function" && error instanceof exception;
}

// --- the chain limit --------------------------------------------------------

/** Handle methods measured to recurse once per atom of traversal depth. */
const CHAIN_LIMITED_CALLS: Readonly<Record<string, string>> = {
  get_smiles: "SMILES",
  get_cxsmiles: "SMILES",
  get_smarts: "SMARTS",
  get_cxsmarts: "SMARTS",
  get_canonical_tautomer_molblock: "the canonical tautomer"
};

interface ChainJson {
  molecules?: Array<{ atoms?: unknown[]; bonds?: Array<{ atoms?: number[] }> }>;
}

/**
 * An upper bound on the number of atoms in any simple path of the graph, which bounds the depth of any
 * depth-first traversal (the recursion these writers do). Exact for chains and trees of single bonds;
 * a ring system counts all of its atoms. Iterative, so a huge graph cannot overflow our own stack.
 */
export function longestChainAtomBound(json: ChainJson): number {
  let best = 0;
  for (const molecule of json.molecules ?? []) {
    const atomCount = molecule.atoms?.length ?? 0;
    if (atomCount === 0) continue;
    const neighbours: number[][] = Array.from({ length: atomCount }, () => []);
    for (const bond of molecule.bonds ?? []) {
      const [a, b] = bond.atoms ?? [];
      if (a === undefined || b === undefined || a === b || !(a >= 0 && a < atomCount && b >= 0 && b < atomCount)) continue;
      neighbours[a]!.push(b);
      neighbours[b]!.push(a);
    }
    best = Math.max(best, graphChainBound(neighbours));
  }
  return best;
}

function graphChainBound(neighbours: number[][]): number {
  const n = neighbours.length;
  // 1. Biconnected components (Tarjan), iteratively.
  const discovered = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const blocks: number[][] = [];
  const edgeStack: number[] = [];
  let time = 0;
  let best = 1;
  for (let root = 0; root < n; root += 1) {
    if (discovered[root] !== -1) continue;
    discovered[root] = low[root] = time++;
    const frames: Array<[vertex: number, parent: number, next: number]> = [[root, -1, 0]];
    while (frames.length > 0) {
      const frame = frames[frames.length - 1]!;
      const [vertex, parent] = frame;
      const list = neighbours[vertex]!;
      if (frame[2] < list.length) {
        const next = list[frame[2]++]!;
        if (discovered[next] === -1) {
          edgeStack.push(vertex, next);
          discovered[next] = low[next] = time++;
          frames.push([next, vertex, 0]);
        } else if (next !== parent && discovered[next]! < discovered[vertex]!) {
          edgeStack.push(vertex, next);
          low[vertex] = Math.min(low[vertex]!, discovered[next]!);
        }
        continue;
      }
      frames.pop();
      if (parent === -1) continue;
      low[parent] = Math.min(low[parent]!, low[vertex]!);
      if (low[vertex]! >= discovered[parent]!) {
        const members = new Set<number>();
        for (;;) {
          const b = edgeStack.pop()!;
          const a = edgeStack.pop()!;
          members.add(a);
          members.add(b);
          if (a === parent && b === vertex) break;
        }
        blocks.push([...members]);
      }
    }
  }
  if (blocks.length === 0) return best;
  // 2. Block-cut forest: block nodes weigh (atoms - 1), cut-vertex nodes weigh nothing. Any simple path
  //    crosses a chain of blocks, visiting at most every atom of each, sharing one atom per joint.
  const blocksOf: number[][] = Array.from({ length: n }, () => []);
  blocks.forEach((members, index) => { for (const atom of members) blocksOf[atom]!.push(index); });
  const cutNode = new Int32Array(n).fill(-1);
  let nodeCount = blocks.length;
  for (let atom = 0; atom < n; atom += 1) if (blocksOf[atom]!.length > 1) cutNode[atom] = nodeCount++;
  const weight = new Float64Array(nodeCount);
  const tree: number[][] = Array.from({ length: nodeCount }, () => []);
  blocks.forEach((members, index) => {
    weight[index] = members.length - 1;
    for (const atom of members) {
      const cut = cutNode[atom]!;
      if (cut >= 0) { tree[index]!.push(cut); tree[cut]!.push(index); }
    }
  });
  // 3. Heaviest path in each tree, iteratively (post-order over an explicit stack).
  const down = new Float64Array(nodeCount);
  const seen = new Uint8Array(nodeCount);
  for (let start = 0; start < nodeCount; start += 1) {
    if (seen[start]) continue;
    const order: number[] = [];
    const parentOf = new Map<number, number>([[start, -1]]);
    const stack = [start];
    seen[start] = 1;
    while (stack.length > 0) {
      const node = stack.pop()!;
      order.push(node);
      for (const next of tree[node]!) {
        if (seen[next]) continue;
        seen[next] = 1;
        parentOf.set(next, node);
        stack.push(next);
      }
    }
    for (let i = order.length - 1; i >= 0; i -= 1) {
      const node = order[i]!;
      let first = 0;
      let second = 0;
      for (const next of tree[node]!) {
        if (parentOf.get(next) !== node) continue;
        const value = down[next]!;
        if (value > first) { second = first; first = value; } else if (value > second) second = value;
      }
      down[node] = weight[node]! + first;
      best = Math.max(best, 1 + weight[node]! + first + second);
    }
  }
  return best;
}

// --- instances, handles and the front ----------------------------------------

interface GuardedHandle {
  instance: EngineInstance;
  raw: object;
}

/** Every guarded handle proxy, to its instance and raw handle. */
const guardedHandles = new WeakMap<object, GuardedHandle>();

/** Every guarded module function, to the module key it was issued for. */
const guardedModuleFunctions = new WeakMap<object, PropertyKey>();

const OBJECT_PROTOTYPE = Object.prototype as unknown as Record<PropertyKey, unknown>;

/** Members every object has (and `constructor`) are passed through unguarded: they never enter the engine. */
function isInheritedObjectMember(key: PropertyKey, value: unknown): boolean {
  return key === "constructor" || OBJECT_PROTOTYPE[key] === value;
}

function isHandle(value: unknown): value is { delete(): void } {
  return typeof value === "object" && value !== null && typeof (value as { delete?: unknown }).delete === "function";
}

type AnyFunction = (...args: unknown[]) => unknown;

class EngineInstance {
  readonly slot: EngineSlot;
  readonly raw: RdkitMinimalModule;
  retired = false;
  private readonly functions = new Map<PropertyKey, { source: unknown; guarded: unknown }>();
  private readonly handles = new WeakMap<object, object>();

  constructor(slot: EngineSlot, raw: RdkitMinimalModule) {
    this.slot = slot;
    this.raw = raw;
  }

  /** Run one engine call; classify what it throws; guard what it returns. */
  invoke<T>(call: string, run: () => T): T {
    if (this.retired) throw new RdkitEngineRetiredError();
    let result: T;
    try {
      result = run();
    } catch (error) {
      if (isFatalRdkitEngineError(error)) throw this.slot.fail(this, error, call);
      throw error;
    }
    return this.wrap(result) as T;
  }

  /** Replace guarded handles among the arguments by their raw handles. */
  unwrap(args: readonly unknown[]): unknown[] {
    let out: unknown[] | undefined;
    for (let i = 0; i < args.length; i += 1) {
      const entry = typeof args[i] === "object" && args[i] !== null ? guardedHandles.get(args[i] as object) : undefined;
      if (!entry) continue;
      if (entry.instance.retired) throw new RdkitEngineRetiredError();
      out ??= [...args];
      out[i] = entry.raw;
    }
    return out ?? (args as unknown[]);
  }

  /** A module property, with functions guarded per instance (stable identity for the instance's life). */
  moduleProperty(key: PropertyKey): unknown {
    const value: unknown = Reflect.get(this.raw as object, key);
    if (typeof value !== "function" || isInheritedObjectMember(key, value)) return value;
    const cached = this.functions.get(key);
    if (cached && cached.source === value) return cached.guarded;
    const guarded = this.guardFunction(value as AnyFunction, this.raw, String(key));
    this.functions.set(key, { source: value, guarded });
    guardedModuleFunctions.set(guarded as object, key);
    return guarded;
  }

  private guardFunction(fn: AnyFunction, thisArg: unknown, call: string): unknown {
    return new Proxy(fn, {
      apply: (target, _thisArg, args: unknown[]) =>
        this.invoke(call, () => Reflect.apply(target, thisArg, this.unwrap(args))),
      construct: (target, args: unknown[]) =>
        this.invoke(call, () => Reflect.construct(target, this.unwrap(args)) as object)
    });
  }

  private wrap(value: unknown): unknown {
    if (typeof value !== "object" || value === null) return value;
    if (isHandle(value)) return this.handle(value);
    if (Array.isArray(value)) return value.some(isHandle) ? value.map((item) => this.wrap(item)) : value;
    if (Object.getPrototypeOf(value) === Object.prototype && Object.values(value).some(isHandle)) {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, this.wrap(item)]));
    }
    return value;
  }

  private handle(raw: object): object {
    const known = this.handles.get(raw);
    if (known) return known;
    const methods = new Map<PropertyKey, { source: unknown; guarded: unknown }>();
    const instance = this;
    const proxy = new Proxy(raw, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key, target);
        if (typeof value !== "function" || isInheritedObjectMember(key, value)) return value;
        const cached = methods.get(key);
        if (cached && cached.source === value) return cached.guarded;
        const call = String(key);
        const method = value as AnyFunction;
        const guarded = key === "delete"
          ? (...args: unknown[]) => {
              // Quiet on a retired instance: `finally { mol.delete() }` must not mask the real error.
              if (instance.retired) return undefined;
              return instance.invoke(call, () => Reflect.apply(method, target, args));
            }
          : (...args: unknown[]) => {
              if (instance.retired) throw new RdkitEngineRetiredError();
              const operation = CHAIN_LIMITED_CALLS[call];
              if (operation) instance.enforceChainLimit(target, operation);
              return instance.invoke(call, () => Reflect.apply(method, target, instance.unwrap(args)));
            };
        methods.set(key, { source: value, guarded });
        return guarded;
      }
    });
    guardedHandles.set(proxy, { instance: this, raw });
    this.handles.set(raw, proxy);
    return proxy;
  }

  enforceChainLimit(raw: object, operation: string): void {
    const mol = raw as { get_num_atoms?: () => unknown; get_json?: () => unknown };
    if (typeof mol.get_num_atoms !== "function" || typeof mol.get_json !== "function") return;
    const atoms = this.invoke("get_num_atoms", () => mol.get_num_atoms!());
    if (typeof atoms !== "number" || atoms <= RDKIT_CHAIN_ATOM_LIMIT) return;
    const text = this.invoke("get_json", () => mol.get_json!());
    let bound: number;
    try {
      bound = longestChainAtomBound(JSON.parse(String(text)) as ChainJson);
    } catch {
      return; // not the engine's JSON (a test double): nothing measured applies
    }
    if (bound > RDKIT_CHAIN_ATOM_LIMIT) throw new RdkitStructureTooLargeError(operation, bound, RDKIT_CHAIN_ATOM_LIMIT);
  }
}

class EngineSlot {
  readonly loader: RdkitModuleLoader;
  readonly front: RdkitMinimalModule;
  current: EngineInstance | undefined;
  loading: Promise<EngineInstance> | undefined;
  private loadedOnce = false;
  private pausedUntil = 0;
  private replacements: number[] = [];
  private readonly functionKeys = new Set<PropertyKey>();

  constructor(loader: RdkitModuleLoader) {
    this.loader = loader;
    this.front = createFront(this);
  }

  live(): EngineInstance | undefined {
    return this.current && !this.current.retired ? this.current : undefined;
  }

  /** The front once a live instance exists (async callers). */
  ready(): Promise<RdkitMinimalModule> {
    if (this.live()) return Promise.resolve(this.front);
    if (this.loading) return this.loading.then(() => this.front);
    const refusal = this.replacementRefusal();
    if (refusal) return Promise.reject(refusal);
    return this.load().then(() => this.front);
  }

  /** Why no instance can be started now, or undefined when one may be. Counts a replacement. */
  private replacementRefusal(): RdkitEngineUnavailableError | undefined {
    const now = Date.now();
    if (now < this.pausedUntil) return new RdkitEngineUnavailableError(this.pausedUntil);
    if (!this.loadedOnce) return undefined; // the first load is not a replacement
    this.replacements = this.replacements.filter((at) => now - at < RDKIT_ENGINE_REPLACEMENT_WINDOW_MS);
    if (this.replacements.length >= RDKIT_ENGINE_MAX_REPLACEMENTS) {
      this.pausedUntil = this.replacements[0]! + RDKIT_ENGINE_REPLACEMENT_WINDOW_MS;
      console.error(`RDKit engine: ${RDKIT_ENGINE_MAX_REPLACEMENTS} replacements within a minute; paused until ` +
        `${new Date(this.pausedUntil).toISOString()}.`);
      return new RdkitEngineUnavailableError(this.pausedUntil);
    }
    this.replacements.push(now);
    return undefined;
  }

  private load(): Promise<EngineInstance> {
    if (this.loading) return this.loading;
    const attempt: Promise<EngineInstance> = Promise.resolve()
      .then(() => this.loader())
      .then((raw) => {
        if (typeof raw !== "object" || raw === null) throw new TypeError("The RDKit module loader returned no module.");
        if ((raw as unknown as Record<symbol, unknown>)[FRONT_SLOT] === this) {
          throw new TypeError("The RDKit module loader returned its own engine front.");
        }
        const instance = new EngineInstance(this, raw);
        for (let object: object | null = raw; object && object !== Object.prototype; object = Object.getPrototypeOf(object)) {
          for (const key of Reflect.ownKeys(object)) {
            if (typeof Reflect.get(raw, key) === "function") this.functionKeys.add(key);
          }
        }
        if (this.loading === attempt) {
          this.current = instance;
          this.loading = undefined;
          this.loadedOnce = true;
        }
        return instance;
      }, (error: unknown) => {
        if (this.loading === attempt) this.loading = undefined;
        throw error;
      });
    this.loading = attempt;
    return attempt;
  }

  /** Retire `instance` after a fatal error in `call`, start its replacement, and type the error. */
  fail(instance: EngineInstance, error: unknown, call: string): RdkitEngineFailureError {
    const typed = new RdkitEngineFailureError(error, call);
    if (instance.retired) return typed;
    instance.retired = true;
    if (this.current === instance) this.current = undefined;
    // The raw engine error is for developers only; the typed error carries the plain sentence.
    console.error(`RDKit engine: instance retired after a fatal error in ${call}; starting a replacement.`, error);
    if (!this.loading && !this.replacementRefusal()) {
      this.load().catch((loadError: unknown) => {
        console.error("RDKit engine: the replacement instance could not be loaded.", loadError);
      });
    }
    return typed;
  }

  /** The error for a synchronous caller who found no live instance. Starts a replacement if allowed. */
  refusal(): RdkitEngineError {
    if (this.loading) return new RdkitEngineRestartingError();
    const refused = this.replacementRefusal();
    if (refused) return refused;
    this.load().catch((loadError: unknown) => {
      console.error("RDKit engine: the replacement instance could not be loaded.", loadError);
    });
    return new RdkitEngineRestartingError();
  }

  /** Whether an instance of this slot ever had a function under `key`. */
  hadFunction(key: PropertyKey): boolean {
    return this.functionKeys.has(key);
  }

  /** What the front returns for `key` while no instance is live. */
  stub(key: PropertyKey): unknown {
    if (!this.functionKeys.has(key)) return undefined;
    return (...args: unknown[]) => {
      const live = this.live();
      if (live) return Reflect.apply(live.moduleProperty(key) as AnyFunction, undefined, args);
      throw this.refusal();
    };
  }
}

function createFront(slot: EngineSlot): RdkitMinimalModule {
  // Own properties of the target (a test's `vi.spyOn`, an explicit override) win; everything else is
  // forwarded to the current instance at the moment of access.
  const target: Record<PropertyKey, unknown> = {};
  const front: object = new Proxy(target, {
    get(own, key, receiver) {
      if (Object.prototype.hasOwnProperty.call(own, key)) return Reflect.get(own, key, receiver);
      if (key === FRONT_SLOT) return slot;
      // The front is resolved from promises; it must never look like a thenable.
      if (key === "then") return undefined;
      const live = slot.live();
      if (live) return live.moduleProperty(key);
      if (typeof key === "symbol") return undefined;
      return slot.stub(key);
    },
    set(own, key, value, receiver) {
      // Assigning back a function the front itself handed out for this key (a profiler restoring the
      // binding it patched) returns the key to forwarding, instead of pinning it to one instance.
      if (receiver === front && typeof value === "function" && guardedModuleFunctions.get(value) === key) {
        return Reflect.deleteProperty(own, key);
      }
      return Reflect.set(own, key, value, receiver);
    },
    has(own, key) {
      if (Object.prototype.hasOwnProperty.call(own, key) || key === FRONT_SLOT) return true;
      const live = slot.live();
      return live ? key in (live.raw as object) : slot.hadFunction(key);
    }
  });
  return front as unknown as RdkitMinimalModule;
}

// --- the per-realm registry -------------------------------------------------

let activeSlot: EngineSlot | undefined;

/** Raised when a caller reaches RDKit before its platform loader has been installed. */
export class RdkitNotConfiguredError extends Error {
  constructor() {
    super("RDKit module loader not set (call setRdkitModuleLoader)");
    this.name = "RdkitNotConfiguredError";
  }
}

/**
 * Register how to load the RDKit WASM module. Each call starts a new front; a front obtained earlier
 * keeps its own loader and keeps healing itself, as module objects obtained earlier always did.
 */
export function setRdkitEngineLoader(loader: RdkitModuleLoader): void {
  activeSlot = new EngineSlot(loader);
}

/**
 * Whether `loader` is the loader of the active front. A platform that installs its one loader on every
 * command (the Node CLI, which the long-running MCP server drives) asks this first: installing the
 * active loader again must keep its engine and its replacement budget, not start a new front.
 */
export function isActiveRdkitEngineLoader(loader: RdkitModuleLoader): boolean {
  return activeSlot !== undefined && activeSlot.loader === loader;
}

/** The guarded engine front (idempotent; retries after a failed first load). */
export function ensureRdkitEngine(): Promise<RdkitMinimalModule> {
  if (!activeSlot) return Promise.reject(new RdkitNotConfiguredError());
  return activeSlot.ready();
}

/** Test-only: drop the registered loader and its front. */
export function resetRdkitEngineForTesting(): void {
  activeSlot = undefined;
}

function slotOf(module: object): EngineSlot | undefined {
  const slot = (module as Record<symbol, unknown>)[FRONT_SLOT];
  return slot instanceof EngineSlot ? slot : undefined;
}

/**
 * The key for a cache of engine-derived values or handles: the live instance behind a front (or behind
 * an object derived from one), so a replacement instance starts with an empty cache. A plain module or
 * a test double is its own key.
 */
export function rdkitEngineInstanceKey(module: object): object {
  const slot = slotOf(module);
  if (!slot) return module;
  const live = slot.live();
  if (!live) throw slot.refusal();
  return live;
}

/** Test-only: the raw (unguarded) module currently behind a front. */
export function rdkitEngineRawModuleForTesting(module: object): RdkitMinimalModule | undefined {
  return slotOf(module)?.live()?.raw;
}

/** Test-only: whether a guarded handle's instance has been retired. */
export function isRetiredRdkitHandleForTesting(handle: object): boolean {
  return guardedHandles.get(handle)?.instance.retired ?? false;
}
