/**
 * One plain sentence for an error that came out of the chemistry engine, for the status bar and the
 * result windows. Raw engine wording (the WebAssembly trap texts, "[object WebAssembly.Exception]") is
 * never user-facing text; an ordinary error keeps its own wording.
 *
 * The engine guard (packages/rdkit-adapter/src/engineGuard.ts) already turns a fatal engine call into a
 * typed error carrying a plain sentence. This module recognises those errors WITHOUT importing the
 * adapter: its barrel carries the pKa model, which does not belong in the app's startup chunk. It uses
 * the guard's own cross-bundle brand (`Symbol.for("chemdraft.rdkit-engine-error")`), the same test as the
 * guard's `isRdkitEngineError`; engineFailureStatus.test.ts holds the two to each other.
 */

const RDKIT_ENGINE_ERROR_BRAND = Symbol.for("chemdraft.rdkit-engine-error");

/** For an engine failure that reached the app without the guard's typed error. */
export const ENGINE_STEP_FAILED_SENTENCE = "The chemistry engine could not finish this step. Nothing was changed.";
/**
 * For an engine failure attached to an operation that DID change something (a paste that went through
 * the OpenChemLib fallback, a copy that was written): only the step the engine could not finish.
 */
export const ENGINE_STEP_UNFINISHED_SENTENCE = "The chemistry engine could not finish this step.";
/** For an engine that could not be started, when the loader's own text is not plain. */
export const ENGINE_LOAD_FAILED_SENTENCE = "The chemistry engine could not be started.";

// The trap texts of the WebAssembly engines ("unreachable", "function signature mismatch") as well as
// the error class names and the serialised "[object ...]" form.
const RAW_ENGINE_WORDING =
  /WebAssembly|call_indirect|out of bounds|table index|\[object|\bunreachable\b|function signature mismatch/i;

/** True when the text holds wording that must never reach the user. */
export function containsRawEngineWording(text: string): boolean {
  return RAW_ENGINE_WORDING.test(text);
}

/** The guard's typed engine-state errors: failure, retired, restarting, unavailable. */
export function isEngineStateError(error: unknown): error is Error {
  return typeof error === "object" && error !== null &&
    (error as Record<symbol, unknown>)[RDKIT_ENGINE_ERROR_BRAND] === true;
}

/** The guard's refusal, before the engine runs, of a structure measured to be too large for a call. */
export function isEngineSizeRefusal(error: unknown): error is Error {
  return error instanceof Error && error.name === "RdkitStructureTooLargeError";
}

/**
 * The legacy adapter's rejection of an analysis that resolved without checking the structure (a method
 * threw, an empty canonical SMILES, a call refused for size): its message is already a plain sentence.
 */
export function isIncompleteAnalysis(error: unknown): error is Error {
  return error instanceof Error && error.name === "RdkitAnalysisIncompleteError";
}

/** A WebAssembly error object that escaped without the guard (a trap, an exception, a compile error). */
function isRawWasmError(error: unknown): boolean {
  const wasm = (globalThis as { WebAssembly?: Record<string, unknown> }).WebAssembly;
  if (!wasm || typeof error !== "object" || error === null) return false;
  return ["RuntimeError", "Exception", "CompileError", "LinkError"].some(name => {
    const type = wasm[name];
    return typeof type === "function" && error instanceof (type as abstract new (...args: never[]) => unknown);
  });
}

function rawText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The plain sentence for an engine error, or undefined for an ordinary error (whose wording the caller
 * keeps). A typed engine error and a size refusal give their own sentence; anything else that carries
 * raw engine wording gives a generic one.
 */
export function engineFailureSentence(error: unknown): string | undefined {
  if (isEngineStateError(error) || isEngineSizeRefusal(error) || isIncompleteAnalysis(error)) {
    const message = error.message;
    return containsRawEngineWording(message) ? ENGINE_STEP_FAILED_SENTENCE : message;
  }
  if (isRawWasmError(error)) return ENGINE_STEP_FAILED_SENTENCE;
  if (!containsRawEngineWording(rawText(error))) return undefined;
  return error instanceof Error && error.name === "RdkitEngineLoadError"
    ? ENGINE_LOAD_FAILED_SENTENCE : ENGINE_STEP_FAILED_SENTENCE;
}

/** True when `error` is the engine's (typed, refused for size, or raw) rather than an ordinary error. */
export function isEngineFailure(error: unknown): boolean {
  return engineFailureSentence(error) !== undefined;
}

/**
 * An engine failure that says nothing about the structure: the engine broke, was restarting or is
 * paused. A size refusal is not one (the same structure is refused again), nor is an ordinary error.
 * A reading that failed this way must not be kept: the next attempt asks the engine again.
 */
export function isTransientEngineFailure(error: unknown): boolean {
  return !isEngineSizeRefusal(error) && isEngineFailure(error);
}

/** What the status bar says about an error: the engine sentence, or the ordinary error's own message. */
export function errorStatusText(error: unknown): string {
  return engineFailureSentence(error) ?? rawText(error);
}

/** A message already turned into text (a warning, a refusal reason): raw engine wording is replaced. */
export function withoutRawEngineWording(text: string): string {
  return containsRawEngineWording(text) ? ENGINE_STEP_FAILED_SENTENCE : text;
}

const NOTHING_WAS_CHANGED = /\s*Nothing was changed\./g;
const LOAD_FAILURE_LEAD = /\b(?:failed to load|did not load|could not load|could not be started|unavailable)$/i;

/** Drops "Nothing was changed." from a message shown after something WAS changed. */
function withoutNothingWasChanged(text: string): string {
  return text.replace(NOTHING_WAS_CHANGED, "").trim();
}

/**
 * `withoutRawEngineWording` for a warning attached to an operation that succeeded: it never says that
 * nothing was changed. Where the warning is "<plain lead>: <raw engine text>[; <plain tail>]" only the
 * raw part is replaced, so a fallback's own explanation ("RDKit failed to load; used OpenChemLib
 * fallback.") stays; a trailing "Cause: <raw text>" is dropped. Anything else becomes one sentence
 * saying the engine could not finish the step.
 */
export function withoutRawEngineWordingAfterChange(text: string): string {
  if (!containsRawEngineWording(text)) return withoutNothingWasChanged(text);
  const cause = /^(.*?\.)\s*Cause: (.*)$/s.exec(text);
  if (cause && !containsRawEngineWording(cause[1]!)) return withoutNothingWasChanged(cause[1]!);
  const parts = /^([^:]*?): (.*?)(?:; ([^;]*))?$/s.exec(text);
  if (parts) {
    const [, lead, , tail] = parts as unknown as [string, string, string, string | undefined];
    if (lead.trim() && !containsRawEngineWording(lead) && (tail === undefined || !containsRawEngineWording(tail))) {
      const plainLead = lead.trim();
      if (tail !== undefined) return withoutNothingWasChanged(`${plainLead}; ${tail.trim()}`);
      return LOAD_FAILURE_LEAD.test(plainLead) ? `${plainLead}.` : `${plainLead}: ${ENGINE_STEP_UNFINISHED_SENTENCE}`;
    }
  }
  return ENGINE_STEP_UNFINISHED_SENTENCE;
}

/** `errorStatusText` for an error shown after an operation that succeeded: never "Nothing was changed". */
export function errorStatusTextAfterChange(error: unknown): string {
  const sentence = engineFailureSentence(error);
  if (sentence === ENGINE_STEP_FAILED_SENTENCE) return ENGINE_STEP_UNFINISHED_SENTENCE;
  return withoutNothingWasChanged(sentence ?? rawText(error)) || ENGINE_STEP_UNFINISHED_SENTENCE;
}
