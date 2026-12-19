/**
 * Staging a file in pieces (J13). A file over one piece crosses the webview boundary as several small
 * writes instead of one large payload, and must arrive byte-identical.
 */

import { describe, expect, it } from "vitest";

import { createZipFixture } from "../testSupport/zipFixture";
import { stagePluginEntries } from "./installPluginPackage";
import { readPluginPackageArchive, sha256Hex } from "./pluginPackageArchive";
import { STAGING_WRITE_PIECE_BYTES, writeFileInPieces, type PluginStagingFs } from "./pluginStagingFs";

interface Op {
  kind: "write" | "append";
  path: string;
  length: number;
}

/** Records every call, and keeps the file as the bytes it was sent (copied: pieces are views). */
class RecordingFs implements PluginStagingFs {
  readonly files = new Map<string, Uint8Array>();
  readonly ops: Op[] = [];
  /** Throw on the Nth append (1-based) overall. */
  failOnAppend: number | undefined;
  private appends = 0;

  async writeFile(path: string, bytes: Uint8Array): Promise<void> {
    this.ops.push({ kind: "write", path, length: bytes.byteLength });
    this.files.set(path, bytes.slice());
  }
  async appendFile(path: string, bytes: Uint8Array): Promise<void> {
    this.appends += 1;
    if (this.failOnAppend === this.appends) {
      throw new Error(`Simulated failure on append ${this.appends}`);
    }
    this.ops.push({ kind: "append", path, length: bytes.byteLength });
    const existing = this.files.get(path);
    if (!existing) throw new Error(`append to missing file ${path}`);
    const joined = new Uint8Array(existing.byteLength + bytes.byteLength);
    joined.set(existing);
    joined.set(bytes, existing.byteLength);
    this.files.set(path, joined);
  }
  async readTextFile(): Promise<string | undefined> { return undefined; }
  async writeTextFile(): Promise<void> { /* unused */ }
  async rename(): Promise<void> { /* unused */ }
  async removeDir(): Promise<void> { /* unused */ }
  async readDirNames(): Promise<readonly string[]> { return []; }
  async mkdir(): Promise<void> { /* unused */ }
  async exists(): Promise<boolean> { return false; }
}

function patterned(length: number, seed: number): Uint8Array {
  const bytes = new Uint8Array(length);
  let state = seed;
  for (let index = 0; index < length; index += 1) {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    bytes[index] = state >>> 24;
  }
  return bytes;
}

describe("STAGING_WRITE_PIECE_BYTES", () => {
  it("is 8 MiB", () => {
    expect(STAGING_WRITE_PIECE_BYTES).toBe(8 * 1024 * 1024);
  });
});

describe("writeFileInPieces", () => {
  it("uses a single write for a file at or under one piece", async () => {
    for (const length of [0, 1, 63, 64]) {
      const fs = new RecordingFs();
      const bytes = patterned(length, 7);
      await writeFileInPieces(fs, "a/b.bin", bytes, 64);
      expect(fs.ops).toEqual([{ kind: "write", path: "a/b.bin", length }]);
      expect(fs.files.get("a/b.bin")).toEqual(bytes);
    }
  });

  it("writes the first piece with writeFile and the rest with appendFile, in order", async () => {
    const fs = new RecordingFs();
    const bytes = patterned(64 * 3 + 5, 11);
    await writeFileInPieces(fs, "a/b.bin", bytes, 64);
    expect(fs.ops).toEqual([
      { kind: "write", path: "a/b.bin", length: 64 },
      { kind: "append", path: "a/b.bin", length: 64 },
      { kind: "append", path: "a/b.bin", length: 64 },
      { kind: "append", path: "a/b.bin", length: 5 }
    ]);
    expect(fs.files.get("a/b.bin")).toEqual(bytes);
  });

  it("falls back to one write when the port cannot append", async () => {
    const fs = new RecordingFs();
    (fs as { appendFile?: unknown }).appendFile = undefined;
    const bytes = patterned(200, 3);
    await writeFileInPieces(fs, "a/b.bin", bytes, 64);
    expect(fs.ops).toEqual([{ kind: "write", path: "a/b.bin", length: 200 }]);
  });

  it("rejects a non-positive piece size", async () => {
    await expect(writeFileInPieces(new RecordingFs(), "a", new Uint8Array(4), 0)).rejects.toThrow(RangeError);
  });

  it("propagates a failed append", async () => {
    const fs = new RecordingFs();
    fs.failOnAppend = 2;
    await expect(writeFileInPieces(fs, "a/b.bin", patterned(64 * 4, 5), 64)).rejects.toThrow(/append 2/);
  });
});

describe("stagePluginEntries in pieces", () => {
  async function entriesOf(deflate: boolean) {
    const model = patterned(1000, deflate ? 21 : 22);
    // Repeating content so the deflated entry actually compresses and takes the inflate path.
    const compressible = new TextEncoder().encode("chemdraft ".repeat(130));
    const zip = await createZipFixture([
      { path: "model.bin", content: deflate ? compressible : model, deflate },
      { path: "small.txt", content: "tiny" }
    ]);
    return readPluginPackageArchive(zip);
  }

  for (const deflate of [false, true]) {
    it(`stages a ${deflate ? "deflated" : "stored"} entry several pieces long byte-identically`, async () => {
      const entries = await entriesOf(deflate);
      const entry = entries.find((candidate) => candidate.path === "model.bin")!;
      const fs = new RecordingFs();

      await stagePluginEntries(fs, "installed-plugins/p", entries, 128);

      const staged = fs.files.get("installed-plugins/p/model.bin")!;
      expect(await sha256Hex(staged)).toBe(await sha256Hex(entry.bytes));
      expect(staged.byteLength).toBe(entry.bytes.byteLength);
      const pieces = fs.ops.filter((op) => op.path === "installed-plugins/p/model.bin");
      expect(pieces.length).toBeGreaterThanOrEqual(8);
      expect(pieces.map((op) => op.kind)).toEqual(["write", ...Array(pieces.length - 1).fill("append")]);
      expect(pieces.every((op) => op.length <= 128)).toBe(true);
      // The small entry still takes one write.
      expect(fs.ops.filter((op) => op.path === "installed-plugins/p/small.txt")).toEqual([
        { kind: "write", path: "installed-plugins/p/small.txt", length: 4 }
      ]);
    });
  }

  it("still refuses a traversal path before any write", async () => {
    const fs = new RecordingFs();
    await expect(
      stagePluginEntries(fs, "installed-plugins/p", [{ path: "../evil", bytes: new Uint8Array(4) }], 2)
    ).rejects.toThrow(/outside the plugin's directory/);
    expect(fs.ops).toEqual([]);
  });
});
