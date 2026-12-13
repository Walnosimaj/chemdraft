import { spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { createAvogadro3dSession, type Avogadro3dModule, type Avogadro3dSwitches } from "./index";
import { createNodeAvogadro3dSession } from "./node";
import { PINNED_AVOGADROLIBS_COMMIT } from "./pins";

const conformance = await import(new URL("../../../scripts/engine3d-conformance-lib.mjs", import.meta.url).href);
const {
  RELEASE_NATIVES,
  TRANSCRIPTS,
  compareTranscripts,
  readGolden,
  readInputLines,
  stdoutLines
} = conformance;
const smoke = await import(new URL("../../../scripts/engine3d-smoke-lib.mjs", import.meta.url).href);
// How far the module may sit from a native, from the conformance bounds.json.
const { b, be } = smoke.readModuleBounds();

type Message = Record<string, any>;
type Run = { stdout: string; diagnostics: string; buildInfo: string };

const wasmEngine = {
  name: "avogadro3d-wasm",
  version: "engine3d-module-1",
  sourceCommit: PINNED_AVOGADROLIBS_COMMIT
};

function messages(stdout: string): Message[] {
  return stdoutLines(stdout).map((line: string) => JSON.parse(line));
}

function commitEngine(stdout: string): Message | undefined {
  return messages(stdout).find(message => message.type === "response" && message.result?.engine)?.result.engine;
}

function expectExactFields(name: string, stdout: string): void {
  for (const triple of RELEASE_NATIVES) {
    const golden = readGolden(triple, name)!.stdout;
    const reference = commitEngine(golden);
    const problems = compareTranscripts(golden, stdout, {
      b,
      be,
      ...(reference ? { engine: { reference, candidate: wasmEngine } } : {})
    });
    expect(problems, `${name} vs ${triple}:\n${problems.map((problem: Message) => problem.message).join("\n")}`).toEqual([]);
  }
}

async function run(name: string, switches?: Avogadro3dSwitches): Promise<Run> {
  const transcript = TRANSCRIPTS.find((entry: Message) => entry.name === name);
  expect(transcript, name).toBeDefined();
  const session = await createNodeAvogadro3dSession(switches ?? transcript.env);
  try {
    const output: string[] = [];
    for (const line of readInputLines(transcript.input)) output.push(...session.handle(line));
    return {
      stdout: output.map(line => `${line}\n`).join(""),
      diagnostics: session.takeDiagnostics(),
      buildInfo: JSON.stringify(session.buildInfo())
    };
  } finally {
    session.dispose();
  }
}

function frame(stdout: string, reason: string): Message {
  const found = [...messages(stdout)].reverse().find((message: Message) => message.reason === reason && message.coords3dByAtomId);
  if (!found) throw new Error(`Expected a ${reason} coordinate frame.`);
  return found.coords3dByAtomId;
}

describe("the real Avogadro 3D WebAssembly module", () => {
  it("loads the ./node export in plain Node and creates a real module", { timeout: 120_000 }, () => {
    const child = spawnSync(process.execPath, ["--input-type=module", "--eval", `
      import { createNodeAvogadro3dSession } from "@chemdraft/avogadro3d-adapter/node";
      const session = await createNodeAvogadro3dSession();
      try {
        console.log(JSON.stringify(session.buildInfo()));
      } finally {
        session.dispose();
      }
    `], {
      cwd: new URL("..", import.meta.url),
      encoding: "utf8",
      timeout: 120_000
    });
    expect(child.error).toBeUndefined();
    expect(child.status, child.stderr).toBe(0);
    expect(JSON.parse(child.stdout)).toEqual({ ...wasmEngine, protocolVersion: 2 });
  });

  it("matches all release natives on the four-request ethanol handshake and reports its identity", { timeout: 120_000 }, async () => {
    const result = await run("handshake");
    expectExactFields("handshake", result.stdout);
    expect(commitEngine(result.stdout)).toEqual(wasmEngine);
    expect(JSON.parse(result.buildInfo)).toEqual({ ...wasmEngine, protocolVersion: 2 });
  });

  it("matches all release natives on every refusal, including exact error text", { timeout: 120_000 }, async () => {
    expectExactFields("refusals", (await run("refusals")).stdout);
  });

  it("matches all release natives on the reseed transcript", { timeout: 120_000 }, async () => {
    expectExactFields("reseed", (await run("reseed")).stdout);
  });

  it("honors continuous-drag=0 and changes drag frames from the default run", { timeout: 120_000 }, async () => {
    const ordinary = await run("structure43");
    const deterministic = await run("structure43.continuous-drag-0");
    expectExactFields("structure43", ordinary.stdout);
    expectExactFields("structure43.continuous-drag-0", deterministic.stdout);
    expect(frame(deterministic.stdout, "drag")).not.toEqual(frame(ordinary.stdout, "drag"));
  });

  it("honors anneal-settle=1 and changes the settle frame from the default run", { timeout: 120_000 }, async () => {
    const ordinary = await run("octane-fold");
    const annealed = await run("octane-fold.anneal-settle-1");
    expectExactFields("octane-fold", ordinary.stdout);
    expectExactFields("octane-fold.anneal-settle-1", annealed.stdout);
    expect(frame(annealed.stdout, "settle")).not.toEqual(frame(ordinary.stdout, "settle"));
  });

  it("keeps timing out of stdout and returns timing lines only from diagnostics", { timeout: 120_000 }, async () => {
    const ordinary = await run("structure43");
    const timed = await run("structure43.timing-1");
    expectExactFields("structure43", ordinary.stdout);
    expectExactFields("structure43.timing-1", timed.stdout);
    expect(timed.stdout).toBe(ordinary.stdout);
    expect(timed.diagnostics.split("\n")).toContainEqual(expect.stringContaining("[engine3d-timing]"));
    expect(ordinary.diagnostics).not.toContain("[engine3d-timing]");
  });

  it("keeps protocol output unchanged with no-reuse=1 and matches every release native", { timeout: 120_000 }, async () => {
    const ordinary = await run("structure43");
    const noReuse = await run("structure43.no-reuse-1");
    expectExactFields("structure43.no-reuse-1", noReuse.stdout);
    expect(noReuse.stdout).toBe(ordinary.stdout);
  });
});

describe("the session wrapper", () => {
  it("refuses an unknown switch before loading a module", { timeout: 120_000 }, async () => {
    const factory = vi.fn();
    await expect(createAvogadro3dSession(factory, { CHEMDRAFT_ENGINE3D_UNKNOWN: "1" } as Avogadro3dSwitches))
      .rejects.toThrow("Unknown Interactive 3D switch: CHEMDRAFT_ENGINE3D_UNKNOWN");
    expect(factory).not.toHaveBeenCalled();
  });

  it("sets defined switches in preRun before constructing the session, splits lines, and disposes", { timeout: 120_000 }, async () => {
    const raw = {
      handle: vi.fn(() => "first\n\nthird\n"),
      takeDiagnostics: vi.fn(() => "diagnostics\n"),
      delete: vi.fn()
    };
    const module = {
      ENV: {} as Record<string, string>,
      Engine3dSession: vi.fn(function(this: typeof raw) {
        expect(module.ENV).toEqual({ CHEMDRAFT_ENGINE3D_TIMING: "1", CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG: "0" });
        return raw;
      }),
      buildInfo: vi.fn(() => JSON.stringify({ ...wasmEngine, protocolVersion: 2 }))
    } as unknown as Avogadro3dModule;
    const session = await createAvogadro3dSession(async (options = {}) => {
      options.preRun?.(module);
      return module;
    }, {
      CHEMDRAFT_ENGINE3D_TIMING: "1",
      CHEMDRAFT_ENGINE3D_ANNEAL_SETTLE: undefined,
      CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG: "0"
    });
    expect(session.handle("request")).toEqual(["first", "", "third"]);
    expect(session.takeDiagnostics()).toBe("diagnostics\n");
    expect(session.buildInfo()).toEqual({ ...wasmEngine, protocolVersion: 2 });
    session.dispose();
    expect(raw.delete).toHaveBeenCalledOnce();
    expect(() => session.handle("request")).toThrow("Interactive 3D session is disposed.");
  });
});
