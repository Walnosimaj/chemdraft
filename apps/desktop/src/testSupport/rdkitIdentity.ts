import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { setRdkitModuleLoader } from "../../../../packages/rdkit-adapter/src/conformer";
import { createLargeStackRdkitLoader, type RdkitGlueFactory } from
  "../../../../packages/rdkit-adapter/src/engineStack";

/**
 * jsdom rewrites import.meta.url to HTTP; load the real vendored WASM by filesystem path, through the
 * same 8 MB-stack loader step the app uses.
 */
export function installDomRdkitLoader(setLoader = setRdkitModuleLoader): void {
  const vendor = resolve("packages/rdkit-adapter/vendor");
  const glue = resolve(vendor, "RDKit_minimal.js");
  const glueSource = readFileSync(glue, "utf8");
  setLoader(createLargeStackRdkitLoader({
    glueSource,
    createFactory: () => new Function("require", "__dirname", `${glueSource}\n;return initRDKitModule;`)(
      createRequire(glue), vendor
    ) as RdkitGlueFactory,
    readWasm: () => new Uint8Array(readFileSync(resolve(vendor, "RDKit_minimal.wasm")))
  }));
}
