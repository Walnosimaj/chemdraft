/**
 * An analysis that resolved without checking the structure, on the real vendored engine.
 *
 * - The legacy adapter's `analyzeStructure` (what Validate calls) rejects when a method threw, when the
 *   engine wrote an empty canonical SMILES for a structure with atoms, or when a call was refused for
 *   size, so none of these reads as Valid or as Invalid. A structure that does not parse stays Invalid.
 * - The pKa method declines when its canonical form (protomer or tautomer) could not be BUILT, instead
 *   of treating "unavailable" as "unchanged" and answering about the drawn tautomer.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { RDKIT_ANALYSIS_INCOMPLETE_MESSAGE, RdkitAnalysisIncompleteError, createRdkitAdapter } from "./adapter";
import { CANONICAL_FORM_UNAVAILABLE_CODE, ENGINE_SIZE_REFUSAL_CODE, analyzeStructure } from "./analysis";
import { ensureRdkit, resetRdkitForTesting, setRdkitModuleLoader, type RdkitMinimalModule } from "./conformer";
import { RdkitStructureTooLargeError, rdkitEngineRawModuleForTesting } from "./engineGuard";
import { IONIZATION_SITES_METHOD_ID } from "./ionization";
import { installNodeRdkitModuleLoader } from "./node";

const TIMEOUT = 120_000;
type WriterMode = "real" | "empty" | "throws";
const writer: { mode: WriterMode } = { mode: "real" };

class BindingError extends Error {
  constructor(message: string) { super(message); this.name = "BindingError"; }
}

/** The real engine, with each molecule's SMILES writer switchable to "" or to an ordinary throw. */
function switchableWriter(raw: RdkitMinimalModule): RdkitMinimalModule {
  const module = Object.create(raw) as RdkitMinimalModule;
  module.get_mol = (...args: Parameters<RdkitMinimalModule["get_mol"]>) => {
    const mol = raw.get_mol(...args);
    return mol && new Proxy(mol, {
      get(target, key) {
        const value = Reflect.get(target, key) as unknown;
        if (key === "get_smiles" && writer.mode !== "real") {
          return () => {
            if (writer.mode === "throws") throw new BindingError("Function 'get_smiles' called with an invalid argument");
            return "";
          };
        }
        return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
      }
    });
  };
  return module;
}

async function useSwitchableWriter(): Promise<void> {
  installNodeRdkitModuleLoader();
  const raw = rdkitEngineRawModuleForTesting(await ensureRdkit());
  if (!raw) throw new Error("no live engine instance");
  setRdkitModuleLoader(async () => switchableWriter(raw));
  writer.mode = "real";
  // Capabilities are probed once per engine instance, here with the real writer.
  await createRdkitAdapter().analyzeStructure({ format: "smiles", value: "CCO" });
}

const pka = (value: string) => analyzeStructure({
  format: "smiles", value, runId: "pka", startedAt: "2026-12-15T00:00:00.000Z", includeDepiction: false,
  methodIds: [IONIZATION_SITES_METHOD_ID]
});

afterAll(() => { writer.mode = "real"; resetRdkitForTesting(); });

describe("Validate's adapter call on the real engine", () => {
  beforeAll(() => installNodeRdkitModuleLoader());

  it("rejects a structure above the measured size limit instead of reporting it valid", async () => {
    const outcome = createRdkitAdapter().analyzeStructure({ format: "smiles", value: "C".repeat(2_200) });
    await expect(outcome).rejects.toBeInstanceOf(RdkitAnalysisIncompleteError);
    const error = await outcome.then(() => undefined, (rejection: unknown) => rejection as RdkitAnalysisIncompleteError);
    if (!error) throw new Error("expected a rejection");
    expect(error.sizeRefusal).toBe(true);
    expect(error.message).toBe(new RdkitStructureTooLargeError("SMILES", 2_200, 2_100).message);
    // The refusal is a decline with its own code in the run itself, never a "failed" method.
    const run = await analyzeStructure({ format: "smiles", value: "C".repeat(2_200), runId: "size",
      startedAt: "2026-12-15T00:00:00.000Z", includeDepiction: false, methodIds: ["rdkit.canonical-smiles"] });
    expect(run.results[0]).toMatchObject({ status: "unsupported", warnings: [expect.objectContaining({ code: ENGINE_SIZE_REFUSAL_CODE })] });
  }, TIMEOUT);

  it("keeps a structure that does not parse Invalid", async () => {
    const result = await createRdkitAdapter().analyzeStructure({ format: "smiles", value: "C1CC" });
    expect(result.validation.valid).toBe(false);
    expect(result.validation.errors[0]?.code).toBe("structure.parse_failed");
  }, TIMEOUT);
});

describe("with the engine's SMILES writer failing", () => {
  beforeAll(useSwitchableWriter, TIMEOUT);

  it("rejects an empty canonical SMILES for a structure with atoms instead of reporting it valid", async () => {
    writer.mode = "empty";
    try {
      const outcome = createRdkitAdapter().analyzeStructure({ format: "smiles", value: "CCO" });
      await expect(outcome).rejects.toThrow(RDKIT_ANALYSIS_INCOMPLETE_MESSAGE);
      await expect(outcome).rejects.toMatchObject({ name: "RdkitAnalysisIncompleteError", sizeRefusal: false });
    } finally { writer.mode = "real"; }
  }, TIMEOUT);

  it("rejects a method that threw instead of reporting the structure Invalid with the raw wording", async () => {
    writer.mode = "throws";
    try {
      const outcome = createRdkitAdapter().analyzeStructure({ format: "smiles", value: "CCO" });
      await expect(outcome).rejects.toThrow(RDKIT_ANALYSIS_INCOMPLETE_MESSAGE);
      const error = await outcome.then(() => undefined, (rejection: unknown) => rejection as Error);
      if (!error) throw new Error("expected a rejection");
      expect(error.message).not.toMatch(/BindingError|get_smiles/);
    } finally { writer.mode = "real"; }
    // The same structure with the writer working is checked and valid.
    const result = await createRdkitAdapter().analyzeStructure({ format: "smiles", value: "CCO" });
    expect(result.validation.valid).toBe(true);
  }, TIMEOUT);

  it("declines the pKa when the tautomer's identity came back empty, instead of reading the drawn enol", async () => {
    // With the writer working, cyclohexenol's canonical tautomer is cyclohexanone, which has no listed site.
    const real = await pka("OC1=CCCCC1");
    expect(real.results.some(result => result.status === "ok")).toBe(false);
    writer.mode = "empty";
    try {
      const run = await pka("OC1=CCCCC1");
      expect(run.results.some(result => result.status === "ok")).toBe(false);
      expect(run.results[0]).toMatchObject({
        status: "unsupported", warnings: [expect.objectContaining({ code: CANONICAL_FORM_UNAVAILABLE_CODE })]
      });
    } finally { writer.mode = "real"; }
  }, TIMEOUT);
});

describe("pKa when the canonical form cannot be built", () => {
  beforeAll(() => { resetRdkitForTesting(); installNodeRdkitModuleLoader(); });

  it("declines past the V2000 size instead of publishing the drawn enol's pKa", async () => {
    // 999 atoms: the tautomer is built (cyclohexanone), and there is no site.
    const fits = await pka(`${"C".repeat(992)}C1CCC=C(O)C1`);
    expect(fits.results.some(result => result.status === "ok")).toBe(false);
    expect(fits.results.some(result => result.warnings.some(entry => entry.code === CANONICAL_FORM_UNAVAILABLE_CODE))).toBe(false);
    // 1,000 atoms: the V2000 writer cannot hold it, so neither form can be built; no -5.3 enol pKa.
    const tooLarge = await pka(`${"C".repeat(993)}C1CCC=C(O)C1`);
    expect(tooLarge.results).toHaveLength(1);
    expect(tooLarge.results[0]).toMatchObject({ status: "unsupported", kind: "ionization", sites: [] });
    const notice = tooLarge.results[0]!.warnings.find(entry => entry.code === CANONICAL_FORM_UNAVAILABLE_CODE);
    expect(notice?.message).toContain("more than 999 atoms or bonds");
  }, TIMEOUT);
});
