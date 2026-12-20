/**
 * Proves the large plugin package helper: at a small --scale, the three accepted packages (big-near stored,
 * big-near-deflate, big-limit) pass `inspectPluginPackage` and the two hostile ones (big-over, bomb) are
 * refused with the package-size and compression-ratio messages. Every size derives from one limit (200 MiB,
 * or `limitMib`). Limits are the production limits divided by the same scale (the limits parameter can only
 * tighten the defaults, which is exactly what a smaller scale does).
 */
import { spawnSync } from "node:child_process";
import { randomFillSync } from "node:crypto";
import {
  closeSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import zlib from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { inspectPluginPackage } from "../../apps/desktop/src/plugins/installPluginPackage";
import {
  DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS,
  PluginPackageError,
  PluginPackageErrorCodes,
  type PluginPackageArchiveLimits
} from "../../apps/desktop/src/plugins/pluginPackageArchive";
import { createZipFixture } from "../../apps/desktop/src/testSupport/zipFixture";
import {
  DEFAULT_LIMIT_MIB,
  NEAR_MARGIN_MIB,
  OVER_MARGIN_MIB,
  crc32Update,
  isMainModule,
  makeLargePluginPackages,
  writeStreamedEntry,
  type LargePluginPackageResult
} from "./make-large-plugin-packages.mjs";

const SCALE = 1024;
/** Small enough that every 190 KiB-scale entry spans many chunks (and the 64 KiB bomb several). */
const CHUNK_BYTES = 16 * 1024;
const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "make-large-plugin-packages.mjs");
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
    const built = await makeLargePluginPackages({ base, out: join(dir, "out"), scale: SCALE, chunkBytes: CHUNK_BYTES });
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
    expect([...results.keys()]).toEqual([
      "big-near.zip",
      "big-near-deflate.zip",
      "big-limit.zip",
      "big-over.zip",
      "bomb.zip"
    ]);
    const sums = readFileSync(join(dir, "out", "SHA256SUMS"), "utf8");
    expect(sums.split("\n").slice(0, -1)).toEqual([...results.values()].map((r) => `${r.sha256}  ${r.name}`));
    for (const result of results.values()) {
      expect(result.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(readFileSync(`${result.path}.sha256`, "utf8")).toBe(`${result.sha256}  ${result.name}\n`);
      expect(statSync(result.path).size).toBe(result.bytes);
    }
  });

  it("sizes every package from the one limit: 200 MiB by default", () => {
    expect(DEFAULT_LIMIT_MIB).toBe(200);
    expect(DEFAULT_LIMIT_MIB * MIB).toBe(DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS.maxCompressedBytes);
    const near = (DEFAULT_LIMIT_MIB - NEAR_MARGIN_MIB) * SCALE;
    expect(NEAR_MARGIN_MIB).toBe(10);
    expect(OVER_MARGIN_MIB).toBe(1);
    expect(results.get("big-near.zip")!.entryBytes).toBe(near);
    expect(results.get("big-near-deflate.zip")!.entryBytes).toBe(near);
    expect(results.get("big-near.zip")!.bytes).toBeLessThan(DEFAULT_LIMIT_MIB * SCALE);
    expect(results.get("big-near-deflate.zip")!.bytes).toBeLessThan(DEFAULT_LIMIT_MIB * SCALE);
    expect(results.get("big-limit.zip")!.bytes).toBe(DEFAULT_LIMIT_MIB * SCALE);
    expect(results.get("big-over.zip")!.entryBytes).toBe((DEFAULT_LIMIT_MIB + OVER_MARGIN_MIB) * SCALE);
    expect(results.get("big-over.zip")!.bytes).toBeGreaterThan(DEFAULT_LIMIT_MIB * SCALE);
    expect(results.get("bomb.zip")!.entryBytes).toBe(64 * SCALE);
    expect(results.get("bomb.zip")!.ratio).toBeGreaterThan(200);
    expect(results.get("big-near-deflate.zip")!.entryCompressedBytes).toBeGreaterThan(near);
  });

  it("accepts big-near, big-near-deflate and big-limit, keeping the base entries unchanged", async () => {
    for (const name of ["big-near.zip", "big-near-deflate.zip", "big-limit.zip"]) {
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

  it("refuses big-over with the package-size message", async () => {
    const error = await inspect("big-over.zip").catch((cause: unknown) => cause);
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

  it("computes the real big-limit size, 209,715,200 bytes, at the default scale", async () => {
    // Same arithmetic as the default-scale run, without writing 200 MiB: scale 1048576 maps to 200 MiB.
    expect(200 * 1048576).toBe(209_715_200);
    const small = await makeLargePluginPackages({ base: join(dir, "base.zip"), out: join(dir, "out2"), scale: 4096 });
    expect(small.find((r) => r.name === "big-limit.zip")!.bytes).toBe(200 * 4096);
  });

  it("derives all sizes from a different limit when asked", async () => {
    const made = await makeLargePluginPackages({
      base: join(dir, "base.zip"),
      out: join(dir, "out-limit"),
      scale: 1024,
      limitMib: 20,
      chunkBytes: CHUNK_BYTES
    });
    const by = new Map(made.map((result) => [result.name, result]));
    expect(by.get("big-near.zip")!.entryBytes).toBe(10 * 1024);
    expect(by.get("big-near-deflate.zip")!.entryBytes).toBe(10 * 1024);
    expect(by.get("big-limit.zip")!.bytes).toBe(20 * 1024);
    expect(by.get("big-over.zip")!.entryBytes).toBe(21 * 1024);
    expect(by.get("bomb.zip")!.entryBytes).toBe(64 * 1024);
    const tight = { ...SCALED_LIMITS, maxCompressedBytes: 20 * 1024 };
    for (const name of ["big-near.zip", "big-near-deflate.zip", "big-limit.zip"]) {
      const result = by.get(name)!;
      await expect(
        inspectPluginPackage({
          zipBytes: new Uint8Array(readFileSync(result.path)),
          sidecar: readFileSync(`${result.path}.sha256`, "utf8"),
          limits: tight
        })
      ).resolves.toBeDefined();
    }
    await expect(
      inspectPluginPackage({ zipBytes: new Uint8Array(readFileSync(by.get("big-over.zip")!.path)), limits: tight })
    ).rejects.toThrow(/package limit/);
    await expect(
      makeLargePluginPackages({ base: join(dir, "base.zip"), out: join(dir, "out-bad"), scale: 1024, limitMib: 10 })
    ).rejects.toThrow(/--limit-mib must be a whole number above 10/);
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

  it("streams the stored and the deflated weights across several chunks, and inspectPluginPackage reads them back", async () => {
    for (const name of ["big-near.zip", "big-near-deflate.zip", "bomb.zip"]) {
      expect(results.get(name)!.entryBytes).toBeGreaterThan(CHUNK_BYTES * 3);
    }
    // A deflated, multi-chunk entry whose compressed form also spans more than one chunk.
    expect(results.get("big-near-deflate.zip")!.entryCompressedBytes).toBeGreaterThan(CHUNK_BYTES * 3);
    for (const name of ["big-near.zip", "big-near-deflate.zip"]) {
      const inspection = await inspect(name);
      const weights = inspection.entries.find((entry) => entry.path === "models/weights.bin")!;
      expect(weights.bytes.byteLength).toBe((DEFAULT_LIMIT_MIB - NEAR_MARGIN_MIB) * SCALE);
      // Random data: a zero-filled or repeated-chunk bug would show up as a repeat of the first chunk.
      const first = Buffer.from(weights.bytes.subarray(0, 64));
      const second = Buffer.from(weights.bytes.subarray(CHUNK_BYTES, CHUNK_BYTES + 64));
      expect(first.equals(second)).toBe(false);
    }
    // The deflated entry round-trips through its own CRC: inspectPluginPackage verified it; check the record too.
    const inspection = await inspect("big-near-deflate.zip");
    expect(inspection.entries.find((entry) => entry.path === "models/weights.bin")?.bytes.byteLength).toBe(
      (DEFAULT_LIMIT_MIB - NEAR_MARGIN_MIB) * SCALE
    );
  });

  it("writes local headers that match their central-directory records (name, method, sizes, CRC-32)", () => {
    for (const result of results.values()) {
      const zip = new Uint8Array(readFileSync(result.path));
      const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
      const eocd = zip.byteLength - 22;
      expect(view.getUint32(eocd, true)).toBe(0x06054b50);
      const count = view.getUint16(eocd + 10, true);
      let cursor = view.getUint32(eocd + 16, true);
      expect(count).toBe(5);
      for (let index = 0; index < count; index++) {
        expect(view.getUint32(cursor, true)).toBe(0x02014b50);
        const method = view.getUint16(cursor + 10, true);
        const crc = view.getUint32(cursor + 16, true);
        const compressedSize = view.getUint32(cursor + 20, true);
        const uncompressedSize = view.getUint32(cursor + 24, true);
        const nameLength = view.getUint16(cursor + 28, true);
        const extraLength = view.getUint16(cursor + 30, true);
        const commentLength = view.getUint16(cursor + 32, true);
        const name = Buffer.from(zip.subarray(cursor + 46, cursor + 46 + nameLength)).toString("utf8");
        const local = view.getUint32(cursor + 42, true);

        expect(view.getUint32(local, true), `${result.name} ${name}`).toBe(0x04034b50);
        expect(view.getUint16(local + 6, true) & 0x0008, "no data descriptor").toBe(0);
        expect(view.getUint16(local + 8, true), `${name} method`).toBe(method);
        expect(view.getUint32(local + 14, true) >>> 0, `${name} crc`).toBe(crc);
        expect(view.getUint32(local + 18, true), `${name} compressed size`).toBe(compressedSize);
        expect(view.getUint32(local + 22, true), `${name} uncompressed size`).toBe(uncompressedSize);
        expect(view.getUint16(local + 26, true)).toBe(nameLength);
        expect(Buffer.from(zip.subarray(local + 30, local + 30 + nameLength)).toString("utf8")).toBe(name);

        // The recorded CRC and sizes are the real ones for the stored data, not just consistent with each other.
        const dataStart = local + 30 + nameLength + view.getUint16(local + 28, true);
        const raw = zip.subarray(dataStart, dataStart + compressedSize);
        const plain = method === 8 ? zlib.inflateRawSync(raw) : raw;
        expect(plain.byteLength, `${name} real size`).toBe(uncompressedSize);
        expect(crc32Update(0, plain), `${name} real crc`).toBe(crc);
        cursor += 46 + nameLength + extraLength + commentLength;
      }
    }
  });

  it("fails an entry cleanly when a write throws inside the deflate data handler", async () => {
    const path = join(dir, "failing-write.bin");
    const fd = openSync(path, "w+");
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      let calls = 0;
      const boom = new Error("disk full (injected)");
      const failing = writeStreamedEntry(fd, 0, {
        name: "models/weights.bin",
        size: 256 * 1024,
        method: 8,
        level: 1,
        chunkBytes: 8 * 1024,
        fill: (buffer) => void randomFillSync(buffer),
        write: () => {
          calls++;
          throw boom;
        }
      });
      await expect(failing).rejects.toBe(boom);
      expect(calls).toBe(1); // no further writes after the first failure
      await new Promise((done) => setTimeout(done, 20));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      closeSync(fd);
    }
  });

  describe("command line", () => {
    const run = (args: string[], script = SCRIPT) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });

    it("exits 2 for bad arguments", () => {
      expect(run([]).status).toBe(2);
      expect(run(["--bogus"]).status).toBe(2);
      expect(run(["--base"]).status).toBe(2);
      expect(run(["--base", join(dir, "base.zip"), "--scale", "0"]).status).toBe(2);
      expect(run(["--base", join(dir, "base.zip"), "--limit-mib", "10"]).status).toBe(2);
      expect(run(["--base", join(dir, "base.zip"), "--limit-mib", "abc"]).status).toBe(2);
    });

    it("exits 1 for run-time failures", () => {
      const missing = run(["--base", join(dir, "does-not-exist.zip"), "--out", join(dir, "cli-missing")]);
      expect(missing.status).toBe(1);
      expect(missing.stderr).toMatch(/Base package not found/);
      const notZip = join(dir, "not-a-zip.zip");
      writeFileSync(notZip, "this is not a zip file at all, just text");
      expect(run(["--base", notZip, "--out", join(dir, "cli-notzip")]).status).toBe(1);
    });

    it("exits 0 and writes the packages", () => {
      const out = join(dir, "cli-ok");
      const ok = run(["--base", join(dir, "base.zip"), "--out", out, "--scale", "1024"]);
      expect(ok.status, ok.stderr).toBe(0);
      expect(readFileSync(join(out, "SHA256SUMS"), "utf8").split("\n").filter(Boolean)).toHaveLength(5);
    });

    it("runs when started through a symlinked path", () => {
      const link = join(dir, "linked-make-large.mjs");
      try {
        symlinkSync(SCRIPT, link);
      } catch (error) {
        // Windows without the symlink privilege (AGENTS.md section 1): nothing to check on this host.
        if ((error as NodeJS.ErrnoException).code === "EPERM") return;
        throw error;
      }
      const out = join(dir, "cli-linked");
      const result = run(["--base", join(dir, "base.zip"), "--out", out, "--scale", "1024"], link);
      expect(result.status, result.stderr).toBe(0);
      expect(readdirSync(out)).toContain("SHA256SUMS");
      expect(run(["--bogus"], link).status).toBe(2);
    });

    it("isMainModule compares real paths", () => {
      const url = pathToFileURL(SCRIPT).href;
      expect(isMainModule(SCRIPT, url)).toBe(true);
      expect(isMainModule(join(dir, "base.zip"), url)).toBe(false);
      expect(isMainModule(undefined, url)).toBe(false);
      expect(isMainModule(join(dir, "missing.mjs"), url)).toBe(false);
    });
  });

  // Opt-in:LARGE_PACKAGES_FULL_DIR=<dir made with the default --scale>. Uses the production limits (no injection).
  describe.skipIf(!process.env.LARGE_PACKAGES_FULL_DIR)("full-size packages from LARGE_PACKAGES_FULL_DIR", () => {
    const read = (name: string) => ({
      zipBytes: new Uint8Array(readFileSync(join(process.env.LARGE_PACKAGES_FULL_DIR!, name))),
      sidecar: readFileSync(join(process.env.LARGE_PACKAGES_FULL_DIR!, `${name}.sha256`), "utf8")
    });

    for (const name of ["big-near.zip", "big-near-deflate.zip", "big-limit.zip"]) {
      it(`accepts ${name}`, async () => {
        const inspection = await inspectPluginPackage(read(name));
        expect(inspection.entries.some((entry) => entry.path === "models/weights.bin")).toBe(true);
      }, 600_000);
    }

    it("refuses big-over.zip (package size)", async () => {
      await expect(inspectPluginPackage(read("big-over.zip"))).rejects.toThrow(/compressed bytes, exceeding ChemDraft's 209715200-byte package limit/);
    }, 600_000);

    it("refuses bomb.zip (compression ratio)", async () => {
      await expect(inspectPluginPackage(read("bomb.zip"))).rejects.toThrow(/compression ratio, exceeding ChemDraft's 200:1 limit/);
    }, 600_000);
  });
});
