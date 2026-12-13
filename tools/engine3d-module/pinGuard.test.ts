import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { OutputAsset, OutputBundle, OutputChunk } from "rollup";
import { wrapAvogadro3dGlue } from "../../apps/desktop/src/engine3dWasm/avogadro3dGlueModule";
import {
  avogadro3dNodeHandshake,
  avogadro3dPinGuard,
  avogadro3dPinProblems,
  checkEngine3dWorkerBundle,
  createEngine3dWorkerGuard
} from "./pinGuard";
import {
  PINNED_AVOGADRO3D_GLUE_SHA256,
  PINNED_AVOGADRO3D_WASM_SHA256
} from "../../packages/avogadro3d-adapter/src/pins";

const glue = readFileSync(new URL("../../packages/avogadro3d-adapter/vendor/avogadro3d.js", import.meta.url));
const wasm = readFileSync(new URL("../../packages/avogadro3d-adapter/vendor/avogadro3d.wasm", import.meta.url));
const changed = (bytes: Uint8Array) => {
  const result = new Uint8Array(bytes);
  result[0]! ^= 1;
  return result;
};
// A minimal valid wasm module importing a function from a module ("missing") the glue never provides.
const unlinkableWasm = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
  0x01, 0x04, 0x01, 0x60, 0x00, 0x00,
  0x02, 0x0d, 0x01, 0x07, ...new TextEncoder().encode("missing"), 0x01, 0x66, 0x00, 0x00
]);
// A minimal valid wasm module whose start function is its one import, the glue's abort ("a"."l",
// `__abort_js`): it aborts during instantiation, after the glue's imports linked.
const startAbortWasm = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
  0x01, 0x04, 0x01, 0x60, 0x00, 0x00,
  0x02, 0x07, 0x01, 0x01, 0x61, 0x01, 0x6c, 0x00, 0x00,
  0x08, 0x01, 0x00
]);
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const mismatch = (file: string, actual: string, expected: string) =>
  `Avogadro 3D module pin mismatch: packages/avogadro3d-adapter/vendor/${file} has SHA-256 ${actual}; packages/avogadro3d-adapter/src/pins.ts expects ${expected}.`;

describe("Avogadro 3D module pin guard", () => {
  it("accepts the matching vendored bytes", () => {
    expect(avogadro3dPinProblems({ glue, wasm })).toEqual([]);
  });

  it("reports a one-byte glue change with its actual and expected hashes", () => {
    const candidate = changed(glue);
    expect(avogadro3dPinProblems({ glue: candidate, wasm })).toEqual([
      mismatch("avogadro3d.js", hash(candidate), PINNED_AVOGADRO3D_GLUE_SHA256)
    ]);
  });

  it("reports a one-byte wasm change with its actual and expected hashes", () => {
    const candidate = changed(wasm);
    expect(avogadro3dPinProblems({ glue, wasm: candidate })).toEqual([
      mismatch("avogadro3d.wasm", hash(candidate), PINNED_AVOGADRO3D_WASM_SHA256)
    ]);
  });

  it.each(["glue", "wasm"] as const)("reports a missing %s file", file => {
    const fileName = file === "glue" ? "avogadro3d.js" : "avogadro3d.wasm";
    expect(avogadro3dPinProblems({ glue: file === "glue" ? undefined : glue, wasm: file === "wasm" ? undefined : wasm }))
      .toContain(`Vendored Avogadro 3D module file is missing: packages/avogadro3d-adapter/vendor/${fileName}`);
  });

  it("fails a build through this.error with all mismatch messages joined", async () => {
    const candidate = changed(glue);
    const plugin = avogadro3dPinGuard(() => ({ glue: candidate, wasm }));
    plugin.configResolved({ command: "build", logger: { warn: vi.fn() } });
    const error = vi.fn();
    await plugin.buildStart.call({ error });
    expect(error).toHaveBeenCalledExactlyOnceWith(
      mismatch("avogadro3d.js", hash(candidate), PINNED_AVOGADRO3D_GLUE_SHA256)
    );
  });

  it("warns once in serve mode and does not fail", async () => {
    const candidate = changed(wasm);
    const plugin = avogadro3dPinGuard(() => ({ glue, wasm: candidate }));
    const warn = vi.fn();
    plugin.configResolved({ command: "serve", logger: { warn } });
    const error = vi.fn();
    await plugin.buildStart.call({ error });
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      mismatch("avogadro3d.wasm", hash(candidate), PINNED_AVOGADRO3D_WASM_SHA256)
    );
    expect(error).not.toHaveBeenCalled();
  });
});

const glueText = glue.toString("utf8");
const wasmFile = "assets/avogadro3d-Ab12Cd34.wasm";
const entryFile = "assets/engine3dWorker-Ef56Gh78.js";
const runtimeFile = "assets/worker-runtime-Ij90Kl12.js";
const glueModuleId = "/repo/packages/avogadro3d-adapter/vendor/avogadro3d.js?avogadro3d-module";

function chunk(fields: Partial<OutputChunk> & Pick<OutputChunk, "fileName" | "code">): OutputChunk {
  return {
    type: "chunk", isEntry: false, isDynamicEntry: false, isImplicitEntry: false, facadeModuleId: null,
    name: fields.fileName, imports: [], dynamicImports: [], implicitlyLoadedBefore: [], importedBindings: {},
    exports: [], modules: {}, moduleIds: [], referencedFiles: [], map: null, sourcemapFileName: null, preliminaryFileName: fields.fileName,
    ...fields
  } as OutputChunk;
}

function asset(fileName: string, source: Uint8Array): OutputAsset {
  return { type: "asset", fileName, name: undefined, names: [], originalFileName: null, originalFileNames: [], needsCodeReference: false, source } as OutputAsset;
}

/** A worker bundle shaped like Vite's: an entry that statically imports one runtime chunk. */
function workerBundle({
  runtimeCode = `const glue = ${JSON.stringify(glueText)};\nexport const wasmUrl = "/${wasmFile}";`,
  wasmBytes = new Uint8Array(wasm) as Uint8Array,
  facadeModuleId = "C:\\repo\\apps\\desktop\\src\\engine3dWasm\\engine3dWorker.ts",
  runtimeModuleIds = [] as string[],
  extra = [] as (OutputChunk | OutputAsset)[]
} = {}): OutputBundle {
  const items: (OutputChunk | OutputAsset)[] = [
    chunk({ fileName: entryFile, isEntry: true, facadeModuleId, imports: [runtimeFile], code: `import { wasmUrl } from "./worker-runtime-Ij90Kl12.js";\nglobalThis.wasmUrl = wasmUrl;` }),
    chunk({ fileName: runtimeFile, code: runtimeCode, moduleIds: runtimeModuleIds }),
    asset(wasmFile, wasmBytes),
    ...extra
  ];
  return Object.fromEntries(items.map(item => [item.fileName, item]));
}

const passingHandshake = async (_glue: string, _wasm: Uint8Array): Promise<string | undefined> => undefined;

/** A runtime chunk as the build emits it: the glue's factory declared, and the loader calling it with wasmBinary. */
function emittedLoader(factoryDeclaration: string): string {
  return `${factoryDeclaration}\nexport const wasmUrl = "/${wasmFile}";\nexport const load = wasmBinary => initAvogadro3dModule({ wasmBinary, locateFile: file => wasmUrl });`;
}

const pinnedGlueModuleInfo = (id: string) => (id === glueModuleId ? { code: wrapAvogadro3dGlue(glueText) } : { code: "export {}" });

describe("Engine 3D worker pin guard", () => {
  it("passes the vendored wasm and glue, and the real Node handshake on them answers", { timeout: 120_000 }, async () => {
    await expect(checkEngine3dWorkerBundle(workerBundle(), undefined)).resolves.toBe(true);
  });

  it("passes the glue as the build feeds it, a module wrapped by avogadro3dGlueModule, with the real handshake on the emitted factory", { timeout: 120_000 }, async () => {
    const bundle = workerBundle({ runtimeCode: emittedLoader(glueText), runtimeModuleIds: [glueModuleId] });
    await expect(checkEngine3dWorkerBundle(bundle, pinnedGlueModuleInfo)).resolves.toBe(true);
  });

  it("hands the handshake the factory the emitted loader calls, not the module's input source", async () => {
    const emittedFactory = "(() => async (options) => options)()";
    const handshake = vi.fn(passingHandshake);
    const bundle = workerBundle({ runtimeCode: emittedLoader(`var initAvogadro3dModule = ${emittedFactory};`), runtimeModuleIds: [glueModuleId] });
    await expect(checkEngine3dWorkerBundle(bundle, pinnedGlueModuleInfo, { handshake })).resolves.toBe(true);
    expect(handshake).toHaveBeenCalledExactlyOnceWith(`var initAvogadro3dModule = ${emittedFactory};`, new Uint8Array(wasm));
  });

  it("refuses a pinned glue module that a render step replaced in the emitted chunk", { timeout: 120_000 }, async () => {
    const replaced = "var initAvogadro3dModule = (() => async () => { throw new Error(\"replaced at render\"); })();";
    const bundle = workerBundle({ runtimeCode: emittedLoader(replaced), runtimeModuleIds: [glueModuleId] });
    await expect(checkEngine3dWorkerBundle(bundle, pinnedGlueModuleInfo))
      .rejects.toThrow(/^Engine 3D worker: the Node handshake on the built glue and assets\/avogadro3d-Ab12Cd34\.wasm failed: the module did not load: replaced at render/);
  });

  it("refuses a pinned glue module whose factory a render step removed from the emitted chunks", async () => {
    const bundle = workerBundle({ runtimeCode: `var a = 1;\nexport const wasmUrl = "/${wasmFile}";`, runtimeModuleIds: [glueModuleId] });
    await expect(checkEngine3dWorkerBundle(bundle, pinnedGlueModuleInfo, { handshake: passingHandshake }))
      .rejects.toThrow(`Engine 3D worker: the pinned glue module ${glueModuleId} is in the worker's input, but no chunk the worker loads declares a module factory that it calls with wasmBinary`);
  });

  it("refuses two emitted module factories called with wasmBinary", async () => {
    const loader = emittedLoader(glueText);
    const bundle = workerBundle({
      runtimeCode: `${loader}\nvar other = (() => async () => ({}))();\nexport const loadOther = b => other({ wasmBinary: b });`,
      runtimeModuleIds: [glueModuleId]
    });
    await expect(checkEngine3dWorkerBundle(bundle, pinnedGlueModuleInfo, { handshake: passingHandshake }))
      .rejects.toThrow(/^Engine 3D worker: 2 module factories are called with wasmBinary in the worker's chunks \(initAvogadro3dModule in assets\/worker-runtime-Ij90Kl12\.js, other in assets\/worker-runtime-Ij90Kl12\.js\); expected exactly one/);
  });

  it("decodes an expression-free template literal", async () => {
    const template = "`" + glueText.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${") + "`";
    const bundle = workerBundle({ runtimeCode: `const glue = ${template};\nexport const wasmUrl = "/${wasmFile}";` });
    await expect(checkEngine3dWorkerBundle(bundle, undefined, { handshake: passingHandshake })).resolves.toBe(true);
  });

  it("follows a dynamic import to the loader's chunk", async () => {
    const loaderFile = "assets/loader-Mn34Op56.js";
    const bundle = workerBundle({
      runtimeCode: `export const load = () => import("./loader-Mn34Op56.js");\nexport const wasmUrl = "x";`,
      extra: [chunk({ fileName: loaderFile, code: `const glue = ${JSON.stringify(glueText)};\nexport const url = "/${wasmFile}";` })]
    });
    (bundle[runtimeFile] as OutputChunk).dynamicImports = [loaderFile];
    await expect(checkEngine3dWorkerBundle(bundle, undefined, { handshake: passingHandshake })).resolves.toBe(true);
  });

  it("refuses a wasm with one changed byte", async () => {
    await expect(checkEngine3dWorkerBundle(workerBundle({ wasmBytes: changed(wasm) }), undefined, { handshake: passingHandshake }))
      .rejects.toThrow(/^Engine 3D worker: no emitted \.wasm has the pinned SHA-256/);
  });

  it("refuses a pinned wasm that no chunk of the worker references", async () => {
    const bundle = workerBundle({ runtimeCode: `const glue = ${JSON.stringify(glueText)};\nexport const wasmUrl = "/assets/other.wasm";` });
    await expect(checkEngine3dWorkerBundle(bundle, undefined, { handshake: passingHandshake }))
      .rejects.toThrow(`Engine 3D worker: the pinned wasm ${wasmFile} is not referenced by any chunk the worker loads`);
  });

  it.each([
    ["in another directory", "/other/avogadro3d-Ab12Cd34.wasm"],
    ["with a suffix after the name", "/assets/avogadro3d-Ab12Cd34.wasm.bak"],
    ["with a prefix before the name", "/assets/old-avogadro3d-Ab12Cd34.wasm"],
    ["only in its fragment", "/assets/other.wasm#avogadro3d-Ab12Cd34.wasm"],
    ["only in its query", "/assets/other.wasm?avogadro3d-Ab12Cd34.wasm"],
    ["relative to the wrong directory", "../avogadro3d-Ab12Cd34.wasm"]
  ])("refuses a worker whose wasm URL contains the pinned file name but is %s", async (_what, url) => {
    const bundle = workerBundle({ runtimeCode: `const glue = ${JSON.stringify(glueText)};\nexport const wasmUrl = ${JSON.stringify(url)};` });
    await expect(checkEngine3dWorkerBundle(bundle, undefined, { handshake: passingHandshake }))
      .rejects.toThrow(`Engine 3D worker: the pinned wasm ${wasmFile} is not referenced by any chunk the worker loads`);
  });

  it.each([
    ["relative to the chunk", "avogadro3d-Ab12Cd34.wasm"],
    ["dot-relative to the chunk", "./avogadro3d-Ab12Cd34.wasm"],
    ["with a cache-busting query", "/assets/avogadro3d-Ab12Cd34.wasm?v=1"]
  ])("accepts the emitted wasm referenced %s", async (_what, url) => {
    const bundle = workerBundle({ runtimeCode: `const glue = ${JSON.stringify(glueText)};\nexport const wasmUrl = new URL(${JSON.stringify(url)}, import.meta.url).href;` });
    await expect(checkEngine3dWorkerBundle(bundle, undefined, { handshake: passingHandshake })).resolves.toBe(true);
  });

  it("accepts the emitted wasm under a non-root base the worker build reports", async () => {
    const guard = createEngine3dWorkerGuard({ handshake: passingHandshake });
    const plugin = guard.workerPlugin();
    plugin.configResolved({ base: "/app/" });
    const bundle = workerBundle({ runtimeCode: `const glue = ${JSON.stringify(glueText)};\nexport const wasmUrl = "/app/${wasmFile}";` });
    await plugin.generateBundle.call({}, {}, bundle);
    expect(guard.workersChecked).toBe(1);
  });

  it("refuses glue one character off", async () => {
    const off = glueText.slice(0, -2) + (glueText.at(-2) === "x" ? "y" : "x") + glueText.at(-1);
    const bundle = workerBundle({ runtimeCode: `const glue = ${JSON.stringify(off)};\nexport const wasmUrl = "/${wasmFile}";` });
    await expect(checkEngine3dWorkerBundle(bundle, undefined, { handshake: passingHandshake }))
      .rejects.toThrow(/^Engine 3D worker: no string literal or module in the worker's chunks has the pinned glue SHA-256/);
  });

  it("refuses two matching glue literals", async () => {
    const literal = JSON.stringify(glueText);
    const bundle = workerBundle({ runtimeCode: `const a = ${literal};\nconst b = ${literal};\nexport const wasmUrl = "/${wasmFile}";` });
    await expect(checkEngine3dWorkerBundle(bundle, undefined, { handshake: passingHandshake }))
      .rejects.toThrow(/^Engine 3D worker: 2 copies of the pinned glue/);
  });

  it("refuses a bundle whose handshake fails, naming the problem", async () => {
    await expect(checkEngine3dWorkerBundle(workerBundle(), undefined, { handshake: async () => "no ready event" }))
      .rejects.toThrow(/^Engine 3D worker: the Node handshake on the built glue and assets\/avogadro3d-Ab12Cd34\.wasm failed: no ready event/);
  });

  it("answers on the vendored bytes and refuses a wasm that does not instantiate", { timeout: 120_000 }, async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      await expect(avogadro3dNodeHandshake(glueText, new Uint8Array(wasm))).resolves.toBeUndefined();
      // A tampered wasm fails to compile; a valid wasm whose imports the glue cannot satisfy fails
      // to instantiate. Both are refused, and neither leaks the glue's abort.
      await expect(avogadro3dNodeHandshake(glueText, changed(wasm))).resolves.toMatch(/^the module did not load: .*expected magic word/);
      await expect(avogadro3dNodeHandshake(glueText, unlinkableWasm)).resolves.toMatch(/^the module did not load: .*"missing"/);
      await new Promise(resolve => setTimeout(resolve, 50));
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
    expect(unhandled).toEqual([]);
  });

  it("refuses a valid wasm whose start function calls the glue's abort, without leaking a rejection", { timeout: 120_000 }, async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      await expect(avogadro3dNodeHandshake(glueText, startAbortWasm)).resolves.toMatch(/^the module did not load: the module aborted/);
      await new Promise(resolve => setTimeout(resolve, 50));
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
    expect(unhandled).toEqual([]);
  });

  it("reports a glue that does not load as a handshake problem", async () => {
    await expect(avogadro3dNodeHandshake("var initAvogadro3dModule = undefined;", new Uint8Array(wasm)))
      .resolves.toMatch(/^the module did not load: /);
  });

  it("ignores a bundle with no engine3d entry, and the app build then fails", async () => {
    const guard = createEngine3dWorkerGuard({ handshake: passingHandshake });
    const other = workerBundle({ facadeModuleId: "/repo/apps/desktop/src/conformerWorker.ts" });
    await expect(checkEngine3dWorkerBundle(other, undefined)).resolves.toBe(false);
    await guard.workerPlugin().generateBundle.call({}, {}, other);
    expect(guard.workersChecked).toBe(0);
    expect(() => guard.mainPlugin().generateBundle()).toThrow("Engine 3D worker: the worker was not built");
  });

  it("lets the app build through once the shared guard checked an engine3d worker", async () => {
    const guard = createEngine3dWorkerGuard({ handshake: passingHandshake });
    await guard.workerPlugin().generateBundle.call({}, {}, workerBundle());
    expect(guard.workersChecked).toBe(1);
    expect(() => guard.mainPlugin().generateBundle()).not.toThrow();
    expect(guard.mainPlugin().apply).toBe("build");
  });

  it("is registered after the worker-chunk guard in worker builds and in the app build", () => {
    const config = readFileSync(new URL("../../apps/desktop/vite.config.ts", import.meta.url), "utf8");
    expect(config).toMatch(/const engine3dWorkerGuard = createEngine3dWorkerGuard\(\);/);
    expect(config).toMatch(/plugins:\s*\(\)\s*=>\s*\[workerChunksGuard\(\),\s*engine3dWorkerGuard\.workerPlugin\(\)/);
    expect(config).toMatch(/plugins:\s*\[[^\]]*engine3dWorkerGuard\.mainPlugin\(\)[^\]]*\]/);
  });
});
