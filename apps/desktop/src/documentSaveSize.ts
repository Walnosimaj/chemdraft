import type { ExportResult } from "@chemdraft/export-engine";
import { MAX_OPEN_DOCUMENT_BYTES } from "./documentText";

/**
 * A document save (Save, Save As, the web build's download), as opposed to an Export. It carries
 * the size File ▸ Open accepts, so the writer can refuse a file that could not be reopened before
 * it writes anything. `ExportResult` itself has no such field, so an ordinary export never has it.
 */
export type DocumentSaveResult = ExportResult & {
  filename: string;
  reopenLimitBytes: number;
  /**
   * Set when the document could not even be serialized because of its size (the engine's string or
   * buffer length limit, or the CDX writer's own 64 MB limit). The payload is then empty and the
   * writer refuses it with this message before writing anything.
   */
  reopenRefusal?: string;
};

/** What the native and download writers accept: any export, or a document save. */
export type WritableExportResult = ExportResult & { reopenLimitBytes?: number; reopenRefusal?: string };

const MEBIBYTE = 1024 * 1024;

/**
 * UTF-8 length of `text` as TextEncoder, Tauri's writeTextFile and a Blob write it: neither writer
 * adds a BOM, and a lone surrogate becomes U+FFFD (3 bytes). Counted without encoding the text.
 */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

/** The exact size the result will have on disk. */
export function exportResultByteLength(result: ExportResult): number {
  return result.kind === "text" ? utf8ByteLength(result.contents) : result.bytes.byteLength;
}

/** Same convention as the open check's "64 MB size limit": MB is 1024 × 1024 bytes. */
export function formatSaveMegabytes(bytes: number): string {
  // Rounded up, so a file a few bytes over the limit never reads as "64.0 MB, over the 64 MB limit".
  return `${(Math.ceil((bytes / MEBIBYTE) * 10) / 10).toFixed(1)} MB`;
}

export function documentSaveTooLargeMessage(bytes: number | undefined, limitBytes = MAX_OPEN_DOCUMENT_BYTES): string {
  const size = bytes === undefined ? `more than ${limitBytes / MEBIBYTE} MB` : formatSaveMegabytes(bytes);
  return `This drawing would save as ${size}, over the ${limitBytes / MEBIBYTE} MB limit ChemDraft can open. ` +
    "Remove or shrink a large picture or object, then save again.";
}

/**
 * Whether `error`, thrown while serializing a document save, means only that the document is too
 * large to serialize: the engine's string, array or buffer length limit (V8 "Invalid string length",
 * "Invalid array length", "Invalid typed array length", "Array buffer allocation failed";
 * JavaScriptCore "Out of memory"; Firefox "allocation size overflow"), or the CDX writer's 64 MB limit.
 * Anything else, a RangeError for another reason included, is not.
 */
export function isDocumentSaveSizeError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  // Whole-message matches only: an unrelated error that merely mentions one of these phrases is not
  // a size failure.
  if (error.message === "CDX export failed: file exceeds the 64 MB size limit") return true;
  if (error instanceof RangeError) {
    return /^(Invalid (string|array) length|Invalid typed array length(: \d+)?|Array buffer allocation failed|Out of memory)$/
      .test(error.message);
  }
  if (error.name === "InternalError") return error.message === "allocation size overflow";
  return false;
}

/**
 * Throws before anything is written when a document save would be larger than File ▸ Open accepts,
 * or could not be serialized at all for its size (`reopenRefusal`). Ordinary exports (no
 * `reopenLimitBytes`) pass untouched.
 */
export function assertDocumentSaveReopenable(result: WritableExportResult): void {
  if (result.reopenRefusal !== undefined) throw new Error(result.reopenRefusal);
  const limit = result.reopenLimitBytes;
  if (limit === undefined) return;
  if (result.kind === "text") {
    // Every UTF-16 unit is 1 to 3 bytes, so short text needs no count.
    if (result.contents.length * 3 <= limit) return;
  }
  const bytes = exportResultByteLength(result);
  if (bytes > limit) throw new Error(documentSaveTooLargeMessage(bytes, limit));
}
