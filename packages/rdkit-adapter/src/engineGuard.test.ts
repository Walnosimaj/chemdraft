import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ensureRdkit, resetRdkitForTesting, setRdkitModuleLoader, type RdkitMinimalModule } from "./conformer";
import {
  RDKIT_CHAIN_ATOM_LIMIT,
  RDKIT_ENGINE_FAILURE_MESSAGE,
  RDKIT_ENGINE_MAX_REPLACEMENTS,
  RDKIT_ENGINE_REPLACEMENT_WINDOW_MS,
  RDKIT_ENGINE_RESTARTING_MESSAGE,
  RdkitEngineFailureError,
  RdkitEngineRestartingError,
  RdkitEngineRetiredError,
  RdkitEngineUnavailableError,
  RdkitStructureTooLargeError,
  isFatalRdkitEngineError,
  isRdkitEngineError,
  isRetiredRdkitHandleForTesting,
  longestChainAtomBound,
  rdkitEngineInstanceKey,
  throwIfRdkitEngineError
} from "./engineGuard";

/** The exception-handling JS API (Node 26 has it; this TypeScript lib does not declare it yet). */
const wasmExceptions = WebAssembly as unknown as {
  Exception: new (tag: unknown, payload: unknown[]) => object;
  Tag: new (type: { parameters: string[] }) => unknown;
};

/** Embind's error for a misuse of a binding (wrong type, deleted handle). An ordinary JS error. */
class BindingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BindingError";
  }
}

interface MockMol {
  get_smiles(): string;
  get_num_atoms?(): number;
  get_json?(): string;
  get_substruct_match?(query: unknown): string;
  delete(): void;
}

function mockMol(overrides: Partial<MockMol> = {}): MockMol {
  return { get_smiles: vi.fn(() => "CCO"), delete: vi.fn(), ...overrides };
}

interface MockModule extends RdkitMinimalModule {
  get_mol: ReturnType<typeof vi.fn>;
  get_qmol?: ReturnType<typeof vi.fn>;
}

function mockModule(mol: MockMol | null = mockMol()): MockModule {
  return { get_mol: vi.fn(() => mol), version: () => "mock" } as unknown as MockModule;
}

let consoleError: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  consoleError.mockRestore();
  vi.useRealTimers();
  resetRdkitForTesting();
});

describe("the stable front", () => {
  it("forwards to a mock module, keeps one identity, and leaves mock call records intact", async () => {
    const mol = mockMol();
    const raw = mockModule(mol);
    setRdkitModuleLoader(async () => raw);
    const front = await ensureRdkit();
    expect(await ensureRdkit()).toBe(front);
    expect(front).not.toBe(raw);
    const handle = front.get_mol("CCO", "{}")!;
    expect(raw.get_mol).toHaveBeenCalledWith("CCO", "{}");
    expect(handle.get_smiles?.()).toBe("CCO");
    expect(mol.get_smiles).toHaveBeenCalledTimes(1);
    // The same raw handle always comes back as the same guarded handle.
    expect(front.get_mol("CCO")).toBe(handle);
    handle.delete();
    expect(mol.delete).toHaveBeenCalledTimes(1);
    expect(front.version?.()).toBe("mock");
  });

  it("is never thenable, even when the module behind it has a then", async () => {
    setRdkitModuleLoader(async () => Object.assign(mockModule(), { then: "not a promise" }));
    const front = await ensureRdkit();
    expect((front as unknown as { then?: unknown }).then).toBeUndefined();
  });

  it("returns null from get_mol as an ordinary parse failure", async () => {
    const raw = mockModule(null);
    setRdkitModuleLoader(async () => raw);
    const front = await ensureRdkit();
    const key = rdkitEngineInstanceKey(front);
    expect(front.get_mol("not a molecule")).toBeNull();
    expect(rdkitEngineInstanceKey(front)).toBe(key);
  });

  it("supports vi.spyOn on the front and goes back to forwarding after restore", async () => {
    const raw = mockModule();
    setRdkitModuleLoader(async () => raw);
    const front = await ensureRdkit();
    const spy = vi.spyOn(front, "get_mol").mockReturnValue(null);
    expect(front.get_mol("C")).toBeNull();
    expect(raw.get_mol).not.toHaveBeenCalled();
    spy.mockRestore();
    expect(front.get_mol("C")).not.toBeNull();
    expect(raw.get_mol).toHaveBeenCalledTimes(1);
  });

  it("returns a key to forwarding when a patched binding is assigned back (the 3D profiler's restore)", async () => {
    let loads = 0;
    setRdkitModuleLoader(async () => {
      const module = mockModule();
      if (++loads === 1) module.get_mol.mockImplementation((text: string) => {
        if (text === "boom") throw new WebAssembly.RuntimeError("unreachable");
        return mockMol();
      });
      return module;
    });
    const front = await ensureRdkit();
    const original = front.get_mol;
    front.get_mol = ((...args: Parameters<typeof original>) => original(...args)) as typeof original;
    front.get_mol = original;
    expect(Object.prototype.hasOwnProperty.call(front, "get_mol")).toBe(false);
    expect(() => front.get_mol("boom")).toThrow(RdkitEngineFailureError);
    await ensureRdkit();
    expect(front.get_mol("C")).not.toBeNull(); // forwarded to the replacement, not pinned to the first
    // Through a derived object, an assignment stays on that object.
    const derived = Object.create(front) as RdkitMinimalModule;
    derived.get_mol = () => null;
    expect(Object.prototype.hasOwnProperty.call(derived, "get_mol")).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(front, "get_mol")).toBe(false);
  });

  it("keeps an earlier front on its own loader when a new loader is registered", async () => {
    const first = mockModule(mockMol({ get_smiles: () => "first" }));
    const second = mockModule(mockMol({ get_smiles: () => "second" }));
    setRdkitModuleLoader(async () => first);
    const earlier = await ensureRdkit();
    setRdkitModuleLoader(async () => second);
    const later = await ensureRdkit();
    expect(later).not.toBe(earlier);
    expect(earlier.get_mol("C")!.get_smiles?.()).toBe("first");
    expect(later.get_mol("C")!.get_smiles?.()).toBe("second");
  });

  it("refuses a loader that returns its own front", async () => {
    let front: RdkitMinimalModule | undefined;
    const broken = mockModule();
    broken.get_mol.mockImplementation(() => { throw new WebAssembly.RuntimeError("unreachable"); });
    let loads = 0;
    setRdkitModuleLoader(async () => (++loads === 1 ? broken : front!));
    front = await ensureRdkit();
    expect(() => front!.get_mol("C")).toThrow(RdkitEngineFailureError);
    await expect(ensureRdkit()).rejects.toThrow(/its own engine front/);
  });
});

describe("fatal errors retire the instance", () => {
  const fatal: Array<[string, () => unknown]> = [
    ["WebAssembly.RuntimeError", () => new WebAssembly.RuntimeError("memory access out of bounds")],
    ["WebAssembly.Exception", () => new wasmExceptions.Exception(new wasmExceptions.Tag({ parameters: [] }), [])],
    ["RangeError", () => new RangeError("Maximum call stack size exceeded")]
  ];

  it.each(fatal)("%s from a module function retires and is typed; the same front heals", async (_name, make) => {
    const thrown = make();
    expect(isFatalRdkitEngineError(thrown)).toBe(true);
    const healthy = mockModule();
    const broken = mockModule();
    broken.get_mol.mockImplementation(() => { throw thrown; });
    let loads = 0;
    setRdkitModuleLoader(async () => (++loads === 1 ? broken : healthy));
    const front = await ensureRdkit();
    const before = rdkitEngineInstanceKey(front);

    let caught: unknown;
    try { front.get_mol("C"); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(RdkitEngineFailureError);
    expect((caught as Error).message).toBe(RDKIT_ENGINE_FAILURE_MESSAGE);
    expect((caught as Error).cause).toBe(thrown);
    expect((caught as RdkitEngineFailureError).call).toBe("get_mol");
    expect(isRdkitEngineError(caught)).toBe(true);
    // Not retried: the broken instance saw exactly one call.
    expect(broken.get_mol).toHaveBeenCalledTimes(1);
    // The raw error goes to the console, never into the typed error's text.
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining("retired"), thrown);

    expect(await ensureRdkit()).toBe(front);
    expect(rdkitEngineInstanceKey(front)).not.toBe(before);
    expect(front.get_mol("C")!.get_smiles?.()).toBe("CCO");
    expect(loads).toBe(2);
  });

  it.each(fatal)("%s from a handle method retires; old handles refuse and delete() is quiet", async (_name, make) => {
    const thrown = make();
    const victim = mockMol({ get_num_atoms: vi.fn(() => 1) });
    const other = mockMol();
    const broken = mockModule();
    broken.get_mol.mockImplementationOnce(() => victim).mockImplementationOnce(() => other);
    (victim.get_smiles as ReturnType<typeof vi.fn>).mockImplementation(() => { throw thrown; });
    setRdkitModuleLoader(async () => broken);
    const front = await ensureRdkit();
    const failing = front.get_mol("C")!;
    const held = front.get_mol("O")!;
    const captured = front.get_mol;

    expect(() => failing.get_smiles?.()).toThrow(RdkitEngineFailureError);
    expect(isRetiredRdkitHandleForTesting(held)).toBe(true);
    expect(() => held.get_smiles?.()).toThrow(RdkitEngineRetiredError);
    expect(other.get_smiles).not.toHaveBeenCalled();
    expect(() => held.delete()).not.toThrow();
    expect(() => failing.delete()).not.toThrow();
    expect(other.delete).not.toHaveBeenCalled();
    expect(victim.delete).not.toHaveBeenCalled();
    // A function captured from the retired instance refuses too, without entering it.
    const callsBefore = broken.get_mol.mock.calls.length;
    expect(() => captured("C")).toThrow(RdkitEngineRetiredError);
    expect(broken.get_mol.mock.calls.length).toBe(callsBefore);
  });

  it("an Embind BindingError is ordinary and retires nothing", async () => {
    const mol = mockMol({ get_smiles: vi.fn(() => { throw new BindingError("Cannot pass deleted object"); }) });
    const raw = mockModule(mol);
    setRdkitModuleLoader(async () => raw);
    const front = await ensureRdkit();
    const key = rdkitEngineInstanceKey(front);
    const handle = front.get_mol("C")!;
    expect(() => handle.get_smiles?.()).toThrow(BindingError);
    expect(rdkitEngineInstanceKey(front)).toBe(key);
    expect(isRetiredRdkitHandleForTesting(handle)).toBe(false);
  });

  it("a RangeError our own code throws outside an engine call retires nothing", async () => {
    setRdkitModuleLoader(async () => mockModule());
    const front = await ensureRdkit();
    const key = rdkitEngineInstanceKey(front);
    const handle = front.get_mol("C")!;
    expect(() => { handle.get_smiles?.(); throw new RangeError("ours"); }).toThrow(RangeError);
    expect(rdkitEngineInstanceKey(front)).toBe(key);
    expect(handle.get_smiles?.()).toBe("CCO");
  });

  it("refuses a retired handle passed into a live instance", async () => {
    const query = mockMol();
    const target = mockMol({ get_substruct_match: vi.fn(() => "{}") });
    const first = mockModule();
    first.get_qmol = vi.fn(() => query);
    first.get_mol.mockImplementationOnce(() => { throw new WebAssembly.RuntimeError("unreachable"); });
    const second = mockModule(target);
    let loads = 0;
    setRdkitModuleLoader(async () => (++loads === 1 ? first : second));
    const front = await ensureRdkit() as MockModule & { get_qmol(smarts: string): MockMol };
    const cached = front.get_qmol("[#6]");
    expect(() => front.get_mol("C")).toThrow(RdkitEngineFailureError);
    await ensureRdkit();
    const live = front.get_mol("C") as unknown as MockMol;
    expect(() => live.get_substruct_match!(cached)).toThrow(RdkitEngineRetiredError);
    expect(target.get_substruct_match).not.toHaveBeenCalled();
  });

  it("passes the raw handle, never the guard, into the engine", async () => {
    const query = mockMol();
    const target = mockMol({ get_substruct_match: vi.fn(() => "{}") });
    const raw = mockModule(target);
    raw.get_qmol = vi.fn(() => query);
    setRdkitModuleLoader(async () => raw);
    const front = await ensureRdkit() as MockModule & { get_qmol(smarts: string): MockMol };
    const guardedQuery = front.get_qmol("[#6]");
    expect(guardedQuery).not.toBe(query);
    (front.get_mol("C") as unknown as MockMol).get_substruct_match!(guardedQuery);
    expect(target.get_substruct_match).toHaveBeenCalledWith(query);
  });
});

describe("replacement", () => {
  it("gives a synchronous caller a typed restarting error while the replacement loads", async () => {
    let release: (module: RdkitMinimalModule) => void = () => {};
    const broken = mockModule();
    broken.get_mol.mockImplementation(() => { throw new WebAssembly.RuntimeError("unreachable"); });
    const healthy = mockModule();
    let loads = 0;
    setRdkitModuleLoader(() => (++loads === 1
      ? Promise.resolve(broken)
      : new Promise<RdkitMinimalModule>((resolve) => { release = resolve; })));
    const front = await ensureRdkit();
    expect(() => front.get_mol("C")).toThrow(RdkitEngineFailureError);
    let caught: unknown;
    try { front.get_mol("C"); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(RdkitEngineRestartingError);
    expect((caught as Error).message).toBe(RDKIT_ENGINE_RESTARTING_MESSAGE);
    await vi.waitFor(() => expect(loads).toBe(2)); // the replacement started without waiting for a caller
    expect(() => front.get_mol("C")).toThrow(RdkitEngineRestartingError);
    const waiting = ensureRdkit();
    release(healthy);
    expect(await waiting).toBe(front);
    expect(front.get_mol("C")).not.toBeNull();
    expect(loads).toBe(2);
  });

  it("allows five replacements a minute, then reports the engine unavailable until the minute has passed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
    let loads = 0;
    setRdkitModuleLoader(async () => {
      loads++;
      const module = mockModule();
      module.get_mol.mockImplementation((text: string) => {
        if (text === "boom") throw new WebAssembly.RuntimeError("unreachable");
        return mockMol();
      });
      return module;
    });
    const front = await ensureRdkit();
    for (let i = 0; i < RDKIT_ENGINE_MAX_REPLACEMENTS; i += 1) {
      expect(() => front.get_mol("boom")).toThrow(RdkitEngineFailureError);
      await ensureRdkit();
      vi.setSystemTime(Date.now() + 1_000);
    }
    expect(loads).toBe(1 + RDKIT_ENGINE_MAX_REPLACEMENTS);
    expect(() => front.get_mol("boom")).toThrow(RdkitEngineFailureError);
    await expect(ensureRdkit()).rejects.toBeInstanceOf(RdkitEngineUnavailableError);
    expect(() => front.get_mol("C")).toThrow(RdkitEngineUnavailableError);
    expect(loads).toBe(1 + RDKIT_ENGINE_MAX_REPLACEMENTS);
    // Still paused just before the first replacement in the window is a minute old...
    vi.setSystemTime(new Date("2026-12-15T12:00:00Z").getTime() + RDKIT_ENGINE_REPLACEMENT_WINDOW_MS - 1);
    await expect(ensureRdkit()).rejects.toBeInstanceOf(RdkitEngineUnavailableError);
    // ...and available again once it is.
    vi.setSystemTime(new Date("2026-12-15T12:00:00Z").getTime() + RDKIT_ENGINE_REPLACEMENT_WINDOW_MS);
    expect(await ensureRdkit()).toBe(front);
    expect(front.get_mol("C")).not.toBeNull();
    expect(loads).toBe(2 + RDKIT_ENGINE_MAX_REPLACEMENTS);
  });

  it("retries the loader after a failed replacement load", async () => {
    const broken = mockModule();
    broken.get_mol.mockImplementation(() => { throw new RangeError("Maximum call stack size exceeded"); });
    let loads = 0;
    setRdkitModuleLoader(async () => {
      loads++;
      if (loads === 1) return broken;
      if (loads === 2) throw new Error("fetch failed");
      return mockModule();
    });
    const front = await ensureRdkit();
    expect(() => front.get_mol("C")).toThrow(RdkitEngineFailureError);
    await vi.waitFor(() => expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining("could not be loaded"), expect.any(Error)));
    expect(loads).toBe(2);
    expect(await ensureRdkit()).toBe(front);
    expect(loads).toBe(3);
  });

  it("keys caches per instance and keeps a function's identity for its instance's life", async () => {
    let loads = 0;
    setRdkitModuleLoader(async () => {
      const module = mockModule();
      if (++loads === 1) module.get_mol.mockImplementation(() => { throw new WebAssembly.RuntimeError("x"); });
      return module;
    });
    const front = await ensureRdkit();
    const derived = Object.create(front) as RdkitMinimalModule;
    const key = rdkitEngineInstanceKey(front);
    expect(rdkitEngineInstanceKey(derived)).toBe(key);
    expect(front.get_mol).toBe(front.get_mol);
    const firstGetMol = front.get_mol;
    expect(() => front.get_mol("C")).toThrow(RdkitEngineFailureError);
    expect(() => rdkitEngineInstanceKey(front)).toThrow(RdkitEngineRestartingError);
    await ensureRdkit();
    expect(rdkitEngineInstanceKey(front)).not.toBe(key);
    expect(front.get_mol).not.toBe(firstGetMol);
    const plain = mockModule();
    expect(rdkitEngineInstanceKey(plain)).toBe(plain);
  });
});

describe("typed errors", () => {
  it("are recognised by brand and rethrown by catch blocks", () => {
    const failure = new RdkitEngineFailureError(new WebAssembly.RuntimeError("table index is out of bounds"), "get_inchi");
    expect(failure.message).not.toMatch(/WebAssembly|out of bounds|call_indirect|\[object/);
    expect(() => throwIfRdkitEngineError(failure)).toThrow(failure);
    expect(() => throwIfRdkitEngineError(new Error("ordinary"))).not.toThrow();
    expect(() => throwIfRdkitEngineError(new RdkitStructureTooLargeError("SMILES", 3_001, 2_100))).not.toThrow();
    for (const error of [new RdkitEngineRetiredError(), new RdkitEngineRestartingError(), new RdkitEngineUnavailableError(0)]) {
      expect(isRdkitEngineError(error)).toBe(true);
      expect(error.message).not.toMatch(/WebAssembly|out of bounds|call_indirect|\[object/);
    }
    expect(isFatalRdkitEngineError(new BindingError("x"))).toBe(false);
    expect(isFatalRdkitEngineError(new TypeError("x"))).toBe(false);
    expect(isFatalRdkitEngineError("memory access out of bounds")).toBe(false);
  });
});

describe("the chain limit", () => {
  const chain = (n: number) => ({ molecules: [{
    atoms: Array.from({ length: n }, () => ({})),
    bonds: Array.from({ length: n - 1 }, (_, i) => ({ atoms: [i, i + 1] }))
  }] });

  it("bounds the longest simple path in atoms", () => {
    expect(longestChainAtomBound({ molecules: [] })).toBe(0);
    expect(longestChainAtomBound({ molecules: [{ atoms: [{}], bonds: [] }] })).toBe(1);
    expect(longestChainAtomBound(chain(2))).toBe(2);
    expect(longestChainAtomBound(chain(3_001))).toBe(3_001);
    expect(longestChainAtomBound(chain(20_000))).toBe(20_000); // iterative: no stack overflow of our own
    const ring = { molecules: [{ atoms: Array.from({ length: 6 }, () => ({})),
      bonds: [0, 1, 2, 3, 4, 5].map((i) => ({ atoms: [i, (i + 1) % 6] })) }] };
    expect(longestChainAtomBound(ring)).toBe(6);
    // Toluene-like: ring of 6 plus a three-atom tail on one ring atom → 9.
    const tailed = { molecules: [{ atoms: Array.from({ length: 9 }, () => ({})), bonds: [
      ...[0, 1, 2, 3, 4, 5].map((i) => ({ atoms: [i, (i + 1) % 6] })),
      { atoms: [0, 6] }, { atoms: [6, 7] }, { atoms: [7, 8] }
    ] }] };
    expect(longestChainAtomBound(tailed)).toBe(9);
    // A star: three arms of 4 on a centre → the longest path is two arms and the centre, 9.
    const star = { molecules: [{ atoms: Array.from({ length: 13 }, () => ({})), bonds: [0, 1, 2].flatMap((arm) =>
      [0, 1, 2, 3].map((step) => ({ atoms: [step === 0 ? 0 : 1 + arm * 4 + step - 1, 1 + arm * 4 + step] }))) }] };
    expect(longestChainAtomBound(star)).toBe(9);
    // Two fragments: the larger decides.
    expect(longestChainAtomBound({ molecules: [{ atoms: Array.from({ length: 7 }, () => ({})),
      bonds: [{ atoms: [0, 1] }, { atoms: [2, 3] }, { atoms: [3, 4] }, { atoms: [4, 5] }] }] })).toBe(4);
  });

  it("refuses the writers for a chain over the limit without entering them, and spends nothing below it", async () => {
    const atoms = RDKIT_CHAIN_ATOM_LIMIT + 1;
    const long = mockMol({ get_num_atoms: vi.fn(() => atoms), get_json: vi.fn(() => JSON.stringify(chain(atoms))) });
    const short = mockMol({ get_num_atoms: vi.fn(() => RDKIT_CHAIN_ATOM_LIMIT), get_json: vi.fn(() => "{}") });
    const raw = mockModule();
    raw.get_mol.mockImplementationOnce(() => long).mockImplementationOnce(() => short);
    setRdkitModuleLoader(async () => raw);
    const front = await ensureRdkit();
    const key = rdkitEngineInstanceKey(front);
    const big = front.get_mol("long")!;
    let caught: unknown;
    try { big.get_smiles?.(); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(RdkitStructureTooLargeError);
    expect((caught as Error).message).toBe(
      "This structure is too large for SMILES in this version of ChemDraft (a chain of up to 2,101 atoms; the limit is 2,100).");
    expect(long.get_smiles).not.toHaveBeenCalled();
    expect(rdkitEngineInstanceKey(front)).toBe(key); // an ordinary refusal: nothing retired
    const small = front.get_mol("short")!;
    expect(small.get_smiles?.()).toBe("CCO");
    expect(short.get_json).not.toHaveBeenCalled();
  });

  it("does not refuse a large structure whose longest chain is within the limit", async () => {
    // A comb: a 1,000-atom backbone with a 3-atom tooth on every atom (4,000 atoms, longest chain 1,006).
    const atomsJson: object[] = [];
    const bonds: Array<{ atoms: number[] }> = [];
    for (let i = 0; i < 1_000; i += 1) {
      atomsJson.push({});
      if (i > 0) bonds.push({ atoms: [i - 1, i] });
    }
    for (let i = 0; i < 1_000; i += 1) {
      let previous = i;
      for (let t = 0; t < 3; t += 1) {
        atomsJson.push({});
        bonds.push({ atoms: [previous, atomsJson.length - 1] });
        previous = atomsJson.length - 1;
      }
    }
    const json = { molecules: [{ atoms: atomsJson, bonds }] };
    expect(longestChainAtomBound(json)).toBe(1_006);
    const comb = mockMol({ get_num_atoms: () => atomsJson.length, get_json: () => JSON.stringify(json) });
    setRdkitModuleLoader(async () => mockModule(comb));
    const front = await ensureRdkit();
    expect(front.get_mol("comb")!.get_smiles?.()).toBe("CCO");
  });
});
