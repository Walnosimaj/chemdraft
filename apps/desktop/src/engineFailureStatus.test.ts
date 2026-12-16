import { describe, expect, it } from "vitest";
import {
  RDKIT_ENGINE_FAILURE_MESSAGE,
  RdkitEngineFailureError,
  RdkitEngineLoadError,
  RdkitEngineRestartingError,
  RdkitEngineRetiredError,
  RdkitEngineUnavailableError,
  RdkitStructureTooLargeError,
  isRdkitEngineError
} from "@chemdraft/rdkit-adapter";
import type { AnalysisRun } from "@chemdraft/analysis-core";
import { RDKIT_ANALYSIS_INCOMPLETE_MESSAGE, RdkitAnalysisIncompleteError } from "@chemdraft/rdkit-adapter/adapter";
import { formatAnalysisRunStatus, validationNotCheckedReport } from "./documentWindow/status/statusText";
import {
  ENGINE_LOAD_FAILED_SENTENCE,
  ENGINE_STEP_FAILED_SENTENCE,
  containsRawEngineWording,
  engineFailureSentence,
  errorStatusText,
  isEngineFailure,
  isEngineStateError,
  isTransientEngineFailure,
  withoutRawEngineWording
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
