import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  PINNED_AVOGADRO3D_GLUE_SHA256,
  PINNED_AVOGADRO3D_WASM_SHA256
} from "../../packages/avogadro3d-adapter/src/pins";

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
