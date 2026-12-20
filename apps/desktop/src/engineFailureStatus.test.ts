import { afterAll, describe, expect, it } from "vitest";
import {
  RDKIT_ENGINE_FAILURE_MESSAGE,
  RdkitEngineFailureError,
  RdkitEngineLoadError,
  RdkitEngineRestartingError,
  RdkitEngineRetiredError,
  RdkitEngineUnavailableError,
  RdkitStackOverflowRefusedError,
  RdkitStructureTooLargeError,
  isRdkitEngineError
} from "@chemdraft/rdkit-adapter";
import type { AnalysisRun } from "@chemdraft/analysis-core";
import { RDKIT_ANALYSIS_INCOMPLETE_MESSAGE, RdkitAnalysisIncompleteError, createRdkitAdapter } from "@chemdraft/rdkit-adapter/adapter";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import { setIsoSpecModuleLoader } from "@chemdraft/isospec-adapter";
import { installNodeIsoSpecModuleLoader } from "@chemdraft/isospec-adapter/node";
import {
  VALIDATE_NO_ISOTOPE_PATTERN_LINE,
  formatAnalysisRunStatus,
  formatAnalysisStatus,
  validationNotCheckedReport,
  validationResultReport
} from "./documentWindow/status/statusText";
import {
  ENGINE_LOAD_FAILED_SENTENCE,
  ENGINE_STEP_FAILED_SENTENCE,
  ENGINE_STEP_UNFINISHED_SENTENCE,
  containsRawEngineWording,
  engineFailureSentence,
  errorStatusText,
  errorStatusTextAfterChange,
  isEngineFailure,
  isEngineStateError,
  isTransientEngineFailure,
  withoutRawEngineWording,
  withoutRawEngineWordingAfterChange
} from "./engineFailureStatus";

const RAW_WORDS = /WebAssembly|call_indirect|out of bounds|table index|\[object/i;

function rawTrap(message = "table index is out of bounds"): Error {
  return new WebAssembly.RuntimeError(message);
}

describe("engineFailureSentence", () => {
  const typed = [
    new RdkitEngineFailureError(rawTrap(), "get_inchi"),
    new RdkitEngineRetiredError(),
    new RdkitEngineRestartingError(),
    new RdkitEngineUnavailableError(Date.now() + 60_000)
  ];

  it("recognises every typed engine error exactly as the engine guard does, and gives its own sentence", () => {
    for (const error of typed) {
      expect(isEngineStateError(error)).toBe(isRdkitEngineError(error));
      expect(isEngineStateError(error)).toBe(true);
      expect(engineFailureSentence(error)).toBe(error.message);
      expect(isTransientEngineFailure(error)).toBe(true);
    }
    expect(errorStatusText(typed[0])).toBe(RDKIT_ENGINE_FAILURE_MESSAGE);
    // Plain errors are not engine-state errors in either test.
    expect(isEngineStateError(new Error("x"))).toBe(isRdkitEngineError(new Error("x")));
  });

  it("gives a size refusal its own sentence, and does not count it as a transient failure", () => {
    const refusal = new RdkitStructureTooLargeError("SMILES", 3001, 2100);
    expect(engineFailureSentence(refusal)).toBe(refusal.message);
    expect(isEngineFailure(refusal)).toBe(true);
    expect(isTransientEngineFailure(refusal)).toBe(false);
  });

  it("shows a remembered stack-overflow refusal's own plain sentence, which claims no restart and is not transient", () => {
    // The only stack-overflow error an analysis rejects with apart from the guard's own failure (the
    // skipped-call refusal stays inside the adapter's run).
    const refused = new RdkitStackOverflowRefusedError();
    expect(errorStatusText(refused)).toBe(refused.message);
    expect(refused.message).not.toMatch(/restart/i);
    expect(isEngineStateError(refused)).toBe(false);
    expect(isTransientEngineFailure(refused)).toBe(false);
  });

  it("never passes raw engine wording through", () => {
    const raw: unknown[] = [
      rawTrap(),
      rawTrap("Out of bounds call_indirect"),
      new WebAssembly.CompileError("WebAssembly.Module(): expected magic word"),
      new Error("[object WebAssembly.Exception]"),
      new Error("memory access out of bounds"),
      { some: "object" },
      "table index is out of bounds"
    ];
    for (const error of raw) {
      expect(engineFailureSentence(error)).toBe(ENGINE_STEP_FAILED_SENTENCE);
      expect(errorStatusText(error)).not.toMatch(RAW_WORDS);
      expect(isTransientEngineFailure(error)).toBe(true);
    }
    // The engine loader's own error keeps a plain message, and a raw one becomes "could not be started".
    const plainLoad = new RdkitEngineLoadError("its binary ends early.");
    expect(errorStatusText(plainLoad)).toBe(plainLoad.message);
    expect(errorStatusText(new RdkitEngineLoadError("its file is not a WebAssembly binary."))).toBe(ENGINE_LOAD_FAILED_SENTENCE);
  });

  it("recognises the trap texts \"unreachable\" and \"function signature mismatch\" once serialised", () => {
    for (const raw of [new Error("unreachable"), "RuntimeError: unreachable executed", new Error("function signature mismatch"),
      "Analysis failed: RuntimeError: Function signature mismatch"]) {
      expect(engineFailureSentence(raw)).toBe(ENGINE_STEP_FAILED_SENTENCE);
      expect(errorStatusText(raw)).toBe(ENGINE_STEP_FAILED_SENTENCE);
    }
    expect(withoutRawEngineWording("Canonical SMILES could not be computed: unreachable")).toBe(ENGINE_STEP_FAILED_SENTENCE);
    // A word that merely contains it is ordinary text.
    expect(containsRawEngineWording("The server is unreachableness-free")).toBe(false);
  });

  it("gives the adapter's incomplete-analysis rejection its own plain sentence", () => {
    const incomplete = new RdkitAnalysisIncompleteError(RDKIT_ANALYSIS_INCOMPLETE_MESSAGE, false);
    expect(engineFailureSentence(incomplete)).toBe(RDKIT_ANALYSIS_INCOMPLETE_MESSAGE);
    expect(isEngineFailure(incomplete)).toBe(true);
    const sized = new RdkitAnalysisIncompleteError(new RdkitStructureTooLargeError("SMILES", 2200, 2100).message, true);
    expect(errorStatusText(sized)).toBe(sized.message);
  });

  it("keeps raw engine wording out of the Inspector's status line", () => {
    const run = { results: [], warnings: [{ code: "analysis.worker_error", severity: "error",
      message: "WebAssembly.instantiate(): expected magic word 00 61 73 6d", affectedResultIds: [] }] } as unknown as AnalysisRun;
    expect(formatAnalysisRunStatus(run)).toBe(ENGINE_STEP_FAILED_SENTENCE);
    const plain = { ...run, warnings: [{ ...run.warnings[0]!, message: "The analysis worker stopped unexpectedly." }] } as AnalysisRun;
    expect(formatAnalysisRunStatus(plain)).toBe("The analysis worker stopped unexpectedly.");
  });

  it("leaves an ordinary error's wording alone", () => {
    for (const message of ["Clean Up refused: the drawing changed", "The chemistry engine file could not be read (status 404).",
      "RDKit module loader not set (call setRdkitModuleLoader)"]) {
      expect(engineFailureSentence(new Error(message))).toBeUndefined();
      expect(errorStatusText(new Error(message))).toBe(message);
      expect(withoutRawEngineWording(message)).toBe(message);
    }
    expect(errorStatusText("plain text")).toBe("plain text");
  });

  it("uses only plain wording in its own sentences", () => {
    for (const sentence of [ENGINE_STEP_FAILED_SENTENCE, ENGINE_LOAD_FAILED_SENTENCE, RDKIT_ENGINE_FAILURE_MESSAGE,
      ...[new RdkitEngineRetiredError(), new RdkitEngineRestartingError(), new RdkitEngineUnavailableError(0)].map(e => e.message)]) {
      expect(containsRawEngineWording(sentence)).toBe(false);
    }
    expect(withoutRawEngineWording("Canonical SMILES could not be computed: table index is out of bounds"))
      .toBe(ENGINE_STEP_FAILED_SENTENCE);
  });
});

describe("text attached to an operation that succeeded", () => {
  const NOTHING_CHANGED = /Nothing was changed/i;

  it("keeps the fallback's own explanation and replaces only the raw load text", () => {
    const pasteFallback = "RDKit failed to load: WebAssembly.instantiate(): expected magic word 00 61 73 6d; used OpenChemLib fallback.";
    expect(withoutRawEngineWordingAfterChange(pasteFallback)).toBe("RDKit failed to load; used OpenChemLib fallback.");
    expect(withoutRawEngineWordingAfterChange(
      "OpenChemLib failed to load: [object WebAssembly.Exception]; stereo center counts are unavailable."))
      .toBe("OpenChemLib failed to load; stereo center counts are unavailable.");
    expect(withoutRawEngineWordingAfterChange("RDKit failed to load: [object WebAssembly.Exception]")).toBe("RDKit failed to load.");
  });

  it("says which step the engine could not finish, without saying nothing was changed", () => {
    expect(withoutRawEngineWordingAfterChange("Paste layout repair failed: table index is out of bounds"))
      .toBe(`Paste layout repair failed: ${ENGINE_STEP_UNFINISHED_SENTENCE}`);
    expect(withoutRawEngineWordingAfterChange("table index is out of bounds")).toBe(ENGINE_STEP_UNFINISHED_SENTENCE);
    expect(withoutRawEngineWordingAfterChange("[object WebAssembly.Exception]: x; y")).toBe(ENGINE_STEP_UNFINISHED_SENTENCE);
  });

  it("drops a raw cause after a plain explanation", () => {
    const spin = "RDKit 3D engine unavailable — Spin 3D is using OpenChemLib, so atom/chain tug and MMFF94s planar cleanup are off." +
      " Cause: WebAssembly.instantiate(): expected magic word 00 61 73 6d";
    expect(withoutRawEngineWordingAfterChange(spin))
      .toBe("RDKit 3D engine unavailable — Spin 3D is using OpenChemLib, so atom/chain tug and MMFF94s planar cleanup are off.");
  });

  it("leaves plain warnings alone and never says nothing was changed", () => {
    const plain = "E/Z was not specified for 1 double bond(s) in the pasted structure. Confirm the geometry.";
    expect(withoutRawEngineWordingAfterChange(plain)).toBe(plain);
    expect(withoutRawEngineWordingAfterChange(new RdkitEngineRetiredError().message)).not.toMatch(NOTHING_CHANGED);
    for (const text of ["table index is out of bounds", "RDKit failed to load: unreachable; used OpenChemLib fallback.",
      `Paste layout repair failed: ${RDKIT_ENGINE_FAILURE_MESSAGE}`]) {
      const result = withoutRawEngineWordingAfterChange(text);
      expect(result).not.toMatch(NOTHING_CHANGED);
      expect(result).not.toMatch(RAW_WORDS);
    }
  });

  it("gives errors the same treatment, and keeps the ordinary sentences for operations that changed nothing", () => {
    for (const error of [rawTrap(), new Error("[object WebAssembly.Exception]"), new RdkitEngineFailureError(rawTrap(), "get_mol"),
      new RdkitEngineRestartingError()]) {
      const text = errorStatusTextAfterChange(error);
      expect(text).not.toMatch(NOTHING_CHANGED);
      expect(text).not.toMatch(RAW_WORDS);
      expect(text.length).toBeGreaterThan(0);
    }
    expect(errorStatusTextAfterChange(rawTrap())).toBe(ENGINE_STEP_UNFINISHED_SENTENCE);
    expect(errorStatusTextAfterChange(new RdkitEngineLoadError("its file is not a WebAssembly binary."))).toBe(ENGINE_LOAD_FAILED_SENTENCE);
    expect(errorStatusTextAfterChange(new Error("The pasted molecule was not found."))).toBe("The pasted molecule was not found.");
    // Unchanged: an operation that changed nothing still says so.
    expect(errorStatusText(rawTrap())).toBe(ENGINE_STEP_FAILED_SENTENCE);
    expect(withoutRawEngineWording("table index is out of bounds")).toBe(ENGINE_STEP_FAILED_SENTENCE);
  });
});

describe("validationNotCheckedReport", () => {
  it("says the structure was not checked, with the reason, and shows no numbers and never Invalid", () => {
    const report = validationNotCheckedReport(RDKIT_ENGINE_FAILURE_MESSAGE);
    const text = JSON.stringify(report);
    expect(report.title).toBe("Validation Result");
    expect(report.sections[0]).toEqual({ kind: "keyValue", title: "Selected structure", rows: [{ label: "Status", value: "Not checked" }] });
    expect(report.sections[1]).toEqual({ kind: "text", body: `This structure was not checked. ${RDKIT_ENGINE_FAILURE_MESSAGE}` });
    expect(text).not.toMatch(/Invalid|Formula|mass/i);
  });
});

describe("the Validation Result of a resolved analysis", () => {
  it("never shows raw engine wording in its status or its notices", async () => {
    const { formatValidationFailure, validationResultReport } = await import("./documentWindow/status/statusText");
    const raw = { code: "identifier.canonical-smiles_failed", severity: "error" as const,
      message: "Canonical SMILES could not be computed: table index is out of bounds" };
    const analysis = { input: { format: "smiles" as const, value: "C" }, validation: { valid: false, errors: [raw], warnings: [] },
      properties: { stereochemistry: [] }, warnings: [raw] };
    expect(formatValidationFailure(analysis)).toBe(`Validation unavailable: ${ENGINE_STEP_FAILED_SENTENCE}`);
    expect(JSON.stringify(validationResultReport(analysis))).not.toMatch(RAW_WORDS);
  });
});

describe("Validate's report on isotope patterns", () => {
  // rdkit-adapter's own decline, unchanged: the CLI and the Molecular Inspector still show it.
  const ISOSPEC_UNAVAILABLE = "The IsoSpec engine is not available in this environment, so no isotope envelope was computed.";
  afterAll(() => { installNodeIsoSpecModuleLoader(); });

  /** The engine as the document window runs it for Validate: RDKit, and no IsoSpec engine registered. */
  async function analyzeInDocumentWindow(smiles: string) {
    await installNodeRdkitModuleLoader();
    setIsoSpecModuleLoader(null);
    return createRdkitAdapter().analyzeStructure({ format: "smiles", value: smiles });
  }

  for (const [name, smiles, formula] of [
    ["benzene", "c1ccccc1", "C6H6"],
    ["caffeine", "Cn1c(=O)c2c(ncn2C)n(C)c1=O", "C8H10N4O2"]
  ] as const) {
    it(`says plainly that Validate does not compute isotope patterns for ${name}, and never that IsoSpec is unavailable`, async () => {
      const analysis = await analyzeInDocumentWindow(smiles);
      expect(analysis.validation.valid).toBe(true);
      expect(analysis.properties.formula).toBe(formula);
      // The engine still declines the envelope with its own words (the adapter is unchanged)...
      expect(analysis.warnings).toContainEqual({ code: "envelope.declined", severity: "info", message: ISOSPEC_UNAVAILABLE });
      // ...but Validate never asked for an isotope pattern, so its report does not show that decline.
      const report = validationResultReport(analysis);
      const text = JSON.stringify(report);
      expect(text).not.toContain("IsoSpec");
      expect(text).not.toContain("envelope.declined");
      expect(text).not.toContain("isotope envelope");
      // One plain line, as text: not asked for, which must not look like a warning that something is unavailable.
      const lines = report.sections.filter((section) => JSON.stringify(section).includes(VALIDATE_NO_ISOTOPE_PATTERN_LINE));
      expect(lines).toEqual([{ kind: "text", body: VALIDATE_NO_ISOTOPE_PATTERN_LINE }]);
      expect(text.split("isotope pattern").length - 1).toBe(1);
      // The status line does not count the envelope decline as a warning either.
      const others = analysis.validation.warnings.filter((notice) => notice.code !== "envelope.declined");
      expect(others.length).toBeLessThan(analysis.validation.warnings.length);
      expect(formatAnalysisStatus(analysis)).toBe(formatAnalysisStatus({ ...analysis,
        validation: { ...analysis.validation, warnings: others } }));
    });
  }

  it("drops every envelope decline by its code, whatever its words, and keeps the other notices", () => {
    const other = { code: "stereo.note", severity: "warning" as const, message: "A drawn note about the structure." };
    const analysis = {
      input: { format: "smiles" as const, value: "[99C]" },
      validation: { valid: true, errors: [], warnings: [
        { code: "envelope.declined", severity: "info" as const, message: "IsoSpec has no abundance for 99C." }, other] },
      properties: { formula: "[99C]H4", stereochemistry: [] },
      warnings: []
    };
    const report = validationResultReport(analysis);
    expect(JSON.stringify(report)).not.toContain("99C.");
    expect(report.sections).toContainEqual({ kind: "table", title: "Warnings and errors", columns: ["Severity", "Code", "Message"],
      rows: [["warning", "stereo.note", "A drawn note about the structure."]] });
    expect(report.sections).toContainEqual({ kind: "text", body: VALIDATE_NO_ISOTOPE_PATTERN_LINE });
    expect(formatAnalysisStatus(analysis)).toBe("Validated [99C]H4 with 1 warning(s)");
  });
});
