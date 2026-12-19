/**
 * Proves the large plugin package helper: at a small --scale, the three accepted packages pass
 * `inspectPluginPackage` and the two hostile ones are refused with the package-size and compression-ratio
 * messages. Limits are the production limits divided by the same scale (the limits parameter can only
 * tighten the defaults, which is exactly what a smaller scale does).
 */
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { inspectPluginPackage } from "../../apps/desktop/src/plugins/installPluginPackage";
import {
  DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS,
  PluginPackageError,
  PluginPackageErrorCodes,
  type PluginPackageArchiveLimits
} from "../../apps/desktop/src/plugins/pluginPackageArchive";
import { createZipFixture } from "../../apps/desktop/src/testSupport/zipFixture";
import { makeLargePluginPackages, type LargePluginPackageResult } from "./make-large-plugin-packages.mjs";

const SCALE = 1024;
const MIB = 1024 * 1024;
/** Production limits with every "MiB" worth `SCALE` bytes instead of 1048576. */
const SCALED_LIMITS: PluginPackageArchiveLimits = {
  ...DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS,
  maxCompressedBytes: (DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS.maxCompressedBytes / MIB) * SCALE,
  maxEntryUncompressedBytes: (DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS.maxEntryUncompressedBytes / MIB) * SCALE,
  maxTotalUncompressedBytes: (DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS.maxTotalUncompressedBytes / MIB) * SCALE
};

function manifestDocument(): Record<string, unknown> {
  return {
    id: "org.chemdraft.test.large-packages",
    name: "Large Package Base Plugin",
    version: "1.0.0",
    apiVersion: "^0.1.0",
    description: "Base package for the large plugin package helper test.",
    entry: "entry.js",
    permissions: [],
    contributes: {
      commands: [],
      menus: [],
      panels: [],
      toolbarButtons: [],
      toolsets: [],
      inspectors: [],
      templates: [],
      importers: [],
      exporters: [],
      analyzers: [],
      transformers: [],
      recognizers: []
    },
    chemdraftPackage: {
      sdk: "@chemdraft/plugin-api",
      sdkVersion: "0.1.0",
      sourceCommit: "0fd3eceec674f207fe2651fe7a19f6438a55fb17",
      sourceTree: "clean",
      licenseFile: "LICENSE",
      packagedAt: "2026-07-16T14:07:19.768Z"
    }
  };
}

describe("make-large-plugin-packages", () => {
  let dir: string;
  let results: Map<string, LargePluginPackageResult>;
  let baseBytes: Uint8Array;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "large-plugin-packages-"));
    // A deflated entry beside stored ones, so copying "method and data unchanged" is exercised.
    baseBytes = await createZipFixture([
      { path: "manifest.json", content: JSON.stringify(manifestDocument()) },
      { path: "entry.js", content: "export const entry = true;\n".repeat(20), deflate: true },
      { path: "assets/worker.js", content: "export const nested = true;" },
      { path: "LICENSE", content: "Not finalized." }
    ]);
    const base = join(dir, "base.zip");
    writeFileSync(base, baseBytes);
    const built = await makeLargePluginPackages({ base, out: join(dir, "out"), scale: SCALE });
    results = new Map(built.map((result) => [result.name, result]));
  });

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  async function inspect(name: string, limits = SCALED_LIMITS) {
    const result = results.get(name);
    if (!result) throw new Error(`no ${name}`);
    const zipBytes = new Uint8Array(readFileSync(result.path));
    const sidecar = readFileSync(`${result.path}.sha256`, "utf8");
    return inspectPluginPackage({ zipBytes, sidecar, limits });
  }

  it("writes the five packages, sidecars and SHA256SUMS in the documented format", () => {
    expect([...results.keys()]).toEqual(["big-480.zip", "big-480-deflate.zip", "big-limit.zip", "big-501.zip", "bomb.zip"]);
    const sums = readFileSync(join(dir, "out", "SHA256SUMS"), "utf8");
    expect(sums.split("\n").slice(0, -1)).toEqual([...results.values()].map((r) => `${r.sha256}  ${r.name}`));
    for (const result of results.values()) {
      expect(result.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(readFileSync(`${result.path}.sha256`, "utf8")).toBe(`${result.sha256}  ${result.name}\n`);
      expect(statSync(result.path).size).toBe(result.bytes);
    }
  });

  it("sizes the packages as specified", () => {
    expect(results.get("big-480.zip")!.entryBytes).toBe(480 * SCALE);
    expect(results.get("big-480-deflate.zip")!.entryBytes).toBe(480 * SCALE);
    expect(results.get("big-limit.zip")!.bytes).toBe(500 * SCALE);
    expect(results.get("big-501.zip")!.entryBytes).toBe(501 * SCALE);
    expect(results.get("big-501.zip")!.bytes).toBeGreaterThan(500 * SCALE);
    expect(results.get("bomb.zip")!.entryBytes).toBe(64 * SCALE);
    expect(results.get("bomb.zip")!.ratio).toBeGreaterThan(200);
    expect(results.get("big-480-deflate.zip")!.entryCompressedBytes).toBeGreaterThan(480 * SCALE);
  });

  it("accepts big-480, big-480-deflate and big-limit, keeping the base entries unchanged", async () => {
    for (const name of ["big-480.zip", "big-480-deflate.zip", "big-limit.zip"]) {
      const inspection = await inspect(name);
      expect(inspection.manifest.id).toBe("org.chemdraft.test.large-packages");
      const weights = inspection.entries.find((entry) => entry.path === "models/weights.bin");
      expect(weights?.bytes.byteLength).toBe(results.get(name)!.entryBytes);
      expect(inspection.entries.map((entry) => entry.path).slice(0, 4)).toEqual([
        "manifest.json",
        "entry.js",
        "assets/worker.js",
        "LICENSE"
      ]);
      expect(new TextDecoder().decode(inspection.entries[1].bytes)).toBe("export const entry = true;\n".repeat(20));
    }
  });

  it("refuses big-501 with the package-size message", async () => {
    const error = await inspect("big-501.zip").catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(PluginPackageError);
    expect((error as PluginPackageError).code).toBe(PluginPackageErrorCodes.ResourceLimitExceeded);
    expect((error as Error).message).toMatch(/compressed bytes, exceeding ChemDraft's \d+-byte package limit/);
  });

  it("refuses bomb with the compression-ratio message", async () => {
    const error = await inspect("bomb.zip").catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(PluginPackageError);
    expect((error as PluginPackageError).code).toBe(PluginPackageErrorCodes.ResourceLimitExceeded);
    expect((error as Error).message).toMatch(/models\/zeros\.bin" declares a [\d.]+:1 compression ratio, exceeding ChemDraft's 200:1 limit/);
  });

  it("makes big-limit the largest accepted package: one byte tighter refuses it", async () => {
    const result = results.get("big-limit.zip")!;
    const tighter = { ...SCALED_LIMITS, maxCompressedBytes: result.bytes - 1 };
    await expect(inspect("big-limit.zip", tighter)).rejects.toThrow(/package limit/);
  });

  it("computes the real big-limit size, 524,288,000 bytes, at the default scale", async () => {
    // Same arithmetic as the default-scale run, without writing 500 MiB: scale 1048576 maps to 500 MiB.
    expect(500 * 1048576).toBe(524_288_000);
    const small = await makeLargePluginPackages({ base: join(dir, "base.zip"), out: join(dir, "out2"), scale: 4096 });
    expect(small.find((r) => r.name === "big-limit.zip")!.bytes).toBe(500 * 4096);
  });

  it("without --out, writes into a new folder under the OS temp directory and nowhere else", async () => {
    const made = await makeLargePluginPackages({ base: join(dir, "base.zip"), scale: 1024 });
    const folder = dirname(made[0].path);
    try {
      expect(realpathSync(dirname(folder))).toBe(realpathSync(tmpdir()));
      expect(made.every((result) => dirname(result.path) === folder)).toBe(true);
      expect(readdirSync(folder).sort()).toEqual(
        ["SHA256SUMS", ...made.flatMap((result) => [result.name, `${result.name}.sha256`])].sort()
      );
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  // Opt-in:LARGE_PACKAGES_FULL_DIR=<dir made with the default --scale>. Uses the production limits (no injection).
  describe.skipIf(!process.env.LARGE_PACKAGES_FULL_DIR)("full-size packages from LARGE_PACKAGES_FULL_DIR", () => {
    const read = (name: string) => ({
      zipBytes: new Uint8Array(readFileSync(join(process.env.LARGE_PACKAGES_FULL_DIR!, name))),
      sidecar: readFileSync(join(process.env.LARGE_PACKAGES_FULL_DIR!, `${name}.sha256`), "utf8")
    });

    for (const name of ["big-480.zip", "big-480-deflate.zip", "big-limit.zip"]) {
      it(`accepts ${name}`, async () => {
        const inspection = await inspectPluginPackage(read(name));
        expect(inspection.entries.some((entry) => entry.path === "models/weights.bin")).toBe(true);
      }, 600_000);
    }

    it("refuses big-501.zip (package size)", async () => {
      await expect(inspectPluginPackage(read("big-501.zip"))).rejects.toThrow(/compressed bytes, exceeding ChemDraft's 524288000-byte package limit/);
    }, 600_000);

    it("refuses bomb.zip (compression ratio)", async () => {
      await expect(inspectPluginPackage(read("bomb.zip"))).rejects.toThrow(/compression ratio, exceeding ChemDraft's 200:1 limit/);
    }, 600_000);
  });
});
