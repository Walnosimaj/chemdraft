import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

import { ZIP64_SENTINEL_16, ZIP64_SENTINEL_32, createZipFixture, sidecarFor, tamperByte } from "../testSupport/zipFixture";
import {
  DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS,
  PluginPackageError,
  PluginPackageErrorCodes,
  crc32,
  parseChecksumSidecar,
  readPluginPackageArchive,
  safeEntryPath,
  sha256Hex,
  tightenPluginPackageLimits,
  verifyPackageChecksum
} from "./pluginPackageArchive";

/** The real artifact `plugin:package` emits. A build output (gitignored), so tests using it skip when absent. */
const realPackagePath = fileURLToPath(
  new URL("../../../../dist/plugin-packages/mass-fragment-demo-0.0.0.zip", import.meta.url)
);
const hasRealPackage = existsSync(realPackagePath);

async function expectPackageError(promise: Promise<unknown>, code: string): Promise<PluginPackageError> {
  const error = await promise.then(
    () => undefined,
    (cause: unknown) => cause
  );
  expect(error, "expected the archive to be refused").toBeInstanceOf(PluginPackageError);
  expect((error as PluginPackageError).code).toBe(code);
  return error as PluginPackageError;
}

describe("readPluginPackageArchive", () => {
  it("reads stored and deflated entries, skipping directory entries", async () => {
    const zip = await createZipFixture([
      { path: "manifest.json", content: '{"id":"x"}' },
      { path: "assets/", directory: true },
      { path: "assets/worker.js", content: "export const worker = 1;\n".repeat(200), deflate: true },
      { path: "entry.js", content: "export const entry = 1;" }
    ]);

    const entries = await readPluginPackageArchive(zip);

    expect(entries.map((entry) => entry.path)).toEqual(["manifest.json", "assets/worker.js", "entry.js"]);
    expect(new TextDecoder().decode(entries[0].bytes)).toBe('{"id":"x"}');
    expect(new TextDecoder().decode(entries[1].bytes)).toBe("export const worker = 1;\n".repeat(200));
  });

  it("refuses an entry whose CRC-32 does not match — integrity is checked with or without a sidecar", async () => {
    const zip = await createZipFixture([{ path: "entry.js", content: "export const entry = 1;", crcOverride: 0x12345678 }]);

    const error = await expectPackageError(readPluginPackageArchive(zip), PluginPackageErrorCodes.CorruptEntry);
    expect(error.message).toContain("CRC-32");
    expect(error.message).toContain("entry.js");
  });

  it("refuses an entry whose declared length disagrees with its contents", async () => {
    const zip = await createZipFixture([{ path: "entry.js", content: "abc", sizeOverride: 100 }]);
    await expectPackageError(readPluginPackageArchive(zip), PluginPackageErrorCodes.CorruptEntry);
  });

  it.skipIf(typeof (ArrayBuffer.prototype as { transfer?: unknown }).transfer !== "function")(
    "empties the entries it had unpacked, and the buffer it was filling, when a later entry is refused",
    async () => {
      const sizes: number[] = [];
      const proto = ArrayBuffer.prototype as unknown as { transfer: (this: ArrayBuffer, length?: number) => ArrayBuffer };
      const real = proto.transfer;
      const spy = vi.spyOn(proto, "transfer").mockImplementation(function (this: ArrayBuffer, length?: number) {
        sizes.push(this.byteLength);
        return real.call(this, length);
      });
      try {
        const zip = await createZipFixture([
          { path: "a.bin", content: "A".repeat(1000) },
          { path: "b.bin", content: "B".repeat(2000), deflate: true },
          { path: "c.bin", content: "C".repeat(3000), crcOverride: 0x12345678 }
        ]);
        await expectPackageError(readPluginPackageArchive(zip), PluginPackageErrorCodes.CorruptEntry);
        // The two good entries and the refused one (3000 bytes unpacked before its CRC failed).
        expect(sizes.sort((x, y) => x - y)).toEqual([1000, 2000, 3000]);
        // The archive the caller passed in is the caller's to release, not the reader's.
        expect(zip.byteLength).toBeGreaterThan(0);
      } finally {
        spy.mockRestore();
      }
    }
  );

  it("stops a deflate stream that expands beyond its declared size", async () => {
    const zip = await createZipFixture([
      { path: "entry.js", content: "A".repeat(100_000), deflate: true, sizeOverride: 1 }
    ]);
    const error = await expectPackageError(readPluginPackageArchive(zip), PluginPackageErrorCodes.CorruptEntry);
    expect(error.message).toContain("expands beyond its declared 1-byte size");
  });

  it("inflates an entry larger than one write slice, straight from the archive view", async () => {
    // 3.5 MiB of incompressible bytes deflates to far more than one 64 KiB slice of compressed input.
    const content = new Uint8Array(3.5 * 1024 * 1024);
    for (let at = 0; at < content.length; at += 65_536) crypto.getRandomValues(content.subarray(at, at + 65_536));
    const zip = await createZipFixture([
      { path: "small.txt", content: "tiny" },
      { path: "big.bin", content, deflate: true }
    ]);
    // Read from a view into a larger buffer: no assumption that the archive starts at offset 0.
    const padded = new Uint8Array(zip.byteLength + 16);
    padded.set(zip, 8);
    const entries = await readPluginPackageArchive(padded.subarray(8, 8 + zip.byteLength));
    const big = entries.find((entry) => entry.path === "big.bin");
    expect(big?.bytes.byteLength).toBe(content.byteLength);
    expect(crc32(big!.bytes)).toBe(crc32(content));
  });

  describe("a bad deflate stream spanning several write slices", () => {
    // 400 KiB of incompressible bytes deflates to about 400 KiB: more than six 64 KiB write slices.
    const randomBytes = (length: number): Uint8Array => {
      const bytes = new Uint8Array(length);
      for (let at = 0; at < length; at += 65_536) crypto.getRandomValues(bytes.subarray(at, Math.min(at + 65_536, length)));
      return bytes;
    };
    /** Rejections nobody handled while `run` and a short settle period went by. */
    async function unhandledDuring(run: () => Promise<unknown>): Promise<unknown[]> {
      const seen: unknown[] = [];
      const listener = (reason: unknown) => seen.push(reason);
      process.on("unhandledRejection", listener);
      try {
        await run().catch(() => undefined);
        await new Promise((resolve) => setTimeout(resolve, 25));
      } finally {
        process.off("unhandledRejection", listener);
      }
      return seen;
    }

    it("refuses a truncated stream with a clear error and leaves no stray rejection", async () => {
      const content = randomBytes(400 * 1024);
      const whole = await createZipFixture([{ path: "big.bin", content, deflate: true }]);
      // The compressed size the directory declares, cut well past five slices and short of the end.
      const compressed = new DataView(whole.buffer, whole.byteOffset).getUint32(
        whole.byteLength - 22 - 46 - "big.bin".length + 20, true);
      expect(compressed).toBeGreaterThan(6 * 64 * 1024);
      const zip = await createZipFixture([
        { path: "big.bin", content, deflate: true, compressedSizeOverride: 5 * 64 * 1024 + 123 }
      ]);
      let error: unknown;
      const stray = await unhandledDuring(() => readPluginPackageArchive(zip).catch((cause: unknown) => { error = cause; }));
      expect(error).toBeInstanceOf(PluginPackageError);
      expect((error as PluginPackageError).code).toBe(PluginPackageErrorCodes.CorruptEntry);
      expect((error as PluginPackageError).message).toMatch(/"big\.bin" could not be decompressed, so the package is corrupted/);
      expect(stray).toEqual([]);
    });

    it("stops one that expands past its declared size without reading the rest", async () => {
      const content = randomBytes(400 * 1024);
      const zip = await createZipFixture([{ path: "big.bin", content, deflate: true, sizeOverride: 70 * 1024 }]);
      let error: unknown;
      const stray = await unhandledDuring(() => readPluginPackageArchive(zip).catch((cause: unknown) => { error = cause; }));
      expect(error).toBeInstanceOf(PluginPackageError);
      expect((error as PluginPackageError).code).toBe(PluginPackageErrorCodes.CorruptEntry);
      expect((error as PluginPackageError).message).toContain(`expands beyond its declared ${70 * 1024}-byte size`);
      expect(stray).toEqual([]);
    });
  });

  it("clamps limits inside readPluginPackageArchive: larger caller limits cannot loosen the defaults", async () => {
    const zip = await createZipFixture([{ path: "entry.js", content: "abc" }]);
    const loose = { ...DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS, maxEntryUncompressedBytes: Infinity,
      maxCompressionRatio: Number.MAX_VALUE, maxCompressedBytes: Infinity };
    // Declared 600 MiB is over the 200 MiB per-entry default, whatever the caller claims to allow.
    const oversized = await createZipFixture([{ path: "entry.js", content: "abc", sizeOverride: 600 * 1024 * 1024 }]);
    await expectPackageError(readPluginPackageArchive(oversized, loose), PluginPackageErrorCodes.ResourceLimitExceeded);
    // And a tighter limit still applies.
    await expectPackageError(
      readPluginPackageArchive(zip, { ...loose, maxCompressedBytes: zip.byteLength - 1 }),
      PluginPackageErrorCodes.ResourceLimitExceeded
    );
    expect(await readPluginPackageArchive(zip, loose)).toHaveLength(1);
  });

  it("refuses a deflate stream that ends before its declared size", async () => {
    const content = crypto.getRandomValues(new Uint8Array(2_000));
    const zip = await createZipFixture([{ path: "entry.bin", content, deflate: true, sizeOverride: 3_000 }]);
    await expectPackageError(readPluginPackageArchive(zip), PluginPackageErrorCodes.CorruptEntry);
  });

  it("enforces the compressed archive byte limit before parsing", async () => {
    const zip = await createZipFixture([{ path: "entry.js", content: "abc" }]);
    const limits = { ...DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS, maxCompressedBytes: zip.byteLength - 1 };

    const error = await expectPackageError(
      readPluginPackageArchive(zip, limits),
      PluginPackageErrorCodes.ResourceLimitExceeded
    );
    expect(error.message).toContain("compressed bytes");
  });

  it("accepts an archive exactly at each limit and refuses one past it", async () => {
    const zip = await createZipFixture([
      { path: "one.js", content: "1234" },
      { path: "two.js", content: "5678" }
    ]);
    const base = DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS;
    const cases: Array<[string, Partial<typeof base>, Partial<typeof base>, RegExp]> = [
      ["compressed", { maxCompressedBytes: zip.byteLength }, { maxCompressedBytes: zip.byteLength - 1 }, /compressed bytes/],
      ["per-entry", { maxEntryUncompressedBytes: 4 }, { maxEntryUncompressedBytes: 3 }, /per-entry limit/],
      ["total", { maxTotalUncompressedBytes: 8 }, { maxTotalUncompressedBytes: 7 }, /total limit/],
      ["entry-count", { maxEntryCount: 2 }, { maxEntryCount: 1 }, /2 archive entries/]
    ];
    for (const [, atLimit, pastLimit, message] of cases) {
      await expect(readPluginPackageArchive(zip, { ...base, ...atLimit })).resolves.toHaveLength(2);
      const error = await expectPackageError(
        readPluginPackageArchive(zip, { ...base, ...pastLimit }),
        PluginPackageErrorCodes.ResourceLimitExceeded
      );
      expect(error.message).toMatch(message);
    }
  });

  it("ships the documented default limits", () => {
    const mebibyte = 1024 * 1024;
    expect(DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS).toEqual({
      maxCompressedBytes: 200 * mebibyte,
      maxEntryCount: 1024,
      maxEntryUncompressedBytes: 200 * mebibyte,
      maxTotalUncompressedBytes: 256 * mebibyte,
      maxCompressionRatio: 200
    });
  });

  it("enforces the central-directory entry-count limit", async () => {
    const zip = await createZipFixture([
      { path: "one.js", content: "1" },
      { path: "two.js", content: "2" },
      { path: "three.js", content: "3" }
    ]);
    const limits = { ...DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS, maxEntryCount: 2 };

    const error = await expectPackageError(
      readPluginPackageArchive(zip, limits),
      PluginPackageErrorCodes.ResourceLimitExceeded
    );
    expect(error.message).toContain("3 archive entries");
  });

  it("enforces per-entry and total uncompressed limits from metadata before inflation", async () => {
    const oversizedEntry = await createZipFixture([{ path: "entry.js", content: "12345" }]);
    const perEntryLimits = { ...DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS, maxEntryUncompressedBytes: 4 };
    let error = await expectPackageError(
      readPluginPackageArchive(oversizedEntry, perEntryLimits),
      PluginPackageErrorCodes.ResourceLimitExceeded
    );
    expect(error.message).toContain("per-entry limit");

    const oversizedTotal = await createZipFixture([
      { path: "one.js", content: "1234" },
      { path: "two.js", content: "5678" }
    ]);
    const totalLimits = { ...DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS, maxTotalUncompressedBytes: 7 };
    error = await expectPackageError(
      readPluginPackageArchive(oversizedTotal, totalLimits),
      PluginPackageErrorCodes.ResourceLimitExceeded
    );
    expect(error.message).toContain("total limit");
  });

  it("validates the complete archive's limits before inflating an earlier entry", async () => {
    const zip = await createZipFixture([
      // If the reader inflates as it scans, this deliberately bad CRC would win. The later total-size
      // violation must be found first so no decompressor sees attacker-controlled bytes prematurely.
      { path: "first.js", content: "1234", deflate: true, crcOverride: 0x12345678 },
      { path: "second.js", content: "5678" }
    ]);
    const limits = { ...DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS, maxTotalUncompressedBytes: 7 };

    const error = await expectPackageError(
      readPluginPackageArchive(zip, limits),
      PluginPackageErrorCodes.ResourceLimitExceeded
    );
    expect(error.message).toContain("total limit");
  });

  it("rejects excessive compression ratios before decompression", async () => {
    const zip = await createZipFixture([
      { path: "entry.js", content: "repeated source line\n".repeat(2_000), deflate: true }
    ]);
    const limits = { ...DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS, maxCompressionRatio: 2 };

    const error = await expectPackageError(
      readPluginPackageArchive(zip, limits),
      PluginPackageErrorCodes.ResourceLimitExceeded
    );
    expect(error.message).toContain("compression ratio");
  });

  it("refuses an encrypted entry rather than producing garbage", async () => {
    const zip = await createZipFixture([{ path: "entry.js", content: "abc", flags: 0x0001 }]);
    const error = await expectPackageError(readPluginPackageArchive(zip), PluginPackageErrorCodes.UnsupportedArchive);
    expect(error.message).toContain("encrypted");
  });

  it("refuses a compression method it cannot read", async () => {
    const zip = await createZipFixture([{ path: "entry.js", content: "abc", methodOverride: 14 }]);
    const error = await expectPackageError(readPluginPackageArchive(zip), PluginPackageErrorCodes.UnsupportedArchive);
    expect(error.message).toContain("compression method 14");
  });

  // "Zip64 fails closed and loudly" is a headline safety property of this reader: every 32-bit field
  // below can carry a sentinel meaning "the real value lives in a Zip64 extra field", and silently
  // treating a sentinel as a real length/offset is how a reader ends up doing arithmetic on 0xffffffff.
  // Each guard is driven independently so one still-working guard cannot mask a broken one.
  it("refuses a Zip64 end-of-central-directory locator", async () => {
    const zip = await createZipFixture([{ path: "entry.js", content: "abc" }], { zip64Locator: true });
    const error = await expectPackageError(readPluginPackageArchive(zip), PluginPackageErrorCodes.UnsupportedArchive);
    expect(error.message).toContain("Zip64");
  });

  it("refuses the Zip64 entry-count and central-directory-offset sentinels in the EOCD", async () => {
    const withEntryCountSentinel = await createZipFixture([{ path: "entry.js", content: "abc" }], {
      entryCountOverride: ZIP64_SENTINEL_16
    });
    expect(
      (await expectPackageError(readPluginPackageArchive(withEntryCountSentinel), PluginPackageErrorCodes.UnsupportedArchive))
        .message
    ).toContain("Zip64");

    const withOffsetSentinel = await createZipFixture([{ path: "entry.js", content: "abc" }], {
      centralDirectoryOffsetOverride: ZIP64_SENTINEL_32
    });
    expect(
      (await expectPackageError(readPluginPackageArchive(withOffsetSentinel), PluginPackageErrorCodes.UnsupportedArchive)).message
    ).toContain("Zip64");
  });

  it("refuses a Zip64 sentinel in an entry's sizes or local-header offset", async () => {
    for (const override of [
      { compressedSizeOverride: ZIP64_SENTINEL_32 },
      { sizeOverride: ZIP64_SENTINEL_32 },
      { localHeaderOffsetOverride: ZIP64_SENTINEL_32 }
    ]) {
      const zip = await createZipFixture([{ path: "entry.js", content: "abc", ...override }]);
      const error = await expectPackageError(readPluginPackageArchive(zip), PluginPackageErrorCodes.UnsupportedArchive);
      expect(error.message, JSON.stringify(override)).toContain("Zip64");
    }
  });

  it("refuses a file that is not a zip, and one that is truncated", async () => {
    await expectPackageError(
      readPluginPackageArchive(new TextEncoder().encode("this is definitely not a zip archive at all")),
      PluginPackageErrorCodes.MalformedArchive
    );
    await expectPackageError(readPluginPackageArchive(new Uint8Array(4)), PluginPackageErrorCodes.MalformedArchive);

    // Losing the trailing EOCD is the classic truncated download.
    const zip = await createZipFixture([{ path: "entry.js", content: "abc" }]);
    await expectPackageError(readPluginPackageArchive(zip.slice(0, zip.byteLength - 10)), PluginPackageErrorCodes.MalformedArchive);
  });

  it("refuses a duplicated entry, whose contents would otherwise be ambiguous", async () => {
    const zip = await createZipFixture([
      { path: "entry.js", content: "first" },
      { path: "entry.js", content: "second" }
    ]);
    const error = await expectPackageError(readPluginPackageArchive(zip), PluginPackageErrorCodes.MalformedArchive);
    expect(error.message).toContain("more than once");
  });

  it("refuses an empty archive", async () => {
    const zip = await createZipFixture([]);
    await expectPackageError(readPluginPackageArchive(zip), PluginPackageErrorCodes.MalformedArchive);
  });

  // Criterion 7: a package must never write outside its staging directory.
  it("refuses every shape of path-traversal entry", async () => {
    for (const hostile of [
      "../../../../etc/passwd",
      "assets/../../../etc/passwd",
      "/etc/passwd",
      "..\\..\\Windows\\System32\\evil.dll",
      "C:\\Windows\\evil.dll"
    ]) {
      const zip = await createZipFixture([{ path: hostile, content: "pwned" }]);
      await expectPackageError(readPluginPackageArchive(zip), PluginPackageErrorCodes.UnsafeEntryPath);
    }
  });
});

describe("safeEntryPath", () => {
  it("accepts ordinary package paths and normalizes harmless noise", () => {
    expect(safeEntryPath("entry.js")).toBe("entry.js");
    expect(safeEntryPath("assets/worker-BcY5tkZR.js")).toBe("assets/worker-BcY5tkZR.js");
    // `.` and doubled separators do not change where a file lands, so they are cleaned rather than refused.
    expect(safeEntryPath("./assets//worker.js")).toBe("assets/worker.js");
  });

  it("refuses anything that could escape, including via a backslash separator", () => {
    for (const hostile of ["../x", "a/../../x", "/abs", "C:/x", "..\\x", "a\\..\\..\\x", "\0", "a\0b"]) {
      expect(() => safeEntryPath(hostile), hostile).toThrow(PluginPackageError);
    }
    expect(() => safeEntryPath("")).toThrow(PluginPackageError);
  });
});

describe("checksums", () => {
  it("verifies a matching sidecar and refuses a tampered archive", async () => {
    const zip = await createZipFixture([{ path: "entry.js", content: "export const entry = 1;" }]);
    const sidecar = await sidecarFor(zip);

    await expect(verifyPackageChecksum(zip, sidecar)).resolves.toBeUndefined();

    // Criterion 3: flip a byte. Target the stored file data, so the archive still parses and only the
    // checksum betrays it — the realistic corruption case.
    const tampered = tamperByte(zip, 40);
    const error = await expectPackageError(verifyPackageChecksum(tampered, sidecar), PluginPackageErrorCodes.ChecksumMismatch);
    expect(error.message).toContain("does not match its .sha256 checksum");
  });

  it("refuses a sidecar with no digest in it", async () => {
    const zip = await createZipFixture([{ path: "entry.js", content: "abc" }]);
    await expectPackageError(verifyPackageChecksum(zip, "not a checksum\n"), PluginPackageErrorCodes.ChecksumMismatch);
    expect(() => parseChecksumSidecar("garbage")).toThrow(PluginPackageError);
  });

  it("parses a shasum-format sidecar", () => {
    const digest = "9d83a901d94764d60bc4ba2c7aaf1bac90f9b8fc5e5577cd9aaeac182a56d8c9";
    expect(parseChecksumSidecar(`${digest}  mass-fragment-demo-0.0.0.zip\n`)).toBe(digest);
    expect(parseChecksumSidecar(`${digest.toUpperCase()}  x.zip`)).toBe(digest);
  });

  it("hashes exactly a view's window without needing a copy of the larger buffer", async () => {
    const backing = new TextEncoder().encode("xxabcxx");
    const view = backing.subarray(2, 5);
    expect(await sha256Hex(view)).toBe(await sha256Hex(new TextEncoder().encode("abc")));
  });

  it("computes a known SHA-256", async () => {
    // The canonical empty-string digest: proves the hex encoding, not just self-consistency.
    expect(await sha256Hex(new Uint8Array(0))).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });
});

describe("tightenPluginPackageLimits", () => {
  it("returns the defaults when nothing is given", () => {
    expect(tightenPluginPackageLimits(undefined)).toEqual(DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS);
  });

  it("keeps a tighter value in every field", () => {
    const tight = {
      maxCompressedBytes: 10, maxEntryCount: 2, maxEntryUncompressedBytes: 5,
      maxTotalUncompressedBytes: 7, maxCompressionRatio: 3
    };
    expect(tightenPluginPackageLimits(tight)).toEqual(tight);
  });

  it("ignores a looser value in every field, including entry count and ratio", () => {
    const d = DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS;
    const loose = {
      maxCompressedBytes: d.maxCompressedBytes * 2,
      maxEntryCount: d.maxEntryCount * 2,
      maxEntryUncompressedBytes: d.maxEntryUncompressedBytes * 2,
      maxTotalUncompressedBytes: d.maxTotalUncompressedBytes * 2,
      maxCompressionRatio: d.maxCompressionRatio * 2
    };
    expect(tightenPluginPackageLimits(loose)).toEqual(d);
    expect(tightenPluginPackageLimits({ ...loose, maxEntryCount: Number.NaN, maxCompressionRatio: Number.POSITIVE_INFINITY }))
      .toEqual(d);
  });
});

describe("crc32", () => {
  it("matches the standard check value", () => {
    // The reference vector: CRC-32("123456789") == 0xCBF43926.
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });
});

// Proving the reader against the artifact M36 must actually install — not only against fixtures the
// same test file invented. Skipped when the package has not been built (dist/ is gitignored); build it
// with `pnpm plugin:package -- examples/plugins/mass-fragment-demo`.
describe.skipIf(!hasRealPackage)("the real mass-fragment-demo package", () => {
  it("unpacks, verifies against its own sidecar, and carries the mass analyzer's manifest", async () => {
    const zip = new Uint8Array(readFileSync(realPackagePath));
    const sidecar = readFileSync(`${realPackagePath}.sha256`, "utf8");

    // The sidecar digest describes the artifact's actual bytes. (No pinned constant: the zip embeds
    // its sourceCommit, so the digest legitimately changes with every commit.)
    await expect(verifyPackageChecksum(zip, sidecar)).resolves.toBeUndefined();
    expect(await sha256Hex(zip)).toBe(parseChecksumSidecar(sidecar));

    const entries = await readPluginPackageArchive(zip);
    const paths = entries.map((entry) => entry.path).sort();
    expect(paths).toContain("manifest.json");
    expect(paths).toContain("entry.js");
    expect(paths).toContain("LICENSE");

    const manifest = JSON.parse(new TextDecoder().decode(entries.find((entry) => entry.path === "manifest.json")!.bytes));
    expect(manifest.id).toBe("org.chemdraft.mass.fragment");
    expect(manifest.entry).toBe("entry.js");
    expect(manifest.permissions).toEqual(["selection.read", "analysis.write", "chemistry.compute", "ui.menu", "ui.panel"]);
  });
});
