/**
 * Staging a file in pieces (J13). A file over one piece crosses the webview boundary as several small
 * writes instead of one large payload, and must arrive byte-identical.
 */

import { describe, expect, it, vi } from "vitest";

import { createZipFixture } from "../testSupport/zipFixture";
import { stagePluginEntries } from "./installPluginPackage";
import { readPluginPackageArchive, sha256Hex } from "./pluginPackageArchive";
import {
  STAGING_WRITE_PIECE_BYTES,
  isFileNotFoundError,
  writeFileInPieces,
  type PluginStagingFs,
  type StagingFsPlatform
} from "./pluginStagingFs";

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
    this.inFlight += 1;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    await new Promise((resolve) => setTimeout(resolve, 1));
    this.inFlight -= 1;
    if (this.duplicateAppend === this.appends) {
      await this.appendOnce(path, bytes);
    }
    await this.appendOnce(path, bytes);
  }
  private async appendOnce(path: string, bytes: Uint8Array): Promise<void> {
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
  /** Append the Nth piece (1-based) twice, as a resent IPC request would. */
  duplicateAppend: number | undefined;
  /** Delay each append and track how many are in flight at once. */
  inFlight = 0;
  maxInFlight = 0;
  async fileSize(path: string): Promise<number> {
    return this.files.get(path)?.byteLength ?? 0;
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

describe("writeFileInPieces size check and ordering", () => {
  it("refuses a file whose piece was appended twice", async () => {
    const fs = new RecordingFs();
    fs.duplicateAppend = 2;
    await expect(writeFileInPieces(fs, "a/b.bin", patterned(64 * 4, 5), 64)).rejects.toThrow(
      /320 bytes on disk but 256/
    );
  });

  it("refuses a short file", async () => {
    const fs = new RecordingFs();
    fs.fileSize = async () => 100;
    await expect(writeFileInPieces(fs, "a/b.bin", patterned(200, 5), 64)).rejects.toThrow(
      /100 bytes on disk but 200/
    );
  });

  it("refuses to write in pieces when the port can append but cannot report a size", async () => {
    const fs = new RecordingFs();
    (fs as { fileSize?: unknown }).fileSize = undefined;
    await expect(writeFileInPieces(fs, "a/b.bin", patterned(200, 5), 64)).rejects.toThrow(/no fileSize/);
  });

  it("accepts a size that is an exact multiple of the piece size", async () => {
    const fs = new RecordingFs();
    const bytes = patterned(64 * 3, 9);
    await writeFileInPieces(fs, "a/b.bin", bytes, 64);
    expect(fs.ops.map((op) => op.kind)).toEqual(["write", "append", "append"]);
    expect(fs.files.get("a/b.bin")).toEqual(bytes);
  });

  it("awaits pieces one after another", async () => {
    const fs = new RecordingFs();
    await writeFileInPieces(fs, "a/b.bin", patterned(64 * 6, 2), 64);
    expect(fs.maxInFlight).toBe(1);
  });

  it("stops writing after a failed piece", async () => {
    const fs = new RecordingFs();
    fs.failOnAppend = 2;
    await expect(writeFileInPieces(fs, "a/b.bin", patterned(64 * 6, 2), 64)).rejects.toThrow(/append 2/);
    expect(fs.ops).toHaveLength(2); // the write and append 1 only
  });
});

describe("Tauri staging binding", () => {
  it("passes append:true for later pieces and not for the first", async () => {
    vi.resetModules();
    const writeFile = vi.fn(async () => undefined);
    const stat = vi.fn(async () => ({ size: 200 }));
    vi.doMock("@tauri-apps/plugin-fs", () => ({
      BaseDirectory: { AppData: 7 },
      exists: vi.fn(), mkdir: vi.fn(async () => undefined), readDir: vi.fn(), readTextFile: vi.fn(),
      remove: vi.fn(), rename: vi.fn(), stat, writeFile, writeTextFile: vi.fn()
    }));
    try {
      const mod = await import("./pluginStagingFs");
      const fs = mod.createTauriPluginStagingFs();
      await mod.writeFileInPieces(fs, "installed-plugins/p/m.bin", new Uint8Array(200), 64);
      const calls = writeFile.mock.calls as unknown as Array<[string, Uint8Array, Record<string, unknown>]>;
      expect(calls).toHaveLength(4);
      expect(calls[0][2]).toEqual({ baseDir: 7 });
      for (const call of calls.slice(1)) expect(call[2]).toEqual({ baseDir: 7, append: true });
      expect(stat).toHaveBeenCalledWith("installed-plugins/p/m.bin", { baseDir: 7 });
      stat.mockResolvedValueOnce({ size: 264 });
      await expect(
        mod.writeFileInPieces(fs, "installed-plugins/p/m.bin", new Uint8Array(200), 64)
      ).rejects.toThrow(/264 bytes on disk but 200/);
    } finally {
      vi.doUnmock("@tauri-apps/plugin-fs");
      vi.resetModules();
    }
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

/**
 * Only a read error that proves the file is not there may read as "absent"; the installed-plugin list
 * is rewritten from an absent read, so anything else must stay an error. The texts are the Rust
 * `io::Error` messages the Tauri fs plugin rejects with, wrapped as it wraps them.
 */
describe("isFileNotFoundError", () => {
  // The exact rejections tauri-plugin-fs 2.5.1 produces (commands.rs): an open failure from
  // `resolve_file_in_fs`, a read failure after a successful open from `read_file_inner`, and a scope
  // denial from `resolve_path` (`Error::PathForbidden`, or the debug-build hint).
  const unixList = "/Users/me/Library/Application Support/org.chemdraft.desktop.dev/installed-plugins.json";
  const linuxList = "/home/me/.local/share/org.chemdraft.desktop.dev/installed-plugins.json";
  const windowsList = "C:\\Users\\me\\AppData\\Roaming\\org.chemdraft.desktop.dev\\installed-plugins.json";
  const openFailure = (path: string, error: string) => `failed to open file at path: ${path} with error: ${error}`;
  const readFailure = (path: string, error: string) => `failed to read file as text at path: ${path} with error: ${error}`;
  const forbidden = (path: string) => `forbidden path: ${path}`;
  const forbiddenDebug = (path: string) =>
    `forbidden path: ${path}, maybe it is not allowed on the scope for \`allow-read-text-file\` permission in your capability file`;

  const notFound: Array<[StagingFsPlatform, string]> = [
    ["macos", openFailure(unixList, "No such file or directory (os error 2)")],
    ["linux", openFailure(linuxList, "No such file or directory (os error 2)")],
    ["windows", openFailure(windowsList, "The system cannot find the file specified. (os error 2)")],
    ["windows", openFailure(windowsList, "The system cannot find the path specified. (os error 3)")],
    // Windows localizes the description; the code is what decides.
    ["windows", openFailure(windowsList, "Das System kann die angegebene Datei nicht finden. (os error 2)")],
    // A directory name that looks like an error does not stop a real not-found from counting.
    ["linux", openFailure("/home/me/x with error: Permission denied (os error 13)/installed-plugins.json", "No such file or directory (os error 2)")]
  ];
  const present: Array<[StagingFsPlatform, string]> = [
    ["macos", openFailure(unixList, "Permission denied (os error 13)")],
    ["linux", openFailure(linuxList, "Permission denied (os error 13)")],
    ["macos", openFailure(unixList, "Operation not permitted (os error 1)")],
    ["linux", openFailure(linuxList, "Input/output error (os error 5)")],
    ["linux", openFailure(linuxList, "Not a directory (os error 20)")],
    ["windows", openFailure(windowsList, "Access is denied. (os error 5)")],
    ["windows", openFailure(windowsList, "The process cannot access the file because it is being used by another process. (os error 32)")],
    ["windows", openFailure(windowsList, "The device is not ready. (os error 21)")],
    // ESRCH on macOS and Linux: never a missing file.
    ["macos", openFailure(unixList, "No such process (os error 3)")],
    ["linux", openFailure(linuxList, "No such process (os error 3)")],
    // A read that failed after the file opened: the file is there.
    ["macos", readFailure(unixList, "No such file or directory (os error 2)")],
    ["linux", readFailure(linuxList, "No such file or directory (os error 2)")],
    ["windows", readFailure(windowsList, "The system cannot find the file specified. (os error 2)")],
    ["windows", readFailure(windowsList, "The system cannot find the path specified. (os error 3)")],
    // A scope denial, even when a directory name carries a not-found text.
    ["macos", forbidden(unixList)],
    ["windows", forbidden(windowsList)],
    ["macos", forbidden("/Users/me/odd (os error 2)/installed-plugins.json")],
    ["linux", forbidden("/home/me/x with error: No such file or directory (os error 2)")],
    ["windows", forbidden("C:\\odd (os error 2)")],
    ["windows", forbidden("C:\\odd (os error 3)")],
    ["linux", forbiddenDebug("/home/me/odd (os error 2)/installed-plugins.json")],
    // A not-found text that is part of the path, with a different real error at the end.
    ["linux", openFailure("/home/me/No such file or directory (os error 2)/installed-plugins.json", "Permission denied (os error 13)")],
    // Not the plugin's open-failure form at all: bare or reworded texts, or extra text after the code.
    ["macos", "No such file or directory (os error 2)"],
    ["linux", "NO SUCH FILE OR DIRECTORY (OS ERROR 2)"],
    ["windows", "The system cannot find the file specified. (os error 2)"],
    ["linux", `${openFailure(linuxList, "No such file or directory (os error 2)")} and then something else`],
    ["linux", `wrapped: ${openFailure(linuxList, "No such file or directory (os error 2)")}`],
    ["linux", "ENOENT: no such file or directory"],
    ["linux", ""]
  ];

  it.each(notFound)("on %s, %j means the file is not there", (platform, text) => {
    expect(isFileNotFoundError(text, platform)).toBe(true);
    expect(isFileNotFoundError(new Error(text), platform)).toBe(true);
  });

  it.each(present)("on %s, %j does not prove the file is missing", (platform, text) => {
    expect(isFileNotFoundError(text, platform)).toBe(false);
    expect(isFileNotFoundError(new Error(text), platform)).toBe(false);
  });

  it("reads a Node-style ENOENT code and ignores values that are not errors", () => {
    expect(isFileNotFoundError(Object.assign(new Error("open failed"), { code: "ENOENT" }), "linux")).toBe(true);
    expect(isFileNotFoundError(Object.assign(new Error("open failed"), { code: "EACCES" }), "linux")).toBe(false);
    expect(isFileNotFoundError({ code: "ENOENT" }, "linux")).toBe(false);
    expect(isFileNotFoundError(undefined, "macos")).toBe(false);
    expect(isFileNotFoundError(null, "windows")).toBe(false);
    expect(isFileNotFoundError(2, "linux")).toBe(false);
  });
});
