/**
 * Choose a plugin package from disk and describe it (M36).
 *
 * The native-picker half of install, kept apart from {@link installPluginPackage} so the orchestration
 * stays testable without a file dialog, and so the UI can *show* what a package declares before any of
 * it is staged.
 *
 * Per ADR-0029 section 4, the exact adjacent `<archive>.sha256` is optional: absence is not
 * suspicious and never blocks an install. Native code reads the chosen archive and that one sibling
 * without granting the webview sibling access. The checksum is integrity-only, and a present one
 * must verify. Every entry is proven against the archive's own CRC-32, with or without a sidecar.
 */

import { open } from "../nativeFileDialog";
import { invoke } from "@tauri-apps/api/core";
import { stat } from "@tauri-apps/plugin-fs";

import { inspectPluginPackage, type PluginPackageInspection } from "./installPluginPackage";
import { releaseArrayBuffer } from "./releasePackageBuffers";

/**
 * A package this size or larger takes about three times its size in the webview while it is read and
 * unpacked (the ZIP, then each unpacked file), and a webview that runs out of memory loses every open
 * drawing. Before one is read or downloaded the app writes the document session, the way the app
 * updater does.
 */
export const LARGE_PLUGIN_PACKAGE_BYTES = 100 * 1024 * 1024;

/** Writes the open-document session. Rejecting means the session could not be saved. */
export type FlushSessionBeforeLargePackage = () => void | Promise<void>;

/**
 * Write the session through `flush`, or do nothing when there is no hook (web build, tests). A failure
 * throws the refusal the user sees, so callers stop before reading, downloading or staging anything.
 */
export async function saveSessionBeforeLargePackage(
  flush: FlushSessionBeforeLargePackage | undefined,
  packageLabel: string
): Promise<void> {
  if (!flush) return;
  try {
    await flush();
  } catch (cause: unknown) {
    throw new Error(
      `Could not save your open documents before installing ${packageLabel}: ` +
        `${sessionRefusalReason(cause)}. Nothing was installed.`
    );
  }
}

/**
 * The reason a strict session write failed, as one sentence fragment for a plugin install message.
 * The refusal text is shared with the app updater, whose advice ("then check for updates again")
 * makes no sense here, so that tail is dropped; the trailing full stop goes too, so the caller's
 * punctuation stays clean.
 */
function sessionRefusalReason(cause: unknown): string {
  const text = cause instanceof Error ? cause.message : String(cause);
  const reason = text
    .replace(/,?\s*then check for updates again\.?\s*$/i, "")
    .replace(/[\s.]+$/, "");
  return reason || "the session could not be written";
}

/** The picked file's size, or `undefined` when it cannot be read (for example, outside the stat scope). */
async function pickedFileBytes(path: string): Promise<number | undefined> {
  try {
    const { size } = await stat(path);
    return Number.isFinite(size) && size >= 0 ? size : undefined;
  } catch {
    return undefined;
  }
}

/** The file name of a path with either separator, for messages. */
function fileNameOf(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

/** A package the user picked, described and ready to install. */
export interface PickedPluginPackage {
  inspection: PluginPackageInspection;
  /** Absolute path the archive was read from, for display. */
  sourcePath: string;
  /** Whether a `.sha256` sidecar was found and verified. */
  checksumVerified: boolean;
}

/**
 * Show the native picker, then read and verify whatever was chosen.
 *
 * @returns `undefined` when the user cancelled — which is not an error and must not be reported as one.
 */
export async function pickPluginPackage(
  options: { hostApiVersion?: string; flushSessionBeforeLargePackage?: FlushSessionBeforeLargePackage } = {}
): Promise<PickedPluginPackage | undefined> {
  const selection = await open({
    multiple: false,
    directory: false,
    title: "Install ChemDraft plugin package",
    filters: [{ name: "ChemDraft plugin package", extensions: ["zip"] }]
  });
  if (typeof selection !== "string") {
    return undefined;
  }

  // The size is unknown when stat is refused (a path outside its scope): save the session then too.
  const bytes = options.flushSessionBeforeLargePackage ? await pickedFileBytes(selection) : undefined;
  if (options.flushSessionBeforeLargePackage && (bytes === undefined || bytes >= LARGE_PLUGIN_PACKAGE_BYTES)) {
    await saveSessionBeforeLargePackage(options.flushSessionBeforeLargePackage, fileNameOf(selection));
  }

  const response = await invoke<ArrayBuffer>("read_plugin_package", { zipPath: selection });
  try {
    // Native framing: u32 little-endian UTF-8 checksum length (zero = absent), checksum, ZIP.
    if (!(response instanceof ArrayBuffer) || response.byteLength < 4) {
      throw new Error("Plugin package binary response is missing its checksum header.");
    }
    const checksumLength = new DataView(response).getUint32(0, true);
    if (checksumLength > 4096 || checksumLength > response.byteLength - 4) {
      throw new Error("Plugin package binary response has an invalid checksum length.");
    }
    const sidecar = checksumLength === 0 ? undefined : new TextDecoder("utf-8", { fatal: true })
      .decode(new Uint8Array(response, 4, checksumLength));
    const zipBytes = new Uint8Array(response, 4 + checksumLength);

    const inspection = await inspectPluginPackage({
      zipBytes,
      sidecar,
      hostApiVersion: options.hostApiVersion
    });

    return { inspection, sourcePath: selection, checksumVerified: sidecar !== undefined };
  } finally {
    // Whatever happened (reviewed, refused, malformed), the ZIP was only needed to unpack it: the
    // inspection holds its own copy of every file and the checksum is already a string. The response
    // is the whole buffer (checksum header and ZIP), so it is safe to empty as one.
    releaseArrayBuffer(response as ArrayBufferLike | undefined);
  }
}
