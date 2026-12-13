import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { PINNED_AVOGADROLIBS_COMMIT } from "../../../../packages/avogadro3d-adapter/src/pins";
import { createEngine3dModuleTransport } from "./engine3dModuleHost";
import { createEngine3dNodeWorkerFactory } from "./engine3dNodeWorker";
import type { Engine3dSidecarSessionOutput } from "../engine3dSidecar";

const conformance = await import(new URL("../../../../scripts/engine3d-conformance-lib.mjs", import.meta.url).href);
const { RELEASE_NATIVES, TRANSCRIPTS, compareTranscripts, inputPath, readGolden, readInputLines, stdoutLines } = conformance;
const smoke = await import(new URL("../../../../scripts/engine3d-smoke-lib.mjs", import.meta.url).href);
// The module's bounds come from the conformance bounds.json, the single source the parity gate reads;
// readModuleBounds refuses a missing, zero or infinite bound.
const moduleBounds: { b: number; be: number } = smoke.readModuleBounds();

type Message = Record<string, any>;

const wasmEngine = {
  name: "avogadro3d-wasm",
  version: "engine3d-module-1",
  sourceCommit: PINNED_AVOGADROLIBS_COMMIT
};

const desktopDir = fileURLToPath(new URL("../../", import.meta.url));
const moduleDir = fileURLToPath(new URL("./", import.meta.url));

function commitEngine(stdout: string): Message | undefined {
  return stdoutLines(stdout).map((line: string) => JSON.parse(line))
    .find((message: Message) => message.type === "response" && message.result?.engine)?.result.engine;
}

/** A-01's comparison against one release native's golden: every field exact, coordinates within the module's b, energies within its be. */
function compareWithNative(triple: string, name: string, stdout: string): Message[] {
  const golden = readGolden(triple, name)!.stdout;
  const reference = commitEngine(golden);
  return compareTranscripts(golden, stdout, {
    b: moduleBounds.b,
    be: moduleBounds.be,
    ...(reference ? { engine: { reference, candidate: wasmEngine } } : {})
  });
}

/** The comparison against every release native's golden, within the module's bounds. */
function expectWithinModuleBounds(name: string, stdout: string): void {
  for (const triple of RELEASE_NATIVES) {
    const problems = compareWithNative(triple, name, stdout);
    expect(problems, `${name} vs ${triple}:\n${problems.map((problem: Message) => problem.message).join("\n")}`).toEqual([]);
  }
}

function transcriptLines(name: string): string[] {
  const transcript = TRANSCRIPTS.find((entry: Message) => entry.name === name);
  expect(transcript, name).toBeDefined();
  // The host passes no switches until A-09: only default transcripts apply.
  expect(transcript.env).toEqual({});
  return readInputLines(transcript.input);
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * One transcript through the module host and the real module in Node: an empty start (so the
 * load is timed alone), then each request as its own batch, each waited for before the next.
 */
async function runThroughHost(name: string) {
  const lines = transcriptLines(name);
  const log: string[] = [];
  const transport = createEngine3dModuleTransport({ workerFactory: createEngine3dNodeWorkerFactory(), log: line => log.push(line) });
  const stdout: string[] = [];
  let lastSeq = 0;
  const take = (output: Engine3dSidecarSessionOutput) => {
    expect(output.exited, output.stderr).toBe(false);
    // Every output is numbered: one with a reply above the last, one without repeating it.
    expect(output.seq).toBeDefined();
    if (output.stdoutLines.length > 0) expect(output.seq).toBeGreaterThan(lastSeq);
    else expect(output.seq).toBeGreaterThanOrEqual(lastSeq);
    lastSeq = output.seq!;
    stdout.push(...output.stdoutLines);
  };
  const until = async (handle: Parameters<typeof transport.poll>[0], seq: number) => {
    while (lastSeq < seq) {
      await sleep(5);
      take(await transport.poll(handle));
    }
  };

  const loadStarted = performance.now();
  const { handle, output } = await transport.start([], {});
  take(output);
  await until(handle, 1);
  const loadMs = performance.now() - loadStarted;

  const requestsStarted = performance.now();
  for (const [index, line] of lines.entries()) {
    take(await transport.send(handle, [line]));
    await until(handle, index + 2);
  }
  const requestsMs = performance.now() - requestsStarted;
  expect(transport.busy(handle)).toBe(false);
  expect(await transport.stop(handle)).toMatchObject({ exited: true, stdoutLines: [] });
  return { stdout: stdout.map(line => `${line}\n`).join(""), loadMs, requestsMs, log };
}

let octaneFoldRun: ReturnType<typeof runThroughHost> | undefined;
/** The host's octane-fold run, shared by the drag case and the over-bound cases. */
const octaneFold = () => (octaneFoldRun ??= runThroughHost("octane-fold"));

/** The transcript with line `index` (0-based) replaced by `message`, every other line as the module printed it. */
function withLine(stdout: string, index: number, message: Message): string {
  const lines = stdoutLines(stdout);
  lines[index] = JSON.stringify(message);
  return lines.map((line: string) => `${line}\n`).join("");
}

describe("the module host on the real Avogadro 3D module in Node", () => {
  it("matches every release native on the ethanol handshake, with the module's engine values", { timeout: 120_000 }, async () => {
    const result = await runThroughHost("handshake");
    expectWithinModuleBounds("handshake", result.stdout);
    expect(commitEngine(result.stdout)).toEqual(wasmEngine);
    expect(result.log.some(line => line.startsWith("engine3d-module-1 <- response ok (check-commit)"))).toBe(true);
    console.info(`[engine3d-module] Node: module load ${result.loadMs.toFixed(1)} ms; handshake (4 requests) ${result.requestsMs.toFixed(1)} ms`);
  });

  it("matches every release native on a full drag: createSession, beginDrag, updateDrag frames, endDrag", { timeout: 120_000 }, async () => {
    const lines = transcriptLines("octane-fold");
    const types = lines.map(line => JSON.parse(line).type);
    expect(types).toEqual(expect.arrayContaining(["createSession", "beginDrag", "updateDrag", "endDrag"]));
    const result = await octaneFold();
    expectWithinModuleBounds("octane-fold", result.stdout);
    expect(commitEngine(result.stdout)).toEqual(wasmEngine);
    console.info(`[engine3d-module] Node: module load ${result.loadMs.toFixed(1)} ms; octane-fold (${lines.length} requests) ${result.requestsMs.toFixed(1)} ms`);
  });

  it("fails the module's octane-fold with one atom moved by the module's b + 0.0001, against every release native", { timeout: 120_000 }, async () => {
    const { stdout } = await octaneFold();
    const messages = stdoutLines(stdout).map((line: string) => JSON.parse(line));
    const index = messages.findIndex((message: Message) => message.eventType === "coordinatesChanged" && message.reason === "drag");
    expect(index).toBeGreaterThanOrEqual(0);
    const frame = messages[index];
    const atomId = Object.keys(frame.coords3dByAtomId)[0];
    const point = frame.coords3dByAtomId[atomId];
    for (const triple of RELEASE_NATIVES) {
      const native = stdoutLines(readGolden(triple, "octane-fold")!.stdout).map((line: string) => JSON.parse(line))[index];
      // Away from this native's x, so the atom ends at least b + 0.0001 from it.
      const step = (point.x >= native.coords3dByAtomId[atomId].x ? 1 : -1) * (moduleBounds.b + 0.0001);
      const moved = withLine(stdout, index, {
        ...frame, coords3dByAtomId: { ...frame.coords3dByAtomId, [atomId]: { ...point, x: point.x + step } }
      });
      const problems = compareWithNative(triple, "octane-fold", moved);
      expect(problems, triple).toEqual([{
        line: index + 1,
        path: `coords3dByAtomId.${atomId}`,
        message: expect.stringContaining(`atom ${atomId} moved`)
      }]);
      expect(problems[0].message, triple).toContain(`(more than b ${moduleBounds.b})`);
    }
  });

  it("fails the module's octane-fold with one energy moved by the module's be + 0.0001, against every release native", { timeout: 120_000 }, async () => {
    const { stdout } = await octaneFold();
    const messages = stdoutLines(stdout).map((line: string) => JSON.parse(line));
    const index = messages.findIndex((message: Message) => message.eventType === "energyChanged" && typeof message.energy === "number");
    expect(index).toBeGreaterThanOrEqual(0);
    const event = messages[index];
    for (const triple of RELEASE_NATIVES) {
      const native = stdoutLines(readGolden(triple, "octane-fold")!.stdout).map((line: string) => JSON.parse(line))[index];
      // Away from this native's energy, so the module's ends at least be + 0.0001 from it.
      const step = (event.energy >= native.energy ? 1 : -1) * (moduleBounds.be + 0.0001);
      const problems = compareWithNative(triple, "octane-fold", withLine(stdout, index, { ...event, energy: event.energy + step }));
      expect(problems, triple).toEqual([{
        line: index + 1,
        path: "energy",
        message: expect.stringContaining(`(more than be ${moduleBounds.be})`)
      }]);
    }
  });
});

/** Code that evaluates a string: `eval(…)`, `Function(…)`, `new Function(…)`, or `node:vm`. */
function stringEvaluations(path: string): string[] {
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isCallExpression(node) || ts.isNewExpression(node)) && ts.isIdentifier(node.expression)
      && ["eval", "Function"].includes(node.expression.text)) {
      found.push(node.getText(source).slice(0, 60));
    }
    if (ts.isStringLiteral(node) && ["vm", "node:vm"].includes(node.text)
      && (ts.isImportDeclaration(node.parent) || ts.isCallExpression(node.parent))) {
      found.push(`imports ${node.text}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe("eval-free loading", () => {
  it("leaves no string evaluation in the loader, the worker or anything they run", () => {
    for (const name of ["avogadro3dWasmLoader.ts", "engine3dWorker.ts"]) {
      const text = readFileSync(join(moduleDir, name), "utf8");
      expect(text, name).not.toMatch(/new\s+Function|\beval\s*\(/);
    }
    const sources = readdirSync(moduleDir).filter(name => name.endsWith(".ts") && !name.endsWith(".test.ts") && !name.endsWith(".d.ts"));
    expect(sources).toEqual(expect.arrayContaining(["avogadro3dWasmLoader.ts", "engine3dWorker.ts", "engine3dWorkerCore.ts", "avogadro3dGlueModule.ts"]));
    for (const name of sources) {
      // The Node test worker runs the adapter's Node loader, which is not part of the app.
      if (name === "engine3dNodeWorker.ts") continue;
      expect(stringEvaluations(join(moduleDir, name)), name).toEqual([]);
    }
    expect(stringEvaluations(fileURLToPath(new URL("../../../../packages/avogadro3d-adapter/src/index.ts", import.meta.url)))).toEqual([]);
  });

  it("runs the built worker on the real module with string code generation disallowed", { timeout: 120_000 }, () => {
    const outDir = mkdtempSync(join(tmpdir(), "engine3d-module-no-eval-"));
    const cacheDir = mkdtempSync(join(tmpdir(), "engine3d-module-vite-cache-"));
    try {
      // The app's own Vite config builds the host, so its worker goes through `worker.plugins`
      // and the worker-chunk guard exactly as in the packaged app.
      const built = spawnSync(process.execPath, ["--input-type=module", "--eval", `
        import { readFileSync } from "node:fs";
        import { join } from "node:path";
        import { build, resolveConfig } from "vite";
        const desktop = process.env.ENGINE3D_DESKTOP_DIR;
        const outDir = process.env.ENGINE3D_OUT_DIR;
        const configFile = join(desktop, "vite.config.ts");
        // The runner loader and a temporary cache keep the build from writing into the source tree.
        const configLoader = "runner";
        const cacheDir = process.env.ENGINE3D_CACHE_DIR;
        const dev = await resolveConfig({ configFile, configLoader, cacheDir, root: desktop, logLevel: "silent" }, "serve");
        await build({
          configFile,
          configLoader,
          cacheDir,
          root: desktop,
          logLevel: "silent",
          build: {
            outDir,
            emptyOutDir: true,
            minify: false,
            copyPublicDir: false,
            modulePreload: false,
            reportCompressedSize: false,
            rollupOptions: { input: { host: join(desktop, "src/engine3dWasm/engine3dModuleHost.ts") } }
          }
        });
        const manifest = JSON.parse(readFileSync(join(outDir, "worker-chunks", "engine3dWorker.json"), "utf8"));
        console.log(JSON.stringify({ devPlugins: dev.plugins.map(plugin => plugin.name), entry: manifest.entry, chunks: manifest.chunks }));
      `], {
        cwd: desktopDir,
        encoding: "utf8",
        env: { ...process.env, NODE_ENV: "production", ENGINE3D_DESKTOP_DIR: desktopDir, ENGINE3D_OUT_DIR: outDir, ENGINE3D_CACHE_DIR: cacheDir },
        timeout: 120_000
      });
      expect(built.error).toBeUndefined();
      expect(built.status, built.stderr).toBe(0);
      const { devPlugins, entry, chunks } = JSON.parse(built.stdout.trim().split("\n").at(-1)!);
      expect(devPlugins).toContain("chemdraft-avogadro3d-glue-module");
      for (const chunk of chunks as { fileName: string; dynamicImports: string[] }[]) {
        expect(chunk.dynamicImports, chunk.fileName).toEqual([]);
        const code = readFileSync(join(outDir, chunk.fileName), "utf8");
        expect(code, chunk.fileName).not.toMatch(/new\s+Function|\beval\s*\(/);
      }

      const runner = join(outDir, "run-worker.mjs");
      writeFileSync(runner, `
        import { readFileSync } from "node:fs";
        import { join } from "node:path";
        import { pathToFileURL } from "node:url";
        const [outDir, entry, mode, input] = process.argv.slice(2);
        // A module worker's global, as far as the glue and the entry look.
        globalThis.self = globalThis;
        globalThis.WorkerGlobalScope = class WorkerGlobalScope {};
        globalThis.location = new URL("http://tauri.localhost/" + entry);
        const fetched = [];
        globalThis.fetch = async url => {
          fetched.push(String(url));
          if (mode === "fail-fetch") return new Response(null, { status: 503 });
          return new Response(readFileSync(join(outDir, new URL(String(url), globalThis.location).pathname)), { status: 200 });
        };
        const listeners = [];
        globalThis.addEventListener = (type, listener) => { if (type === "message") listeners.push(listener); };
        const posted = [];
        globalThis.postMessage = message => posted.push(structuredClone(message));
        const imported = performance.now();
        await import(pathToFileURL(join(outDir, entry)).href);
        const listenersAfterEvaluation = listeners.length;
        const blocked = source => { try { (0, eval)(source); return false; } catch (error) { return error instanceof EvalError; } };
        const blockedFunction = () => { try { new Function("return 1"); return false; } catch (error) { return error instanceof EvalError; } };
        const lines = readFileSync(input, "utf8").split("\\n").filter(Boolean);
        const send = data => listeners.forEach(listener => listener({ data: structuredClone(data) }));
        send({ kind: "init", env: {} });
        for (const line of lines) send({ kind: "lines", lines: [line] });
        while (posted.length < lines.length && !posted.some(message => message.kind === "fatal")) {
          if (performance.now() - imported > 60_000) break;
          await new Promise(resolve => setTimeout(resolve, 5));
        }
        console.log(JSON.stringify({
          listenersAfterEvaluation, evalBlocked: blocked("1"), functionBlocked: blockedFunction(),
          fetched, posted, ms: performance.now() - imported
        }));
      `);
      const run = (mode: string) => {
        const child = spawnSync(process.execPath, [
          "--disallow-code-generation-from-strings", runner, outDir, entry, mode, inputPath("handshake")
        ], { encoding: "utf8", timeout: 60_000 });
        expect(child.error).toBeUndefined();
        expect(child.status, child.stderr).toBe(0);
        return JSON.parse(child.stdout.trim().split("\n").at(-1)!);
      };

      const ok = run("ok");
      expect(ok.listenersAfterEvaluation).toBe(1);
      expect(ok.evalBlocked).toBe(true);
      expect(ok.functionBlocked).toBe(true);
      expect(ok.fetched).toHaveLength(1);
      expect(ok.fetched[0]).toMatch(/^\/assets\/avogadro3d-[^/]+\.wasm$/);
      expect(ok.posted.map((message: Message) => [message.kind, message.seq])).toEqual([["output", 1], ["output", 2], ["output", 3], ["output", 4]]);
      const stdout = ok.posted.flatMap((message: Message) => message.lines).map((line: string) => `${line}\n`).join("");
      expectWithinModuleBounds("handshake", stdout);
      expect(commitEngine(stdout)).toEqual(wasmEngine);
      console.info(`[engine3d-module] built worker, string code generation disallowed: load and handshake ${ok.ms.toFixed(1)} ms`);

      const failed = run("fail-fetch");
      expect(failed.posted).toEqual([{
        kind: "fatal",
        seq: 1,
        message: "Interactive 3D engine failed to load: Could not fetch the Interactive 3D module (HTTP 503)."
      }]);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });
});
