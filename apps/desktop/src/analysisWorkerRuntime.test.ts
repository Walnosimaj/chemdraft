/**
 * The analysis worker's error replies: what the Inspector shows when an analysis fails. An engine error
 * (a typed failure, a load error whose text is the engine's own) becomes its plain sentence; an ordinary
 * error keeps its wording.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  RDKIT_ENGINE_FAILURE_MESSAGE,
  RdkitEngineFailureError,
  RdkitEngineLoadError
} from "@chemdraft/rdkit-adapter";
import { ENGINE_LOAD_FAILED_SENTENCE, ENGINE_STEP_FAILED_SENTENCE } from "./engineFailureStatus";
import type { AnalysisWorkRequest, AnalysisWorkResponse } from "./analysisWorkerRuntime";

const engine = vi.hoisted(() => ({ analyze: vi.fn() }));
vi.mock("@chemdraft/rdkit-adapter", async original => ({
  ...await original<typeof import("@chemdraft/rdkit-adapter")>(),
  analyzeStructure: engine.analyze
}));
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("./isospecWasmLoader", () => ({ registerIsoSpecWasmLoader: vi.fn() }));

const RAW_ENGINE_WORDING = /WebAssembly|call_indirect|out of bounds|table index|\[object|unreachable|signature mismatch/i;

let listener: ((event: MessageEvent<AnalysisWorkRequest>) => void) | undefined;
const posted: AnalysisWorkResponse[] = [];

beforeEach(async () => {
  posted.length = 0;
  engine.analyze.mockReset();
  vi.stubGlobal("self", {
    addEventListener: (_type: string, handler: typeof listener) => { listener = handler; },
    postMessage: (message: AnalysisWorkResponse) => { posted.push(message); }
  });
  vi.resetModules();
  const { startAnalysisWorker } = await import("./analysisWorkerRuntime");
  startAnalysisWorker();
});
afterEach(() => { vi.unstubAllGlobals(); });

async function reply(request: AnalysisWorkRequest): Promise<AnalysisWorkResponse> {
  listener!({ data: request } as MessageEvent<AnalysisWorkRequest>);
  await vi.waitFor(() => expect(posted.length).toBeGreaterThan(0));
  return posted.shift()!;
}

const analyze = (id: number): AnalysisWorkRequest => ({
  kind: "analyze", id, request: { format: "smiles", value: "CCO", runId: `run-${id}`, startedAt: "2026-12-15T00:00:00.000Z" }
});

describe("analysis worker error replies", () => {
  it("send an engine failure's plain sentence, never the raw trap", async () => {
    engine.analyze.mockRejectedValueOnce(new RdkitEngineFailureError(new WebAssembly.RuntimeError("unreachable"), "get_descriptors"));
    expect(await reply(analyze(1))).toEqual({ id: 1, kind: "error", message: RDKIT_ENGINE_FAILURE_MESSAGE });
  });

  it("send a plain sentence for an engine load error that carries the engine's own wording", async () => {
    // An asset response that is not the engine (an HTML page) fails to compile with WebAssembly wording.
    engine.analyze.mockRejectedValueOnce(new RdkitEngineLoadError("WebAssembly.Module(): expected magic word 00 61 73 6d"));
    const response = await reply(analyze(2));
    expect(response).toEqual({ id: 2, kind: "error", message: ENGINE_LOAD_FAILED_SENTENCE });
    engine.analyze.mockRejectedValueOnce(new Error("RuntimeError: function signature mismatch"));
    const serialised = await reply(analyze(3));
    expect(serialised.message).toBe(ENGINE_STEP_FAILED_SENTENCE);
    expect(serialised.message).not.toMatch(RAW_ENGINE_WORDING);
  });

  it("send the same for a failed warm-up, and keep an ordinary error's wording", async () => {
    engine.analyze.mockRejectedValueOnce(new WebAssembly.RuntimeError("table index is out of bounds"));
    expect(await reply({ kind: "warmup", id: 4 })).toEqual({ id: 4, kind: "error", message: ENGINE_STEP_FAILED_SENTENCE });
    engine.analyze.mockRejectedValueOnce(new Error("The structure input is empty."));
    expect(await reply(analyze(5))).toEqual({ id: 5, kind: "error", message: "The structure input is empty." });
  });
});

describe("analysis worker stack-overflow recovery", () => {
  it("asks the adapter to recover from a stack overflow in one engine call, for every analysis", async () => {
    const run = { results: [] };
    engine.analyze.mockResolvedValueOnce(run);
    expect(await reply(analyze(6))).toEqual({ id: 6, kind: "run", run });
    expect(engine.analyze).toHaveBeenCalledWith(expect.objectContaining({
      format: "smiles", value: "CCO", runId: "run-6", recoverFromStackOverflow: true
    }));
  });

  it("keeps a cancelled request cancelled while its run recovers", async () => {
    let finish: (value: unknown) => void = () => {};
    engine.analyze.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    listener!({ data: analyze(7) } as MessageEvent<AnalysisWorkRequest>);
    listener!({ data: { kind: "cancel", id: 7 } } as MessageEvent<AnalysisWorkRequest>);
    finish({ results: [] });
    engine.analyze.mockResolvedValueOnce({ results: [] });
    // The next reply is request 8's: request 7 never answers.
    expect((await reply(analyze(8))).id).toBe(8);
    expect(posted).toEqual([]);
  });

  it("tells the adapter when a request is cancelled, so its recovery starts no further pass", async () => {
    let finish: (value: unknown) => void = () => {};
    engine.analyze.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    listener!({ data: analyze(9) } as MessageEvent<AnalysisWorkRequest>);
    const passed = engine.analyze.mock.calls[0]![0] as { isCancelled?: () => boolean };
    expect(passed.isCancelled?.()).toBe(false);
    listener!({ data: { kind: "cancel", id: 9 } } as MessageEvent<AnalysisWorkRequest>);
    expect(passed.isCancelled?.()).toBe(true);
    // The adapter stops with its cancellation error; nothing is posted for the request.
    const { RdkitAnalysisCancelledError } = await import("@chemdraft/rdkit-adapter");
    engine.analyze.mockReset();
    finish(Promise.reject(new RdkitAnalysisCancelledError()));
    engine.analyze.mockResolvedValueOnce({ results: [] });
    expect((await reply(analyze(10))).id).toBe(10);
    expect(posted).toEqual([]);
    // Another request's cancellation is not this one's.
    const other = engine.analyze.mock.calls[0]![0] as { isCancelled?: () => boolean };
    expect(other.isCancelled?.()).toBe(false);
  });
});
