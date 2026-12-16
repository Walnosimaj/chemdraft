import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { installNodeIsoSpecModuleLoader } from "@chemdraft/isospec-adapter/node";

import {
  setRdkitModuleLoader,
  type RdkitModuleLoader
} from "./conformer";
import { createLargeStackRdkitLoader, type RdkitGlueFactory } from "./engineStack";

let realLoader: RdkitModuleLoader | undefined;

function cachedRealLoader(): RdkitModuleLoader {
  if (realLoader) return realLoader;

  const glueUrl = new URL("../vendor/RDKit_minimal.js", import.meta.url);
  const wasmUrl = new URL("../vendor/RDKit_minimal.wasm", import.meta.url);
  const glueSource = readFileSync(glueUrl, "utf8");
  // Every instance (replacements included) goes through the shared 8 MB-stack step; the bytes are read
  // and compiled once per process.
  realLoader = createLargeStackRdkitLoader({
    glueSource,
    createFactory: () => new Function("require", "__dirname", `${glueSource}\n;return initRDKitModule;`)(
      createRequire(import.meta.url),
      dirname(fileURLToPath(glueUrl))
    ) as RdkitGlueFactory,
    readWasm: () => new Uint8Array(readFileSync(wasmUrl)),
    factoryOptions: { locateFile: () => fileURLToPath(wasmUrl) }
  });
  return realLoader;
}

/**
 * Install the vendored RDKit MinimalLib and IsoSpec WASM loaders for Node.js.
 *
 * The installation is process-wide and idempotent. Both engines remain lazy: this function reads
 * the RDKit glue from disk, but the WASM bytes are read, compiled and instantiated only when an adapter
 * asks its registered loader for an engine.
 */
export function installNodeRdkitModuleLoader(): void {
  installNodeIsoSpecModuleLoader();
  setRdkitModuleLoader(cachedRealLoader());
}
