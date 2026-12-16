/**
 * Registers the custom RDKit MinimalLib WASM (vendored — see
 * packages/rdkit-adapter/vendor/BUILD.md) as the RDKit module loader, for the window and every worker
 * that uses RDKit (analysis, conformer, 3D chemistry, depiction, identity).
 *
 * The vendored glue is a UMD Emscripten module that declares `var initRDKitModule` (no ESM
 * syntax). We inline its source via Vite's `?raw` and evaluate it in a fresh function scope
 * to obtain that factory — a module worker can't `importScripts`, and CSP is `null` in this
 * app so eval-class loading is allowed.
 *
 * Every instance is started by the adapter's shared loader step (`createLargeStackRdkitLoader`), which
 * gives it an 8 MB stack instead of the build's 64 KB one. That step needs the wasm BYTES, so the glue's
 * own fetch/streaming path is never used: we fetch the hashed `.wasm` asset Vite emits via `?url`
 * ourselves. In the packaged Tauri build that matters for a second reason: over Tauri's custom asset
 * protocol `WebAssembly.instantiateStreaming` can reject because the response lacks an
 * `application/wasm` Content-Type (WKWebView enforces this; Chromium dev over http does not), and the
 * glue's streaming→ArrayBuffer fallback has proven unreliable there. If `fetch` fails we read the same
 * asset with XMLHttpRequest (the glue's own fallback transport), and those bytes go through the same
 * step; there is no path that starts the engine on its small stack. The bytes are read and compiled once
 * per window or worker, so a replacement after an engine failure reuses them.
 */
import { createLargeStackRdkitLoader, setRdkitModuleLoader, type RdkitGlueFactory } from "@chemdraft/rdkit-adapter";
import rdkitGlueSource from "../node_modules/@chemdraft/rdkit-adapter/vendor/RDKit_minimal.js?raw";
import rdkitWasmUrl from "../node_modules/@chemdraft/rdkit-adapter/vendor/RDKit_minimal.wasm?url";

let registered = false;

function readWithXhr(url: string): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("GET", url, true);
    request.responseType = "arraybuffer";
    request.onload = () => {
      // Status 0 with a body is how custom-scheme and file responses report success.
      if ((request.status === 200 || request.status === 0) && request.response instanceof ArrayBuffer &&
          request.response.byteLength > 0) {
        resolve(request.response);
      } else {
        reject(new Error(`The chemistry engine file could not be read (status ${request.status}).`));
      }
    };
    request.onerror = () => reject(new Error("The chemistry engine file could not be read."));
    request.send(null);
  });
}

/** The vendored wasm bytes: `fetch` first, then XMLHttpRequest. */
export async function readRdkitWasmBytes(
  url: string = rdkitWasmUrl,
  transports: { fetch?: typeof fetch; xhr?: (url: string) => Promise<ArrayBuffer> } = {}
): Promise<ArrayBuffer> {
  const fetchBytes = transports.fetch ?? (typeof fetch === "function" ? fetch : undefined);
  let fetchFailure: unknown;
  if (fetchBytes) {
    try {
      const response = await fetchBytes(url);
      if (response.ok) return await response.arrayBuffer();
      fetchFailure = new Error(`The chemistry engine file could not be fetched (status ${response.status}).`);
    } catch (error) {
      fetchFailure = error;
    }
  }
  const xhr = transports.xhr ?? (typeof XMLHttpRequest === "function" ? readWithXhr : undefined);
  if (!xhr) throw fetchFailure ?? new Error("The chemistry engine file cannot be read here.");
  return xhr(url);
}

export function registerRdkitWasmLoader(): void {
  if (registered) return;
  registered = true;
  setRdkitModuleLoader(createLargeStackRdkitLoader({
    glueSource: rdkitGlueSource,
    // The UMD glue declares `var initRDKitModule`; run it in a fresh function scope and
    // return that factory. `module`/`exports`/`define` are undefined here, so the glue's
    // CJS/AMD footer branches are skipped.
    createFactory: () => new Function(`${rdkitGlueSource}\n;return initRDKitModule;`)() as RdkitGlueFactory,
    readWasm: () => readRdkitWasmBytes(),
    factoryOptions: { locateFile: (file: string): string => (file.endsWith(".wasm") ? rdkitWasmUrl : file) }
  }));
}
