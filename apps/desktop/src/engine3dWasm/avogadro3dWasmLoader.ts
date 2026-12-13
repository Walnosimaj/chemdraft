/**
 * Loads the vendored Avogadro 3D WebAssembly module (packages/avogadro3d-adapter/vendor/BUILD.md)
 * in a web view's worker and opens a session on it.
 *
 * Unlike `rdkitWasmLoader.ts` and `isospecWasmLoader.ts`, nothing here evaluates code from a
 * string: the glue is an ordinary module import, wrapped at build time by `avogadro3dGlueModule.ts`
 * (the `?avogadro3d-module` query), so the bundler sees it as code and a CSP without `unsafe-eval`
 * still allows it. The `.wasm` comes from `?url`, and its bytes are fetched here and passed as
 * `wasmBinary`, because `WebAssembly.instantiateStreaming` rejects in the packaged Tauri build,
 * whose asset protocol serves no `application/wasm` Content-Type. A failed fetch fails the load:
 * there is no fallback to the glue's own streaming fetch. The bytes are compiled and instantiated
 * through `loadAvogadro3dModule`, so a module that fails to load (or aborts) rejects the session's
 * load, which the worker reports as an ordinary engine failure, and no rejection escapes unhandled.
 *
 * The module loads when a session starts (AGENTS.md section 13), once per session's worker.
 */
import {
  createAvogadro3dSession,
  type Avogadro3dModuleFactory,
  type Avogadro3dSession,
  type Avogadro3dSwitches
} from "@chemdraft/avogadro3d-adapter";
import initAvogadro3dModule from "../../node_modules/@chemdraft/avogadro3d-adapter/vendor/avogadro3d.js?avogadro3d-module";
import avogadro3dWasmUrl from "../../node_modules/@chemdraft/avogadro3d-adapter/vendor/avogadro3d.wasm?url";
import { loadAvogadro3dModule } from "./avogadro3dModuleLoad";

async function fetchAvogadro3dWasm(): Promise<Uint8Array> {
  const response = await fetch(avogadro3dWasmUrl);
  if (!response.ok) {
    throw new Error(`Could not fetch the Interactive 3D module (HTTP ${response.status}).`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

const avogadro3dWasmModuleFactory: Avogadro3dModuleFactory = async (options = {}) => {
  const wasmBinary = await fetchAvogadro3dWasm();
  // The glue is called here, by its own name and with `wasmBinary` written out: the build's worker
  // guard finds the module factory as emitted by exactly this call (tools/engine3d-module/pinGuard.ts).
  return loadAvogadro3dModule(wasmBinary, hooks => initAvogadro3dModule({
    ...options,
    ...hooks,
    wasmBinary,
    locateFile: (file: string) => (file.endsWith(".wasm") ? avogadro3dWasmUrl : file)
  }));
};

export function createAvogadro3dWasmSession(switches: Avogadro3dSwitches = {}): Promise<Avogadro3dSession> {
  return createAvogadro3dSession(avogadro3dWasmModuleFactory, switches);
}
