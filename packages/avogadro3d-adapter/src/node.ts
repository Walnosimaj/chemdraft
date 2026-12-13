import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createAvogadro3dSession,
  type Avogadro3dModuleFactory,
  type Avogadro3dModuleFactoryOptions,
  type Avogadro3dSession,
  type Avogadro3dSwitches
} from "@chemdraft/avogadro3d-adapter";

let cachedFactory: Avogadro3dModuleFactory | undefined;

export function nodeAvogadro3dModuleFactory(): Avogadro3dModuleFactory {
  if (cachedFactory) return cachedFactory;

  const glueUrl = new URL("../vendor/avogadro3d.js", import.meta.url);
  const wasmUrl = new URL("../vendor/avogadro3d.wasm", import.meta.url);
  const glueSource = readFileSync(glueUrl, "utf8");
  const wasmBinary = new Uint8Array(readFileSync(wasmUrl));
  const factory = new Function("require", "__dirname", `${glueSource}\n;return initAvogadro3dModule;`)(
    createRequire(import.meta.url),
    dirname(fileURLToPath(glueUrl))
  ) as (options?: Avogadro3dModuleFactoryOptions) => ReturnType<Avogadro3dModuleFactory>;

  cachedFactory = (options = {}) => factory({
    ...options,
    locateFile: () => fileURLToPath(wasmUrl),
    wasmBinary
  });
  return cachedFactory;
}

export function createNodeAvogadro3dSession(switches: Avogadro3dSwitches = {}): Promise<Avogadro3dSession> {
  return createAvogadro3dSession(nodeAvogadro3dModuleFactory(), switches);
}
