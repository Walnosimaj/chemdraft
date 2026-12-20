import { VisualEffectSchema, type VisualEffect } from "./schemas";

export type NativeBondLineCap = "butt" | "round" | "square";
export type NativeBondSpacingMode = "absolute" | "percent";
export type NativeTextAlignment = "left" | "center" | "right" | "justify";
export type NativeTextFontStyle = "normal" | "italic";
export type NativeTextDecoration = "none" | "underline";
export type NativeAtomLabelAlignment = "automatic" | "left" | "center" | "right";
export type NativeAtomLabelPlacement = "automatic" | "above" | "below";

export interface NativeDrawingStyle {
  stylePresetId: string;
  visualEffects?: readonly VisualEffect[];
  chainAngleDegrees: number;
  bondLengthPx: number;
  bondStrokeWidthPx: number;
  bondBoldWidthPx: number;
  bondColor: string;
  bondLineCap: NativeBondLineCap;
  bondSpacingMode: NativeBondSpacingMode;
  bondSpacingPercent: number;
  multipleBondGapPx: number;
  doubleBondInsetPx: number;
  bondMarginWidthPx: number;
  bondHashSpacingPx: number;
  bondOverlapClearancePx: number;
  atomIndicatorShowQuery: boolean;
  atomIndicatorShowStereochemistry: boolean;
  atomIndicatorShowEnhancedStereochemistry: boolean;
  atomIndicatorShowAtomNumbers: boolean;
  bondIndicatorShowQuery: boolean;
  bondIndicatorShowStereochemistry: boolean;
  bondIndicatorShowReaction: boolean;
  atomLabelFontFamily: string;
  atomLabelFontSizePx: number;
  atomLabelFontWeight: number;
  atomLabelFontStyle: NativeTextFontStyle;
  atomLabelColor: string;
  atomLabelBackgroundColor: string;
  atomLabelPaddingPx: number;
  atomLabelBondClearancePx: number;
  atomLabelAlignment: NativeAtomLabelAlignment;
  atomLabelPlacement: NativeAtomLabelPlacement;
  atomLabelShowTerminalCarbons: boolean;
  atomLabelHideImplicitHydrogens: boolean;
}

export interface ChemDraftStylePreset {
  id: string;
  name: string;
  source: "core" | "imported";
  sourceFormat?: string;
  sourceName?: string;
  applicationVersion?: string;
  drawing: NativeDrawingStyle;
}

export interface NativeTextStyle {
  fontFamily: string;
  fontSizePx: number;
  color: string;
  letterSpacingPx: number;
  lineHeight: number;
  paragraphSpacingPx: number;
  textAlign: NativeTextAlignment;
  fontWeight: number;
  fontStyle: NativeTextFontStyle;
  textDecoration: NativeTextDecoration;
}

export const ChemDraftSyntheticStylePreset = {
  id: "chemdraft.synthetic",
  name: "ChemDraft Synthetic",
  source: "core",
  drawing: {
    stylePresetId: "chemdraft.synthetic",
    chainAngleDegrees: 120,
    bondLengthPx: 22,
    bondStrokeWidthPx: 2,
    bondBoldWidthPx: 4.8,
    bondColor: "#000000",
    bondLineCap: "butt",
    bondSpacingMode: "absolute",
    bondSpacingPercent: 18,
    multipleBondGapPx: 4.8,
    doubleBondInsetPx: 4.5,
    bondMarginWidthPx: 6,
    bondHashSpacingPx: 9,
    bondOverlapClearancePx: 6,
    atomIndicatorShowQuery: true,
    atomIndicatorShowStereochemistry: false,
    atomIndicatorShowEnhancedStereochemistry: true,
    atomIndicatorShowAtomNumbers: false,
    bondIndicatorShowQuery: true,
    bondIndicatorShowStereochemistry: false,
    bondIndicatorShowReaction: true,
    atomLabelFontFamily: "Arial, Helvetica, sans-serif",
    atomLabelFontSizePx: 15,
    atomLabelFontWeight: 400,
    atomLabelFontStyle: "normal",
    atomLabelColor: "#000000",
    atomLabelBackgroundColor: "#ffffff",
    atomLabelPaddingPx: 2,
    atomLabelBondClearancePx: 7,
    atomLabelAlignment: "automatic",
    atomLabelPlacement: "automatic",
    atomLabelShowTerminalCarbons: false,
    // Drawn heteroatoms show their implicit hydrogens ("NH2") like every skeletal editor;
    // literalness is a per-ATOM property (`labelLiteral`, set by the text tool), not a
    // document style. This toggle remains for chemists who want bare symbols everywhere.
    atomLabelHideImplicitHydrogens: false
  }
} as const satisfies ChemDraftStylePreset;

/** Native drawing units per point for the fixed document preset. `DocumentStyleScale`
 * in layout-engine is its inverse, converting native coordinates to physical points. */
export const DOCUMENT_STYLE_UNITS_PER_PT = 22 / 14.4;

// Preserve the native values established before this preset moved from layout-engine.
const documentStyleUnits = (points: number) => points / (1 / DOCUMENT_STYLE_UNITS_PER_PT);
// Page, SVG, PDF and CDXML exports map one page unit to 0.75 pt. Multiply before
// dividing so transcribed dimensions reproduce exact values such as 14.4 pt = 19.2 units.
const pagePointUnits = (points: number) => points * 4 / 3;

/** Fixed physical-document drawing data, expressed in native drawing units. */
export const DocumentStylePreset = {
  id: "chemdraft.document",
  name: "Document style",
  source: "core",
  drawing: {
    ...ChemDraftSyntheticStylePreset.drawing,
    stylePresetId: "chemdraft.document",
    chainAngleDegrees: 120,
    bondLengthPx: 22,
    bondStrokeWidthPx: documentStyleUnits(1.134),
    bondBoldWidthPx: documentStyleUnits(2.268),
    bondSpacingMode: "percent",
    bondSpacingPercent: 18,
    multipleBondGapPx: 22 * 0.18,
    bondHashSpacingPx: documentStyleUnits(2.5),
    bondMarginWidthPx: documentStyleUnits(1.6),
    // A preset with its own label margin stores it as the molecule-wide label clearance too: the layout
    // honours that clearance as a minimum gap, so the base 7 would widen this preset's reference margin.
    atomLabelBondClearancePx: documentStyleUnits(1.6),
    atomLabelFontFamily: "Arial, Helvetica, sans-serif",
    atomLabelFontSizePx: documentStyleUnits(10)
  }
} as const satisfies ChemDraftStylePreset;

/**
 * ACS Chemical Reviews author guidelines: https://researcher-resources.acs.org/publish/author_guidelines?coden=chreay
 * ACS journals' published structure-drawing settings:
 * bond length 14.4 pt (0.2 in), line width 0.6 pt, bold width 2.0 pt,
 * double-bond spacing 18% of bond length, hash spacing 2.5 pt, label margin 1.6 pt (stored as the
 * label bond clearance too),
 * Arial/Helvetica (sans-serif fallback) labels 10 pt, regular weight 400.
 * All unspecified fields retain Document style values, including chain angle, colours,
 * line cap, inset, overlap clearance, label padding/placement and indicator toggles.
 * values transcribed from the publisher's public author guidelines; not an endorsement or compliance certificate
 */
export const Acs1996StylePreset = {
  id: "chemdraft.acs1996",
  name: "ACS 1996-style",
  source: "core",
  drawing: {
    ...DocumentStylePreset.drawing,
    stylePresetId: "chemdraft.acs1996",
    bondLengthPx: pagePointUnits(14.4),
    bondStrokeWidthPx: pagePointUnits(0.6),
    bondBoldWidthPx: pagePointUnits(2.0),
    bondSpacingMode: "percent",
    bondSpacingPercent: 18,
    multipleBondGapPx: pagePointUnits(14.4) * 0.18,
    bondHashSpacingPx: pagePointUnits(2.5),
    bondMarginWidthPx: pagePointUnits(1.6),
    atomLabelBondClearancePx: pagePointUnits(1.6),
    atomLabelFontFamily: "Arial, Helvetica, sans-serif",
    atomLabelFontSizePx: pagePointUnits(10),
    atomLabelFontWeight: 400
  }
} as const satisfies ChemDraftStylePreset;

/**
 * RSC author guidelines: https://www.rsc.org/publishing/publish-with-us/publish-a-journal-article/rsc-advances
 * Chemical structures: Arial/Helvetica (sans-serif fallback) labels 7 pt, bond length 12.2 pt,
 * line width 0.5 pt, bold width 1.6 pt, hash spacing 1.8 pt, double-bond spacing 20%.
 * The public values transcribed in PR #191 agree for Analytical Methods and RSC Advances.
 * Label margin (and label bond clearance) uses Document style's 1.6 pt, expressed in page units. All other unspecified
 * fields retain Document style values, including regular weight (400), chain angle, colours,
 * line cap, inset, overlap clearance, label padding/placement and indicator toggles.
 * values transcribed from the publisher's public author guidelines; not an endorsement or compliance certificate
 */
export const RscJournalStylePreset = {
  id: "chemdraft.rscjournal",
  name: "RSC journal-style",
  source: "core",
  drawing: {
    ...DocumentStylePreset.drawing,
    stylePresetId: "chemdraft.rscjournal",
    bondLengthPx: pagePointUnits(12.2),
    bondStrokeWidthPx: pagePointUnits(0.5),
    bondBoldWidthPx: pagePointUnits(1.6),
    bondSpacingMode: "percent",
    bondSpacingPercent: 20,
    multipleBondGapPx: pagePointUnits(12.2) * 0.20,
    bondHashSpacingPx: pagePointUnits(1.8),
    bondMarginWidthPx: pagePointUnits(1.6),
    atomLabelBondClearancePx: pagePointUnits(1.6),
    atomLabelFontFamily: "Arial, Helvetica, sans-serif",
    atomLabelFontSizePx: pagePointUnits(7)
  }
} as const satisfies ChemDraftStylePreset;

/** Original pen drawing: the established art effect, with locally bundled handwriting. */
export const SketchStylePreset = {
  id: "chemdraft.sketch",
  name: "Sketch",
  source: "core",
  drawing: {
    ...ChemDraftSyntheticStylePreset.drawing,
    stylePresetId: "chemdraft.sketch",
    atomLabelFontFamily: "'Patrick Hand', Arial, Helvetica, sans-serif",
    visualEffects: [{ kind: "sketch", roughness: 1.25, bowing: 1, seed: 7 }]
  }
} as const satisfies ChemDraftStylePreset;

/** `stylePresetId` of a drawing style taken from a CDXML or CDX file's own root settings that match no core preset
 *  (cdx-compat `readCdxmlOpenedDocumentStyle`), stated over Document style. It is a physical style like Document style,
 *  ACS 1996 and RSC journal: its bold width, hash spacing and bond spacing are the file's stated values. A file's style
 *  stated over another core preset names that preset (`cdxmlImportedStylePresetId`). */
export const CdxmlImportedStylePresetId = "imported.cdxml";

/** The core presets a file's own style can be stated over: its base, whose drawing rules it follows. */
const cdxmlImportedStyleBases: readonly string[] = [
  DocumentStylePreset.id, Acs1996StylePreset.id, RscJournalStylePreset.id, ChemDraftSyntheticStylePreset.id
];

/** `stylePresetId` of a file's own style stated over the core preset `basePresetId` (#655 b round 23): over Document
 *  style `CdxmlImportedStylePresetId` itself, as files opened before have it; over another, that id and the preset's. */
export function cdxmlImportedStylePresetId(basePresetId: string): string {
  if (!cdxmlImportedStyleBases.includes(basePresetId)) throw new Error(`"${basePresetId}" is not a core preset a file's style can be stated over.`);
  return basePresetId === DocumentStylePreset.id ? CdxmlImportedStylePresetId : `${CdxmlImportedStylePresetId}.${basePresetId}`;
}

/** The core preset a file's own style is stated over (`cdxmlImportedStylePresetId`), whose drawing rules it follows:
 *  layout-engine draws its double bonds and bold bonds as it draws that preset's. Undefined for any other id. */
export function cdxmlImportedStyleBasePresetId(id: string): string | undefined {
  if (id === CdxmlImportedStylePresetId) return DocumentStylePreset.id;
  const prefix = `${CdxmlImportedStylePresetId}.`;
  if (!id.startsWith(prefix)) return undefined;
  const base = id.slice(prefix.length);
  return base !== DocumentStylePreset.id && cdxmlImportedStyleBases.includes(base) ? base : undefined;
}

/** Whether a `stylePresetId` names a drawing style taken from a CDXML or CDX file (`cdxmlImportedStylePresetId`). */
export function isCdxmlImportedStylePresetId(id: string): boolean {
  return cdxmlImportedStyleBasePresetId(id) !== undefined;
}

/** Native presets shared by drawing workflows and command/menu surfaces. */
export const NativeStylePresets = [
  ChemDraftSyntheticStylePreset, DocumentStylePreset, Acs1996StylePreset, RscJournalStylePreset, SketchStylePreset
] as const;
export type NativeStylePresetId = typeof NativeStylePresets[number]["id"];

/** Whole-molecule dimensions selected by the document preset. */
export const DocumentMoleculeSizeStyle = Object.fromEntries(([
  "stylePresetId",
  "bondLengthPx", "bondStrokeWidthPx", "bondBoldWidthPx", "bondSpacingMode", "bondSpacingPercent",
  "multipleBondGapPx", "doubleBondInsetPx", "bondHashSpacingPx", "bondMarginWidthPx",
  "chainAngleDegrees", "atomLabelFontFamily", "atomLabelFontSizePx"
] as const).map((key) => [key, DocumentStylePreset.drawing[key]]));

export const DocumentTextStyle = {
  fontFamily: DocumentStylePreset.drawing.atomLabelFontFamily,
  fontSizePx: DocumentStylePreset.drawing.atomLabelFontSizePx
} as const satisfies Partial<NativeTextStyle>;

export const DefaultNativeDrawingStyle: NativeDrawingStyle = ChemDraftSyntheticStylePreset.drawing;

export const DefaultNativeTextStyle = {
  fontFamily: "Arial, Helvetica, sans-serif",
  fontSizePx: 18,
  color: "#111111",
  letterSpacingPx: 0,
  lineHeight: 1.2,
  paragraphSpacingPx: 0,
  textAlign: "left",
  fontWeight: 400,
  fontStyle: "normal",
  textDecoration: "none"
} as const satisfies NativeTextStyle;

export function stylePresetToObjectStyle(
  preset: ChemDraftStylePreset = ChemDraftSyntheticStylePreset
): Record<string, unknown> {
  const { stylePresetId: _drawingStylePresetId, ...drawingStyle } = preset.drawing;
  return {
    ...drawingStyle,
    stylePresetId: preset.id
  };
}

export function nativeDrawingStyleFromObjectStyle(style: Record<string, unknown> = {}): NativeDrawingStyle {
  const fallback = DefaultNativeDrawingStyle;
  const effects = VisualEffectSchema.array().safeParse(style.visualEffects);

  return {
    ...(effects.success && effects.data.length ? { visualEffects: effects.data } : {}),
    stylePresetId: stringValue(style.stylePresetId, fallback.stylePresetId),
    chainAngleDegrees: positiveNumber(style.chainAngleDegrees, fallback.chainAngleDegrees),
    bondLengthPx: positiveNumber(style.bondLengthPx, fallback.bondLengthPx),
    bondStrokeWidthPx: positiveNumber(style.bondStrokeWidthPx, fallback.bondStrokeWidthPx),
    bondBoldWidthPx: positiveNumber(style.bondBoldWidthPx, fallback.bondBoldWidthPx),
    bondColor: stringValue(style.bondColor, fallback.bondColor),
    bondLineCap: bondLineCapValue(style.bondLineCap, fallback.bondLineCap),
    bondSpacingMode: bondSpacingModeValue(style.bondSpacingMode, fallback.bondSpacingMode),
    bondSpacingPercent: positiveNumber(style.bondSpacingPercent, fallback.bondSpacingPercent),
    multipleBondGapPx: positiveNumber(style.multipleBondGapPx, fallback.multipleBondGapPx),
    doubleBondInsetPx: nonnegativeNumber(style.doubleBondInsetPx, fallback.doubleBondInsetPx),
    bondMarginWidthPx: nonnegativeNumber(style.bondMarginWidthPx, fallback.bondMarginWidthPx),
    bondHashSpacingPx: positiveNumber(style.bondHashSpacingPx, fallback.bondHashSpacingPx),
    bondOverlapClearancePx: nonnegativeNumber(
      style.bondOverlapClearancePx,
      fallback.bondOverlapClearancePx
    ),
    atomIndicatorShowQuery: booleanValue(style.atomIndicatorShowQuery, fallback.atomIndicatorShowQuery),
    atomIndicatorShowStereochemistry: booleanValue(
      style.atomIndicatorShowStereochemistry,
      fallback.atomIndicatorShowStereochemistry
    ),
    atomIndicatorShowEnhancedStereochemistry: booleanValue(
      style.atomIndicatorShowEnhancedStereochemistry,
      fallback.atomIndicatorShowEnhancedStereochemistry
    ),
    atomIndicatorShowAtomNumbers: booleanValue(
      style.atomIndicatorShowAtomNumbers,
      fallback.atomIndicatorShowAtomNumbers
    ),
    bondIndicatorShowQuery: booleanValue(style.bondIndicatorShowQuery, fallback.bondIndicatorShowQuery),
    bondIndicatorShowStereochemistry: booleanValue(
      style.bondIndicatorShowStereochemistry,
      fallback.bondIndicatorShowStereochemistry
    ),
    bondIndicatorShowReaction: booleanValue(style.bondIndicatorShowReaction, fallback.bondIndicatorShowReaction),
    atomLabelFontFamily: stringValue(style.atomLabelFontFamily, fallback.atomLabelFontFamily),
    atomLabelFontSizePx: positiveNumber(style.atomLabelFontSizePx, fallback.atomLabelFontSizePx),
    atomLabelFontWeight: positiveNumber(style.atomLabelFontWeight, fallback.atomLabelFontWeight),
    atomLabelFontStyle: fontStyleValue(style.atomLabelFontStyle, fallback.atomLabelFontStyle),
    atomLabelColor: stringValue(style.atomLabelColor, fallback.atomLabelColor),
    atomLabelBackgroundColor: stringValue(style.atomLabelBackgroundColor, fallback.atomLabelBackgroundColor),
    atomLabelPaddingPx: nonnegativeNumber(style.atomLabelPaddingPx, fallback.atomLabelPaddingPx),
    atomLabelBondClearancePx: nonnegativeNumber(
      style.atomLabelBondClearancePx,
      fallback.atomLabelBondClearancePx
    ),
    atomLabelAlignment: atomLabelAlignmentValue(style.atomLabelAlignment, fallback.atomLabelAlignment),
    atomLabelPlacement: atomLabelPlacementValue(style.atomLabelPlacement, fallback.atomLabelPlacement),
    atomLabelShowTerminalCarbons: booleanValue(
      style.atomLabelShowTerminalCarbons,
      fallback.atomLabelShowTerminalCarbons
    ),
    atomLabelHideImplicitHydrogens: booleanValue(
      style.atomLabelHideImplicitHydrogens,
      fallback.atomLabelHideImplicitHydrogens
    )
  };
}

export function textStyleToObjectStyle(
  style: Partial<NativeTextStyle> = {}
): Record<string, unknown> {
  const resolved = nativeTextStyleFromObjectStyle(style);
  return {
    fontFamily: resolved.fontFamily,
    fontSizePx: resolved.fontSizePx,
    color: resolved.color,
    letterSpacingPx: resolved.letterSpacingPx,
    lineHeight: resolved.lineHeight,
    paragraphSpacingPx: resolved.paragraphSpacingPx,
    textAlign: resolved.textAlign,
    fontWeight: resolved.fontWeight,
    fontStyle: resolved.fontStyle,
    textDecoration: resolved.textDecoration
  };
}

export function nativeTextStyleFromObjectStyle(style: Record<string, unknown> = {}): NativeTextStyle {
  const fallback = DefaultNativeTextStyle;

  return {
    fontFamily: stringValue(style.fontFamily, fallback.fontFamily),
    fontSizePx: positiveNumber(style.fontSizePx, fallback.fontSizePx),
    color: stringValue(style.color, fallback.color),
    letterSpacingPx: numberValue(style.letterSpacingPx, fallback.letterSpacingPx),
    lineHeight: positiveNumber(style.lineHeight, fallback.lineHeight),
    paragraphSpacingPx: nonnegativeNumber(style.paragraphSpacingPx, fallback.paragraphSpacingPx),
    textAlign: textAlignValue(style.textAlign, fallback.textAlign),
    fontWeight: positiveNumber(style.fontWeight, fallback.fontWeight),
    fontStyle: fontStyleValue(style.fontStyle, fallback.fontStyle),
    textDecoration: textDecorationValue(style.textDecoration, fallback.textDecoration)
  };
}

function stringValue(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim().length > 0 ? value : fallback;
}

function positiveNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

function numberValue(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function nonnegativeNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function bondLineCapValue(value: unknown, fallback: NativeBondLineCap): NativeBondLineCap {
  return value === "butt" || value === "round" || value === "square" ? value : fallback;
}

function bondSpacingModeValue(value: unknown, fallback: NativeBondSpacingMode): NativeBondSpacingMode {
  return value === "absolute" || value === "percent" ? value : fallback;
}

function textAlignValue(value: unknown, fallback: NativeTextAlignment): NativeTextAlignment {
  return value === "left" || value === "center" || value === "right" || value === "justify"
    ? value
    : fallback;
}

function fontStyleValue(value: unknown, fallback: NativeTextFontStyle): NativeTextFontStyle {
  return value === "normal" || value === "italic" ? value : fallback;
}

function atomLabelAlignmentValue(value: unknown, fallback: NativeAtomLabelAlignment): NativeAtomLabelAlignment {
  return value === "automatic" || value === "left" || value === "center" || value === "right"
    ? value
    : fallback;
}

function atomLabelPlacementValue(value: unknown, fallback: NativeAtomLabelPlacement): NativeAtomLabelPlacement {
  return value === "automatic" || value === "above" || value === "below" ? value : fallback;
}

function booleanValue(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function textDecorationValue(value: unknown, fallback: NativeTextDecoration): NativeTextDecoration {
  return value === "none" || value === "underline" ? value : fallback;
}
