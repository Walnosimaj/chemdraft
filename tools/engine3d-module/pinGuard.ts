import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import type { OutputAsset, OutputBundle, OutputChunk } from "rollup";
import { parseAst } from "rollup/parseAst";
import {
  createAvogadro3dSession,
  type Avogadro3dModuleFactoryOptions,
  type Avogadro3dModuleFactory
} from "../../packages/avogadro3d-adapter/src/index";
import {
  PINNED_AVOGADRO3D_GLUE_SHA256,
  PINNED_AVOGADRO3D_WASM_SHA256
} from "../../packages/avogadro3d-adapter/src/pins";
import { wrapAvogadro3dGlue } from "../../apps/desktop/src/engine3dWasm/avogadro3dGlueModule";

interface Avogadro3dModuleFiles {
  glue?: Uint8Array;
  wasm?: Uint8Array;
}

const artifactRoot = "packages/avogadro3d-adapter/vendor";

function readModuleFiles(): Avogadro3dModuleFiles {
  const read = (name: string): Uint8Array | undefined => {
    try {
      return new Uint8Array(readFileSync(new URL(`../../packages/avogadro3d-adapter/vendor/${name}`, import.meta.url)));
    } catch {
      return undefined;
    }
  };
  return { glue: read("avogadro3d.js"), wasm: read("avogadro3d.wasm") };
}

export function avogadro3dPinProblems({ glue, wasm }: Avogadro3dModuleFiles): string[] {
  const problems: string[] = [];
  for (const [file, bytes, expected] of [
    ["avogadro3d.js", glue, PINNED_AVOGADRO3D_GLUE_SHA256],
    ["avogadro3d.wasm", wasm, PINNED_AVOGADRO3D_WASM_SHA256]
  ] as const) {
    if (!bytes) {
      problems.push(`Vendored Avogadro 3D module file is missing: ${artifactRoot}/${file}`);
      continue;
    }
    const actual = createHash("sha256").update(bytes).digest("hex");
    if (actual !== expected) {
      problems.push(`Avogadro 3D module pin mismatch: ${artifactRoot}/${file} has SHA-256 ${actual}; packages/avogadro3d-adapter/src/pins.ts expects ${expected}.`);
    }
  }
  return problems;
}

export function avogadro3dPinGuard(readFiles: () => Avogadro3dModuleFiles = readModuleFiles) {
  let command: "build" | "serve" = "build";
  let logger: { warn(message: string): void } | undefined;
  return {
    name: "chemdraft-avogadro3d-pin-guard",
    configResolved(config: { command: "build" | "serve"; logger: { warn(message: string): void } }) {
      command = config.command;
      logger = config.logger;
    },
    buildStart(this: { error(message: string): void }) {
      const problems = avogadro3dPinProblems(readFiles());
      if (problems.length === 0) return;
      const message = problems.join("\n");
      if (command === "build") this.error(message);
      logger?.warn(message);
    }
  };
}

// ---------------------------------------------------------------------------------------------
// The built engine3d worker. The check above compares the vendored files on disk; the one below
// compares what a build actually put into the Interactive 3D worker: its emitted `.wasm`, the glue
// its chunk graph carries, and a handshake on exactly those two.
// ---------------------------------------------------------------------------------------------

const engine3dWorkerEntry = "engine3dWasm/engine3dWorker.ts";

const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

/** The glue's own source inside a module `avogadro3dGlueModule` wrapped, or `undefined` for any other code. */
function unwrapAvogadro3dGlue(code: string): string | undefined {
  const probe = "var initAvogadro3dModule = ";
  const wrapped = wrapAvogadro3dGlue(probe);
  const at = wrapped.indexOf(probe);
  const before = wrapped.slice(0, at);
  const after = wrapped.slice(at + probe.length);
  if (code.length < before.length + after.length || !code.startsWith(before) || !code.endsWith(after)) return undefined;
  return code.slice(before.length, code.length - after.length);
}

type AstNode = Record<string, unknown> & { type: string; start: number; end: number };

/** Every node of a parsed chunk, depth first. */
function walk(value: unknown, onNode: (node: AstNode) => void): void {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) walk(item, onNode);
    return;
  }
  const node = value as AstNode;
  if (typeof node.type === "string") onNode(node);
  for (const [key, child] of Object.entries(node)) {
    if (key !== "type" && key !== "start" && key !== "end") walk(child, onNode);
  }
}

/** Every string a chunk spells out as a literal, decoded: string Literals and expression-free TemplateLiterals. */
function decodedStringLiterals(code: string): string[] {
  const found: string[] = [];
  const visit = (value: unknown): void => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    const node = value as Record<string, unknown>;
    if (node.type === "Literal" && typeof node.value === "string") {
      found.push(node.value);
    } else if (node.type === "TemplateLiteral" && Array.isArray(node.expressions) && node.expressions.length === 0) {
      const quasis = node.quasis as { value: { cooked?: string | null } }[];
      const cooked = quasis[0]?.value.cooked;
      if (typeof cooked === "string") found.push(cooked);
    }
    for (const [key, child] of Object.entries(node)) {
      if (key !== "type" && key !== "start" && key !== "end") visit(child);
    }
  };
  visit(parseAst(code));
  return found;
}

/**
 * Whether `literal`, a string in the emitted chunk `chunkFileName`, is a URL of exactly the emitted
 * asset `assetFileName`: resolved against the chunk's own location (an absolute path, or a path
 * relative to the chunk, as `new URL(..., import.meta.url)` resolves it), or spelled as the build's
 * `base` followed by the asset's file name. A query or fragment is ignored; the path must match whole.
 */
function isUrlOfEmittedAsset(literal: string, chunkFileName: string, assetFileName: string, base: string): boolean {
  if (literal.length === 0) return false;
  const pathOnly = (url: string) => url.replace(/[?#].*$/s, "");
  if (pathOnly(literal) === `${base}${assetFileName}`) return true;
  try {
    const origin = "https://chemdraft-build.invalid";
    const resolved = new URL(literal, `${origin}/${chunkFileName}`);
    return resolved.origin === origin && decodeURIComponent(resolved.pathname) === `/${assetFileName}`;
  } catch {
    return false;
  }
}

/**
 * The glue's module factory as the worker's emitted code has it: in each chunk, the top-level
 * variable that the chunk calls with an object literal carrying `wasmBinary` (the Avogadro 3D
 * loader's `initAvogadro3dModule({ ...options, wasmBinary, locateFile })`, under whatever name the
 * minifier gave it), with the source of its initializer.
 */
function emittedModuleFactories(chunk: OutputChunk): { name: string; source: string }[] {
  const ast = parseAst(chunk.code);
  const called = new Set<string>();
  walk(ast, node => {
    if (node.type !== "CallExpression") return;
    const callee = node.callee as AstNode;
    const [options] = node.arguments as AstNode[];
    if (callee.type !== "Identifier" || options?.type !== "ObjectExpression") return;
    const carriesWasmBinary = (options.properties as AstNode[]).some(property => {
      if (property.type !== "Property" || property.computed) return false;
      const key = property.key as AstNode;
      return (key.type === "Identifier" && key.name === "wasmBinary") || (key.type === "Literal" && key.value === "wasmBinary");
    });
    if (carriesWasmBinary) called.add(callee.name as string);
  });
  const factories: { name: string; source: string }[] = [];
  for (const statement of ast.body as unknown as AstNode[]) {
    const exported = statement.declaration as AstNode | null | undefined;
    const declaration = statement.type === "VariableDeclaration" ? statement : exported?.type === "VariableDeclaration" ? exported : undefined;
    for (const declarator of (declaration?.declarations ?? []) as AstNode[]) {
      const id = declarator.id as AstNode;
      const init = declarator.init as AstNode | null;
      if (id.type === "Identifier" && init && called.has(id.name as string)) {
        factories.push({ name: id.name as string, source: chunk.code.slice(init.start, init.end) });
      }
    }
  }
  return factories;
}

const handshakeSession = "engine3d-worker-pin-guard";
const ethanolMolfile = [
  "ethanol", "  ChemDraft", "", "  3  2  0  0  0  0  0  0  0  0999 V2000",
  "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "    1.5200    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "    2.0300    1.3500    0.1000 O   0  0  0  0  0  0  0  0  0  0  0  0",
  "  1  2  1  0  0  0  0", "  2  3  1  0  0  0  0", "M  END", ""
].join("\n");

/**
 * Loads `glue` and `wasm` as the adapter's Node loader does (`packages/avogadro3d-adapter/src/node.ts`)
 * and sends one ethanol createSession. Returns the problem, or `undefined` when the module answered
 * `ok: true` and a `ready` event.
 *
 * The glue is never handed bytes it would fail to instantiate itself. When its own instantiation
 * fails it aborts and rejects an internal ready promise that nothing can await (the factory rejects
 * before returning it), which would escape as an unhandled rejection. So the wasm is compiled here
 * first, and instantiated here through the glue's `instantiateWasm` hook, with every failure (and
 * any abort, through `onAbort`) routed into `refused`, which the handshake awaits.
 *
 * The glue's `abort` calls `onAbort` first and only then rejects that ready promise, so `onAbort`
 * records the refusal and throws: the abort unwinds from there (out of a start function, through
 * `WebAssembly.instantiate`'s rejection into `refuse`) and the ready promise is never rejected.
 */
export async function avogadro3dNodeHandshake(glue: string, wasm: Uint8Array): Promise<string | undefined> {
  let session: Awaited<ReturnType<typeof createAvogadro3dSession>> | undefined;
  try {
    const compiled = await WebAssembly.compile(new Uint8Array(wasm));
    let refuse: (reason: unknown) => void = () => undefined;
    const refused = new Promise<never>((_resolve, reject) => {
      refuse = reject;
    });
    // `new Function` evaluates the vendored Emscripten glue as CommonJS-style script in Node, the
    // way the adapter's Node loader does. It runs only in the build tool (the guard calls it on
    // glue whose SHA-256 already matched the pin); the app itself never evaluates code this way.
    const init = new Function("require", "__dirname", `${glue}\n;return initAvogadro3dModule;`)(
      createRequire(import.meta.url),
      tmpdir()
    ) as (options?: Avogadro3dModuleFactoryOptions & Record<string, unknown>) => ReturnType<Avogadro3dModuleFactory>;
    const factory: Avogadro3dModuleFactory = (options = {}) => init({
      ...options,
      locateFile: (file: string) => file,
      onAbort: (what: unknown) => {
        const aborted = new Error(`the module aborted: ${String(what)}`);
        refuse(aborted);
        throw aborted;
      },
      instantiateWasm: (
        imports: WebAssembly.Imports,
        receive: (instance: WebAssembly.Instance, module: WebAssembly.Module) => unknown
      ) => {
        WebAssembly.instantiate(compiled, imports).then(instance => receive(instance, compiled)).catch(refuse);
        return {};
      }
    });
    session = await Promise.race([createAvogadro3dSession(factory), refused]);
    const requestId = "pin-guard-create";
    const lines = session.handle(JSON.stringify({
      protocolVersion: 2,
      requestId,
      sessionId: handshakeSession,
      type: "createSession",
      input: {
        molfile: ethanolMolfile,
        format: "molfile-v2000",
        atomIdByMolfileIndex: ["a1", "a2", "a3"],
        graphSignature: "check",
        bondSignature: "check"
      }
    }));
    const messages = lines.map(line => {
      try {
        return JSON.parse(line) as Record<string, unknown>;
      } catch {
        return undefined;
      }
    });
    const answered = messages.some(message => message?.type === "response" && message.requestId === requestId && message.ok === true);
    const ready = messages.some(message => message?.type === "event" && message.eventType === "ready");
    if (answered && ready) return undefined;
    return `the module did not answer createSession with ok: true and a ready event (it wrote ${lines.length} line(s))`;
  } catch (error) {
    return `the module did not load: ${error instanceof Error ? error.message : String(error)}`;
  } finally {
    try {
      session?.dispose();
    } catch {
      // The answer is already decided; a failed dispose changes nothing about it.
    }
  }
}

type ModuleCodeLookup = (id: string) => { code?: string | null } | null | undefined;

export interface Engine3dWorkerPinGuardOptions {
  /** The handshake on the built glue and wasm; `avogadro3dNodeHandshake` unless a test passes its own. */
  handshake?: (glue: string, wasm: Uint8Array) => Promise<string | undefined>;
  /** The build's public base path (Vite's `base`), by which a chunk may name the wasm; "/" by default. */
  base?: string;
}

/**
 * Checks one worker bundle. Returns `false` when the bundle is not the engine3d worker, `true`
 * when it is and every check passed, and throws an Error starting "Engine 3D worker: " otherwise.
 */
export async function checkEngine3dWorkerBundle(
  bundle: OutputBundle,
  getModuleInfo: ModuleCodeLookup | undefined,
  { handshake = avogadro3dNodeHandshake, base = "/" }: Engine3dWorkerPinGuardOptions = {}
): Promise<boolean> {
  const chunks = Object.values(bundle).filter((item): item is OutputChunk => item.type === "chunk");
  const entry = chunks.find(chunk => chunk.isEntry
    && (chunk.facadeModuleId ?? "").replace(/\\/g, "/").split("?")[0]!.endsWith(engine3dWorkerEntry));
  if (!entry) return false;
  const fail = (what: string): never => {
    throw new Error(`Engine 3D worker: ${what} (worker entry ${entry.fileName}).`);
  };

  // The entry's chunk graph: static imports, and dynamic ones too in case the worker reaches its
  // loader through import().
  const graph: OutputChunk[] = [];
  const seen = new Set<string>();
  const visit = (chunk: OutputChunk) => {
    if (seen.has(chunk.fileName)) return;
    seen.add(chunk.fileName);
    graph.push(chunk);
    for (const fileName of [...chunk.imports, ...chunk.dynamicImports]) {
      const next = bundle[fileName];
      if (next?.type === "chunk") visit(next);
    }
  };
  visit(entry);

  // (i) Exactly one emitted .wasm with the pinned hash, named by its emitted URL in a chunk of the graph.
  const wasmAssets = Object.values(bundle)
    .filter((item): item is OutputAsset => item.type === "asset" && item.fileName.toLowerCase().endsWith(".wasm"));
  const pinnedWasm = wasmAssets.filter(asset => {
    const source = typeof asset.source === "string" ? new TextEncoder().encode(asset.source) : asset.source;
    return sha256(source) === PINNED_AVOGADRO3D_WASM_SHA256;
  });
  if (pinnedWasm.length === 0) {
    fail(wasmAssets.length === 0
      ? "no .wasm asset was emitted"
      : `no emitted .wasm has the pinned SHA-256 ${PINNED_AVOGADRO3D_WASM_SHA256} (found ${wasmAssets.map(asset => asset.fileName).join(", ")})`);
  }
  if (pinnedWasm.length > 1) {
    fail(`${pinnedWasm.length} emitted .wasm assets have the pinned SHA-256 (${pinnedWasm.map(asset => asset.fileName).join(", ")}); expected exactly one`);
  }
  const wasm = pinnedWasm[0]!;
  const literalsByChunk = new Map(graph.map(chunk => [chunk.fileName, decodedStringLiterals(chunk.code)]));
  if (!graph.some(chunk => literalsByChunk.get(chunk.fileName)!.some(literal => isUrlOfEmittedAsset(literal, chunk.fileName, wasm.fileName, base)))) {
    fail(`the pinned wasm ${wasm.fileName} is not referenced by any chunk the worker loads`);
  }
  const wasmBytes = typeof wasm.source === "string" ? new TextEncoder().encode(wasm.source) : wasm.source;

  // (ii) Exactly one copy of the pinned glue, compared decoded: a string literal in a chunk (a
  // `?raw` import, which the bundler escapes), or a module of the graph whose source, as the build
  // fed it to the bundler (after `avogadro3dGlueModule`'s wrapping, before minification), is the glue.
  const glueCopies: { where: string; moduleId?: string; source: string }[] = [];
  for (const chunk of graph) {
    for (const literal of literalsByChunk.get(chunk.fileName)!) {
      if (sha256(literal) === PINNED_AVOGADRO3D_GLUE_SHA256) glueCopies.push({ where: `a string literal in ${chunk.fileName}`, source: literal });
    }
    for (const id of chunk.moduleIds ?? Object.keys(chunk.modules ?? {})) {
      const code = getModuleInfo?.(id)?.code;
      if (typeof code !== "string") continue;
      const source = [code, unwrapAvogadro3dGlue(code)].find(candidate => candidate !== undefined && sha256(candidate) === PINNED_AVOGADRO3D_GLUE_SHA256);
      if (source !== undefined) glueCopies.push({ where: `module ${id} in ${chunk.fileName}`, moduleId: id, source });
    }
  }
  if (glueCopies.length === 0) {
    fail(`no string literal or module in the worker's chunks has the pinned glue SHA-256 ${PINNED_AVOGADRO3D_GLUE_SHA256}`);
  }
  if (glueCopies.length > 1) {
    fail(`${glueCopies.length} copies of the pinned glue (${glueCopies.map(copy => copy.where).join("; ")}); expected exactly one`);
  }

  // (iii) The module the worker would make answers. A string literal is itself emitted code. A glue
  // module's input source is not what the worker runs: Rollup tree-shakes it, and the minifier and
  // any other render step rewrite it, so its pinned bytes never reach the emitted chunk. The
  // handshake therefore runs on the factory as emitted, the one the loader calls with `wasmBinary`,
  // with the pinned wasm: a render step that replaced or broke the glue fails it.
  const glueCopy = glueCopies[0]!;
  let handshakeGlue = glueCopy.source;
  if (glueCopy.moduleId !== undefined) {
    const factories = graph.flatMap(chunk => emittedModuleFactories(chunk).map(factory => ({ ...factory, chunk: chunk.fileName })));
    if (factories.length === 0) {
      fail(`the pinned glue module ${glueCopy.moduleId} is in the worker's input, but no chunk the worker loads declares a module factory that it calls with wasmBinary`);
    }
    if (factories.length > 1) {
      fail(`${factories.length} module factories are called with wasmBinary in the worker's chunks (${factories.map(factory => `${factory.name} in ${factory.chunk}`).join(", ")}); expected exactly one`);
    }
    handshakeGlue = `var initAvogadro3dModule = ${factories[0]!.source};`;
  }
  const problem = await handshake(handshakeGlue, wasmBytes);
  if (problem) fail(`the Node handshake on the built glue and ${wasm.fileName} failed: ${problem}`);
  return true;
}

/**
 * Shared by the worker-build plugin and the main-build plugin, so `vite.config.ts` creates one:
 * the worker plugin records each engine3d worker that passed, the main plugin refuses a build in
 * which none did.
 */
export function createEngine3dWorkerGuard(options: Engine3dWorkerPinGuardOptions = {}) {
  const state = { workersChecked: 0, base: options.base };
  return {
    get workersChecked() {
      return state.workersChecked;
    },
    /** For `worker.plugins`: checks the engine3d worker bundle, ignores every other worker. */
    workerPlugin() {
      return {
        name: "chemdraft-engine3d-worker-pin-guard",
        configResolved(config: { base?: string }) {
          if (options.base === undefined && typeof config?.base === "string") state.base = config.base;
        },
        async generateBundle(this: { getModuleInfo?: ModuleCodeLookup }, _options: unknown, bundle: OutputBundle) {
          const getModuleInfo = typeof this?.getModuleInfo === "function" ? this.getModuleInfo.bind(this) : undefined;
          if (await checkEngine3dWorkerBundle(bundle, getModuleInfo, { ...options, base: state.base })) state.workersChecked += 1;
        }
      };
    },
    /** For the app's `plugins`: a production build must have built and checked the engine3d worker. */
    mainPlugin() {
      return {
        name: "chemdraft-engine3d-worker-built-guard",
        apply: "build" as const,
        generateBundle() {
          if (state.workersChecked === 0) throw new Error("Engine 3D worker: the worker was not built");
        }
      };
    }
  };
}
