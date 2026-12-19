/**
 * The analysis run's recovery from a stack overflow in one engine call (engineCallSkips.ts), on the
 * real vendored engine.
 *
 * On macOS the Inspector's worker thread has a smaller JavaScript stack than Node's main thread, so the
 * real overflows (InChI on a ~240-carbon sheet, SMILES on a ~275-carbon chain) do not happen here. A
 * loader wrapper makes the named handle method of the real engine throw a `RangeError` for one
 * structure instead, which the engine guard treats exactly like the real one: it retires the instance
 * and starts a replacement. Ceilings are learned only from structures of at least
 * `RDKIT_STACK_OVERFLOW_CEILING_FLOOR` (150) heavy atoms, so the tests of the ceiling use chains of
 * about 200 atoms (each run takes well under a second here), except the one that lowers the floor to
 * show the margin on the small sizes the re-review named.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { buildAnalysisReport, type AnalysisResult } from "@chemdraft/analysis-core";
import { installNodeIsoSpecModuleLoader } from "@chemdraft/isospec-adapter/node";

import { ENGINE_SIZE_REFUSAL_CODE, analyzeStructure, analyzeStructureDetailed, type AnalyzeStructureRequest } from "./analysis";
import { ensureRdkit, resetRdkitForTesting, setRdkitModuleLoader, type RdkitMinimalModule } from "./conformer";
import {
  RDKIT_STACK_OVERFLOW_CEILING_FLOOR,
  RDKIT_STACK_OVERFLOW_MEMO_SIZE,
  RDKIT_STACK_OVERFLOW_REFUSED_MESSAGE,
  RdkitAnalysisCancelledError,
  RdkitStackOverflowRefusedError,
  resetStackOverflowMemoForTesting,
  setStackOverflowCeilingFloorForTesting,
  stackOverflowCeilingsForTesting,
  stackOverflowMemoSizeForTesting
} from "./engineCallSkips";
import {
  RDKIT_ENGINE_FAILURE_MESSAGE,
  RDKIT_ENGINE_MAX_REPLACEMENTS,
  RdkitEngineFailureError,
  RdkitEngineRestartingError,
  RdkitEngineRetiredError,
  RdkitEngineUnavailableError
} from "./engineGuard";
import { createLargeStackRdkitLoader, type RdkitGlueFactory } from "./engineStack";

const glueUrl = new URL("../vendor/RDKit_minimal.js", import.meta.url);
const wasmUrl = new URL("../vendor/RDKit_minimal.wasm", import.meta.url);
const glueSource = readFileSync(glueUrl, "utf8");
const wasmBytes = new Uint8Array(readFileSync(wasmUrl));
const createFactory = () => new Function("require", "__dirname", `${glueSource}\n;return initRDKitModule;`)(
  createRequire(import.meta.url), dirname(fileURLToPath(glueUrl))) as RdkitGlueFactory;
const realLoader = createLargeStackRdkitLoader({ glueSource, createFactory, readWasm: () => wasmBytes });

/** Lauric acid: 14 heavy atoms, a count no probe or ion-component molecule of the run shares. */
const LAURIC_ACID = "CCCCCCCCCCCC(=O)O";
const LAURIC_ACID_ATOMS = 14;
const BENZENE = "c1ccccc1";

interface Fault {
  /** Handle methods that throw, for molecules with `atoms` heavy atoms (or at least that many). */
  calls: Set<string>;
  atoms: number;
  atLeast?: boolean;
  /** Throw this many times, then never again (default: every time). */
  times?: number;
  make: () => Error;
}

let fault: Fault | undefined;
/** Engine calls that threw, in order. */
let thrown: string[] = [];
/** Engine instances loaded (the first load plus every replacement). */
let loads = 0;

function installFaultyEngine(): void {
  setRdkitModuleLoader(async () => {
    loads += 1;
    const raw = await realLoader();
    const getMol = (raw as RdkitMinimalModule).get_mol.bind(raw);
    return new Proxy(raw, {
      get(target, key) {
        if (key !== "get_mol") return Reflect.get(target, key);
        return (...args: [string, string?]) => {
          const mol = getMol(...args);
          if (!mol) return mol;
          return new Proxy(mol, {
            get(handle, name) {
              const value = Reflect.get(handle, name, handle) as unknown;
              if (typeof value !== "function") return value;
              return (...params: unknown[]) => {
                if (fault && typeof name === "string" && fault.calls.has(name) && (fault.times ?? 1) > 0) {
                  const atoms = (handle as unknown as { get_num_atoms(): number }).get_num_atoms();
                  if (fault.atLeast ? atoms >= fault.atoms : atoms === fault.atoms) {
                    if (fault.times !== undefined) fault.times -= 1;
                    thrown.push(name);
                    throw fault.make();
                  }
                }
                return (value as (...a: unknown[]) => unknown).apply(handle, params);
              };
            }
          });
        };
      }
    });
  });
}

const stackOverflow = (...calls: string[]): Fault => ({
  calls: new Set(calls),
  atoms: LAURIC_ACID_ATOMS,
  make: () => new RangeError("Maximum call stack size exceeded")
});

let counter = 0;
function request(value: string, recover = true, isCancelled?: () => boolean): AnalyzeStructureRequest {
  counter += 1;
  return {
    format: "smiles",
    value,
    runId: `stack-overflow-${counter}`,
    startedAt: "2026-12-19T00:00:00.000Z",
    ...(recover ? { recoverFromStackOverflow: true } : {}),
    ...(isCancelled ? { isCancelled } : {})
  };
}

const chain = (atoms: number) => "C".repeat(atoms);

/** A long fatty acid of 200 heavy atoms (198 C, 2 O): over the floor, so an overflow on it teaches a ceiling. */
const BIG_ACID = `${chain(197)}C(=O)O`;
const BIG_ATOMS = 200;
/** A different, branched acid with the same heavy-atom count. */
const BIG_BRANCHED = `CC(C)${chain(194)}C(=O)O`;
/** The ceiling an overflow at 200 heavy atoms teaches: floor(200 × 0.9). */
const BIG_CEILING = 180;

const overflowAt = (atoms: number, atLeast = false): Fault => ({
  calls: new Set(["get_inchi"]),
  atoms,
  atLeast,
  make: () => new RangeError("Maximum call stack size exceeded")
});

const byId = (results: readonly AnalysisResult[]) => new Map(results.map((result) => [result.id, result]));

/** Status and value of a result, for comparing two runs. */
function summary(result: AnalysisResult): unknown {
  return { status: result.status, value: "value" in result ? result.value : undefined,
    formula: "formula" in result ? result.formula : undefined };
}

function expectDeclinedForSize(result: AnalysisResult | undefined, operation: string): void {
  expect(result?.status).toBe("unsupported");
  // No payload: a null value, or an empty site list for the pKa.
  if (result?.kind === "ionization") {
    expect([result.sites, result.unassessed]).toEqual([[], []]);
  } else {
    expect(result && "value" in result ? result.value : "missing").toBeNull();
  }
  expect(result?.applicability.reasons).toEqual([
    `This structure is too large for ${operation} on this computer, so it was not calculated.`
  ]);
  expect(result?.applicability.unsupportedFeatures).toEqual([`structure too large for ${operation}`]);
  expect(result?.warnings.map((entry) => entry.code)).toEqual([ENGINE_SIZE_REFUSAL_CODE]);
}

beforeEach(() => {
  // A fresh front per test: its own replacement budget, so one test's replacements never pause the next.
  installNodeIsoSpecModuleLoader();
  installFaultyEngine();
  resetStackOverflowMemoForTesting();
  fault = undefined;
  thrown = [];
  loads = 0;
});

afterAll(() => {
  resetRdkitForTesting();
  resetStackOverflowMemoForTesting();
});

describe("a stack overflow in one engine call", () => {
  it("declines InChI and InChIKey as too large and shows everything else as before", async () => {
    const baseline = await analyzeStructure(request(LAURIC_ACID, false));
    fault = stackOverflow("get_inchi");
    const run = await analyzeStructure(request(LAURIC_ACID));

    expect(thrown).toEqual(["get_inchi"]);
    expect(loads, "one replacement for the one overflow").toBe(2);
    const results = byId(run.results);
    expectDeclinedForSize(results.get("rdkit.inchi"), "InChI");
    expectDeclinedForSize(results.get("rdkit.inchikey"), "InChI");

    const composition = results.get("rdkit.composition");
    expect(composition?.status).toBe("ok");
    expect(composition && "formula" in composition ? composition.formula : undefined).toBe("C12H24O2");
    const exact = results.get("rdkit.monoisotopic-mass");
    expect(exact?.status).toBe("ok");
    expect(exact && "value" in exact ? exact.value : undefined).toBeCloseTo(200.17763, 4);
    expect(results.get("rdkit.canonical-smiles")?.status).toBe("ok");

    // Every other line is exactly what the run without the fault reported: no line went missing and
    // none was replaced by another number.
    const before = byId(baseline.results);
    expect([...results.keys()].sort()).toEqual([...before.keys()].sort());
    for (const [id, result] of results) {
      if (id === "rdkit.inchi" || id === "rdkit.inchikey") continue;
      expect(summary(result), id).toEqual(summary(before.get(id)!));
    }

    // In the Inspector's report the line reads as too large, under "Not computed", never as failed.
    const notComputed = buildAnalysisReport(run).sections.find((section) => section.title === "Not computed");
    expect(notComputed && "rows" in notComputed ? notComputed.rows : []).toContainEqual([
      "InChI", "unsupported", "This structure is too large for InChI on this computer, so it was not calculated."
    ]);
    expect(run.results.some((result) => result.status === "failed")).toBe(false);
  });

  it("declines canonical SMILES, and only lines that need SMILES, as too large", async () => {
    const baseline = await analyzeStructure(request(LAURIC_ACID, false));
    fault = stackOverflow("get_smiles");
    const run = await analyzeStructure(request(LAURIC_ACID));

    expect(thrown).toEqual(["get_smiles"]);
    const results = byId(run.results);
    expectDeclinedForSize(results.get("rdkit.canonical-smiles"), "SMILES");
    expect(results.get("rdkit.composition")?.status).toBe("ok");
    expect(results.get("rdkit.monoisotopic-mass")?.status).toBe("ok");
    expect(results.get("rdkit.inchi")?.status).toBe("ok");
    expect(results.get("rdkit.inchikey")?.status).toBe("ok");

    // A line that changed changed ONLY to the size decline (the pKa reads the canonical tautomer,
    // which compares SMILES): never to a different number, never to "failed" or missing.
    const before = byId(baseline.results);
    expect([...results.keys()].sort()).toEqual([...before.keys()].sort());
    for (const [id, result] of results) {
      if (JSON.stringify(summary(result)) === JSON.stringify(summary(before.get(id)!))) continue;
      expectDeclinedForSize(result, "SMILES");
    }
  });

  it("costs one replacement once: the same structure again, six times, then benzene in full", async () => {
    fault = stackOverflow("get_inchi");
    for (let attempt = 0; attempt < 7; attempt += 1) {
      const run = await analyzeStructure(request(LAURIC_ACID));
      expectDeclinedForSize(byId(run.results).get("rdkit.inchi"), "InChI");
      expect(byId(run.results).get("rdkit.composition")?.status).toBe("ok");
    }
    expect(thrown, "later runs skip the call before entering the engine").toEqual(["get_inchi"]);
    expect(loads, "the first load and one replacement, never paused").toBe(2);

    const benzene = byId((await analyzeStructure(request(BENZENE))).results);
    expect(benzene.get("rdkit.inchi")?.status).toBe("ok");
    expect(benzene.get("rdkit.inchikey")?.status).toBe("ok");
    expect([...benzene.values()].some((result) => result.status === "failed")).toBe(false);
  });

  it("learns the size with a margin: a structure that large skips the call up front, a smaller one is unaffected", async () => {
    fault = overflowAt(BIG_ATOMS);
    await analyzeStructure(request(BIG_ACID));
    expect(stackOverflowCeilingsForTesting()).toEqual(new Map([["get_inchi", BIG_CEILING]]));
    // Another structure with the same heavy-atom count: declined without entering the engine.
    const other = byId((await analyzeStructure(request(BIG_BRANCHED))).results);
    expectDeclinedForSize(other.get("rdkit.inchi"), "InChI");
    expect(other.get("rdkit.composition")?.status).toBe("ok");
    // The margin's cost: 185 heavy atoms would not have overflowed (the fault is at exactly 200), yet
    // it is at or above the ceiling, so it is declined rather than tried.
    expectDeclinedForSize(byId((await analyzeStructure(request(chain(185)))).results).get("rdkit.inchi"), "InChI");
    expect(thrown).toEqual(["get_inchi"]);
    expect(loads).toBe(2);
    // One heavy atom under the ceiling: InChI is computed as usual.
    const smaller = byId((await analyzeStructure(request(chain(BIG_CEILING - 1)))).results);
    expect(smaller.get("rdkit.inchi")?.status).toBe("ok");
    expect(loads).toBe(2);
  });

  it("editing a big structure costs one replacement, not one per edit: then benzene in full", async () => {
    // Every structure of 200 heavy atoms or more overflows in InChI, as a big sheet does on WebKit's
    // worker stack.
    fault = overflowAt(BIG_ATOMS, true);
    const edits = [200, 201, 203, 202, 206, 210, 215, 222, 230];
    expect(edits.length).toBeGreaterThan(RDKIT_ENGINE_MAX_REPLACEMENTS);
    for (const atoms of edits) {
      const results = byId((await analyzeStructure(request(chain(atoms)))).results);
      expectDeclinedForSize(results.get("rdkit.inchi"), "InChI");
      expect(results.get("rdkit.composition")?.status, `C${atoms}`).toBe("ok");
      expect(results.get("rdkit.canonical-smiles")?.status, `C${atoms}`).toBe("ok");
    }
    expect(thrown, "only the first big structure entered the overflowing call").toEqual(["get_inchi"]);
    expect(loads - 1, "replacements stay below the pause").toBeLessThan(RDKIT_ENGINE_MAX_REPLACEMENTS);
    expect(loads).toBe(2);

    const benzene = byId((await analyzeStructure(request(BENZENE))).results);
    expect(benzene.get("rdkit.inchi")?.status).toBe("ok");
    expect(benzene.get("rdkit.inchikey")?.status).toBe("ok");
    expect([...benzene.values()].some((result) => result.status === "failed" || result.status === "unsupported" &&
      result.warnings.some((entry) => entry.code === ENGINE_SIZE_REFUSAL_CODE))).toBe(false);
    const smaller = byId((await analyzeStructure(request(chain(BIG_CEILING - 1)))).results);
    expect(smaller.get("rdkit.inchi")?.status, "below every ceiling: never affected").toBe("ok");
  });

  it("shrinking edits of a structure that overflowed cost no further replacement (the 10% margin)", async () => {
    // The sizes the re-review named, under a lowered floor: overflow at 60 with a real limit of 50.
    setStackOverflowCeilingFloorForTesting(10);
    fault = overflowAt(50, true);
    expectDeclinedForSize(byId((await analyzeStructure(request(chain(60)))).results).get("rdkit.inchi"), "InChI");
    expect(stackOverflowCeilingsForTesting().get("get_inchi")).toBe(54);
    for (const atoms of [59, 57, 55]) {
      const results = byId((await analyzeStructure(request(chain(atoms)))).results);
      expectDeclinedForSize(results.get("rdkit.inchi"), "InChI");
      expect(results.get("rdkit.composition")?.status, `C${atoms}`).toBe("ok");
    }
    expect(thrown).toEqual(["get_inchi"]);
    expect(loads, "one replacement for the first overflow, none for the edits").toBe(2);
  });

  it("shrinking edits at real sizes cost no further replacement either", async () => {
    fault = overflowAt(170, true);
    await analyzeStructure(request(chain(BIG_ATOMS)));
    expect(stackOverflowCeilingsForTesting().get("get_inchi")).toBe(BIG_CEILING);
    for (const atoms of [199, 190, 181, BIG_CEILING]) {
      expectDeclinedForSize(byId((await analyzeStructure(request(chain(atoms)))).results).get("rdkit.inchi"), "InChI");
    }
    expect(thrown).toEqual(["get_inchi"]);
    expect(loads).toBe(2);
    // Under the ceiling but still over the real limit: tried, overflows once more, and the ceiling falls.
    expectDeclinedForSize(byId((await analyzeStructure(request(chain(179)))).results).get("rdkit.inchi"), "InChI");
    expect(thrown).toHaveLength(2);
    expect(stackOverflowCeilingsForTesting().get("get_inchi")).toBe(161);
    expect(loads).toBe(3);
  });

  it("lowers a ceiling when a smaller structure overflows", async () => {
    fault = overflowAt(160, true);
    await analyzeStructure(request(chain(240)));
    expect(stackOverflowCeilingsForTesting().get("get_inchi")).toBe(216);
    await analyzeStructure(request(chain(BIG_ATOMS)));
    expect(stackOverflowCeilingsForTesting().get("get_inchi")).toBe(BIG_CEILING);
    expect(thrown).toEqual(["get_inchi", "get_inchi"]);
    await analyzeStructure(request(chain(190)));
    expect(thrown).toHaveLength(2);
  });

  it("learns no ceiling under the floor: a RangeError on a 40-atom structure declines only that structure", async () => {
    // Any RangeError is recovered by class, a stack overflow or not.
    const small = `${chain(39)}O`;
    fault = { calls: new Set(["get_inchi"]), atoms: 40, times: 1, make: () => new RangeError("Invalid array length") };
    const first = byId((await analyzeStructure(request(small))).results);
    expectDeclinedForSize(first.get("rdkit.inchi"), "InChI");
    expect(first.get("rdkit.composition")?.status).toBe("ok");
    expect(loads).toBe(2);
    expect(stackOverflowCeilingsForTesting().size, "under the floor: no ceiling").toBe(0);
    // The same text is remembered exactly and skips the call without entering the engine.
    expectDeclinedForSize(byId((await analyzeStructure(request(small))).results).get("rdkit.inchi"), "InChI");
    expect(thrown).toEqual(["get_inchi"]);
    // Every other structure from 40 to 149 heavy atoms gets its InChI.
    for (const atoms of [40, 41, 100, RDKIT_STACK_OVERFLOW_CEILING_FLOOR - 1]) {
      const results = byId((await analyzeStructure(request(chain(atoms)))).results);
      expect(results.get("rdkit.inchi")?.status, `C${atoms}`).toBe("ok");
      expect(results.get("rdkit.inchikey")?.status, `C${atoms}`).toBe("ok");
    }
    expect(loads).toBe(2);
  });

  it("skips a second overflowing call too, up to the bound", async () => {
    fault = stackOverflow("get_inchi", "get_smiles");
    const run = await analyzeStructure(request(LAURIC_ACID));
    expect(new Set(thrown)).toEqual(new Set(["get_inchi", "get_smiles"]));
    expect(thrown).toHaveLength(2);
    const results = byId(run.results);
    expectDeclinedForSize(results.get("rdkit.inchi"), "InChI");
    expectDeclinedForSize(results.get("rdkit.canonical-smiles"), "SMILES");
    expect(results.get("rdkit.composition")?.status).toBe("ok");
  });

  it("keeps the plain failure past the bound (four replacements), and does not crash the engine again for that structure", async () => {
    fault = { ...stackOverflow("get_inchi", "get_smiles", "get_canonical_tautomer_molblock", "get_substruct_matches"), atoms: BIG_ATOMS };
    await expect(analyzeStructure(request(BIG_ACID))).rejects.toThrow(RDKIT_ENGINE_FAILURE_MESSAGE);
    await ensureRdkit();
    expect(thrown).toHaveLength(4);
    expect(loads, "the worst case: three recovered overflows and the fourth that ends recovery").toBe(5);
    // The repeat is refused without entering the engine, and its sentence does not claim a restart.
    const repeat = analyzeStructure(request(BIG_ACID));
    await expect(repeat).rejects.toBeInstanceOf(RdkitStackOverflowRefusedError);
    await expect(repeat).rejects.toThrow(RDKIT_STACK_OVERFLOW_REFUSED_MESSAGE);
    expect(RDKIT_STACK_OVERFLOW_REFUSED_MESSAGE).not.toMatch(/restart/i);
    await ensureRdkit();
    expect(thrown, "the repeat is refused without entering the engine").toHaveLength(4);
    expect(loads).toBe(5);
    // Another structure of that size skips all four calls up front, at no cost.
    const other = await analyzeStructure(request(BIG_BRANCHED));
    expectDeclinedForSize(byId(other.results).get("rdkit.inchi"), "InChI");
    expect(thrown).toHaveLength(4);
    expect(loads).toBe(5);
    fault = undefined;
    expect((await analyzeStructure(request(BENZENE))).status).not.toBe("failed");
  });

  it("keeps the plain failure when the call is one no report can lack (the structure's JSON)", async () => {
    fault = stackOverflow("get_json");
    await expect(analyzeStructure(request(LAURIC_ACID))).rejects.toThrow(RDKIT_ENGINE_FAILURE_MESSAGE);
    await ensureRdkit();
    expect(thrown).toEqual(["get_json"]);
    expect(loads).toBe(2);
  });

  it("keeps today's failure for a WebAssembly trap, and never remembers it", async () => {
    fault = { calls: new Set(["get_inchi"]), atoms: LAURIC_ACID_ATOMS, make: () => new WebAssembly.RuntimeError("unreachable") };
    const first = analyzeStructure(request(LAURIC_ACID));
    await expect(first).rejects.toBeInstanceOf(RdkitEngineFailureError);
    await expect(first).rejects.toThrow(RDKIT_ENGINE_FAILURE_MESSAGE);
    await expect(analyzeStructure(request(LAURIC_ACID))).rejects.toThrow(RDKIT_ENGINE_FAILURE_MESSAGE);
    expect(thrown, "a trap is not skipped next time").toEqual(["get_inchi", "get_inchi"]);
    expect(stackOverflowMemoSizeForTesting()).toBe(0);
  });

  it("leaves a caller that did not ask for recovery (validation, the CLI) with today's failure", async () => {
    fault = stackOverflow("get_inchi");
    await expect(analyzeStructureDetailed(request(LAURIC_ACID, false))).rejects.toThrow(RDKIT_ENGINE_FAILURE_MESSAGE);
    expect(stackOverflowMemoSizeForTesting()).toBe(0);
    // And the recovery's memo does not leak into it either.
    await analyzeStructure(request(LAURIC_ACID));
    await expect(analyzeStructureDetailed(request(LAURIC_ACID, false))).rejects.toThrow(RDKIT_ENGINE_FAILURE_MESSAGE);
  });

  it("bounds the memo", async () => {
    const { readStackOverflowMemo, writeStackOverflowMemo } = await import("./engineCallSkips");
    for (let i = 0; i < RDKIT_STACK_OVERFLOW_MEMO_SIZE + 5; i += 1) {
      writeStackOverflowMemo(`k${i}`, { skipped: ["get_inchi"], refused: false });
      if (i === RDKIT_STACK_OVERFLOW_MEMO_SIZE - 1) readStackOverflowMemo("k0"); // most recently used
    }
    expect(stackOverflowMemoSizeForTesting()).toBe(RDKIT_STACK_OVERFLOW_MEMO_SIZE);
    expect(readStackOverflowMemo("k0")).toBeDefined();
    expect(readStackOverflowMemo("k1")).toBeUndefined();
  });
});

describe("a recovering request that is cancelled", () => {
  it("stops before its next pass, spends no further replacement, and keeps what it learned", async () => {
    fault = stackOverflow("get_inchi", "get_smiles");
    let cancelled = false;
    const run = analyzeStructure(request(LAURIC_ACID, true, () => cancelled));
    cancelled = true; // superseded while its first pass runs
    await expect(run).rejects.toBeInstanceOf(RdkitAnalysisCancelledError);
    await ensureRdkit();
    expect(thrown, "the first pass's overflow, and no rerun").toHaveLength(1);
    expect(loads).toBe(2);
    // The superseding request benefits from the overflow already paid for.
    const next = byId((await analyzeStructure(request(LAURIC_ACID))).results);
    expect(next.get("rdkit.composition")?.status).toBe("ok");
    expect(thrown).toHaveLength(2);
    expect(loads).toBe(3);
  });

  it("is unaffected while not cancelled", async () => {
    fault = stackOverflow("get_inchi");
    const run = await analyzeStructure(request(LAURIC_ACID, true, () => false));
    expectDeclinedForSize(byId(run.results).get("rdkit.inchi"), "InChI");
  });
});

describe("a recovering request whose engine another request retired", () => {
  it("waits for the replacement and runs again: an overlapping small structure still gets its report", async () => {
    fault = stackOverflow("get_inchi");
    await ensureRdkit();
    const [big, small] = await Promise.all([
      analyzeStructure(request(LAURIC_ACID)),
      analyzeStructure(request(BENZENE))
    ]);
    expectDeclinedForSize(byId(big.results).get("rdkit.inchi"), "InChI");
    const benzene = byId(small.results);
    expect(benzene.get("rdkit.inchi")?.status).toBe("ok");
    expect([...benzene.values()].some((result) => result.status === "failed")).toBe(false);
    expect(loads).toBe(2);
  });

  it.each([
    ["retired", () => new RdkitEngineRetiredError()],
    ["restarting", () => new RdkitEngineRestartingError()]
  ])("retries once after the engine was %s, without a replacement", async (_kind, make) => {
    await ensureRdkit();
    fault = { calls: new Set(["get_inchi"]), atoms: 6, times: 1, make };
    const run = byId((await analyzeStructure(request(BENZENE))).results);
    expect(run.get("rdkit.inchi")?.status).toBe("ok");
    expect(thrown).toEqual(["get_inchi"]);
    expect(loads).toBe(1);
  });

  it("retries only once", async () => {
    await ensureRdkit();
    fault = { calls: new Set(["get_inchi"]), atoms: 6, make: () => new RdkitEngineRetiredError() };
    await expect(analyzeStructure(request(BENZENE))).rejects.toBeInstanceOf(RdkitEngineRetiredError);
    expect(thrown).toEqual(["get_inchi", "get_inchi"]);
  });

  it("never waits out a paused engine", async () => {
    await ensureRdkit();
    fault = { calls: new Set(["get_inchi"]), atoms: 6, times: 2, make: () => new RdkitEngineUnavailableError(Date.now() + 60_000) };
    await expect(analyzeStructure(request(BENZENE))).rejects.toBeInstanceOf(RdkitEngineUnavailableError);
    expect(thrown).toEqual(["get_inchi"]);
  });

  it("stops instead of waiting when cancelled", async () => {
    await ensureRdkit();
    fault = { calls: new Set(["get_inchi"]), atoms: 6, times: 1, make: () => new RdkitEngineRetiredError() };
    await expect(analyzeStructure(request(BENZENE, true, () => true))).rejects.toBeInstanceOf(RdkitAnalysisCancelledError);
    expect(thrown).toEqual(["get_inchi"]);
  });
});
