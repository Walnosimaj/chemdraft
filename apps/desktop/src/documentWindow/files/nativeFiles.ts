import { perfHook, perfProbe } from "../../perf/runtime";
import { DOCUMENT_SAVE_EXTENSIONS, type RepeatedExtensionSaveTarget } from "../../repeatedSaveExtension";
import { resolveNativeAppendedExtensionPath, resolveNativeSavePanelPath, resolveNativeSavePanelTarget } from "../../nativeSavePanelPath";
import { listenTauriEvent } from "../../window-manager/tauriEvents";
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import { assertDocumentSaveReopenable, type WritableExportResult } from "../../documentSaveSize";
import type { openNativeDocument } from "../../documentWorkflow";
import { isDesktopRuntime } from "../../window-manager";
import type { DocumentContents } from "../../documentText";
import { exportDefaultPath } from "../../exportFilename";
import { ensureExportFileExtension } from "./nativePaths";
import { withNativeFilePanelPending } from "./nativeFilePanelState";

export type ResolvedOpenDocument = {
  document: ChemDraftDocument;
  source: ReturnType<typeof openNativeDocument>["source"];
  statusSourceLabel?: string;
};
export type OpenDocumentContentsOptions = {
  onOpened?: () => void;
  onRefused?: (message: string) => void;
  /** Restore-session path: the contents hold edits never written to `path`. */
  dirty?: boolean;
  /** Replaces the "Opened …" status line (e.g. "Restored last session — …"). */
  statusOverride?: string;
  /**
   * The open's own status line once its tab is in front, for a drop's outcome: the "Opened …" line
   * (or `statusOverride`) without the page-size clause, which is stale once the prompt is answered,
   * or that the file was already open.
   */
  onStatus?: (status: string) => void;
  /** The open found its file already open and switched to that tab; the status line it said so with. */
  onAlreadyOpen?: (status: string) => void;
};

const nativeOpenDocumentEvent = "chemdraft://open-document";
// Coalesce repeated same-path + same-content OS requests arriving close together,
// while still allowing a deliberate later re-open.
export const NATIVE_OPEN_DEDUPE_WINDOW_MS = 1500;

interface NativeOpenReceipt {
  batch: number;
  file: number;
}

export interface NativeOpenDocumentPayload {
  receipt?: NativeOpenReceipt;
  path: string;
  displayName: string;
  contents: string;
  bytes?: number[];
}

export interface DocumentOpenRequest {
  receipt?: NativeOpenReceipt;
  contents: DocumentContents | (() => Promise<DocumentContents>);
  displayName: string;
  path?: string;
}

/**
 * A document save (`createDocumentFileSave`) over the size File ▸ Open accepts, or marked too large
 * to serialize (`reopenRefusal`), throws here before anything is written or downloaded; an ordinary
 * export is never size-checked.
 */
export function downloadExportResult(filename: string, result: WritableExportResult): void {
  assertDocumentSaveReopenable(result);
  if (result.kind === "text") {
    downloadText(filename, result.contents, result.mimeType);
    return;
  }

  downloadBlob(filename, new Blob([arrayBufferFromBytes(result.bytes)], { type: result.mimeType }));
}

/**
 * With `createNew`, fails instead of replacing a file already at `path`. A document save over the
 * size File ▸ Open accepts rejects before the file is touched (see `downloadExportResult`).
 */
export async function writeNativeExportResult(path: string, result: WritableExportResult, createNew = false): Promise<void> {
  assertDocumentSaveReopenable(result);
  if (result.kind === "text") {
    await writeNativeTextFile(path, result.contents, createNew);
    if (perfProbe) perfHook(() => perfProbe?.signal("export-written"));
    return;
  }

  await writeNativeBinaryFile(path, result.bytes, createNew);
  if (perfProbe) perfHook(() => perfProbe?.signal("export-written"));
}

export async function pickNativeOpenPaths(): Promise<string[]> {
  const selected = await withNativeFilePanelPending(async () => {
    const { open } = await loadTauriDialogModule();
    return open({
      title: "Open ChemDraft, CDXML or CDX Document",
      multiple: true,
      fileAccessMode: "scoped"
    });
  });
  return typeof selected === "string" ? [selected] : selected ?? [];
}

export async function pickNativeSavePath(
  defaultPath: string,
  options?: { title: string; extension: string },
  ownPath?: string,
  platform?: ShortcutPlatform
): Promise<string | undefined> {
  const selected = await withNativeFilePanelPending(async () => {
    const { save } = await loadTauriDialogModule();
    return save({
      title: options?.title ?? "Save ChemDraft Document",
      defaultPath,
      filters: options ? [{ name: "Saved document", extensions: [options.extension] }] : [
        { name: "ChemDraft", extensions: ["chemdraft"] },
        { name: "CDXML", extensions: ["cdxml"] },
        { name: "CDX (*.cdx)", extensions: ["cdx"] }
      ]
    });
  });
  return selected ? resolveNativeSavePanelPath(selected, options ? [options.extension] : DOCUMENT_SAVE_EXTENSIONS, { ownPath, platform }) : undefined;
}

export async function pickNativeExportTarget(
  defaultPath: string,
  formatLabel: string,
  extensions: readonly string[],
  focusExportSessionId?: string,
  platform?: ShortcutPlatform
): Promise<RepeatedExtensionSaveTarget | undefined> {
  const selected = await withNativeFilePanelPending(async () => {
    const { save } = await loadTauriDialogModule();
    return save({
      title: `Export ${formatLabel}`,
      defaultPath: exportDefaultPath(defaultPath, extensions),
      filters: [{ name: formatLabel, extensions: [...extensions] }]
    }, focusExportSessionId);
  });
  return selected ? resolveNativeSavePanelTarget(selected, extensions, { platform }) : undefined;
}

/** For callers that write right after the pick. */
export async function pickNativeExportPath(
  defaultPath: string,
  formatLabel: string,
  extensions: readonly string[],
  focusExportSessionId?: string
): Promise<string | undefined> {
  return (await pickNativeExportTarget(defaultPath, formatLabel, extensions, focusExportSessionId))?.path;
}

export async function pickNativeMoleculeTemplateOpenPath(): Promise<string | undefined> {
  const selected = await withNativeFilePanelPending(async () => {
    const { open } = await loadTauriDialogModule();
    return open({
      title: "Import Drawn Structure Settings Template",
      multiple: false,
      fileAccessMode: "scoped",
      filters: [
        { name: "Drawn Structure Settings Templates", extensions: ["template", "cds"] },
        { name: "Style Sheets (.cds)", extensions: ["cds"] },
        { name: "ChemDraft Templates", extensions: ["template"] }
      ]
    });
  });
  return typeof selected === "string" ? selected : undefined;
}

export async function pickNativeMoleculeTemplateSavePath(defaultPath: string): Promise<string | undefined> {
  const selected = await withNativeFilePanelPending(async () => {
    const { save } = await loadTauriDialogModule();
    return save({
      title: "Export Drawn Structure Settings Template",
      defaultPath,
      filters: [{ name: "Drawn Structure Settings Template", extensions: ["template"] }]
    });
  });
  const resolved = selected ? await resolveNativeSavePanelPath(selected, ["template"]) : undefined;
  return resolved ? resolveNativeAppendedExtensionPath(resolved, ensureExportFileExtension(resolved, ["template"])) : undefined;
}

type TauriDialogModule = typeof import("../../nativeFileDialog");
let tauriDialogModulePromise: Promise<TauriDialogModule> | undefined;

function loadTauriDialogModule(): Promise<TauriDialogModule> {
  tauriDialogModulePromise ??= import("../../nativeFileDialog");
  return tauriDialogModulePromise;
}

export function prewarmNativeDialogModule(): void {
  if (!isDesktopRuntime()) {
    return;
  }

  void loadTauriDialogModule().then((dialogs) => dialogs.prewarmNativeFileDialogs()).catch(() => {
    tauriDialogModulePromise = undefined;
  });
}

export async function readNativeBinaryFile(path: string): Promise<Uint8Array> {
  const { readFile } = await import("@tauri-apps/plugin-fs");
  return readFile(path);
}

export async function confirmNativeOpen(receipt: NativeOpenReceipt, opened: boolean): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("take_pending_open_document", { confirmation: { receipt, opened } });
}

export async function takePendingNativeOpenDocuments(): Promise<NativeOpenDocumentPayload[]> {
  const { invoke } = await import("@tauri-apps/api/core");
  const payloads = await invoke<NativeOpenDocumentPayload[]>("take_pending_open_document");
  return payloads.filter(isNativeOpenDocumentPayload);
}

export async function listenForNativeOpenDocuments(
  handler: () => void
): Promise<() => void> {
  return listenTauriEvent<null>(nativeOpenDocumentEvent, handler);
}

function isNativeOpenDocumentPayload(value: unknown): value is NativeOpenDocumentPayload {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as NativeOpenDocumentPayload).path === "string" &&
    typeof (value as NativeOpenDocumentPayload).displayName === "string" &&
    typeof (value as NativeOpenDocumentPayload).contents === "string" &&
    ((value as NativeOpenDocumentPayload).bytes === undefined ||
      Array.isArray((value as NativeOpenDocumentPayload).bytes))
  );
}

export async function writeNativeTextFile(path: string, contents: string, createNew = false): Promise<void> {
  const { writeTextFile } = await import("@tauri-apps/plugin-fs");
  if (createNew) await writeTextFile(path, contents, { createNew: true });
  else await writeTextFile(path, contents);
}

async function writeNativeBinaryFile(path: string, bytes: Uint8Array, createNew = false): Promise<void> {
  const { writeFile } = await import("@tauri-apps/plugin-fs");
  if (createNew) await writeFile(path, bytes, { createNew: true });
  else await writeFile(path, bytes);
}

export function downloadText(filename: string, contents: string, mimeType: string): void {
  downloadBlob(filename, new Blob([contents], { type: mimeType }));
}

function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = globalThis.document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function arrayBufferFromBytes(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}
