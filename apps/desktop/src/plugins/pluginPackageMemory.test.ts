/**
 * Peak-memory measurement for a package just under the package size limit
 * (`DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS.maxCompressedBytes`, 200 MiB).
 *
 * Off by default (it allocates about 600 MiB and takes a while); run it with
 *
 *   CHEMDRAFT_PLUGIN_MEMORY_TEST=1 NODE_OPTIONS=--expose-gc \
 *     pnpm -s vitest run --configLoader runner apps/desktop/src/plugins/pluginPackageMemory.test.ts
 *
 * Add `-t "stored package"` or `-t "deflated package"` to run one case per process: RSS never shrinks
 * back, so a second case in the same process reads a polluted baseline.
 *
 * It builds a zip about 10 MiB under the limit, of incompressible bytes plus a tiny valid manifest and entry, once with the
 * large file stored and once with it deflated (the way `plugin:package` ships real packages), then
 * runs `inspectPluginPackage` and the staging step against an in-memory fake that, like the real disk,
 * does not keep the bytes it is given. Node counts ArrayBuffer backing stores in `external`, and
 * `arrayBuffers` is the part of `external` that is ArrayBuffers, so the two overlap; the test records
 * both and gates on `external` (the larger, so the safer figure). The baseline is taken before the
 * package exists, so the package itself (held by the caller, as the picker's response buffer is) counts.
 *
 * Sampling: a 1 ms timer, plus a reading at every digest call, every staged write and after each phase.
 * The synchronous CRC pass allocates nothing, so the peaks sit in the asynchronous phases the timer and
 * hooks can observe.
 */
import { describe, expect, it } from "vitest";

import { createZipFixture } from "../testSupport/zipFixture";
import { DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS } from "./pluginPackageArchive";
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

/**
 * Force collection and wait until Node has actually released ArrayBuffer backing stores, which are
 * freed after the collection itself. Without the wait, a baseline taken right after a previous case
 * still counts that case's buffers.
 */
async function collect(): Promise<void> {
  const gc = (globalThis as { gc?: () => void }).gc;
  if (!gc) throw new Error("Run with NODE_OPTIONS=--expose-gc so memory readings are meaningful.");
  let previous = Number.POSITIVE_INFINITY;
  for (let attempt = 0; attempt < 20; attempt++) {
    gc();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const current = process.memoryUsage().external;
    if (current >= previous) return;
    previous = current;
  }
}

const PACKAGE_LIMIT = DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS.maxCompressedBytes;
// About 10 MiB under the limit; the zip's own headers and the small files add well under 1 MiB.
const MODEL_BYTES = PACKAGE_LIMIT - 10 * MEBIBYTE;

describe.skipIf(!enabled)("plugin package memory (CHEMDRAFT_PLUGIN_MEMORY_TEST=1)", () => {
  async function measure(deflate: boolean): Promise<{ packageBytes: number; external: number; arrayBuffers: number; rss: number }> {
    await collect();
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
      let model: Uint8Array | undefined = incompressible(MODEL_BYTES);
      zip = await createZipFixture([
        { path: "manifest.json", content: JSON.stringify(manifest) },
        { path: "entry.js", content: "export const ready = true;" },
        { path: "LICENSE", content: "MIT" },
        { path: "model.bin", content: model, deflate }
      ]);
      model = undefined;
    }
    await collect();
    const packageBytes = zip.byteLength;
    expect(packageBytes).toBeGreaterThan(PACKAGE_LIMIT - 12 * MEBIBYTE);
    expect(packageBytes).toBeLessThanOrEqual(PACKAGE_LIMIT);
    record(`package built (held by caller, ${deflate ? "deflated" : "stored"})`);

    // Digest and staged writes are where the large copies live, so read memory at each of them too.
    const subtle = globalThis.crypto.subtle;
    const realDigest = subtle.digest.bind(subtle);
    // A plain wrapper, not a vitest spy: a spy records its arguments and would keep the package alive.
    subtle.digest = (async (...args: Parameters<typeof realDigest>) => {
      sample();
      const result = await realDigest(...args);
      sample();
      return result;
    }) as typeof subtle.digest;
    class SamplingFs extends CountingStagingFs {
      override async writeFile(path: string, bytes: Uint8Array): Promise<void> {
        sample();
        await super.writeFile(path, bytes);
      }
    }

    const sampler = setInterval(sample, 1);
    try {
      let inspection: Awaited<ReturnType<typeof inspectPluginPackage>> | undefined = await inspectPluginPackage({
        zipBytes: zip
      });
      record("after inspectPluginPackage");
      expect(inspection.entries.map((entry) => entry.path)).toContain("model.bin");

      // The picker drops its response buffer once inspection returns.
      zip = undefined;
      await collect();
      record("after the caller released the zip");

      const fs = new SamplingFs();
      await stagePluginEntries(fs, "installed-plugins/probe", inspection.entries);
      record("after stagePluginEntries");
      expect(fs.written.get("installed-plugins/probe/model.bin")).toBe(MODEL_BYTES);

      inspection = undefined;
      await collect();
      record("after the inspection was released");
    } finally {
      clearInterval(sampler);
      subtle.digest = realDigest;
    }

    const toMiB = (bytes: number): string => `${(bytes / MEBIBYTE).toFixed(1)} MiB`;
    const lines = [
      `large file: ${deflate ? "deflated" : "stored"}`,
      `package size: ${packageBytes} bytes (${toMiB(packageBytes)})`,
      `peak external above baseline: ${peak.external} bytes (${toMiB(peak.external)}), ${(peak.external / packageBytes).toFixed(2)}x package`,
      `peak arrayBuffers above baseline: ${peak.arrayBuffers} bytes (${toMiB(peak.arrayBuffers)}), ${(peak.arrayBuffers / packageBytes).toFixed(2)}x package`,
      `peak rss above baseline: ${peak.rss} bytes (${toMiB(peak.rss)}), ${(peak.rss / packageBytes).toFixed(2)}x package`,
      ...phases.map((entry) => `  ${entry.phase}: external ${toMiB(entry.external)}, arrayBuffers ${toMiB(entry.arrayBuffers)}`)
    ];
    console.log(`\n[plugin package memory]\n${lines.join("\n")}`);
    return { packageBytes, ...peak };
  }

  // Gates: JS buffers (external) stay within 3x the package; process memory stays within 4x. RSS is noisy
  // and includes the transient copy made while hashing, so its bound is looser.
  it("inspects and stages a just-under-limit stored package within 3x its size", async () => {
    const result = await measure(false);
    expect(result.external).toBeLessThanOrEqual(3 * result.packageBytes);
    expect(result.rss).toBeLessThanOrEqual(4 * result.packageBytes);
  }, 600_000);

  it("inspects and stages a just-under-limit deflated package within 3x its size", async () => {
    const result = await measure(true);
    expect(result.external).toBeLessThanOrEqual(3 * result.packageBytes);
    expect(result.rss).toBeLessThanOrEqual(4 * result.packageBytes);
  }, 600_000);
});
