import { DOCUMENT_SAVE_EXTENSIONS, collapseRepeatedFileExtension } from "../../repeatedSaveExtension";
import { CSS_PX_PER_INCH, type ChemDraftDocument } from "@chemdraft/chem-core";
import type { ExportFormatId, ExportResult } from "@chemdraft/export-engine";
import { exportPageGrownToContent } from "@chemdraft/document-workflow-core";
import { copyAsScopedDocument, exportPhase4Cdxml, exportPhase4Pdf, exportPhase4Svg } from "../../documentWorkflow";
import { exportStructureListSdf, exportStructureListSmi } from "../../structureListExport";
import { isDesktopRuntime } from "../../window-manager";
import { exportDocumentCdx } from "../../documentFileFormats";
import { getDesktopExportFormatDescriptor as getExportFormatDescriptor } from "../../desktopExportFormats";
import { stripExportFileExtension } from "../../exportFilename";
import { rasterExportFormatForDialogFormat } from "../../dialogs/ExportForm";
import type { ExportDialogState, ExportFrame, ExportOptions, ExportPreviewResult } from "../../dialogs/exportOptions";
import { supportsTransparentRasterBackground } from "../../dialogs/exportOptions";
import { exportDialogHeight, exportDialogSizeError } from "../../dialogs/exportPresentation";
import { rasterizeSvgNative } from "../../nativeRasterExport";
import { clamp } from "../canvasPrimitives";
import { nativePathBasename, nativePathJoin } from "../files/nativePaths";

export function createDefaultExportDialogState(
  document: ChemDraftDocument,
  destinationDirectory?: string,
  savedDocumentPath?: string
): ExportDialogState {
  const descriptor = getExportFormatDescriptor("pdf");
  const filename = createExportFilename(document, descriptor.extensions[0] ?? descriptor.id, savedDocumentPath);
  return {
    format: descriptor.id,
    filename,
    destinationPath: nativePathJoin(destinationDirectory, filename),
    svg: {
      includeWarnings: true,
      includePageGuides: false
    },
    pdf: {
      compress: true,
      includePageGuides: false,
      page: "current",
      pdfType: "vector",
      background: "white"
    },
    raster: {
      scale: 1,
      background: "white",
      jpegQuality: 90,
      maxDimensionPx: 8192
    },
    cdxml: {
      creationProgram: "ChemDraft"
    },
    busy: false
  };
}

/** Bound the complete JSON-encoded notice, leaving room for the delivery envelope. */
export function boundExportNotice(details: string): string {
  const fits = (text: string) => text.length <= 1024 && new TextEncoder().encode(JSON.stringify(text)).length <= 1000;
  if (fits(details)) return details;
  const suffix = "\nAdditional warning details omitted.";
  const prefix = Array.from(details.slice(0, 1024));
  while (!fits(prefix.join("") + suffix)) prefix.pop();
  return prefix.join("") + suffix;
}

export function formatExportStatus(
  label: string,
  format: ExportFormatId,
  warnings: readonly { message: string; severity?: string }[]
): string {
  const failedStructures = warnings.filter((warning) => warning.severity === "error");
  if (failedStructures.length > 0) {
    const withoutSmiles = format === "sdf";
    const outcome = withoutSmiles ? "exported without SMILES" : "could not be written";
    return `Exported ${label} with ${warnings.length} warning(s); ${failedStructures.length} structure${failedStructures.length === 1 ? "" : "s"} ${outcome}: ${failedStructures[0].message}`;
  }
  return warnings.length > 0
    ? `Exported ${label} with ${warnings.length} warning(s)`
    : `Exported ${label}`;
}

// The same identity-keyed frame serves dialog renders, debounced previews and final export.
// Weak keys release cached frames with their source documents.
// A Page crop draws the page, grown where the content has outgrown it (`exportPageGrownToContent`): never cropped.
const exportContentFrames = new WeakMap<ChemDraftDocument, ChemDraftDocument>();
const exportPageFrames = new WeakMap<ChemDraftDocument, ChemDraftDocument>();
function exportPresentationDocument(document: ChemDraftDocument, crop: "page" | "content"): ChemDraftDocument {
  if (crop === "page") {
    let paged = exportPageFrames.get(document);
    if (!paged) {
      paged = exportPageGrownToContent(document);
      exportPageFrames.set(document, paged);
    }
    return paged;
  }
  let framed = exportContentFrames.get(document);
  if (!framed) {
    framed = copyAsScopedDocument({ ...document, selection: { ...document.selection, objectIds: [] } });
    exportContentFrames.set(document, framed);
  }
  return framed;
}

const exportFrameCache = new WeakMap<ChemDraftDocument, ExportFrame>();
let exportFrameRevision = 0;
export function exportDialogFrame(document: ChemDraftDocument): ExportFrame {
  const cached = exportFrameCache.get(document);
  if (cached) return cached;
  const content = exportPresentationDocument(document, "content").pages[0];
  const page = exportPresentationDocument(document, "page").pages[0];
  const frame = { page: { width: page.width, height: page.height }, content: { width: content.width, height: content.height }, revision: ++exportFrameRevision };
  exportFrameCache.set(document, frame);
  return frame;
}

export async function createDialogExportPreview(document: ChemDraftDocument, options: ExportOptions, live: () => boolean = () => true): Promise<ExportPreviewResult> {
  if (!live()) throw new Error("Preview was superseded.");
  // Webviews cannot reliably embed PDFs. Show the SVG page layout used by the PDF
  // writer, with PDF guides and its white background, without generating PDF bytes.
  // Preview less portable raster formats through PNG, keeping the TIFF background.
  const state: ExportDialogState = options.format === "pdf"
    ? { ...options, busy: false, format: "svg", svg: { includeWarnings: true, includePageGuides: options.pdf.includePageGuides },
      presentation: options.presentation ? { ...options.presentation, background: "white" } : undefined }
    : options.format === "tiff" || options.format === "bmp" || options.format === "gif"
    ? { ...options, busy: false, format: "png", raster: { ...options.raster,
      background: supportsTransparentRasterBackground(options.format) ? options.raster.background : "white" } }
    : { ...options, busy: false };
  const result = await createDialogExportResult(document, state, true);
  // Native rasterization already in flight cannot be interrupted. Avoid
  // base64 encoding or transporting its bytes after a newer request supersedes this one.
  if (!live()) throw new Error("Preview was superseded.");
  const bytes = result.kind === "text" ? new TextEncoder().encode(result.contents) : result.bytes;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  const framed = exportPresentationDocument(document, options.presentation?.crop ?? "page").pages[0];
  const width = options.presentation?.width ?? framed.width;
  const height = options.presentation ? exportDialogHeight(options.presentation, framed.height / framed.width) : framed.height;
  const scale = Math.min(1, 800 / Math.max(width, height));
  const clipped = framed.objects.some(object => object.x < 0 || object.y < 0 || object.x + object.width > framed.width || object.y + object.height > framed.height);
  const warnings = [...result.warnings.map(warning => warning.message), ...(clipped ? ["Objects extend beyond the export frame and may be clipped. Choose Content crop or adjust the page."] : [])];
  const boundedWarnings = warnings.slice(0, 99).map(warning => warning.replaceAll("\0", "").slice(0, 2048));
  if (warnings.length > 99) boundedWarnings.push("Additional warnings omitted. Review the final export warnings for details.");
  return { url: `data:${result.mimeType};base64,${btoa(binary)}`, kind: "image",
    width: Math.max(1, width * scale), height: Math.max(1, height * scale),
    warnings: boundedWarnings };
}

export async function createDialogExportResult(
  document: ChemDraftDocument,
  state: ExportDialogState,
  preview = false,
  title?: string
): Promise<ExportResult> {
  const descriptor = getExportFormatDescriptor(state.format);
  const sized = state.presentation !== undefined;
  if (state.format === "svg" || state.format === "pdf" || rasterExportFormatForDialogFormat(state.format)) {
    document = exportPresentationDocument(document, state.presentation?.crop ?? "page");
  }
  const presentation = state.presentation ?? { width: document.pages[0].width, dpi: 96, crop: "page" as const, background: "white" as const };
  if (sized && !preview && (state.format === "svg" || state.format === "pdf" || rasterExportFormatForDialogFormat(state.format))) {
    const error = exportDialogSizeError(state, document.pages[0].height / document.pages[0].width);
    if (error) throw new Error(error);
  }
  let width = sanitizedDialogNumber(presentation.width, 800, 1, 8192);
  const ratio = document.pages[0].height / document.pages[0].width;
  // Cap renderer dimensions, not just the displayed image. Keep final export sizing intact.
  const requestedHeight = exportDialogHeight(presentation, ratio);
  let height = Number.isFinite(requestedHeight) && requestedHeight > 0 ? requestedHeight : 800;
  if (preview) {
    const scale = Math.min(1, 800 / Math.max(width, height));
    width = Math.max(1, width * scale);
    height = Math.max(1, height * scale);
  }
  if (sized && height > 8192 && (state.format === "svg" || state.format === "pdf" || rasterExportFormatForDialogFormat(state.format))) throw new Error("Export height exceeds 8192 pixels. Reduce the width.");
  const dpi = preview ? 96 : sanitizedDialogNumber(presentation.dpi, 96, 36, 1200);

  if (state.format === "svg") {
    const result = (await exportPhase4Svg(document, {
      title,
      ...(sized || preview ? { outputWidth: preview ? width : Number((width / dpi * 25.4).toFixed(4)),
      outputHeight: preview ? height : Number((height / dpi * 25.4).toFixed(4)),
      outputUnit: preview ? undefined : "mm" as const } : {}),
      ...(sized ? { background: presentation.background === "transparent" ? "transparent" as const : "#ffffff" } : {}),
      includeWarnings: state.svg.includeWarnings,
      includePageGuides: state.svg.includePageGuides
    }));
    return {
      format: descriptor.id,
      kind: "text",
      contents: result.contents,
      mimeType: descriptor.mimeType,
      extension: descriptor.extensions[0] ?? "svg",
      warnings: result.warnings
    };
  }

  if (state.format === "pdf") {
    return exportPhase4Pdf(document, {
      ...(sized || preview ? { outputWidth: width / dpi * 96, outputHeight: height / dpi * 96 } : {}),
      compress: state.pdf.compress,
      includePageGuides: state.pdf.includePageGuides
    });
  }

  if (state.format === "cdx") return exportDocumentCdx(document, false);

  if (state.format === "cdxml") {
    return exportPhase4Cdxml(document, {
      creationProgram: state.cdxml.creationProgram.trim() || "ChemDraft"
    });
  }

  if (state.format === "sdf") {
    return await exportStructureListSdf(document);
  }

  if (state.format === "smiles") {
    return await exportStructureListSmi(document);
  }

  const rasterFormat = rasterExportFormatForDialogFormat(state.format);
  if (rasterFormat) {
    if (!isDesktopRuntime()) {
      throw new Error(`${descriptor.menuLabel} export requires the ChemDraft desktop app.`);
    }
    const transparent = supportsTransparentRasterBackground(rasterFormat) && state.raster.background === "transparent";
    // The SVG must omit its white page rect for a transparent request, otherwise resvg
    // paints it over the intentionally unfilled pixmap and the image comes out opaque white.
    const svgResult = (await exportPhase4Svg(document, {
      ...(sized || preview ? { outputWidth: width, outputHeight: height } : {}),
      includeWarnings: true,
      background: transparent ? "transparent" : "#ffffff"
    }));
    const rasterResult = await rasterizeSvgNative(svgResult.contents, rasterFormat, {
      scale: sized || preview ? 1 : sanitizedDialogNumber(state.raster.scale, 1, 1, 4),
      // Legacy scale-based exports use the source SVG's 96 CSS px/inch. Rust multiplies
      // by the applied scale (including clamping); explicitly sized output uses its chosen DPI.
      cssPxPerInch: sized || preview ? dpi : CSS_PX_PER_INCH,
      background: transparent ? "transparent" : "#ffffff",
      jpegQuality: sanitizedDialogNumber(state.raster.jpegQuality, 90, 1, 100),
      maxDimensionPx: sanitizedDialogNumber(state.raster.maxDimensionPx, 8192, 1, 8192)
    });

    return {
      format: descriptor.id,
      kind: "binary",
      bytes: rasterResult.bytes,
      mimeType: descriptor.mimeType,
      extension: descriptor.extensions[0] ?? rasterFormat,
      warnings: [
        ...svgResult.warnings,
        ...rasterResult.warnings
      ]
    };
  }

  throw new Error(`${descriptor.menuLabel} export is not implemented.`);
}

function sanitizedDialogNumber(value: number, fallback: number, min: number, max: number): number {
  return Number.isFinite(value) ? clamp(value, min, max) : fallback;
}

function createExportFilename(document: ChemDraftDocument, extension: string, savedDocumentPath?: string): string {
  const stem = stripExportFileExtension(collapseRepeatedFileExtension(
    savedDocumentPath ? nativePathBasename(savedDocumentPath) : document.title, DOCUMENT_SAVE_EXTENSIONS));
  const baseName = stem.trim().replace(/[^a-z0-9._-]+/gi, "-") || "Untitled";
  // The dialog contract caps filenames at 256 UTF-16 units. The sanitized stem is
  // ASCII, so slicing it cannot split a surrogate pair. Preserve the full extension.
  return `${baseName.slice(0, 256 - extension.length - 1)}.${extension}`;
}
