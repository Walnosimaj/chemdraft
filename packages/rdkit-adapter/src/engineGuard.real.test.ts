/**
 * The engine guard and the 8 MB stack on the real vendored RDKit_minimal.wasm.
 *
 * Every case here failed on 1.2.4: InChI on the 306-atom sheet damaged the engine so caffeine was then
 * rejected, Validate on the 328-atom sheet hung, a 1,044-carbon chain gave an empty SMILES, and a
 * 3,001-carbon SMILES trapped and broke every later call. The forced failures make the engine really
 * trap (stack pointer moved to the bottom of memory) or really throw a C++ exception.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createRdkitAdapter } from "./adapter";
import { analyzeStructureDetailed, type AnalyzeStructureRequest } from "./analysis";
import { compositionFromRdkitJson, type RdkitJson } from "./composition";
import {
  ensureRdkit,
  resetRdkitForTesting,
  setRdkitModuleLoader,
  type RdkitJsMol,
  type RdkitMinimalModule
} from "./conformer";
import {
  RDKIT_CHAIN_ATOM_LIMIT,
  RDKIT_ENGINE_FAILURE_MESSAGE,
  RdkitEngineFailureError,
  RdkitEngineRestartingError,
  RdkitEngineRetiredError,
  RdkitStructureTooLargeError,
  isRdkitEngineError,
  isRetiredRdkitHandleForTesting,
  rdkitEngineInstanceKey,
  rdkitEngineRawModuleForTesting
} from "./engineGuard";
import {
  RDKIT_ENGINE_STACK_BYTES,
  RDKIT_STACK_POINTER_EXPORT,
  RdkitEngineLoadError,
  createLargeStackRdkitLoader,
  exportStackPointer,
  rdkitEngineStackForTesting,
  readGlueExportNames,
  type RdkitGlueFactory
} from "./engineStack";
import { computeStructureIdentifiers } from "./identifiers";
import { PINNED_RDKIT_WASM_SHA256 } from "./methods";
import { installNodeRdkitModuleLoader } from "./node";

const glueUrl = new URL("../vendor/RDKit_minimal.js", import.meta.url);
const wasmUrl = new URL("../vendor/RDKit_minimal.wasm", import.meta.url);
const glueSource = readFileSync(glueUrl, "utf8");
const wasmBytes = new Uint8Array(readFileSync(wasmUrl));
const createFactory = () => new Function("require", "__dirname", `${glueSource}\n;return initRDKitModule;`)(
  createRequire(import.meta.url), dirname(fileURLToPath(glueUrl))) as RdkitGlueFactory;

const CAFFEINE = "CN1C=NC2=C1C(=O)N(C(=O)N2C)C";
const CAFFEINE_KEY = "RYYVLZVUVIJVGH-UHFFFAOYSA-N";

/** Parallelogram of a x b fused six-membered rings, saturated carbon: 2(a+1)(b+1)-2 atoms. */
function sheetMolfile(a: number, b: number): string {
  const index = new Map<string, number>();
  const atoms: Array<{ x: number; y: number }> = [];
  const bonds: Array<[number, number]> = [];
  const columns = 2 * a + 2;
  for (let j = 0; j <= b; j += 1) for (let i = 0; i < columns; i += 1) {
    if ((j === 0 && i === 0) || (j === b && i === columns - 1)) continue;
    index.set(`${j}:${i}`, atoms.length + 1);
    atoms.push({ x: (i + j) * 0.866, y: -(j * 1.5 + (i % 2 ? 0.5 : 0)) });
  }
  for (let j = 0; j <= b; j += 1) for (let i = 0; i < columns; i += 1) {
    const me = index.get(`${j}:${i}`);
    if (!me) continue;
    const next = index.get(`${j}:${i + 1}`);
    if (next) bonds.push([me, next]);
    const down = i % 2 === 1 ? index.get(`${j + 1}:${i - 1}`) : undefined;
    if (down) bonds.push([me, down]);
  }
  return v3000(atoms, bonds);
}

function chainMolfile(n: number): string {
  return v3000(Array.from({ length: n }, (_, i) => ({ x: i * 0.866, y: i % 2 ? 0.5 : 0 })),
    Array.from({ length: n - 1 }, (_, i): [number, number] => [i + 1, i + 2]));
}

function v3000(atoms: Array<{ x: number; y: number }>, bonds: Array<[number, number]>): string {
  return [
    "", "  engineGuard.real.test", "", "  0  0  0     0  0            999 V3000", "M  V30 BEGIN CTAB",
    `M  V30 COUNTS ${atoms.length} ${bonds.length} 0 0 0`, "M  V30 BEGIN ATOM",
    ...atoms.map((atom, i) => `M  V30 ${i + 1} C ${atom.x.toFixed(4)} ${atom.y.toFixed(4)} 0 0`),
    "M  V30 END ATOM", "M  V30 BEGIN BOND",
    ...bonds.map(([from, to], i) => `M  V30 ${i + 1} 1 ${from} ${to}`),
    "M  V30 END BOND", "M  V30 END CTAB", "M  END", ""
  ].join("\n");
}

const ZERO_ATOM_MOLFILE = "\n  empty\n\n  0  0  0  0  0  0  0  0  0  0999 V2000\nM  END\n";

interface FullMol extends RdkitJsMol {
  get_inchi(): string;
  get_json(): string;
  get_smiles(): string;
}
type FullModule = RdkitMinimalModule & { get_inchikey_for_inchi(inchi: string): string };

function withMol<T>(rdkit: RdkitMinimalModule, structure: string, read: (mol: FullMol) => T, details?: string): T {
  // Embind picks the overload by argument count, so an absent details argument must stay absent.
  const mol = (details === undefined ? rdkit.get_mol(structure) : rdkit.get_mol(structure, details)) as FullMol | null;
  if (!mol) throw new Error(`could not parse ${structure.slice(0, 20)}`);
  try { return read(mol); } finally { mol.delete(); }
}

/** Toluene and caffeine read back exactly, through the given module object. */
function expectHealthy(rdkit: RdkitMinimalModule): void {
  expect(withMol(rdkit, "Cc1ccccc1", (mol) => mol.get_smiles())).toBe("Cc1ccccc1");
  withMol(rdkit, CAFFEINE, (mol) => {
    expect(compositionFromRdkitJson(JSON.parse(mol.get_json()) as RdkitJson).formula).toBe("C8H10N4O2");
    expect((rdkit as FullModule).get_inchikey_for_inchi(mol.get_inchi())).toBe(CAFFEINE_KEY);
  });
}

function stackOf(front: RdkitMinimalModule) {
  const raw = rdkitEngineRawModuleForTesting(front);
  const stack = raw && rdkitEngineStackForTesting(raw);
  if (!stack) throw new Error("no moved stack recorded for the current instance");
  return stack;
}

function request(value: string, format: AnalyzeStructureRequest["format"] = "smiles"): AnalyzeStructureRequest {
  return { format, value, runId: "engine-guard-real", startedAt: "2026-12-15T00:00:00.000Z" };
}

let consoleError: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  installNodeRdkitModuleLoader();
  return () => consoleError.mockRestore();
});
afterAll(() => resetRdkitForTesting());

describe("the 8 MB stack", () => {
  it("leaves the vendored files and their pin unchanged", () => {
    expect(createHash("sha256").update(wasmBytes).digest("hex")).toBe(PINNED_RDKIT_WASM_SHA256);
    expect(createHash("sha256").update(glueSource).digest("hex"))
      .toBe("c2b2d83f30eb3c7de81c8dba85bcb5a7889af5c5180f4ac404bd56414b2b8867");
  });

  it("adds exactly one export, of the stack pointer, to the bytes in memory", () => {
    const original = WebAssembly.Module.exports(new WebAssembly.Module(wasmBytes));
    const { bytes, stackBase } = exportStackPointer(wasmBytes);
    const patched = WebAssembly.Module.exports(new WebAssembly.Module(bytes as Uint8Array<ArrayBuffer>));
    expect(patched).toEqual([...original, { name: RDKIT_STACK_POINTER_EXPORT, kind: "global" }]);
    expect(stackBase).toBe(2_215_664);
    expect(readGlueExportNames(glueSource)).toEqual({ memory: "U", malloc: "Y", stackEnd: "$" });
  });

  it("gives every instance an 8 MB, 16-byte-aligned stack that it returns to after each call", async () => {
    const front = await ensureRdkit();
    const stack = stackOf(front);
    expect(stack.smallBase - stack.smallEnd).toBe(64 * 1024);
    expect(stack.high % 16).toBe(0);
    expect(stack.high - stack.low).toBeGreaterThan(RDKIT_ENGINE_STACK_BYTES - 16);
    expect(stack.high - stack.low).toBeLessThanOrEqual(RDKIT_ENGINE_STACK_BYTES);
    expect(Number(stack.pointer.value) >>> 0).toBe(stack.high);
    expectHealthy(front);
    expect(Number(stack.pointer.value) >>> 0).toBe(stack.high);
  });

  it("fails with a clear load error, never the small stack, when the pinned shape is missing", async () => {
    expect(() => exportStackPointer(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toThrow(RdkitEngineLoadError);
    // A valid module with no globals and no exports: no stack pointer to move.
    expect(() => exportStackPointer(new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]))).toThrow(RdkitEngineLoadError);
    // Already patched once: the name is taken.
    expect(() => exportStackPointer(exportStackPointer(wasmBytes).bytes)).toThrow(RdkitEngineLoadError);
    expect(() => readGlueExportNames("var initRDKitModule = () => {};")).toThrow(RdkitEngineLoadError);

    const glueWithoutNames = createLargeStackRdkitLoader({ glueSource: "", createFactory, readWasm: () => wasmBytes });
    await expect(glueWithoutNames()).rejects.toBeInstanceOf(RdkitEngineLoadError);
    // A factory that skips the start-up hook would run on the small stack: refused.
    const skipsHook = createLargeStackRdkitLoader({
      glueSource, createFactory: () => async () => ({ get_mol: () => null }), readWasm: () => wasmBytes
    });
    await expect(skipsHook()).rejects.toThrow(/did not use the stack-moving start-up step/);
    const unreadable = createLargeStackRdkitLoader({
      glueSource, createFactory, readWasm: () => { throw new Error("disk gone"); }
    });
    await expect(unreadable()).rejects.toBeInstanceOf(RdkitEngineLoadError);
  });

  it("reads and compiles the bytes once per loader; a replacement instance reuses them", async () => {
    let reads = 0;
    const loader = createLargeStackRdkitLoader({ glueSource, createFactory, readWasm: () => { reads++; return wasmBytes; } });
    const first = await loader();
    const second = await loader();
    expect(first).not.toBe(second);
    expect(reads).toBe(1);
    expect(rdkitEngineStackForTesting(second)!.low).not.toBe(0);
  });
});

describe("structures that broke 1.2.4", () => {
  it("InChI on the 306-atom saturated sheet returns a string and the next molecule works", async () => {
    const front = await ensureRdkit();
    const key = rdkitEngineInstanceKey(front);
    const inchi = withMol(front, sheetMolfile(13, 10), (mol) => mol.get_inchi(), JSON.stringify({ removeHs: false }));
    expect(inchi.startsWith("InChI=1S/C306H354/")).toBe(true);
    expectHealthy(front);
    expect(rdkitEngineInstanceKey(front)).toBe(key);
  });

  it("Validate on the 328-atom sheet returns in time, and the next molecule validates", async () => {
    const adapter = createRdkitAdapter();
    const started = performance.now();
    const sheet = await adapter.analyzeStructure({ format: "molfile-v3000", value: sheetMolfile(14, 10) });
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(sheet.validation.valid).toBe(true);
    expect(sheet.properties.formula).toBe("C328H378");
    const caffeine = await adapter.analyzeStructure({ format: "smiles", value: CAFFEINE });
    expect(caffeine.validation.valid).toBe(true);
    expect(caffeine.properties.formula).toBe("C8H10N4O2");
  }, 30_000);

  it("a 1,044-carbon chain never yields an empty SMILES", async () => {
    const front = await ensureRdkit();
    expect(withMol(front, "C".repeat(1_044), (mol) => mol.get_smiles())).toBe("C".repeat(1_044));
    expect(withMol(front, chainMolfile(1_044), (mol) => mol.get_smiles())).toBe("C".repeat(1_044));
    expectHealthy(front);
  });

  it("3,001 carbons are refused for SMILES before the engine is entered, and toluene still parses", async () => {
    const front = await ensureRdkit();
    const key = rdkitEngineInstanceKey(front);
    let caught: unknown;
    withMol(front, "C".repeat(3_001), (mol) => {
      try { mol.get_smiles(); } catch (error) { caught = error; }
    });
    expect(caught).toBeInstanceOf(RdkitStructureTooLargeError);
    expect((caught as Error).message).toBe("This structure is too large for SMILES in this version of ChemDraft " +
      `(a chain of up to 3,001 atoms; the limit is ${RDKIT_CHAIN_ATOM_LIMIT.toLocaleString("en-US")}).`);
    expect(isRdkitEngineError(caught)).toBe(false);
    await expect(computeStructureIdentifiers(chainMolfile(3_001))).rejects.toBeInstanceOf(RdkitStructureTooLargeError);
    expect(rdkitEngineInstanceKey(front)).toBe(key);
    expectHealthy(front);
  });

  it("the full Validate of a 1,000-atom chain completes instead of failing on the V2000 writer", async () => {
    const result = await createRdkitAdapter().analyzeStructure({ format: "molfile-v3000", value: chainMolfile(1_000) });
    expect(result.validation.valid).toBe(true);
    expect(result.properties.formula).toBe("C1000H2002");
    expect(consoleError).not.toHaveBeenCalled();
  }, 30_000);

  it("an empty molecule is no identifier, not an engine failure", async () => {
    await expect(computeStructureIdentifiers(ZERO_ATOM_MOLFILE)).resolves.toBeUndefined();
    expect(consoleError).not.toHaveBeenCalled();
  });
});

describe("a fatal engine error", () => {
  it("retires the instance; the same module object then works and old handles refuse", async () => {
    const front = await ensureRdkit();
    const before = rdkitEngineInstanceKey(front);
    const held = front.get_mol("CCO")!;
    const capturedGetMol = front.get_mol;
    // Put the stack pointer at the bottom of memory: the next engine call really traps.
    stackOf(front).pointer.value = 64;

    let caught: unknown;
    try { front.get_mol("C"); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(RdkitEngineFailureError);
    expect((caught as Error).message).toBe(RDKIT_ENGINE_FAILURE_MESSAGE);
    expect((caught as Error).cause).toBeInstanceOf(WebAssembly.RuntimeError);
    // A synchronous caller while the replacement loads gets a typed refusal, not the dead instance.
    expect(() => front.get_mol("C")).toThrow(RdkitEngineRestartingError);

    expect(await ensureRdkit()).toBe(front);
    expect(rdkitEngineInstanceKey(front)).not.toBe(before);
    expectHealthy(front);
    expect(Number(stackOf(front).pointer.value) >>> 0).toBe(stackOf(front).high);

    expect(isRetiredRdkitHandleForTesting(held)).toBe(true);
    expect(() => held.get_smiles?.()).toThrow(RdkitEngineRetiredError);
    expect(() => held.delete()).not.toThrow();
    expect(() => capturedGetMol("C")).toThrow(RdkitEngineRetiredError);
  });

  it("an escaped C++ exception retires the instance; a BindingError does not", async () => {
    const front = await ensureRdkit();
    const before = rdkitEngineInstanceKey(front);
    const deleted = front.get_mol("CC")!;
    deleted.delete();
    let binding: unknown;
    try { deleted.get_smiles?.(); } catch (error) { binding = error; }
    expect((binding as Error).name).toBe("BindingError");
    expect(isRdkitEngineError(binding)).toBe(false);
    expect(rdkitEngineInstanceKey(front)).toBe(before);

    const empty = front.get_mol(ZERO_ATOM_MOLFILE)!;
    let caught: unknown;
    try { empty.get_json?.(); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(RdkitEngineFailureError);
    // The exception-handling JS API is in Node 26 but not yet in this TypeScript lib.
    expect((caught as Error).cause).toBeInstanceOf((WebAssembly as unknown as { Exception: new () => object }).Exception);
    empty.delete();
    await ensureRdkit();
    expect(rdkitEngineInstanceKey(front)).not.toBe(before);
    expectHealthy(front);
  });

  it("rejects the whole analysis and identifier read, never a per-method failure, and caches start fresh", async () => {
    const realLoader = createLargeStackRdkitLoader({ glueSource, createFactory, readWasm: () => wasmBytes });
    let trapOn: string | undefined;
    // A module whose named handle method really traps: it moves the engine's own stack pointer to the
    // bottom of memory just before calling through to the real binding.
    setRdkitModuleLoader(async () => {
      const raw = await realLoader();
      const stack = rdkitEngineStackForTesting(raw)!;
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
                  if (name === trapOn) { trapOn = undefined; stack.pointer.value = 64; }
                  return (value as (...a: unknown[]) => unknown).apply(handle, params);
                };
              }
            });
          };
        }
      });
    });

    const healthy = await analyzeStructureDetailed(request(CAFFEINE));
    expect(healthy.run.results.some((result) => result.status === "failed")).toBe(false);

    trapOn = "get_inchi";
    await expect(analyzeStructureDetailed(request(CAFFEINE))).rejects.toBeInstanceOf(RdkitEngineFailureError);
    trapOn = "get_inchi";
    await expect(computeStructureIdentifiers(chainMolfile(4))).rejects.toBeInstanceOf(RdkitEngineFailureError);
    trapOn = "get_substruct_matches"; // inside the Joback and ionization pattern loops
    await expect(analyzeStructureDetailed(request(CAFFEINE))).rejects.toBeInstanceOf(RdkitEngineFailureError);

    // The replacement starts with empty per-instance caches (capabilities, ion masses, Joback queries):
    // a full run on it has no failed method and no refusal from a retired handle.
    const after = await analyzeStructureDetailed(request(CAFFEINE));
    expect(after.run.results.filter((result) => result.status === "failed")).toEqual([]);
    expect(JSON.stringify(after.run)).not.toMatch(/restarted|retired/i);
    expect(JSON.stringify(after.run)).toBe(JSON.stringify(healthy.run));
    expectHealthy(await ensureRdkit());
  }, 60_000);
});
