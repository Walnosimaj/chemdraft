import {
  CdxmlImportedStylePresetId, DocumentStylePreset, cdxmlImportedStylePresetId, NativeStylePresets, nativeDrawingStyleFromObjectStyle, nativeTextStyleFromObjectStyle, stylePresetToObjectStyle,
  type ChemDraftStylePreset, type NativeDrawingStyle, type NativeTextStyle
} from "@chemdraft/chem-core";
import { cdxmlFontEntryTooLong, indexCdxmlFonts, lookupCdxmlFont, type CdxmlFont } from "./cdxmlFontIndex";
import { cdxmlLimits } from "./cdxmlLimits";
import { childElements, parseCdxml, xmlRootElement, type XmlElementView } from "./cdxmlXml";

/** The document-level drawing settings a CDXML file carries on its root `<CDXML>` element, in
 *  CDXML's own units: points, a percent of bond length for `bondSpacingPercent`, degrees for
 *  `chainAngleDegrees`. A field is absent when the reference file did not set it. */
export interface CdxmlDocumentStyle {
  bondLengthPt?: number;
  lineWidthPt?: number;
  boldWidthPt?: number;
  hashSpacingPt?: number;
  marginWidthPt?: number;
  bondSpacingPercent?: number;
  chainAngleDegrees?: number;
  labelFontName?: string;
  labelSizePt?: number;
  /** CDXML face bits: 1 bold, 2 italic, 4 underline, 8 outline, 16 shadow, 32 subscript,
   *  64 superscript; 96 is the "formula" face that subscripts counts in labels such as CH3. */
  labelFace?: number;
  captionFontName?: string;
  captionSizePt?: number;
  captionFace?: number;
}

export interface CdxmlDocumentStyleReadResult {
  style: CdxmlDocumentStyle;
  /** Structure-drawing attributes the reference did not set, so ChemDraft's own values stay in
   *  force. Caption attributes are carried when present but never reported: structures have none. */
  missing: string[];
}

type NumericStyleField = Exclude<keyof CdxmlDocumentStyle, "labelFontName" | "captionFontName">;

/** Each numeric setting, its CDXML attribute, and the range a real drawing style falls inside.
 *  A value outside the range is refused rather than clamped: it means the file is not a style
 *  reference, and a silently clamped style would export a drawing nobody asked for. */
const numericAttributes: readonly {
  field: NumericStyleField; attribute: string; min: number; max: number; integer?: true; caption?: true;
}[] = [
  { field: "bondLengthPt", attribute: "BondLength", min: 1, max: 200 },
  { field: "lineWidthPt", attribute: "LineWidth", min: 0.05, max: 20 },
  { field: "boldWidthPt", attribute: "BoldWidth", min: 0.05, max: 40 },
  { field: "hashSpacingPt", attribute: "HashSpacing", min: 0.1, max: 50 },
  { field: "marginWidthPt", attribute: "MarginWidth", min: 0, max: 50 },
  { field: "bondSpacingPercent", attribute: "BondSpacing", min: 1, max: 100 },
  { field: "chainAngleDegrees", attribute: "ChainAngle", min: 1, max: 179 },
  { field: "labelSizePt", attribute: "LabelSize", min: 1, max: 144 },
  { field: "labelFace", attribute: "LabelFace", min: 0, max: 255, integer: true },
  { field: "captionSizePt", attribute: "CaptionSize", min: 1, max: 144, caption: true },
  { field: "captionFace", attribute: "CaptionFace", min: 0, max: 255, integer: true, caption: true }
];

// Font names land in CDXML attributes and in the SVG/CSS font stack, so only plain names pass:
// letters and digits in any script (a Japanese font such as 游ゴシック, a fullwidth ＭＳ Ｐゴシック),
// combining marks, the ASCII space, and `.`, `_` and `-`. Everything else is refused: control and
// format characters (bidi overrides, zero-width joiners), other spaces, the comma that would split
// the CSS font stack, `;`, `{`, `}`, `\` and quotes that would end or escape a CSS value, and the
// `<`, `>` and `&` of markup. The writer escapes XML attributes anyway; this keeps the CSS side safe.
const safeFontName = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._-]{0,63}$/u;

/** Read the drawing settings from a CDXML file's root element and font table. Throws with the
 *  offending attribute named when the file is not CDXML or a value is not a usable style. */
export function readCdxmlDocumentStyle(contents: string): CdxmlDocumentStyleReadResult {
  let root: XmlElementView | undefined;
  try {
    root = xmlRootElement(parseCdxml(contents));
  } catch (error) {
    throw new Error(`The style reference is not well-formed XML: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (root?.name !== "CDXML") {
    throw new Error("The style reference is not CDXML: it has no top-level <CDXML> element.");
  }

  const style: CdxmlDocumentStyle = {};
  const missing: string[] = [];
  for (const { field, attribute, min, max, integer, caption } of numericAttributes) {
    const raw = root.attributes[attribute];
    if (typeof raw !== "string" || raw.trim() === "") {
      if (!caption) missing.push(attribute);
      continue;
    }
    const value = Number(raw);
    if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
      throw new Error(`The style reference's ${attribute}="${raw}" is not a usable value (expected ${integer ? "an integer" : "a number"} from ${min} to ${max}).`);
    }
    style[field] = value;
  }

  const fonts = fontTable(root);
  const labelFont = fontNameFor(root.attributes.LabelFont, fonts, "LabelFont");
  if (labelFont === undefined) missing.push("LabelFont");
  else style.labelFontName = labelFont;
  const captionFont = fontNameFor(root.attributes.CaptionFont, fonts, "CaptionFont");
  if (captionFont !== undefined) style.captionFontName = captionFont;

  return { style, missing };
}

const cssPxPerPoint = 96 / 72;

/** The native drawing-style fields a CDXML style sets. CDXML points become CSS pixels at the
 *  same 72/96 ratio the CDXML writer uses, so exporting the styled molecule writes these exact
 *  point values back out. */
export function nativeDrawingStyleFromCdxmlStyle(style: CdxmlDocumentStyle): Partial<NativeDrawingStyle> {
  const patch: Partial<NativeDrawingStyle> = {};
  const px = (points: number) => roundStyleNumber(points * cssPxPerPoint);
  if (style.bondLengthPt !== undefined) patch.bondLengthPx = px(style.bondLengthPt);
  if (style.lineWidthPt !== undefined) patch.bondStrokeWidthPx = px(style.lineWidthPt);
  if (style.boldWidthPt !== undefined) patch.bondBoldWidthPx = px(style.boldWidthPt);
  if (style.hashSpacingPt !== undefined) patch.bondHashSpacingPx = px(style.hashSpacingPt);
  if (style.marginWidthPt !== undefined) Object.assign(patch, nativeBondMarginStyleFromCdxmlMarginWidth(style.marginWidthPt));
  if (style.chainAngleDegrees !== undefined) patch.chainAngleDegrees = style.chainAngleDegrees;
  if (style.bondSpacingPercent !== undefined) {
    // Percent mode, or nativeMultipleBondGapPx keeps the absolute gap and ignores the percent.
    patch.bondSpacingMode = "percent";
    patch.bondSpacingPercent = style.bondSpacingPercent;
    if (style.bondLengthPt !== undefined) {
      patch.multipleBondGapPx = roundStyleNumber(px(style.bondLengthPt) * style.bondSpacingPercent / 100);
    }
  }
  if (style.labelFontName !== undefined) patch.atomLabelFontFamily = fontStack(style.labelFontName);
  if (style.labelSizePt !== undefined) patch.atomLabelFontSizePx = px(style.labelSizePt);
  if (style.labelFace !== undefined) {
    patch.atomLabelFontWeight = (style.labelFace & 1) !== 0 ? 700 : 400;
    patch.atomLabelFontStyle = (style.labelFace & 2) !== 0 ? "italic" : "normal";
  }
  return patch;
}

/** CDXML's `MarginWidth` (points) as native style: the bond margin, and the same value as the label's bond
 *  clearance. The gap a bond end keeps from a label is the larger of the two (each capped at 0.2 em,
 *  `atomLabelBondGapPx`), so a margin set without its clearance would leave the base style's clearance in
 *  force and the file's margin unseen; presets with their own margin store it as their clearance the same way. */
export function nativeBondMarginStyleFromCdxmlMarginWidth(
  marginWidthPt: number
): Pick<NativeDrawingStyle, "bondMarginWidthPx" | "atomLabelBondClearancePx"> {
  const px = roundStyleNumber(marginWidthPt * cssPxPerPoint);
  return { bondMarginWidthPx: px, atomLabelBondClearancePx: px };
}

/** A CDXML `MarginWidth` attribute in points, when it is a usable margin (the range `readCdxmlDocumentStyle`
 *  accepts); undefined when absent or unusable. */
export function cdxmlMarginWidthAttributePt(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === "") return undefined;
  const value = Number(raw);
  const { min, max } = numericAttributes.find(entry => entry.attribute === "MarginWidth")!;
  return Number.isFinite(value) && value >= min && value <= max ? value : undefined;
}

/**
 * The `MarginWidth` a molecule's own style states, for its `<fragment>`: its bond margin (`bondMarginWidthPx`, which
 * import sets from the file's MarginWidth, `nativeBondMarginStyleFromCdxmlMarginWidth`) in points, written to four
 * decimals as every CDXML number is, which recovers the value read (the import rounds pixels to four decimals, under
 * 0.00005 pt). Undefined where the style states none, or one that is not a usable margin
 * (`cdxmlMarginWidthAttributePt`).
 */
export function cdxmlMarginWidthFromMoleculeStyle(style: Readonly<Record<string, unknown>>): string | undefined {
  const px = style.bondMarginWidthPx;
  if (typeof px !== "number" || !Number.isFinite(px)) return undefined;
  const written = formatPoints(px / cssPxPerPoint);
  return cdxmlMarginWidthAttributePt(written) === undefined ? undefined : written;
}

/**
 * The CDXML root settings that state a document's own drawing style (`document.styles.drawing`, which opening a file
 * or choosing a preset for the document stores), so a file exported without the embedded native document reopens in
 * the same style (`readCdxmlOpenedDocumentStyle`). Undefined when the document states no drawing style: it then
 * exports as it did before. Lengths are written in points at the 72/96 ratio the import reads them with; a value
 * outside the range the reader accepts, or a label font that is not a plain font name, is left out. The label face
 * is the formula face (96, counts subscripted, as ChemDraft draws them) with the style's bold and italic bits.
 */
export function cdxmlDocumentStyleFromNativeDrawing(drawingInput: unknown): CdxmlDocumentStyle | undefined {
  if (drawingInput === null || typeof drawingInput !== "object" || Array.isArray(drawingInput)) return undefined;
  const drawing = nativeDrawingStyleFromObjectStyle(drawingInput as Record<string, unknown>);
  const points = (px: number) => px / cssPxPerPoint;
  const gapPercent = drawing.bondSpacingMode === "percent"
    ? drawing.bondSpacingPercent : drawing.multipleBondGapPx / drawing.bondLengthPx * 100;
  const candidate: Record<NumericStyleField, number | undefined> = {
    bondLengthPt: points(drawing.bondLengthPx),
    lineWidthPt: points(drawing.bondStrokeWidthPx),
    boldWidthPt: points(drawing.bondBoldWidthPx),
    hashSpacingPt: points(drawing.bondHashSpacingPx),
    marginWidthPt: points(drawing.bondMarginWidthPx),
    bondSpacingPercent: gapPercent,
    chainAngleDegrees: drawing.chainAngleDegrees,
    labelSizePt: points(drawing.atomLabelFontSizePx),
    labelFace: 96 | (drawing.atomLabelFontWeight >= 600 ? 1 : 0) | (drawing.atomLabelFontStyle === "italic" ? 2 : 0),
    captionSizePt: undefined,
    captionFace: undefined
  };
  const style: CdxmlDocumentStyle = {};
  for (const { field, min, max, integer } of numericAttributes) {
    const value = candidate[field];
    if (value === undefined) continue;
    const written = Number(formatPoints(value));
    if (Number.isFinite(written) && written >= min && written <= max && (!integer || Number.isInteger(written))) style[field] = written;
  }
  // The stack's first family is the font the style asks for; a generic family (sans-serif) names no font.
  const labelFont = drawing.atomLabelFontFamily.split(",")[0]?.trim().replace(/^(['"])(.*)\1$/, "$2");
  if (labelFont !== undefined && safeFontName.test(labelFont) && !cssKeywordFontNames.has(labelFont.toLowerCase())) {
    style.labelFontName = labelFont;
  }
  return style.bondLengthPt === undefined ? undefined : style;
}

/**
 * The drawing style a reader of a file whose root states `style` gives a structure (`readCdxmlOpenedDocumentStyle`,
 * as opening the file applies it), with `fragmentMarginWidthPt` when its fragment states its own margin. Undefined
 * when the root states no style a reader applies. Used to name, on export, the structures whose look a reader of the
 * root's settings would change (#655 b round 23): per-structure styles are not written on fragments.
 */
export function cdxmlReopenedMoleculeStyle(style: CdxmlDocumentStyle, fragmentMarginWidthPt?: number): Record<string, unknown> | undefined {
  const attributes: Record<string, string> = { ...cdxmlDocumentStyleHeader(style, () => undefined).attributes };
  if (style.labelFontName !== undefined) attributes.LabelFont = "1";
  const fonts = new Map<string | undefined, CdxmlFont>(style.labelFontName === undefined ? [] : [["1", { id: "1", name: style.labelFontName }]]);
  const opened = readCdxmlOpenedDocumentStyle(attributes, fonts, "CDXML", []);
  if (!opened) return undefined;
  return {
    ...opened.moleculeStyle,
    ...(fragmentMarginWidthPt !== undefined && fragmentMarginWidthPt !== opened.rootMarginWidthPt
      ? nativeBondMarginStyleFromCdxmlMarginWidth(fragmentMarginWidthPt) : {})
  };
}

/** The CDXML root settings `cdxmlDocumentStyleFromNativeDrawing` writes, in writing order: the only ones a reader of
 *  the file takes from the root, so the only ones `sameCdxmlDrawingStyle` compares. */
const rootWrittenStyleFields = [
  "bondLengthPt", "lineWidthPt", "boldWidthPt", "hashSpacingPt", "marginWidthPt", "bondSpacingPercent", "chainAngleDegrees",
  "labelFontName", "labelSizePt", "labelFace"
] as const satisfies readonly (keyof CdxmlDocumentStyle)[];

/**
 * Whether two structure styles state the same CDXML root settings (`cdxmlDocumentStyleFromNativeDrawing`): bond
 * length, line, bold and hash widths, margin, bond spacing, chain angle, and label font, size and face. Numbers agree
 * within 0.001 (points, percent or degrees), the precision a CDXML round trip of four-decimal points keeps. Colours,
 * display indicators, effects and other settings the root does not state are not compared (#655 b round 24): the
 * file does not carry them on the root, so they are not what a reader of the root's settings would change.
 */
export function sameCdxmlDrawingStyle(left: Record<string, unknown>, right: Record<string, unknown>): boolean {
  const a = cdxmlDocumentStyleFromNativeDrawing(left) ?? {};
  const b = cdxmlDocumentStyleFromNativeDrawing(right) ?? {};
  return rootWrittenStyleFields.every((field) => {
    const [x, y] = [a[field], b[field]];
    if (typeof x === "number" && typeof y === "number") return Math.abs(x - y) <= 1e-3;
    return x === y;
  });
}

/** The fonts a CDXML style names, once each: the writer registers them in its one `<fonttable>`. */
export function cdxmlDocumentStyleFontNames(style: CdxmlDocumentStyle): string[] {
  return [...new Set([style.labelFontName, style.captionFontName].filter((name): name is string => name !== undefined))];
}

/** Root-element attributes that declare a CDXML style, for the writer, in writing order. The file
 *  has one font table, so `fontId` gives the id that table holds for a font name; a font it has no
 *  id for (the table is full) is left out rather than pointing at a font the file does not list. */
export function cdxmlDocumentStyleHeader(
  style: CdxmlDocumentStyle,
  fontId: (name: string) => string | undefined
): { attributes: Record<string, string> } {
  const attributes: Record<string, string> = {};
  const number = (attribute: string, value: number | undefined) => {
    if (value !== undefined) attributes[attribute] = formatPoints(value);
  };
  const font = (attribute: string, name: string | undefined) => {
    const id = name === undefined ? undefined : fontId(name);
    if (id !== undefined) attributes[attribute] = id;
  };
  font("LabelFont", style.labelFontName);
  number("LabelSize", style.labelSizePt);
  number("LabelFace", style.labelFace);
  font("CaptionFont", style.captionFontName);
  number("CaptionSize", style.captionSizePt);
  number("CaptionFace", style.captionFace);
  number("HashSpacing", style.hashSpacingPt);
  number("MarginWidth", style.marginWidthPt);
  number("LineWidth", style.lineWidthPt);
  number("BoldWidth", style.boldWidthPt);
  number("BondLength", style.bondLengthPt);
  number("BondSpacing", style.bondSpacingPercent);
  number("ChainAngle", style.chainAngleDegrees);
  return { attributes };
}

/** The structure-drawing attributes of a CDXML root, the ones opening a file applies as the document's style. */
const openedDrawingAttributes = [
  "BondLength", "LineWidth", "BoldWidth", "HashSpacing", "MarginWidth", "BondSpacing", "ChainAngle", "LabelFont", "LabelSize", "LabelFace"
] as const;

/** `stylePresetId` of a document style a file states that matches no core preset, stated over Document style. Stated
 *  over ACS 1996 or RSC journal (the file's bond length is theirs), it is `cdxmlImportedStylePresetId` of that preset,
 *  and is drawn by that preset's rules. */
export const CdxmlOpenedDocumentStylePresetId = CdxmlImportedStylePresetId;

/**
 * How near a file's stated setting must be to a core preset's for the file to open in that preset. Lengths
 * (bond length, line, bold and hash widths, margin, label size) compare in points, within the larger of
 * `lengthPt` and `lengthRelative` of the preset's value: CDXML writes four decimals, and a file saved by
 * another program rounds 2.1333 px or 14.4 pt to its own precision. Bond spacing compares in percent of bond
 * length, chain angle in degrees. A label font matches when it is one of the preset's font-stack names; a label
 * face when its bold and italic bits are the preset's weight and slant.
 */
export const cdxmlPresetMatchTolerance = { lengthPt: 0.01, lengthRelative: 0.005, bondSpacingPercent: 0.5, chainAngleDegrees: 0.5 } as const;

/** The core presets a file can open in, in the order a tie is decided: those with an art effect never match. A
 *  listed id no core preset has is skipped, so a renamed preset narrows matching instead of breaking every open. */
const openablePresets: readonly ChemDraftStylePreset[] = ["chemdraft.acs1996", "chemdraft.rscjournal", "chemdraft.document", "chemdraft.synthetic"]
  .flatMap(id => NativeStylePresets.filter(preset => preset.id === id));

/** What opening a CDXML or CDX file takes from the drawing settings on its root element. */
export interface CdxmlOpenedDocumentStyle {
  /** The core preset the file's stated settings all match (`cdxmlPresetMatchTolerance`), when one does. */
  presetId?: string;
  /** The style each structure takes, as choosing the preset writes it (`stylePresetToObjectStyle`). */
  moleculeStyle: Record<string, unknown>;
  /** The document's drawing and text defaults, as choosing the preset for the document stores them. */
  drawing: NativeDrawingStyle;
  text: NativeTextStyle;
  /** The root's MarginWidth (points) the molecule style carries; a page, group or fragment stating another keeps its own. */
  rootMarginWidthPt?: number;
}

/**
 * The document style a file's root drawing settings give it, read leniently: a value that is not a usable
 * setting is named in a warning and left out, and the rest still apply. A file whose stated settings all match a
 * core preset (`cdxmlPresetMatchTolerance`) opens in that preset exactly, as choosing it would style the
 * drawing; otherwise its stated values apply over the preset with its bond length (Document style when none
 * has it), under `cdxmlImportedStylePresetId` of that base preset, whose drawing rules it follows. Undefined when
 * the file states no BondLength, the scale every other setting is drawn at: the file then opens as it did before files' settings were read, and a
 * warning names any drawing setting it stated that was not applied. Coordinates are never touched here.
 */
export function readCdxmlOpenedDocumentStyle(
  attributes: Readonly<Record<string, string>>,
  fontsById: ReadonlyMap<string | undefined, CdxmlFont>,
  sourceFormat: "CDXML" | "CDX",
  warnings: { code: string; message: string }[]
): CdxmlOpenedDocumentStyle | undefined {
  const style: CdxmlDocumentStyle = {};
  for (const { field, attribute, min, max, integer } of numericAttributes) {
    const raw = attributes[attribute];
    if (typeof raw !== "string" || raw.trim() === "") continue;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
      // The importer already names an unusable root MarginWidth (`inheritedCdxmlMarginWidthPt`).
      if (attribute !== "MarginWidth") {
        warnings.push({ code: "cdxml.document_style_value_invalid",
          message: `${sourceFormat} document setting ${attribute}="${raw}" is not usable (expected ${integer ? "an integer" : "a number"} from ${min} to ${max}); it was not applied to the document's drawing style.` });
      }
      continue;
    }
    style[field] = value;
  }
  for (const [attribute, field] of [["LabelFont", "labelFontName"], ["CaptionFont", "captionFontName"]] as const) {
    const id = attributes[attribute];
    if (id === undefined) continue;
    const name = lookupCdxmlFont(fontsById, id)?.name;
    if (name !== undefined && safeFontName.test(name)) style[field] = name;
    else {
      warnings.push({ code: "cdxml.document_style_value_invalid",
        message: `${sourceFormat} document setting ${attribute}="${id}" ${name === undefined ? "names no usable font in the font table" : "names a font that is not a plain font name"}; it was not applied to the document's drawing style.` });
    }
  }
  if (style.bondLengthPt === undefined) {
    const stated = openedDrawingAttributes.filter(attribute => attributes[attribute] !== undefined && attribute !== "MarginWidth");
    if (stated.length) {
      warnings.push({ code: "cdxml.document_style_without_bond_length",
        message: `${sourceFormat} document states ${stated.join(", ")} but no usable BondLength, so its drawing settings were not applied as the document's style.` });
    }
    return undefined;
  }
  const matched = openablePresets.find(preset => cdxmlStyleMatchesPreset(style, preset));
  const scaleBase = openablePresets.find(preset => pointsMatch(style.bondLengthPt, preset.drawing.bondLengthPx)) ?? DocumentStylePreset;
  const preset: ChemDraftStylePreset = matched ?? { id: cdxmlImportedStylePresetId(scaleBase.id), name: "Opened file's style", source: "imported",
    sourceFormat, drawing: openedCustomDrawing(style, scaleBase) };
  const drawing = nativeDrawingStyleFromObjectStyle({ ...preset.drawing });
  // Text takes the label font, as choosing a preset gives it, unless the file's caption settings differ from it.
  const captionPx = style.captionSizePt === undefined || pointsMatch(style.captionSizePt, drawing.atomLabelFontSizePx)
    ? undefined : roundStyleNumber(style.captionSizePt * cssPxPerPoint);
  const captionFontIsLabelFont = style.captionFontName !== undefined && fontFamilyNames(drawing.atomLabelFontFamily)
    .includes(style.captionFontName.toLowerCase());
  const text = nativeTextStyleFromObjectStyle({
    fontFamily: style.captionFontName === undefined || captionFontIsLabelFont ? drawing.atomLabelFontFamily : fontStack(style.captionFontName),
    fontSizePx: captionPx ?? drawing.atomLabelFontSizePx,
    fontWeight: style.captionFace === undefined ? drawing.atomLabelFontWeight : (style.captionFace & 1) !== 0 ? 700 : 400,
    ...(style.captionFace === undefined ? {} : { fontStyle: (style.captionFace & 2) !== 0 ? "italic" : "normal" })
  });
  return {
    ...(matched ? { presetId: matched.id } : {}),
    moleculeStyle: stylePresetToObjectStyle(preset),
    drawing,
    text,
    ...(style.marginWidthPt !== undefined ? { rootMarginWidthPt: style.marginWidthPt } : {})
  };
}

/** The base preset's drawing with the file's stated settings over it. A stated setting that is the base's
 *  (`cdxmlStyleMatchesPreset`, field by field) keeps the base's exact value, as choosing the preset would. */
function openedCustomDrawing(style: CdxmlDocumentStyle, base: ChemDraftStylePreset): NativeDrawingStyle {
  const differing: CdxmlDocumentStyle = {};
  for (const [field, value] of Object.entries(style) as [keyof CdxmlDocumentStyle, never][]) {
    if (field === "bondLengthPt") continue;
    if (!cdxmlStyleMatchesPreset({ bondLengthPt: base.drawing.bondLengthPx / cssPxPerPoint, [field]: value }, base)) {
      differing[field] = value;
    }
  }
  if (!pointsMatch(style.bondLengthPt, base.drawing.bondLengthPx)) differing.bondLengthPt = style.bondLengthPt;
  const drawing = nativeDrawingStyleFromObjectStyle({ ...base.drawing, ...nativeDrawingStyleFromCdxmlStyle(differing),
    stylePresetId: cdxmlImportedStylePresetId(base.id) });
  // Percent spacing is the gap; keep the stored absolute gap equal to it, as the presets do.
  if (drawing.bondSpacingMode === "percent" && (differing.bondLengthPt !== undefined || differing.bondSpacingPercent !== undefined)) {
    drawing.multipleBondGapPx = roundStyleNumber(drawing.bondLengthPx * drawing.bondSpacingPercent / 100);
  }
  return drawing;
}

/** The lower-case font names of a CSS font stack, quotes removed. */
function fontFamilyNames(stack: string): string[] {
  return stack.split(",").map(name => name.trim().replace(/^['"]|['"]$/g, "").toLowerCase());
}

function pointsMatch(statedPt: number | undefined, presetPx: number): boolean {
  if (statedPt === undefined) return false;
  const presetPt = presetPx / cssPxPerPoint;
  return Math.abs(statedPt - presetPt)
    <= Math.max(cdxmlPresetMatchTolerance.lengthPt, cdxmlPresetMatchTolerance.lengthRelative * presetPt) + 1e-9;
}

/** Whether every setting the file states is the preset's, within `cdxmlPresetMatchTolerance`. */
export function cdxmlStyleMatchesPreset(style: CdxmlDocumentStyle, preset: ChemDraftStylePreset): boolean {
  const drawing = preset.drawing;
  if (drawing.visualEffects?.length || style.bondLengthPt === undefined) return false;
  const lengths: [number | undefined, number][] = [
    [style.bondLengthPt, drawing.bondLengthPx], [style.lineWidthPt, drawing.bondStrokeWidthPx],
    [style.boldWidthPt, drawing.bondBoldWidthPx], [style.hashSpacingPt, drawing.bondHashSpacingPx],
    [style.marginWidthPt, drawing.bondMarginWidthPx], [style.labelSizePt, drawing.atomLabelFontSizePx]
  ];
  if (lengths.some(([stated, presetPx]) => stated !== undefined && !pointsMatch(stated, presetPx))) return false;
  if (style.bondSpacingPercent !== undefined) {
    const presetPercent = drawing.bondSpacingMode === "percent" ? drawing.bondSpacingPercent : drawing.multipleBondGapPx / drawing.bondLengthPx * 100;
    if (Math.abs(style.bondSpacingPercent - presetPercent) > cdxmlPresetMatchTolerance.bondSpacingPercent) return false;
  }
  if (style.chainAngleDegrees !== undefined
    && Math.abs(style.chainAngleDegrees - drawing.chainAngleDegrees) > cdxmlPresetMatchTolerance.chainAngleDegrees) return false;
  if (style.labelFontName !== undefined) {
    if (!fontFamilyNames(drawing.atomLabelFontFamily).includes(style.labelFontName.toLowerCase())) return false;
  }
  if (style.labelFace !== undefined) {
    if (((style.labelFace & 1) !== 0) !== (drawing.atomLabelFontWeight >= 600)) return false;
    if (((style.labelFace & 2) !== 0) !== (drawing.atomLabelFontStyle === "italic")) return false;
  }
  return true;
}

function fontTable(root: XmlElementView): ReadonlyMap<string | undefined, CdxmlFont> {
  const fonts = childElements(root, "fonttable").flatMap(table => childElements(table, "font").map(font => font.attributes));
  if (fonts.length > cdxmlLimits.fontTable) {
    throw new Error(`The style reference exceeds the CDXML import limit of ${cdxmlLimits.fontTable} font entries.`);
  }
  return indexCdxmlFonts(fonts, font => font.id);
}

function fontNameFor(id: string | undefined, fonts: ReadonlyMap<string | undefined, CdxmlFont>, attribute: string): string | undefined {
  if (id === undefined) return undefined;
  const font = lookupCdxmlFont(fonts, id);
  const name = font?.name;
  if (name === undefined) {
    throw new Error(`The style reference's ${attribute}="${id}" names no font in its <fonttable>.`);
  }
  if (!safeFontName.test(name)) {
    throw new Error(`The style reference's ${attribute} font name "${name}" is not a plain font name.`);
  }
  if (font && cdxmlFontEntryTooLong(font)) {
    throw new Error(`The style reference's ${attribute} font entry exceeds the CDXML import size limit.`);
  }
  return name;
}

// A word CSS accepts in an unquoted font family: a letter or underscore, then letters, marks,
// digits, `_` or `-`.
const plainCssFamilyWord = /^[\p{L}_][\p{L}\p{M}\p{N}_-]*$/u;

const cssKeywordFontNames = new Set([
  "inherit", "initial", "unset", "revert", "revert-layer", "revert-rule", "default",
  "serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui",
  "ui-serif", "ui-sans-serif", "ui-monospace", "ui-rounded", "math", "emoji", "fangsong"
]);

const cssReservedFontWords = new Set(["inherit", "initial", "unset", "revert", "revert-layer", "revert-rule", "default"]);

function fontStack(name: string): string {
  const fallbacks = ["Arial", "Helvetica", "sans-serif"].filter((fallback) => fallback.toLowerCase() !== name.toLowerCase());
  // A whole name that is a CSS-wide or generic-family keyword, any name with a CSS-wide or default
  // word, or a name with a word CSS cannot take unquoted ("3270 Narrow", "Roman 10.5", or an empty
  // word from two spaces in a row) is quoted; otherwise a browser drops the declaration or selects
  // a generic family. A generic-family word inside a longer name does not require quoting. The name
  // passed safeFontName, which refuses quotes and backslashes, so nothing needs escaping.
  const words = name.split(" ");
  const plain = !cssKeywordFontNames.has(name.toLowerCase())
    && !words.some((word) => cssReservedFontWords.has(word.toLowerCase()))
    && words.every((word) => plainCssFamilyWord.test(word));
  return [plain ? name : `'${name}'`, ...fallbacks].join(", ");
}

function formatPoints(value: number): string {
  return String(Number(value.toFixed(4)));
}

function roundStyleNumber(value: number): number {
  return Number(value.toFixed(4));
}
