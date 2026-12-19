/**
 * Peak-memory measurement for a package near the 500 MiB limit.
 *
 * Off by default (it allocates ~1.5 GiB and takes a while); run it with
 *
 *   CHEMDRAFT_PLUGIN_MEMORY_TEST=1 NODE_OPTIONS=--expose-gc \
 *     pnpm -s vitest run --configLoader runner apps/desktop/src/plugins/pluginPackageMemory.test.ts
 *
 * It builds a ~480 MiB stored zip of incompressible bytes plus a tiny valid manifest and entry, then
 * runs `inspectPluginPackage` and the staging step against an in-memory fake that, like the real disk,
 * does not keep the bytes it is given. Node counts ArrayBuffer backing stores in `external`, and
 * `arrayBuffers` is the part of `external` that is ArrayBuffers, so the two overlap; the test records
 * both and gates on `external` (the larger, so the safer figure). The baseline is taken before the
 * package exists, so the package itself (held by the caller, as the picker's response buffer is) counts.
 */
import { describe, expect, it } from "vitest";

import { createZipFixture } from "../testSupport/zipFixture";
import { inspectPluginPackage, stagePluginEntries } from "./installPluginPackage";
import type { PluginStagingFs } from "./pluginStagingFs";

const MEBIBYTE = 1024 * 1024;
const enabled = process.env.CHEMDRAFT_PLUGIN_MEMORY_TEST === "1";

const manifest = {
  id: "org.chemdraft.test.memory",
  name: "Memory probe",
  version: "1.0.0",
  apiVersion: "^0.1.0",
  entry: "entry.js",
  permissions: [],
  contributes: {
    commands: [], menus: [], panels: [], toolbarButtons: [], toolsets: [], inspectors: [],
    templates: [], importers: [], exporters: [], analyzers: [], transformers: [], recognizers: []
  },
  chemdraftPackage: {
    sdk: "@chemdraft/plugin-api",
    sdkVersion: "0.1.0",
    sourceCommit: "a".repeat(40),
    sourceTree: "clean",
    licenseFile: "LICENSE",
    packagedAt: "2026-12-19T00:00:00.000Z"
  }
};

/** Counts what staging writes without retaining it, as a real disk write would not. */
class CountingStagingFs implements PluginStagingFs {
  readonly written = new Map<string, number>();
  async writeFile(path: string, bytes: Uint8Array): Promise<void> { this.written.set(path, bytes.byteLength); }
  async readTextFile(): Promise<string | undefined> { return undefined; }
  async writeTextFile(): Promise<void> { /* unused */ }
  async rename(): Promise<void> { /* unused */ }
  async removeDir(): Promise<void> { /* unused */ }
  async readDirNames(): Promise<readonly string[]> { return []; }
  async mkdir(): Promise<void> { /* unused */ }
  async exists(): Promise<boolean> { return false; }
}

function incompressible(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  for (let offset = 0; offset < length; offset += 65_536) {
    crypto.getRandomValues(bytes.subarray(offset, Math.min(offset + 65_536, length)));
  }
  return bytes;
}

function collect(): void {
  (globalThis as { gc?: () => void }).gc?.();
}

describe.skipIf(!enabled)("plugin package memory (CHEMDRAFT_PLUGIN_MEMORY_TEST=1)", () => {
  it("inspects and stages a ~480 MiB package within 3x its size", async () => {
    collect();
    const baseline = process.memoryUsage();
    const peak = { external: 0, arrayBuffers: 0, rss: 0 };
    const phases: Array<{ phase: string; external: number; arrayBuffers: number }> = [];
    const sample = (): void => {
      const usage = process.memoryUsage();
      peak.external = Math.max(peak.external, usage.external - baseline.external);
      peak.arrayBuffers = Math.max(peak.arrayBuffers, usage.arrayBuffers - baseline.arrayBuffers);
      peak.rss = Math.max(peak.rss, usage.rss - baseline.rss);
    };
    const record = (phase: string): void => {
      sample();
      const usage = process.memoryUsage();
      phases.push({
        phase,
        external: usage.external - baseline.external,
        arrayBuffers: usage.arrayBuffers - baseline.arrayBuffers
      });
    };

    let zip: Uint8Array | undefined;
    {
      let model: Uint8Array | undefined = incompressible(480 * MEBIBYTE - 4096);
      zip = await createZipFixture([
        { path: "manifest.json", content: JSON.stringify(manifest) },
        { path: "entry.js", content: "export const ready = true;" },
        { path: "LICENSE", content: "MIT" },
        { path: "model.bin", content: model }
      ]);
      model = undefined;
    }
    collect();
    const packageBytes = zip.byteLength;
    expect(packageBytes).toBeGreaterThan(470 * MEBIBYTE);
    expect(packageBytes).toBeLessThanOrEqual(500 * MEBIBYTE);
    record("package built (held by caller)");

    const sampler = setInterval(sample, 5);
    try {
      let inspection: Awaited<ReturnType<typeof inspectPluginPackage>> | undefined = await inspectPluginPackage({
        zipBytes: zip
      });
      record("after inspectPluginPackage");
      expect(inspection.entries.map((entry) => entry.path)).toContain("model.bin");

      // The picker drops its response buffer once inspection returns.
      zip = undefined;
      collect();
      record("after the caller released the zip");

      const fs = new CountingStagingFs();
      await stagePluginEntries(fs, "installed-plugins/probe", inspection.entries);
      record("after stagePluginEntries");
      expect(fs.written.get("installed-plugins/probe/model.bin")).toBe(480 * MEBIBYTE - 4096);

      inspection = undefined;
      collect();
      record("after the inspection was released");
    } finally {
      clearInterval(sampler);
    }

    const toMiB = (bytes: number): string => `${(bytes / MEBIBYTE).toFixed(1)} MiB`;
    const lines = [
      `package size: ${packageBytes} bytes (${toMiB(packageBytes)})`,
      `peak external above baseline: ${peak.external} bytes (${toMiB(peak.external)}), ${(peak.external / packageBytes).toFixed(2)}x package`,
      `peak arrayBuffers above baseline: ${peak.arrayBuffers} bytes (${toMiB(peak.arrayBuffers)}), ${(peak.arrayBuffers / packageBytes).toFixed(2)}x package`,
      `peak rss above baseline: ${peak.rss} bytes (${toMiB(peak.rss)}), ${(peak.rss / packageBytes).toFixed(2)}x package`,
      ...phases.map((entry) => `  ${entry.phase}: external ${toMiB(entry.external)}, arrayBuffers ${toMiB(entry.arrayBuffers)}`)
    ];
    console.log(`\n[plugin package memory]\n${lines.join("\n")}`);

    expect(peak.external).toBeLessThanOrEqual(3 * packageBytes);
  }, 600_000);
});
