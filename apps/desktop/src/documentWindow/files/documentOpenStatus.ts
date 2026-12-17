import { nativePrompt } from "../../nativePrompt";
import { warningCountLabel } from "../../openWarnings";
import type { openNativeDocument } from "../../documentWorkflow";
import type { ResolvedOpenDocument } from "./nativeFiles";

export async function resolveOpenResultDocument(result: ReturnType<typeof openNativeDocument>): Promise<ResolvedOpenDocument | undefined> {
  if (result.document) {
    return { document: result.document, source: result.source };
  }
  if (!result.conflict) {
    return undefined;
  }

  if (result.conflict.visibleDocument) {
    const importVisible = await nativePrompt({
      title: "Modified visible CDXML",
      message: "This file's visible CDXML was modified outside ChemDraft. Import the edited visible CDXML subset, or restore the embedded ChemDraft document instead?",
      kind: "warning",
      // Cancel keeps the outcome a dismissal always had: the embedded document.
      choices: [
        { id: "visible", label: "Import Visible CDXML" },
        { id: "embedded", label: "Restore Embedded" },
        { id: "cancel", label: "Cancel", cancel: true }
      ]
    }) === "visible";
    return importVisible
      ? {
          document: result.conflict.visibleDocument,
          source: "external-cdxml",
          statusSourceLabel: "edited visible CDXML subset"
        }
      : {
          document: result.conflict.embeddedDocument,
          source: "native-payload",
          statusSourceLabel: "embedded ChemDraft document"
        };
  }

  const restoreEmbedded = await nativePrompt({
    title: "Restore embedded document?",
    message: "This file's visible CDXML was modified outside ChemDraft, but ChemDraft could not import a visible subset. Restore the embedded ChemDraft document?",
    kind: "warning",
    choices: [{ id: "restore", label: "Restore Embedded" }, { id: "cancel", label: "Cancel", cancel: true }]
  }) === "restore";
  return restoreEmbedded
    ? {
        document: result.conflict.embeddedDocument,
        source: "native-payload",
        statusSourceLabel: "embedded ChemDraft document"
      }
    : undefined;
}

export function formatSaveStatus(filename: string, warnings: readonly { code: string; message: string }[]): string {
  return warnings.length > 0
    ? `Saved ${filename} with ${warnings.length} compatibility warning(s)`
    : `Saved ${filename}`;
}

export function openSourceLabel(source: ReturnType<typeof openNativeDocument>["source"], statusSourceLabel?: string): string {
  return statusSourceLabel ?? (
    source === "legacy-json"
      ? "legacy ChemDraft JSON"
      : source === "external-cdxml"
        ? "external CDXML subset"
        : "ChemDraft CDXML envelope"
  );
}

export function formatOpenStatus(filename: string, sourceLabel: string, warnings: readonly { code: string; message: string }[]): string {
  return warnings.length > 0
    ? `Opened ${filename} as ${sourceLabel} with ${warningCountLabel(warnings.length)}`
    : `Opened ${filename} as ${sourceLabel}`;
}

export function formatOpenFailure(warnings: readonly { code: string; message: string }[]): string {
  if (warnings.length === 0) {
    return "Open failed without a compatibility warning.";
  }
  return warnings.map((warning) => warning.message).join(" ");
}

/**
 * An open of a file that is already open in a tab: the open switches to that tab instead of adding
 * another, and says so, by the file's name only. A native path is cut to its base name; a browser
 * File.name is already a bare name (a backslash is legal in one on macOS), so the caller says
 * `bareName` and it is used as is.
 */
export function formatAlreadyOpenStatus(displayName: string, options?: { bareName?: boolean }): string {
  const name = options?.bareName ? displayName : displayName.split(/[\\/]/).at(-1) || displayName;
  return `${name} is already open`;
}

/**
 * A drop's batch summary when some of its files failed, led by each file that was already open (the
 * failure summary alone would hide that outcome). Undefined, like the summary, when nothing failed.
 */
export function withAlreadyOpenStatuses(summary: string | undefined, alreadyOpen: readonly string[]): string | undefined {
  return summary && alreadyOpen.length ? `${alreadyOpen.join("; ")}; ${summary}` : summary;
}
