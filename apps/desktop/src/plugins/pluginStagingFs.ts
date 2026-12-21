/**
 * The filesystem an installed plugin package is staged into (M36).
 *
 * Staging is the one part of install that is genuinely platform-bound, so it is stated here as a narrow
 * **port** and bound to Tauri's fs plugin in {@link createTauriPluginStagingFs}. Everything else in the
 * installer — unpacking, integrity, manifest validation, traversal refusal, install records — is then
 * plain logic over this interface, and therefore testable in vitest against an in-memory double rather
 * than requiring a running desktop app.
 *
 * Every path is **app-data-relative** and forward-slashed. The port deliberately cannot express an
 * absolute path: the staging root is the boundary the installer must never cross, and a port that cannot
 * name anything outside it removes an entire category of mistake at the type level.
 */

import {
  BaseDirectory,
  exists,
  mkdir,
  readDir,
  readTextFile,
  remove,
  rename,
  stat,
  writeFile,
  writeTextFile
} from "@tauri-apps/plugin-fs";

export interface PluginStagingFs {
  /** Write a file, creating parent directories as needed. */
  writeFile(path: string, bytes: Uint8Array): Promise<void>;
  /**
   * Append bytes to a file {@link writeFile} already created. Optional so a double that cannot append
   * still works: {@link writeFileInPieces} then falls back to one `writeFile`.
   */
  appendFile?(path: string, bytes: Uint8Array): Promise<void>;
  /**
   * Size in bytes of a file on disk. Required by {@link writeFileInPieces} whenever `appendFile` exists:
   * an append is not repeat-safe (Tauri's IPC may resend a request whose reply failed), so the written
   * size is verified.
   */
  fileSize?(path: string): Promise<number>;
  /** Read a UTF-8 file, or `undefined` when it does not exist. */
  readTextFile(path: string): Promise<string | undefined>;
  writeTextFile(path: string, text: string): Promise<void>;
  /** Atomically replace `newPath` with `oldPath` where the platform supports ordinary rename. */
  rename(oldPath: string, newPath: string): Promise<void>;
  /** Recursively remove a directory. Succeeds when it is already absent. */
  removeDir(path: string): Promise<void>;
  /** Immediate child directory names. Empty when the directory does not exist. */
  readDirNames(path: string): Promise<readonly string[]>;
  mkdir(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
}

/**
 * Largest single webview-to-native write. On WebView2 one payload costs roughly 14x its size in the browser
 * process and 8x in the app process for a few seconds, so a 190 MiB model written in one call peaked at
 * gigabytes. Eight-MiB pieces bound that to a small constant.
 */
export const STAGING_WRITE_PIECE_BYTES = 8 * 1024 * 1024;

/**
 * Write `bytes` to `path`: one `writeFile` when it fits in a piece (or the port cannot append), otherwise
 * the first piece with `writeFile` (creating or truncating the file) and each later piece with
 * `appendFile`, in order. The pieces are views over `bytes`, not copies. A failed piece rejects and leaves
 * the partial file for the caller to remove with the staging folder, as for any failed write. Pieces are
 * awaited one at a time. After the last piece the size on disk must equal `bytes.byteLength`, or this
 * rejects (a resent append would otherwise leave a silently corrupt file).
 */
export async function writeFileInPieces(
  fs: PluginStagingFs,
  path: string,
  bytes: Uint8Array,
  pieceBytes: number = STAGING_WRITE_PIECE_BYTES
): Promise<void> {
  if (!Number.isInteger(pieceBytes) || pieceBytes < 1) {
    throw new RangeError(`Staging piece size must be a positive integer, got ${pieceBytes}.`);
  }
  if (bytes.byteLength <= pieceBytes || !fs.appendFile) {
    await fs.writeFile(path, bytes);
    return;
  }
  await fs.writeFile(path, bytes.subarray(0, pieceBytes));
  for (let offset = pieceBytes; offset < bytes.byteLength; offset += pieceBytes) {
    await fs.appendFile(path, bytes.subarray(offset, Math.min(offset + pieceBytes, bytes.byteLength)));
  }
  if (!fs.fileSize) {
    throw new Error(`Cannot verify the size of staged file "${path}": the staging port has no fileSize.`);
  }
  const onDisk = await fs.fileSize(path);
  if (onDisk !== bytes.byteLength) {
    throw new Error(
      `Staged file "${path}" is ${onDisk} bytes on disk but ${bytes.byteLength} were written in pieces; ` +
        `a piece was lost or repeated, so the install was refused.`
    );
  }
}

/** The operating systems whose file-error texts {@link isFileNotFoundError} reads. */
export type StagingFsPlatform = "macos" | "windows" | "linux";

/** The platform this webview runs on, from its user agent. Linux is the fallback for anything else. */
export function detectStagingFsPlatform(): StagingFsPlatform {
  const agent = typeof navigator === "undefined" ? "" : `${navigator.userAgent} ${navigator.platform ?? ""}`;
  if (/windows|win32|win64/i.test(agent)) return "windows";
  if (/mac/i.test(agent)) return "macos";
  return "linux";
}

/**
 * The one rejection the pinned Tauri fs plugin (tauri-plugin-fs 2.5.1, `resolve_file_in_fs` in
 * `commands.rs`) produces when `readTextFile` cannot *open* the file:
 *
 *     failed to open file at path: <resolved path> with error: <io::Error>
 *
 * and a Rust `io::Error` from the OS always displays as `<description> (os error <code>)`. The text is
 * anchored at both ends: the prefix proves the failure was the open itself (not the scope check, which
 * rejects with `forbidden path: ...` before any open, nor a read after a successful open, which says
 * `failed to read file as text at path: ...`), and the trailing code is the error that actually
 * happened, so a path that merely contains "(os error 2)" cannot decide it. The description is not
 * matched word for word because Windows localizes it (the code is the same in every language).
 */
const TAURI_OPEN_FAILURE = /^failed to open file at path: [\s\S]* with error: [^\n]* \(os error (\d+)\)$/;

/**
 * Whether a failed read proves the file is not there, judged only from the error itself.
 *
 * Only the exact open failure above counts, with ENOENT (`No such file or directory (os error 2)` on
 * macOS and Linux) or, on Windows, ERROR_FILE_NOT_FOUND (`The system cannot find the file specified.
 * (os error 2)`) or ERROR_PATH_NOT_FOUND (`The system cannot find the path specified. (os error 3)`, a
 * missing parent folder). Code 3 is ESRCH ("no such process") on macOS and Linux, so it counts only on
 * Windows. Anything else (a denied permission, any `forbidden path` scope refusal, a read that failed
 * after the file opened, an I/O error, a sharing violation, an unrecognized text) is not proof of
 * absence and returns false. A Node-style error object whose `code` is `ENOENT` also counts, for a
 * future binding; text that merely mentions ENOENT does not.
 */
export function isFileNotFoundError(
  cause: unknown,
  platform: StagingFsPlatform = detectStagingFsPlatform()
): boolean {
  const text = cause instanceof Error ? cause.message : typeof cause === "string" ? cause : undefined;
  const match = text === undefined ? null : TAURI_OPEN_FAILURE.exec(text);
  if (match) {
    const code = Number(match[1]);
    return code === 2 || (code === 3 && platform === "windows");
  }
  return cause instanceof Error && (cause as { code?: unknown }).code === "ENOENT";
}

/** Whether this build can stage packages at all (i.e. is running inside the Tauri webview). */
export function isTauriHost(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

const baseDir = BaseDirectory.AppData;

/**
 * Bind the staging port to the desktop's real app-data directory. `platform` decides which read errors
 * mean "not there" ({@link isFileNotFoundError}); it is a parameter so one test host covers every OS.
 */
export function createTauriPluginStagingFs(
  platform: StagingFsPlatform = detectStagingFsPlatform()
): PluginStagingFs {
  return {
    async writeFile(path: string, bytes: Uint8Array): Promise<void> {
      const parent = parentOf(path);
      if (parent) {
        await mkdir(parent, { baseDir, recursive: true });
      }
      await writeFile(path, bytes, { baseDir });
    },
    async appendFile(path: string, bytes: Uint8Array): Promise<void> {
      await writeFile(path, bytes, { baseDir, append: true });
    },
    async fileSize(path: string): Promise<number> {
      return Number((await stat(path, { baseDir })).size);
    },
    async readTextFile(path: string): Promise<string | undefined> {
      // Read first and let the read's own error decide. `exists()` cannot: the pinned plugin answers it
      // with Rust's `Path::exists()`, which is false on *any* metadata error (a denied permission, a
      // transient I/O fault), so "false" does not prove the file is missing. Only a not-found error
      // from the read itself means "absent"; every other failure stays loud, never "not installed".
      try {
        return await readTextFile(path, { baseDir });
      } catch (cause: unknown) {
        if (isFileNotFoundError(cause, platform)) {
          return undefined;
        }
        throw cause instanceof Error ? cause : new Error(String(cause));
      }
    },
    async writeTextFile(path: string, text: string): Promise<void> {
      const parent = parentOf(path);
      if (parent) {
        await mkdir(parent, { baseDir, recursive: true });
      }
      await writeTextFile(path, text, { baseDir });
    },
    async rename(oldPath: string, newPath: string): Promise<void> {
      await rename(oldPath, newPath, { oldPathBaseDir: baseDir, newPathBaseDir: baseDir });
    },
    async removeDir(path: string): Promise<void> {
      if (!(await exists(path, { baseDir }))) {
        return;
      }
      await remove(path, { baseDir, recursive: true });
    },
    async readDirNames(path: string): Promise<readonly string[]> {
      if (!(await exists(path, { baseDir }))) {
        return [];
      }
      const entries = await readDir(path, { baseDir });
      return entries.filter((entry) => entry.isDirectory).map((entry) => entry.name);
    },
    async mkdir(path: string): Promise<void> {
      await mkdir(path, { baseDir, recursive: true });
    },
    async exists(path: string): Promise<boolean> {
      return exists(path, { baseDir });
    }
  };
}

function parentOf(path: string): string | undefined {
  const index = path.lastIndexOf("/");
  return index <= 0 ? undefined : path.slice(0, index);
}
