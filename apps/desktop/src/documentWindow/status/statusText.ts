import { modifierLabels } from "../../modifierLabels";
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import type { PluginPanelReport } from "@chemdraft/plugin-api";
import type { AnalysisRun } from "@chemdraft/analysis-core";
import type { StructureAnalysisResult } from "@chemdraft/chemistry-adapter";
import { electronMarkStyleCommands, objectWaveForCommand } from "../../commands";
import { drawingToolStatusLabel } from "../../drawingTools";
import type { GraphicStylePaintTarget, NativeElectronMarkSpec } from "../../documentWorkflow";
import { findDocumentObject } from "../documentLookup";
import { withoutRawEngineWording } from "../../engineFailureStatus";
import type { PathArtDrawKind } from "../types/gestureStateTypes";

export function selectToolStatusLabel(): string {
  return drawingToolStatusLabel("tool.select", "Selection Tool");
}

export function pathArtDrawStatusLabel(pathKind: PathArtDrawKind, nodeCount?: number): string {
  const countLabel = nodeCount === undefined ? "" : ` (${nodeCount})`;
  return pathKind === "bezier"
    ? `Pen: click points${countLabel}; drag handles; Enter ends, Esc cancels`
    : `Polyline: click points${countLabel}; Backspace removes point; Enter/double-click ends, Esc cancels`;
}

export function freehandArtStatusLabel(commandId: string): string {
  return drawingToolStatusLabel(commandId, commandId === "tool.art.brush" ? "Brush" : "Pencil");
}

export function scissorsStatusLabel(action = "click path to split"): string {
  return `Scissors: ${action}; click path for more; Esc exits`;
}

export function eyedropperStatusLabel(target: GraphicStylePaintTarget): string {
  const targetLabel = target === "fill" ? "Fill" : "Stroke";
  return `Eyedropper: ${targetLabel} target selected; click source art; switch Fill/Stroke, ${modifierLabels().optionGlyph} click copies all; Esc exits`;
}

export function eyedropperChooseTargetStatusLabel(target: GraphicStylePaintTarget): string {
  const targetLabel = target === "fill" ? "Fill" : "Stroke";
  return `Eyedropper: click ${targetLabel.toLowerCase()} target art; then click source; Esc exits`;
}

export function eyedropperSameTargetStatusLabel(target: GraphicStylePaintTarget): string {
  const targetLabel = target === "fill" ? "Fill" : "Stroke";
  return `Eyedropper: ${targetLabel} target selected; click different source art; switch Fill/Stroke, ${modifierLabels().optionGlyph} click copies all; Esc exits`;
}

/**
 * The status line for a completed run.
 *
 * Counts what declined rather than only what succeeded: "46 properties" beside a silent decline reads
 * as a complete answer, which is the impression docs/plans/PLANS.md §10 spends a paragraph warning against.
 */
export function formatAnalysisRunStatus(run: AnalysisRun): string {
  const computed = run.results.filter((result) => result.status === "ok").length;
  // Two different words for two different things: "declined" is a capability gap (Crippen has no
  // sodium parameters), "not applicable" is a method whose claim does not fit this structure (a
  // molecule with no nitrogen cannot lose ammonia). Collapsing them makes an ordinary analysis read
  // as though something went wrong.
  const declined = run.results.filter((result) => result.status === "unsupported").length;
  const inapplicable = run.results.filter((result) => result.status === "not-applicable").length;
  if (computed === 0) {
    // The run's own warning can carry what a worker caught (the engine's raw wording included).
    const first = run.warnings[0]?.message;
    return first === undefined ? "Analysis produced no results" : withoutRawEngineWording(first);
  }
  const parts = [`${computed} propert${computed === 1 ? "y" : "ies"}`];
  if (declined > 0) parts.push(`${declined} declined`);
  if (inapplicable > 0) parts.push(`${inapplicable} not applicable`);
  return `Analyzed: ${parts.join(", ")}`;
}

/**
 * The code of the engine's notice that it computed no isotope envelope (rdkit-adapter's
 * `envelopeResult`), whatever the reason: no IsoSpec engine in the window that ran the analysis (the
 * document window never has one; only the Molecular Inspector's worker registers it), or a nuclide
 * or element the envelope does not cover. The adapter's message stays as it is for the CLI and the
 * Inspector, which do compute envelopes.
 */
const ENVELOPE_DECLINED_CODE = "envelope.declined";

/**
 * Validate's own statement that it does not compute isotope patterns (owner decision). It is not
 * asked for, which is not the same as unavailable, so it is plain text and never a row of the
 * warnings table; an engine's envelope decline is never shown by Validate.
 */
export const VALIDATE_NO_ISOTOPE_PATTERN_LINE = "Validate does not compute isotope patterns; the Molecular Inspector shows them.";

/** Whether a notice of a Validate analysis is about the isotope envelope, which Validate never asks for. */
function isValidateEnvelopeNotice(notice: { code: string }): boolean {
  return notice.code === ENVELOPE_DECLINED_CODE;
}

export function formatAnalysisStatus(analysis: StructureAnalysisResult): string {
  const formula = analysis.properties.formula ?? "formula unavailable";
  const mass = analysis.properties.averageMass ? `, avg mass ${analysis.properties.averageMass.toFixed(3)}` : "";
  const warnings = analysis.validation.warnings.filter((notice) => !isValidateEnvelopeNotice(notice));
  const warningText = warnings.length > 0 ? ` with ${warnings.length} warning(s)` : "";
  return `Validated ${formula}${mass}${warningText}`;
}

export function nativePlaceholderAtomStatus(labels: readonly string[]): string | undefined {
  if (labels.length === 0) {
    return undefined;
  }
  const placeholderAtoms = labels
    .map((label) => `[*] for "${label}"`)
    .join(", ");
  return `${labels.length} placeholder atom${labels.length === 1 ? "" : "s"} (${placeholderAtoms}); formula and properties kept from the drawing`;
}

export function nativeTextObjectLabel(document: ChemDraftDocument, objectId: string): string {
  const object = findDocumentObject(document, objectId);
  return object?.type === "text" ? object.text : "";
}

export function selectedNativeTextObjectLabel(document: ChemDraftDocument): string {
  const objectId = document.selection.objectIds[0];
  return objectId ? nativeTextObjectLabel(document, objectId) : "";
}

export function objectStyleResultStatus(commandId: string, fallback: string): string {
  const wave = objectWaveForCommand(commandId);
  if (wave) return `Wave ${wave.setting} set to ${wave.value}${wave.setting === "smoothness" ? "%" : " px"}`;
  const electron = electronMarkStyleCommands.find(command => command.id === commandId);
  if (electron) return `Electron mark ${electron.property} set to ${electron.property === "size" ? electron.value : electron.value.toFixed(2)} px`;
  return fallback;
}

export function electronMarkSpecStatusNoun(spec: NativeElectronMarkSpec, placedCharge?: number): string {
  if (spec.kind === "radical-dot") {
    return "radical electron";
  }
  if (spec.kind === "lone-pair") {
    return "lone pair";
  }
  // The spec carries only the ±1 increment; `placedCharge` is the stacked total on the mark after
  // the commit. A multi-magnitude mark is named with its numeral ("positive charge 2+"), matching
  // what the layout-engine charge fragment draws.
  const charge = placedCharge ?? spec.charge;
  const magnitude = Math.abs(charge);
  const suffix = magnitude > 1 ? ` ${magnitude}${charge > 0 ? "+" : "-"}` : "";
  if (spec.radical) {
    return `${charge > 0 ? "radical cation" : "radical anion"}${suffix}`;
  }
  return `${charge > 0 ? "positive charge" : "negative charge"}${suffix}`;
}

export function formatValidationFailure(analysis: StructureAnalysisResult): string {
  const firstError = analysis.validation.errors[0] ?? analysis.validation.warnings[0];
  return firstError ? `Validation unavailable: ${withoutRawEngineWording(firstError.message)}` : "Validation unavailable";
}

/**
 * The Validation Result for a structure the engine never finished checking (the engine failed, could
 * not load, or refused the structure for size). Never "Invalid" and no numbers: nothing was computed for
 * this structure, and an earlier molecule's formula or masses must not stand in for it.
 */
export function validationNotCheckedReport(reason: string): PluginPanelReport {
  return {
    title: "Validation Result",
    sections: [
      { kind: "keyValue", title: "Selected structure", rows: [{ label: "Status", value: "Not checked" }] },
      { kind: "text", body: `This structure was not checked. ${reason}` }
    ]
  };
}

export const VALIDATION_RESULT_OUT_OF_DATE_SENTENCE =
  "The drawing changed since this result was computed. Select the structure and choose Validate again to check it.";

/**
 * What the Validation Result window shows once the drawing it was computed for is no longer the one in front
 * (another tab, another document, the validated structure edited or removed). Not checked, with no numbers:
 * the earlier formula or masses must never read as belonging to the drawing now showing.
 */
export function validationOutOfDateReport(): PluginPanelReport {
  return {
    title: "Validation Result",
    sections: [
      { kind: "keyValue", title: "Selected structure", rows: [{ label: "Status", value: "Not checked (out of date)" }] },
      { kind: "text", body: VALIDATION_RESULT_OUT_OF_DATE_SENTENCE }
    ]
  };
}

/** Host-owned presentation of the adapter result; no chemistry is derived at this UI boundary. */
export function validationResultReport(analysis: StructureAnalysisResult): PluginPanelReport {
  const rows = [
    { label: "Status", value: analysis.validation.valid ? "Valid" : "Invalid" },
    { label: "Formula", value: analysis.properties.formula ?? "Unavailable" },
    {
      label: "Average mass",
      value: analysis.properties.averageMass === undefined ? "Unavailable" : analysis.properties.averageMass.toFixed(3)
    },
    {
      label: "Exact mass",
      value: analysis.properties.exactMass === undefined ? "Unavailable" : analysis.properties.exactMass.toFixed(5)
    },
    {
      label: "Total charge",
      value: analysis.properties.totalCharge === undefined ? "Unavailable" : String(analysis.properties.totalCharge)
    },
    { label: "Atoms", value: analysis.properties.atomCount === undefined ? "Unavailable" : String(analysis.properties.atomCount) },
    { label: "Bonds", value: analysis.properties.bondCount === undefined ? "Unavailable" : String(analysis.properties.bondCount) }
  ];
  const notices = [
    ...analysis.validation.errors,
    ...analysis.validation.warnings,
    ...analysis.warnings
  ].filter(
    (notice, index, all) => !isValidateEnvelopeNotice(notice) &&
      all.findIndex((candidate) => candidate.code === notice.code && candidate.message === notice.message) === index
  );

  return {
    title: "Validation Result",
    sections: [
      { kind: "keyValue", title: "Selected structure", rows },
      { kind: "text", body: VALIDATE_NO_ISOTOPE_PATTERN_LINE },
      ...(notices.length > 0
        ? [
            {
              kind: "table" as const,
              title: "Warnings and errors",
              columns: ["Severity", "Code", "Message"],
              rows: notices.map((notice) => [notice.severity, notice.code, withoutRawEngineWording(notice.message)])
            }
          ]
        : [{ kind: "text" as const, body: "No validation warnings or errors were reported." }])
    ]
  };
}
