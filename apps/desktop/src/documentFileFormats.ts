import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { exportDocumentToCdx } from "@chemdraft/cdx-compat";
import type { BinaryExportResult } from "@chemdraft/export-engine";
import { createNativeSavePayload, withoutEmbeddedPictureWarnings } from "./documentWorkflow";
import { MAX_OPEN_DOCUMENT_BYTES } from "./documentText";
import { documentSaveTooLargeMessage, isDocumentSaveSizeError, type DocumentSaveResult } from "./documentSaveSize";

/** Both destinations share the codec; only a document save includes native state. */
export function exportDocumentCdx(document: ChemDraftDocument, embedNativePayload: boolean): BinaryExportResult {
  return {
    ...exportDocumentToCdx(document, { embedNativePayload }),
    format: "cdx",
    kind: "binary",
    mimeType: "chemical/x-cdx",
    extension: "cdx"
  };
}

/**
 * A document save. Without a path (the web build's download, the payload made before the save
 * panel) the destination is a `.chemdraft` file. Picture notes are dropped only for a `.chemdraft`
 * destination, which keeps the picture; a `.cdxml` or `.cdx` save keeps them, as another program
 * opening that file will not show the picture.
 *
 * The result carries `reopenLimitBytes`, so the writer (`writeNativeExportResult`,
 * `downloadExportResult`) refuses a file File ▸ Open could not reopen, before writing anything.
 * This function never throws for the document's size: MainWindow makes the pathless payload outside
 * its save try. A document too large even to serialize (the engine's string or buffer length limit,
 * or the CDX writer's own 64 MB limit) comes back empty with `reopenRefusal`, which the writer
 * reports as "Save failed: …" without writing. Any other failure propagates unchanged.
 */
export function createDocumentFileSave(document: ChemDraftDocument, path?: string): DocumentSaveResult {
  try {
    return serializeDocumentFileSave(document, path);
  } catch (error) {
    if (!isDocumentSaveSizeError(error)) throw error;
    return refusedDocumentFileSave(document, path);
  }
}

function serializeDocumentFileSave(document: ChemDraftDocument, path?: string): DocumentSaveResult {
  if (path && /\.cdx$/i.test(path)) {
    const cdx = exportDocumentCdx(document, true);
    return { ...cdx, filename: path.split(/[\\/]/).pop()!, reopenLimitBytes: MAX_OPEN_DOCUMENT_BYTES };
  }
  const payload = createNativeSavePayload(document);
  const native = path === undefined || /\.chemdraft$/i.test(path);
  return { ...payload, warnings: native ? withoutEmbeddedPictureWarnings(document, payload.warnings) : payload.warnings,
    format: "cdxml", kind: "text", extension: "chemdraft", reopenLimitBytes: MAX_OPEN_DOCUMENT_BYTES };
}

/** An empty save that every writer refuses: the name is the one the full save would have had. */
function refusedDocumentFileSave(document: ChemDraftDocument, path?: string): DocumentSaveResult {
  const reopenRefusal = documentSaveTooLargeMessage(undefined);
  if (path && /\.cdx$/i.test(path)) {
    return { format: "cdx", kind: "binary", bytes: new Uint8Array(0), mimeType: "chemical/x-cdx", extension: "cdx", warnings: [],
      filename: path.split(/[\\/]/).pop()!, reopenLimitBytes: MAX_OPEN_DOCUMENT_BYTES, reopenRefusal };
  }
  // Same name as createNativeSavePayload gives the full save.
  const stem = document.title.replace(/\.chemdraft$/i, "").trim().replace(/[^a-z0-9._-]+/gi, "-").replace(/^-+|-+$/g, "");
  return { format: "cdxml", kind: "text", contents: "", mimeType: "chemical/x-cdxml", extension: "chemdraft", warnings: [],
    filename: `${stem || "Untitled"}.chemdraft`, reopenLimitBytes: MAX_OPEN_DOCUMENT_BYTES, reopenRefusal };
}
