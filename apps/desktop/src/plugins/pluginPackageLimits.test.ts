import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS } from "./pluginPackageArchive";

// The native picker refuses a package longer than MAX_ZIP_BYTES before it reaches TypeScript, and the
// TypeScript reader refuses one longer than maxCompressedBytes. If the two differ, a package is
// accepted by one and refused by the other with a misleading message.
describe("plugin package size limits", () => {
  const rust = readFileSync(
    fileURLToPath(new URL("../../src-tauri/src/plugin_package.rs", import.meta.url)),
    "utf8"
  );

  function parseRustByteConstant(name: string): number {
    const match = new RegExp(`^const ${name}: u64 = ([0-9_ *]+);`, "m").exec(rust);
    if (!match) throw new Error(`${name} is not a plain integer product in plugin_package.rs`);
    return match[1]
      .split("*")
      .map((factor) => Number(factor.trim().replaceAll("_", "")))
      .reduce((product, factor) => product * factor, 1);
  }

  it("keeps the native MAX_ZIP_BYTES equal to the archive reader's maxCompressedBytes", () => {
    expect(parseRustByteConstant("MAX_ZIP_BYTES")).toBe(DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS.maxCompressedBytes);
  });

  it("is 500 MiB", () => {
    expect(parseRustByteConstant("MAX_ZIP_BYTES")).toBe(500 * 1024 * 1024);
  });
});
