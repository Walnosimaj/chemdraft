import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { avogadro3dPinGuard, avogadro3dPinProblems } from "./pinGuard";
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
