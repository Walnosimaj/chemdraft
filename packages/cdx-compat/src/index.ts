import { XMLParser } from "fast-xml-parser";
import {
  ChemDraftDocumentSchema,
  DocumentSchemaVersion,
  atomIgnoresStatedHydrogenCount,
  atomicNumberForElementSymbol,
  bracketPairs,
  bracketPairSemantics,
  bracketUsageSemantics,
  importedBracketUsage,
  createEmptyDocument,
  DefaultNativeTextStyle,
  readSerializedDocument,
  drawnLabelBondSide,
  isDativeBond,
  isEngineDocument,
  moleculeRadicalCount,
  moleculeToMolfileV3000,
  nativeTextStyleFromObjectStyle,
  parseDocument,
  prepareNativeDocumentForSerializationWithWarnings,
  resolveRepeatUnitAtomMembership,
  withBracketChemistryWarnings,
  type Anchor,
  type ArrowObject,
  type BondRef,
  type BracketObject,
  type RepeatUnitAtomMembership,
  type CdxmlBracketAtomSnapshot,
  type ChemDraftDocument,
  type CompatibilityWarning,
  type CrossingOverride,
  type DocumentObject,
  type GroupObject,
  type DocumentPage,
  type ElectronMarkObject,
  type GraphicMarker,
  type GraphicObject,
  type GraphicPathNode,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject,
  type NativeDocumentReadResult,
  type Point,
  type ReactionObject,
  type TextObject,
  type TableObject,
  type UnknownCompatibilityObject,
  statedHydrogenCountNotCountedText
} from "@chemdraft/chem-core";
import { importedRingDoubleBondPlacements, measureTextRun, nativeChargeMarkSizePx, offsetDoubleBondSideTowardPoint, planTableLayout,
  textObjectSpansForRendering, transformPointForObject } from "@chemdraft/layout-engine";
import { bondedElementLabelMeaning, isGenericAtomLabel } from "@chemdraft/template-library";
import { planMoleculeAtomLabels } from "@chemdraft/layout-engine";
import { atomDerivedHydrogenCount, nativeBondOrderResolution, nativeElementFromAtomLabel, nativeTypedLabelIsAcylium } from "@chemdraft/layout-engine";
import { sha256Hex, utf8Bytes, utf8String } from "./sha256";
import { PROPS } from "./cdxTags";
import { canonicalReactionStepAtomMap, reactionStepAtomMapAttributes, resolveReactionStepAtomMaps } from "./reactionAtomMaps";
export {
  describeDroppedAtomMapEdges, reactionStepAtomMapAttributes, reactionStepAttributes, resolveReactionStepAtomMaps,
  type DroppedReactionStepAtomMapEdge, type ReactionStepAtomMapAttribute, type ReactionStepAtomMapEdge,
  type ReactionStepAtomMapResolution, type ReactionStepAtomRef
} from "./reactionAtomMaps";
import { cdxmlLimits } from "./cdxmlLimits";
import {
  EMBEDDED_PICTURE_DATA_MARKER, embeddedPictureCheckBudget, embeddedPictureSourceText, readEmbeddedPicture, type EmbeddedPicture,
  type EmbeddedPictureCheckBudget, type EmbeddedPictureSource
} from "./embeddedPictures";
export {
  EMBEDDED_PICTURE_CHECK_BUDGET_BYTES, EMBEDDED_PICTURE_DATA_MARKER, MAX_EMBEDDED_JPEG_PICTURE_CHARS, type EmbeddedPictureSource
} from "./embeddedPictures";
import { addImportedRadicalMarks } from "./importedRadicalMarks";
import { atomObjectTagTextWarnings } from "./cdxmlAtomObjectTags";
import { cdataContent, ChemDraftObjectTagPrefix, textContent } from "./cdxmlText";
import { isStandardAtomRadicalMark, standardRadicalMarkPageIndex, type StandardRadicalMarkPageIndex } from "./standardRadicalMarks";
import { equalPrintMargins, fitPageSetup, importPageSetup, pagePrintMargins, type VisiblePageSetup } from "./pageSetup";
import {
  CDX_NATIVE_ENVELOPE_ATTRIBUTE,
  cdxBracketUsageName,
  cdxElementFromOrderedTree,
  cdxElementToCdxml,
  hex,
  isValidLongTagValue,
  readCdx,
  writeCdx,
  type CdxElement
} from "./cdxBinary";
import { abbreviationExpansionIssue, cdxmlAtomChemistry, cdxmlAtomNativeState, cdxmlConnectionPointDeclaresAtom, cdxmlNodeIsIsotopicElement, restoreCdxmlAbbreviations } from "./abbreviations";
import { cdxmlElementReading, cdxmlElementTextReading, cdxmlNodeLabelRead, cdxmlNodeOwnLabelText, cdxmlNodeTypeIsLabel, cdxmlTextShowsElement, elementFromCdxmlAtom, isCdxmlConnectionPoint, type CdxmlImportedElementAtom } from "./cdxmlNodeReading";
import { cdxmlToCssPx, cssPxToCdxml, formatNumber, formatPoint } from "./coordinates";
import { BIOSHAPE_POSITION_PAIRS, BIOSHAPE_POSITION_TRIPLES, bioshapeChildrenForExport, bioshapeDrawingBudget, type BioshapeDrawingBudget, bioshapeDrawingFits, bioshapeDrawingLimitWarning, bioshapePaint, type BioshapePaint, bioshapeDrawnWarning, bioshapeFrame, bioshapeImportWarning, bioshapeNodesFollowFrame, bioshapeParameterWarning, bioshapePathNodes, bioshapePlacement, type BioshapePlacement, bioshapeType, bioshapeTypeFitsCdx, normalizeBioshapeColor, normalizeBioshapeRotation, shiftBioshapeAttributes, storedBioshapeFrame, storedBioshapeNodes } from "./bioshapes";
import {
  CDXML_FONT_NAME_LIMIT, CDXML_FONT_ENTRY_LIMIT, cdxmlFontEntryChars, cdxmlFontEntryTooLong,
  countCdxmlFontEntries, indexCdxmlFonts, lookupCdxmlFont, trackCdxmlFontTable, type CdxmlFont
} from "./cdxmlFontIndex";
import {
  cdxmlDocumentStyleFontNames, cdxmlDocumentStyleFromNativeDrawing, cdxmlDocumentStyleHeader, cdxmlMarginWidthAttributePt,
  cdxmlMarginWidthFromMoleculeStyle, cdxmlReopenedMoleculeStyle, nativeBondMarginStyleFromCdxmlMarginWidth, readCdxmlOpenedDocumentStyle,
  sameCdxmlDrawingStyle, type CdxmlDocumentStyle, type CdxmlOpenedDocumentStyle
} from "./documentStyle";
import { cdxmlNodeLabelAnchorOffsetPt, cdxmlNodeLabelIsBareElement, type CdxmlNodeLabelRun } from "./cdxmlNodeLabelAnchor";
import {
  childElements, elementView, parseCdxml, stripByteOrderMark, xmlRootElement,
  type OrderedXmlNode, type OrderedXmlTree, type XmlElementView
} from "./cdxmlXml";

export {
  CdxmlOpenedDocumentStylePresetId,
  cdxmlDocumentStyleFontNames,
  cdxmlDocumentStyleFromNativeDrawing,
  cdxmlDocumentStyleHeader,
  cdxmlPresetMatchTolerance,
  cdxmlStyleMatchesPreset,
  nativeDrawingStyleFromCdxmlStyle,
  readCdxmlDocumentStyle,
  readCdxmlOpenedDocumentStyle,
  type CdxmlDocumentStyle,
  type CdxmlDocumentStyleReadResult,
  type CdxmlOpenedDocumentStyle
} from "./documentStyle";

export interface CompatibilityConversionWarning {
  code: string;
  message: string;
  sourceObjectId?: string;
  /** Native atoms of `sourceObjectId` the warning is about, when it is about particular atoms. */
  atomIds?: string[];
  /** Native bonds of `sourceObjectId` the warning is about, when it is about particular bonds. */
  bondIds?: string[];
  /** Present for a native forward-reading warning. */
  path?: (string | number)[];
  originalValue?: unknown;
}

export interface CdxmlExportOptions {
  creationProgram?: string;
  /** CDXML saves embed by default; interchange CDX explicitly disables this. */
  embedNativePayload?: boolean;
  /** The commit owner of each electron mark, one mark-id map per page in exported page order. The codec
   * cannot run the commit rule (document-workflow-core depends on this package), so callers hand it in.
   * A lone pair's explicit atom link is written for its owner only when the two agree; in every other
   * case, and without a map, the link is written as stored. */
  electronMarkOwners?: ReadonlyArray<ElectronMarkOwners>;
  /** Document-level drawing settings to declare on the root element. They describe the drawing
   *  for a reader; they do not restyle it, so the caller styles the molecules to match. Without them the
   *  document's own drawing style is declared (`cdxmlDocumentStyleFromNativeDrawing`), when it states one. */
  documentStyle?: CdxmlDocumentStyle;
}

/** One page's commit owners by mark id; `undefined` means the mark has no owner. */
export type ElectronMarkOwners = ReadonlyMap<string, { objectId: string; atomId: string } | undefined>;

export interface CdxmlExportResult {
  contents: string;
  warnings: CompatibilityConversionWarning[];
  /** SHA-256 of the native document the envelope embeds: an identity for what was saved, already
   *  computed for the envelope, so a caller need not hash the megabytes of `contents` again. */
  nativePayloadHash: string;
}

export interface CdxExportOptions extends CdxmlExportOptions {
  /** Save As includes the exact native document; interchange Export omits it. Defaults to false. */
  embedNativePayload?: boolean;
}

export interface CdxExportResult {
  bytes: Uint8Array;
  warnings: CompatibilityConversionWarning[];
}

/** Binary decoding feeds the same CDXML open path, including native-envelope integrity checks. */
export function importCdx(bytes: Uint8Array): ChemDraftOpenResult {
  const warnings: CompatibilityConversionWarning[] = [];
  try {
    const integrity: { visibleBinaryHash?: string } = {};
    const root = readCdx(bytes, true, warnings, integrity);
    const encoded = root.attrs[CDX_NATIVE_ENVELOPE_ATTRIBUTE];
    delete root.attrs[CDX_NATIVE_ENVELOPE_ATTRIBUTE];
    if (encoded !== undefined) {
      try {
        if (!encoded.startsWith("|x|") || (encoded.length - 3) % 2 || !/^[0-9a-f]+$/i.test(encoded.slice(3))) throw new Error("invalid envelope bytes");
        const data = new Uint8Array((encoded.length - 3) / 2);
        for (let k = 0; k < data.length; k++) data[k] = parseInt(encoded.slice(3 + 2 * k, 5 + 2 * k), 16);
        const envelope: unknown = JSON.parse(utf8String(data));
        if (!envelope || typeof envelope !== "object" || !("format" in envelope) || envelope.format !== "org.chemdraft/cdx-envelope.v1" || !("tags" in envelope) || !Array.isArray(envelope.tags)) {
          throw new Error("unrecognized envelope format");
        }
        const page = root.kids.find((child) => child.name === "page");
        if (!page) throw new Error("native envelope has no document page");
        const tags: CdxElement[] = envelope.tags.map((entry: unknown) => {
          if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string" || typeof entry[1] !== "string" || !Object.values(ChemDraftObjectTags).includes(entry[0] as typeof ChemDraftObjectTags[keyof typeof ChemDraftObjectTags])) {
            throw new Error("invalid native envelope tag");
          }
          return { name: "objecttag", attrs: { Name: entry[0], Value: entry[1], TagType: "String", Persistent: "yes" }, kids: [], text: "" };
        });
        const envelopeHashVersion = "visibleHashVersion" in envelope ? envelope.visibleHashVersion : undefined;
        const visibleHashVersion = root.attrs[VisibleHashVersionAttribute];
        const versionMatches = envelopeHashVersion === undefined && visibleHashVersion === undefined
          || envelopeHashVersion === VisibleHashVersion && visibleHashVersion === EncodedVisibleHashVersion;
        if (!("visibleBinaryHash" in envelope) || envelope.visibleBinaryHash !== integrity.visibleBinaryHash || !versionMatches) {
          // Even a change to the legacy text hidden by its UTF-8 copy must defeat native restoration.
          for (const tag of tags) if (tag.attrs.Name === ChemDraftObjectTags.visibleCdxmlHash) tag.attrs.Value = "";
          warnings.push(warning("cdx.native_payload_modified", "CDX import: binary content changed, its integrity hash is missing, or its hash version disagrees with the visible layer; the embedded native document requires conflict review."));
        }
        // Keep the stored XML hash intact: a matching binary hash must also agree with the
        // visible layer recorded beside the native payload. The hashed root version selects
        // exactly one XML canonicalization without rebasing away a real discrepancy.
        page.kids.push(...tags);
      } catch (error) {
        warnings.push(warning("cdx.native_payload_invalid", `CDX import: native envelope could not be decoded: ${errorMessage(error)}`));
      }
    }
    const opened = openChemDraftPayload(cdxElementToCdxml(root), "CDX");
    return { ...opened, warnings: [...warnings, ...opened.warnings] };
  } catch (error) {
    return { source: "external-cdxml", warnings: [...warnings, warning("cdx.invalid_binary", errorMessage(error))] };
  }
}

/** Native → the existing CDXML writer → binary CDX. No separate chemistry conversion. */
export function exportDocumentToCdx(document: ChemDraftDocument, options: CdxExportOptions = {}): CdxExportResult {
  const cdxml = exportCdxml(document, options, options.embedNativePayload === true, "cdx");
  const warnings = [...cdxml.warnings];
  const root = cdxElementFromOrderedTree(parseCdxml(cdxml.contents));
  const checkRepeatCounts = (element: CdxElement) => {
    const text = element.attrs.RepeatCount;
    if (text !== undefined && (!/^\d+$/.test(text.trim()) || !Number.isSafeInteger(Number(text)) || Number(text) <= 0)) {
      throw new Error(`CDX export refused: RepeatCount "${text}" is not a safe positive integer; its original text cannot be preserved in the binary numeric property. Save as CDXML to retain the source data.`);
    }
    element.kids.forEach(checkRepeatCounts);
  };
  checkRepeatCounts(root);
  const tags: [string, string][] = [];
  const strip = (x: CdxElement) => {
    // Start/End have no binary tags. Standard 3D endpoints already carry these coordinates;
    // dropping only equivalent aliases loses nothing and should not report an omission.
    for (const [alias, endpoint] of [["Start", "Tail3D"], ["End", "Head3D"]]) {
      const point = parseCdxmlXyPoint(x.attrs[alias]);
      const standard = parseCdxmlXyPoint(x.attrs[endpoint]);
      if (point && standard && point.x === standard.x && point.y === standard.y) delete x.attrs[alias];
    }
    // Binary Closed is a presence-only flag, so an explicit Closed="no" cannot be written. Without it
    // the import reads the closed bit of CurveType, and an explicitly open curve would reopen closed.
    if (x.name === "curve" && x.attrs.Closed !== undefined && !cdxmlCurveIsClosed(x.attrs)) {
      const curveType = parseInteger(x.attrs.CurveType?.trim());
      if (curveType !== undefined && curveType & CDX_CURVE_TYPE_CLOSED) x.attrs.CurveType = String(curveType & ~CDX_CURVE_TYPE_CLOSED);
    }
    x.kids = x.kids.filter((child) => {
      if (child.name === "objecttag" && child.attrs.Name?.startsWith(ChemDraftObjectTagPrefix)) {
        tags.push([child.attrs.Name, child.attrs.Value]);
        return false;
      }
      strip(child);
      return true;
    });
  };
  strip(root);
  if (!options.embedNativePayload) delete root.attrs[VisibleHashVersionAttribute];
  const visibleBytes = writeCdx(root, warnings);
  if (!options.embedNativePayload) return { bytes: visibleBytes, warnings };
  // Binary encoding normalizes IDs, fixed-point coordinates, styles and table precision. Hash that
  // actual visible layer, so subsequent external edits still take the existing conflict path.
  const normalized = readCdx(visibleBytes);
  const visibleHash = visibleHashForCdxml(cdxElementToCdxml(normalized));
  const visibleBinaryHash = sha256Hex(writeCdx(normalized));
  const envelope = { format: "org.chemdraft/cdx-envelope.v1", visibleHashVersion: VisibleHashVersion, visibleBinaryHash, tags: tags.map(([name, value]) => [name, name === ChemDraftObjectTags.visibleCdxmlHash ? visibleHash : value]) };
  normalized.attrs[CDX_NATIVE_ENVELOPE_ATTRIBUTE] = `|x|${hex(utf8Bytes(JSON.stringify(envelope)))}`;
  return { bytes: writeCdx(normalized, warnings), warnings };
}

export type ChemDraftOpenSource = "native-payload" | "legacy-json" | "external-cdxml";

export interface ChemDraftOpenConflict {
  kind: "visible-layer-modified";
  embeddedDocument: ChemDraftDocument;
  visibleDocument?: ChemDraftDocument;
}

export interface ChemDraftOpenResult {
  document?: ChemDraftDocument;
  source: ChemDraftOpenSource;
  warnings: CompatibilityConversionWarning[];
  conflict?: ChemDraftOpenConflict;
  /** Present when a native payload carries an explicit version envelope. */
  nativeDocumentVersions?: Pick<NativeDocumentReadResult, "formatVersion" | "minAppVersion">;
}

/** The codec version ChemDraft wrote while its 2D CDXML attributes were y-first. Still READ (the
 *  embedded native payload is JSON and unaffected by the visible layer's coordinate order); its
 *  visible layer is transposed back on import. Never written again. */
export const CdxmlEnvelopeCodecVersionV1 = "chemdraft.cdxml.v1";

/** Current codec: spec-order visible layer ("x y" points, "left top right bottom" rectangles). */
export const CdxmlEnvelopeCodecVersion = "chemdraft.cdxml.v2";

const SupportedCdxmlEnvelopeCodecVersions: ReadonlySet<string> = new Set([
  CdxmlEnvelopeCodecVersionV1,
  CdxmlEnvelopeCodecVersion
]);
export { ChemDraftObjectTagPrefix };
export const ChemDraftObjectTags = {
  codecVersion: "org.chemdraft/codec-version",
  schemaVersion: "org.chemdraft/schema-version",
  nativePayloadHash: "org.chemdraft/native-payload-hash",
  visibleCdxmlHash: "org.chemdraft/visible-cdxml-hash",
  nativeDocument: "org.chemdraft/native-document"
} as const;

// User-defined CDX property 0x4345 stores UTF-8 "2", represented by the same opaque CDXML
// root attribute. Unlike payload objecttags / property 0x4344, it stays in BOTH visible hashes.
// Removing/changing the selector therefore cannot switch semantics while keeping a stored hash.
// Older readers preserve unknown root attributes/properties and ignore extra envelope fields.
const VisibleHashVersionAttribute = "attrib4345";
const VisibleHashVersion = "2";
const EncodedVisibleHashVersion = "|x|32";
// Page-local UTF-8 JSON [dx, dy], in CDXML points. Raw-property notation survives binary CDX
// without a native envelope; other readers can ignore it and use the fitted visible page.
const PageOffsetAttribute = "attrib4346";

// Frozen parser options from the released origin/main hash path. In particular its default
// decoder leaves numeric references literal. Do not substitute the current XML decoder here.
const legacyVisibleXmlParser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: "",
  parseAttributeValue: false,
  trimValues: false,
  commentPropName: "#comment",
  cdataPropName: "#cdata"
});

const base64UrlAlphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const nativeImportTimestamp = "2026-05-29T00:00:00.000Z";
const defaultCdxmlStrokeColor = "#000000";
const defaultCdxmlFillColor = "none";
const defaultCdxmlBackgroundColor = "#ffffff";
const defaultCdxmlLineWidthPx = 0.8;
const defaultCdxmlBoldWidthPx = 2.68;
const defaultCdxmlCornerRadiusFactor = 100;
// Arrowhead sizes for imported arrows. CDXML's arrowhead attributes name a head's shape but not its
// size, so an imported head takes the native arrow tools' default (documentWorkflow's artShapeTool
// defaults) and is indistinguishable from a drawn one.
const defaultCdxmlArrowheadSizePx = 16;
const defaultCdxmlHalfArrowheadSizePx = 14;
const chemDraftCreationProgram = "ChemDraft";
const cdxmlEquilibriumShaftSpacing = 300;
const cdxmlRetrosynthesisShaftSpacing = 600;
const standardCdxmlColorTable = [
  "#ffffff",
  "#000000",
  "#ff0000",
  "#ffff00",
  "#00ff00",
  "#00ffff",
  "#0000ff",
  "#ff00ff"
] as const;

interface IdAllocator {
  next(): string;
  sourceId(value: string): string;
}

// Entries retain source indices (including duplicate colors); new colors append in first-use order.
// The table holds at most `cdxmlLimits.colorTable` entries (indices 2..65535, 16-bit): a color that
// would need a later index is not added but recorded in `unplaced`, written without its own color,
// and reported once per export (cdxml.color_table_full).
type ExportColorTable = string[] & { unplaced?: Set<string> };

interface VisibleExportContext {
  page: DocumentPage;
  bracketPairs: ReturnType<typeof bracketPairs>;
  pageBackgroundColor: string;
  format: "CDXML" | "CDX";
  embedNativePayload: boolean;
  colors: ExportColorTable;
  ids: Map<string, string>;
  bondIdsByRefKey: Map<string, string>;
  atomIdsByObjectId: Map<string, Map<string, string>>;
  sourceIds: Map<string, string>;
  crossingPartnerKeysByRefKey: Map<string, Set<string>>;
  crossingFrontKeysByRefKey: Map<string, { front: number; back: number }>;
  /** Built on the page's first radical-dot check (isStandardAtomRadicalMark), then reused. */
  radicalMarks?: StandardRadicalMarkPageIndex;
  /** Atoms of each molecule by id, built on a molecule's first lone-pair or charge-sign check (moleculeAtom). */
  atomsById?: Map<MoleculeObject, Map<string, MoleculeAtom>>;
  /** This page's commit owners, when the caller supplied them (CdxmlExportOptions.electronMarkOwners). */
  electronMarkOwners?: ElectronMarkOwners;
  /** The `MarginWidth` the root element states, as written; a fragment whose margin it is inherits it. */
  rootMarginWidth?: string;
  /** The `LineWidth` and `BoldWidth` the root element states, which a reader gives a curve stating none. */
  rootCurveLineDefaults?: Record<string, string>;
}

interface UnknownObjectExportDiagnostics {
  embedNativePayload: boolean;
  format: "cdxml" | "cdx";
  droppedOriginalIds: string[];
  hasDroppedNativeObjects: boolean;
}

interface CdxmlColorTable {
  warnings: CompatibilityConversionWarning[];
  colorByIndex: Map<number, string>;
  /** Import only: the document-wide budget of whole-table copies stored on texts and graphics. */
  /** `partial`: some object past the budget stored only the colors it uses (see attachDocumentColorTable). */
  copies?: { entries: number; shared?: Readonly<Record<string, string>>; partial?: boolean };
}

/** The imported font table, indexed by id (the first entry wins, as a linear search did). */
interface CdxmlImportFonts {
  table: readonly CdxmlFont[];
  byId: ReadonlyMap<string | undefined, CdxmlFont>;
  /** Document-wide budgets, shared by every page's import. */
  usage: { captionRuns: number; captionRunLimitReached: boolean; fontTableEntries: number; fontTableChars: number };
  /** Characters in `table` (keys and values), what one shared copy adds to the budget. */
  tableChars: number;
  /** Ids of fonts left out for being over the per-font caps (a text naming one is marked). */
  omittedIds: ReadonlySet<string>;
}

/** A font id as a warning names it: an oversized entry's id may itself be long, so only a short number is quoted. */
function cdxmlFontIdLabel(id: unknown): string {
  return id === undefined ? "<unnamed>" : typeof id === "string" && /^\d{1,10}$/.test(id) ? id : "<invalid id>";
}

/**
 * A saved native payload's text font tables (cdxmlTextFontTable) are not read by CDXML import, so a
 * crafted or damaged document could carry a font no import would accept. Opening it drops such
 * entries, under the same per-font caps and with the same one warning; the text itself (its style
 * and runs) is untouched, and export applies the caps again (exportCdxmlFonts).
 *
 * Once an entry is gone, export no longer knows its id is not written, so an unchanged source text
 * whose runs name it would be copied out naming a font the saved table does not list (or one a new
 * font later takes). Such a text is marked cdxmlTextFontOmitted, as import marks a text naming a font
 * it left out, so export writes it as plain styled text and names it in its one font warning.
 */
function limitStoredCdxmlFontTables(document: ChemDraftDocument): CompatibilityConversionWarning[] {
  const labels: string[] = [];
  const seen = new Set<string>();
  const droppedIds = new Set<string>();
  for (const page of document.pages) {
    let changed = false;
    const objects = page.objects.map(object => {
      const unknown = object.compatibility?.unknown;
      const table = unknown?.cdxmlTextFontTable;
      if (!unknown || !Array.isArray(table) || !table.some(entry => isRecord(entry) && cdxmlFontEntryTooLong(entry))) return object;
      changed = true;
      const kept = table.filter(entry => {
        if (!isRecord(entry) || !cdxmlFontEntryTooLong(entry)) return true;
        const label = cdxmlFontIdLabel(entry.id);
        if (!seen.has(label)) { seen.add(label); labels.push(label); }
        if (typeof entry.id === "string") droppedIds.add(entry.id);
        return false;
      });
      return { ...object, compatibility: { ...object.compatibility!, unknown: { ...unknown, cdxmlTextFontTable: kept } } };
    });
    if (changed) page.objects = objects;
  }
  // Any text's runs may name a dropped id (later texts keep only part of the table and rely on the
  // first one's), so every text with source XML is checked, as export checks notWrittenIds.
  if (droppedIds.size) for (const page of document.pages) {
    page.objects = page.objects.map(object => {
      const unknown = object.compatibility?.unknown;
      if (object.type !== "text" || !unknown || unknown.cdxmlTextFontOmitted === true || typeof unknown.cdxmlTextElement !== "string" ||
          !sourceTextNamesFont(unknown.cdxmlTextElement, droppedIds)) return object;
      return { ...object, compatibility: { ...object.compatibility!, unknown: { ...unknown, cdxmlTextFontOmitted: true } } };
    });
  }
  return labels.length ? [cdxmlFontEntryTooLongWarning("ChemDraft document", "font ", labels,
    "dropped from the text font tables stored in this document, and saving to CDXML or CDX does not write {it}.")] : [];
}

/** Whether a text's stored source XML has a run naming one of `ids` (export never copies unparsable source). */
function sourceTextNamesFont(source: string, ids: ReadonlySet<string>): boolean {
  try {
    const node = parseCdxml(source).find(node => elementView(node)?.name === "t");
    return node !== undefined && findElements([node], "s").some(run => run.attributes.font !== undefined && ids.has(run.attributes.font));
  } catch {
    return false;
  }
}

/**
 * The one cdxml.font_entry_too_long warning of an import, open or export. It names fonts by id (or
 * by the text that uses them), never by the name itself.
 */
function cdxmlFontEntryTooLongWarning(prefix: string, noun: string, labels: readonly string[], outcome: string): CompatibilityConversionWarning {
  const named = labels.slice(0, 10).join(", ") + (labels.length > 10 ? ` and ${labels.length - 10} more` : "");
  const one = labels.length === 1;
  return warning("cdxml.font_entry_too_long", `${prefix}: ${noun}${named} ` +
    `${one ? "has" : "have"} a name longer than ${CDXML_FONT_NAME_LIMIT} characters, or more than ` +
    `${CDXML_FONT_ENTRY_LIMIT} characters of font attributes, far beyond any real font; ` +
    `${one ? "it was" : "they were"} ${outcome.split("{it}").join(one ? "it" : "them")}`);
}

/**
 * What export did with text set in a font it did not write. `source`: a stored font-table entry
 * over the caps, or a source font import or open left out; text whose source runs name it is not
 * copied from its source but written from its current text and styles (a marked caption keeps its
 * frame and run fonts when those fonts can be written; exportTextObject). `caption`/`table`: the
 * name of a font a caption or table is set in is too long; the caption is written as plain styled
 * text, the table in the default font.
 */
type CdxmlFontNotWrittenKind = "source" | "caption" | "table";

/** Export's one cdxml.font_entry_too_long warning, saying for each kind present what happened to its text. */
function exportFontEntryTooLongWarning(entries: readonly { label: string; kind: CdxmlFontNotWrittenKind }[]): CompatibilityConversionWarning {
  const kinds = new Set(entries.map(entry => entry.kind));
  // One kind: "it"/"them" are the fonts named; several: each clause is about some of them.
  const font = kinds.size > 1 ? "one of them" : "{it}";
  const clauses = ([
    ["source", `text whose source runs name ${font} was written from its current text and styles instead of being copied from its source`],
    ["caption", `a caption set in ${font} was written as plain styled text, without its caption frame and run fonts`],
    ["table", `a table set in ${font} was written in the default font`]
  ] as const).filter(([kind]) => kinds.has(kind)).map(([, clause]) => clause);
  return cdxmlFontEntryTooLongWarning("CDXML export", "", entries.map(entry => entry.label),
    `not written${clauses.length > 1 ? ": " + clauses.join("; ") : ", and " + clauses[0]}.`);
}

function importCdxmlFonts(tree: OrderedXmlTree, sourceFormat: string, warnings: CompatibilityConversionWarning[]): CdxmlImportFonts {
  const listed = findElements(tree, "fonttable").flatMap(table => childElements(table, "font").map(font => font.attributes));
  if (listed.length > cdxmlLimits.fontTable) {
    warnings.push(warning("cdxml.font_table_truncated", `${sourceFormat} import: the font table lists ${listed.length} fonts, ` +
      `more than the ${cdxmlLimits.fontTable} supported; only the first ${cdxmlLimits.fontTable} were imported, ` +
      "and text set in a later font keeps the default font."));
  }
  const usable: CdxmlFont[] = [];
  const oversized: string[] = [];
  const omittedIds = new Set<string>();
  let tableChars = 0;
  for (const font of listed.slice(0, cdxmlLimits.fontTable)) {
    const chars = cdxmlFontEntryChars(font);
    if (cdxmlFontEntryTooLong(font, chars)) {
      oversized.push(cdxmlFontIdLabel(font.id));
      if (font.id !== undefined) omittedIds.add(font.id);
      continue;
    }
    tableChars += chars;
    usable.push(font);
  }
  if (oversized.length) {
    warnings.push(cdxmlFontEntryTooLongWarning(`${sourceFormat} import`, "font ", oversized,
      "not used, and text set in {it} keeps the default font."));
  }
  const table = trackCdxmlFontTable(usable);
  return { table, byId: indexCdxmlFonts(table, font => font.id), tableChars, omittedIds,
    usage: { captionRuns: 0, captionRunLimitReached: false, fontTableEntries: 0, fontTableChars: 0 } };
}

/** The fonts a CDXML export writes, indexed by name (the first entry wins, as a linear search did). */
interface CdxmlExportFonts {
  table: readonly CdxmlFont[];
  byName: ReadonlyMap<string | undefined, CdxmlFont>;
  /**
   * Captions past the document-wide run cap, on this export or on import; they are written as
   * plain styled text, even when unchanged since import.
   */
  plainCaptionIds: ReadonlySet<string>;
  /** Set once the export has reported the cap (one warning per document). */
  captionRunLimitWarned: boolean;
  /**
   * Stored font ids over the per-font caps, which the font table does not write. An unchanged
   * source text naming one (or marked cdxmlTextFontOmitted on import) is not copied back out, which
   * would leave its runs naming a font the file does not list; it is written as plain styled text.
   */
  notWrittenIds: ReadonlySet<string>;
  /**
   * Stored font ids export cannot write: not a number, or at or past cdxmlLimits.fontId (import
   * accepts them). The font's name is registered under a new id when a caption uses it, but an
   * unchanged source text naming the old id is not copied back out, which would leave its runs naming
   * a font the file does not list; it is written from its native state, with one warning.
   */
  unwritableIds: ReadonlySet<string>;
  /** Set once the export has reported an unwritable id (one warning per document). */
  unwritableIdWarned: boolean;
  /**
   * The listed font a table whose own font could not be added is written in: the default text
   * font, or, when the table was too full to add that too, the first font it lists. Undefined only
   * when every table's font is listed, so a table never names an id the font table does not hold.
   */
  tableFallbackFontId?: string;
}

interface CdxmlCrossingImportHint {
  sourceBondId: string;
  partnerBondIds: string[];
}

interface ImportPageContext {
  sourceFormat: "CDXML" | "CDX";
  isChemDraftSource: boolean;
  /** Import warnings for this page, so object importers can report an approximation in place. */
  warnings: CompatibilityConversionWarning[];
  bondRefsByCdxmlId: Map<string, BondRef>;
  zByRefKey: Map<string, number>;
  displayByRefKey: Map<string, string>;
  crossingHints: CdxmlCrossingImportHint[];
  colorTable: CdxmlColorTable;
  /** The document's font table, indexed by id once per document (`importCdxmlFonts`). */
  fonts: CdxmlImportFonts;
  curveLineDefaults: Record<string, string>;
  /** The `MarginWidth` (points) in force where the importer is: the root's, overridden by the page's and each
   *  enclosing group's (`inheritedCdxmlMarginWidthPt`); a fragment's own overrides it for that molecule. */
  marginWidthPt: number | undefined;
  /** The drawing style the file's root settings give the document (`readCdxmlOpenedDocumentStyle`), which
   *  every structure takes; undefined when the file states none and structures keep the base style. */
  documentStyle: CdxmlOpenedDocumentStyle | undefined;
  preserveReactionIds: boolean;
  /** Every node id a lone pair may reference, abbreviation aliases included; undefined when ambiguous. */
  atomAnchorsBySourceId: Map<string, Anchor | undefined>;
  /** How many <n> elements on the whole page carry each id (nested and skipped fragments included). */
  nodeCountBySourceId: Map<string, number>;
  /** The outline nodes this whole import has drawn for bioshapes, on every page (`BIOSHAPE_OUTLINE_NODE_BUDGET`). */
  bioshapeBudget: BioshapeDrawingBudget;
}

type DoubleBondSide = NonNullable<MoleculeBond["display"]>["doubleBondSide"];
type BondDisplayStyle = NonNullable<MoleculeBond["display"]>["bondStyle"];
type CdxmlImportTransform = "none" | "transpose-legacy-v1";

export function exportDocumentToCdxml(
  document: ChemDraftDocument,
  options: CdxmlExportOptions = {}
): CdxmlExportResult {
  return exportCdxml(document, options, options.embedNativePayload !== false);
}

// CDX reuses the CDXML envelope, but warnings must describe the final file's payload choice.
function exportCdxml(
  document: ChemDraftDocument,
  options: CdxmlExportOptions,
  embedNativePayload: boolean,
  format: "cdxml" | "cdx" = "cdxml"
): CdxmlExportResult {
  // A document the patch engine produced is validated and normalized already; re-parsing it cost a
  // full schema pass over every object on each save, and autosave runs after every pause in editing.
  const parsedDocument = isEngineDocument(document) ? document : parseDocument(document);
  const warnings: CompatibilityConversionWarning[] = [];
  const creationProgram = options.creationProgram ?? chemDraftCreationProgram;
  // Keep the payload compact and reuse core's version/preservation writer on the validated
  // document. Directly stringifying the active model would save degraded enum values and its
  // internal preservation sidecar, losing the original future fields on the next open.
  const nativeSave = prepareNativeDocumentForSerializationWithWarnings(parsedDocument);
  warnings.push(...nativeSave.warnings);
  // CDXML has no vocabulary for future native enum values. The payload retains them exactly;
  // explicitly report that limitation instead of claiming the visible approximation is chemistry.
  for (const extension of parsedDocument.compatibility.nativeExtensions ?? []) {
    if (extension.kind !== "enum" || extension.fallbackValue !== "unknown") continue;
    const key = extension.path.at(-1);
    if (!["order", "structureFormat", "expandedStructureFormat", "mappingState", "arrowKind", "markKind"].includes(String(key))) continue;
    // The preserving writer has already checked all identity/array guards. Warn only if the
    // original actually survived; an explicit edit must not produce an obsolete export warning.
    const restoredValue = extension.path.reduce<unknown>((value, segment) => {
      if (typeof segment === "object") {
        if (!Array.isArray(value)) return undefined;
        return "id" in segment ? value.find(item => item?.id === segment.id) : value[segment.index];
      }
      return typeof value === "object" && value !== null && Object.hasOwn(value, segment)
        ? (value as Record<string | number, unknown>)[segment] : undefined;
    }, nativeSave.value);
    if (restoredValue !== extension.originalValue) continue;
    const path = extension.path.map(segment => typeof segment !== "object" ? segment : "id" in segment ? segment.id : segment.index);
    warnings.push({ code: "cdxml.native_enum_payload_only", path, originalValue: extension.originalValue,
      message: `Native value ${JSON.stringify(extension.originalValue)} at ${path.join(".")} has no known CDXML equivalent; its original value is preserved only in the embedded ChemDraft payload.` });
  }
  const nativeJson = JSON.stringify(nativeSave.value);
  const nativePayloadHash = sha256Utf8Hex(nativeJson);
  // The root declares the document's drawing style, so a file without the embedded document reopens in it.
  const documentStyle = options.documentStyle ?? cdxmlDocumentStyleFromNativeDrawing(parsedDocument.styles.drawing);
  const styleFontNames = documentStyle === undefined ? [] : cdxmlDocumentStyleFontNames(documentStyle);
  const fonts = exportCdxmlFonts(parsedDocument, warnings, styleFontNames);
  // Source compatibility graphics retain their color indices as well as their other attributes.
  const colors: ExportColorTable = [...standardCdxmlColorTable];
  const sourceColors = new Map<number, string>();
  // The document's one whole copy (attachDocumentColorTable) goes first, so the objects' own tables
  // still decide any index they disagree on, as they did before it existed.
  let sourceTableSize = 0;
  for (const page of parsedDocument.pages) {
    const unknown = page.compatibility?.unknown;
    if (Number.isSafeInteger(unknown?.cdxmlColorTableSize)) sourceTableSize = Math.max(sourceTableSize, Math.min(unknown!.cdxmlColorTableSize as number, cdxmlLimits.colorTable));
    const table = unknown?.cdxmlColorTable;
    if (isRecord(table)) for (const [index, color] of Object.entries(table)) {
      if (/^\d+$/.test(index) && Number(index) >= 2 && Number(index) < cdxmlLimits.colorTable + 2 && typeof color === "string" && normalizeHexColor(color)) {
        sourceColors.set(Number(index), color);
        while (colors.length <= Number(index) - 2) colors.push("#000000");
        colors[Number(index) - 2] = color;
      }
    }
  }
  for (const page of parsedDocument.pages) for (const object of page.objects) {
    const table = object.compatibility?.unknown.cdxmlGraphicColorTable ?? object.compatibility?.unknown.cdxmlTextColorTable;
    if (isRecord(table)) for (const [index, color] of Object.entries(table)) {
      if (/^\d+$/.test(index) && Number(index) >= 2 && Number(index) < cdxmlLimits.colorTable + 2 && typeof color === "string" && normalizeHexColor(color)) {
        const previous = sourceColors.get(Number(index));
        if (previous && previous !== color) warnings.push({ code: object.type === "text" ? "cdxml.text_color_table_conflict" : "cdxml.graphic_color_table_conflict", sourceObjectId: object.id,
          message: `Source ${object.type === "text" ? "text" : "graphic"} color index ${index} refers to different colors in this document; its attribute is retained, but the shared CDXML color table uses ${color}.` });
        sourceColors.set(Number(index), color);
        while (colors.length <= Number(index) - 2) colors.push("#000000");
        colors[Number(index) - 2] = color;
      }
    }
  }
  // The page that stored the whole source table is gone and no object holds the entries it alone had.
  if (sourceTableSize) {
    const missing: number[] = [];
    for (let index = 2; index < sourceTableSize + 2; index++) if (!sourceColors.has(index)) missing.push(index);
    if (missing.length) warnings.push(warning("cdxml.color_table_entries_not_kept", `${format.toUpperCase()} export: ` +
      `${missing.length} of the ${sourceTableSize} colors in the source file's color table (${missing.length === 1 ? "index" : "indices"} ` +
      `${missing.slice(0, 10).join(", ")}${missing.length > 10 ? ` and ${missing.length - 10} more` : ""}) are used by nothing left in the document, ` +
      "and the page that kept the whole table was deleted; they are not written, and the table holds black in their place where later colors follow."));
  }
  // The standard colors fill free entries only: a source table at the 16-bit limit stays within it.
  for (const color of standardCdxmlColorTable) if (colors.length < cdxmlLimits.colorTable && !colors.includes(color)) colors.push(color);
  // Source reaction lists use document-wide ids. Reserve them before allocating any new ids,
  // including atom/bond ids carried by opaque atom-mapping attributes.
  // Retained source atom/bond ids (a lone pair's atom reference, say) are document-wide too: a
  // per-page allocator would reissue them on another page.
  const preserveReferenceIds = parsedDocument.pages.some(page => page.objects.some(object => needsSourceGraphicIds(object) ||
    ["cdxmlAtomIdsByAtomId", "cdxmlBondIdsByBondId"].some(key =>
      Object.keys(preservedCurveAttributes(object.compatibility?.unknown[key])).length > 0)));
  const reactionIds = new Set<string>(parsedDocument.pages.map(page => page.id));
  for (const page of parsedDocument.pages) {
    // Object ids are written back only on a page whose source graphics refer to them
    // (buildVisiblePageChildren); elsewhere objects get new ids. Reserving those unused ids too
    // made the new ids skip past them, so successive saves alternated between two id sets.
    const retainsObjectIds = page.objects.some(needsSourceGraphicIds);
    for (const object of page.objects) {
      if (retainsObjectIds && object.compatibility?.originalId) reactionIds.add(object.compatibility.originalId);
      const source = object.compatibility?.unknown;
      if (typeof source?.cdxmlSchemeId === "string") reactionIds.add(source.cdxmlSchemeId);
      for (const key of ["cdxmlAtomIdsByAtomId", "cdxmlBondIdsByBondId"]) {
        for (const id of Object.values(preservedCurveAttributes(source?.[key]))) reactionIds.add(id);
      }
      if (object.type === "bracket") {
        const pending: unknown[] = [source?.bracketedGroup, source?.cdxmlBracket];
        while (pending.length) {
          const value = pending.pop();
          if (Array.isArray(value)) { for (const child of value) pending.push(child); }
          else if (isRecord(value)) for (const [key, field] of Object.entries(value)) {
            if (["id", "GraphicID", "BondID", "InnerAtomID", "BracketedObjectIDs"].includes(key) && typeof field === "string") {
              splitCdxmlIdList(field).forEach(id => reactionIds.add(id));
            } else if (typeof field === "object") pending.push(field);
          }
        }
      }
    }
  }
  const reactionAllocator = createIdAllocator(0, reactionIds);
  for (const page of parsedDocument.pages) reactionAllocator.sourceId(page.id);
  const unknownObjects: UnknownObjectExportDiagnostics = { embedNativePayload, format, droppedOriginalIds: [], hasDroppedNativeObjects: false };
  const documentBackgroundColor = normalizeRectangleColor(parsedDocument.styles.backgroundColor) ?? defaultCdxmlBackgroundColor;
  let sharedPrintMargins = pagePrintMargins(parsedDocument.pages[0]);
  // The root's numeric style settings exactly as the header writes them: a fragment's MarginWidth and a curve's
  // LineWidth and BoldWidth are compared with what a reader takes from the root.
  const rootStyleNumbers = documentStyle === undefined ? {} : cdxmlDocumentStyleHeader(documentStyle, () => undefined).attributes;
  // The document's own style on the root: name each structure a reader of it would restyle. A caller's explicit
  // `documentStyle` is stated with molecules it styled to match (CdxmlExportOptions.documentStyle).
  if (documentStyle !== undefined && options.documentStyle === undefined) {
    warnings.push(...restyledOnReopenWarnings(parsedDocument, documentStyle, rootStyleNumbers.MarginWidth, format));
  }
  const fittedPages = parsedDocument.pages.map((page, pageIndex) => {
    // The page layout schema contains dimensions and margins. Explicit page colors can
    // travel in page compatibility metadata and override the document's style metadata.
    const pageBackgroundColor = normalizeRectangleColor(page.compatibility?.unknown.backgroundColor) ?? documentBackgroundColor;
    const fitted = fitVisiblePage(page,
      buildVisiblePageChildren(page, pageBackgroundColor, warnings, fonts, colors,
        preserveReferenceIds ? reactionAllocator : createIdAllocator(pageIndex), unknownObjects,
        options.electronMarkOwners?.[pageIndex], rootStyleNumbers), warnings,
      parsedDocument.pages.length === 1, sharedPrintMargins);
    // Retain an equivalent source root spelling, and use its exact numbers for later grids.
    if (pageIndex === 0 && equalPrintMargins(fitted.setup.rootAttributes.PrintMargins, sharedPrintMargins)) {
      sharedPrintMargins = fitted.setup.rootAttributes.PrintMargins;
    }
    return fitted;
  });
  if (colors.unplaced?.size) warnings.push(cdxmlColorTableFullWarning(colors.unplaced, format, embedNativePayload));
  const droppedIds = unknownObjects.droppedOriginalIds;
  if (droppedIds.length) {
    const uniqueIds = [...new Set(droppedIds)];
    const idList = uniqueIds.slice(0, 20).join(", ")
      + (uniqueIds.length > 20 ? ` … and ${uniqueIds.length - 20} more` : "");
    const description = unknownObjects.hasDroppedNativeObjects ? "" : "unrecognized ";
    const origin = unknownObjects.hasDroppedNativeObjects ? "" : " from the original file";
    warnings.push(warning("cdxml.unknown_objects_not_saved",
      `${droppedIds.length} ${description}${droppedIds.length === 1 ? "object" : "objects"}${origin} ${droppedIds.length === 1 ? "was" : "were"} not saved (ids ${idList}).`));
  }
  const embedded = embedNativePayload;
  const rootPageSetup = { ...fittedPages[0]?.setup.rootAttributes };
  // The first page is now one that stored only its grid attributes (past the import's copy budget):
  // the pages that stored the whole root setup were deleted or moved after it.
  const omittedRootSetup = parsedDocument.pages[0]?.compatibility?.unknown.cdxmlRootPageAttributesOmitted;
  if (Array.isArray(omittedRootSetup) && omittedRootSetup.length) {
    const names = omittedRootSetup.filter((name): name is string => typeof name === "string" && /^[A-Za-z]{1,32}$/.test(name)).slice(0, 16);
    warnings.push({ code: "cdxml.page_setup_not_kept", sourceObjectId: parsedDocument.pages[0].id,
      message: `${format.toUpperCase()} export: the source file's document page settings${names.length ? ` (${names.join(", ")})` : ""} ` +
        `were stored only with its first pages, since a copy on every page would have exceeded ${cdxmlLimits.rootPageAttributeCopyChars} ` +
        `characters, and page ${parsedDocument.pages[0].id} is now the first page; they are not written.` });
  }
  if (fittedPages.some(({ setup }) => setup.attributes.WidthPages !== undefined || setup.attributes.HeightPages !== undefined
      || setup.attributes.PrintMargins !== undefined
      || setup.rootAttributes.WidthPages !== undefined || setup.rootAttributes.HeightPages !== undefined)
      || rootPageSetup.PrintMargins !== undefined) {
    rootPageSetup.PrintMargins = sharedPrintMargins;
    for (const fitted of fittedPages) delete fitted.setup.attributes.PrintMargins;
  }
  for (const fitted of fittedPages.slice(1)) {
    if (!equalPrintMargins(pagePrintMargins(fitted.page), sharedPrintMargins)) warnings.push({
      code: "cdxml.page_margins_conflict", sourceObjectId: fitted.page.id,
      message: `Page ${fitted.page.id} has different print margins from page ${parsedDocument.pages[0].id}; CDXML's shared root PrintMargins and every page grid use page ${parsedDocument.pages[0].id}'s margins.`
    });
  }
  // A document style's settings join the page setup on the one root element. The two sets of names
  // are disjoint (pageSetup.ts keeps only page attributes on the root), so neither overrides the other.
  const styleFontId = (name: string) => lookupCdxmlFont(fonts.byName, name)?.id;
  const styleRoot = documentStyle === undefined ? {}
    : cdxmlDocumentStyleHeader(documentStyle, styleFontId).attributes;
  const unlistedStyleFonts = styleFontNames.filter(name => styleFontId(name) === undefined);
  if (unlistedStyleFonts.length) warnings.push(warning("cdxml.document_style_font_not_written",
    `${format.toUpperCase()} export: the document style's ${unlistedStyleFonts.map(name => `"${name}"`).join(" and ")} font ` +
    "could not be added to the font table, so the root element does not name it; readers use their own label font."));
  const rootAttributes = { ...styleRoot, ...rootPageSetup };
  const visiblePages = fittedPages.map(({ page, children, setup }) => buildPageXml(page, children, setup));
  const visibleEnvelope = buildCdxmlEnvelope(creationProgram, visiblePages, fonts.table, colors, embedded, rootAttributes);
  const visibleCdxmlHash = visibleHashForCdxml(visibleEnvelope);
  const metadata = buildMetadataObjectTags({
    codecVersion: CdxmlEnvelopeCodecVersion,
    schemaVersion: DocumentSchemaVersion,
    nativePayloadHash,
    visibleCdxmlHash,
    nativeDocument: encodeBase64UrlUtf8(nativeJson)
  });
  const envelopePages = fittedPages.map(({ page, children, setup }, pageIndex) =>
    buildPageXml(page, `${children}${pageIndex === 0 ? metadata : ""}`, setup)
  );
  const contents = buildCdxmlEnvelope(creationProgram, envelopePages, fonts.table, colors, embedded, rootAttributes);
  // No runtime self-check that the metadata leaves the visible hash alone. The one this replaced
  // re-parsed and re-hashed the whole finished envelope, payload included — a full XML parse of
  // megabytes on every save — and a textual stand-in could never fire, since `contents` is the
  // visible envelope plus exactly this insertion. What must hold is that the reader strips the
  // metadata back to the same visible hash; the round-trip tests (a save reopens as its native
  // payload, not as an externally edited file) are what enforce it.

  if (!embedNativePayload) {
    // Interchange has no recovery envelope. Never promise that omitted data was kept.
    for (const item of warnings) if (item.code === "cdxml.molecule_metadata_payload_only") {
      const radical = /radical count/i.test(item.message);
      const stereo = /stereochemistry assignment/i.test(item.message);
      const details = [
        ...(radical ? ["The molecule's radical count is not fully represented by CDXML atom Radical attributes."] : []),
        ...(stereo ? ["The molecule's stereochemistry assignment is not represented by CDXML atom assignments."] : [])
      ];
      item.message = `${details.join(" ")}${details.length ? " " : ""}Unsupported radical/stereo data${item.sourceObjectId ? ` on ${item.sourceObjectId}` : ""} is NOT written; no native payload is embedded.`;
      continue;
    }
    for (const item of warnings) if (item.code !== "cdxml.molecule_metadata_payload_only" && /payload/i.test(item.message)) {
      const visibleDetail = item.message.split(/(?<=[.;])\s+/).filter(part => !/payload/i.test(part)).join(" ");
      const feature = item.code.replace(/^cdxml\./, "").replace(/_payload_only$/, "").replaceAll("_", " ");
      item.message = `${visibleDetail ? `${visibleDetail} ` : ""}Unsupported ${feature} data${item.sourceObjectId ? ` on ${item.sourceObjectId}` : ""} is NOT written; no native payload is embedded.`;
    }
  }
  return { contents: embedNativePayload ? contents : visibleEnvelope, warnings, nativePayloadHash };
}

export function openChemDraftPayload(contents: string, sourceFormat: "CDXML" | "CDX" = "CDXML"): ChemDraftOpenResult {
  const normalized = stripByteOrderMark(contents).trimStart();

  if (normalized.length === 0) {
    return {
      source: "external-cdxml",
      warnings: [warning("cdxml.empty_payload", "The file is empty.")]
    };
  }

  if (normalized.startsWith("{") || normalized.startsWith("[")) {
    return openLegacyJsonDocument(normalized);
  }

  // Binary CDX must reach importCdx as bytes, before any text decoding can damage its contents.
  // "VmpDRDAx" is the same signature base64-encoded, the form CDX takes in some interchange files.
  if (normalized.startsWith("VjCD") || normalized.startsWith("VmpDRDAx")) {
    return {
      source: "external-cdxml",
      warnings: [
        warning(
          "cdx.binary_not_supported",
          "This is a binary CDX file. Open it as bytes with importCdx; the app must use that path for Open and Save As CDX."
        )
      ]
    };
  }

  if (!normalized.startsWith("<")) {
    return {
      source: "external-cdxml",
      warnings: [
        warning("cdxml.unrecognized_payload", `The file is neither a ChemDraft document nor ${sourceFormat}: it is not JSON or XML.`)
      ]
    };
  }

  let tree: OrderedXmlTree;
  try {
    tree = parseCdxml(contents, undefined, sourceFormat);
  } catch (error) {
    return {
      source: "external-cdxml",
      warnings: [warning("cdxml.malformed_xml", `${sourceFormat} parse failed: ${errorMessage(error)}`)]
    };
  }

  // XML that is not CDXML at all — `.cdxml` is also PowerShell's cmdlet-definition extension, and
  // those files are XML too. Name what the file is instead of reporting "no page elements".
  const rootName = xmlRootElement(tree)?.name;
  if (rootName !== undefined && rootName.toLowerCase() !== "cdxml") {
    return {
      source: "external-cdxml",
      warnings: [
        warning(
          "cdxml.not_cdxml_xml",
          `This XML file is not ${sourceFormat}: its top-level element is <${rootName}>, not the expected format root.`
        )
      ]
    };
  }

  const tags = findChemDraftObjectTags(tree);
  const nativePayload = tags[ChemDraftObjectTags.nativeDocument];
  if (!nativePayload) {
    const visibleImport = importVisibleCdxmlFromTree(tree, sourceFormat);
    return {
      document: visibleImport.document,
      source: "external-cdxml",
      warnings: visibleImport.document
        ? [
            warning(
              "cdxml.external_subset_imported",
              `Opened an external ${sourceFormat} subset; unsupported objects or chemistry may have been omitted.`
            ),
            ...visibleImport.warnings
          ]
        // A refusal that already names its reason stands alone; the generic "no supported objects"
        // sentence would be false for it and would bury the real cause.
        : visibleImport.warnings.some(({ code }) => code === "cdxml.values_out_of_range")
          ? visibleImport.warnings
          : [
              warning("cdxml.external_import_not_implemented", `This ${sourceFormat} file does not contain a ChemDraft payload and no supported visible objects were found.`),
              ...visibleImport.warnings
            ]
    };
  }

  const codecVersion = tags[ChemDraftObjectTags.codecVersion];
  // Accept every codec this build understands, not just the current one: v1 files keep opening
  // exactly as they always did (their payload is the authority, and their visible layer is
  // transposed back when it has to be imported). Read-only migration — nothing is rewritten until
  // the user saves.
  if (codecVersion === undefined || !SupportedCdxmlEnvelopeCodecVersions.has(codecVersion)) {
    return {
      source: "native-payload",
      warnings: [
        warning(
          "cdxml.codec_version_unsupported",
          `This ChemDraft ${sourceFormat} envelope uses unsupported codec version "${codecVersion ?? "<missing>"}".`
        )
      ]
    };
  }

  const schemaVersion = tags[ChemDraftObjectTags.schemaVersion];
  if (schemaVersion !== DocumentSchemaVersion) {
    return {
      source: "native-payload",
      warnings: [
        warning(
          "cdxml.schema_version_unsupported",
          `This ChemDraft file was written with unsupported document schema "${schemaVersion ?? "<missing>"}".`
        )
      ]
    };
  }

  let nativeJson: string;
  try {
    nativeJson = decodeBase64UrlUtf8(nativePayload);
  } catch (error) {
    return {
      source: "native-payload",
      warnings: [warning("cdxml.native_payload_invalid", `The embedded ChemDraft payload could not be decoded: ${errorMessage(error)}`)]
    };
  }

  const expectedNativeHash = tags[ChemDraftObjectTags.nativePayloadHash];
  const actualNativeHash = sha256Utf8Hex(nativeJson);
  if (!expectedNativeHash || expectedNativeHash !== actualNativeHash) {
    return {
      source: "native-payload",
      warnings: [
        warning("cdxml.native_payload_hash_mismatch", "The embedded ChemDraft payload hash does not match; the file may be corrupt or tampered with.")
      ]
    };
  }

  let nativeRead: NativeDocumentReadResult;
  try {
    nativeRead = readSerializedDocument(nativeJson);
  } catch (error) {
    return {
      source: "native-payload",
      warnings: [warning("cdxml.native_payload_invalid", `The embedded ChemDraft document is invalid: ${errorMessage(error)}`)]
    };
  }
  const embeddedDocument = nativeRead.document;
  const storedFontWarnings = limitStoredCdxmlFontTables(embeddedDocument);
  const nativeVersions = nativeRead.formatVersion !== undefined || embeddedDocument.minAppVersion !== undefined
    ? { nativeDocumentVersions: { formatVersion: nativeRead.formatVersion, minAppVersion: nativeRead.minAppVersion } }
    : {};

  const expectedVisibleHash = tags[ChemDraftObjectTags.visibleCdxmlHash];
  const visibleHashVersion = tree.map(elementView).find(element => element?.name.toLowerCase() === "cdxml")?.attributes[VisibleHashVersionAttribute];
  let visibleHashMatches = false;
  if (expectedVisibleHash) {
    try {
      if (visibleHashVersion === undefined) {
        // Known, accepted legacy limitation: only a line break can be swapped for literal text
        // '&#10;' (or similar numeric references) without changing this hash. This is cosmetic,
        // never changes chemistry, and must not prompt on unchanged legacy files. Re-saving
        // upgrades the file to v2, whose current canonicalization distinguishes these forms.
        visibleHashMatches = expectedVisibleHash === legacyVisibleCdxmlHash(contents);
      } else if (visibleHashVersion === EncodedVisibleHashVersion) {
        visibleHashMatches = expectedVisibleHash === visibleHashForParsedTree(tree);
      }
      // An unknown version always requires conflict review, even if a hash would match.
    } catch {
      // A legacy parser refusal cannot authorize native restoration; use conflict review below.
    }
  }
  if (!visibleHashMatches) {
    const visibleImport = importVisibleCdxmlFromTree(tree, sourceFormat);
    return {
      source: "external-cdxml",
      ...nativeVersions,
      warnings: [
        warning(
          "cdxml.visible_layer_modified",
          `The visible ${sourceFormat} layer was modified outside ChemDraft; choose whether to trust the embedded native payload or import the edited visible subset.`
        ),
        ...visibleImport.warnings,
        ...nativeRead.warnings,
        ...storedFontWarnings
      ],
      conflict: {
        kind: "visible-layer-modified",
        embeddedDocument,
        visibleDocument: visibleImport.document
      }
    };
  }

  return {
    document: embeddedDocument,
    source: "native-payload",
    warnings: [...nativeRead.warnings, ...storedFontWarnings, ...embeddedDocument.compatibility.warnings
      .filter(item => item.code === "document.bracket_partner_missing")
      .map(item => ({ code: item.code, message: item.message, sourceObjectId: item.objectId }))],
    ...nativeVersions
  };
}

export function canonicalVisibleCdxml(contents: string): string {
  return canonicalizeXmlTree(stripChemDraftObjectTags(parseCdxml(contents)));
}

export function visibleHashForCdxml(contents: string): string {
  return sha256Utf8Hex(canonicalVisibleCdxml(contents));
}

/** Read-only compatibility with hashes written by the released app. Keep this canonicalizer,
 * parser and escaping frozen: changing current XML decoding or serialization must not invalidate
 * unchanged saved documents. Hash the original XML, never a tree decoded by the current parser.
 * Structural tag stripping and tree access retain the same semantics as origin/main. */
export function legacyVisibleCdxmlHash(contents: string): string {
  return sha256Utf8Hex(legacyCanonicalizeVisibleXmlTree(stripChemDraftObjectTags(parseCdxml(contents, legacyVisibleXmlParser))));
}

function legacyCanonicalizeVisibleXmlTree(tree: OrderedXmlTree): string {
  return tree.map((node) => {
    if (typeof node["#text"] === "string") {
      const text = node["#text"];
      return text.trim().length === 0 ? "" : legacyEscapeXmlText(text);
    }
    const cdata = cdataContent(node["#cdata"]);
    if (cdata !== undefined) return legacyEscapeXmlText(cdata);

    const element = elementView(node);
    if (!element || element.name.startsWith("?") || element.name === "#comment") return "";
    const attributes = Object.entries(element.attributes)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([name, value]) => ` ${name}="${legacyEscapeXmlAttribute(value)}"`)
      .join("");
    const children = legacyCanonicalizeVisibleXmlTree(element.children);
    return children.length === 0
      ? `<${element.name}${attributes}/>`
      : `<${element.name}${attributes}>${children}</${element.name}>`;
  }).join("");
}

function legacyEscapeXmlText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function legacyEscapeXmlAttribute(value: string): string {
  return legacyEscapeXmlText(value).replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

export function sha256Utf8Hex(value: string): string {
  return sha256Hex(utf8Bytes(value));
}

export function encodeBase64UrlUtf8(value: string): string {
  return encodeBase64UrlBytes(utf8Bytes(value));
}

export function decodeBase64UrlUtf8(value: string): string {
  return utf8String(decodeBase64UrlBytes(value));
}

function openLegacyJsonDocument(contents: string): ChemDraftOpenResult {
  try {
    const nativeRead = readSerializedDocument(contents);
    const storedFontWarnings = limitStoredCdxmlFontTables(nativeRead.document);
    return {
      document: nativeRead.document,
      source: "legacy-json",
      warnings: [...nativeRead.warnings, ...storedFontWarnings, ...nativeRead.document.compatibility.warnings
        .filter(item => item.code === "document.bracket_partner_missing")
        .map(item => ({ code: item.code, message: item.message, sourceObjectId: item.objectId }))],
      ...(nativeRead.formatVersion !== undefined || nativeRead.document.minAppVersion !== undefined
        ? { nativeDocumentVersions: { formatVersion: nativeRead.formatVersion, minAppVersion: nativeRead.minAppVersion } }
        : {})
    };
  } catch (error) {
    const unsupportedSchemaWarning = unsupportedSchemaWarningFromJson(contents);
    if (unsupportedSchemaWarning) {
      return {
        source: "legacy-json",
        warnings: [unsupportedSchemaWarning]
      };
    }
    return {
      source: "legacy-json",
      warnings: [warning("cdxml.legacy_json_invalid", `Legacy ChemDraft JSON open failed: ${errorMessage(error)}`)]
    };
  }
}

function unsupportedSchemaWarningFromJson(contents: string): CompatibilityConversionWarning | undefined {
  try {
    const parsed = JSON.parse(contents) as unknown;
    if (isRecord(parsed) && typeof parsed.schema === "string" && parsed.schema !== DocumentSchemaVersion) {
      return warning(
        "cdxml.schema_version_unsupported",
        `This ChemDraft file was written with unsupported document schema "${parsed.schema}".`
      );
    }
  } catch {
    return undefined;
  }
  return undefined;
}

// The font table is built once per export and indexed by name, so registering each restored
// caption run's font is a lookup, not a scan of the table (Codex security finding: autosave runs
// this right after a file opens, and a crafted 1.5 MB file cost ~400 million comparisons).
function exportCdxmlFonts(document: ChemDraftDocument, warnings: CompatibilityConversionWarning[],
  styleFontNames: readonly string[] = []): CdxmlExportFonts {
  const fonts = new Map<string, CdxmlFont>();
  // A stored font over the per-font caps (a native payload's table is not checked by import) is not
  // written, and its id stays reserved so that no new font takes it. An unchanged source text that
  // names it is written from its current text and styles (exportTextObject), never copied back out
  // naming a font the file does not list. One warning names every font not written, and what happened to the
  // text set in each kind (exportFontEntryTooLongWarning).
  const tooLong: { label: string; kind: CdxmlFontNotWrittenKind }[] = [];
  const tooLongIds = new Set<string>();
  const unwritableIds = new Set<string>();
  for (const page of document.pages) for (const object of page.objects) {
    const source = object.compatibility?.unknown.cdxmlTextFontTable;
    if (!Array.isArray(source)) continue;
    countCdxmlFontEntries(source.length);
    for (const entry of source) {
      const font = preservedCurveAttributes(entry);
      if (!/^\d+$/.test(font.id ?? "") || Number(font.id) >= cdxmlLimits.fontId) {
        if (font.id !== undefined) unwritableIds.add(font.id);
        continue;
      }
      if (cdxmlFontEntryTooLong(font)) {
        if (!tooLongIds.has(font.id)) { tooLongIds.add(font.id); tooLong.push({ label: `font ${font.id}`, kind: "source" }); }
        continue;
      }
      const previous = fonts.get(font.id);
      if (previous && (previous.name !== font.name || previous.charset !== font.charset)) {
        warnings.push({ code: "cdxml.text_font_table_conflict", sourceObjectId: object.id,
          message: `Text ${object.id} has a conflicting source font ${font.id}; the shared CDXML font table uses ${font.name}.` });
      }
      fonts.set(font.id, font);
    }
  }
  // A text whose source runs named a font import left out (over the caps) has no font to write for
  // them; it is written from its current text and styles, reported in the one warning below.
  for (const page of document.pages) for (const object of page.objects) {
    if (object.type === "text" && object.compatibility?.unknown.cdxmlTextFontOmitted === true) {
      tooLong.push({ label: `the source font of text ${object.id}`, kind: "source" });
    }
  }
  const byName = indexCdxmlFonts<string | undefined>(fonts.values(), font => font.name);
  const plainCaptionIds = new Set<string>();
  let nextId = 1, captionRuns = 0, captionRunLimitReached = false, tableFullWarned = false, tableFontMissing = false;
  let firstFallbackTableId: string | undefined;
  for (const page of document.pages) for (const object of page.objects) {
    let names: unknown[] = [];
    if (object.type === "table") names = [nativeTextStyleFromObjectStyle(object.style).fontFamily];
    else if (object.type === "text" && object.compatibility?.unknown.cdxmlCaptionRunsLimited === true) {
      // Imported past the cap: it has no caption frame to restore, so it stays plain styled text.
      plainCaptionIds.add(object.id);
    } else if (object.type === "text" && object.compatibility?.unknown.sourceCdxmlAttributes) {
      const spans = textObjectSpansForRendering(object);
      // Past the document-wide cap a caption is written as plain styled text (exportTextObject).
      if (captionRunLimitReached || captionRuns + spans.length > cdxmlLimits.documentCaptionRuns) {
        captionRunLimitReached = true;
        plainCaptionIds.add(object.id);
        continue;
      }
      captionRuns += spans.length;
      names = spans.map(span => span.style.fontFamily ?? object.style.fontFamily);
    }
    let nameTooLong = false;
    for (const name of names) {
      if (typeof name !== "string" || !name || lookupCdxmlFont(byName, name)) continue;
      // Not registered: a caption set in it is written as plain styled text, a table in the default font.
      if (name.length > CDXML_FONT_NAME_LIMIT) {
        if (object.type === "table") { tableFontMissing = true; firstFallbackTableId ??= object.id; }
        if (!nameTooLong) {
          nameTooLong = true;
          tooLong.push({ label: `the font of ${object.type} ${object.id}`, kind: object.type === "table" ? "table" : "caption" });
        }
        continue;
      }
      while (nextId < cdxmlLimits.fontId && (fonts.has(String(nextId)) || tooLongIds.has(String(nextId)))) nextId++;
      // No supported id left: the font is not registered, so a caption set in it is written as
      // plain styled text (exportTextObject's fallback, with its own warning) and a table falls
      // back to the default font. Writing an id past the limit would lose the font on reopen.
      if (nextId >= cdxmlLimits.fontId || fonts.size >= cdxmlLimits.fontTable) {
        if (!tableFullWarned) {
          tableFullWarned = true;
          warnings.push({ code: "cdxml.font_table_full", sourceObjectId: object.id,
            message: `CDXML export: the font table is full (font ids below ${cdxmlLimits.fontId}); from ${object.type} ${object.id} on, ` +
              "fonts not already in it were not written, and text set in them was written without its caption frame and run fonts, or in the default font." });
        }
        if (object.type === "table") { tableFontMissing = true; firstFallbackTableId ??= object.id; }
        continue;
      }
      const id = String(nextId++);
      const font = { id, charset: "iso-8859-1", name };
      fonts.set(id, font);
      byName.set(name, font);
    }
  }
  // A table whose font could not be added is written in the default text font, registered here
  // through the same index so its id is one this table lists (never an assumed id 1, which may be
  // absent or, with a style reference, the reference's label font). When the table is too full for
  // that as well, the first listed font stands in: it is non-empty, since only a full table refuses.
  let tableFallbackFontId: string | undefined;
  if (tableFontMissing) {
    const fallbackName = DefaultNativeTextStyle.fontFamily;
    if (!lookupCdxmlFont(byName, fallbackName)) {
      while (nextId < cdxmlLimits.fontId && (fonts.has(String(nextId)) || tooLongIds.has(String(nextId)))) nextId++;
      if (nextId < cdxmlLimits.fontId && fonts.size < cdxmlLimits.fontTable) {
        const id = String(nextId++);
        const font = { id, charset: "iso-8859-1", name: fallbackName };
        fonts.set(id, font);
        byName.set(fallbackName, font);
      }
    }
    const defaultFont = lookupCdxmlFont(byName, fallbackName);
    const fallbackFont = defaultFont ?? fonts.values().next().value;
    tableFallbackFontId = fallbackFont?.id;
    if (fallbackFont) {
      warnings.push({ code: "cdxml.table_font_fallback", ...(firstFallbackTableId ? { sourceObjectId: firstFallbackTableId } : {}),
        message: `CDXML export: from table ${firstFallbackTableId ?? "?"} on, a table whose font could not be added to the font table was written in ` +
          (defaultFont ? `the default font "${fallbackFont.name}"` : `the first listed font "${fallbackFont.name}" (the default font is not listed and cannot be added)`) + "." });
    }
  }
  // A document style's label and caption fonts (a CDXML style reference) join this same table after
  // the document's own fonts, so the root's LabelFont and CaptionFont ids agree with every font= in
  // the file. A name already listed keeps its id; one that finds no free id is left out, and the
  // caller leaves its root attribute out with a warning.
  for (const name of styleFontNames) {
    if (!name || name.length > CDXML_FONT_NAME_LIMIT || lookupCdxmlFont(byName, name)) continue;
    while (nextId < cdxmlLimits.fontId && (fonts.has(String(nextId)) || tooLongIds.has(String(nextId)))) nextId++;
    if (nextId >= cdxmlLimits.fontId || fonts.size >= cdxmlLimits.fontTable) break;
    const id = String(nextId++);
    const font = { id, charset: "iso-8859-1", name };
    fonts.set(id, font);
    byName.set(name, font);
  }
  if (tooLong.length) warnings.push(exportFontEntryTooLongWarning(tooLong));
  return { table: trackCdxmlFontTable([...fonts.values()]), byName, plainCaptionIds, captionRunLimitWarned: false, notWrittenIds: tooLongIds,
    unwritableIds, unwritableIdWarned: false, tableFallbackFontId };
}

// `rootAttributes` is the page setup plus any document style: every root attribute but the two above.
function buildCdxmlEnvelope(creationProgram: string, pages: readonly string[], fonts: readonly CdxmlFont[], colors: ExportColorTable, embedded = true, rootAttributes: Record<string, string> = {}): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE CDXML SYSTEM "http://www.cambridgesoft.com/xml/cdxml.dtd">',
    `<CDXML CreationProgram="${escapeXmlAttribute(creationProgram)}"${embedded ? ` ${VisibleHashVersionAttribute}="${EncodedVisibleHashVersion}"` : ""}${Object.keys(rootAttributes).length ? ` ${xmlAttributes(rootAttributes)}` : ""}>`,
    buildStandardColorTableXml(colors),
    ...(fonts.length ? ["  <fonttable>", ...fonts.map(font =>
      `    <font ${xmlAttributes(font)}/>`), "  </fonttable>"] : []),
    ...pages,
    "</CDXML>",
    ""
  ].join("\n");
}

function buildStandardColorTableXml(colors: ExportColorTable): string {
  return [
    "  <colortable>",
    ...colors.map((color) => {
      const rgb = hexToRgb(color) ?? { r: 0, g: 0, b: 0 };
      return `    <color r="${formatColorComponent(rgb.r)}" g="${formatColorComponent(rgb.g)}" b="${formatColorComponent(rgb.b)}"/>`;
    }),
    "  </colortable>"
  ].join("\n");
}

function buildPageXml(page: DocumentPage, children: string, setup: VisiblePageSetup): string {
  const attributes: Record<string, string> = { id: page.id, ...setup.attributes };
  // Object ids remain native; the rest of an unchanged source page setup retains its spelling.
  attributes.id = page.id;
  if (setup.offset && !attributes[PageOffsetAttribute]) {
    attributes[PageOffsetAttribute] = `|x|${hex(utf8Bytes(JSON.stringify([setup.offset.x, setup.offset.y])))}`;
  }
  return `  <page ${xmlAttributes(attributes)}>${children}</page>`;
}

/** Coordinate attributes, rather than native object kinds, are translated so nested labels,
 * bracket attachments, source graphics and curves all receive exactly the same page offset. */
function visitVisibleCoordinates(tree: OrderedXmlTree, visit: (x: number, y: number) => Point | void): void {
  for (const node of tree) {
    const element = elementView(node);
    if (!element) continue;
    for (const [name, text] of Object.entries(element.attributes)) {
      const values = text.trim().split(/\s+/).map(Number);
      const stride = visibleCoordinateStride(name, values.length);
      if (!stride) continue;
      if (!values.length || values.length % stride || values.some(value => !Number.isFinite(value))) continue;
      let changed = false;
      for (let index = 0; index < values.length; index += stride) {
        // Point3D text is x/y/z: page fitting and origin restoration translate only x/y.
        // Depth also stays untouched when this visitor moves/resizes preserved source graphics.
        const next = visit(values[index], values[index + 1]);
        if (next) { values[index] = next.x; values[index + 1] = next.y; changed = true; }
      }
      if (changed) (node[":@"] as Record<string, string>)[name] = values.map(value => String(value)).join(" ");
    }
    visitVisibleCoordinates(element.children, visit);
  }
}

const visibleCoordinatePairs = new Set(["p", "BoundingBox", "Start", "End", "CurvePoints", "TextFrame", "GroupFrame"]);
const visibleCoordinateTriples = new Set(["xyz", "CurvePoints3D"]);
/** One 3D point each, "x y z" or "x y". An atom's xyz is not among them: its import requires all three. */
const visibleSinglePoints3D = new Set(["Head3D", "Tail3D", "Center3D", "MajorAxisEnd3D", "MinorAxisEnd3D"]);

/**
 * How many numbers make one point of a coordinate attribute holding `count` numbers; 0 for an
 * attribute that is not a coordinate. A single 3D point written as "x y" is read as one by every
 * importer (parseCdxmlXyPoint, the bioshape reader), so it is measured, fitted and restored as one,
 * in CDXML and CDX alike (binary CDX writes it with z = 0); any other count is a triple.
 */
function visibleCoordinateStride(name: string, count: number): number {
  if (visibleCoordinatePairs.has(name)) return 2;
  if (visibleCoordinateTriples.has(name)) return 3;
  if (visibleSinglePoints3D.has(name)) return count === 2 ? 2 : 3;
  return 0;
}

// Preserve text-only whitespace and mixed-content ordering when translating a visible page.
function serializeVisibleTree(tree: OrderedXmlTree): string {
  return tree.map(node => {
    if (node["#text"] !== undefined) return escapeXmlText(String(node["#text"]));
    const cdata = cdataContent(node["#cdata"]);
    if (cdata !== undefined) return escapeXmlText(cdata);
    const element = elementView(node);
    if (!element) return "";
    const children = serializeVisibleTree(element.children);
    const attributes = xmlAttributes(element.attributes);
    return `<${element.name}${attributes ? ` ${attributes}` : ""}${children ? `>${children}</${element.name}>` : "/>"}`;
  }).join("");
}

function fitVisiblePage(page: DocumentPage, children: string, warnings: CompatibilityConversionWarning[], allowPlain: boolean, printMargins: string): { page: DocumentPage; children: string; setup: VisiblePageSetup } {
  const tree = parseCdxml(`<CDXML><page>${children}</page></CDXML>`);
  const content = findElements(tree, "page")[0].children;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  visitVisibleCoordinates(content, (x, y) => {
    left = Math.min(left, x); top = Math.min(top, y);
    right = Math.max(right, x); bottom = Math.max(bottom, y);
  });
  if (left === Infinity) left = top = right = bottom = 0;
  const setup = fitPageSetup(page, { left, top, right, bottom }, allowPlain, printMargins);
  if (setup.unrepresentable) {
    warnings.push({ code: "cdxml.page_fit_unrepresentable", sourceObjectId: page.id,
      message: `Page ${page.id} cannot be fitted within finite coordinate limits; original visible coordinates were retained and the finite page may not cover all content.` });
    return { page, children, setup };
  }
  if (setup.marginsExceedPage) warnings.push({ code: "cdxml.page_margins_exceed_page", sourceObjectId: page.id,
    message: `Page ${page.id}: its print margins are larger than the page; it was written as a single page at least as large as its content.` });
  const offset = setup.offset;
  if (offset) visitVisibleCoordinates(content, (x, y) => ({ x: x + offset.x, y: y + offset.y }));
  return {
    page, children: offset ? serializeVisibleTree(content) : children, setup
  };
}

function restorePageOffset(page: XmlElementView, warnings: CompatibilityConversionWarning[], sourceFormat: "CDXML" | "CDX"): void {
  const encoded = page.attributes[PageOffsetAttribute];
  if (encoded === undefined) return;
  try {
    if (!/^\|x\|(?:[0-9a-f]{2})+$/i.test(encoded)) throw new Error("invalid offset bytes");
    const bytes = new Uint8Array(encoded.slice(3).match(/../g)!.map(value => parseInt(value, 16)));
    const offset: unknown = JSON.parse(utf8String(bytes));
    if (!Array.isArray(offset) || offset.length !== 2 || !offset.every(value => typeof value === "number" && Number.isFinite(value))) throw new Error("invalid offset pair");
    visitVisibleCoordinates(page.children, (x, y) => ({ x: x - offset[0], y: y - offset[1] }));
  } catch {
    warnings.push(warning("cdxml.page_offset_invalid", `${sourceFormat} page origin metadata is invalid; visible positions were retained without restoring the original origin.`));
  }
}

/** How many structures a restyle warning names before it counts the rest. */
const restyledOnReopenNamedLimit = 20;

/**
 * A warning naming each structure whose own style is not the one a reader of the document's style on the root gives it
 * (`cdxmlReopenedMoleculeStyle`, with the fragment margin `exportMoleculeObject` writes): only the margin is written
 * per fragment, so a file read without ChemDraft's embedded document opens such a structure in the document style
 * and its look changes. Its chemistry and coordinates do not. None when every structure is in the document style.
 */
function restyledOnReopenWarnings(document: ChemDraftDocument, documentStyle: CdxmlDocumentStyle, rootMarginWidth: string | undefined,
  format: "cdxml" | "cdx"): CompatibilityConversionWarning[] {
  const reopenedByMargin = new Map<string | undefined, Record<string, unknown> | undefined>();
  const restyled = document.pages.flatMap((page) => page.objects.filter((object): object is MoleculeObject => object.type === "molecule"))
    .filter((molecule) => {
      const ownMarginWidth = cdxmlMarginWidthFromMoleculeStyle(molecule.style);
      const fragmentMarginWidth = ownMarginWidth === rootMarginWidth ? undefined : ownMarginWidth;
      if (!reopenedByMargin.has(fragmentMarginWidth)) {
        reopenedByMargin.set(fragmentMarginWidth, cdxmlReopenedMoleculeStyle(documentStyle,
          fragmentMarginWidth === undefined ? undefined : Number(fragmentMarginWidth)));
      }
      const reopened = reopenedByMargin.get(fragmentMarginWidth);
      return reopened !== undefined && !sameCdxmlDrawingStyle(molecule.style, reopened);
    });
  if (!restyled.length) return [];
  const named = restyled.slice(0, restyledOnReopenNamedLimit).map((molecule) => `"${molecule.id}"`).join(", ");
  const more = restyled.length > restyledOnReopenNamedLimit ? ` and ${restyled.length - restyledOnReopenNamedLimit} more` : "";
  const label = format.toUpperCase();
  return [warning("cdxml.molecule_style_not_document_style",
    `${label} export: ${restyled.length === 1 ? "structure" : `${restyled.length} structures`} ${named}${more} ` +
    `${restyled.length === 1 ? "is" : "are"} drawn in a style other than the document style written on the file's root. ` +
    `${label} states one drawing style for the whole file, so a reader of its settings (another program, or ChemDraft ` +
    `when the file carries no embedded ChemDraft document) opens ${restyled.length === 1 ? "it" : "them"} in the document ` +
    "style and their look changes; chemistry and positions do not. Choose one style for the whole document to keep the look.")];
}

function buildVisiblePageChildren(page: DocumentPage, pageBackgroundColor: string, warnings: CompatibilityConversionWarning[], fonts: CdxmlExportFonts, colors: ExportColorTable, allocator: IdAllocator, unknownObjects: UnknownObjectExportDiagnostics, electronMarkOwners?: ElectronMarkOwners, rootStyleNumbers: Readonly<Record<string, string>> = {}): string {
  const context = createVisibleExportContext(page, pageBackgroundColor, colors, unknownObjects.format === "cdx" ? "CDX" : "CDXML", unknownObjects.embedNativePayload, electronMarkOwners);
  context.rootMarginWidth = rootStyleNumbers.MarginWidth;
  context.rootCurveLineDefaults = cdxmlCurveLineDefaults(rootStyleNumbers);
  const objectsById = new Map(page.objects.map((object) => [object.id, object]));
  const preserveSourceIds = page.objects.some(needsSourceGraphicIds);
  for (const object of page.objects) {
    const sourceId = object.compatibility?.originalId;
    if (preserveSourceIds && sourceId) {
      const exportedId = allocator.sourceId(sourceId);
      context.ids.set(object.id, exportedId);
      context.sourceIds.set(sourceId, exportedId);
      if (exportedId !== sourceId) warnings.push({ code: "cdxml.source_id_remapped", sourceObjectId: object.id,
        message: `CDXML source id "${sourceId}" is duplicated or invalid; exported as "${exportedId}".` });
    }
    if (object.type === "molecule") {
      const sourceBonds = preservedCurveAttributes(object.compatibility?.unknown.cdxmlBondIdsByBondId);
      for (const bond of object.bonds) {
        if (sourceBonds[bond.id]) {
          const id = allocator.sourceId(sourceBonds[bond.id]);
          context.bondIdsByRefKey.set(bondRefKey({ objectId: object.id, bondId: bond.id }), id);
          context.sourceIds.set(sourceBonds[bond.id], id);
          if (id !== sourceBonds[bond.id]) warnings.push({ code: "cdxml.source_id_remapped", sourceObjectId: object.id,
            message: `CDXML source bond id "${sourceBonds[bond.id]}" is duplicated or invalid; exported as "${id}".` });
        }
      }
    }
  }
  const groupedIds = new Set(page.objects.flatMap(object => object.type === "group" ? object.childObjectIds : []));
  const emitted = new Set<string>();
  const emit = (object: DocumentObject): string => {
    if (emitted.has(object.id)) return "";
    emitted.add(object.id);
    if (object.type !== "group") return exportVisibleObject(object, context, allocator, warnings, objectsById, fonts, unknownObjects);
    const attributes = preservedCurveAttributes(object.compatibility?.unknown.attributes);
    attributes.id = idFor(context.ids, object.id, allocator);
    const children = object.childObjectIds.flatMap(id => {
      const child = objectsById.get(id);
      return child ? [emit(child)] : [];
    }).join("");
    return `<group ${xmlAttributes(attributes)}>${children}</group>`;
  };
  const visibleChildren = page.objects.filter(object => !groupedIds.has(object.id)).map(emit).filter(Boolean);
  // Cyclic or multiply-owned native groups still export each drawable at most once.
  for (const object of page.objects) if (!emitted.has(object.id)) visibleChildren.push(emit(object));
  visibleChildren.push(...exportReactionSchemes(page, context, allocator, warnings, objectsById));
  visibleChildren.push(...exportBracketPairs(page, context, allocator, warnings));
  return visibleChildren.length > 0 ? `\n${visibleChildren.map((child) => indent(child, 4)).join("\n")}\n  ` : "";
}

const reactionListAttributes = [
  "ReactionStepReactants", "ReactionStepProducts", "ReactionStepArrows",
  "ReactionStepObjectsAboveArrow", "ReactionStepObjectsBelowArrow", "ReactionStepPlusses"
] as const;
type ReactionListAttribute = typeof reactionListAttributes[number];
const reactionLinkNames: Record<ReactionListAttribute, string> = {
  ReactionStepReactants: "reactants", ReactionStepProducts: "products", ReactionStepArrows: "arrow",
  ReactionStepObjectsAboveArrow: "conditions", ReactionStepObjectsBelowArrow: "conditions", ReactionStepPlusses: "plus"
};
const idListAttributes = new Set(PROPS.filter(([, , kind]) => kind === "ids" || kind === "attachments")
  .map(([, name]) => name));

function xmlAttributes(attributes: Record<string, string>): string {
  return Object.entries(attributes).filter(([name, value]) => /^[A-Za-z_][\w.:-]*$/.test(name)
    && (!idListAttributes.has(name) || value.trim().length > 0))
    .map(([name, value]) => `${name}="${escapeXmlAttribute(value)}"`).join(" ");
}

/** Resolve containers to the same page objects, never clones of a molecule used by another step. */
function reactionReferenceLeaves(rootIds: readonly string[], objects: ReadonlyMap<string, DocumentObject>): DocumentObject[] {
  const pending = [...rootIds].reverse();
  const visited = new Set<string>();
  const leaves: DocumentObject[] = [];
  while (pending.length) {
    const id = pending.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const object = objects.get(id);
    if (!object) continue;
    if (object.type === "group") {
      for (let index = object.childObjectIds.length - 1; index >= 0; index--) pending.push(object.childObjectIds[index]);
    } else {
      leaves.push(object);
    }
  }
  return leaves;
}

function isReactionParticipant(object: DocumentObject): boolean {
  // Explicit role lists may name a reagent by text instead of a molecular graph.
  // Containers resolve above; decorative members of those containers are not participants.
  return ["molecule", "text", "superatom", "r-group-label"].includes(object.type);
}

function importReactionStep(
  scheme: XmlElementView, step: XmlElementView, pageIndex: number, schemeIndex: number, stepIndex: number,
  rootsBySourceId: ReadonlyMap<string, string[]>, objects: ReadonlyMap<string, DocumentObject>,
  supersededBySourceId: ReadonlyMap<string, string>,
  warnings: CompatibilityConversionWarning[],
  sourceFormat: "CDXML" | "CDX"
): ReactionObject | undefined {
  const id = `cdxml_reaction_${pageIndex + 1}_${schemeIndex + 1}_${stepIndex + 1}`;
  const components: ReactionObject["components"] = [];
  const componentKeys = new Set<string>();
  const addComponent = (role: ReactionObject["components"][number]["role"], objectId: string) => {
    const key = `${role}:${objectId}`;
    if (componentKeys.has(key)) return;
    componentKeys.add(key);
    components.push({ role, objectId });
  };
  const conditionsTextObjectIds: string[] = [];
  const arrowObjectIds: string[] = [];
  const plusObjectIds: string[] = [];
  const references: Partial<Record<ReactionListAttribute, string[]>> = {};
  const linkedObjects = new Map<string, DocumentObject>();
  for (const attribute of reactionListAttributes) {
    const roots: string[] = [];
    for (const sourceId of splitCdxmlIdList(step.attributes[attribute])) {
      let targetId = sourceId;
      const visited = new Set<string>();
      // Legacy arrow graphics may be omitted in favour of a modern <arrow>. Resolve their
      // replacement chain to an imported object, retaining the original list in step metadata.
      while (attribute === "ReactionStepArrows" && !rootsBySourceId.get(targetId)?.length
        && supersededBySourceId.has(targetId) && !visited.has(targetId)) {
        visited.add(targetId);
        targetId = supersededBySourceId.get(targetId)!;
      }
      const resolved = rootsBySourceId.get(targetId);
      if (!resolved?.length) {
        const reason = visited.has(targetId) ? ` (SupersededBy cycle at "${targetId}")`
          : visited.size ? ` (SupersededBy missing target or unimported object "${targetId}")` : "";
        warnings.push({ code: "cdxml.reaction_reference_unresolved", sourceObjectId: id,
          message: `${sourceFormat} step ${step.attributes.id ?? id}: ${attribute} id "${sourceId}" does not resolve to an imported object${reason}; the ${reactionLinkNames[attribute]} link could not be resolved. Source text is preserved in compatibility metadata.` });
        continue;
      }
      roots.push(...resolved);
    }
    references[attribute] = roots;
    for (const object of reactionReferenceLeaves(roots, objects)) {
      linkedObjects.set(object.id, object);
      if (attribute === "ReactionStepReactants" || attribute === "ReactionStepProducts") {
        const role = attribute === "ReactionStepReactants" ? "reactant" : "product";
        if (isReactionParticipant(object)) addComponent(role, object.id);
        else warnings.push({ code: "cdxml.reaction_object_role_unsupported", sourceObjectId: id,
          message: `${sourceFormat} step ${step.attributes.id ?? id}: ${attribute} object "${object.compatibility?.originalId ?? object.id}" is ${object.type}; its source reference is preserved in compatibility metadata without assigning a participant role.` });
      } else if (attribute === "ReactionStepArrows") {
        arrowObjectIds.push(object.id);
      } else if (attribute === "ReactionStepPlusses") {
        plusObjectIds.push(object.id);
      } else if (object.type === "molecule") {
        addComponent("agent", object.id);
      } else if (object.type === "text") {
        conditionsTextObjectIds.push(object.id);
      } else {
        warnings.push({ code: "cdxml.reaction_object_role_unsupported", sourceObjectId: id,
          message: `${sourceFormat} step ${step.attributes.id ?? id}: ${attribute} object "${object.compatibility?.originalId ?? object.id}" is ${object.type}; its placement is preserved in compatibility metadata without assigning an agent or condition role.` });
      }
    }
  }
  // Conditions and plus signs alone do not establish a reaction. Keep an unlinked step
  // opaque rather than inventing an empty reaction from its source container or children.
  if (!arrowObjectIds.length && !components.some(component => component.role !== "agent")) return undefined;
  for (const attribute of Object.keys(step.attributes)) {
    if (attribute.startsWith("ReactionStep") && !reactionListAttributes.some(known => known === attribute)) {
      warnings.push({ code: "cdxml.reaction_step_attribute_preserved", sourceObjectId: id,
        message: `${sourceFormat} step ${step.attributes.id ?? id}: ${attribute} is preserved as source metadata; its semantics are not interpreted.` });
    }
  }
  const { id: _schemeId, ...schemeAttributes } = scheme.attributes;
  const { id: _stepId, ...stepAttributes } = step.attributes;
  const extraSchemeChildren = canonicalizeXmlTree(scheme.children.filter(node => elementView(node)?.name !== "step"));
  const extraStepChildren = canonicalizeXmlTree(step.children);
  if (extraStepChildren || (stepIndex === 0 && extraSchemeChildren)) {
    warnings.push({ code: "cdxml.reaction_children_payload_only", sourceObjectId: id,
      message: `${sourceFormat} step ${step.attributes.id ?? id} or its scheme contains unrecognized child content, preserved only in the native payload.` });
  }
  return {
    id, type: "reaction", ...(unionObjectBounds([...linkedObjects.values()]) ?? { x: 0, y: 0, width: 0, height: 0 }),
    rotation: 0, style: {}, components,
    conditionsTextObjectIds: [...new Set(conditionsTextObjectIds)],
    arrowObjectIds: [...new Set(arrowObjectIds)], plusObjectIds: [...new Set(plusObjectIds)],
    mappingState: step.attributes.ReactionStepAtomMap ? "unknown" : "absent",
    compatibility: {
      sourceFormat: "cdxml", originalId: step.attributes.id, warnings: [], unknown: {
        cdxmlSchemeKey: `cdxml_scheme_${pageIndex + 1}_${schemeIndex + 1}`,
        cdxmlSchemeId: scheme.attributes.id,
        cdxmlSchemeAttributes: schemeAttributes, cdxmlStepIndex: stepIndex,
        cdxmlStepAttributes: stepAttributes, cdxmlStepReferences: references,
        ...(extraSchemeChildren ? { cdxmlSchemeExtraChildren: extraSchemeChildren } : {}),
        ...(extraStepChildren ? { cdxmlStepExtraChildren: extraStepChildren } : {})
      }
    }
  };
}

/**
 * An expanded abbreviation's attachment atom has two source ids, the abbreviation node's and the nested
 * atom's own, but its molecule keeps one (`cdxmlAtomIdsByAtomId`). A map id is renamed to the kept id
 * only when the page anchor of the kept id is the same atom of the same molecule; an id without a unique
 * anchor stays as written and is resolved, or dropped with a warning, later. Only the text of the
 * atom-map step attributes changes.
 */
function canonicalizeImportedReactionStepAtomMaps(
  reaction: ReactionObject, anchors: ReadonlyMap<string, Anchor | undefined>, objects: ReadonlyMap<string, DocumentObject>
): void {
  const attributes = reaction.compatibility?.unknown.cdxmlStepAttributes;
  if (!isRecord(attributes)) return;
  const keptIdsByMolecule = new Map<string, Record<string, string>>();
  const keptIds = (objectId: string) => {
    let kept = keptIdsByMolecule.get(objectId);
    if (kept === undefined) {
      const molecule = objects.get(objectId);
      kept = molecule?.type === "molecule" ? preservedCurveAttributes(molecule.compatibility?.unknown.cdxmlAtomIdsByAtomId) : {};
      keptIdsByMolecule.set(objectId, kept);
    }
    return kept;
  };
  const keptSourceId = (sourceId: string) => {
    const anchor = anchors.get(sourceId);
    if (anchor?.kind !== "atom" || anchor.objectId === undefined || anchor.atomId === undefined) return undefined;
    const kept = keptIds(anchor.objectId)[anchor.atomId];
    if (kept === undefined || kept === sourceId) return undefined;
    const keptAnchor = anchors.get(kept);
    return keptAnchor?.kind === "atom" && keptAnchor.objectId === anchor.objectId && keptAnchor.atomId === anchor.atomId ? kept : undefined;
  };
  for (const attribute of reactionStepAtomMapAttributes) {
    const text = attributes[attribute];
    if (typeof text !== "string") continue;
    const canonical = canonicalReactionStepAtomMap(text, keptSourceId);
    if (canonical !== text) attributes[attribute] = canonical;
  }
}

/**
 * Rewrites a step's atom-map lists to the node ids its atoms were exported with. A stored id names an
 * atom of the step's own components (`resolveReactionStepAtomMaps`), so a copied step writes the
 * copy's nodes and a step whose atoms were renumbered (a copy written first claimed their source
 * ids) still writes its own. A pair that cannot be resolved, or whose atom was not written, is
 * dropped with a warning rather than written pointing at another atom.
 */
function exportReactionStepAtomMaps(
  reaction: ReactionObject, attributes: Record<string, string>, context: VisibleExportContext,
  warnings: CompatibilityConversionWarning[], objects: ReadonlyMap<string, DocumentObject>
): void {
  for (const resolution of resolveReactionStepAtomMaps(reaction, objects)) {
    const { attribute } = resolution;
    if (attributes[attribute] === undefined) continue;
    const exported: string[] = [];
    const dropped = [...resolution.dropped];
    for (const edge of resolution.edges) {
      const [fromNode, toNode] = [edge.from, edge.to].map(end => context.atomIdsByObjectId.get(end.objectId)?.get(end.atomId));
      if (fromNode !== undefined && toNode !== undefined) exported.push(fromNode, toNode);
      else dropped.push({ sourceIds: [edge.from.sourceId, edge.to.sourceId], reason: "its atom was not written" });
    }
    if (dropped.length) {
      warnings.push({ code: "cdxml.reaction_atom_map_pair_dropped", sourceObjectId: reaction.id,
        message: `Reaction ${reaction.id}: ${dropped.length} atom-map pair${dropped.length === 1 ? " was" : "s were"} dropped from ${attribute} ` +
          `on export (${dropped.map(edge => `${edge.sourceIds.join("→")}: ${edge.reason}`).join("; ")}); it is not written pointing at another atom.` });
    }
    const value = exported.join(" ");
    if (!value) delete attributes[attribute];
    // Keep the source text (its whitespace too) when every pair is written with its source ids.
    else if (splitCdxmlIdList(attributes[attribute]).join(" ") !== value) attributes[attribute] = value;
  }
}

function exportReactionSchemes(
  page: DocumentPage, context: VisibleExportContext, allocator: IdAllocator,
  warnings: CompatibilityConversionWarning[], objects: ReadonlyMap<string, DocumentObject>
): string[] {
  const ids = context.ids;
  const schemes = new Map<string, { id: string; attributes: Record<string, string>; reactions: ReactionObject[] }>();
  for (const reaction of page.objects) {
    if (reaction.type !== "reaction") continue;
    const source = reaction.compatibility?.unknown;
    const key = typeof source?.cdxmlSchemeKey === "string" ? source.cdxmlSchemeKey : `native_scheme_${page.id}_${reaction.id}`;
    let scheme = schemes.get(key);
    if (!scheme) {
      scheme = {
        id: typeof source?.cdxmlSchemeId === "string" ? allocator.sourceId(source.cdxmlSchemeId) : allocator.next(),
        attributes: preservedCurveAttributes(source?.cdxmlSchemeAttributes), reactions: []
      };
      schemes.set(key, scheme);
    }
    scheme.reactions.push(reaction);
  }
  return [...schemes.values()].map(scheme => {
    scheme.reactions.sort((left, right) => {
      const l = left.compatibility?.unknown.cdxmlStepIndex;
      const r = right.compatibility?.unknown.cdxmlStepIndex;
      return (typeof l === "number" ? l : 0) - (typeof r === "number" ? r : 0);
    });
    const steps = scheme.reactions.map(reaction => {
      const source = reaction.compatibility?.unknown;
      const attributes = preservedCurveAttributes(source?.cdxmlStepAttributes);
      if (source?.cdxmlStepExtraChildren || source?.cdxmlSchemeExtraChildren) {
        warnings.push({ code: "cdxml.reaction_children_payload_only", sourceObjectId: reaction.id,
          message: `Reaction ${reaction.id} has unrecognized source child content preserved only in the native payload.` });
      }
      if (reaction.mappingState === "absent") delete attributes.ReactionStepAtomMap;
      exportReactionStepAtomMaps(reaction, attributes, context, warnings, objects);
      for (const attribute of Object.keys(attributes)) {
        // Opaque atom-map lists follow the same nonempty-list rule as interpreted step lists.
        if (attribute.startsWith("ReactionStep") && !attributes[attribute].trim()) {
          delete attributes[attribute];
          continue;
        }
        if (attribute.startsWith("ReactionStep") && !reactionListAttributes.some(known => known === attribute)) {
          warnings.push({ code: "cdxml.reaction_step_attribute_preserved", sourceObjectId: reaction.id,
            message: reactionStepAtomMapAttributes.some(name => name === attribute)
              ? `Reaction ${reaction.id}: ${attribute} is written from source metadata with each pair pointed at the nodes its atoms were exported as; pairs are not added or re-derived after native edits.`
              : `Reaction ${reaction.id}: ${attribute} is exported opaquely from source metadata; it has not been interpreted or updated for native edits.` });
        }
      }
      const references = isRecord(source?.cdxmlStepReferences) ? source.cdxmlStepReferences : {};
      const sourceRoots = (attribute: ReactionListAttribute): string[] => {
        const value = references[attribute];
        return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
      };
      const aboveIds = new Set(reactionReferenceLeaves(sourceRoots("ReactionStepObjectsAboveArrow"), objects).map(object => object.id));
      const belowIds = new Set(reactionReferenceLeaves(sourceRoots("ReactionStepObjectsBelowArrow"), objects).map(object => object.id));
      const auxiliaryIds = [...reaction.components.filter(component => component.role === "agent").map(component => component.objectId), ...reaction.conditionsTextObjectIds];
      const arrows = reaction.arrowObjectIds ?? [];
      const arrow = objects.get(arrows[0]);
      const arrowY = arrow ? arrow.y + arrow.height / 2 : reaction.y + reaction.height / 2;
      const above: string[] = [], below: string[] = [];
      // Drawables without a native agent/condition role keep their explicit source placement.
      for (const [sourceIds, target] of [[aboveIds, above], [belowIds, below]] as const) {
        for (const id of sourceIds) {
          const object = objects.get(id);
          if (object && object.type !== "molecule" && object.type !== "text") target.push(id);
        }
      }
      for (const id of auxiliaryIds) {
        const object = objects.get(id);
        if (aboveIds.has(id)) above.push(id);
        if (belowIds.has(id)) below.push(id);
        if (!aboveIds.has(id) && !belowIds.has(id)) {
          (object && object.y + object.height / 2 > arrowY ? below : above).push(id);
        }
      }
      const desired: Record<ReactionListAttribute, string[]> = {
        ReactionStepReactants: reaction.components.filter(component => component.role === "reactant").map(component => component.objectId),
        ReactionStepProducts: reaction.components.filter(component => component.role === "product").map(component => component.objectId),
        ReactionStepArrows: arrows, ReactionStepObjectsAboveArrow: above, ReactionStepObjectsBelowArrow: below,
        ReactionStepPlusses: reaction.plusObjectIds ?? []
      };
      // Preserve explicitly linked decorative source objects without assigning them chemistry.
      // This also lets an unchanged mixed group keep its source container id on export.
      for (const attribute of ["ReactionStepReactants", "ReactionStepProducts"] as const) {
        desired[attribute].push(...reactionReferenceLeaves(sourceRoots(attribute), objects)
          .filter(object => !isReactionParticipant(object)).map(object => object.id));
      }
      attributes.id = idFor(ids, reaction.id, allocator);
      for (const attribute of reactionListAttributes) {
        const remaining = new Set(desired[attribute]);
        const exported: string[] = [];
        for (const rootId of sourceRoots(attribute)) {
          const leaves = reactionReferenceLeaves([rootId], objects);
          if (!leaves.length || !leaves.every(object => remaining.has(object.id))) continue;
          exported.push(idFor(ids, rootId, allocator));
          for (const object of leaves) remaining.delete(object.id);
        }
        for (const id of remaining) {
          if (objects.has(id)) exported.push(idFor(ids, id, allocator));
          else warnings.push({ code: "cdxml.reaction_reference_unresolved", sourceObjectId: reaction.id,
            message: `Native reaction ${reaction.id}: ${attribute} object "${id}" is missing; ignored on export.` });
        }
        const value = exported.join(" ");
        if (value) {
          // Keep original list whitespace too when no semantic or id edit requires rewriting it.
          if (splitCdxmlIdList(attributes[attribute]).join(" ") !== value) attributes[attribute] = value;
          else attributes[attribute] ??= value;
        } else delete attributes[attribute];
      }
      if (reaction.mappingState !== "absent" && !attributes.ReactionStepAtomMap) {
        warnings.push({ code: "cdxml.reaction_mapping_payload_only", sourceObjectId: reaction.id,
          message: `Reaction ${reaction.id} has mapping state "${reaction.mappingState}" without an atom map; only the native payload preserves this state.` });
      }
      return `<step ${xmlAttributes(attributes)}/>`;
    }).join("");
    return `<scheme ${xmlAttributes({ ...scheme.attributes, id: scheme.id })}>${steps}</scheme>`;
  });
}

/** A molecule's (first) atom with this id, from a per-molecule map built once per export
 * (a scan of `molecule.atoms` per lone pair made a fragment of many lone-pair atoms quadratic). */
function moleculeAtom(molecule: MoleculeObject, atomId: string, context: VisibleExportContext): MoleculeAtom | undefined {
  const cache = context.atomsById ??= new Map();
  let atoms = cache.get(molecule);
  if (!atoms) {
    cache.set(molecule, atoms = new Map());
    for (const atom of molecule.atoms) if (!atoms.has(atom.id)) atoms.set(atom.id, atom);
  }
  return atoms.get(atomId);
}

function exportLonePair(
  mark: ElectronMarkObject, context: VisibleExportContext, allocator: IdAllocator,
  objects: ReadonlyMap<string, DocumentObject>
): string | undefined {
  if (mark.markKind !== "lone-pair" || mark.width <= 0 || mark.width !== mark.height ||
      Object.keys(mark.style).some(key => !["color", "source", "strokeWidth"].includes(key)) ||
      (mark.style.strokeWidth !== undefined && mark.style.strokeWidth !== 1.5) ||
      (mark.style.color !== undefined && !normalizeHexColorValue(mark.style.color))) return undefined;
  let attachment = "";
  if (mark.anchor.kind === "atom") {
    const linked = exportedMarkAtom(mark, context, allocator, objects);
    if (!linked) return undefined;
    attachment = `<represent object="${linked.nodeId}" attribute="Radical"/>`;
  } else if (mark.anchor.kind !== "point") return undefined;
  // A symbol's BoundingBox stores the center and a size/orientation handle, in that order.
  // Writing a graphic does not change the atom's count of unpaired electrons.
  const radius = mark.width / 2;
  const center = { x: mark.x + radius, y: mark.y + radius };
  const angle = mark.rotation * Math.PI / 180;
  const handle = { x: center.x - radius * Math.cos(angle), y: center.y - radius * Math.sin(angle) };
  const attrs = [`id="${idFor(context.ids, mark.id, allocator)}"`, 'GraphicType="Symbol"', 'SymbolType="LonePair"',
    `BoundingBox="${formatPoint(center)} ${formatPoint(handle)}"`, ...cdxmlColorAttribute(mark.style.color, context.colors)];
  return `<graphic ${attrs.join(" ")}>${attachment}</graphic>`;
}

/** The atom an atom-anchored mark is written against, and its CDXML node id. */
function exportedMarkAtom(
  mark: ElectronMarkObject, context: VisibleExportContext, allocator: IdAllocator,
  objects: ReadonlyMap<string, DocumentObject>
): { atom: MoleculeAtom; nodeId: string } | undefined {
  if (mark.anchor.kind !== "atom") return undefined;
  // An explicit link is written for its commit owner when the caller's owner confirms it. Every other
  // case (no map, no owner, a different atom) keeps the stored link: today the commit owner of an
  // explicit link to a live atom is that atom, so the bytes are the same either way.
  const owner = mark.atomAssociation === "explicit" ? context.electronMarkOwners?.get(mark.id) : undefined;
  const confirmed = owner && owner.objectId === mark.anchor.objectId && owner.atomId === mark.anchor.atomId;
  const { objectId, atomId } = confirmed ? owner : mark.anchor;
  const molecule = objectId && objects.get(objectId);
  const atom = atomId && molecule && molecule.type === "molecule" ? moleculeAtom(molecule, atomId, context) : undefined;
  if (!atom || !molecule || molecule.type !== "molecule") return undefined;
  return { atom, nodeId: idFor(atomIdsForMolecule(molecule, context, allocator), atom.id, allocator) };
}

/** The stroke an imported charge sign draws with: the charge tool's default 1.5 px stroke at its default
 * size, scaled with the mark, so a small source sign keeps its thin strokes. */
function chargeSignStrokeWidthPx(sizePx: number): number {
  return 1.5 * sizePx / nativeChargeMarkSizePx;
}

/** A charge mark that shows its atom's whole charge of exactly +1 or -1 is written as the sign symbol
 * linked to that atom's Charge (the atom still carries Charge=, so the symbol adds no chemistry). The
 * symbol's BoundingBox handle sits one mark size from its centre, the size import reads back. Any other
 * charge mark (a larger charge, part of a charge, a thickness the size does not give) keeps the
 * payload-only path. */
function exportChargeSymbol(
  mark: ElectronMarkObject, context: VisibleExportContext, allocator: IdAllocator,
  objects: ReadonlyMap<string, DocumentObject>
): string | undefined {
  if (mark.markKind !== "charge" || mark.radical || (mark.charge !== 1 && mark.charge !== -1) || mark.rotation !== 0 ||
      !(mark.width > 0) || !Number.isFinite(mark.width) || mark.width !== mark.height ||
      Object.entries(mark.style).some(([key, value]) => value !== undefined && !["color", "source", "strokeWidth"].includes(key)) ||
      (mark.style.color !== undefined && !normalizeHexColorValue(mark.style.color))) return undefined;
  const stroke = mark.style.strokeWidth ?? 1.5;
  if (typeof stroke !== "number" || Math.abs(stroke - chargeSignStrokeWidthPx(mark.width)) > 1e-6 * Math.max(1, stroke)) return undefined;
  const linked = exportedMarkAtom(mark, context, allocator, objects);
  if (!linked || linked.atom.formalCharge !== mark.charge || (linked.atom.markCharge ?? 0) !== mark.charge) return undefined;
  const half = mark.width / 2;
  const center = { x: mark.x + half, y: mark.y + half };
  const symbol = `${mark.chargeStyle === "plain" ? "" : "Circle"}${mark.charge > 0 ? "Plus" : "Minus"}`;
  const attrs = [`id="${idFor(context.ids, mark.id, allocator)}"`, 'GraphicType="Symbol"', `SymbolType="${symbol}"`,
    `BoundingBox="${formatPoint(center)} ${formatPoint({ x: center.x - mark.width, y: center.y })}"`, ...cdxmlColorAttribute(mark.style.color, context.colors)];
  return `<graphic ${attrs.join(" ")}><represent object="${linked.nodeId}" attribute="Charge"/></graphic>`;
}

function exportVisibleObject(
  object: DocumentObject,
  context: VisibleExportContext,
  allocator: IdAllocator,
  warnings: CompatibilityConversionWarning[],
  objectsById: ReadonlyMap<string, DocumentObject>,
  fonts: CdxmlExportFonts,
  unknownObjects: UnknownObjectExportDiagnostics
): string {
  if (object.type === "unknown-compatibility-object" && object.sourceObjectType === "bioshape" && isRecord(object.raw) && isRecord(object.raw.attributes)) {
    return exportBioshape(object, object.raw as BioshapeSource, context, allocator, warnings, unknownObjects);
  }
  const drawnBioshape = object.type === "graphic" ? drawnBioshapeSource(object) : undefined;
  if (object.type === "graphic" && drawnBioshape) {
    return exportBioshape(object, drawnBioshape, context, allocator, warnings, unknownObjects);
  }
  if (object.type === "unknown-compatibility-object" && object.sourceObjectType === "curve") {
    const sourceAttributes = object.compatibility?.unknown.cdxmlCurveAttributes;
    if (isRecord(sourceAttributes)) {
      const attributes = preservedCurveAttributes(sourceAttributes);
      attributes.id = idFor(context.ids, object.id, allocator);
      const sourceColor = object.compatibility?.unknown.cdxmlCurveColor;
      const colorIndex = typeof sourceColor === "string" ? cdxmlColorIndexForHex(sourceColor, context.colors) : undefined;
      if (colorIndex !== undefined) attributes.color = String(colorIndex);
      return curveXml(attributes);
    }
  }
  if (object.type === "table") {
    return exportTableObject(object, context.ids, allocator, warnings, fonts, context.colors);
  }
  if (object.type === "molecule") {
    return exportMoleculeObject(object, context, allocator, warnings);
  }
  if (object.type === "text") {
    return exportTextObject(object, context, allocator, warnings, fonts);
  }
  if (object.type === "plus") {
    return exportTextObject({ ...object, type: "text", text: "+", spans: [] }, context, allocator, warnings, fonts);
  }
  if (object.type === "reaction-arrow") {
    return exportReactionArrowObject(object, context.ids, allocator, objectsById, warnings, context.colors, unknownObjects.format);
  }
  if (object.type === "graphic") {
    return exportGraphicObject(object, context, allocator, warnings);
  }
  if (object.type === "bracket") {
    if (!canExportBracketGlyph(object)) warnings.push({
      code: "cdxml.bracket_geometry_approximated",
      message: `Bracket ${object.id} has unsupported ${object.bracketKind} shape, rotation or tilt; its glyph is approximated by an axis-aligned ${object.bracketKind === "round" ? "round" : object.bracketKind === "curly" ? "curly" : "square"} bounding box.`,
      sourceObjectId: object.id
    });
    const pair = object.pairId ? context.bracketPairs.get(object.pairId) : undefined;
    if (!pair) {
      const records = object.compatibility?.unknown.cdxmlBracketCrossings;
      if (Array.isArray(records)) for (const record of records) if (isRecord(record)) {
        const attrs = preservedCurveAttributes(record.attributes);
        warnings.push({ code: "cdxml.bracket_crossing_dropped", sourceObjectId: object.id,
          message: `Bracket crossing BondID "${attrs.BondID}" has no complete bracket pair and is NOT written.` });
      }
    }
    return exportBracketGlyph(object, context, allocator, pair);
  }
  if (object.type === "reaction") {
    return "";
  }
  if (object.type === "electron-mark") {
    if (isStandardAtomRadicalMark(object, context.page, objectsById, () => context.radicalMarks ??= standardRadicalMarkPageIndex(context.page))) return "";
    const symbol = exportLonePair(object, context, allocator, objectsById) ?? exportChargeSymbol(object, context, allocator, objectsById);
    if (symbol) return symbol;
    warnings.push({
      code: "cdxml.electron_mark_appearance_payload_only",
      message: `${unknownObjects.format.toUpperCase()} export: electron mark ${object.compatibility?.originalId ?? object.id}, including its position, size (${object.width} × ${object.height}), thickness (${object.style.strokeWidth ?? 1.5}) and rotation (${object.rotation}°), ${unknownObjects.embedNativePayload
        ? `is preserved only in the embedded ChemDraft payload; no visible ${unknownObjects.format.toUpperCase()} symbol is written.`
        : "was not saved: this file has no embedded ChemDraft data."}`,
      sourceObjectId: object.id
    });
    if (!unknownObjects.embedNativePayload) {
      unknownObjects.droppedOriginalIds.push(object.compatibility?.originalId ?? object.id);
      unknownObjects.hasDroppedNativeObjects = true;
    }
    return "";
  }
  if (object.type === "unknown-compatibility-object" && isRecord(object.raw) && isRecord(object.raw.attributes)) {
    const attributes = preservedCurveAttributes(object.raw.attributes);
    const sourceId = attributes.id ?? object.compatibility?.originalId ?? object.id;
    if (object.sourceObjectType === "graphic" && attributes.GraphicType === "Bracket") {
      warnings.push({ code: "cdxml.bracket_type_preserved", sourceObjectId: sourceId,
        message: `Bracket ${sourceId} with bracket kind "${attributes.BracketType ?? "unspecified"}" is NOT written to visible export; ${unknownObjects.embedNativePayload
          ? "its source is retained in the native document only."
          : "it was not saved: this file has no embedded ChemDraft data."}` });
      if (!unknownObjects.embedNativePayload) unknownObjects.droppedOriginalIds.push(sourceId);
      return "";
    }
    if (object.sourceObjectType === "bracketedgroup") {
      const groups = [object.raw as unknown as XmlElementView, ...findElements(Array.isArray(object.raw.children) ? object.raw.children : [], "bracketedgroup")];
      for (const group of groups) warnings.push({ code: "cdxml.bracket_group_preserved", sourceObjectId: group.attributes.id ?? sourceId,
        message: `Bracket group ${group.attributes.id ?? sourceId}: bracket usage, repeat count, bracket members and crossing bonds are NOT written to visible export; ${unknownObjects.embedNativePayload
          ? "the source is retained in the native document only."
          : "it was not saved: this file has no embedded ChemDraft data."}` });
      if (!unknownObjects.embedNativePayload) unknownObjects.droppedOriginalIds.push(sourceId);
      return "";
    }
  }
  if (object.type === "mechanism-arrow") {
    warnings.push({
      code: "cdxml.mechanism_payload_only",
      message: `Editable ${object.type} object ${object.compatibility?.originalId ?? object.id} ${unknownObjects.embedNativePayload
        ? `remains in the embedded ChemDraft payload until ${unknownObjects.format === "cdx" ? "CDX" : "CDXML"} mapping is implemented.`
        : "was not saved: this file has no embedded ChemDraft data."}`,
      sourceObjectId: object.id
    });
    if (!unknownObjects.embedNativePayload) {
      unknownObjects.droppedOriginalIds.push(object.compatibility?.originalId ?? object.id);
      unknownObjects.hasDroppedNativeObjects = true;
    }
    return "";
  }
  if (object.type === "unknown-compatibility-object") {
    const originalId = object.compatibility?.originalId ?? object.id;
    const outcome = unknownObjects.embedNativePayload
      ? "is kept in the embedded ChemDraft data but is not drawn in this file."
      : "was not saved: this file has no embedded ChemDraft data.";
    warnings.push({
      code: "cdxml.object_export_unsupported",
      message: `Unrecognized <${object.sourceObjectType}> object ${originalId} from the original file ${outcome}`,
      sourceObjectId: object.id
    });
    if (!unknownObjects.embedNativePayload) unknownObjects.droppedOriginalIds.push(originalId);
    return "";
  }
  warnings.push({
    code: "cdxml.object_export_unsupported",
    message: `Object ${object.compatibility?.originalId ?? object.id} of type "${object.type}" ${unknownObjects.embedNativePayload
      ? `remains available through the embedded ChemDraft payload but is not yet visible ${unknownObjects.format === "cdx" ? "CDX" : "CDXML"}.`
      : "was not saved: this file has no embedded ChemDraft data."}`,
    sourceObjectId: object.id
  });
  if (!unknownObjects.embedNativePayload) {
    unknownObjects.droppedOriginalIds.push(object.compatibility?.originalId ?? object.id);
    unknownObjects.hasDroppedNativeObjects = true;
  }
  return "";
}

type BioshapeSource = { attributes: Record<string, unknown>; children?: unknown };

/** The kept `<bioshape>` element of a drawn bioshape (`importDrawnBioshape`); undefined for any other graphic. */
function drawnBioshapeSource(object: GraphicObject): BioshapeSource | undefined {
  const kept = object.compatibility?.unknown.cdxmlBioshape;
  return isRecord(kept) && isRecord(kept.attributes) ? kept as BioshapeSource : undefined;
}

/**
 * Write an imported `<bioshape>` back from its kept source element, on every visible CDXML and CDX
 * export (ChemDraft data embedded or not), so a figure never loses it: a placeholder's element is in
 * `raw`, a drawn bioshape's in `compatibility.unknown.cdxmlBioshape`. The id is a new one by the
 * writer's rules. A move shifts BoundingBox and every position point by the frame's offset; a color
 * set in ChemDraft replaces color (stroke) and bgcolor (fill) through the export color table; No Fill
 * is written as FillType None (and a fill on a shape the file left unfilled as FillType Solid); a
 * changed stroke width of a drawn bioshape is written as LineWidth. Every other attribute, the
 * per-type shape parameters included, is written as the source had it. Only object tags are kept
 * among its children; anything else is reported. A resize, a rotation, an X/Y tilt, no outline, a
 * gradient or other non-color paint, or (for a drawn bioshape) an edit of the outline's own nodes is
 * not written: the reader draws the type from the source's own size, parameters and colors, and each
 * is reported.
 */
function exportBioshape(
  object: UnknownCompatibilityObject | GraphicObject,
  raw: BioshapeSource,
  context: VisibleExportContext,
  allocator: IdAllocator,
  warnings: CompatibilityConversionWarning[],
  unknownObjects: UnknownObjectExportDiagnostics
): string {
  const source = preservedCurveAttributes(raw.attributes);
  const sourceId = source.id ?? object.compatibility?.originalId ?? object.id;
  const formatName = unknownObjects.format === "cdx" ? "CDX" : "CDXML";
  const attributes: Record<string, string> = { ...source, id: idFor(context.ids, object.id, allocator) };
  const unknown = object.compatibility?.unknown ?? {};

  // The frame the import placed it at against the object's: centers, so a resize from any handle keeps
  // the shape centered where it was. Without a recorded frame (embedded data from an older ChemDraft,
  // whose import placed it elsewhere) no move or resize can be measured: its points are written as they were.
  const frame = storedBioshapeFrame(unknown.cdxmlBioshapeFrame);
  const offset = frame ? { x: object.x + object.width / 2 - (frame.x + frame.width / 2), y: object.y + object.height / 2 - (frame.y + frame.height / 2) } : { x: 0, y: 0 };
  if (Math.abs(offset.x) > 1e-9 || Math.abs(offset.y) > 1e-9) {
    const unmoved = shiftBioshapeAttributes(attributes, { x: cssPxToCdxml(offset.x), y: cssPxToCdxml(offset.y) });
    if (unmoved.length) warnings.push({ code: "cdxml.bioshape_position_not_moved", sourceObjectId: object.id,
      message: `${formatName} export: bioshape ${sourceId} was moved, but its ${unmoved.join(", ")} ${unmoved.length === 1 ? "is" : "are"} malformed and ${unmoved.length === 1 ? "is" : "are"} written unmoved.` });
    else if (![...BIOSHAPE_POSITION_PAIRS, ...BIOSHAPE_POSITION_TRIPLES].some(name => attributes[name] !== undefined)) warnings.push({
      code: "cdxml.bioshape_position_not_moved", sourceObjectId: object.id,
      message: `${formatName} export: bioshape ${sourceId} was moved, but it has no position of its own to move; it is written where the file had it.` });
  }
  // A drawn bioshape was placed turned by the file's own rotation: only a turn away from it is ChemDraft's.
  const importedRotation = typeof unknown.cdxmlBioshapeRotation === "number" ? unknown.cdxmlBioshapeRotation : 0;
  const rotated = Math.abs(normalizeBioshapeRotation(object.rotation - importedRotation)) > 1e-6;
  if ((frame && (Math.abs(object.width - frame.width) > 1e-6 || Math.abs(object.height - frame.height) > 1e-6)) || rotated) {
    warnings.push({ code: "cdxml.bioshape_transform_not_written", sourceObjectId: object.id,
      message: `${formatName} export: bioshape ${sourceId} was resized or rotated in ChemDraft; it is written at its original size and orientation, ${frame ? "centered where it now stands" : "where the file had it"}.` });
  }
  if (object.type === "graphic") {
    const importedNodes = storedBioshapeNodes(unknown.cdxmlBioshapeNodes);
    const reshaped = !frame || !importedNodes || object.data.artPathKind !== "bezier" || object.data.pathClosed !== true
      || !bioshapeNodesFollowFrame(object.data.pathNodes, importedNodes, frame, object);
    if (reshaped) warnings.push({ code: "cdxml.bioshape_outline_not_written", sourceObjectId: object.id,
      message: `${formatName} export: the outline of bioshape ${sourceId} was edited in ChemDraft; it is written as the bioshape type it was, which other programs draw with their own outline.` });
  }

  const style = object.style as Record<string, unknown>;
  // An X/Y tilt is drawn in ChemDraft only: a bioshape has no attribute for it.
  const tilted = [style.tiltXDegrees, style.tiltYDegrees].some(degrees => typeof degrees === "number" && Number.isFinite(degrees) && Math.abs(degrees) > 1e-6);
  if (tilted) warnings.push({ code: "cdxml.bioshape_tilt_not_written", sourceObjectId: object.id,
    message: `${formatName} export: bioshape ${sourceId} was tilted in ChemDraft, which a bioshape cannot store; it is written untilted.` });
  // A drawn bioshape's stroke width: a change from the width it was drawn at is written as LineWidth.
  if (object.type === "graphic" && typeof style.strokeWidth === "number" && Number.isFinite(style.strokeWidth) && style.strokeWidth > 0) {
    const sourceWidth = parseNumber(source.LineWidth);
    const importedWidth = cdxmlToCssPx(sourceWidth !== undefined && sourceWidth > 0 ? sourceWidth : defaultBioshapeLineWidthPoints);
    if (Math.abs(style.strokeWidth - importedWidth) > 1e-6) attributes.LineWidth = formatNumber(cssPxToCdxml(style.strokeWidth));
  }

  const storedColors = isRecord(unknown.cdxmlBioshapeColors) ? unknown.cdxmlBioshapeColors as Record<string, unknown> : {};
  // What the shape is painted with, as the renderer reads it (`bioshapePaint`). A drawn bioshape is
  // drawn in paints of its own from the start (`cdxmlBioshapeStyle`): only a change from them is ChemDraft's.
  const drawnStyle = object.type === "graphic" && isRecord(unknown.cdxmlBioshapeStyle) ? unknown.cdxmlBioshapeStyle : undefined;
  const changed = (paint: BioshapePaint | undefined, drawn: unknown): BioshapePaint | undefined => {
    if (!paint || !drawnStyle) return paint;
    const was = bioshapePaint(undefined, drawn);
    const same = was?.kind === paint.kind && (paint.kind !== "color" || (was.kind === "color" && was.color === paint.color));
    return same ? undefined : paint;
  };
  const stroke = changed(bioshapePaint(style.strokePaint, style.strokeColor) ?? bioshapePaint(undefined, style.color), drawnStyle?.strokeColor);
  const fill = changed(bioshapePaint(style.fillPaint, style.fillColor), drawnStyle?.fillColor);
  // No fill is FillType None; a fill on a shape the file left unfilled is FillType Solid, in bgcolor.
  if (fill?.kind === "none" && !bioshapeUnfilled(attributes)) attributes.FillType = "None";
  if (fill?.kind === "color" && bioshapeUnfilled(attributes)) attributes.FillType = "Solid";
  // A bioshape always has an outline, in one color, and is filled with one color: anything else is
  // written as the file had it, and said so.
  const unwritten: [chosen: string, kept: string][] = [
    ...(stroke?.kind === "none" ? [["no outline", "outline"]] as [string, string][] : []),
    ...(stroke?.kind === "other" ? [["an outline paint other than a plain color", "outline color"]] as [string, string][] : []),
    ...(fill?.kind === "other" ? [["a fill other than a plain color", "fill"]] as [string, string][] : [])
  ];
  if (unwritten.length) warnings.push({ code: "cdxml.bioshape_paint_not_written", sourceObjectId: object.id,
    message: `${formatName} export: bioshape ${sourceId} has ${unwritten.map(([chosen]) => chosen).join(" and ")} in ChemDraft, which a bioshape cannot store; it is written with its original ${unwritten.map(([, kept]) => kept).join(" and ")}.` });
  const strokeColor = stroke?.kind === "color" ? stroke.color : undefined;
  const fillColor = fill?.kind === "color" ? fill.color : undefined;
  for (const [attribute, chosen] of [["color", strokeColor], ["bgcolor", fillColor]] as const) {
    const sourceColor = normalizeBioshapeColor(storedColors[attribute]);
    const color = chosen ?? sourceColor;
    // Absent, or an index the import could not resolve and nothing replaced: written as it was.
    if (!color) continue;
    const index = parseInteger(attributes[attribute]?.trim());
    const sameIndex = color === sourceColor && index !== undefined && (index === 0 ? color === "#000000"
      : index === 1 ? color === "#ffffff" : context.colors[index - 2] === color);
    if (sameIndex) continue;
    const placed = cdxmlColorIndexForHex(color, context.colors);
    if (placed === undefined) delete attributes[attribute];
    else attributes[attribute] = String(placed);
  }

  if (unknownObjects.format === "cdx" && !bioshapeTypeFitsCdx(attributes.BioShapeType)) {
    warnings.push({ code: "cdxml.bioshape_type_not_written", sourceObjectId: object.id,
      message: `CDX export: bioshape ${sourceId} has ${bioshapeType(attributes.BioShapeType).description}, which binary CDX cannot store; the bioshape is written without its type${unknownObjects.embedNativePayload ? " (the embedded ChemDraft data keeps it)" : ""}.` });
  }

  const sourceChildren: readonly unknown[] = Array.isArray(raw.children) ? raw.children : [];
  const { kept, dropped, malformed } = bioshapeChildrenForExport(sourceChildren);
  if (malformed) warnings.push({ code: "cdxml.bioshape_children_malformed", sourceObjectId: object.id,
    message: `${formatName} export: bioshape ${sourceId} keeps ${malformed === 1 ? "a malformed child node" : `${malformed} malformed child nodes`} (not an XML element, text or comment) from its source; ${malformed === 1 ? "it is" : "they are"} skipped, and the rest of the bioshape is written.` });
  if (dropped.length) {
    const names = [...new Set(dropped)];
    warnings.push({ code: "cdxml.bioshape_children_not_written", sourceObjectId: object.id,
      message: `${formatName} export: bioshape ${sourceId} contains ${names.join(", ")} that a bioshape cannot hold; ${dropped.length === 1 ? "it is" : "they are"} not written to the visible file${unknownObjects.embedNativePayload
        ? " (the embedded ChemDraft data keeps them)."
        : " and not saved: this file has no embedded ChemDraft data."}` });
  }
  // Kept object tags get new ids too (and so do any objects inside them), and move with the shape.
  const children = structuredClone(kept);
  const renumber = (tree: OrderedXmlTree) => {
    for (const node of tree) {
      const element = elementView(node);
      if (!element) continue;
      const nodeAttributes = node[":@"];
      if (isRecord(nodeAttributes) && nodeAttributes.id !== undefined) nodeAttributes.id = allocator.next();
      renumber(element.children);
    }
  };
  renumber(children);
  if (Math.abs(offset.x) > 1e-9 || Math.abs(offset.y) > 1e-9) {
    visitVisibleCoordinates(children, (x, y) => ({ x: x + cssPxToCdxml(offset.x), y: y + cssPxToCdxml(offset.y) }));
  }
  const childXml = serializeVisibleTree(children);
  return `<bioshape ${xmlAttributes(attributes)}${childXml ? `>${childXml}</bioshape>` : "/>"}`;
}

function canExportBracketGlyph(object: BracketObject): boolean {
  return ["square", "round", "curly"].includes(object.bracketKind) && object.rotation % 90 === 0 &&
    !(Number(object.style.tiltXDegrees) || Number(object.style.tiltYDegrees));
}

/** CDXML's corners form a directed spine; its right-hand side is the glyph's opening.
 * SVG/page rotation is clockwise: +90 maps the native +x opening to page +y.
 * Use 0/90 plus side as the canonical four facing states. */
function bracketFacingFromBoundingBox(value: string | undefined): { rotation: number; side: "open" | "close" } | undefined {
  if (!value) return undefined;
  const [x1, y1, x2, y2] = value.trim().split(/\s+/).map(Number);
  if (![x1, y1, x2, y2].every(Number.isFinite) || x1 === x2 && y1 === y2) return undefined;
  if (Math.abs(y2 - y1) >= Math.abs(x2 - x1)) return { rotation: 0, side: y1 > y2 ? "open" : "close" };
  return { rotation: 90, side: x1 < x2 ? "open" : "close" };
}

function importedBracketFacing(object: BracketObject) {
  const raw = object.compatibility?.unknown.cdxmlBracket;
  return bracketFacingFromBoundingBox(isRecord(raw) ? preservedCurveAttributes(raw.attributes).BoundingBox : undefined);
}

// A directed box carries facing, but cannot distinguish 180/270 from 0/90 with
// the side reversed. Retain that frame choice so the closing glyph and its SRU
// label do not jump to the partner on reopen. User-defined CDX property 0x4346
// survives visible CDXML and CDX without requiring an embedded native document.
// The standard BoundingBox remains the complete page-space glyph geometry.
const BracketFrameAttribute = "attrib4346";
const BracketFrames = [180, 270].map(rotation => ({ rotation,
  encoded: `|x|${hex(utf8Bytes(`org.chemdraft/bracket-frame.v1:${rotation}`))}` }));

function bracketFrameFromAttributes(attributes: Record<string, string>) {
  const facing = bracketFacingFromBoundingBox(attributes.BoundingBox);
  if (!facing) return { rotation: 0, side: "open" as const };
  const frame = BracketFrames.find(frame => frame.encoded === attributes[BracketFrameAttribute] && frame.rotation % 180 === facing.rotation);
  return frame ? { rotation: frame.rotation, side: facing.side === "open" ? "close" as const : "open" as const } : facing;
}

function formatBracketBoundingBox(object: BracketObject): string {
  // Reuse the renderer's frame-centred transform, including the swapped extents at 90/270.
  // Unsupported transforms retain the existing axis-aligned approximation.
  const frame = ["square", "round", "curly"].includes(object.bracketKind) && object.rotation % 90 === 0 ? object : { ...object, rotation: 0 };
  const points = objectCornerPoints(frame).map(point => transformPointForObject(frame, point));
  if (object.side !== "close") points.reverse();
  return points.flatMap(point => [formatNumber(cssPxToCdxml(point.x)), formatNumber(cssPxToCdxml(point.y))]).join(" ");
}

function hasUnmappedBracketStyle(attributes: Record<string, unknown>): boolean {
  // Every attribute is re-emitted, including appearance that the model does not interpret.
  return attributes.LineType !== undefined || attributes.color !== undefined ||
    attributes.LineWidth !== undefined && Number(attributes.LineWidth) !== cssPxToCdxml(1.5);
}

function bracketSourceState(object: BracketObject): string {
  return JSON.stringify([object.bracketUsage, object.repeatUnit, object.repeatCount, object.label]);
}

function savedBracketSourceState(object: BracketObject): { usage: unknown; repeatUnit: unknown; label: unknown } | undefined {
  const stored = object.compatibility?.unknown.cdxmlBracketState;
  if (typeof stored !== "string") return undefined;
  try {
    const source: unknown = JSON.parse(stored);
    if (!Array.isArray(source) || source.length !== 4) return undefined;
    const [usage, repeatUnit, , label] = source;
    return { usage, repeatUnit, label };
  } catch {
    return undefined;
  }
}

type BracketBounds = Pick<BracketObject, "x" | "y" | "width" | "height">;

function compareBracketGeometry(a: BracketBounds, b: BracketBounds): number {
  return (a.x + a.width / 2) - (b.x + b.width / 2) || (a.y + a.height / 2) - (b.y + b.height / 2) ||
    a.x - b.x || a.y - b.y || a.width - b.width || a.height - b.height;
}

function bracketBoundsInFrame(box: BracketBounds, rotation: number): BracketBounds {
  // Swap page extents about the centre to recover the upright frame of a wide glyph.
  return rotation % 180 === 90 ? { x: box.x + (box.width - box.height) / 2,
    y: box.y + (box.height - box.width) / 2, width: box.height, height: box.width } : box;
}

function retainedBracketUsage(raw: unknown): string | undefined {
  return isRecord(raw) ? preservedCurveAttributes(raw.attributes).BracketUsage : undefined;
}

function resolveSourceBracketUsage(
  pair: readonly BracketObject[], groupUsage: string | undefined
): { name?: string; conflictingGlyphUsages?: string[]; caseOnlyGlyphUsages?: boolean } {
  if (groupUsage !== undefined) return { name: groupUsage };
  const glyphs = pair.flatMap(bracket => {
    const raw = bracket.compatibility?.unknown.cdxmlBracket;
    const attrs = isRecord(raw) ? preservedCurveAttributes(raw.attributes) : {};
    if (!attrs.BracketUsage) return [];
    // Import chose by source geometry. Later moves must not change its interpretation.
    return [{ name: attrs.BracketUsage, bounds: bracketBoundsInFrame(parseBoundingBox(attrs.BoundingBox),
      bracketFrameFromAttributes(attrs).rotation) }];
  }).sort((a, b) => compareBracketGeometry(a.bounds, b.bounds));
  const names = glyphs.map(glyph => glyph.name);
  const [name, other] = names;
  if (name && other && name.toLowerCase() !== other.toLowerCase()) return { conflictingGlyphUsages: names };
  return { name, caseOnlyGlyphUsages: other !== undefined && name !== other };
}

function retainedBracketUsageConflict(pair: readonly BracketObject[], conflictingGlyphUsages: string[] | undefined): string[] | undefined {
  // Older imports may record a known usage. Only edits to usage or repeatUnit resolve the conflict.
  return conflictingGlyphUsages && pair.every(object => {
    const source = savedBracketSourceState(object);
    return source !== undefined && source.usage === (object.bracketUsage ?? null) &&
      source.repeatUnit === (object.repeatUnit ?? null);
  })
    ? conflictingGlyphUsages : undefined;
}

function bracketGeometryKey(object: BracketObject): string {
  return JSON.stringify([object.x, object.y, object.width, object.height, object.rotation, object.bracketKind, object.side]);
}

function preservedBracketChildren(value: unknown, excluded: readonly string[] = []): string {
  if (!Array.isArray(value)) return "";
  return value.map(node => {
    if (!isRecord(node)) return "";
    if (typeof node["#text"] === "string") return escapeXmlText(node["#text"]);
    const name = Object.keys(node).find(key => /^[a-z_][\w.:-]*$/i.test(key) && Array.isArray(node[key]));
    if (!name || excluded.includes(name)) return "";
    return `<${name} ${xmlAttributes(preservedCurveAttributes(node[":@"]))}>${preservedBracketChildren(node[name])}</${name}>`;
  }).join("");
}

function exportBracketGlyph(object: BracketObject, context: VisibleExportContext, allocator: IdAllocator,
  pair: readonly BracketObject[] | undefined): string {
  const raw = object.compatibility?.unknown.cdxmlBracket;
  const attrs = isRecord(raw) ? preservedCurveAttributes(raw.attributes) : {};
  const unchangedGeometry = object.compatibility?.unknown.cdxmlBracketGeometry === bracketGeometryKey(object);
  attrs.id = idFor(context.ids, object.id, allocator);
  attrs.GraphicType = "Bracket";
  attrs.BracketType = object.bracketKind === "round" ? "Round" : object.bracketKind === "curly" ? "Curly" : "Square";
  if (!unchangedGeometry || !attrs.BoundingBox) attrs.BoundingBox = formatBracketBoundingBox(object);
  const frame = canExportBracketGlyph(object) ? BracketFrames.find(frame => frame.rotation === (object.rotation % 360 + 360) % 360) : undefined;
  if (frame) attrs[BracketFrameAttribute] = frame.encoded;
  else delete attrs[BracketFrameAttribute];
  attrs.LineWidth ??= formatNumber(cssPxToCdxml(1.5));
  const sourceColor = object.compatibility?.unknown.cdxmlCurveColor;
  if (typeof sourceColor === "string" && attrs.color !== undefined) {
    const index = cdxmlColorIndexForHex(sourceColor, context.colors);
    if (index !== undefined) attrs.color = String(index);
  }
  if (object.compatibility?.unknown.cdxmlBracketState !== bracketSourceState(object)) {
    const rawGroup = pair?.find(bracket => bracket.side === "close")?.compatibility?.unknown.bracketedGroup;
    const conflict = pair && retainedBracketUsageConflict(pair,
      resolveSourceBracketUsage(pair, retainedBracketUsage(rawGroup)).conflictingGlyphUsages);
    if (!conflict) {
      const sourceUsage = retainedBracketUsage(object.compatibility?.unknown.bracketedGroup) ?? (attrs.BracketUsage || undefined);
      const { cdxmlUsage: usage } = bracketUsageSemantics([object], sourceUsage);
      if (usage) attrs.BracketUsage = usage; else delete attrs.BracketUsage;
    }
  }
  const children = isRecord(raw) ? preservedBracketChildren(raw.children) : "";
  return children ? `<graphic ${xmlAttributes(attrs)}>${children}</graphic>` : `<graphic ${xmlAttributes(attrs)}/>`;
}

type NativeBracketMember = { objectId: string; atomId?: string };
type BracketMember = NativeBracketMember | { sourceId: string };

/** The visible CDXML and binary CDX group before allocating file-local IDs.
 * Keep source-only subscripts and references in the identity checked by request writes. */
export function visibleBracketGroup(pair: readonly BracketObject[], semantics: ReturnType<typeof bracketPairSemantics>,
  membership: RepeatUnitAtomMembership, objectsById: ReadonlyMap<string, DocumentObject>,
  hasExportId: (member: NativeBracketMember) => boolean = () => true) {
  const { closing, label, count } = semantics;
  const source = closing.compatibility?.unknown;
  const raw = source?.bracketedGroup;
  const attrs = isRecord(raw) ? preservedCurveAttributes(raw.attributes) : {};
  const unchanged = pair.every(object => object.compatibility?.unknown.cdxmlBracketState === bracketSourceState(object));
  const sourceUsage = resolveSourceBracketUsage(pair, attrs.BracketUsage);
  const usageConflict = retainedBracketUsageConflict(pair, sourceUsage.conflictingGlyphUsages);
  const usage = usageConflict ? undefined : bracketUsageSemantics(pair, sourceUsage.name).cdxmlUsage;
  const invalidCount = source?.cdxmlBracketInvalidRepeatCount !== undefined;
  const retainSource = unchanged || invalidCount;
  let sruLabel: string | undefined = attrs.SRULabel;
  if (!invalidCount) {
    if (usage === "SRU" && (closing.label !== "" || attrs.SRULabel !== undefined || !unchanged)) sruLabel = label;
    else if (usageConflict) {
      if (savedBracketSourceState(closing)?.label !== (closing.label ?? null)) sruLabel = closing.label;
    } else if (!unchanged) sruLabel = undefined;
  }
  const repeatCount = count !== undefined ? String(count) : retainSource ? attrs.RepeatCount : undefined;
  const membershipUnchanged = pair.every(object => object.compatibility?.unknown.cdxmlBracketMembership === JSON.stringify(object.containedObjectIds));
  const requested = new Set(pair.flatMap(object => object.containedObjectIds));
  const records = source?.cdxmlBracketMembers;
  const members: BracketMember[] = [];
  const dropped: string[] = [];
  for (const sourceId of splitCdxmlIdList(attrs.BracketedObjectIDs)) {
    const record = Array.isArray(records) ? records.find(entry => isRecord(entry) && entry.sourceId === sourceId) : undefined;
    if (isRecord(record) && typeof record.objectId === "string") {
      const object = objectsById.get(record.objectId);
      if (object && (typeof record.atomId === "string"
        ? object.type === "molecule" && object.atoms.some(atom => atom.id === record.atomId)
        : object.type !== "molecule" || membershipUnchanged || requested.has(object.id))) {
        const member = typeof record.atomId === "string" ? { objectId: object.id, atomId: record.atomId } : { objectId: object.id };
        if (hasExportId(member)) {
          members.push(member);
          continue;
        }
      }
    } else if (membershipUnchanged) {
      members.push({ sourceId });
      continue;
    }
    dropped.push(sourceId);
  }
  if (!membershipUnchanged || attrs.BracketedObjectIDs === undefined) {
    for (const { molecule, atomIds } of membership.members) {
      if (requested.has(molecule.id)) members.push({ objectId: molecule.id });
      else for (const atomId of atomIds) members.push({ objectId: molecule.id, atomId });
    }
  }
  return { usage, usageConflict, caseOnlyGlyphUsages: sourceUsage.caseOnlyGlyphUsages, sruLabel, repeatCount, members, dropped,
    hasNonMolecularMember: [...requested].some(id => objectsById.get(id)?.type !== "molecule") };
}

function exportBracketPairs(page: DocumentPage, context: VisibleExportContext, allocator: IdAllocator,
  warnings: CompatibilityConversionWarning[]): string[] {
  const groups: string[] = [];
  const objectsById = new Map(page.objects.map(object => [object.id, object]));
  for (const pair of context.bracketPairs.values()) {
    const semantics = bracketPairSemantics(pair);
    const { closing, count, cdxmlRepeatPattern } = semantics;
    const raw = closing.compatibility?.unknown.bracketedGroup;
    const attrs = isRecord(raw) ? preservedCurveAttributes(raw.attributes) : {};
    if (cdxmlRepeatPattern !== undefined) attrs.PolymerRepeatPattern = cdxmlRepeatPattern;
    else delete attrs.PolymerRepeatPattern;
    const membership = resolveRepeatUnitAtomMembership(pair, page.objects, { atomPosition: transformPointForObject });
    const memberId = ({ objectId, atomId }: NativeBracketMember) => atomId === undefined
      ? context.ids.get(objectId) : context.atomIdsByObjectId.get(objectId)?.get(atomId);
    const group = visibleBracketGroup(pair, semantics, membership, objectsById, member => memberId(member) !== undefined);
    const { usage, usageConflict, caseOnlyGlyphUsages } = group;
    let visibleUsage = usage;
    if (usageConflict) warnings.push({ code: "cdxml.bracket_usage_conflict", sourceObjectId: closing.id,
      message: `Bracket ${closing.id} has conflicting glyph BracketUsage values ${usageConflict.map(name => `"${name}"`).join(" and ")}. Visible export leaves group usage unspecified.` });
    if (context.format === "CDX" && usageConflict) {
      const [first, second] = usageConflict.map(cdxBracketUsageName);
      if (first === undefined || second === undefined || first === second) {
        visibleUsage = "Unspecified";
        warnings.push({ code: "cdx.bracket_usage_conflict_unencodable", sourceObjectId: closing.id,
          message: `Bracket ${closing.id} glyph BracketUsage values ${usageConflict.map(name => `"${name}"`).join(" and ")} cannot be encoded as distinct CDX usages. The group writes Unspecified to preserve the ambiguity and retain the repeat count.` });
      }
    } else if (context.format === "CDX" && caseOnlyGlyphUsages && usage) {
      const binaryUsage = cdxBracketUsageName(usage);
      if (binaryUsage !== usage && (binaryUsage === "SRU" || binaryUsage === "MultipleGroup")) {
        visibleUsage = "Unspecified";
        warnings.push({ code: "cdx.bracket_usage_spelling_normalized", sourceObjectId: closing.id,
          message: `Bracket ${closing.id} BracketUsage "${usage}" normalizes to "${binaryUsage}" in CDX. The group writes Unspecified to preserve its imported usage.` });
      }
    }
    if (group.hasNonMolecularMember) warnings.push({ code: "cdxml.bracket_membership_payload_only", sourceObjectId: closing.id,
      message: `Bracket membership for missing or non-molecule objects is preserved only in the ChemDraft payload; visible ${context.format} membership includes only resolvable molecule and atom references.` });
    for (const sourceId of group.dropped) warnings.push({ code: "cdxml.bracket_member_dropped", sourceObjectId: closing.id,
      message: `Bracket member "${sourceId}" no longer resolves to an exported member and is NOT written.` });
    const exportedMembers = [...new Set(group.members.flatMap(member => {
      if ("sourceId" in member) return [member.sourceId];
      const id = member.atomId === undefined ? idFor(context.ids, member.objectId, allocator) : memberId(member);
      return id ? [id] : [];
    }))];
    if ((usage || usageConflict) && membership.unresolved) {
      warnings.push({ code: "cdxml.bracket_membership_unresolved", sourceObjectId: closing.id,
        message: `Repeat unit membership for bracket ${closing.id} cannot be resolved: ${membership.reason}; visible ${context.format} writes only known members and retained source references, without guessing enclosure.` });
    }
    if (exportedMembers.length) attrs.BracketedObjectIDs = exportedMembers.join(" ");
    else delete attrs.BracketedObjectIDs;
    attrs.id = attrs.id ? allocator.sourceId(attrs.id) : allocator.next();
    if (visibleUsage) attrs.BracketUsage = visibleUsage; else delete attrs.BracketUsage;
    const invalidRepeatCount = closing.compatibility?.unknown.cdxmlBracketInvalidRepeatCount;
    if (group.sruLabel !== undefined) attrs.SRULabel = group.sruLabel; else delete attrs.SRULabel;
    if (group.repeatCount !== undefined) attrs.RepeatCount = group.repeatCount; else delete attrs.RepeatCount;
    if (count !== undefined && invalidRepeatCount !== undefined) {
      warnings.push({ code: "cdxml.bracket_repeat_count_dropped", sourceObjectId: closing.id,
        message: `Bracket RepeatCount "${invalidRepeatCount}" is NOT written because a native repeat count of ${count} replaces it.` });
    }
    const attachments = pair.map(object => {
      const source = object.compatibility?.unknown.cdxmlBracketAttachment;
      const attachmentAttrs = isRecord(source) ? preservedCurveAttributes(source.attributes) : {};
      attachmentAttrs.id = attachmentAttrs.id ? allocator.sourceId(attachmentAttrs.id) : allocator.next();
      attachmentAttrs.GraphicID = idFor(context.ids, object.id, allocator);
      const records = object.compatibility?.unknown.cdxmlBracketCrossings;
      const usedRecords = new Set<unknown>();
      const crossings = (object.crossingBondIds ?? []).flatMap(ref => {
        const molecule = objectsById.get(ref.objectId);
        const bond = molecule?.type === "molecule" ? molecule.bonds.find(bond => bond.id === ref.bondId) : undefined;
        if (!bond) return [];
        const record = Array.isArray(records) ? records.find(record => !usedRecords.has(record) && isRecord(record) && isRecord(record.ref) &&
          record.ref.objectId === ref.objectId && record.ref.bondId === ref.bondId) : undefined;
        if (record) usedRecords.add(record);
        const crossingAttrs = isRecord(record) ? preservedCurveAttributes(record.attributes) : {};
        crossingAttrs.id = crossingAttrs.id ? allocator.sourceId(crossingAttrs.id) : allocator.next();
        crossingAttrs.BondID = cdxmlBondIdForRef(ref, context, allocator);
        if (isRecord(record) && record.bondIdentity === JSON.stringify([bond.fromAtomId, bond.toAtomId])) {
          if (crossingAttrs.InnerAtomID) {
            const atomId = typeof record.innerAtomId === "string" ? record.innerAtomId :
              Object.entries(preservedCurveAttributes(molecule?.compatibility?.unknown.cdxmlAtomIdsByAtomId))
                .find(([, sourceId]) => sourceId === crossingAttrs.InnerAtomID)?.[0];
            const id = atomId ? context.atomIdsByObjectId.get(ref.objectId)?.get(atomId) : undefined;
            if (id) crossingAttrs.InnerAtomID = id;
            else {
              warnings.push({ code: "cdxml.bracket_inner_atom_dropped", sourceObjectId: object.id,
                message: `Bracket crossing InnerAtomID "${crossingAttrs.InnerAtomID}" cannot be resolved to its original atom and is NOT written.` });
              delete crossingAttrs.InnerAtomID;
            }
          }
        } else {
          if (crossingAttrs.InnerAtomID) warnings.push({ code: "cdxml.bracket_inner_atom_dropped", sourceObjectId: object.id,
            message: `Bracket crossing InnerAtomID "${crossingAttrs.InnerAtomID}" no longer matches its bond and is NOT written.` });
          delete crossingAttrs.InnerAtomID;
        }
        return [`<crossingbond ${xmlAttributes(crossingAttrs)}>${isRecord(record) ? preservedBracketChildren(record.children) : ""}</crossingbond>`];
      });
      // An unrelated semantic or membership edit never deletes an opaque crossing.
      if (Array.isArray(records)) for (const record of records) {
        if (!isRecord(record) || usedRecords.has(record)) continue;
        if (record.ref !== undefined) {
          const attributes = preservedCurveAttributes(record.attributes);
          warnings.push({ code: "cdxml.bracket_crossing_dropped", sourceObjectId: object.id,
            message: `Bracket crossing BondID "${attributes.BondID}" was removed or its bond was deleted and is NOT written.` });
          continue;
        }
        const crossingAttrs = preservedCurveAttributes(record.attributes);
        crossingAttrs.id = crossingAttrs.id ? allocator.sourceId(crossingAttrs.id) : allocator.next();
        crossings.push(`<crossingbond ${xmlAttributes(crossingAttrs)}>${preservedBracketChildren(record.children)}</crossingbond>`);
        warnings.push({ code: "cdxml.bracket_crossing_unresolved", sourceObjectId: object.id,
          message: `Bracket crossing BondID "${crossingAttrs.BondID}" is unresolved and remains compatibility data.` });
      }
      return `<bracketattachment ${xmlAttributes(attachmentAttrs)}>${crossings.join("")}${isRecord(source) ? preservedBracketChildren(source.children, ["crossingbond"]) : ""}</bracketattachment>`;
    });
    if (isRecord(raw) && Array.isArray(raw.children)) {
      for (const nested of findElements(raw.children, "bracketedgroup")) {
        warnings.push({ code: "cdxml.bracket_nested_group_preserved", sourceObjectId: nested.attributes.id,
          message: `Nested bracket group ${nested.attributes.id ?? "(unknown)"} is not a native bracket group: bracket usage, repeat count, bracket members and crossing bonds remain source compatibility data only, written as raw children of the outer group.` });
      }
    }
    groups.push(`<bracketedgroup ${xmlAttributes(attrs)}>${attachments.join("")}${isRecord(raw) ? preservedBracketChildren(raw.children, ["bracketattachment"]) : ""}</bracketedgroup>`);
  }
  return groups;
}

function createVisibleExportContext(page: DocumentPage, pageBackgroundColor: string, colors: ExportColorTable, format: VisibleExportContext["format"], embedNativePayload: boolean, electronMarkOwners?: ElectronMarkOwners): VisibleExportContext {
  const crossingPartnerKeysByRefKey = new Map<string, Set<string>>();
  const crossingFrontKeysByRefKey = new Map<string, { front: number; back: number }>();

  page.crossings.forEach((crossing) => {
    const [left, right] = crossing.bonds;
    const leftKey = bondRefKey(left);
    const rightKey = bondRefKey(right);
    appendCrossingPartner(crossingPartnerKeysByRefKey, leftKey, rightKey);
    appendCrossingPartner(crossingPartnerKeysByRefKey, rightKey, leftKey);
    appendCrossingDepthCount(crossingFrontKeysByRefKey, leftKey, sameBondRef(crossing.front, left) ? "front" : "back");
    appendCrossingDepthCount(crossingFrontKeysByRefKey, rightKey, sameBondRef(crossing.front, right) ? "front" : "back");
  });

  return {
    page,
    bracketPairs: bracketPairs(page.objects),
    pageBackgroundColor,
    format,
    embedNativePayload,
    colors,
    ids: new Map(),
    bondIdsByRefKey: new Map(),
    atomIdsByObjectId: new Map(),
    sourceIds: new Map(),
    crossingPartnerKeysByRefKey,
    crossingFrontKeysByRefKey,
    ...(electronMarkOwners ? { electronMarkOwners } : {})
  };
}

function appendCrossingPartner(map: Map<string, Set<string>>, sourceKey: string, partnerKey: string): void {
  const partners = map.get(sourceKey) ?? new Set<string>();
  partners.add(partnerKey);
  map.set(sourceKey, partners);
}

function appendCrossingDepthCount(
  map: Map<string, { front: number; back: number }>,
  key: string,
  direction: "front" | "back"
): void {
  const current = map.get(key) ?? { front: 0, back: 0 };
  current[direction] += 1;
  map.set(key, current);
}

// A symbol may precede its fragment in drawing order. Both must allocate from the same map.
function atomIdsForMolecule(molecule: MoleculeObject, context: VisibleExportContext, allocator: IdAllocator): Map<string, string> {
  const existing = context.atomIdsByObjectId.get(molecule.id);
  if (existing) return existing;
  const atomIds = new Map(Object.entries(preservedCurveAttributes(molecule.compatibility?.unknown.cdxmlAtomIdsByAtomId))
    .map(([atomId, sourceId]) => [atomId, allocator.sourceId(sourceId)]));
  context.atomIdsByObjectId.set(molecule.id, atomIds);
  return atomIds;
}

function exportMoleculeObject(
  molecule: MoleculeObject,
  context: VisibleExportContext,
  allocator: IdAllocator,
  warnings: CompatibilityConversionWarning[]
): string {
  const fragmentId = idFor(context.ids, molecule.id, allocator);
  const atomIds = atomIdsForMolecule(molecule, context, allocator);
  const bondedAtomIds = new Set(molecule.bonds.flatMap((bond) => [bond.fromAtomId, bond.toAtomId]));
  const hasIsotopes = molecule.atoms.some((atom) =>
    atom.isotope !== undefined || atom.element === "D" || atom.element === "T");
  const labels = hasIsotopes
    ? new Map(planMoleculeAtomLabels(molecule).map((plan) => [plan.atom.id, plan.layout.runs]))
    : undefined;
  // Read once per molecule: filtering the source id map for every atom made a large fragment quadratic.
  const sourceAtomIds = preservedCurveAttributes(molecule.compatibility?.unknown.cdxmlAtomIdsByAtomId);
  const atomLines = molecule.atoms.map((atom) => {
    const nodeId = idFor(atomIds, atom.id, allocator);
    const sourceAtomId = sourceAtomIds[atom.id];
    if (sourceAtomId) context.sourceIds.set(sourceAtomId, nodeId);
    // An element symbol chemists write on bonds — "Ar" (aryl), "Ac", "Pr", "Ts" — typed as a label is
    // not that element on a bonded atom, nor an unbonded one carrying the stored group marker.
    // Writing its atomic number would hand every CDXML reader argon or tennessine, so it goes out as
    // its label, the same way any other non-element label does, with a warning. An element that came
    // from a structure (no `labelLiteral`) stays the element and keeps its atomic number: a real
    // Ac–Cl bond is actinium.
    const typedGroupLabel = !bondedAtomIds.has(atom.id) && atom.labelLiteral === true && atom.labelAsGroup === true &&
      bondedElementLabelMeaning(atom.element) !== undefined;
    const bondedMeaning = (bondedAtomIds.has(atom.id) || typedGroupLabel) && atom.labelLiteral === true
      ? bondedElementLabelMeaning(atom.element)
      : undefined;
    const typedGroupMeaning = typedGroupLabel &&
      (nativeTypedLabelIsAcylium(atom.element, atom.formalCharge - (atom.markCharge ?? 0)) ? "the acylium ion" : bondedMeaning);
    const typedGroupVisibleReadsActinium = typedGroupLabel && atom.element === "Ac" &&
      !nativeTypedLabelIsAcylium(atom.element, atom.formalCharge);
    const heavyHydrogen = atom.element === "D" || atom.element === "T";
    const rGroupLabel = atom.element.startsWith("R") && isGenericAtomLabel(atom.element);
    const isotope = atom.element === "D" ? 2 : atom.element === "T" ? 3 : atom.isotope;
    const elementNumber = heavyHydrogen ? 1
      : bondedMeaning === undefined ? atomicNumberForElement(atom.element) : undefined;
    // Element/group homonyms already carry their contextual meaning in Element: a bonded typed
    // Ar is "Ar", while an unbonded Ar is "18". Keep that path rather than making either a nickname.
    const literalLabel = atom.labelLiteral === true && bondedElementLabelMeaning(atom.element) === undefined;
    const attributes = [
      `id="${nodeId}"`,
      `p="${formatPoint(atom)}"`,
      ...cdxmlColorAttribute(moleculePartColor(molecule.style.atomLabelColors, atom.id) ?? molecule.style.atomLabelColor, context.colors)
    ];
    if (typeof atom.z === "number" && Number.isFinite(atom.z)) {
      attributes.push(`xyz="${formatPoint(atom)} ${formatNumber(cssPxToCdxml(atom.z))}"`);
    }
    if (elementNumber !== undefined && atom.element !== "C") {
      attributes.push(`Element="${elementNumber}"`);
    }
    if (isotope !== undefined) {
      attributes.push(`Isotope="${isotope}"`);
    }
    if (rGroupLabel) {
      attributes.push('NodeType="GenericNickname"', 'GenericNickname="R"');
    } else if (elementNumber === undefined) {
      attributes.push(`Element="${escapeXmlAttribute(atom.element)}"`);
      warnings.push(bondedMeaning === undefined
        ? {
            code: "cdxml.atom_element_symbol_exported",
            message: `Atom element "${atom.element}" was exported as a CDXML element label because no atomic number mapping exists.`,
            sourceObjectId: molecule.id, atomIds: [atom.id]
          }
        : typedGroupLabel
          ? {
              code: "cdxml.typed_group_label_exported",
              message: typedGroupVisibleReadsActinium
                ? `Atom "${atom.element}" with charge ${atom.formalCharge > 0 ? "+" : ""}${atom.formalCharge} is ${typedGroupMeaning}, not the element ${atom.element}; a reader without the embedded payload reads the exported label "${atom.element}" with total charge ${atom.formalCharge > 0 ? "+" : ""}${atom.formalCharge} as actinium.`
                : `Atom "${atom.element}" with charge ${atom.formalCharge > 0 ? "+" : ""}${atom.formalCharge} is ${typedGroupMeaning}, not the element ${atom.element}; it was exported as the label "${atom.element}" rather than an atomic number.`,
              sourceObjectId: molecule.id, atomIds: [atom.id]
            }
          : {
              code: "cdxml.bonded_element_label_exported",
              message: `Atom "${atom.element}" on a bond is ${bondedMeaning}, not the element ${atom.element}; it was exported as the label "${atom.element}" rather than an atomic number.`,
              sourceObjectId: molecule.id, atomIds: [atom.id]
            });
    }
    // A side-dependent label ("SCN") has its recorded reading from the side its bond came from
    // (`labelBondSide`). The visible CDXML has only the drawing, so a reader without ChemDraft's
    // embedded document reads the drawn side, which can be the other isomer. Say so, naming the
    // atom (AGENTS.md §7: warn, never degrade quietly).
    const record = atom.labelBondSide;
    const recordedNeighbour = record ? molecule.atoms.find((candidate) => candidate.id === record.atomId) : undefined;
    const drawnSide = recordedNeighbour ? drawnLabelBondSide(atom, [recordedNeighbour]) : undefined;
    if (record && drawnSide && drawnSide !== record.side) {
      const recordedReadingPreservation = context.embedNativePayload ? " ChemDraft's embedded document keeps the recorded reading." : "";
      warnings.push({
        code: "cdxml.label_bond_side_turned",
        message: record.side === "left"
          ? `Label "${atom.element}" on atom ${atom.id} is recorded as its cyano group (bond on the left), but its bond is drawn on the right, so the visible ${context.format} reads as the N-bonded isomer, which imports as an unrecognized group (a bare formula).${recordedReadingPreservation}`
          : `Label "${atom.element}" on atom ${atom.id} is recorded as the N-bonded isomer (a bare formula; bond on the right), but its bond is drawn on the left, so the visible ${context.format} reads as its cyano group.${recordedReadingPreservation}`,
        sourceObjectId: molecule.id
      });
    }
    if (atom.formalCharge !== 0) {
      attributes.push(`Charge="${atom.formalCharge}"`);
    }
    if (atom.markRadicals === 1 || atom.markRadicals === 2) {
      attributes.push(`Radical="${atom.markRadicals === 1 ? "Doublet" : "Triplet"}"`);
    } else if (atom.markRadicals) {
      warnings.push({ code: "cdxml.atom_radical_unsupported", message: `CDXML export: atom ${atom.id} has ${atom.markRadicals} unpaired electrons, which cannot be encoded by Radical.`, sourceObjectId: molecule.id, atomIds: [atom.id] });
    }
    // NumHydrogens is the standard CDXML atom constraint, understood without ChemDraft's native
    // payload. Keep aromatic display (Order=1.5) while preserving the source's chosen N–H site.
    // In particular, zero is a constraint too; omitting it reopens the tautomer choice, and on an
    // ordinary atom (a kept count that disagrees with the derived one) adds the implicit H back.
    if (atom.hydrogenCount !== undefined) {
      attributes.push(`NumHydrogens="${atom.hydrogenCount}"`);
    }
    if (rGroupLabel || literalLabel) {
      // A regenerated literal node must retain its label semantics too, including any explicit
      // NumHydrogens. Element text alone does not identify a literal label to a CDXML reader.
      if (literalLabel && !rGroupLabel) attributes.push('NodeType="GenericNickname"', `GenericNickname="${escapeXmlAttribute(atom.element)}"`);
      return `<n ${attributes.join(" ")}><t><s>${escapeXmlText(atom.element)}</s></t></n>`;
    }
    if (isotope !== undefined) {
      const label = (labels?.get(atom.id) ?? []).map((run) => {
        // CDXML font-face bits: 0x40 superscript, 0x20 subscript, as for table text.
        const face = run.script === "superscript" ? ' face="64"'
          : run.script === "subscript" ? ' face="32"' : "";
        return `<s${face}>${escapeXmlText(run.text)}</s>`;
      }).join("");
      return `<n ${attributes.join(" ")}><t>${label}</t></n>`;
    }
    return `<n ${attributes.join(" ")}/>`;
  });
  const bondLines = molecule.bonds.map((bond) => exportBond(bond, molecule, atomIds, context, allocator, warnings));

  const warnMetadata = (nodes: CdxElement[] = []) => {
    const visibleStereo = new Map<string, string>();
    const visit = (node: CdxElement) => {
      if (node.name === "n" && node.attrs.AS) visibleStereo.set(node.attrs.id, node.attrs.AS.trim().toUpperCase());
      node.kids.forEach(visit);
    };
    nodes.forEach(visit);
    const missingStereo = molecule.chemistry?.stereochemistry.some(value => {
      const split = value.lastIndexOf(":");
      return visibleStereo.get(atomIds.get(value.slice(0, split)) ?? "") !== value.slice(split + 1);
    });
    // Radical attributes, plus a lone hydrogen atom's implied radical (H•): it is written as a bare H
    // node and read back as H• by the same rule (`atomImpliedRadicalCount`), so nothing is lost.
    const visibleRadicals = moleculeRadicalCount(molecule.atoms, molecule.bonds);
    const missingRadicals = (molecule.chemistry?.radicalCount ?? 0) > visibleRadicals;
    if (!missingRadicals && !missingStereo) return;
    warnings.push({
      code: "cdxml.molecule_metadata_payload_only",
      message: [
        ...(missingRadicals ? ["The molecule's radical count is not fully represented by CDXML atom Radical attributes; this data is kept in ChemDraft's embedded data."] : []),
        ...(missingStereo ? ["The molecule's stereochemistry assignment is not represented by CDXML atom assignments; this data is kept in ChemDraft's embedded data."] : [])
      ].join(" "),
      sourceObjectId: molecule.id
    });
  };

  // The molecule's own bond margin, as import read it from the file's MarginWidth (root, page, group or
  // fragment), goes back on its fragment, so opening and saving a file keeps it. The root's margin, which
  // the document style declares, is inherited rather than repeated on every fragment.
  const ownMarginWidth = cdxmlMarginWidthFromMoleculeStyle(molecule.style);
  const marginWidth = ownMarginWidth === context.rootMarginWidth ? undefined : ownMarginWidth;
  const contents = [
    `<fragment id="${fragmentId}" BoundingBox="${formatBoundingBox(molecule)}"${marginWidth === undefined ? "" : ` MarginWidth="${marginWidth}"`}>`,
    ...atomLines.map((line) => indent(line, 2)),
    ...bondLines.map((line) => indent(line, 2)),
    "</fragment>"
  ].join("\n");
  if (!molecule.superatoms.length && !molecule.compatibility?.unknown.cdxmlAbbreviations &&
      !molecule.atoms.some(atom => atom.schemeAbbreviation)) {
    warnMetadata();
    return contents;
  }
  const root = cdxElementFromOrderedTree(parseCdxml(`<CDXML>${contents}</CDXML>`));
  const restored = restoreCdxmlAbbreviations(root.kids[0], molecule, atomIds, () => allocator.next(), warnings, positionRetainedAtomLabel);
  // These diagnostics describe the discarded generated node, not the merged source node.
  for (let index = warnings.length - 1; index >= 0; index--) {
    const warning = warnings[index];
    if (warning.sourceObjectId === molecule.id && warning.atomIds?.some(id => restored.has(id)) &&
        ["cdxml.atom_element_symbol_exported", "cdxml.bonded_element_label_exported"].includes(warning.code)) warnings.splice(index, 1);
  }
  warnMetadata(root.kids);
  return cdxElementToCdxml(root.kids[0]);
}

function exportBond(
  bond: MoleculeBond,
  molecule: MoleculeObject,
  atomIds: ReadonlyMap<string, string>,
  context: VisibleExportContext,
  allocator: IdAllocator,
  warnings: CompatibilityConversionWarning[]
): string {
  const nativeRef = { objectId: molecule.id, bondId: bond.id };
  const nativeRefKey = bondRefKey(nativeRef);
  const bondId = cdxmlBondIdForRef(nativeRef, context, allocator);
  // A native dative bond (single + dashed) keeps its meaning in CDXML, which has an order for it;
  // written as Order="1" it read back — in ChemDraw or RDKit — as an ordinary covalent single bond.
  const order = isDativeBond(bond) ? "dative" : cdxmlBondOrder(bond, molecule, warnings);
  const attributes = [
    `id="${bondId}"`,
    `B="${atomIds.get(bond.fromAtomId) ?? escapeXmlAttribute(bond.fromAtomId)}"`,
    `E="${atomIds.get(bond.toAtomId) ?? escapeXmlAttribute(bond.toAtomId)}"`,
    `Order="${escapeXmlAttribute(order)}"`,
    ...cdxmlColorAttribute(moleculePartColor(molecule.style.bondColors, bond.id) ?? molecule.style.bondColor, context.colors)
  ];
  const attachmentRecords = molecule.compatibility?.unknown.cdxmlAbbreviationAttachmentsByBondId;
  const attachment = isRecord(attachmentRecords) ? attachmentRecords[bond.id] : undefined;
  if (isRecord(attachment) && attachment.fromAtomId === bond.fromAtomId && attachment.toAtomId === bond.toAtomId) {
    for (const key of ["BeginAttach", "EndAttach"] as const) {
      if (typeof attachment[key] === "string") attributes.push(`${key}="${escapeXmlAttribute(attachment[key])}"`);
    }
  }
  if (bond.order === "double" && bond.stereo === "either") {
    // Wavy on a double bond means crossed/E/Z-unspecified, regardless of its coordinates.
    attributes.push('Display="Wavy"');
    if (bond.display?.bondStyle) {
      warnings.push({
        code: "cdxml.open_double_bond_style_native_only",
        message: `E/Z-unspecified double bond ${bond.id} is written with Display="Wavy"; its ${bond.display.bondStyle} style is kept only in the native payload.`,
        sourceObjectId: molecule.id,
        bondIds: [bond.id]
      });
    }
  } else {
    const bondStyle = cdxmlBondDisplayForBondStyle(bond.display);
    if (bondStyle) {
      attributes.push(`Display="${bondStyle}"`);
    }
    if (bond.order === "double" && bond.display?.bondStyle === "dashed-second-line") {
      attributes.push('Display2="Dash"');
    }
  }
  if (bond.display?.doubleBondSide && bond.display.doubleBondSide !== "automatic") {
    attributes.push(`DoublePosition="${cdxmlDoublePositionName(bond.display.doubleBondSide)}"`);
  }
  const crossingPartnerIds = [...(context.crossingPartnerKeysByRefKey.get(nativeRefKey) ?? [])]
    .map((partnerKey) => cdxmlBondIdForRef(bondRefFromKey(partnerKey), context, allocator));
  if (crossingPartnerIds.length > 0) {
    attributes.push(`CrossingBonds="${crossingPartnerIds.map(escapeXmlAttribute).join(" ")}"`);
    const z = cdxmlCrossingZForRef(nativeRefKey, context, molecule.id, warnings);
    if (z) {
      attributes.push(`Z="${z}"`);
    }
  }
  return `<b ${attributes.join(" ")}/>`;
}

function cdxmlBondIdForRef(ref: BondRef, context: VisibleExportContext, allocator: IdAllocator): string {
  const key = bondRefKey(ref);
  const existing = context.bondIdsByRefKey.get(key);
  if (existing) {
    return existing;
  }
  const allocated = allocator.next();
  context.bondIdsByRefKey.set(key, allocated);
  return allocated;
}

function cdxmlCrossingZForRef(
  refKey: string,
  context: VisibleExportContext,
  sourceObjectId: string,
  warnings: CompatibilityConversionWarning[]
): "1" | "2" | undefined {
  const counts = context.crossingFrontKeysByRefKey.get(refKey);
  if (!counts) {
    return undefined;
  }
  if (counts.front > 0 && counts.back > 0) {
    warnings.push({
      code: "cdxml.crossing_z_conflict",
      message: "A bond is over one crossing and under another; CDXML Z was exported as the dominant visible depth with a warning.",
      sourceObjectId
    });
  }
  return counts.front >= counts.back ? "2" : "1";
}

function exportTableObject(
  table: TableObject,
  ids: Map<string, string>,
  allocator: IdAllocator,
  warnings: CompatibilityConversionWarning[],
  fonts: CdxmlExportFonts,
  colors: ExportColorTable
): string {
  const layout = planTableLayout(table);
  const style = nativeTextStyleFromObjectStyle(table.style);
  // Every font= names an entry of the one font table: the table's own font, else the fallback
  // exportCdxmlFonts registered for it. With neither (no font listed at all), runs name no font.
  const font = lookupCdxmlFont(fonts.byName, style.fontFamily)?.id ?? fonts.tableFallbackFontId;
  const fontAttribute = font === undefined ? "" : ` font="${font}"`;
  const texts: string[] = [];
  const writeLines = (lines: typeof layout.cells[number]["lines"], fontSizePx: number) => {
    for (const line of lines) {
      const runs = line.pieces.flatMap(piece => piece.runs);
      if (!runs.some(run => run.text.length > 0)) continue;
      const first = line.pieces[0];
      const after = line.pieces.length === 2 ? line.pieces[1].runs : [];
      const afterWidth = after.reduce((sum, run) => sum + measureTextRun(run.text, {
        fontSizePx: run.script === "normal" && typeof run.style.fontSizePx === "number" ? run.style.fontSizePx : fontSizePx,
        fontWeight: typeof run.style.fontWeight === "number" ? run.style.fontWeight : style.fontWeight,
        script: run.script
      }) + [...run.text].length * (typeof run.style.letterSpacingPx === "number" ? run.style.letterSpacingPx : style.letterSpacingPx), 0);
      const justification = first.anchor === "end" ? "Right" : first.anchor === "middle" ? "Center" : "Left";
      const runXml = runs.map(run => {
        const weight = typeof run.style.fontWeight === "number" ? run.style.fontWeight : style.fontWeight;
        const italic = typeof run.style.fontStyle === "string" ? run.style.fontStyle : style.fontStyle;
        const face = (weight >= 600 ? 1 : 0) + (italic === "italic" ? 2 : 0) +
          (run.script === "subscript" ? 32 : run.script === "superscript" ? 64 : 0);
        const size = run.script === "normal" && typeof run.style.fontSizePx === "number" ? run.style.fontSizePx : fontSizePx;
        return `<s${fontAttribute} size="${formatNumber(cssPxToCdxml(size))}" face="${face}"${cdxmlColorAttribute(run.style.color ?? style.color, colors).map(attribute => ` ${attribute}`).join("")}>${escapeXmlText(run.text)}</s>`;
      }).join("");
      texts.push(`<t id="${allocator.next()}" p="${formatPoint({ x: first.x + afterWidth, y: line.baselineY })}" Justification="${justification}">${runXml}</t>`);
    }
  };
  if (layout.captionBox) writeLines(layout.captionBox.lines, style.fontSizePx * 0.9);
  layout.cells.forEach(cell => writeLines(cell.lines, style.fontSizePx));
  layout.footnoteBoxes.forEach(box => writeLines(box.lines, style.fontSizePx * 0.9));
  const lines = layout.rules.map(rule => exportGraphicAsCdxmlGraphic({
    id: table.id, type: "graphic", graphicKind: "line", x: rule.x1, y: rule.y1,
    width: rule.x2 - rule.x1, height: rule.y2 - rule.y1, rotation: 0,
    style: { strokeWidth: rule.widthPx, strokeColor: style.color }, data: {}
  }, allocator.next(), warnings, colors));
  const caption = [...(table.caption?.text ?? "").replace(/\s+/gu, " ").trim()];
  const tableName = caption.length > 0
    ? `Table "${caption.length > 40 ? `${caption.slice(0, 39).join("")}…` : caption.join("")}"`
    : "The table";
  warnings.push({
    code: "cdxml.table_approximated",
    message: `${tableName} was written as ${texts.length} text objects and ${lines.length} lines, so other programs will not edit it as a table; ChemDraft reopens it exactly from the embedded ChemDraft payload.`,
    sourceObjectId: table.id
  });
  if (table.rotation !== 0) warnings.push({
    code: "cdxml.table_rotation_approximated",
    message: `${tableName} was exported without its rotation.`,
    sourceObjectId: table.id
  });
  return `<group id="${idFor(ids, table.id, allocator)}">${texts.join("")}${lines.join("")}</group>`;
}

// Position is separate: moving text can translate the source coordinates without discarding runs.
function textSourceState(text: TextObject): string {
  return JSON.stringify([text.text, text.spans, text.style, text.width, text.height, text.rotation]);
}

// CDXML stores the baseline independently of the editable text frame. Keep the source
// inset when placing the current runs, including after the user translates a caption.
function exportFramedCaption(text: TextObject, id: string, fonts: CdxmlExportFonts, colors: ExportColorTable,
  warnings: CompatibilityConversionWarning[], format: string): string | undefined {
  const a = preservedCurveAttributes(text.compatibility?.unknown.sourceCdxmlAttributes);
  const box = parseCaptionBoundingBox(a.BoundingBox);
  const baseline = parseCaptionPoint(a.p);
  if (!baseline || (!box && a.BoundingBox !== undefined) || text.rotation ||
      Object.keys(a).some(key => !["id", "p", "BoundingBox", "Justification", "color"].includes(key))) return undefined;
  const alignments: Record<string, string> = { left: "Left", center: "Center", right: "Right", justify: "Full" };
  const alignment = alignments[String(text.style.textAlign ?? "left")];
  if (!alignment || (text.style.lineHeight ?? 1.2) !== 1.2 || (text.style.letterSpacingPx ?? 0) !== 0 ||
      (text.style.paragraphSpacingPx ?? 0) !== 0) return undefined;
  const runKeys = ["fontFamily", "fontSizePx", "fontWeight", "fontStyle", "textDecoration", "color"];
  if (Object.keys(text.style).some(k => ![...runKeys, "textAlign", "lineHeight", "letterSpacingPx", "paragraphSpacingPx"].includes(k))) return undefined;
  const runs: string[] = [];
  for (const span of textObjectSpansForRendering(text)) {
    if (Object.keys(span.style).some(k => !runKeys.includes(k))) return undefined;
    const style = { ...text.style, ...span.style };
    // A name lookup, not a scan of the font table per run: Save As stays linear like opening.
    const font = lookupCdxmlFont(fonts.byName, style.fontFamily);
    if (!font || typeof style.fontSizePx !== "number" || !(style.fontSizePx > 0) ||
        ![400, 700].includes(Number(style.fontWeight ?? 400)) ||
        !["normal", "italic"].includes(String(style.fontStyle ?? "normal")) ||
        !["none", "underline"].includes(String(style.textDecoration ?? "none")) ||
        (style.color !== undefined && !normalizeHexColorValue(style.color))) return undefined;
    const face = (style.fontWeight === 700 ? 1 : 0) | (style.fontStyle === "italic" ? 2 : 0) |
      (style.textDecoration === "underline" ? 4 : 0) | (span.script === "subscript" ? 32 : span.script === "superscript" ? 64 : 0);
    const attrs = [`font="${font.id}"`, `size="${formatNumber(cssPxToCdxml(style.fontSizePx))}"`, `face="${face}"`,
      ...cdxmlColorAttribute(style.color, colors, "")];
    runs.push(`<s ${attrs.join(" ")}>${escapeXmlText(span.text)}</s>`);
  }
  // The converter's editable frame can be wider than the ink bounds. Their aligned
  // edges (or centers) coincide. Reuse the baseline offset inside those ink bounds.
  if (!box) {
    // With only p, the source supplies a baseline, not an ink rectangle.
    const origin = pointMetadata(text.compatibility?.unknown.cdxmlTextFrameOrigin);
    const ascent = Math.max(Number(text.style.fontSizePx) || 0,
      ...text.spans.map(span => Number(span.style.fontSizePx) || 0));
    const p = origin ? { x: baseline.x + text.x - origin.x, y: baseline.y + text.y - origin.y }
      : { x: text.x, y: text.y + ascent };
    return `<t ${xmlAttributes({ id, p: formatPoint(p), Justification: alignment })}>${runs.join("")}</t>`;
  }
  const factor = a.Justification === "Center" ? 0.5 : a.Justification === "Right" ? 1 : 0;
  const saved = text.compatibility?.unknown.cdxmlTextFrameSize;
  // A non-finite saved size (compatibility data is not schema-checked) is ignored, so BoundingBox never takes a NaN.
  const savedSize = (key: "width" | "height") => isRecord(saved) && typeof saved[key] === "number" && Number.isFinite(saved[key]) ? saved[key] : undefined;
  const unusable = saved === undefined ? [] : !isRecord(saved) ? ["width", "height"]
    : (["width", "height"] as const).filter(key => saved[key] !== undefined && savedSize(key) === undefined);
  if (unusable.length) {
    warnings.push({ code: "cdxml.text_frame_size_invalid", sourceObjectId: text.id,
      message: `${format} export: text ${text.id} has a saved caption frame ${unusable.join(" and ")} that is not a finite number; ` +
        `it was ignored, and the caption's BoundingBox ${unusable.join(" and ")} was recomputed from its source frame and current size.` });
  }
  const resized = (source: number, current: number, before: number | undefined) =>
    before !== undefined ? Math.max(0, source + current - before) : Math.min(source, current);
  const width = resized(box.width, text.width, savedSize("width"));
  const height = resized(box.height, text.height, savedSize("height"));
  const x = text.x + factor * (text.width - width), y = text.y;
  return `<t ${xmlAttributes({ id, p: formatPoint({ x: x + baseline.x - box.x, y: y + baseline.y - box.y }),
    BoundingBox: [formatPoint({ x, y }), formatPoint({ x: x + width, y: y + height })].join(" "),
    Justification: alignment })}>${runs.join("")}</t>`;
}

function exportTextObject(text: TextObject, context: VisibleExportContext, allocator: IdAllocator, warnings: CompatibilityConversionWarning[], fonts: CdxmlExportFonts): string {
  const { ids, colors, format } = context;
  const textId = idFor(ids, text.id, allocator);
  const source = text.compatibility?.unknown.cdxmlTextElement;
  const framedCaption = () => {
    if (!fonts.plainCaptionIds.has(text.id)) return exportFramedCaption(text, textId, fonts, colors, warnings, format);
    if (!fonts.captionRunLimitWarned) {
      fonts.captionRunLimitWarned = true;
      warnings.push({ code: "cdxml.document_caption_runs_limited", sourceObjectId: text.id,
        message: `${format} export: the captions in this document have more than ${cdxmlLimits.documentCaptionRuns} styled runs ` +
          `in total; from text ${text.id} on, captions past that total were written as plain styled text, without their caption frame and run fonts.` });
    }
    return undefined;
  };
  const plainCaption = fonts.plainCaptionIds.has(text.id);
  // Its source runs name a font that is not written (exportCdxmlFonts reports it once).
  let fontNotWritten = text.compatibility?.unknown.cdxmlTextFontOmitted === true;
  if (typeof source === "string") {
    // A caption past the cap skips the unchanged-source copy too, which would write its frame and run fonts.
    if (!plainCaption && !fontNotWritten && text.compatibility?.unknown.cdxmlTextNativeState === textSourceState(text)) {
      // Reparse our serialized source rather than injecting compatibility data as unchecked XML.
      try {
        const tree = parseCdxml(source);
        const node = tree.find(node => elementView(node)?.name === "t");
        const element = node && elementView(node);
        const runFonts = element ? findElements([node!], "s").flatMap(run => run.attributes.font === undefined ? [] : [run.attributes.font]) : [];
        fontNotWritten = runFonts.some(id => fonts.notWrittenIds.has(id));
        // Not in the font warning: say once why such a text was not copied.
        if (!fontNotWritten && runFonts.some(id => fonts.unwritableIds.has(id))) {
          fontNotWritten = true;
          if (!fonts.unwritableIdWarned) {
            fonts.unwritableIdWarned = true;
            const labels = [...new Set([...fonts.unwritableIds].map(cdxmlFontIdLabel))];
            const named = labels.slice(0, 10).join(" or ") + (labels.length > 10 ? ` and ${labels.length - 10} more` : "");
            warnings.push({ code: "cdxml.font_id_out_of_range", sourceObjectId: text.id,
              message: `${format} export: from text ${text.id} on, unchanged text whose source runs name font ${named} ` +
                `(font ids are numbers below ${cdxmlLimits.fontId}) was not copied from its source; it was written from its current ` +
                "text and styles, its fonts under ids that can be written." });
          }
        }
        // Older documents kept a malformed or non-finite p or BoundingBox verbatim; never copy one back out.
        const malformedGeometry = node !== undefined && hasMalformedCaptionCoordinates([node]);
        if (node && element && !fontNotWritten && !malformedGeometry) {
          node[":@"] = { ...element.attributes, id: textId };
          const point = pointMetadata(text.compatibility?.unknown.cdxmlTextFrameOrigin) ?? parseCdxmlPoint(element.attributes.p);
          const dx = cssPxToCdxml(text.x - point.x), dy = cssPxToCdxml(text.y - point.y);
          if (dx || dy) {
            visitVisibleCoordinates([node], (x, y) => ({ x: x + dx, y: y + dy }));
            if (!element.attributes.p) (node[":@"] as Record<string, string>).p = formatPoint(text);
          }
          return serializeVisibleTree([node]);
        }
      } catch {
        // Invalid compatibility data must not prevent the current native text from being written.
      }
    }
    const edited = framedCaption();
    if (edited) return edited;
    // The document's one cap warning (or font warning) already says why this caption lost its source formatting.
    if (!plainCaption && !fontNotWritten) warnings.push({ code: "cdxml.text_source_formatting_not_kept", sourceObjectId: text.id,
      message: `Text ${text.id} (source ${text.compatibility?.originalId ?? "<unnamed>"}) was edited or its source text is unavailable; source formatting was not kept. The current native text is written.` });
  }
  if (typeof source !== "string") {
    const caption = framedCaption();
    if (caption) return caption;
  }
  const unsupportedTextStyle = (style: Record<string, unknown>) =>
    Object.entries(style).some(([key, value]) => key === "fontWeight" ? value !== 400 && value !== 700
      : key === "fontStyle" ? value !== "normal" && value !== "italic" : key !== "color") ||
    typeof style.color === "string" && normalizeHexColor(style.color) === undefined;
  const styledSpan = text.spans.some(span => unsupportedTextStyle(span.style));
  const styledObject = [
    "fontFamily", "fontSizePx", "fontWeight", "fontStyle", "textDecoration",
    "textAlign", "letterSpacingPx", "lineHeight", "paragraphSpacingPx"
  ].some(key => Object.hasOwn(text.style, key));
  if (styledSpan || styledObject || typeof text.style.color === "string" && normalizeHexColor(text.style.color) === undefined) {
    warnings.push({
      code: "cdxml.text_format_native_only",
      message: `Some text formatting is preserved only in the embedded ChemDraft payload; the visible ${format} keeps per-character (run) colors, bold/italic and subscript/superscript, but not formatting applied to the whole text box (font, size, bold, italic, alignment, spacing), and may look different in other apps.`,
      sourceObjectId: text.id
    });
  }
  const color = cdxmlColorAttribute(text.style.color, colors);
  const content = text.spans.length === 0 ? escapeXmlText(text.text)
    : textObjectSpansForRendering(text).map((span) => {
        const faceBits = (typeof span.style.fontWeight === "number" && span.style.fontWeight >= 600 ? 1 : 0)
          | (span.style.fontStyle === "italic" ? 2 : 0)
          | (span.script === "subscript" ? 32 : span.script === "superscript" ? 64 : 0);
        const face = faceBits ? ` face="${faceBits}"` : "";
        // Keep an explicit run colour when the parent has no explicit colour, including black.
        const runColor = cdxmlColorAttribute(span.style.color, colors, normalizeHexColorValue(text.style.color) ?? "");
        return `<s${face}${runColor.length ? ` ${runColor.join(" ")}` : ""}>${escapeXmlText(span.text)}</s>`;
      }).join("");
  return `<t id="${textId}" p="${formatPoint({ x: text.x, y: text.y })}"${color.length ? ` ${color.join(" ")}` : ""}>${content}</t>`;
}

function exportReactionArrowObject(
  arrow: ArrowObject,
  ids: Map<string, string>,
  allocator: IdAllocator,
  objectsById: ReadonlyMap<string, DocumentObject>,
  warnings: CompatibilityConversionWarning[],
  colors: ExportColorTable,
  format: "cdx" | "cdxml"
): string {
  const graphicId = idFor(ids, arrow.id, allocator);
  const start = resolveAnchorPoint(arrow.start, objectsById) ?? { x: arrow.x, y: arrow.y + arrow.height / 2 };
  const end = resolveAnchorPoint(arrow.end, objectsById) ?? { x: arrow.x + arrow.width, y: arrow.y + arrow.height / 2 };
  const arrowType = cdxmlArrowTypeForKind(arrow.arrowKind);
  if (arrow.arrowKind !== "unknown") {
    const equilibrium = arrow.arrowKind === "equilibrium";
    const retro = arrow.arrowKind === "retrosynthesis";
    const marker: GraphicMarker = equilibrium
      ? { kind: "half-arrow", sizePx: defaultCdxmlHalfArrowheadSizePx }
      : { kind: "filled-arrow", sizePx: defaultCdxmlArrowheadSizePx };
    return exportGraphicAsCdxmlArrow({
      ...arrow, type: "graphic", graphicKind: "path",
      data: {
        artPathKind: "line", lineStart: start, lineEnd: end,
        ...(retro ? {} : { markerEnd: marker }),
        ...(equilibrium || arrow.arrowKind === "resonance" ? { markerStart: marker } : {}),
        ...(equilibrium || retro ? { dualShaft: true } : {}),
        ...(retro ? { dualShaftParallel: true } : {}),
        artToolId: equilibrium ? "equilibriumArrow" : retro ? "retroArrow"
          : arrow.arrowKind === "resonance" ? "resonanceArrow" : "reactionArrow"
      }
    }, graphicId, warnings, colors);
  }
  if (arrowType === undefined) {
    // "unknown" means the source document's arrow type was not one this build understands. Writing
    // a concrete spelling would launder that into a claim — a plain reaction arrow — that survives
    // every later round trip. Omitting the attribute keeps the line and leaves the type unstated.
    warnings.push({
      code: "cdxml.arrow_type_unknown",
      message:
        "A reaction arrow of an unrecognized type was exported as a plain line with no ArrowType, " +
        "because inventing a type would misstate the original.",
      sourceObjectId: arrow.id
    });
  }
  const arrowTypeAttribute = arrowType === undefined ? "" : ` ArrowType="${escapeXmlAttribute(arrowType)}"`;
  const endpoints = format === "cdx"
    ? `Tail3D="${formatXyPoint(start)}" Head3D="${formatXyPoint(end)}"`
    : `Start="${formatPoint(start)}" End="${formatPoint(end)}"`;
  return `<graphic id="${graphicId}" GraphicType="Line"${arrowTypeAttribute}${cdxmlColorAttribute(arrow.style.strokeColor ?? arrow.style.color, colors).map(attribute => ` ${attribute}`).join("")} BoundingBox="${formatLineBoundingBox(start, end)}" ${endpoints}/>`;
}

function exportGraphicObject(
  graphic: GraphicObject,
  { ids, colors, pageBackgroundColor, format, embedNativePayload, rootCurveLineDefaults }: VisibleExportContext,
  allocator: IdAllocator,
  warnings: CompatibilityConversionWarning[]
): string {
  if (graphic.graphicKind === "image") {
    // CDXML/CDX have no picture element here. The native document carries it, so ChemDraft reopens it;
    // the visible layer other programs read does not. Say which of the two this file is.
    const label = format === "CDX" ? "CDX" : "CDXML";
    const hasPicture = graphic.data.image !== undefined || graphic.data.imageHref !== undefined;
    const message = !hasPicture ? `${label} export: picture ${graphic.id} has no picture data, so nothing of it is saved in ${label}`
      : embedNativePayload ? `${label} export: picture ${graphic.id} is kept for ChemDraft in this file's embedded ChemDraft data; other programs that open this ${label} will not show it`
        : `${label} export: picture ${graphic.id} is not saved in this ${label} (no ChemDraft data is embedded), so it is lost when the file is reopened`;
    warnings.push({ code: "cdxml.picture_not_saved", message, sourceObjectId: graphic.id });
    return "";
  }
  const graphicId = idFor(ids, graphic.id, allocator);
  const sourceElementName = graphic.compatibility?.unknown.cdxmlElementName;
  const exactArc = exportExplicitArc(graphic, graphicId, warnings, colors);
  if (exactArc) {
    warnForGraphicCdxmlLimitations(graphic, warnings, false, colors);
    return exactArc;
  }
  const curve = sourceElementName === "curve" ? graphic : sourceElementName === "arrow" ? undefined : nativeCurveGraphic(graphic);
  warnForGraphicCdxmlLimitations(graphic, warnings, Boolean(curve), colors);
  if ((graphic.graphicKind === "unknown" || graphic.graphicKind === "ellipse") && graphic.compatibility?.unknown.cdxmlElementName === "graphic") {
    const attributes = preservedCurveAttributes(graphic.compatibility.unknown.cdxmlGraphicAttributes);
    // Older imports retained only these individual compatibility keys.
    attributes.GraphicType ??= String(graphic.compatibility.unknown.cdxmlGraphicType ?? "Unknown");
    for (const [attribute, key] of [["BoundingBox", "cdxmlBoundingBox"], ["color", "cdxmlColor"], ["OvalType", "cdxmlOvalType"],
      ["RectangleType", "cdxmlRectangleType"], ["LineType", "cdxmlLineType"], ["AngularSize", "cdxmlAngularSize"],
      ["CornerRadius", "cdxmlCornerRadius"], ["ShadowSize", "cdxmlShadowSize"]]) {
      const value = graphic.compatibility.unknown[key];
      if (typeof value === "string") attributes[attribute] ??= value;
    }
    if (attributes.GraphicType !== "Unknown") {
      if (graphic.graphicKind === "ellipse") updatePreservedEllipseStyle(graphic, attributes, warnings, colors);
      const sourceElement = { name: "graphic", attributes, children: [] };
      // Use the importer's frame rule: axes may define a different frame than BoundingBox.
      const sourceBox = graphicBoundsForCdxmlShape(sourceElement, attributes.GraphicType, cdxmlLinePointsForShape(sourceElement));
      if (!boxesApproximatelyEqual(sourceBox, graphic, 1e-9)) {
        transformPreservedGraphicGeometry(attributes, sourceBox, graphic);
        if (!attributes.BoundingBox && !graphicAxisBounds(sourceElement)) attributes.BoundingBox = formatBoundingBox(graphic);
      }
      attributes.id = graphicId;
      return `<graphic ${xmlAttributes(attributes)}/>`;
    }
  }
  if (graphic.compatibility?.unknown.cdxmlElementName === "curve") {
    return exportGraphicAsCdxmlCurve(graphic, graphicId, warnings, colors, false, rootCurveLineDefaults);
  }
  // Both imported and newly authored arrows use directed Arrow objects. Legacy Graphic lines
  // have readers that ignore Tail3D/Head3D and reverse leftward/upward arrows.
  if (graphic.compatibility?.unknown.cdxmlElementName === "arrow") {
    return exportGraphicAsCdxmlArrow(graphic, graphicId, warnings, colors);
  }
  if (curve) return exportGraphicAsCdxmlCurve(curve, graphicId, warnings, colors,
    graphic.data.artPathKind === "arc" && !graphic.data.pathControlPoint, rootCurveLineDefaults);
  if (isSemanticReactionArrowGraphic(graphic)) {
    return exportGraphicAsCdxmlArrow(graphic, graphicId, warnings, colors);
  }
  warnForGenericGraphicMarkerLoss(graphic, warnings);
  return exportGraphicAsCdxmlGraphic(graphic, graphicId, warnings, colors, pageBackgroundColor, format);
}

function needsSourceGraphicIds(object: DocumentObject): boolean {
  return object.type === "reaction" || object.type === "bracket" ||
    object.type === "text" && typeof object.compatibility?.unknown.cdxmlTextElement === "string" ||
    object.type === "graphic" && (object.graphicKind === "unknown" || object.graphicKind === "ellipse") && object.compatibility?.unknown.cdxmlElementName === "graphic";
}

/** Leave untouched source spelling alone; an edited ellipse must use its current native style. */
function updatePreservedEllipseStyle(
  graphic: GraphicObject,
  attributes: Record<string, string>,
  warnings: CompatibilityConversionWarning[],
  colors: ExportColorTable
): void {
  const unknown = graphic.compatibility?.unknown;
  const sourceColors = isRecord(unknown?.cdxmlGraphicColorTable) ? unknown.cdxmlGraphicColorTable : {};
  const sourceStyle: Record<string, unknown> = isRecord(unknown?.cdxmlGraphicStyle) ? unknown.cdxmlGraphicStyle
    : graphicStyleFromCdxmlCurve({ name: "graphic", attributes, children: [] }, {
      warnings,
      colorByIndex: new Map<number, string>([[0, "#000000"], [1, "#ffffff"],
        ...colors.map((color, index) => [index + 2, color] as [number, string]),
        ...Object.entries(sourceColors).flatMap(([index, color]) =>
          typeof color === "string" ? [[Number(index), color] as [number, string]] : [])])
    });
  const currentStyle: Record<string, unknown> = graphic.style;
  const changed = [...new Set([...Object.keys(sourceStyle), ...Object.keys(currentStyle)])]
    .filter(key => JSON.stringify(currentStyle[key]) !== JSON.stringify(sourceStyle[key]));
  if (changed.length === 0) return;

  // These describe the native style, unlike opaque attributes, Z, and the source geometry.
  for (const name of ["OvalType", "ShadowSize", "FillType", "color", "LineType", "LineWidth", "BoldWidth"]) delete attributes[name];
  const ovalType = cdxmlOvalTypeForGraphic(graphic);
  if (ovalType) attributes.OvalType = ovalType;
  if (graphic.style.effect === "shadow") attributes.ShadowSize = "400";
  const color = cdxmlGraphicColorIndex(graphic, warnings, colors);
  if (color !== undefined) attributes.color = String(color);
  const lineType = cdxmlLineTypeForGraphic(graphic);
  if (lineType) attributes.LineType = lineType;
  attributes.LineWidth = formatNumber(cssPxToCdxml(graphic.style.strokeWidth ?? defaultCdxmlLineWidthPx));
  if (lineType === "Bold") attributes.BoldWidth = attributes.LineWidth;

  const unsupported = changed.filter(key => ["strokePaint", "fillPaint", "opacity", "strokeOpacity", "fillOpacity",
    "strokeLineCap", "strokeLineJoin", "strokeMiterLimit", "visualEffects", "inactiveVisualEffects", "effects", "inactiveEffects"].includes(key));
  if (graphic.style.strokeDasharray && graphic.style.strokeDasharray !== "3 4") unsupported.push("strokeDasharray");
  if (graphic.style.effect === "shadow" && graphic.style.fillMode === "gloss") unsupported.push("effect (shadow with gloss)");
  if (ovalType === "Shadowed" && graphicHasVisibleFill(graphic)) unsupported.push("fillColor (fill with shadow)");
  const usesFillColor = ovalType?.includes("Filled") || ovalType?.includes("Shaded");
  const colorValue = usesFillColor ? graphic.style.fillColor ?? graphic.style.color ?? graphic.style.strokeColor
    : graphic.style.strokeColor ?? graphic.style.color ?? graphic.style.fillColor;
  if (color === undefined && colorValue) unsupported.push(usesFillColor ? "fillColor" : "strokeColor");
  if (unsupported.length) warnings.push({ code: "cdxml.graphic_style_approximation", sourceObjectId: graphic.id,
    message: `Ellipse style ${unsupported.join(", ")} cannot be expressed exactly in standard CDXML; these edits are preserved exactly only in the embedded ChemDraft payload.` });
}

function transformPreservedGraphicGeometry(attributes: Record<string, string>, source: { x: number; y: number; width: number; height: number }, target: GraphicObject): void {
  const node: OrderedXmlNode = { graphic: [], ":@": attributes };
  visitVisibleCoordinates([node], (x, y) => ({
    x: Number(formatNumber(cssPxToCdxml(target.x + (cdxmlToCssPx(x) - source.x) * (source.width ? target.width / source.width : 1)))),
    y: Number(formatNumber(cssPxToCdxml(target.y + (cdxmlToCssPx(y) - source.y) * (source.height ? target.height / source.height : 1))))
  }));
}

/** Native knot/control data maps directly to CDXML splines, including closed polygons. */
function nativeCurveGraphic(graphic: GraphicObject): GraphicObject | undefined {
  if (graphic.graphicKind !== "path") return undefined;
  const kind = graphic.data.artPathKind;
  let nodes = graphic.data.pathNodes;
  let closed = graphic.data.pathClosed;
  if (!kind && graphic.data.pathD) {
    const path = nativeSvgPathNodes(graphic.data.pathD, graphic);
    if (!path) return undefined;
    nodes = path.nodes;
    closed = path.closed;
  }
  if (kind === "freehand") return undefined; // variable-width outlines need their own conversion
  if (kind === "arc" && !graphic.data.pathControlPoint &&
      [graphic.data.markerStart, graphic.data.markerEnd].some(marker => marker && marker.kind !== "none")) {
    const { startRadians, sweepRadians } = nativeGraphicArcAngles(graphic);
    const center = graphic.data.arcCenter ?? objectCenter(graphic);
    const rx = graphic.data.arcRadiusX ?? Math.max(graphic.width / 2 - 4, 1);
    const ry = graphic.data.arcRadiusY ?? Math.max(graphic.height / 2 - 4, 1);
    const count = Math.ceil(Math.abs(sweepRadians) / (Math.PI / 2));
    const step = sweepRadians / count;
    const handle = 4 / 3 * Math.tan(step / 4);
    nodes = Array.from({ length: count + 1 }, (_, index) => {
      const angle = startRadians + step * index;
      const point = ellipsePointAtRadians(center, rx, ry, angle);
      const tangent = { x: -rx * Math.sin(angle) * handle, y: ry * Math.cos(angle) * handle };
      return { point, ...(index > 0 ? { inControl: { x: point.x - tangent.x, y: point.y - tangent.y } } : {}),
        ...(index < count ? { outControl: { x: point.x + tangent.x, y: point.y + tangent.y } } : {}) };
    });
  }
  if (kind === "quadratic" || kind === "arc" && graphic.data.pathControlPoint) {
    const { start, end } = graphicLineEndpointsForCdxml(graphic);
    const middle = graphic.data.pathControlPoint;
    if (!middle) return undefined;
    const control = { x: 2 * middle.x - (start.x + end.x) / 2, y: 2 * middle.y - (start.y + end.y) / 2 };
    nodes = [{ point: start, outControl: { x: start.x + (control.x - start.x) * 2 / 3, y: start.y + (control.y - start.y) * 2 / 3 } },
      { point: end, inControl: { x: end.x + (control.x - end.x) * 2 / 3, y: end.y + (control.y - end.y) * 2 / 3 } }];
  }
  if (!nodes?.length || !["bezier", "polyline", "quadratic", "arc", undefined].includes(kind)) return undefined;
  if (kind === "polyline") nodes = nodes.map(node => ({ point: node.point }));
  return { ...graphic, data: { ...graphic.data, artPathKind: "bezier", pathNodes: nodes, pathClosed: closed } };
}

/** Convert one SVG subpath to knots, refusing unsupported syntax instead of changing its shape.
 * Stored SVG paths use object-local coordinates; native pathNodes use page coordinates. */
function nativeSvgPathNodes(path: string, origin: Point): { nodes: GraphicPathNode[]; closed: boolean } | undefined {
  const tokens = path.match(/[a-z]|[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:e[-+]?\d+)?/ig) ?? [];
  if (path.replace(/[a-z]|[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:e[-+]?\d+)?|[\s,]/ig, "")) return undefined;
  const nodes: GraphicPathNode[] = [];
  let cursor: Point = { x: 0, y: 0 }, command = "", index = 0, closed = false;
  let cubicControl: Point | undefined, quadraticControl: Point | undefined;
  const pagePoint = (point: Point): Point => ({ x: point.x + origin.x, y: point.y + origin.y });
  while (index < tokens.length) {
    if (/^[a-z]$/i.test(tokens[index])) command = tokens[index++];
    const op = command.toUpperCase(), relative = command !== op;
    if (op === "Z") {
      if (!nodes.length || index !== tokens.length) return undefined;
      closed = true;
      break;
    }
    const count = ({ M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2 } as Record<string, number>)[op];
    if (!count || index + count > tokens.length || tokens.slice(index, index + count).some(token => /^[a-z]$/i.test(token))) return undefined;
    const values = tokens.slice(index, index + count).map(Number);
    index += count;
    if (values.some(value => !Number.isFinite(value))) return undefined;
    const point = (at: number): Point => ({ x: values[at] + (relative ? cursor.x : 0), y: values[at + 1] + (relative ? cursor.y : 0) });
    if (op === "M") {
      if (nodes.length) return undefined;
      cursor = point(0); nodes.push({ point: pagePoint(cursor) });
      command = relative ? "l" : "L";
      continue;
    }
    if (!nodes.length) return undefined;
    const end = op === "H" ? { x: values[0] + (relative ? cursor.x : 0), y: cursor.y }
      : op === "V" ? { x: cursor.x, y: values[0] + (relative ? cursor.y : 0) }
      : point(count - 2);
    const next: GraphicPathNode = { point: pagePoint(end) };
    const reflect = (control: Point | undefined): Point => control
      ? { x: 2 * cursor.x - control.x, y: 2 * cursor.y - control.y } : cursor;
    if (op === "C" || op === "S") {
      nodes[nodes.length - 1].outControl = pagePoint(op === "C" ? point(0) : reflect(cubicControl));
      cubicControl = point(op === "C" ? 2 : 0);
      next.inControl = pagePoint(cubicControl);
    } else if (op === "Q" || op === "T") {
      const control = op === "Q" ? point(0) : reflect(quadraticControl);
      nodes[nodes.length - 1].outControl = pagePoint({ x: cursor.x + (control.x - cursor.x) * 2 / 3, y: cursor.y + (control.y - cursor.y) * 2 / 3 });
      next.inControl = pagePoint({ x: end.x + (control.x - end.x) * 2 / 3, y: end.y + (control.y - end.y) * 2 / 3 });
      quadraticControl = control;
    }
    if (op !== "C" && op !== "S") cubicControl = undefined;
    if (op !== "Q" && op !== "T") quadraticControl = undefined;
    nodes.push(next); cursor = end;
  }
  return nodes.length >= 2 ? { nodes, closed } : undefined;
}

/**
 * The chemistry an art arrow carries that standard CDXML can name, or undefined for a plain
 * (decorative) art arrow. Arrows are drawn with the art-arrow tools for their rich editing but
 * carry their meaning in `artToolId`, which is how the CDXML layer knows to write/read them as
 * chemical arrows rather than generic graphics.
 *
 * `fishhook` is deliberately NOT a member of `ArrowObject["arrowKind"]`. That enum describes the
 * legacy `reaction-arrow` OBJECT, and a half-headed arrow imports as a graphic (see
 * {@link importHalfHeadArrowAsFishhook}) — so adding a member there would invent a state no
 * reaction-arrow object can ever hold and force a dead case into every switch over it. The question
 * being answered here is a CDXML one, so it is keyed on the tool rather than on that enum.
 */
type SemanticArrowExportKind = Exclude<ArrowObject["arrowKind"], "unknown"> | "fishhook";

function semanticArrowExportKind(graphic: GraphicObject): SemanticArrowExportKind | undefined {
  if (
    graphic.data.artToolId === "reactionArrow" ||
    graphic.data.artToolId === "reactionArrowBold" ||
    graphic.data.artToolId === "reactionArrowDashed"
  ) {
    return "forward";
  }
  if (graphic.data.artToolId === "resonanceArrow") {
    return "resonance";
  }
  if (graphic.data.artToolId === "equilibriumArrow") {
    return "equilibrium";
  }
  if (graphic.data.artToolId === "retroArrow") {
    return "retrosynthesis";
  }
  // Only the straight fishhook. `fishhookCurved` is one-electron too, but this exporter writes a
  // Start/End pair, so naming it would trade a curved pushing arrow's curvature — the whole point
  // of it — for a label. It stays a graphic, where its arc survives.
  if (graphic.data.artToolId === "fishhookArrow") {
    return "fishhook";
  }
  return undefined;
}

function isSemanticReactionArrowGraphic(graphic: GraphicObject): boolean {
  return semanticArrowExportKind(graphic) !== undefined;
}

/**
 * The generic `<graphic>` export writes geometry and stroke only — no `ArrowType`, no arrowhead
 * attributes, no shaft mark. Standard CDXML simply cannot name a no-reaction cross or a head on a
 * decorative stroke, so the loss is unavoidable; going quiet about it is not. A no-reaction arrow
 * that reopens as a plain line has had its meaning inverted, not merely simplified.
 *
 * The arrow path already warns for this class ({@link warnForUnrepresentableArrowheads});
 * this covers the graphics that do not reach it.
 */
function warnForGenericGraphicMarkerLoss(
  graphic: GraphicObject,
  warnings: CompatibilityConversionWarning[]
): void {
  const headKind = graphic.data.markerEnd?.kind;
  const tailKind = graphic.data.markerStart?.kind;
  const hasHead = (headKind !== undefined && headKind !== "none") || (tailKind !== undefined && tailKind !== "none");
  const hasShaftMark = graphic.data.shaftMark !== undefined;
  if (!hasHead && !hasShaftMark) {
    return;
  }

  warnings.push({
    code: "cdxml.graphic_marker_payload_only",
    message: hasShaftMark
      ? "This arrow's shaft mark (and any arrowhead) is preserved only in the embedded ChemDraft payload; standard CDXML has no spelling for it, so other programs will read a plain line."
      : "This stroke's arrowhead is preserved only in the embedded ChemDraft payload; standard CDXML carries heads on reaction arrows only, so other programs will read a plain line.",
    sourceObjectId: graphic.id
  });
}

function warnForGraphicCdxmlLimitations(
  graphic: GraphicObject,
  warnings: CompatibilityConversionWarning[],
  exportsCurve = false,
  colors: readonly string[] = standardCdxmlColorTable
): void {
  const color = graphic.style.strokeColor ?? graphic.style.color ?? graphic.style.fillColor;
  // Curves encode custom colors and path controls themselves; these warnings apply only to graphics.
  const normalizeColor = graphic.graphicKind === "rect" ? normalizeRectangleColor : normalizeHexColor;
  if (!exportsCurve && typeof color === "string" && color.length > 0 && color.trim().toLowerCase() !== "none" && normalizeColor(color) === undefined) {
    warnings.push({
      code: "cdxml.graphic_color_approximation",
      message: `Native graphic color "${color}" cannot be represented as an RGB color and is preserved exactly only in the embedded ChemDraft payload.`,
      sourceObjectId: graphic.id
    });
  }

  if (graphic.style.fillMode === "gloss" && graphic.graphicKind !== "ellipse") {
    warnings.push({
      code: "cdxml.graphic_gloss_payload_only",
      message: "Native non-oval gloss graphics are preserved exactly only in the embedded ChemDraft payload.",
      sourceObjectId: graphic.id
    });
  }

  if (graphic.style.effect === "reflection") {
    warnings.push({
      code: "cdxml.graphic_effect_payload_only",
      message: "Native reflection graphics are preserved exactly only in the embedded ChemDraft payload.",
      sourceObjectId: graphic.id
    });
  }

  const tiltX = typeof graphic.style.tiltXDegrees === "number" ? graphic.style.tiltXDegrees : 0;
  const tiltY = typeof graphic.style.tiltYDegrees === "number" ? graphic.style.tiltYDegrees : 0;
  if (Math.abs(tiltX) >= 0.001 || Math.abs(tiltY) >= 0.001) {
    warnings.push({
      code: "cdxml.graphic_tilt_payload_only",
      message: "Native X/Y tilt is preserved exactly only in the embedded ChemDraft payload.",
      sourceObjectId: graphic.id
    });
  }

  if (!exportsCurve && graphic.data.pathD && !graphic.data.artPathKind) {
    warnings.push({
      code: "cdxml.graphic_custom_path_payload_only",
      message: "Native custom graphic paths are preserved exactly only in the embedded ChemDraft payload.",
      sourceObjectId: graphic.id
    });
  }

  if (!exportsCurve && graphic.data.pathControlPoint) {
    warnings.push({
      code: "cdxml.graphic_path_control_payload_only",
      message: "Native path bend control points are preserved exactly only in the embedded ChemDraft payload.",
      sourceObjectId: graphic.id
    });
  }
}

function exportGraphicAsCdxmlGraphic(
  graphic: GraphicObject,
  graphicId: string,
  warnings: CompatibilityConversionWarning[],
  colors: ExportColorTable,
  pageBackgroundColor = defaultCdxmlBackgroundColor,
  format: VisibleExportContext["format"] = "CDXML"
): string {
  const type = cdxmlGraphicTypeForNativeGraphic(graphic);
  if (!type) {
    warnings.push({ code: "cdxml.graphic_not_written", sourceObjectId: graphic.id,
      message: `Native ${graphic.data.artPathKind ?? graphic.graphicKind} graphic ${graphic.id} has no faithful CDXML representation and is NOT written in the visible layer.` });
    return "";
  }
  const rectangle = type === "Rectangle" ? cdxmlRectangleStyle(graphic, pageBackgroundColor, warnings, format) : undefined;
  // A CDXML reader takes a Graphic Arc's ellipse from its BoundingBox (center and inset half-size),
  // so the box is the stored ellipse's frame. It is the object's own frame for an arc never edited.
  const arcFrame = type === "Arc" ? cdxmlGraphicArcFrame(graphic) : undefined;
  const boundingBox = arcFrame ? formatXyBoundingBox(objectCornerPoints(arcFrame))
    : cdxmlBoundingBoxForGraphic(graphic, objectCornerPoints(graphic));
  if (type === "Arc" && graphic.rotation) warnings.push({ code: "cdxml.arc_rotation_payload_only", sourceObjectId: graphic.id,
    message: `${format} export: arc ${graphic.id} is written unrotated; a ${format} arc cannot carry its ${formatNumber(graphic.rotation)} degree rotation, which is kept only in the native document.` });
  const attrs = [
    `id="${graphicId}"`,
    ...(rectangle ? cdxmlColorAttribute(rectangle.color, colors) : cdxmlGraphicColorAttribute(graphic, warnings, colors)),
    `GraphicType="${type}"`,
    `BoundingBox="${escapeXmlAttribute(boundingBox)}"`,
    ...(type === "Line" || type === "Arc" ? cdxmlLineTypeAttributes(graphic) : []),
    ...(rectangle?.attributes ?? []),
    ...cdxmlShapeSubtypeAttributes(graphic)
  ];
  if (type === "Oval" || type === "Rectangle") {
    attrs.push(...cdxmlAxisAttributes(graphic));
  }
  if (type === "Line" || type === "Arc") {
    attrs.push(...cdxmlGraphicLineAttributes(graphic));
  }
  const arrowType = graphic.compatibility?.unknown.cdxmlArrowType;
  if (type === "Line" && typeof arrowType === "string" && isCdxmlNoHead(arrowType)) {
    attrs.push(`ArrowType="${escapeXmlAttribute(arrowType)}"`);
  }
  return `<graphic ${attrs.join(" ")}/>`;
}

// The enclosing SVG frame includes padding. Center and radii in the editable path are
// the ellipse itself. A cubic spline or axes built from the chord change the drawing.
function exportExplicitArc(graphic: GraphicObject, id: string, warnings: CompatibilityConversionWarning[], colors: ExportColorTable): string | undefined {
  const d = graphic.data, center = d.arcCenter, rx = d.arcRadiusX, ry = d.arcRadiusY;
  const start = d.arcStartRadians, sweep = d.arcSweepRadians;
  const source = preservedCurveAttributes(graphic.compatibility?.unknown.sourceCdxmlAttributes);
  const sourceSize = parseNumber(source.HeadSize);
  if (d.artPathKind !== "arc" || !center || !rx || !ry || rx <= 0 || ry <= 0 || start === undefined ||
      !sweep || Math.abs(sweep) > 2 * Math.PI || graphic.rotation || d.pathControlPoint || d.dualShaft || d.shaftMark ||
      !sourceSize || sourceSize <= 0 || graphicHasVisibleFill(graphic)) return undefined;
  const markers = [d.markerEnd, d.markerStart].filter((m): m is GraphicMarker => !!m && m.kind !== "none");
  const marker = markers[0];
  if (markers.some(m => !cdxmlArrowheadForMarker(m) || m.angleDegrees || m.sizePx !== marker.sizePx ||
      cdxmlArrowheadForMarker(m)?.type !== cdxmlArrowheadForMarker(marker)?.type) || !marker?.sizePx) return undefined;
  const headAttrs = cdxmlHeadDimensions(marker.sizePx, sourceSize, source);
  const end = ellipsePointAtRadians(center, rx, ry, start + sweep);
  const begin = ellipsePointAtRadians(center, rx, ry, start);
  const geometry = { id, BoundingBox: formatXyBoundingBox([{ x: center.x - rx, y: center.y - ry },
    { x: center.x + rx, y: center.y + ry }]), AngularSize: formatArcSweepDegrees(radiansToDegrees(sweep), graphic.id, warnings),
    Center3D: formatXyPoint(center), MajorAxisEnd3D: formatXyPoint({ x: center.x + rx, y: center.y }),
    MinorAxisEnd3D: formatXyPoint({ x: center.x, y: center.y + ry }), Tail3D: formatXyPoint(begin), Head3D: formatXyPoint(end) };
  // Half-head handedness and hollow vs open are not distinguished by the native marker kind.
  // Retain the original spelling only while that end still has the corresponding native kind.
  const sourceMarkers = cdxmlArrowMarkers({ name: "arrow", attributes: source, children: [] });
  const head = (m: GraphicMarker | undefined, original: GraphicMarker | undefined, spelling: string) =>
    m?.kind && m.kind === original?.kind && spelling ? spelling : cdxmlArrowheadForMarker(m)?.head ?? "None";
  const currentType = cdxmlArrowheadForMarker(marker)!.type;
  const type = source.ArrowheadType === "Hollow" && currentType === "Angle" ? "Hollow" : currentType;
  Object.assign(headAttrs, { ArrowheadHead: head(d.markerEnd, sourceMarkers.markerEnd, source.ArrowheadHead),
    ArrowheadTail: head(d.markerStart, sourceMarkers.markerStart, source.ArrowheadTail), ArrowheadType: type });
  const attrs = [xmlAttributes(geometry), xmlAttributes(headAttrs), ...cdxmlGraphicColorAttribute(graphic, warnings, colors),
    ...cdxmlLineTypeAttributes(graphic), ...cdxmlArrowLineWidthAttributes(graphic)];
  return `<arrow ${attrs.join(" ")}/>`;
}

/**
 * A stored arc's AngularSize. Four decimals round a sweep under 0.00005 degrees to 0, which no
 * reader takes as an arc (it reopened at the old 1 degree minimum), so a tiny sweep keeps as many
 * decimals as its first four significant digits need. Past 100 decimals (a sweep no drawing can
 * show) it is written as the smallest such value, with a warning.
 */
function formatArcSweepDegrees(degrees: number, graphicId: string, warnings: CompatibilityConversionWarning[]): string {
  const text = formatNumber(degrees);
  if (Number(text) !== 0 || degrees === 0) return text;
  const decimals = 3 - Math.floor(Math.log10(Math.abs(degrees)));
  if (decimals <= 100) return degrees.toFixed(decimals).replace(/0+$/, "");
  warnings.push({ code: "cdxml.arc_sweep_rounded", sourceObjectId: graphicId,
    message: `CDXML export: arc arrow ${graphicId} sweeps ${degrees} degrees, less than CDXML can write; it was written with the smallest sweep CDXML can hold (1e-100 degrees).` });
  return `${degrees < 0 ? "-" : ""}0.${"0".repeat(99)}1`;
}

// Read genuine axis-aligned ellipse axes. Older files also used Center3D/axes for a
// chord; require both stated endpoints to agree before treating these fields as an arc.
function explicitArcFromCdxml(a: Record<string,string>): GraphicObject["data"] | undefined {
  if (!(Number(a.HeadSize) > 0) || ["Center3D", "MajorAxisEnd3D", "MinorAxisEnd3D", "Head3D", "Tail3D"].some(
    key => Number(a[key]?.trim().split(/\s+/)[2] ?? 0) !== 0)) return undefined;
  const center = parseCdxmlXyPoint(a.Center3D), major = parseCdxmlXyPoint(a.MajorAxisEnd3D), minor = parseCdxmlXyPoint(a.MinorAxisEnd3D);
  const tail = parseCdxmlXyPoint(a.Tail3D), head = parseCdxmlXyPoint(a.Head3D), degrees = parseNumber(a.AngularSize);
  if (!center || !major || !minor || !tail || !head || !degrees || Math.abs(degrees) > 360) return undefined;
  const rx = major.x - center.x, ry = minor.y - center.y;
  if (rx <= 0 || ry <= 0 || Math.abs(major.y - center.y) > 0.001 || Math.abs(minor.x - center.x) > 0.001) return undefined;
  const start = Math.atan2((tail.y - center.y) / ry, (tail.x - center.x) / rx);
  const sweep = degreesToRadians(degrees);
  for (const [point, angle] of [[tail, start], [head, start + sweep]] as const) {
    const expected = ellipsePointAtRadians(center, rx, ry, angle);
    if (Math.hypot(expected.x - point.x, expected.y - point.y) > 0.002) return undefined;
  }
  return { artPathKind: "arc", arcCenter: center, arcRadiusX: rx, arcRadiusY: ry, arcStartRadians: start, arcSweepRadians: sweep };
}

function cdxmlHeadDimensions(sizePx: number, sourceSize: number, source: Record<string, string>): Record<string, string> {
  const size = cssPxToCdxml(sizePx) * 100;
  const scale = size / sourceSize;
  const headAttrs: Record<string,string> = { HeadSize: formatNumber(size) };
  for (const name of ["ArrowheadWidth", "ArrowheadCenterSize"]) {
    const value = parseNumber(source[name]);
    if (value !== undefined) headAttrs[name] = formatNumber(value * scale);
  }
  return headAttrs;
}

// One set of dimensions applies to both ends in CDXML. Use the current editable
// marker length and scale the retained width and inset by the same factor. A stored arc
// keeps its HeadSize even without heads: the reader recognizes an explicit arc by it.
// Head dimensions do not depend on the shaft, so a wavy shaft keeps them as a straight one does.
function cdxmlStraightHeadDimensions(graphic: GraphicObject, warnings: CompatibilityConversionWarning[], storedArc = false): string[] {
  const kind = graphic.data.artPathKind;
  if (kind !== "line" && kind !== "wavy" && !storedArc) return [];
  const source = preservedCurveAttributes(graphic.compatibility?.unknown.sourceCdxmlAttributes);
  const sourceSize = parseNumber(source.HeadSize);
  if (!sourceSize || sourceSize <= 0) return [];
  const markers = [graphic.data.markerEnd, graphic.data.markerStart].filter(
    (marker): marker is GraphicMarker => !!cdxmlArrowheadForMarker(marker));
  if (storedArc && !markers.length) return [`HeadSize="${formatNumber(sourceSize)}"`];
  const size = markers[0]?.sizePx;
  if (!size || size <= 0) return [];
  if (markers.some(m => m.sizePx !== size)) warnings.push({
    code: "cdxml.arrow_marker_payload_only", sourceObjectId: graphic.id,
    message: "CDXML uses one head size for both ends. The two editable marker sizes are retained in the native document."
  });
  return [xmlAttributes(cdxmlHeadDimensions(size, sourceSize, source))];
}

function exportGraphicAsCdxmlArrow(
  graphic: GraphicObject,
  graphicId: string,
  warnings: CompatibilityConversionWarning[],
  colors: ExportColorTable
): string {
  const isArc = graphic.data.artPathKind === "arc" && !pointMetadata(graphic.data.pathControlPoint);
  const stored = isArc ? storedArcForCdxml(graphic, warnings) : undefined;
  const line = stored ?? graphicLineEndpointsForCdxml(graphic);
  const attrs = [
    `id="${graphicId}"`,
    `BoundingBox="${escapeXmlAttribute(cdxmlBoundingBoxForGraphic(graphic, objectCornerPoints(graphic)))}"`,
    ...cdxmlGraphicColorAttribute(graphic, warnings, colors),
    ...cdxmlLineTypeAttributes(graphic),
    ...cdxmlArrowLineWidthAttributes(graphic),
    'FillType="None"',
    ...cdxmlArrowheadAttributes(graphic, warnings),
    ...cdxmlArrowShaftAttributes(graphic),
    ...cdxmlStraightHeadDimensions(graphic, warnings, Boolean(stored)),
    ...(isArc ? [`AngularSize="${escapeXmlAttribute(stored ? formatArcSweepDegrees(radiansToDegrees(stored.sweep), graphic.id, warnings)
      : cdxmlAngularSizeForGraphic(graphic))}"`] : []),
    `Head3D="${formatXyPoint(line.end)}"`,
    `Tail3D="${formatXyPoint(line.start)}"`,
    ...(stored?.axes ?? cdxmlLineAxisAttributes(line.start, line.end))
  ];
  return `<arrow ${attrs.join(" ")}/>`;
}

// An arc that carries its own ellipse is written as drawn (the renderer's fallbacks for a missing
// field included); axes from the chord or endpoints from the padded frame would move it.
function storedArcForCdxml(graphic: GraphicObject, warnings: CompatibilityConversionWarning[]):
  { start: Point; end: Point; sweep: number; axes: string[] } | undefined {
  const d = graphic.data;
  if (d.arcCenter === undefined && d.arcRadiusX === undefined && d.arcRadiusY === undefined) return undefined;
  const finite = (v: unknown) => typeof v === "number" && Number.isFinite(v) ? v : undefined;
  const center = pointMetadata(d.arcCenter) ?? objectCenter(graphic);
  // A valid stored radius (the reader keeps any positive one) is written as stored, the same as the
  // exact writer; only a missing or invalid radius takes the frame-based fallback and its minimum.
  const radius = (v: unknown) => { const r = finite(v); return r !== undefined && r > 0 ? r : undefined; };
  const rx = radius(d.arcRadiusX) ?? Math.max(graphic.width / 2 - 4, 1);
  const ry = radius(d.arcRadiusY) ?? Math.max(graphic.height / 2 - 4, 1);
  // A valid stored sweep (the reader accepts 0 < |sweep| <= 360 degrees) is written as stored, the
  // same as the exact writer; only a missing or out-of-range sweep takes the legacy clamp.
  const storedSweep = finite(d.arcSweepRadians);
  const sweep = storedSweep && Math.abs(storedSweep) <= 2 * Math.PI ? storedSweep : nativeGraphicArcAngles(graphic).sweepRadians;
  const startRadians = finite(d.arcStartRadians) ?? -Math.PI / 2 - sweep / 2;
  const endRadians = startRadians + sweep;
  if (graphic.rotation) warnings.push({ code: "cdxml.arc_rotation_payload_only", sourceObjectId: graphic.id,
    message: `CDXML export: arc arrow ${graphic.id} is written unrotated; its ${formatNumber(graphic.rotation)} degree rotation is kept only in the native payload.` });
  return { start: ellipsePointAtRadians(center, rx, ry, startRadians), end: ellipsePointAtRadians(center, rx, ry, endRadians), sweep,
    axes: [`Center3D="${formatXyPoint(center)}"`, `MajorAxisEnd3D="${formatXyPoint({ x: center.x + rx, y: center.y })}"`,
      `MinorAxisEnd3D="${formatXyPoint({ x: center.x, y: center.y + ry })}"`] };
}

/** Use real Arrow objects in both CDXML and binary CDX (0x8021), with directed endpoints.
 * The dual-shaft forms follow the Arrow conventions also used by Indigo's MoleculeCdxmlSaver::addArrow and
 * addRetrosynteticArrow: https://github.com/epam/Indigo/blob/master/core/indigo-core/molecule/src/molecule_cdxml_saver.cpp
 * Head sizing and the exact native shaft gap remain an appearance approximation. */
function cdxmlArrowShaftAttributes(graphic: GraphicObject): string[] {
  if (!graphic.data.dualShaft) return [];
  const spacing = graphic.data.dualShaftParallel ? cdxmlRetrosynthesisShaftSpacing : cdxmlEquilibriumShaftSpacing;
  return [`ArrowShaftSpacing="${spacing}"`];
}

function cdxmlArrowLineWidthAttributes(graphic: GraphicObject): string[] {
  const width = graphic.style.strokeWidth;
  if (typeof width !== "number" || !(width > 0)) return [];
  // Keep implicit defaults implicit: a decimal -> binary -> CSS conversion can otherwise put
  // the bold default just below its classification threshold on the next export.
  if (width === defaultCdxmlLineWidthPx || width === defaultCdxmlBoldWidthPx && cdxmlLineTypeForGraphic(graphic) === "Bold") return [];
  const value = formatNumber(cssPxToCdxml(width));
  return [`LineWidth="${value}"`, ...(cdxmlLineTypeForGraphic(graphic) === "Bold" ? [`BoldWidth="${value}"`] : [])];
}

/** Curves keep their source spelling where the corresponding native value is unchanged. Source
 * attributes hold sizing ratios and handedness that the native marker model cannot express. */
function exportGraphicAsCdxmlCurve(
  graphic: GraphicObject,
  graphicId: string,
  warnings: CompatibilityConversionWarning[],
  colors: ExportColorTable,
  approximateArc = false,
  rootLineDefaults: Readonly<Record<string, string>> = {}
): string {
  const attributes = preservedCurveAttributes(graphic.compatibility?.unknown.cdxmlCurveAttributes);
  const nativeCurve = graphic.compatibility?.unknown.cdxmlElementName !== "curve";
  const sourceFill = graphicStyleFromCdxmlCurve({ name: "curve", attributes, children: [] }, { colorByIndex: new Map(), warnings: [] });
  if (nativeCurve || graphicHasVisibleFill(graphic) !== graphicHasVisibleFill({ ...graphic, style: sourceFill }) ||
    graphic.style.fillMode !== sourceFill.fillMode) {
    attributes.FillType = graphicHasVisibleFill(graphic) ? "Solid" : "None";
  }
  if (nativeCurve) {
    if (approximateArc) {
      warnings.push({ code: "cdxml.arc_curve_approximation", sourceObjectId: graphic.id,
        message: "Circular arrow exported as cubic CDXML curve segments; the arc has a small geometric approximation." });
    }
    warnForGenericGraphicMarkerLoss({ ...graphic, data: { ...graphic.data, markerStart: undefined, markerEnd: undefined } }, warnings);
  }
  const sourceNodes = curveNodesFromCdxml(attributes.CurvePoints);
  const nodes = graphic.data.pathNodes;
  if (!nodes?.length || graphic.data.artPathKind !== "bezier") {
    warnings.push({
      code: "cdxml.curve_geometry_payload_only",
      message: "This curve no longer has native Bezier nodes; its source CDXML curve is retained, and its edited geometry remains only in the native payload.",
      sourceObjectId: graphic.id
    });
  } else if (JSON.stringify(nodes) !== JSON.stringify(sourceNodes)) {
    // A closed spline needs the first incoming and last outgoing handles for its final segment.
    // Incoming/knot/outgoing triples retain them without duplicating the first native node.
    const points = graphic.data.pathClosed
      ? nodes.flatMap(node => [node.inControl ?? node.point, node.point, node.outControl ?? node.point])
      : [nodes[0].point];
    if (!graphic.data.pathClosed) {
      for (let index = 1; index < nodes.length; index += 1) {
        points.push(nodes[index - 1].outControl ?? nodes[index - 1].point,
          nodes[index].inControl ?? nodes[index].point, nodes[index].point);
      }
    }
    attributes.CurvePoints = points.map(formatPoint).join(" ");
    delete attributes.BoundingBox;
  }
  const sourceMarkers = cdxmlArrowMarkers({ name: "curve", attributes, children: [] });
  if (graphic.data.markerStart?.kind !== sourceMarkers.markerStart?.kind ||
      graphic.data.markerEnd?.kind !== sourceMarkers.markerEnd?.kind) {
    delete attributes.ArrowheadHead;
    delete attributes.ArrowheadTail;
    delete attributes.ArrowheadType;
    const head = cdxmlArrowheadForMarker(graphic.data.markerEnd);
    const tail = cdxmlArrowheadForMarker(graphic.data.markerStart);
    if (head) attributes.ArrowheadHead = head.head;
    if (tail) attributes.ArrowheadTail = tail.head;
    attributes.ArrowheadType = head?.type ?? tail?.type ?? "Solid";
    warnForUnrepresentableArrowheads(graphic, warnings);
  }
  if ([graphic.data.markerStart, graphic.data.markerEnd].some(marker => marker && marker.kind !== "none" &&
    ((marker.sizePx !== undefined && marker.sizePx !== (marker.kind === "half-arrow" ? defaultCdxmlHalfArrowheadSizePx : defaultCdxmlArrowheadSizePx)) || marker.angleDegrees))) {
    warnings.push({ code: "cdxml.curve_head_size_payload_only",
      message: "Edited native curve head dimensions remain only in the native payload; standard CDXML retains the source head sizing attributes.", sourceObjectId: graphic.id });
  }
  const useFill = graphic.data.pathClosed && graphicHasVisibleFill(graphic);
  const color = normalizeHexColor((useFill ? graphic.style.fillColor : graphic.style.strokeColor) ?? defaultCdxmlStrokeColor);
  if (useFill && graphic.style.strokeColor && normalizeHexColor(graphic.style.strokeColor) !== color) {
    warnings.push({ code: "cdxml.graphic_single_color", sourceObjectId: graphic.id,
      message: "CDXML curves store a single color; the visible fill was preserved and the distinct stroke color was dropped." });
  }
  const colorIndex = color ? cdxmlColorIndexForHex(color, colors) : undefined;
  if (colorIndex !== undefined) attributes.color = String(colorIndex);
  else {
    delete attributes.color;
    // A valid color left out of a full table is reported once for the document (cdxml.color_table_full).
    if (!color) warnings.push({ code: "cdxml.graphic_color_approximation",
      message: `Curve color "${graphic.style.strokeColor}" cannot be represented in the CDXML color table.`, sourceObjectId: graphic.id });
  }
  const sourceStyle = graphicStyleFromCdxmlCurve({ name: "curve", attributes, children: [] }, { colorByIndex: new Map(), warnings: [] });
  // The width a reader gives this curve: its own, or the root's LineWidth and BoldWidth when it states none.
  const readStrokeWidth = graphicStyleFromCdxmlCurve({ name: "curve", attributes: { ...rootLineDefaults, ...attributes }, children: [] },
    { colorByIndex: new Map(), warnings: [] }).strokeWidth;
  if (graphic.style.strokeWidth !== readStrokeWidth) {
    attributes.LineWidth = formatNumber(cssPxToCdxml(graphic.style.strokeWidth ?? defaultCdxmlLineWidthPx));
    // Explicit widths take precedence over a Bold line's inherited BoldWidth.
    if (normalizedCdxmlToken(attributes.LineType) === "bold") attributes.BoldWidth = attributes.LineWidth;
  }
  if (graphic.style.strokeDasharray !== sourceStyle.strokeDasharray) {
    if (graphic.style.strokeDasharray) attributes.LineType = "Dashed";
    else delete attributes.LineType;
  }
  if (Boolean(graphic.data.pathClosed) !== cdxmlCurveIsClosed(attributes)) {
    attributes.Closed = graphic.data.pathClosed ? "yes" : "no";
  }
  if (graphic.rotation || graphic.style.tiltXDegrees || graphic.style.tiltYDegrees) {
    warnings.push({ code: "cdxml.curve_transform_payload_only",
      message: "Curve rotation and tilt remain only in the native payload; standard CDXML retains the untransformed Bezier points.", sourceObjectId: graphic.id });
  }
  attributes.id = graphicId;
  return curveXml(attributes);
}

function preservedCurveAttributes(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([name, attribute]) =>
    /^[a-z_][\w.:-]*$/i.test(name) && typeof attribute === "string")) as Record<string, string>;
}

function curveXml(attributes: Record<string, string>): string {
  return `<curve ${xmlAttributes(attributes)}/>`;
}

/** The write side of {@link cdxmlArrowMarkers}: name which ends are headed and how, so an arrow
 *  keeps its head across a round trip. Every exported `<arrow>` used to claim `ArrowheadType="Solid"`
 *  with no `ArrowheadHead`, which reads back — correctly — as a headless line.
 *
 *  `ArrowheadType` is written even when neither end is headed, matching what ChemDraw itself writes
 *  for a plain line arrow. */
function cdxmlArrowheadAttributes(
  graphic: GraphicObject,
  warnings: CompatibilityConversionWarning[]
): string[] {
  // Retrosynthetic heads are part of the native parallel-shaft path, rather than markers.
  if (graphic.data.dualShaft && graphic.data.dualShaftParallel) {
    return ['ArrowheadHead="Full"', 'ArrowheadType="Angle"'];
  }
  const head = cdxmlArrowheadForMarker(graphic.data.markerEnd);
  const tail = cdxmlArrowheadForMarker(graphic.data.markerStart);
  warnForUnrepresentableArrowheads(graphic, warnings);
  const hollow = graphic.compatibility?.unknown.cdxmlHollowArrowMarkers ===
    JSON.stringify([graphic.data.markerStart?.kind, graphic.data.markerEnd?.kind]);
  return [
    ...(head ? [`ArrowheadHead="${head.head}"`] : []),
    ...(tail ? [`ArrowheadTail="${tail.head}"`] : []),
    `ArrowheadType="${hollow ? "Hollow" : head?.type ?? tail?.type ?? "Solid"}"`
  ];
}

function cdxmlArrowheadForMarker(marker: GraphicMarker | undefined): { head: string; type: string } | undefined {
  switch (marker?.kind) {
    case "filled-arrow":
      return { head: "Full", type: "Solid" };
    case "open-arrow":
      return { head: "Full", type: "Angle" };
    // CDXML's half heads are handed and the native one is not, so this picks a side rather than
    // inventing one from geometry; the native payload carries the exact head for ChemDraft readers.
    case "half-arrow":
      return { head: "HalfLeft", type: "Solid" };
    default:
      return undefined;
  }
}

/** The per-end CDXML heads describe full/half heads; Solid/Hollow/Angle is one shared type.
 *  Decorative heads have no spelling, and mixed solid/open ends cannot share that type. */
function warnForUnrepresentableArrowheads(
  graphic: GraphicObject,
  warnings: CompatibilityConversionWarning[]
): void {
  const head = cdxmlArrowheadForMarker(graphic.data.markerEnd);
  const tail = cdxmlArrowheadForMarker(graphic.data.markerStart);
  if (head && tail && head.type !== tail.type) {
    warnings.push({
      code: "cdxml.arrow_marker_payload_only",
      message: `Native start (tail) ${graphic.data.markerStart!.kind} style cannot be combined with the end (head) ${graphic.data.markerEnd!.kind} style in standard CDXML: ArrowheadType applies to both ends. The exported tail uses the head's ${head.type} type; its original style is preserved exactly only in the embedded ChemDraft payload.`,
      sourceObjectId: graphic.id
    });
  }
  const dropped = [graphic.data.markerEnd, graphic.data.markerStart].filter(
    (marker): marker is GraphicMarker =>
      marker !== undefined && marker.kind !== "none" && cdxmlArrowheadForMarker(marker) === undefined
  );
  if (dropped.length === 0) {
    return;
  }
  warnings.push({
    code: "cdxml.arrow_marker_payload_only",
    message: `Native ${[...new Set(dropped.map((marker) => marker.kind))].join(" and ")} arrowheads have no CDXML spelling; the exported arrow has no head there, and they are preserved exactly only in the embedded ChemDraft payload.`,
    sourceObjectId: graphic.id
  });
}

function cdxmlGraphicTypeForNativeGraphic(graphic: GraphicObject): "Arc" | "Line" | "Oval" | "Rectangle" | undefined {
  if (graphic.graphicKind === "ellipse") {
    return "Oval";
  }
  if (graphic.graphicKind === "rect") {
    return "Rectangle";
  }
  if (graphic.data.artPathKind === "arc" && !pointMetadata(graphic.data.pathControlPoint)) {
    return "Arc";
  }
  if (
    graphic.graphicKind === "line" ||
    graphic.data.artPathKind === "line" ||
    graphic.data.artPathKind === "wavy"
  ) {
    return "Line";
  }
  return undefined;
}

function cdxmlShapeSubtypeAttributes(graphic: GraphicObject): string[] {
  const attrs: string[] = [];
  if (graphic.graphicKind === "ellipse") {
    const ovalType = cdxmlOvalTypeForGraphic(graphic);
    if (ovalType) {
      attrs.push(`OvalType="${ovalType}"`);
    }
  }
  if (graphic.style.effect === "shadow") {
    attrs.push('ShadowSize="400"');
  }
  return attrs;
}

function cdxmlOvalTypeForGraphic(graphic: GraphicObject): string | undefined {
  if (graphic.style.fillMode === "gloss") {
    return graphic.width > 0 && Math.abs(graphic.width - graphic.height) / graphic.width < 0.05
      ? "Circle Shaded"
      : "Shaded";
  }
  if (graphic.style.effect === "shadow") {
    return "Shadowed";
  }
  if (graphicHasVisibleFill(graphic)) {
    return "Filled";
  }
  return undefined;
}

/** Both visible writers encode one rectangle color, including for decorated rectangles. */
function cdxmlRectangleStyle(
  graphic: GraphicObject,
  pageBackgroundColor: string,
  warnings: CompatibilityConversionWarning[],
  format: VisibleExportContext["format"]
): { color: string; attributes: string[] } {
  const fill = normalizeRectangleColor(graphic.style.fillColor);
  const authoredStroke = graphic.style.strokeColor ?? graphic.style.color;
  const normalizedStroke = normalizeRectangleColor(authoredStroke);
  const stroke = normalizedStroke ?? defaultCdxmlStrokeColor;
  const useFill = fill !== undefined && fill !== defaultCdxmlBackgroundColor && fill !== pageBackgroundColor;
  const color = useFill ? fill : stroke;
  const filled = fill === color;
  const shadow = graphic.style.effect === "shadow";
  const dropsOutline = useFill && authoredStroke?.trim().toLowerCase() !== "none" &&
    graphic.style.strokeWidth !== 0 && fill !== stroke;
  if (dropsOutline || (!filled && graphicHasVisibleFill(graphic))) {
    const kept = useFill ? `fill ${fill}` : `outline ${stroke}`;
    const omitted = useFill ? `outline ${normalizedStroke ?? authoredStroke ?? stroke}` : `explicit fill ${graphic.style.fillColor}`;
    warnings.push({
      code: "cdxml.graphic_single_color",
      sourceObjectId: graphic.id,
      message: `${format} rectangles store a single color. Rectangle ${graphic.id} writes the ${kept} and omits the ${omitted}.`
    });
  }
  const radius = graphic.data.cornerRadiusPx;
  const subtype = [
    radius !== undefined && radius > 0 && "RoundEdge",
    shadow && "Shadow",
    graphic.style.strokeDasharray && "Dashed",
    filled && "Filled"
  ].filter(Boolean).join(" ");
  const strokeWidth = graphic.style.strokeWidth ?? defaultCdxmlLineWidthPx;
  const attributes = [
    ...(subtype ? [`RectangleType="${subtype}"`] : []),
    ...(Number.isFinite(strokeWidth) && strokeWidth > 0 ? [`LineWidth="${formatNumber(cssPxToCdxml(strokeWidth))}"`] : []),
    ...(radius !== undefined ? [`CornerRadius="${formatNumber(cssPxToCdxml(radius) * defaultCdxmlCornerRadiusFactor)}"`] : []),
    // Shadow implies a white interior unless FillType explicitly turns it off.
    ...(shadow && !filled && fill !== defaultCdxmlBackgroundColor ? ['FillType="None"'] : [])
  ];
  return { color, attributes };
}

function cdxmlLineTypeAttributes(graphic: GraphicObject): string[] {
  // Semantic line arrows retain explicit Solid and unmapped source spellings. Mapped native
  // styles still take precedence, and clearing a mapped dash/wave/bold must not restore it.
  const source = isSemanticReactionArrowGraphic(graphic) ? graphic.compatibility?.unknown.cdxmlLineType : undefined;
  const preserved = typeof source === "string" && !["dashed", "bold", "wavy"].includes(normalizedCdxmlToken(source))
    ? source : undefined;
  const lineType = cdxmlLineTypeForGraphic(graphic) ?? preserved;
  return lineType !== undefined ? [`LineType="${escapeXmlAttribute(lineType)}"`] : [];
}

function cdxmlLineTypeForGraphic(graphic: GraphicObject): string | undefined {
  if (graphic.data.artPathKind === "wavy") {
    return "Wavy";
  }
  if (graphic.style.strokeDasharray) {
    return "Dashed";
  }
  const strokeWidth = typeof graphic.style.strokeWidth === "number" ? graphic.style.strokeWidth : defaultCdxmlLineWidthPx;
  return strokeWidth >= defaultCdxmlBoldWidthPx ? "Bold" : undefined;
}

function cdxmlGraphicColorAttribute(
  graphic: GraphicObject,
  warnings: CompatibilityConversionWarning[],
  colors: ExportColorTable
): string[] {
  const index = cdxmlGraphicColorIndex(graphic, warnings, colors);
  return index === undefined || colors[index - 2] === defaultCdxmlStrokeColor ? [] : [`color="${index}"`];
}

function cdxmlGraphicColorIndex(
  graphic: GraphicObject,
  warnings: CompatibilityConversionWarning[],
  colors: ExportColorTable
): number | undefined {
  const subtype = graphic.graphicKind === "ellipse" ? cdxmlOvalTypeForGraphic(graphic)?.toLowerCase() ?? "" : "";
  const fillDerivedFromColor = subtype.includes("filled") || subtype.includes("shaded");
  const strokeColor = graphic.style.strokeColor ?? graphic.style.color;
  const fillColor = graphic.style.fillColor;
  const color = fillDerivedFromColor
    ? fillColor ?? graphic.style.color ?? strokeColor
    : strokeColor ?? fillColor;
  if (
    fillDerivedFromColor &&
    strokeColor &&
    fillColor &&
    normalizeHexColor(strokeColor) !== normalizeHexColor(fillColor)
  ) {
    warnings.push({
      code: "cdxml.graphic_single_color",
      message: "CDXML graphics store a single color; the visible fill was preserved and the distinct stroke color was dropped.",
      sourceObjectId: graphic.id
    });
  }
  return color && color.toLowerCase() !== "none" ? cdxmlColorIndexForHex(color, colors) : undefined;
}

function cdxmlBoundingBoxForGraphic(graphic: GraphicObject, fallbackPoints: readonly Point[]): string {
  const imported = graphic.compatibility?.unknown.cdxmlBoundingBox;
  if (typeof imported === "string") {
    const importedBounds = parseCdxmlXyBoundingBox(imported);
    if (importedBounds && boxesApproximatelyEqual(importedBounds, graphic)) {
      return imported;
    }
  }
  return formatXyBoundingBox(fallbackPoints);
}

function boxesApproximatelyEqual(
  left: { x: number; y: number; width: number; height: number },
  right: { x: number; y: number; width: number; height: number },
  tolerance = 0.01
): boolean {
  return Math.abs(left.x - right.x) <= tolerance &&
    Math.abs(left.y - right.y) <= tolerance &&
    Math.abs(left.width - right.width) <= tolerance &&
    Math.abs(left.height - right.height) <= tolerance;
}

function nearlyEqual(left: number, right: number): boolean {
  return Math.abs(left - right) <= 0.01;
}

function normalizeHexColorValue(color: unknown): string | undefined {
  return typeof color === "string" ? normalizeHexColor(color) : undefined;
}

function moleculePartColor(colors: unknown, id: string): unknown {
  return isRecord(colors) ? colors[id] : undefined;
}

/** Register at emission time: pages, objects and runs share stable first-use order. CDXML reserves
 * indices 0/1 for black/white; explicit table entries start at 2, just as on import. */
function cdxmlColorAttribute(color: unknown, colors: ExportColorTable, inherited = defaultCdxmlStrokeColor): string[] {
  const normalized = normalizeHexColorValue(color);
  if (!normalized || normalized === inherited) return [];
  const index = cdxmlColorIndexForHex(normalized, colors);
  return index === undefined ? [] : [`color="${index}"`];
}

/**
 * The color's index, adding it to the table if needed. Undefined when the color is invalid, or when
 * the table is full (16-bit indices: no index past 65535): the color is then recorded as unplaced,
 * and its object or run is written without a color attribute, so it shows the default (or its
 * caption's) color, with the export's one cdxml.color_table_full warning. Not the nearest color in
 * the table: finding it costs a scan of up to 65,534 entries per color, and a crafted palette's
 * "nearest" entry can still be far off, where the default is predictable and the warning names
 * every color that was not written.
 */
function cdxmlColorIndexForHex(color: string, colors: ExportColorTable): number | undefined {
  const normalized = normalizeHexColor(color);
  if (!normalized) return undefined;
  let index = colors.indexOf(normalized);
  if (index < 0) {
    if (colors.length >= cdxmlLimits.colorTable) {
      (colors.unplaced ??= new Set()).add(normalized);
      return undefined;
    }
    index = colors.length;
    colors.push(normalized);
  }
  return index + 2;
}

function cdxmlColorTableFullWarning(unplaced: ReadonlySet<string>, format: "cdxml" | "cdx", embedded: boolean): CompatibilityConversionWarning {
  const list = [...unplaced];
  const named = list.slice(0, 10).join(", ") + (list.length > 10 ? ` and ${list.length - 10} more` : "");
  const one = list.length === 1;
  return warning("cdxml.color_table_full", `${format.toUpperCase()} export: the color table is full ` +
    `(${cdxmlLimits.colorTable} colors, the most its 16-bit color indices allow); ${one ? "color" : "colors"} ${named} ` +
    `could not be added, so text and objects in ${one ? "it are" : "them are"} written without their own color and show the default or inherited color` +
    `${embedded ? " in other apps (the embedded ChemDraft document keeps them)" : ""}.`);
}

function normalizeHexColor(color: string): string | undefined {
  const rgb = hexToRgb(color);
  return rgb ? rgbToHexColor(rgb.r, rgb.g, rgb.b) : undefined;
}

function normalizeRectangleColor(color: unknown): string | undefined {
  if (typeof color !== "string") return undefined;
  const hex = normalizeHexColor(color);
  if (hex) return hex;
  const text = color.trim().toLowerCase();
  if (text === "white") return defaultCdxmlBackgroundColor;
  const shorthand = /^#([0-9a-f]{3})$/.exec(text);
  if (shorthand) return `#${[...shorthand[1]].map(digit => digit.repeat(2)).join("")}`;

  const cssRgb = /^rgb\(([^)]+)\)$/.exec(text);
  if (!cssRgb) return undefined;
  const components = cssRgb[1].trim().split(cssRgb[1].includes(",") ? /\s*,\s*/ : /\s+/);
  if (components.length !== 3 || components.some(component => !/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)%?$/.test(component))) return undefined;
  const [r, g, b] = components.map(component => {
    const value = component.endsWith("%") ? Number(component.slice(0, -1)) / 100 * 255 : Number(component);
    return Math.round(Math.max(0, Math.min(255, value)));
  });
  return rgbToHexColor(r, g, b);
}

function graphicHasVisibleFill(graphic: GraphicObject): boolean {
  const fill = graphic.style.fillColor;
  return typeof fill === "string" && fill.length > 0 && fill.trim().toLowerCase() !== "none";
}

function cdxmlAxisAttributes(graphic: GraphicObject): string[] {
  const center = objectCenter(graphic);
  return [
    `Center3D="${formatXyPoint(center)}"`,
    `MajorAxisEnd3D="${formatXyPoint({ x: graphic.x + graphic.width, y: center.y })}"`,
    `MinorAxisEnd3D="${formatXyPoint({ x: center.x, y: graphic.y + graphic.height })}"`
  ];
}

function cdxmlGraphicLineAttributes(graphic: GraphicObject): string[] {
  const line = graphicLineEndpointsForCdxml(graphic);
  return [
    `Start="${formatPoint(line.start)}"`,
    `End="${formatPoint(line.end)}"`,
    ...(graphic.data.artPathKind === "arc" && !pointMetadata(graphic.data.pathControlPoint) ? [`AngularSize="${escapeXmlAttribute(cdxmlAngularSizeForGraphic(graphic))}"`] : [])
  ];
}

function cdxmlAngularSizeForGraphic(graphic: GraphicObject): string {
  const imported = graphic.compatibility?.unknown.cdxmlAngularSize;
  if (graphic.data.arcSweepRadians === undefined && typeof imported === "string" && imported.trim().length > 0) {
    return imported;
  }
  return formatNumber(radiansToDegrees(clampArcSweepRadians(finiteArcSweepRadians(graphic) ?? Math.PI)));
}

function cdxmlLineAxisAttributes(start: Point, end: Point): string[] {
  const center = {
    x: (start.x + end.x) / 2,
    y: (start.y + end.y) / 2
  };
  const length = Math.max(Math.hypot(end.x - start.x, end.y - start.y), 1);
  return [
    `Center3D="${formatXyPoint(center)}"`,
    `MajorAxisEnd3D="${formatXyPoint({ x: center.x + length, y: center.y })}"`,
    `MinorAxisEnd3D="${formatXyPoint({ x: center.x, y: center.y + length })}"`
  ];
}

function graphicLineEndpointsForCdxml(graphic: GraphicObject): { start: Point; end: Point } {
  if (graphic.data.artPathKind === "arc" && !pointMetadata(graphic.data.pathControlPoint)) {
    return circularGraphicArcEndpoints(graphic);
  }

  const start = pointMetadata(graphic.data.lineStart);
  const end = pointMetadata(graphic.data.lineEnd);
  return start && end
    ? { start, end }
    : {
        start: { x: graphic.x, y: graphic.y },
        end: { x: graphic.x + graphic.width, y: graphic.y + graphic.height }
      };
}

function circularGraphicArcEndpoints(graphic: GraphicObject): { start: Point; end: Point } {
  const angles = nativeGraphicArcAngles(graphic);
  const { center, rx, ry } = nativeGraphicArcEllipse(graphic);
  return {
    start: ellipsePointAtRadians(center, rx, ry, angles.startRadians),
    end: ellipsePointAtRadians(center, rx, ry, angles.endRadians)
  };
}

/**
 * The ellipse a native arc is drawn on, with the renderer's own fallbacks (art-engine
 * circularGraphicArcGeometry): the stored center and radii when they are valid, else the frame's
 * center and its inset half-size, every radius at least 1. A handle-edited arc stores its ellipse and
 * shrinks its frame to the drawn arc, so the frame alone no longer describes it.
 */
function nativeGraphicArcEllipse(graphic: GraphicObject): { center: Point; rx: number; ry: number } {
  const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : undefined;
  return {
    center: pointMetadata(graphic.data.arcCenter) ?? objectCenter(graphic),
    rx: Math.max(finite(graphic.data.arcRadiusX) ?? graphic.width / 2 - 4, 1),
    ry: Math.max(finite(graphic.data.arcRadiusY) ?? graphic.height / 2 - 4, 1)
  };
}

/**
 * The frame to write for a Graphic Arc. A reader takes the ellipse from it (its center, and its
 * half-size less a 4 px inset, at least 1), so it is the stored ellipse plus that inset; an arc whose
 * own frame already gives that ellipse (one never handle-edited) keeps its frame.
 */
function cdxmlGraphicArcFrame(graphic: GraphicObject): { x: number; y: number; width: number; height: number } | undefined {
  const { center, rx, ry } = nativeGraphicArcEllipse(graphic);
  const frameCenter = objectCenter(graphic), tolerance = 0.005;
  if (Math.abs(frameCenter.x - center.x) <= tolerance && Math.abs(frameCenter.y - center.y) <= tolerance &&
      Math.abs(Math.max(graphic.width / 2 - 4, 1) - rx) <= tolerance &&
      Math.abs(Math.max(graphic.height / 2 - 4, 1) - ry) <= tolerance) return undefined;
  return { x: center.x - rx - 4, y: center.y - ry - 4, width: 2 * rx + 8, height: 2 * ry + 8 };
}

function finiteArcSweepRadians(graphic: GraphicObject): number | undefined {
  const sweep = graphic.data.arcSweepRadians;
  return typeof sweep === "number" && Number.isFinite(sweep) ? sweep : undefined;
}

function nativeGraphicArcAngles(graphic: GraphicObject): { startRadians: number; sweepRadians: number; endRadians: number } {
  const sweepRadians = clampArcSweepRadians(finiteArcSweepRadians(graphic) ?? Math.PI);
  const startRadians = typeof graphic.data.arcStartRadians === "number" && Number.isFinite(graphic.data.arcStartRadians)
    ? graphic.data.arcStartRadians
    : -Math.PI / 2 - sweepRadians / 2;
  return {
    startRadians,
    sweepRadians,
    endRadians: startRadians + sweepRadians
  };
}

function pointMetadata(value: unknown): Point | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const point = value as Record<string, unknown>;
  const x = point.x;
  const y = point.y;
  return typeof x === "number" && Number.isFinite(x) && typeof y === "number" && Number.isFinite(y)
    ? { x, y }
    : undefined;
}

function objectCenter(object: { x: number; y: number; width: number; height: number }): Point {
  return {
    x: object.x + object.width / 2,
    y: object.y + object.height / 2
  };
}

function ellipsePointAtRadians(center: Point, rx: number, ry: number, radians: number): Point {
  return {
    x: center.x + Math.cos(radians) * rx,
    y: center.y + Math.sin(radians) * ry
  };
}

function ellipseAngleRadiansForPoint(center: Point, rx: number, ry: number, point: Point): number {
  return Math.atan2((point.y - center.y) / Math.max(ry, 1), (point.x - center.x) / Math.max(rx, 1));
}

function degreesToRadians(degrees: number): number {
  return degrees * Math.PI / 180;
}

function radiansToDegrees(radians: number): number {
  return radians * 180 / Math.PI;
}

function clampArcSweepRadians(radians: number): number {
  // Clamp the sweep magnitude but keep its direction; a negative sweep encodes a clockwise arc and
  // both the exported endpoints and the AngularSize must preserve that sign to stay faithful.
  const magnitude = Math.max(Math.PI / 180, Math.min(Math.PI * 2 - Math.PI / 1800, Math.abs(radians)));
  return radians < 0 ? -magnitude : magnitude;
}

function objectCornerPoints(object: { x: number; y: number; width: number; height: number }): Point[] {
  return [
    { x: object.x, y: object.y },
    { x: object.x + object.width, y: object.y + object.height }
  ];
}

function buildMetadataObjectTags(values: {
  codecVersion: string;
  schemaVersion: string;
  nativePayloadHash: string;
  visibleCdxmlHash: string;
  nativeDocument: string;
}): string {
  const tags = [
    [ChemDraftObjectTags.codecVersion, values.codecVersion],
    [ChemDraftObjectTags.schemaVersion, values.schemaVersion],
    [ChemDraftObjectTags.nativePayloadHash, values.nativePayloadHash],
    [ChemDraftObjectTags.visibleCdxmlHash, values.visibleCdxmlHash],
    [ChemDraftObjectTags.nativeDocument, values.nativeDocument]
  ] as const;
  return `\n${tags.map(([name, value]) => indent(`<objecttag Name="${name}" Persistent="yes" TagType="String" Value="${escapeXmlAttribute(value)}"/>`, 4)).join("\n")}\n  `;
}

function importVisibleCdxmlFromTree(tree: OrderedXmlTree, sourceFormat: "CDXML" | "CDX"): { document?: ChemDraftDocument; warnings: CompatibilityConversionWarning[] } {
  const warnings: CompatibilityConversionWarning[] = [];
  const invalidLongTags: { tag: XmlElementView; pageIndex: number | undefined }[] = [];
  let nextPageIndex = 0;
  const collectInvalidLongTags = (nodes: OrderedXmlTree, ownerPageIndex?: number): void => {
    for (const node of nodes) {
      const element = elementView(node);
      if (!element) continue;
      const pageIndex = element.name === "page" ? nextPageIndex++ : ownerPageIndex;
      if (element.name === "objecttag" && element.attributes.TagType === "Long"
        && element.attributes.Value !== undefined && !isValidLongTagValue(element.attributes.Value)) {
        invalidLongTags.push({ tag: element, pageIndex });
      }
      collectInvalidLongTags(element.children, pageIndex);
    }
  };
  collectInvalidLongTags(tree);
  for (const { tag } of invalidLongTags) {
    const { TagType, Value, Name, id } = tag.attributes;
    if (TagType === "Long" && Value !== undefined && !isValidLongTagValue(Value)) {
      warnings.push({ code: "cdxml.invalid_long_tag", sourceObjectId: id,
        message: `${sourceFormat} object tag ${JSON.stringify(Name ?? id ?? "(unnamed)")} has invalid signed 32-bit Long value ${JSON.stringify(Value)}; its source text is not converted to a number.` });
    }
  }
  const pageElements = findElements(tree, "page");
  if (pageElements.length === 0) {
    return {
      warnings: [warning("cdxml.no_pages", `The ${sourceFormat} file contains no page elements.`)]
    };
  }

  const importTransform = importTransformForTree(tree);
  const colorTable = importCdxmlColorTable(tree, sourceFormat, warnings);
  const fonts = importCdxmlFonts(tree, sourceFormat, warnings);
  const root = tree.map(elementView).find(element => element?.name.toLowerCase() === "cdxml");
  const isChemDraftSource = root?.attributes.CreationProgram === chemDraftCreationProgram;
  const curveLineDefaults = cdxmlCurveLineDefaults(root?.attributes ?? {});
  const rootMarginWidthPt = root ? inheritedCdxmlMarginWidthPt(root, undefined, sourceFormat, warnings) : undefined;
  // The file's own drawing settings become the document's style, as choosing the matching preset would make
  // them; the drawing's coordinates stay as the file has them.
  const documentStyle = root ? readCdxmlOpenedDocumentStyle(root.attributes, fonts.byId, sourceFormat, warnings) : undefined;
  const base = createEmptyDocument({ title: `Imported ${sourceFormat}.chemdraft`, now: nativeImportTimestamp });
  let importedPages: DocumentPage[];
  // One budget for the root page setup every page stores (cdxmlLimits.rootPageAttributeCopyChars).
  const rootPageBudget = { chars: 0 };
  // One budget for the work of checking every embedded picture of this import, on every page.
  const pictureBudget = embeddedPictureCheckBudget();
  // One drawing limit for the outlines of every bioshape of this import, on every page.
  const bioshapeBudget = bioshapeDrawingBudget();
  try {
    importedPages = pageElements.map((pageElement, pageIndex) => {
      const pageTemplate = importPageSetup(base.pages[0], pageElement.attributes, root?.attributes ?? {}, rootPageBudget);
      restorePageOffset(pageElement, warnings, sourceFormat);
      const importedPage = applyImportTransformToPageObjects(
        importPageObjects(pageElement, pageIndex, warnings, colorTable, fonts, curveLineDefaults, rootMarginWidthPt, sourceFormat, isChemDraftSource, pictureBudget, bioshapeBudget, documentStyle),
        importTransform
      );
      // Preserve page-local tags on their owning page; document-level tags use the first page.
      invalidLongTags.forEach(({ tag, pageIndex: ownerPageIndex }, index) => {
        if ((ownerPageIndex ?? 0) === pageIndex) {
          const preserved = importUnknownCompatibilityObject(tag, pageIndex, index, sourceFormat);
          preserved.id = `cdxml_invalid_long_tag_${index + 1}`;
          importedPage.objects.push(preserved);
        }
      });
      const page: DocumentPage = {
        ...pageTemplate,
        id: `page_${String(pageIndex + 1).padStart(3, "0")}`,
        objects: importedPage.objects,
        crossings: importedPage.crossings
      };
      addImportedRadicalMarks(page, warnings);
      return page;
    });
  } catch (error) {
    return {
      warnings: [warning("cdxml.values_out_of_range", `${sourceFormat} import failed: ${errorMessage(error)}`)]
    };
  }
  if (pictureBudget.skipped) {
    const many = pictureBudget.skipped > 1;
    warnings.push({ code: "cdxml.embedded_pictures_over_check_budget",
      message: `${pictureBudget.skipped} picture${many ? "s are" : " is"} kept but not shown: `
        + `together ${many ? "they are" : "with this document's other pictures, it is"} too large to check when opening this document.` });
  }
  // One warning for every bioshape past the drawing limit, in place of one for each.
  if (bioshapeBudget.placeholders) {
    warnings.push({ code: "cdxml.bioshape_drawing_limit", message: bioshapeDrawingLimitWarning(sourceFormat, bioshapeBudget.placeholders) });
  }
  attachDocumentColorTable(importedPages, colorTable);
  const objectCount = importedPages.reduce((count, page) => count + page.objects.length, 0);
  if (objectCount === 0) {
    return {
      warnings: [warning("cdxml.no_supported_visible_objects", `No supported visible ${sourceFormat} objects were found.`), ...warnings]
    };
  }

  // The schema is the last line of defence against values no drawing can hold — coordinates near
  // 1e308 overflow to Infinity once a width is taken — and a rejection there must reach the user as
  // a refusal naming the problem, not as an exception dumping the validator's JSON.
  const parsed = ChemDraftDocumentSchema.safeParse({
    ...base,
    ...(documentStyle ? { styles: { ...base.styles, drawing: { ...documentStyle.drawing }, text: { ...documentStyle.text } } } : {}),
    pages: importedPages,
    selection: { objectIds: [] },
    compatibility: {
      // What this import says about embedded pictures it did not show goes to the user, but not into the
      // document: a placeholder box saves exactly as release saves it.
      warnings: warnings.filter((item) => !EMBEDDED_PICTURE_DIAGNOSTIC_CODES.has(item.code)).map((item) => ({
        code: item.code,
        message: item.message,
        objectId: item.sourceObjectId
      }))
    }
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? ` (at ${issue.path.join(".")})` : "";
    return {
      warnings: [
        warning(
          "cdxml.values_out_of_range",
          `This ${sourceFormat} file has values ChemDraft cannot represent${where}: ${issue?.message ?? "invalid document"}. Coordinates this large are usually a sign of a damaged file.`
        )
      ]
    };
  }
  return { document: withBracketChemistryWarnings(parsed.data), warnings };
}

/**
 * The warnings an import gives about embedded pictures it keeps as placeholder boxes (each one's reason,
 * an unusual data layout among them, and the check budget's count). They are in the open result's
 * warnings, which the user sees, and not stored in the document's compatibility warnings, so the
 * document a placeholder is saved in is byte for byte the one release saves.
 */
const EMBEDDED_PICTURE_DIAGNOSTIC_CODES: ReadonlySet<string> = new Set(["cdxml.embedded_picture_not_shown", "cdxml.embedded_pictures_over_check_budget"]);

// Symbol endpoints are directional, unlike the normalized corners used for ordinary graphics.
function importLonePair(
  element: XmlElementView, id: string, colorTable: CdxmlColorTable
): ElectronMarkObject | undefined {
  const a = element.attributes;
  if (a.GraphicType !== "Symbol" || a.SymbolType !== "LonePair" ||
      Object.keys(a).some(key => !["id", "GraphicType", "SymbolType", "BoundingBox", "color"].includes(key))) return undefined;
  const refs = childElements(element, "represent");
  if (refs.length > 1 || element.children.some(child => {
    const view = elementView(child);
    return view ? view.name !== "represent" : String(child["#text"] ?? "").trim().length > 0;
  }) || refs.some(ref => ref.attributes.attribute !== "Radical" || !ref.attributes.object)) return undefined;
  const points = a.BoundingBox?.trim().split(/\s+/).map(Number);
  if (points?.length !== 4 || !points.every(Number.isFinite)) return undefined;
  const [cx, cy, hx, hy] = points.map(cdxmlToCssPx);
  const radius = Math.hypot(cx - hx, cy - hy);
  if (!radius || !Number.isFinite(radius * 2)) return undefined;
  const color = colorForCdxmlIndex(a.color, colorTable);
  return { id, type: "electron-mark", markKind: "lone-pair", width: 2 * radius, height: 2 * radius,
    x: cx - radius, y: cy - radius, rotation: Math.atan2(cy - hy, cx - hx) * 180 / Math.PI,
    style: color ? { color } : {}, anchor: { kind: "point", point: { x: cx, y: cy } }, atomAssociation: "explicit",
    compatibility: { sourceFormat: "cdxml", originalId: a.id, warnings: [], unknown: { cdxmlCoordinateSpace: "xy" } } };
}

function importPageObjects(
  pageElement: XmlElementView,
  pageIndex: number,
  warnings: CompatibilityConversionWarning[],
  colorTable: CdxmlColorTable,
  fonts: CdxmlImportFonts,
  curveLineDefaults: Record<string, string>,
  rootMarginWidthPt: number | undefined,
  sourceFormat: "CDXML" | "CDX",
  isChemDraftSource: boolean,
  pictureBudget: EmbeddedPictureCheckBudget,
  bioshapeBudget: BioshapeDrawingBudget,
  documentStyle?: CdxmlOpenedDocumentStyle
): { objects: DocumentObject[]; crossings: CrossingOverride[] } {
  const objects: DocumentObject[] = [];
  const bracketGroups: XmlElementView[] = [];
  const lonePairRefs = new Map<ElectronMarkObject, string>();
  const chargeSigns: PendingChargeSign[] = [];
  const context: ImportPageContext = {
    sourceFormat,
    isChemDraftSource,
    warnings,
    bondRefsByCdxmlId: new Map(),
    zByRefKey: new Map(),
    displayByRefKey: new Map(),
    crossingHints: [],
    colorTable,
    fonts,
    curveLineDefaults: { ...curveLineDefaults, ...cdxmlCurveLineDefaults(pageElement.attributes) },
    marginWidthPt: inheritedCdxmlMarginWidthPt(pageElement, rootMarginWidthPt, sourceFormat, warnings),
    documentStyle,
    preserveReactionIds: findElements(pageElement.children, "scheme").length > 0 || findElements(pageElement.children, "step").length > 0,
    atomAnchorsBySourceId: new Map(),
    nodeCountBySourceId: new Map(),
    bioshapeBudget
  };
  const schemes: XmlElementView[] = [];
  // A step need not have a scheme wrapper. Collect these even inside containers whose
  // ordinary content importer does not visit; resolve all links after the page is imported.
  const standaloneSteps: XmlElementView[] = [];
  const collectStandaloneSteps = (element: XmlElementView, inScheme = false) => {
    if (element.name === "step" && !inScheme) standaloneSteps.push(element);
    for (const child of element.children) {
      const view = elementView(child);
      if (view) collectStandaloneSteps(view, inScheme || element.name === "scheme");
    }
  };
  collectStandaloneSteps(pageElement);
  const rootsBySourceId = new Map<string, string[]>();
  const supersededBySourceId = new Map<string, string>();
  // A caption lifted out of a fragment, keyed by its element: that fragment's frame places a caption
  // whose own position and BoundingBox are both missing or malformed.
  const fragmentFrameForCaption = new Map<XmlElementView, { x: number; y: number; width: number; height: number }>();
  context.preserveReactionIds ||= findElements(pageElement.children, "bracketedgroup").length > 0 ||
    findElements(pageElement.children, "represent").some(ref => ref.attributes.attribute === "Radical" || ref.attributes.attribute === "Charge");
  if (context.preserveReactionIds) {
    // Lone-pair references are decided over the whole page before any of them resolves: an id
    // carried by two nodes anywhere (another fragment, a skipped one, an abbreviation node) is ambiguous.
    for (const node of findElements(pageElement.children, "n")) {
      const sourceId = node.attributes.id;
      if (sourceId !== undefined) context.nodeCountBySourceId.set(sourceId, (context.nodeCountBySourceId.get(sourceId) ?? 0) + 1);
    }
  }
  const stepReferencedIds = new Set(findElements(pageElement.children, "step").flatMap(step =>
    reactionListAttributes.flatMap(attribute => splitCdxmlIdList(step.attributes[attribute]))));
  let objectIndex = 1;

  // One CDXML element → every object it produced (in drawing order) and the ids that stand for it at
  // its parent's level. A `<group>` is a container, not an object: its children are imported like
  // page children and tied together by a native group. Importing the whole group as one opaque
  // unknown object dropped every molecule inside it — real ChemDraw files group routinely.
  const importElement = (element: XmlElementView): { objects: DocumentObject[]; rootIds: string[] } => {
    if (element.attributes.id && element.attributes.SupersededBy) {
      supersededBySourceId.set(element.attributes.id, element.attributes.SupersededBy.trim());
    }
    const single = (object: DocumentObject | undefined) => {
      if (!object) {
        return { objects: [], rootIds: [] };
      }
      objectIndex += 1;
      if (element.attributes.id) rootsBySourceId.set(element.attributes.id, [object.id]);
      return { objects: [object], rootIds: [object.id] };
    };
    if (element.name === "fragment") {
      // Lift display objects before taking abbreviation snapshots. Unexpandable nodes restore
      // their snapshots verbatim on export, so keeping a lifted caption there would duplicate it.
      // Stop at imported containers so grouped graphics appear once; atom labels stay on atoms.
      const displayChildren: XmlElementView[] = [];
      const separateDisplayChildren = (container: XmlElementView): XmlElementView => ({
        ...container,
        children: container.children.flatMap(node => {
          const child = elementView(node);
          if (!child) return [node];
          if (child.name === "t") {
            if (container.name !== "fragment") return [node];
          } else if (!["group", "graphic", "arrow", "curve", "bioshape"].includes(child.name)) {
            return [{ ...node, [child.name]: separateDisplayChildren(child).children }];
          }
          displayChildren.push(child);
          return [];
        })
      });
      const molecule = single(importFragment(separateDisplayChildren(element), pageIndex, objectIndex, warnings, context));
      const fragmentFrame = parseCdxmlXyBoundingBox(element.attributes.BoundingBox) ?? finiteFrame(molecule.objects[0]);
      for (const child of displayChildren) {
        if (child.name === "t" && fragmentFrame) fragmentFrameForCaption.set(child, fragmentFrame);
        const imported = importElement(child);
        molecule.objects.push(...imported.objects);
        molecule.rootIds.push(...imported.rootIds);
      }
      return molecule;
    }
    if (element.name === "t") {
      return single(importText(element, pageIndex, objectIndex, context, fragmentFrameForCaption.get(element)));
    }
    if (element.name === "graphic") {
      const mark = importLonePair(element, `cdxml_lone_pair_${pageIndex + 1}_${objectIndex}`, colorTable);
      if (mark) {
        const ref = childElements(element, "represent")[0]?.attributes.object;
        if (ref) lonePairRefs.set(mark, ref);
        return single(mark);
      }
      const sign = chargeSignOf(element);
      const graphic = importGraphic(element, pageIndex, objectIndex, context, sign?.ref !== undefined);
      if (sign && graphic) chargeSigns.push({ ...sign, object: graphic });
      return single(graphic);
    }
    if (element.name === "bracketedgroup") {
      bracketGroups.push(element);
      // The native model describes a pair, not a hierarchy of bracket groups. The source
      // children can be written back, but every unrepresented group needs its own diagnostic.
      for (const nested of findElements(element.children, "bracketedgroup")) {
        warnings.push({ code: "cdxml.bracket_nested_group_preserved", sourceObjectId: nested.attributes.id,
          message: `${sourceFormat} nested bracket group ${nested.attributes.id ?? "(unknown)"} is not imported as a native bracket group: bracket usage, repeat count, bracket members and crossing bonds remain source compatibility data only.` });
      }
      return { objects: [], rootIds: [] };
    }
    if (element.name === "arrow") {
      return single(importArrowGraphic(element, pageIndex, objectIndex, context));
    }
    if (element.name === "curve") {
      return single(importCurveGraphic(element, pageIndex, objectIndex, context));
    }
    if (element.name === "group") {
      const imported = importGroup(element);
      if (element.attributes.id) rootsBySourceId.set(element.attributes.id, imported.rootIds);
      return imported;
    }
    if (element.name === "scheme") {
      if (childElements(element, "step").length === 0) {
        warnings.push({ code: "cdxml.reaction_scheme_without_steps_preserved",
          message: `${sourceFormat} scheme${element.attributes.id ? ` ${element.attributes.id}` : ""} has no steps; preserved as an unknown compatibility object.` });
        return single(importUnknownCompatibilityObject(element, pageIndex, objectIndex, sourceFormat));
      }
      schemes.push(element);
      return { objects: [], rootIds: [] };
    }
    if (element.name === "step") {
      return { objects: [], rootIds: [] };
    }
    if (element.name === "objecttag") {
      return { objects: [], rootIds: [] };
    }
    if (element.name === "bioshape") {
      return single(importBioshape(element, pageIndex, objectIndex, context));
    }
    const embedded = element.name === "embeddedobject" ? readEmbeddedPicture(element.attributes, pictureBudget) : undefined;
    if (embedded && "picture" in embedded) {
      return single(importEmbeddedPicture(element, embedded.picture, pageIndex, objectIndex));
    }
    warnings.push({
      code: "cdxml.object_import_unsupported",
      message: `Imported unsupported ${sourceFormat} object "${element.name}" as an unknown compatibility object.`
    });
    const unknown = importUnknownCompatibilityObject(element, pageIndex, objectIndex, sourceFormat);
    if (embedded) {
      warnings.push({ code: "cdxml.embedded_picture_not_shown", sourceObjectId: unknown.id,
        message: `${sourceFormat} embedded object ${element.attributes.id ?? "(no id)"} is kept as a placeholder box: ${embedded.reason}.` });
    }
    return single(unknown);
  };

  const importGroup = (groupElement: XmlElementView): { objects: DocumentObject[]; rootIds: string[] } => {
    const members: DocumentObject[] = [];
    const memberRootIds: string[] = [];
    const enclosingMarginWidthPt = context.marginWidthPt;
    context.marginWidthPt = inheritedCdxmlMarginWidthPt(groupElement, enclosingMarginWidthPt, sourceFormat, warnings);
    try {
      for (const child of groupElement.children) {
        const element = elementView(child);
        if (!element || isChemDraftObjectTag(element)) {
          continue;
        }
        const imported = importElement(element);
        members.push(...imported.objects);
        memberRootIds.push(...imported.rootIds);
      }
    } finally {
      context.marginWidthPt = enclosingMarginWidthPt;
    }
    // A native group needs two members to mean anything (the app's own Group command requires two);
    // with fewer, the lone member simply stands on the page — said, not done silently (§11).
    const rootIdSet = new Set(memberRootIds);
    // A singleton referenced by a step must retain its id as a real container on export.
    const keepSingleton = stepReferencedIds.has(groupElement.attributes.id);
    const bounds = memberRootIds.length >= (keepSingleton ? 1 : 2) ? unionObjectBounds(members.filter((object) => rootIdSet.has(object.id))) : undefined;
    if (!bounds) {
      if (memberRootIds.length > 0) {
        warnings.push({
          code: "cdxml.group_not_preserved",
          message: `${sourceFormat} group${groupElement.attributes.id ? ` ${groupElement.attributes.id}` : ""} has fewer than two placeable members; its contents were imported ungrouped.`
        });
      }
      return { objects: members, rootIds: memberRootIds };
    }
    // The group's own attributes (Z order, bounding box, visibility, vendor data) have no native
    // field; kept on the group rather than discarded.
    const { id: _originalId, ...groupAttributes } = groupElement.attributes;
    const group: GroupObject = {
      id: `cdxml_group_${pageIndex + 1}_${objectIndex}`,
      type: "group",
      ...bounds,
      rotation: 0,
      style: {},
      childObjectIds: memberRootIds,
      compatibility: {
        sourceFormat: "cdxml",
        originalId: groupElement.attributes.id,
        warnings: [],
        unknown: Object.keys(groupAttributes).length > 0 ? { attributes: groupAttributes } : {}
      }
    };
    objectIndex += 1;
    return { objects: [...members, group], rootIds: [group.id] };
  };

  for (const child of pageElement.children) {
    const element = elementView(child);
    if (!element || isChemDraftObjectTag(element)) {
      continue;
    }
    objects.push(...importElement(element).objects);
  }
  if (lonePairRefs.size) {
    for (const [mark, ref] of lonePairRefs) {
      const anchor = context.atomAnchorsBySourceId.get(ref);
      if (anchor) mark.anchor = anchor;
      else warnings.push({ code: "cdxml.lone_pair_anchor_unresolved", sourceObjectId: mark.id,
        message: `Lone-pair symbol has no unique atom with id "${ref}"; imported at its drawn position without an atom attachment.` });
    }
  }
  if (chargeSigns.length) importChargeSigns(chargeSigns, objects, context);
  const objectsById = new Map(objects.map(object => [object.id, object]));
  // Visible export puts standalone steps in standard scheme containers. This supplies no
  // invented links: the same resolver and source step metadata serve both source forms.
  schemes.push(...standaloneSteps.map(step => ({ name: "scheme", attributes: {},
    children: [{ step: step.children, ":@": step.attributes }] })));
  const sourceStepOrder = new Map(findElements(pageElement.children, "step").map((step, index) => [step.children, index]));
  const pendingSteps = schemes.flatMap((scheme, schemeIndex) => childElements(scheme, "step")
    .map((step, stepIndex) => ({ scheme, schemeIndex, step, stepIndex })));
  pendingSteps.sort((a, b) => sourceStepOrder.get(a.step.children)! - sourceStepOrder.get(b.step.children)!);
  pendingSteps.forEach(({ scheme, schemeIndex, step, stepIndex }) => {
    const reaction = importReactionStep(scheme, step, pageIndex, schemeIndex, stepIndex,
      rootsBySourceId, objectsById, supersededBySourceId, warnings, sourceFormat);
    if (reaction) {
      canonicalizeImportedReactionStepAtomMaps(reaction, context.atomAnchorsBySourceId, objectsById);
      objects.push(reaction);
    } else {
      warnings.push({ code: "cdxml.reaction_step_preserved", sourceObjectId: step.attributes.id,
        message: `${sourceFormat} step ${step.attributes.id ?? "(unknown)"} has no resolvable arrow, reactant or product links; preserved as an unknown compatibility object instead of an empty native reaction.` });
      objects.push(importUnknownCompatibilityObject(step, pageIndex, objectIndex++, sourceFormat));
    }
  });
  for (const group of bracketGroups) {
    const attachments = childElements(group, "bracketattachment");
    const pair = attachments.map(attachment => objects.find((object): object is BracketObject =>
      object.type === "bracket" && object.compatibility?.originalId === attachment.attributes.GraphicID));
    if (pair.length !== 2 || pair.some(object => !object) || pair[0] === pair[1]) {
      const data = [group.attributes.BracketedObjectIDs ? "atom or object membership" : undefined,
        attachments.some(attachment => childElements(attachment, "crossingbond").length > 0) ? "crossing-bond attachments" : undefined,
        group.attributes.BracketUsage && group.attributes.BracketUsage !== "SRU" ? `bracket usage "${group.attributes.BracketUsage}"` : undefined].filter(Boolean);
      warnings.push({ code: "cdxml.bracket_group_preserved", sourceObjectId: group.attributes.id,
        message: `${sourceFormat} import: bracket group ${group.attributes.id ?? "(unknown)"} has ${attachments.length} attachments or unsupported bracket references; bracket usage, repeat count, bracket members and crossing bonds are not imported as native group semantics${data.length ? ` (${data.join(" and ")})` : ""}; the group is preserved as an unknown compatibility object and is not written to visible export.` });
      const remaining = [...new Set(pair.filter((object): object is BracketObject => object !== undefined))];
      const memberIds = splitCdxmlIdList(group.attributes.BracketedObjectIDs);
      const members = objects.filter(object => memberIds.includes(object.compatibility?.originalId ?? "") ||
        object.type === "molecule" && Object.values(preservedCurveAttributes(object.compatibility?.unknown.cdxmlAtomIdsByAtomId)).some(id => memberIds.includes(id)));
      if (remaining.length === 1 && members.length && !importedBracketFacing(remaining[0])) {
        const centre = (Math.min(...members.map(object => object.x)) + Math.max(...members.map(object => object.x + object.width))) / 2;
        const bracket = remaining[0];
        bracket.side = bracket.x + bracket.width / 2 <= centre ? "open" : "close";
        bracket.compatibility!.unknown.cdxmlBracketGeometry = bracketGeometryKey(bracket);
      }
      if (remaining.length === 1 && group.attributes.BracketUsage === "SRU") {
        const bracket = remaining[0];
        warnings.push({ code: "document.bracket_partner_missing", sourceObjectId: bracket.id,
          message: `Bracket ${bracket.compatibility?.originalId ?? bracket.id} had no partner; repeat-unit mark removed.` });
      }
      objects.push(importUnknownCompatibilityObject(group, pageIndex, objectIndex++, sourceFormat));
      continue;
    }
    const brackets = pair as BracketObject[];
    if (compareBracketGeometry(brackets[0], brackets[1]) === 0) {
      warnings.push({ code: "cdxml.bracket_sides_ambiguous",
        message: `Bracket group ${group.attributes.id ?? "(unknown)"} has indistinguishable glyph geometry; imported sides are retained and the group, including its label, remains compatibility data.` });
      objects.push(importUnknownCompatibilityObject(group, pageIndex, objectIndex++, sourceFormat));
      continue;
    }
    brackets.sort(compareBracketGeometry);
    // Only a point-like (or missing/malformed) source box needs the pair-position heuristic.
    brackets.forEach((bracket, index) => {
      if (!importedBracketFacing(bracket)) bracket.side = index === 0 ? "open" : "close";
      else bracket.side ??= "open";
    });
    if (brackets[0].side === brackets[1].side) {
      warnings.push({ code: "cdxml.bracket_sides_ambiguous",
        message: `Bracket group ${group.attributes.id ?? "(unknown)"} has glyphs with the same directed side; opening and closing sides are assigned by pair position.` });
      brackets[0].side = "open";
      brackets[1].side = "close";
    }
    const { name: usageName, conflictingGlyphUsages } = resolveSourceBracketUsage(brackets, group.attributes.BracketUsage);
    let bracketUsage: BracketObject["bracketUsage"] = conflictingGlyphUsages ? "unknown" :
      importedBracketUsage(usageName);
    if (conflictingGlyphUsages) warnings.push({ code: "cdxml.bracket_usage_conflict", sourceObjectId: group.attributes.id,
      message: `${sourceFormat} bracket group ${group.attributes.id ?? "(unknown)"} has conflicting glyph BracketUsage values ${conflictingGlyphUsages.map(name => `"${name}"`).join(" and ")}. Group usage is unknown.` });
    else if (bracketUsage === "unknown") warnings.push({ code: "cdxml.bracket_usage_unknown",
      message: `${sourceFormat} bracket group ${group.attributes.id ?? "(unknown)"} has unknown BracketUsage "${usageName}"; no multiplier is interpreted.` });
    const additional = Object.keys(group.attributes).filter(key => !["id", "BracketUsage", "BracketedObjectIDs", "SRULabel", "RepeatCount"].includes(key));
    if (additional.length || group.children.some(child => { const element = elementView(child); return element && element.name !== "bracketattachment"; })) {
      warnings.push({ code: "cdxml.bracket_data_preserved",
        message: `Bracket group ${group.attributes.id} has additional ${additional.join(", ") || "child"} data; it is preserved for export but is not interpreted as polymer chemistry.` });
    }
    const countText = group.attributes.RepeatCount;
    const count = Number(countText);
    const repeatCount = countText !== undefined && /^\d+$/.test(countText.trim()) && Number.isSafeInteger(count) && count > 0 ? count : undefined;
    const invalidRepeatCount = countText !== undefined && repeatCount === undefined;
    if (invalidRepeatCount) {
      bracketUsage = "unknown";
      warnings.push({ code: "cdxml.bracket_repeat_count_preserved",
        message: `Bracket group ${group.attributes.id} RepeatCount "${countText}" is not a safe positive integer; no multiplier is interpreted and the original text is preserved as compatibility data.` });
    }
    const containedIds = splitCdxmlIdList(group.attributes.BracketedObjectIDs);
    const containedObjects = containedIds.map(id => objects.find(object => object.type === "molecule" && object.compatibility?.originalId === id));
    const memberRecords = containedIds.map(sourceId => {
      const molecule = objects.find(object => object.compatibility?.originalId === sourceId) ??
        objects.find(object => object.type === "molecule" && Object.values(preservedCurveAttributes(object.compatibility?.unknown.cdxmlAtomIdsByAtomId)).includes(sourceId));
      const atomId = molecule?.type === "molecule" ? Object.entries(preservedCurveAttributes(molecule.compatibility?.unknown.cdxmlAtomIdsByAtomId)).find(([, id]) => id === sourceId)?.[0] : undefined;
      return { sourceId, ...(molecule ? { objectId: molecule.id } : {}), ...(atomId ? { atomId } : {}) };
    });
    const atomMemberObjects = [...new Set(memberRecords.flatMap(record => record.atomId && record.objectId ? [record.objectId] : []))];
    const uniqueMembers = [...new Map(memberRecords.map(member => [JSON.stringify(member), member])).values()];
    const atomSnapshots: CdxmlBracketAtomSnapshot[] = uniqueMembers.flatMap(member => {
      const molecule = objects.find(object => object.id === member.objectId);
      if (molecule?.type !== "molecule") return [];
      const atoms = new Map(molecule.atoms.map(atom => [atom.id, atom]));
      const sourceAtoms = preservedCurveAttributes(molecule.compatibility?.unknown.cdxmlAtomIdsByAtomId);
      const sourceBonds = preservedCurveAttributes(molecule.compatibility?.unknown.cdxmlBondIdsByBondId);
      // A fragment member means its import-time graph, not every atom a later merge adds.
      // Bind all its atom snapshots to the fragment's source id; copies retain local ids.
      return molecule.atoms.filter(atom => !member.atomId || atom.id === member.atomId).map(atom => {
        atom.cdxmlSourceId = sourceAtoms[atom.id];
        const incidentBonds = molecule.bonds.filter(bond => bond.fromAtomId === atom.id || bond.toAtomId === atom.id);
        for (const bond of incidentBonds) {
          bond.cdxmlSourceId = sourceBonds[bond.id];
          atoms.get(bond.fromAtomId)!.cdxmlSourceId = sourceAtoms[bond.fromAtomId];
          atoms.get(bond.toAtomId)!.cdxmlSourceId = sourceAtoms[bond.toAtomId];
        }
        return { sourceId: member.sourceId, atomId: atom.id, element: atom.element,
          incidentBonds: incidentBonds.map(bond => ({ id: bond.id, fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId,
            fromElement: atoms.get(bond.fromAtomId)!.element, toElement: atoms.get(bond.toAtomId)!.element })) };
      });
    });
    if (containedObjects.some(object => !object)) warnings.push({ code: "cdxml.bracket_atom_membership_preserved",
      message: `${sourceFormat} bracket group ${group.attributes.id} has atom-level or unresolved BracketedObjectIDs; source membership is preserved in compatibility data, not asserted as whole-molecule membership.` });
    const pairId = `cdxml_bracket_pair_${pageIndex + 1}_${objectIndex++}`;
    for (const bracket of brackets) {
      bracket.pairId = pairId;
      bracket.bracketUsage = bracketUsage;
      bracket.containedObjectIds = containedObjects.flatMap(object => object ? [object.id] : []);
      if (bracketUsage === "sru") {
        bracket.repeatUnit = true;
        if (bracket.side === "close") bracket.label = group.attributes.SRULabel ?? "";
      }
      if (repeatCount !== undefined) bracket.repeatCount = repeatCount;
      const attachment = attachments.find(attachment => attachment.attributes.GraphicID === bracket.compatibility?.originalId)!;
      const records = childElements(attachment, "crossingbond").map(crossing => {
        const ref = context.bondRefsByCdxmlId.get(crossing.attributes.BondID);
        const molecule = ref && objects.find(object => object.id === ref.objectId);
        const bond = molecule?.type === "molecule" ? molecule.bonds.find(bond => bond.id === ref!.bondId) : undefined;
        if (!ref) warnings.push({ code: "cdxml.bracket_crossing_unresolved", sourceObjectId: bracket.id,
          message: `Bracket crossing BondID "${crossing.attributes.BondID}" is unresolved and remains compatibility data.` });
        const innerAtomId = molecule?.type === "molecule" ? Object.entries(preservedCurveAttributes(molecule.compatibility?.unknown.cdxmlAtomIdsByAtomId))
          .find(([, sourceId]) => sourceId === crossing.attributes.InnerAtomID)?.[0] : undefined;
        return { attributes: crossing.attributes, children: crossing.children, ...(ref ? { ref } : {}),
          ...(innerAtomId ? { innerAtomId } : {}), ...(bond ? { bondIdentity: JSON.stringify([bond.fromAtomId, bond.toAtomId]) } : {}) };
      });
      if (records.length) bracket.crossingBondIds = records.flatMap(record => record.ref ? [record.ref] : []);
      Object.assign(bracket.compatibility!.unknown, { bracketedGroup: group, cdxmlBracketAttachment: attachment,
        cdxmlBracketCrossings: records, cdxmlBracketGeometry: bracketGeometryKey(bracket), cdxmlBracketState: bracketSourceState(bracket),
        cdxmlBracketMembership: JSON.stringify(bracket.containedObjectIds), cdxmlBracketMemberObjectIds: atomMemberObjects, cdxmlBracketMembers: memberRecords,
        cdxmlBracketAtomSnapshots: atomSnapshots,
        ...(invalidRepeatCount ? { cdxmlBracketInvalidRepeatCount: countText } : {}) });
    }
    if (bracketUsage === "sru" && group.attributes.SRULabel === undefined) warnings.push({ code: "cdxml.repeat_label_unassociated",
      message: `${sourceFormat} import: repeat-unit label association for bracket group ${group.attributes.id ?? "(unknown)"} is not interpreted; separate label text is retained independently.` });
  }

  return {
    objects,
    crossings: resolveImportedCrossingOverrides(context, warnings)
  };
}

function applyImportTransformToPageObjects(
  page: { objects: DocumentObject[]; crossings: CrossingOverride[] },
  transform: CdxmlImportTransform
): { objects: DocumentObject[]; crossings: CrossingOverride[] } {
  if (transform === "none" || page.objects.length === 0) {
    return page;
  }

  // A group's frame was the union of its members before the transpose. Members tagged x-first are not
  // swapped, so the swapped group box no longer encloses them. Members precede their group in page
  // order (a nested group included), so each group takes the union of its already transformed members.
  const transformedById = new Map<string, DocumentObject>();
  const objects = page.objects.map((source) => {
    let object = transposeImportedObject(source);
    if (object.type === "group") {
      const bounds = unionObjectBounds(object.childObjectIds.flatMap((id) => {
        const member = transformedById.get(id);
        return member === undefined ? [] : [member];
      }));
      if (bounds !== undefined) {
        object = { ...object, ...bounds };
      }
    }
    transformedById.set(object.id, object);
    return object;
  });
  return { ...page, objects };
}

/**
 * Undo a codec-v1 misread. ChemDraft wrote every 2D CDXML attribute y-first through v1; reading such
 * a file with the (correct) x-first parsers yields the exact TRANSPOSE of the true geometry, so
 * swapping x/y back recovers it — no rotation, no reflection, and it is its own inverse.
 *
 * This replaced a CCW-90 rotation applied to any file whose CreationProgram said "ChemDraw". That
 * rotation existed to paper over the same y-first misread, but transpose ∘ rotation has determinant
 * −1: the net import of a real ChemDraw file was a MIRROR. Wedge/hash geometry flipped while `AS`
 * R/S strings imported verbatim, so the document claimed R over a depiction showing S.
 */
function transposeImportedObject(object: DocumentObject): DocumentObject {
  // Codec v1 was MIXED, not uniformly y-first. `formatPoint` wrote atom and text `p` y-first, but
  // `formatXyPoint` (Head3D/Tail3D/Center3D/MajorAxisEnd3D) and `formatXyBoundingBox` (graphic and
  // arrow BoundingBox) wrote x-first — already spec order. `importShapeGraphic` tags everything it
  // builds with `cdxmlCoordinateSpace: "xy"`, so that tag is the record of which half a v1 object
  // came from, and transposing a tagged object stands a horizontal arrow on its end and turns a
  // wide rectangle into a tall one somewhere else entirely.
  if (object.compatibility?.unknown.cdxmlCoordinateSpace === "xy") {
    return object;
  }

  if (object.type === "molecule") {
    const atoms = object.atoms.map((atom) => {
      const point = transposePoint(atom);
      if (!atom.labelOffset) {
        return { ...atom, ...point };
      }
      return {
        ...atom,
        ...point,
        labelOffset: { x: atom.labelOffset.y, y: atom.labelOffset.x }
      };
    });
    return {
      ...object,
      ...boundsForAtoms(atoms),
      atoms
    };
  }

  if (object.type === "reaction-arrow") {
    const start = object.start.kind === "point" && object.start.point
      ? { ...object.start, point: transposePoint(object.start.point) }
      : object.start;
    const end = object.end.kind === "point" && object.end.point
      ? { ...object.end, point: transposePoint(object.end.point) }
      : object.end;
    const pointBounds = start.kind === "point" && start.point && end.kind === "point" && end.point
      ? boundsForPoints([start.point, end.point])
      : transposeBox(object);
    return { ...object, ...pointBounds, start, end };
  }

  if (object.type === "graphic") {
    const data = { ...object.data };
    for (const key of ["lineStart", "lineEnd", "pathControlPoint", "arcCenter"] as const) {
      const point = data[key];
      if (point && typeof point === "object" && typeof point.x === "number" && typeof point.y === "number") {
        data[key] = transposePoint(point);
      }
    }
    return { ...object, ...transposeBox(object), data };
  }

  return { ...object, ...transposeBox(object) } as DocumentObject;
}

function transposeBox(
  box: { x: number; y: number; width: number; height: number }
): { x: number; y: number; width: number; height: number } {
  return { x: box.y, y: box.x, width: box.height, height: box.width };
}

function transposePoint(point: Point): Point {
  return { x: point.y, y: point.x };
}

/**
 * ChemDraw stores an abbreviation — SO3, Ph, Boc — as a node that CARRIES its own little molecule:
 * a nested `<fragment>` holding the real atoms plus one `ExternalConnectionPoint`, a pseudo-atom
 * marking where the abbreviation attaches to the rest of the drawing. The label ("SO3") is only
 * the text drawn in its place.
 *
 * Read as an ordinary node, such a node has no `Element` attribute, and the import used to fall
 * through to carbon: the sulfonate in a real NSF figure opened as a plain CH2, sulfur, oxygens and
 * charge silently gone. Expanding the nested fragment instead brings the actual atoms in, and the
 * bonds that reached the abbreviation are re-pointed at the atom the connection point marks.
 *
 * When an abbreviation cannot be expanded — no atoms inside, or more than one attachment point,
 * where guessing which outer bond goes where would invent chemistry — the node is kept with its
 * label as a literal one ("SO3" reads as SO3, no implicit hydrogens) and a warning names it. A
 * label a chemist can see and correct beats a carbon nobody notices.
 */
interface ExpandedCdxmlNodes {
  atomElements: XmlElementView[];
  bondElements: XmlElementView[];
  /**
   * Every expanded abbreviation (an alias), inner ones before the abbreviation holding them, with
   * the id its connection point names in its nested fragment, if it has one. A list, never a map
   * keyed by id: two aliases carrying one id are both kept, so `resolveCdxmlFragmentSourceIds` sees
   * the clash. An abbreviation without an attachment is listed too: it still carries its id.
   */
  aliases: { aliasCdxmlId: string; attachmentCdxmlId?: string }[];
  /** Node -> the label it keeps as a literal one. Keyed by the node itself, never by its id. */
  literalLabelByNode: Map<XmlElementView, string>;
  /**
   * Top-level nodes that read no label of their own and keep no source, whose own text, if any, is
   * checked against the atom each imports as (`cdxmlUnreadTextWarning`) once the atoms are built.
   */
  unreadTextNodes: XmlElementView[];
  abbreviations: {
    source: XmlElementView;
    /** The expanded nodes this abbreviation stands for, by element: membership never resolves an id. */
    atomNodes: XmlElementView[];
    /** The id its connection point names; resolved, like every id, by `resolveCdxmlFragmentSourceIds`. */
    attachmentCdxmlId?: string;
    expanded: boolean;
    depth: number;
  }[];
}

function expandCdxmlAbbreviationNodes(
  atomElements: readonly XmlElementView[],
  bondElements: readonly XmlElementView[],
  warnings: CompatibilityConversionWarning[],
  depth = 0
): ExpandedCdxmlNodes {
  const expandedAtoms: XmlElementView[] = [];
  const expandedBonds: XmlElementView[] = [...bondElements];
  const aliases: ExpandedCdxmlNodes["aliases"] = [];
  const literalLabelByNode = new Map<XmlElementView, string>();
  const unreadTextNodes: XmlElementView[] = [];
  const abbreviations: ExpandedCdxmlNodes["abbreviations"] = [];

  for (const atomElement of atomElements) {
    const nested = childElements(atomElement, "fragment")[0];
    const nodeId = atomElement.attributes.id ?? "";
    // Every node passes here before any label or abbreviation handling. One that states an Element
    // and an Isotope is that element (`cdxmlNodeIsIsotopicElement`): no literal label, never expanded.
    if (cdxmlNodeIsIsotopicElement(atomElement.attributes)) {
      expandedAtoms.push(atomElement);
      if (depth > 0) abbreviations.push({ source: atomElement, atomNodes: [atomElement], expanded: false, depth });
      if (nested || cdxmlNodeTypeIsLabel(atomElement.attributes)) {
        const label = cdxmlAtomLabelText(atomElement);
        const element = elementFromCdxmlAtom(atomElement.attributes.Element);
        warnings.push({
          code: "cdxml.isotopic_node_read_as_element",
          sourceObjectId: nodeId,
          message: `Node ${nodeId}${label ? ` ("${label}")` : ""} states the element ${element} with isotope ` +
            `${atomElement.attributes.Isotope}, so it was imported as that element` +
            (nested ? "; the group drawn inside it was not expanded." : ", not as a label or an abbreviation.")
        });
      } else if (depth === 0) {
        // A plain isotopic node: its text ("nPr" on praseodymium-141) is not read either. The warning
        // above already names the label of a label kind or an abbreviation.
        unreadTextNodes.push(atomElement);
      }
      continue;
    }
    if (!nested) {
      expandedAtoms.push(atomElement);
      // A standard nickname/formula node need not carry an expansion. Its text belongs to this
      // atom, not to another carbon or a standalone text object. Never infer an element from the
      // absent Element attribute (whose default would otherwise be carbon). Whether the node's own
      // label is read is the one rule the CDX writer also uses (`cdxmlNodeLabelRead`), so an
      // Unspecified node with Element="Ar" keeps its text label, and a plain node with Element="Ar"
      // stays aryl, through a CDX save.
      const literalLabel = cdxmlNodeLabelRead(atomElement.attributes,
        { text: cdxmlAtomOwnText(atomElement), hasFragment: false });
      if (literalLabel !== undefined) {
        const label = cdxmlAtomLabelText(atomElement);
        literalLabelByNode.set(atomElement, literalLabel);
        // Keep the source kind, charge, annotations and label runs for visible interchange.
        abbreviations.push({ source: atomElement, atomNodes: [atomElement], expanded: false, depth });
        warnings.push({
          code: "cdxml.abbreviation_not_expanded",
          sourceObjectId: nodeId,
          message: label
            ? `Kept abbreviation node ${nodeId} ("${label}") as a literal label with its bonds: it carries no expanded atom graph.`
            : `Kept abbreviation node ${nodeId} as an unknown atom (*): it carries neither label text nor an expanded atom graph.`
        });
      } else if (depth > 0) {
        // Live atoms inside rebuilt superatoms need the same attribute merge as literal nodes.
        abbreviations.push({ source: atomElement, atomNodes: [atomElement], expanded: false, depth });
      } else {
        // `cdxmlNodeLabelRead` reads no label of the node's own, so any text of its own that says
        // more than the node imports as ("Ph" on Element="Ar", "8" or "+6") is not imported. Say so
        // rather than drop it quietly (AGENTS.md §7). A node nested in an expanded abbreviation
        // (the branch above) is not warned about: its text is not read either, but the abbreviation's
        // stored source keeps it, and a CDXML save writes it back unchanged. Whether the text says
        // more is decided against the imported atom, once the fragment's atoms are built.
        unreadTextNodes.push(atomElement);
      }
      continue;
    }

    const label = cdxmlNodeLabelRead(atomElement.attributes,
      { text: cdxmlAtomOwnText(atomElement), hasFragment: true });
    const nestedAtoms = childElements(nested, "n");
    const nestedBonds = childElements(nested, "b");
    const connectionPoints = nestedAtoms.filter((nestedAtom) => isCdxmlConnectionPoint(nestedAtom.attributes));
    const connectionPointIds = new Set(connectionPoints.map((nestedAtom) => nestedAtom.attributes.id ?? ""));
    const bodyAtoms = nestedAtoms.filter((nestedAtom) => !isCdxmlConnectionPoint(nestedAtom.attributes));
    const touchesConnectionPoint = (bondElement: XmlElementView) =>
      connectionPointIds.has(bondElement.attributes.B ?? "") ||
      connectionPointIds.has(bondElement.attributes.E ?? "");
    const attachment = nestedBonds
      .filter(touchesConnectionPoint)
      .map((bondElement) => connectionPointIds.has(bondElement.attributes.B ?? "")
        ? bondElement.attributes.E
        : bondElement.attributes.B)
      .find((id): id is string => id !== undefined);

    const notExpandableReason = abbreviationExpansionIssue(atomElement.attributes,
      childElements(atomElement, "fragment").map(fragment => ({ atoms: childElements(fragment, "n").map(n => n.attributes), bonds: childElements(fragment, "b").map(b => b.attributes) })),
      bondElements.map(bond => bond.attributes), depth);
    if (notExpandableReason) {
      // An Element naming nothing is warned about where the atom is imported, not here.
      const element = elementFromCdxmlAtom(atomElement.attributes.Element) ?? "*";
      const keptAs = label ? "a label" : element === "C" ? "a carbon atom" : `an atom (${element})`;
      warnings.push({
        code: "cdxml.abbreviation_not_expanded",
        sourceObjectId: nodeId,
        message: `Kept abbreviation node ${nodeId}${label ? ` ("${label}")` : ""} as ${keptAs}: ${notExpandableReason}`
      });
      expandedAtoms.push(atomElement);
      abbreviations.push({ source: atomElement, atomNodes: [atomElement], expanded: false, depth });
      if (label) {
        literalLabelByNode.set(atomElement, label);
      }
      continue;
    }

    for (const connectionPoint of connectionPoints) {
      if (!cdxmlConnectionPointDeclaresAtom(connectionPoint.attributes)) continue;
      const attributes = connectionPoint.attributes;
      const charge = Number(attributes.Charge);
      const chargeDeclaration = Number.isFinite(charge) && charge !== 0 ? ` and Charge="${attributes.Charge}"` : "";
      const radicalDeclaration = attributes.Radical !== undefined && !["None", "0"].includes(attributes.Radical)
        ? ` and Radical="${attributes.Radical}"` : "";
      warnings.push({
        code: "cdxml.connection_point_atom_not_drawn",
        sourceObjectId: attributes.id,
        message: `Connection point node ${attributes.id ?? "<unnamed>"} declares Element="${attributes.Element ?? "<unset>"}" ` +
          `and Isotope="${attributes.Isotope ?? "<unset>"}"${chargeDeclaration}${radicalDeclaration}; ` +
          "the declared atom was not drawn because the node is a connection point."
      });
    }

    // The nested fragment may itself hold an abbreviation.
    const inner = expandCdxmlAbbreviationNodes(
      bodyAtoms,
      nestedBonds.filter((bondElement) => !touchesConnectionPoint(bondElement)),
      warnings,
      depth + 1
    );
    expandedAtoms.push(...inner.atomElements);
    expandedBonds.push(...inner.bondElements);
    aliases.push(...inner.aliases);
    inner.literalLabelByNode.forEach((value, node) => literalLabelByNode.set(node, value));
    if (!label) warnings.push({ code: "cdxml.abbreviation_label_missing",
      message: `Expanded abbreviation node ${nodeId} has no label text; its source node is retained as compatibility data.` });
    abbreviations.push({ source: atomElement, expanded: true, depth,
      atomNodes: inner.atomElements, attachmentCdxmlId: attachment });
    abbreviations.push(...inner.abbreviations);
    // Every expanded wrapper carries its own id, attached or not, so a clash with it is always seen.
    // The attachment may name a nested abbreviation; the chain is followed when ids are resolved.
    // A wrapper with neither an id nor an attachment carries nothing and names nothing.
    if (nodeId !== "" || attachment !== undefined) {
      aliases.push({ aliasCdxmlId: nodeId, ...(attachment === undefined ? {} : { attachmentCdxmlId: attachment }) });
    }
  }

  return {
    atomElements: expandedAtoms,
    bondElements: expandedBonds,
    aliases,
    literalLabelByNode,
    unreadTextNodes,
    abbreviations
  };
}

/**
 * The `cdxml.atom_label_text_not_read` warning for a node the import reads no label of its own on
 * (`cdxmlNodeLabelRead` is undefined) and keeps no source of, or undefined when its own text (its
 * <t> text, else its GenericNickname) loses nothing: it is absent, it is the label the Element reads
 * as ("Ar"), it is "*" on a node that imports as the unknown atom, or it only draws the element
 * the node imports as (`cdxmlTextShowsElement`: "OH" on an oxygen with one hydrogen, "141Pr" on
 * praseodymium-141). `importedAtom` is the atom the node was imported as, with the hydrogen count
 * the import gives it; text that disagrees with it ("13CH3" on an ordinary carbon, "Na+" on a
 * neutral sodium) is named. The message names `sourceFormat`, the format the node was read from.
 */
function cdxmlUnreadTextWarning(atomElement: XmlElementView, importedAtom: CdxmlImportedElementAtom,
  sourceFormat: "CDXML" | "CDX"): CompatibilityConversionWarning | undefined {
  const attributes = atomElement.attributes;
  const nodeId = attributes.id ?? "";
  const ownText = cdxmlAtomLabelText(atomElement);
  if (ownText === undefined) return undefined;
  const reading = cdxmlElementReading(attributes);
  let importedAs: string;
  if (reading.kind === "label") {
    if (ownText === reading.text) return undefined;
    importedAs = elementFromCdxmlAtom(reading.text) === undefined
      ? `its Element "${reading.text}" names no element, so the node was imported as the unknown atom (*).`
      : `the node was imported with its Element "${reading.text}" as the label.`;
  } else {
    const symbol = elementFromCdxmlAtom(attributes.Element);
    if (symbol === undefined) {
      if (ownText === "*") return undefined;
      importedAs = `its Element "${attributes.Element}" names no element, so the node was imported as the unknown atom (*).`;
    } else {
      if (cdxmlTextShowsElement(ownText, importedAtom)) return undefined;
      importedAs = cdxmlElementTextReading(ownText, importedAtom.element) !== undefined
        ? `it draws the element, but not the atom the node was imported as: ${describeImportedElementAtom(importedAtom)}.`
        : attributes.Element === undefined
        ? `the node states no Element, so it was imported as carbon (C).`
        : cdxmlNodeIsIsotopicElement(attributes)
          ? `the node was imported as ${symbol} with isotope ${attributes.Isotope}, as its Element "${attributes.Element}" and Isotope state.`
          : `the node was imported as ${symbol}, the element its Element "${attributes.Element}" names.`;
    }
  }
  return {
    code: "cdxml.atom_label_text_not_read",
    sourceObjectId: nodeId,
    message: `${sourceFormat} node ${nodeId}'s own text "${ownText}" was not imported: ${importedAs}`
  };
}

/** The imported atom as a warning names it: "C with 3 hydrogens and charge 0", with any isotope. */
function describeImportedElementAtom(atom: CdxmlImportedElementAtom): string {
  const isotope = atom.isotope === undefined ? "" : `, isotope ${atom.isotope}`;
  const radical = atom.markRadicals ? `, ${atom.markRadicals === 1 ? "a radical" : "a diradical"}` : "";
  return `${atom.element}${isotope}, charge ${atom.formalCharge}, ` +
    `${atom.hydrogens} hydrogen${atom.hydrogens === 1 ? "" : "s"}${radical}`;
}

/** The text ChemDraw draws in place of a node: "SO3", "OH", "Ph". */
function cdxmlAtomLabelText(atomElement: XmlElementView): string | undefined {
  return cdxmlNodeOwnLabelText(atomElement.attributes, cdxmlAtomOwnText(atomElement));
}

/** A node's <t> text, untrimmed; undefined when it has no <t>. */
function cdxmlAtomOwnText(atomElement: XmlElementView): string | undefined {
  const labelElement = childElements(atomElement, "t")[0];
  return labelElement ? textContent(labelElement.children) : undefined;
}

/**
 * A fragment's one resolution of source ids (AGENTS.md §7), decided before anything reads an id and
 * independent of node order. Phase A counts, in a single pass, every carrier of an id: each node of
 * the expanded fragment (plain atoms, expanded abbreviation internals, kept abbreviations) and each
 * expanded abbreviation (an alias), with or without an attachment. Attachment ids are references, not carriers. Phase B reads only
 * those counts: an id names a node only when exactly one carrier holds it and that carrier is a node;
 * an alias names an atom only when its own id and its attachment id (followed through nested
 * aliases) both resolve. Nothing is decided while the counts are still incomplete, so the order in
 * which nodes or aliases appear cannot change the result.
 */
interface CdxmlSourceIdResolution {
  /** Source id -> index of the one node it names. Node ids in node order, then aliases in expansion order. */
  nodeIndexBySourceId: Map<string, number>;
  /** How many nodes and aliases of the fragment carry each id. */
  carrierCountBySourceId: Map<string, number>;
  /** Alias id -> why a reference to it names no atom, when the reason is a shared id. */
  aliasProblemById: Map<string, string>;
  /** The literal label each node keeps: its own, never one looked up through an id. */
  literalLabels: readonly (string | undefined)[];
}

function resolveCdxmlFragmentSourceIds(
  nodes: readonly { sourceId: string; literalLabel?: string }[],
  aliases: readonly { aliasCdxmlId: string; attachmentCdxmlId?: string }[]
): CdxmlSourceIdResolution {
  // Phase A: every carrier of every id, counted once over the whole fragment.
  const carrierCountBySourceId = new Map<string, number>();
  const count = (id: string) => carrierCountBySourceId.get(id) ?? 0;
  for (const node of nodes) carrierCountBySourceId.set(node.sourceId, count(node.sourceId) + 1);
  for (const alias of aliases) carrierCountBySourceId.set(alias.aliasCdxmlId, count(alias.aliasCdxmlId) + 1);

  // Phase B: resolution from the finished counts only.
  const nodeIndexBySourceId = new Map<string, number>();
  nodes.forEach((node, index) => {
    if (count(node.sourceId) === 1) nodeIndexBySourceId.set(node.sourceId, index);
  });
  const uniqueAliasById = new Map(aliases.filter(alias => count(alias.aliasCdxmlId) === 1)
    .map(alias => [alias.aliasCdxmlId, alias]));
  const aliasProblemById = new Map<string, string>();
  for (const alias of aliases) {
    if (count(alias.aliasCdxmlId) > 1) {
      aliasProblemById.set(alias.aliasCdxmlId, "an id carried by an expanded abbreviation and by another node; " +
        "it was not joined to either and was skipped.");
    }
  }
  const aliasOutcome = new Map<string, { nodeIndex?: number; problem?: string }>();
  const resolveAlias = (alias: { aliasCdxmlId: string; attachmentCdxmlId?: string }, visiting: Set<string>): { nodeIndex?: number; problem?: string } => {
    const known = aliasOutcome.get(alias.aliasCdxmlId);
    if (known) return known;
    // A cycle of abbreviations naming each other resolves to nothing; no shared id caused it.
    if (visiting.has(alias.aliasCdxmlId)) return {};
    visiting.add(alias.aliasCdxmlId);
    const attachment = alias.attachmentCdxmlId;
    let outcome: { nodeIndex?: number; problem?: string } = {};
    if (attachment === undefined) {
      // An abbreviation with no attachment names no atom; it only carries its id.
    } else if (count(attachment) > 1) {
      outcome = { problem: `an expanded abbreviation whose attachment atom id ${attachment} is carried by ` +
        `${count(attachment)} nodes of its fragment; it was not joined to any of them and was skipped.` };
    } else if (nodeIndexBySourceId.has(attachment)) {
      outcome = { nodeIndex: nodeIndexBySourceId.get(attachment) };
    } else {
      const nested = uniqueAliasById.get(attachment);
      const inner = nested ? resolveAlias(nested, visiting) : {};
      outcome = inner.problem ? { problem: `an expanded abbreviation attached through node ${attachment}, ${inner.problem}` } : inner;
    }
    visiting.delete(alias.aliasCdxmlId);
    aliasOutcome.set(alias.aliasCdxmlId, outcome);
    return outcome;
  };
  for (const alias of aliases) {
    if (count(alias.aliasCdxmlId) !== 1) continue;
    const outcome = resolveAlias(alias, new Set());
    if (outcome.nodeIndex !== undefined) nodeIndexBySourceId.set(alias.aliasCdxmlId, outcome.nodeIndex);
    else if (outcome.problem !== undefined) aliasProblemById.set(alias.aliasCdxmlId, outcome.problem);
  }
  return { nodeIndexBySourceId, carrierCountBySourceId, aliasProblemById, literalLabels: nodes.map(node => node.literalLabel) };
}

function importFragment(
  fragment: XmlElementView,
  pageIndex: number,
  objectIndex: number,
  warnings: CompatibilityConversionWarning[],
  context: ImportPageContext
): MoleculeObject | undefined {
  const expansion = expandCdxmlAbbreviationNodes(
    childElements(fragment, "n"),
    childElements(fragment, "b"),
    warnings
  );
  const atomElements = expansion.atomElements;
  const bondElements = expansion.bondElements;
  const unsupportedRadical = atomElements.find((atom) => atom.attributes.Radical !== undefined && !["None", "0", "Doublet", "2", "Triplet", "3"].includes(atom.attributes.Radical));
  if (unsupportedRadical) {
    warnings.push({ code: "cdxml.atom_radical_unsupported", message: `${context.sourceFormat} import failed: Radical="${unsupportedRadical.attributes.Radical}" on atom ${unsupportedRadical.attributes.id ?? "<unnamed>"} cannot be represented without changing its electron state; fragment skipped.` });
    return undefined;
  }
  if (atomElements.length === 0) {
    warnings.push({
      code: "cdxml.empty_fragment_skipped",
      message: `Skipped a ${context.sourceFormat} fragment without atoms.`
    });
    return undefined;
  }

  const objectId = `cdxml_molecule_${pageIndex + 1}_${objectIndex}`;
  const marginWidthPt = inheritedCdxmlMarginWidthPt(fragment, context.marginWidthPt, context.sourceFormat, warnings);
  const atomIdAt = (atomIndex: number) => `atom_${String(atomIndex + 1).padStart(3, "0")}`;
  // One resolution of source ids per fragment, decided before any reference is read and before any
  // atom is built (`resolveCdxmlFragmentSourceIds`). Every consumer below (literal labels, bond
  // endpoints, abbreviation aliases, double-bond sides, superatom attachments, the retained id map and
  // lone-pair anchors) reads `atomIdBySourceId` or this resolution and nothing else, so no reference
  // resolves to the last of several nodes. A node without an id is keyed by its generated atom id.
  const nodeSourceIds = atomElements.map((atomElement, atomIndex) => atomElement.attributes.id ?? atomIdAt(atomIndex));
  const resolution = resolveCdxmlFragmentSourceIds(
    atomElements.map((atomElement, atomIndex) => ({ sourceId: nodeSourceIds[atomIndex],
      literalLabel: expansion.literalLabelByNode.get(atomElement) })),
    expansion.aliases);
  const carrierCount = (cdxmlId: string) => resolution.carrierCountBySourceId.get(cdxmlId) ?? 0;
  const duplicatedNodeId = (cdxmlId: string | undefined) => cdxmlId !== undefined && carrierCount(cdxmlId) > 1;
  const atomIdBySourceId = new Map([...resolution.nodeIndexBySourceId].map(([sourceId, atomIndex]) => [sourceId, atomIdAt(atomIndex)]));
  const cdxmlAtomStereochemistryByAtomId: Record<string, { assignment: "R" | "S"; cdxmlAtomId: string; geometry?: string }> = {};
  const statedHydrogensByAtomId = new Map<string, number>();
  const atomLabelColors: Record<string, string> = {};
  const bondColors: Record<string, string> = {};
  const atoms: MoleculeAtom[] = atomElements.map((atomElement, atomIndex) => {
    const atomId = atomIdAt(atomIndex);
    const cdxmlId = atomElement.attributes.id ?? atomId;
    const label = childElements(atomElement, "t")[0];
    const labelRun = label ? childElements(label, "s")[0] : undefined;
    const color = colorForCdxmlIndex(labelRun?.attributes.color ?? label?.attributes.color ?? atomElement.attributes.color ?? fragment.attributes.color, context.colorTable);
    if (color) atomLabelColors[atomId] = color;
    const statedHydrogensText = atomElement.attributes.NumHydrogens;
    const statedHydrogens = statedHydrogensText?.trim() ? parseInteger(statedHydrogensText) : undefined;
    if (statedHydrogens !== undefined && statedHydrogens >= 0) {
      statedHydrogensByAtomId.set(atomId, statedHydrogens);
    } else if (statedHydrogensText !== undefined) {
      // Never dropped silently (AGENTS.md §7): a value that is no count cannot be kept, so say so.
      warnings.push({ code: "cdxml.atom_hydrogen_count_invalid", sourceObjectId: objectId, atomIds: [atomId],
        message: `${context.sourceFormat} atom ${cdxmlId} has NumHydrogens="${statedHydrogensText}", which is not a hydrogen count; it was not imported.` });
    }
    const xyz = atomElement.attributes.xyz?.trim().split(/\s+/).map(Number);
    const spatial = xyz?.length === 3 && xyz.every(Number.isFinite) ? xyz : undefined;
    if (xyz && !spatial) warnings.push({ code: "cdxml.atom_xyz_malformed", sourceObjectId: objectId, atomIds: [atomId],
      message: `${context.sourceFormat} atom ${cdxmlId} has xyz="${atomElement.attributes.xyz}", which is not three finite numbers; its depth is not imported` +
        (atomElement.attributes.p === undefined ? " and, with no page position (p), it is placed at the origin." : ".") });
    const point = parseCdxmlPoint(atomElement.attributes.p ?? (spatial ? atomElement.attributes.xyz : undefined));
    // A native atom shares x/y between its page and spatial coordinates. Restore
    // depth when both projections agree, including projections without a separate p.
    const z = spatial && Math.abs(cdxmlToCssPx(spatial[0]) - point.x) < 0.0001 &&
      Math.abs(cdxmlToCssPx(spatial[1]) - point.y) < 0.0001 ? cdxmlToCssPx(spatial[2]) : undefined;
    const labelPoint = cdxmlAtomLabelPoint(atomElement);
    const literalLabel = resolution.literalLabels[atomIndex];
    if (literalLabel !== undefined && duplicatedNodeId(cdxmlId)) {
      // The label is this node's own; a node sharing its id keeps its own element (AGENTS.md §7).
      warnings.push({ code: "cdxml.atom_label_id_duplicated", sourceObjectId: objectId, atomIds: [atomId],
        message: `${context.sourceFormat} node ${cdxmlId} ("${literalLabel}") shares its id with ${carrierCount(cdxmlId) - 1} other ` +
          `node${carrierCount(cdxmlId) === 2 ? "" : "s"} of its fragment; the label was kept on that node only, and no node sharing the id took it.` });
    }
    let element = elementFromCdxmlAtom(atomElement.attributes.Element);
    if (element === undefined) {
      // Kept as an unknown atom with its bonds, never carbon: the file names no element here, and
      // a guess would change the chemistry without a trace (AGENTS.md §7). A kept abbreviation
      // label stands in for the element, so only a bare atom is reported.
      element = "*";
      if (literalLabel === undefined) {
        warnings.push({
          code: "cdxml.atom_element_unknown",
          message: `${context.sourceFormat} atom ${cdxmlId} has Element="${atomElement.attributes.Element}", which names no element; imported as an unknown atom (*).`,
          sourceObjectId: objectId,
          atomIds: [atomId]
        });
      }
    }
    const stereoAssignment = cdxmlAtomStereoAssignment(atomElement.attributes.AS);
    if (stereoAssignment) {
      const geometry = atomElement.attributes.Geometry?.trim();
      cdxmlAtomStereochemistryByAtomId[atomId] = {
        assignment: stereoAssignment,
        cdxmlAtomId: cdxmlId,
        ...(geometry ? { geometry } : {})
      };
    }
    return {
      id: atomId,
      ...cdxmlAtomChemistry(atomElement.attributes, literalLabel),
      ...(z === undefined ? {} : { z }),
      x: point.x,
      y: point.y,
      ...(labelPoint ? { labelOffset: { x: labelPoint.x - point.x, y: labelPoint.y - point.y } } : {})
    };
  });
  // A node whose source element is kept (an abbreviation record) stays in the ChemDraft document,
  // so its object-tag text is kept but not shown; any other atom's object-tag text is dropped.
  // An expanded abbreviation's own <n> is checked too.
  const keptSources = new Set(expansion.abbreviations.map((item) => item.source));
  warnings.push(...atomObjectTagTextWarnings([
    ...atomElements.map((element, atomIndex) => ({ element, cdxmlId: nodeSourceIds[atomIndex], atomIds: [atomIdAt(atomIndex)], kept: keptSources.has(element), stereoImported: true })),
    ...expansion.abbreviations.filter((item) => item.expanded).map((item) => ({ element: item.source, cdxmlId: item.source.attributes.id ?? "(no id)",
      atomIds: item.atomNodes.map((node) => atomIdAt(atomElements.indexOf(node))), kept: true, stereoImported: false }))
  ], objectId, context.sourceFormat));
  // How warnings name an atom: its own source id, or the abbreviation id that stands for it.
  const cdxmlIdByAtomId = new Map(atoms.map((atom, atomIndex) => [atom.id, nodeSourceIds[atomIndex]]));
  // A bond drawn to an expanded abbreviation lands on the atom its connection point marked: the
  // sulfur of an expanded SO3, not the vanished node. Where the resolution found the alias ambiguous,
  // a bond naming it is skipped with a warning saying why (`ambiguousAliasIds`).
  for (const alias of expansion.aliases) {
    const atomId = atomIdBySourceId.get(alias.aliasCdxmlId);
    // Resolved only when no node carries its id, so this never renames a node's own atom.
    if (atomId !== undefined) cdxmlIdByAtomId.set(atomId, alias.aliasCdxmlId);
  }
  /** Alias id -> why a bond naming it was skipped. */
  const ambiguousAliasIds = resolution.aliasProblemById;
  const resolvedAtomId = (cdxmlId: string | undefined) => cdxmlId === undefined ? undefined : atomIdBySourceId.get(cdxmlId);
  const atomById = new Map(atoms.map((atom) => [atom.id, atom]));
  const atomForSourceId = (cdxmlId: string | undefined) => {
    const atomId = resolvedAtomId(cdxmlId);
    return atomId === undefined ? undefined : atomById.get(atomId);
  };
  // A bond whose end resolves to no atom, or to none of several, joins nothing (skipped below, with
  // a warning). Circular-ordering sides read only the bonds kept: two ends resolving to two atoms.
  const bondEndpoint = (cdxmlId: string | undefined) => resolvedAtomId(cdxmlId) ?? "";
  const retainedBondElements = bondElements.filter((bondElement) => {
    const fromAtomId = resolvedAtomId(bondElement.attributes.B);
    const toAtomId = resolvedAtomId(bondElement.attributes.E);
    return fromAtomId !== undefined && toAtomId !== undefined && fromAtomId !== toAtomId;
  });
  const cdxmlIdByBondId = new Map<string, string>();
  const cdxmlUnknownBondOrdersByBondId: Record<string, string> = {};
  const dashedSingleBondIds: string[] = [];
  const explicitPositionIds = new Set<string>();
  const bonds: MoleculeBond[] = bondElements.map((bondElement, bondIndex) => {
    const bondId = `bond_${String(bondIndex + 1).padStart(3, "0")}`;
    const color = colorForCdxmlIndex(bondElement.attributes.color ?? fragment.attributes.color, context.colorTable);
    if (color) bondColors[bondId] = color;
    const order = moleculeBondOrderFromCdxml(bondElement.attributes.Order, warnings, objectId, bondId, context.sourceFormat);
    if (order === "unknown" && bondElement.attributes.Order !== undefined) {
      cdxmlUnknownBondOrdersByBondId[bondId] = bondElement.attributes.Order;
    }
    const bond: MoleculeBond = {
      id: bondId,
      fromAtomId: bondEndpoint(bondElement.attributes.B),
      toAtomId: bondEndpoint(bondElement.attributes.E),
      order
    };
    const ambiguousEnd = [bondElement.attributes.B, bondElement.attributes.E].find(id => id !== undefined && ambiguousAliasIds.has(id));
    if (ambiguousEnd !== undefined) warnings.push({ code: "cdxml.bond_alias_id_ambiguous", sourceObjectId: objectId,
      message: `${context.sourceFormat} bond ${bondElement.attributes.id ?? bondId} names node ${ambiguousEnd}, ${ambiguousAliasIds.get(ambiguousEnd)}` });
    const duplicatedEnd = ambiguousEnd === undefined
      ? [bondElement.attributes.B, bondElement.attributes.E].find(duplicatedNodeId) : undefined;
    if (duplicatedEnd !== undefined) warnings.push({ code: "cdxml.bond_node_id_duplicated", sourceObjectId: objectId,
      message: `${context.sourceFormat} bond ${bondElement.attributes.id ?? bondId} names node ${duplicatedEnd}, an id carried by ` +
        `${carrierCount(duplicatedEnd)} nodes of its fragment; it was not joined to any of them and was skipped.` });
    const cdxmlBondId = bondElement.attributes.id ?? bondId;
    const ref = { objectId, bondId };
    context.bondRefsByCdxmlId.set(cdxmlBondId, ref);
    cdxmlIdByBondId.set(bondId, cdxmlBondId);
    const z = parseInteger(bondElement.attributes.Z);
    if (z !== undefined) {
      context.zByRefKey.set(bondRefKey(ref), z);
    }
    if (bondElement.attributes.Display) {
      context.displayByRefKey.set(bondRefKey(ref), bondElement.attributes.Display);
    }
    const crossingPartnerIds = splitCdxmlIdList(bondElement.attributes.CrossingBonds);
    if (crossingPartnerIds.length > 0) {
      context.crossingHints.push({ sourceBondId: cdxmlBondId, partnerBondIds: crossingPartnerIds });
    }
    const explicitSide = doubleBondSideFromCdxmlDoublePosition(bondElement.attributes.DoublePosition);
    if (order === "double" && explicitSide) explicitPositionIds.add(bondId);
    const doubleBondSide = explicitSide
      ?? (order === "double" ? doubleBondSideFromCircularOrdering(bondElement, retainedBondElements, atomForSourceId) : undefined);
    if (doubleBondSide) {
      bond.display = { ...(bond.display ?? {}), doubleBondSide };
    }
    const dative = isCdxmlDativeOrder(bondElement.attributes.Order);
    const bondDisplay = cdxmlBondDisplay(bondElement.attributes.Display, bondElement.attributes.Order);
    const secondLine = order === "double" && !dative ? cdxmlDoubleBondSecondLineStyle(bondElement.attributes) : undefined;
    if (dative) {
      // A dative bond is drawn dashed (`isDativeBond`), whatever Display said. A wedge, hash or bold
      // display cannot also be kept, and must not swap the endpoints either: CDXML writes a dative
      // bond donor (B) to acceptor (E).
      if (bondDisplay && bondDisplay.bondStyle !== "dashed") {
        warnings.push({
          code: "cdxml.bond_display_unsupported",
          message: `${context.sourceFormat} dative bond display "${bondElement.attributes.Display}" was replaced by the dashed style ChemDraft draws dative bonds with.`,
          sourceObjectId: objectId,
          bondIds: [bondId]
        });
      }
      bond.display = { ...(bond.display ?? {}), bondStyle: "dashed" };
    } else if (order === "double" && bondElement.attributes.Display === "Wavy") {
      // Explicit unknown E/Z must take precedence over stereo inferred from the 2D geometry.
      // DoublePosition controls line placement, not this stereochemical intent.
      bond.stereo = "either";
    } else if (secondLine) {
      bond.display = { ...(bond.display ?? {}), bondStyle: secondLine };
    } else if (bondDisplay) {
      if (bondDisplay.bondStyle === "dashed" && order === "single") {
        dashedSingleBondIds.push(bondId);
      }
      bond.display = { ...(bond.display ?? {}), bondStyle: bondDisplay.bondStyle };
      if (bondDisplay.narrowAtEnd) {
        // CDXML WedgeEnd/WedgedHashEnd put the narrow (stereocenter) end at E; ChemDraft
        // keeps the narrow end at fromAtomId, so swap B/E to preserve the wedge direction.
        const narrowAtomId = bond.toAtomId;
        bond.toAtomId = bond.fromAtomId;
        bond.fromAtomId = narrowAtomId;
      }
    } else if (bondElement.attributes.Display) {
      warnings.push({
        code: "cdxml.bond_display_unsupported",
        message: `${context.sourceFormat} bond display "${bondElement.attributes.Display}" is not represented in the current ChemDraft molecule schema.`,
        sourceObjectId: objectId,
        bondIds: [bondId]
      });
    }
    if (order === "double") {
      // Do not guess that a secondary display or a CIP annotation means the crossed convention.
      // These attributes are not mapped; name them rather than silently discarding the hint.
      for (const attribute of ["Display2", "BS"] as const) {
        const value = bondElement.attributes[attribute];
        if (value && !(attribute === "Display2" && secondLine)) {
          const display = attribute === "Display2" && bondElement.attributes.Display
            ? ` with Display="${bondElement.attributes.Display}"` : "";
          warnings.push({
            code: "cdxml.bond_stereo_attribute_unsupported",
            message: `${context.sourceFormat} double bond ${cdxmlBondId} attribute ${attribute}="${value}"${display} is not mapped to native stereo or style. Display="Wavy" marks E/Z-unspecified bonds; otherwise E/Z may be derived from coordinates.`,
            sourceObjectId: objectId,
            bondIds: [bondId]
          });
        }
      }
    }
    return bond;
  });
  const dashedSingleBondCount = dashedSingleBondIds.length;
  if (dashedSingleBondCount > 0) {
    // ChemDraw draws hydrogen and partial (forming/breaking) bonds as dashed singles too; ChemDraft
    // has one dashed single bond, the coordination bond, and every writer treats it as one (V3000
    // bond type 9, CDXML Order="dative"). Said at the door rather than discovered in an export.
    warnings.push({
      code: "cdxml.dashed_single_read_as_dative",
      message: `${dashedSingleBondCount} dashed single bond${dashedSingleBondCount === 1 ? " was" : "s were"} read as dative (coordination) bond${dashedSingleBondCount === 1 ? "" : "s"}, the only dashed single bond ChemDraft has; a hydrogen or partial bond drawn this way is exported as dative.`,
      sourceObjectId: objectId,
      bondIds: dashedSingleBondIds
    });
  }
  // A bond must join two different atoms of this fragment. One naming a missing atom used to keep
  // the raw CDXML id as its endpoint — a bond to nothing that every later consumer (renderer, SMILES,
  // valence) had to survive — and one from an atom to itself is no bond at all.
  const importedAtomIds = new Set(atoms.map((atom) => atom.id));
  const joinedBonds = bonds.filter(
    (bond) => importedAtomIds.has(bond.fromAtomId) && importedAtomIds.has(bond.toAtomId) && bond.fromAtomId !== bond.toAtomId
  );
  if (joinedBonds.length !== bonds.length) {
    // Crossing hints resolve CDXML bond ids through this map; a skipped bond must not stay reachable.
    // Only this fragment's skipped bonds, by the ids recorded while mapping: scanning the whole map
    // per fragment made a damaged file with thousands of such fragments quadratic to open.
    const keptBondIds = new Set(joinedBonds.map((bond) => bond.id));
    for (const bond of bonds) {
      const cdxmlBondId = cdxmlIdByBondId.get(bond.id);
      if (!keptBondIds.has(bond.id) && cdxmlBondId !== undefined && context.bondRefsByCdxmlId.get(cdxmlBondId)?.bondId === bond.id) {
        context.bondRefsByCdxmlId.delete(cdxmlBondId);
      }
    }
    // A warning names only bonds the molecule keeps: a skipped bond was never imported, so a warning
    // about it alone is about the molecule.
    for (const item of warnings) {
      if (item.sourceObjectId === objectId && item.bondIds) {
        const keptIds = item.bondIds.filter((bondId) => keptBondIds.has(bondId));
        if (keptIds.length > 0) {
          item.bondIds = keptIds;
        } else {
          delete item.bondIds;
        }
      }
    }
    warnings.push({
      code: "cdxml.bond_endpoints_invalid",
      message: `Skipped ${bonds.length - joinedBonds.length} ${context.sourceFormat} bond${bonds.length - joinedBonds.length === 1 ? "" : "s"} that did not join two different atoms of the fragment.`,
      sourceObjectId: objectId
    });
  }
  const normalizedBonds = refreshImportedCyclicDoubleBondSides(atoms, joinedBonds, explicitPositionIds);
  // Order=1.5 bonds cannot say whether a ring N is pyridine-type or an N–H; the file's NumHydrogens
  // can, so it is kept for the Kekulé resolution to honour. Literal labels also retain an explicit
  // count: their text supplies no implicit hydrogens and cannot replace the source constraint.
  // Snapshot atoms use the same policy even when nonliteral: only a source-fixed count becomes
  // a constraint. An absent attribute never freezes an ordinary atom's engine-derived H count; an
  // ordinary atom's stated count is decided by `keepStatedHydrogens` once those are in place.
  const aromaticAtomIds = new Set(normalizedBonds.flatMap((bond) =>
    bond.order === "aromatic" ? [bond.fromAtomId, bond.toAtomId] : []));
  const atomIdByNode = new Map(atomElements.map((atomElement, atomIndex) => [atomElement, atoms[atomIndex].id]));
  const snapshotAtomIds = new Set(expansion.abbreviations.filter(item => !item.expanded)
    .flatMap(item => item.atomNodes.map(node => atomIdByNode.get(node))));
  const ordinaryStatedAtoms: MoleculeAtom[] = [];
  for (const atom of atoms) {
    const stated = statedHydrogensByAtomId.get(atom.id);
    if (stated !== undefined && (atom.labelLiteral || aromaticAtomIds.has(atom.id) || snapshotAtomIds.has(atom.id))) {
      atom.hydrogenCount = stated;
    } else if (stated !== undefined) {
      ordinaryStatedAtoms.push(atom);
    }
  }
  warnings.push(...keepStatedHydrogens(ordinaryStatedAtoms, atoms, normalizedBonds,
    statedHydrogensByAtomId, cdxmlIdByAtomId, context.sourceFormat, objectId));
  warnings.push(...notCountedStatedHydrogens(atoms, normalizedBonds, cdxmlIdByAtomId, context.sourceFormat, objectId));
  // A node's own unread text is named unless it draws the atom the node was imported as, hydrogens
  // as the import counts them (the kept NumHydrogens, else the derived count) included.
  if (expansion.unreadTextNodes.length > 0) {
    const resolution = nativeBondOrderResolution(atoms, normalizedBonds);
    for (const node of expansion.unreadTextNodes) {
      const atom = atoms[atomElements.indexOf(node)];
      if (!atom) continue;
      const hydrogens = atom.hydrogenCount ??
        (nativeElementFromAtomLabel(atom.element) ? atomDerivedHydrogenCount(atom, normalizedBonds, atoms, resolution) : undefined) ?? 0;
      const unread = cdxmlUnreadTextWarning(node, { element: atom.element, isotope: atom.isotope,
        formalCharge: atom.formalCharge ?? 0, hydrogens, markRadicals: atom.markRadicals },
        context.sourceFormat);
      if (unread) warnings.push(unread);
    }
  }
  const atomStereochemistry = Object.entries(cdxmlAtomStereochemistryByAtomId).map(
    ([atomId, stereo]) => `${atomId}:${stereo.assignment}`
  );
  const chemistry: MoleculeObject["chemistry"] | undefined = atomStereochemistry.length > 0
    ? {
        atomCount: atoms.length,
        bondCount: normalizedBonds.length,
        radicalCount: 0,
        isotopeLabels: [],
        stereochemistry: atomStereochemistry,
        warnings: []
      }
    : undefined;
  const bounds = boundsForAtoms(atoms);
  const compatibilityWarning: CompatibilityWarning = {
    code: "cdxml.structure_string_not_derived",
    message: `Imported ${context.sourceFormat} atom/bond graph without deriving a canonical structure string.`,
    objectId
  };
  warnings.push({
    code: compatibilityWarning.code,
    message: compatibilityWarning.message,
    sourceObjectId: objectId
  });

  // The expanded graph remains authoritative for every chemistry consumer, including those that
  // take only atoms/bonds. Superatoms identify a labelled subset of that graph, never extra atoms.
  let superatomIndex = 0;
  const abbreviationRecords = expansion.abbreviations.map(item => ({
    atomIds: item.atomNodes.flatMap(node => atomIdByNode.get(node) ?? []),
    expanded: item.expanded,
    depth: item.depth,
    ...(!item.expanded ? { nativeState: cdxmlAtomNativeState(
      atoms.find(atom => atom.id === atomIdByNode.get(item.atomNodes[0]))!, atomStereochemistry) } : {}),
    // Superatom metadata has no ID. Retain its original array index as the source association,
    // independently of membership (nested groups can contain exactly the same live atoms).
    ...(item.expanded && cdxmlAtomLabelText(item.source) ? { superatomIndex: superatomIndex++ } : {}),
    // The codec tree retains character-data segments between children in source order.
    source: cdxElementFromOrderedTree([{ CDXML: [{ n: item.source.children, ":@": item.source.attributes }] }]).kids[0]
  }));
  const cdxmlAbbreviationAttachmentsByBondId = Object.fromEntries(bonds.flatMap((bond, index) => {
    const attrs = bondElements[index].attributes;
    return attrs.BeginAttach !== undefined || attrs.EndAttach !== undefined
      ? [[bond.id, { fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId,
        ...(attrs.BeginAttach !== undefined ? { BeginAttach: attrs.BeginAttach } : {}),
        ...(attrs.EndAttach !== undefined ? { EndAttach: attrs.EndAttach } : {}) }]] : [];
  }));
  const superatoms: MoleculeObject["superatoms"] = expansion.abbreviations.flatMap((item, index) => {
    const label = cdxmlAtomLabelText(item.source);
    if (!item.expanded || !label) return [];
    const atomIds = abbreviationRecords[index].atomIds;
    const members = new Set(atomIds);
    const attachmentAtomId = resolvedAtomId(item.attachmentCdxmlId);
    const body: MoleculeObject = { id: objectId, type: "molecule", ...bounds, rotation: 0, style: {},
      structure: "", structureFormat: "unknown", superatoms: [], rGroups: [],
      atoms: atoms.filter(atom => members.has(atom.id)),
      bonds: normalizedBonds.filter(bond => members.has(bond.fromAtomId) && members.has(bond.toAtomId)) };
    return [{ label, atomIds, expandedStructureFormat: "molfile-v3000" as const,
      expandedStructure: moleculeToMolfileV3000(body, { kekuleBondOrders: new Map() }).contents,
      attachmentPoints: attachmentAtomId ? [{ kind: "atom" as const, objectId, atomId: attachmentAtomId }] : [], warnings: [] }];
  });

  // Only ids that resolve to one atom (`atomIdBySourceId`, decided above) are kept as source ids.
  const uniqueSourceIds = [...atomIdBySourceId];
  if (context.preserveReactionIds) {
    // Lone pairs resolve through every id, so an expanded abbreviation node (an alias) and its nested
    // attachment atom both name that atom; the reversed map below keeps only one of them. Every
    // occurrence is recorded, and an id resolves only when exactly one <n> on the page carries it and
    // every occurrence names the same atom; otherwise it stays ambiguous (undefined) for good.
    const pageUnique = (sourceId: string) => context.nodeCountBySourceId.get(sourceId) === 1;
    const record = (sourceId: string, atomId: string | undefined) => {
      const anchors = context.atomAnchorsBySourceId;
      const existing = anchors.get(sourceId);
      const sameAtom = existing?.kind === "atom" && existing.objectId === objectId && existing.atomId === atomId;
      anchors.set(sourceId, atomId === undefined || !pageUnique(sourceId) || (anchors.has(sourceId) && !sameAtom)
        ? undefined : { kind: "atom", objectId, atomId });
    };
    atomElements.forEach((atomElement, index) => {
      if (atomElement.attributes.id !== undefined) record(atomElement.attributes.id, atoms[index].id);
    });
    for (const item of expansion.abbreviations) {
      const aliasId = item.source.attributes.id;
      if (!item.expanded || aliasId === undefined || item.attachmentCdxmlId === undefined) continue;
      // The alias was resolved through ids inside the abbreviation (nested aliases included); trust it
      // only when none of them is shared, or it may name a guessed atom.
      const resolvedUniquely = findElements(item.source.children, "n").every(node =>
        node.attributes.id === undefined || pageUnique(node.attributes.id));
      record(aliasId, resolvedUniquely ? atomIdBySourceId.get(aliasId) : undefined);
    }
  }

  return {
    id: objectId,
    type: "molecule",
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    rotation: 0,
    style: {
      ...context.documentStyle?.moleculeStyle,
      // A margin the document style does not carry (a page, group or fragment states its own) is this molecule's.
      ...(marginWidthPt !== undefined && marginWidthPt !== context.documentStyle?.rootMarginWidthPt
        ? nativeBondMarginStyleFromCdxmlMarginWidth(marginWidthPt) : {}),
      ...(Object.keys(atomLabelColors).length ? { atomLabelColors } : {}),
      ...(Object.keys(bondColors).length ? { bondColors } : {})
    },
    structureFormat: "unknown",
    structure: "",
    ...(chemistry ? { chemistry } : {}),
    atoms,
    bonds: normalizedBonds,
    superatoms,
    rGroups: atoms.filter((atom) => atom.element.startsWith("R") && isGenericAtomLabel(atom.element))
      .map((atom) => ({
        label: atom.element,
        // A visible nickname supplies a label, without asserting display-only or query semantics.
        querySemantics: "unknown",
        attachmentPoints: [{ kind: "atom", objectId, atomId: atom.id }],
        warnings: []
      })),
    compatibility: {
      sourceFormat: "cdxml",
      originalId: fragment.attributes.id,
      warnings: [compatibilityWarning],
      unknown: {
        ...(abbreviationRecords.length ? { cdxmlAbbreviations: abbreviationRecords } : {}),
        ...(Object.keys(cdxmlAbbreviationAttachmentsByBondId).length ? { cdxmlAbbreviationAttachmentsByBondId } : {}),
        ...(context.preserveReactionIds ? {
          cdxmlAtomIdsByAtomId: Object.fromEntries(uniqueSourceIds.map(([sourceId, atomId]) => [atomId, sourceId])),
          cdxmlBondIdsByBondId: Object.fromEntries(cdxmlIdByBondId)
        } : {}),
        ...(Object.keys(cdxmlAtomStereochemistryByAtomId).length > 0 ? { cdxmlAtomStereochemistryByAtomId } : {}),
        ...(Object.keys(cdxmlUnknownBondOrdersByBondId).length > 0 ? { cdxmlUnknownBondOrdersByBondId } : {})
      }
    }
  };
}

function refreshImportedCyclicDoubleBondSides(
  atoms: MoleculeAtom[],
  bonds: MoleculeBond[],
  explicitPositionIds: ReadonlySet<string>
): MoleculeBond[] {
  const { ringBondIds, interiorSides } = importedRingDoubleBondPlacements({ atoms, bonds });
  if (!ringBondIds.size) return bonds;
  return bonds.map(bond => {
    if (!ringBondIds.has(bond.id)) return bond;
    const inside = interiorSides.get(bond.id);
    const display = { ...bond.display };
    if (display.doubleBondSide !== "center" && inside) display.doubleBondSide = inside;
    if (explicitPositionIds.has(bond.id)) display.doubleBondSideSource = "imported";
    return Object.keys(display).length ? { ...bond, display } : bond;
  });
}

function positionRetainedAtomLabel(source: CdxElement, atom: MoleculeAtom): void {
  const text = source.kids.find(child => child.name === "t");
  if (!text) return;
  const target = { x: atom.x + (atom.labelOffset?.x ?? 0), y: atom.y + (atom.labelOffset?.y ?? 0) };
  // Match cdxmlAtomLabelPoint: the text position read through its justification, else the bounds centre,
  // else the text position itself.
  const anchor = cdxmlLabelAnchorPoint(text.attrs, () => cdxLabelRuns(text), source.attrs);
  if (!anchor) {
    if (atom.labelOffset) text.attrs.p = formatPoint(target);
    return;
  }
  const dx = cssPxToCdxml(target.x - anchor.x), dy = cssPxToCdxml(target.y - anchor.y);
  if (Math.abs(dx) < 0.00005 && Math.abs(dy) < 0.00005) return;
  for (const key of ["p", "BoundingBox"]) {
    const values = text.attrs[key]?.trim().split(/\s+/).map(Number);
    if (!values || values.length !== (key === "p" ? 2 : 4) || values.some(value => !Number.isFinite(value))) continue;
    text.attrs[key] = values.map((value, index) => formatNumber(value + (index % 2 === 0 ? dx : dy))).join(" ");
  }
}

function cdxmlAtomLabelPoint(atomElement: XmlElementView): Point | undefined {
  const labelElement = childElements(atomElement, "t")[0];
  if (!labelElement) {
    return undefined;
  }

  return cdxmlLabelAnchorPoint(labelElement.attributes, () => xmlLabelRuns(labelElement), atomElement.attributes);
}

/**
 * Where a node label's anchor lies (`cdxmlAtomLabelPoint`, and the export of a kept label): none for a label that is
 * one element symbol with at most a charge on a plain element node of that element (`cdxmlNodeLabelIsBareElement`,
 * `node` being the `<n>`'s attributes), which is centred on its atom; else its text position read
 * through a `LabelJustification` (`cdxmlNodeLabelAnchorOffsetPt`) first, so the label's element symbol opens where the
 * file draws it, as the file intends, and not the centre of a box around the whole label (which a charge sign or
 * hydrogens pull off the element); else the centre of its `BoundingBox`; else its text position itself.
 */
function cdxmlLabelAnchorPoint(
  attributes: Readonly<Record<string, string | undefined>>,
  runs: () => readonly CdxmlNodeLabelRun[],
  node: Readonly<Record<string, string | undefined>>
): Point | undefined {
  // One element symbol, charged or not, stands on its atom whatever the file justified it by (#655 b r14).
  if (cdxmlNodeLabelIsBareElement(runs(), node)) return undefined;
  const point = attributes.p && parseCdxmlXyPoint(attributes.p) ? parseCdxmlPoint(attributes.p) : undefined;
  const offset = point ? cdxmlNodeLabelAnchorOffsetPt(attributes, runs()) : undefined;
  if (point && offset) return { x: point.x + cdxmlToCssPx(offset.x), y: point.y + cdxmlToCssPx(offset.y) };
  if (attributes.BoundingBox) {
    const box = parseBoundingBox(attributes.BoundingBox);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }
  return attributes.p ? cdxmlLabelTextAnchor(attributes, runs()) : undefined;
}

/**
 * A node label's anchor from its text position `p` (no BoundingBox): the centre of the symbol the label's
 * `LabelJustification` stands over its atom (`cdxmlNodeLabelAnchorOffsetPt`), or `p` itself when the label
 * states no justification read that way. Import and the export of a kept label both read it here, so an
 * unmoved label writes its source position back unchanged.
 */
function cdxmlLabelTextAnchor(attributes: Readonly<Record<string, string | undefined>>, runs: readonly CdxmlNodeLabelRun[]): Point {
  const point = parseCdxmlPoint(attributes.p);
  const offset = parseCdxmlXyPoint(attributes.p) ? cdxmlNodeLabelAnchorOffsetPt(attributes, runs) : undefined;
  return offset ? { x: point.x + cdxmlToCssPx(offset.x), y: point.y + cdxmlToCssPx(offset.y) } : point;
}

function xmlLabelRuns(labelElement: XmlElementView): CdxmlNodeLabelRun[] {
  const runs = childElements(labelElement, "s");
  return runs.length
    ? runs.map(run => ({ text: textContent(run.children), size: run.attributes.size, face: run.attributes.face }))
    : [{ text: textContent(labelElement.children) }];
}

function cdxLabelRuns(text: CdxElement): CdxmlNodeLabelRun[] {
  const content = (node: CdxElement): string => node.text + node.kids.map(content).join("");
  const runs = text.kids.filter(child => child.name === "s");
  return runs.length
    ? runs.map(run => ({ text: content(run), size: run.attrs.size, face: run.attrs.face }))
    : [{ text: content(text) }];
}

function doubleBondSideFromCdxmlDoublePosition(value: string | undefined): DoubleBondSide | undefined {
  const normalized = value?.trim().toLowerCase();
  if (normalized === "center") {
    return "center";
  }
  if (normalized === "right" || normalized === "1" || normalized === "257") {
    return "right";
  }
  if (normalized === "left" || normalized === "2" || normalized === "258") {
    return "left";
  }
  return undefined;
}

/** The fragment's one source-id resolution (`atomIdBySourceId` in `importFragment`): an atom, or none. */
type CdxmlAtomResolver = (cdxmlId: string | undefined) => MoleculeAtom | undefined;

/**
 * `bondElements` are the bonds the import keeps; ends are compared as the atoms they resolve to, so a
 * bond the import dropped, or an id several nodes carry, never places a kept double bond.
 */
function doubleBondSideFromCircularOrdering(
  bondElement: XmlElementView,
  bondElements: readonly XmlElementView[],
  atomForSourceId: CdxmlAtomResolver
): DoubleBondSide | undefined {
  const ordering = bondElement.attributes.BondCircularOrdering?.trim().split(/\s+/) ?? [];
  if (ordering.length === 0 || !cdxmlBondIsInCycle(bondElement, bondElements, atomForSourceId)) {
    return undefined;
  }

  const bondElementById = new Map<string, XmlElementView>();
  bondElements.forEach((element) => {
    if (element.attributes.id) {
      bondElementById.set(element.attributes.id, element);
    }
  });

  // ChemDraw's circular-order slots 0/3 and 1/2 are the same-side pairs for
  // ring double bonds; prefer the first resolvable pair to mimic its auto side.
  return (
    consistentSideForCircularOrderingGroup([ordering[0], ordering[3]], bondElement, bondElementById, atomForSourceId)
    ?? consistentSideForCircularOrderingGroup([ordering[1], ordering[2]], bondElement, bondElementById, atomForSourceId)
  );
}

function consistentSideForCircularOrderingGroup(
  ids: readonly (string | undefined)[],
  bondElement: XmlElementView,
  bondElementById: ReadonlyMap<string, XmlElementView>,
  atomForSourceId: CdxmlAtomResolver
): DoubleBondSide | undefined {
  const sides = ids
    .filter((id): id is string => id !== undefined && id !== "0")
    .map((id) => sideForAttachedCdxmlBond(id, bondElement, bondElementById, atomForSourceId))
    .filter((side): side is DoubleBondSide => side !== undefined);
  if (sides.length === 0) {
    return undefined;
  }
  return sides.every((side) => side === sides[0]) ? sides[0] : undefined;
}

function sideForAttachedCdxmlBond(
  attachedBondId: string,
  bondElement: XmlElementView,
  bondElementById: ReadonlyMap<string, XmlElementView>,
  atomForSourceId: CdxmlAtomResolver
): DoubleBondSide | undefined {
  const attachedBond = bondElementById.get(attachedBondId);
  const fromAtom = atomForSourceId(bondElement.attributes.B);
  const toAtom = atomForSourceId(bondElement.attributes.E);
  if (!attachedBond || !fromAtom || !toAtom) {
    return undefined;
  }

  const attachedBegin = atomForSourceId(attachedBond.attributes.B);
  const attachedEnd = atomForSourceId(attachedBond.attributes.E);
  const otherAtom = attachedBegin === fromAtom || attachedBegin === toAtom
    ? attachedEnd
    : attachedEnd === fromAtom || attachedEnd === toAtom
      ? attachedBegin
      : undefined;
  return otherAtom ? offsetDoubleBondSideTowardPoint(fromAtom, toAtom, otherAtom) : undefined;
}

function cdxmlBondIsInCycle(
  bondElement: XmlElementView,
  bondElements: readonly XmlElementView[],
  atomForSourceId: CdxmlAtomResolver
): boolean {
  const beginId = atomForSourceId(bondElement.attributes.B)?.id;
  const endId = atomForSourceId(bondElement.attributes.E)?.id;
  if (!beginId || !endId) {
    return false;
  }

  const adjacency = new Map<string, Set<string>>();
  bondElements.forEach((candidate) => {
    if (candidate === bondElement) {
      return;
    }
    const candidateBeginId = atomForSourceId(candidate.attributes.B)?.id;
    const candidateEndId = atomForSourceId(candidate.attributes.E)?.id;
    if (!candidateBeginId || !candidateEndId) {
      return;
    }
    appendAdjacency(adjacency, candidateBeginId, candidateEndId);
    appendAdjacency(adjacency, candidateEndId, candidateBeginId);
  });

  const queue = [beginId];
  const visited = new Set<string>(queue);
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === endId) {
      return true;
    }
    for (const next of adjacency.get(current ?? "") ?? []) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}

function appendAdjacency(map: Map<string, Set<string>>, fromId: string, toId: string): void {
  const neighbors = map.get(fromId) ?? new Set<string>();
  neighbors.add(toId);
  map.set(fromId, neighbors);
}

function cdxmlDoublePositionName(side: DoubleBondSide): "Left" | "Right" | "Center" {
  if (side === "center") {
    return "Center";
  }
  return side === "left" ? "Left" : "Right";
}

function resolveImportedCrossingOverrides(
  context: ImportPageContext,
  warnings: CompatibilityConversionWarning[]
): CrossingOverride[] {
  const crossings = new Map<string, CrossingOverride>();

  context.crossingHints.forEach((hint) => {
    const sourceRef = context.bondRefsByCdxmlId.get(hint.sourceBondId);
    if (!sourceRef) {
      warnings.push(warning(
        "cdxml.crossing_bond_unresolved",
        `${context.sourceFormat} CrossingBonds source "${hint.sourceBondId}" did not resolve to an imported native bond.`
      ));
      return;
    }

    hint.partnerBondIds.forEach((partnerBondId) => {
      const partnerRef = context.bondRefsByCdxmlId.get(partnerBondId);
      if (!partnerRef) {
        warnings.push(warning(
          "cdxml.crossing_bond_unresolved",
          `${context.sourceFormat} CrossingBonds target "${partnerBondId}" did not resolve to an imported native bond.`
        ));
        return;
      }

      if (sameBondRef(sourceRef, partnerRef)) {
        return;
      }

      const bonds = canonicalBondRefs([sourceRef, partnerRef]);
      const key = crossingPairKey(bonds);
      if (crossings.has(key)) {
        return;
      }
      crossings.set(key, {
        bonds,
        front: frontBondRefFromCdxmlDepth(sourceRef, partnerRef, context)
      });
    });
  });

  return [...crossings.values()].sort((left, right) => crossingPairKey(left.bonds).localeCompare(crossingPairKey(right.bonds)));
}

function frontBondRefFromCdxmlDepth(left: BondRef, right: BondRef, context: ImportPageContext): BondRef {
  const leftKey = bondRefKey(left);
  const rightKey = bondRefKey(right);
  const leftZ = context.zByRefKey.get(leftKey);
  const rightZ = context.zByRefKey.get(rightKey);
  if (leftZ !== undefined || rightZ !== undefined) {
    return (leftZ ?? 0) >= (rightZ ?? 0) ? left : right;
  }

  const leftDisplay = context.displayByRefKey.get(leftKey);
  const rightDisplay = context.displayByRefKey.get(rightKey);
  if (leftDisplay === "Bold" && rightDisplay !== "Bold") {
    return left;
  }
  if (rightDisplay === "Bold" && leftDisplay !== "Bold") {
    return right;
  }

  return bondRefKey(left).localeCompare(bondRefKey(right)) >= 0 ? left : right;
}

function finiteFrame(object: { x: number; y: number; width: number; height: number } | undefined):
  { x: number; y: number; width: number; height: number } | undefined {
  return object && [object.x, object.y, object.width, object.height].every(Number.isFinite)
    ? { x: object.x, y: object.y, width: object.width, height: object.height } : undefined;
}

/**
 * A caption's p and BoundingBox, made usable before anything reads or keeps them. A malformed or
 * non-finite value (`p="40 NaN"`) is treated as missing, so it is never copied back out on export
 * and a later move shifts p and BoundingBox together. A missing or malformed p is derived from the
 * valid BoundingBox (the alignment edge, one ascent below its top), else from the fragment the
 * caption belongs to (below its frame), else the page origin; any finite coordinate of a malformed
 * p is kept. One warning names what was ignored or where an unplaceable caption went. An element
 * with neither problem is returned as is.
 */
function sanitizeCaptionGeometry(
  element: XmlElementView,
  objectId: string,
  context: ImportPageContext,
  fragmentFrame: { x: number; y: number; width: number; height: number } | undefined
): XmlElementView {
  const a = element.attributes;
  const point = parseCaptionPoint(a.p);
  const box = parseCaptionBoundingBox(a.BoundingBox);
  const badPoint = a.p !== undefined && !point, badBox = a.BoundingBox !== undefined && !box;
  if (point && !badBox) return element;
  const attributes = { ...a };
  if (badBox) delete attributes.BoundingBox;
  let placedBy = "it was placed by its p";
  if (!point) {
    const size = parseNumber(childElements(element, "s")[0]?.attributes.size);
    const ascent = cdxmlToCssPx(size !== undefined && size > 0 && Number.isFinite(size) ? size : 10) * 0.8;
    let derived: Point, keptCoordinate = false;
    if (box) {
      const factor = a.Justification === "Center" ? 0.5 : a.Justification === "Right" ? 1 : 0;
      derived = { x: box.x + factor * box.width, y: box.y + Math.min(box.height, ascent) };
    } else if (fragmentFrame) {
      derived = { x: fragmentFrame.x, y: fragmentFrame.y + fragmentFrame.height + ascent };
    } else {
      derived = { x: 0, y: 0 };
    }
    // A malformed p may still state one coordinate; keep it.
    const [x, y] = (a.p?.trim().split(/\s+/) ?? []).map(token => token ? Number(token) : Number.NaN);
    if (Number.isFinite(x)) { derived.x = cdxmlToCssPx(x); keptCoordinate = true; }
    if (Number.isFinite(y)) { derived.y = cdxmlToCssPx(y); keptCoordinate = true; }
    attributes.p = formatPoint(derived);
    placedBy = (box ? "it was placed from its BoundingBox" : fragmentFrame ? "it was placed below the fragment it belongs to"
      : "it was placed at the page origin") + (keptCoordinate ? ", keeping the finite coordinate of its p" : "");
  }
  // A missing p placed from a valid BoundingBox is an ordinary file, not a defect.
  if (badPoint || badBox) {
    const quote = (value: string) => JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}…` : value);
    const ignored = [badPoint ? `p=${quote(a.p!)}` : "", badBox ? `BoundingBox=${quote(a.BoundingBox!)}` : ""].filter(Boolean);
    context.warnings.push({ code: "cdxml.text_position_invalid", sourceObjectId: objectId,
      message: `${context.sourceFormat} import: text ${a.id ?? objectId} has a malformed ${ignored.join(" and ")} ` +
        `(p takes exactly 2 finite numbers, BoundingBox exactly 4), which was ignored; ${placedBy}.` });
  } else if (a.p === undefined && a.BoundingBox === undefined) {
    // Neither attribute is present: its position is a guess, even below its own fragment.
    context.warnings.push({ code: "cdxml.text_position_missing", sourceObjectId: objectId,
      message: `${context.sourceFormat} import: text ${a.id ?? objectId} has neither a p nor a BoundingBox; ${placedBy}.` });
  }
  return { ...element, attributes };
}

function importText(
  sourceElement: XmlElementView,
  pageIndex: number,
  objectIndex: number,
  context: ImportPageContext,
  fragmentFrame?: { x: number; y: number; width: number; height: number }
): TextObject {
  const textElement = sanitizeCaptionGeometry(sourceElement, `cdxml_text_${pageIndex + 1}_${objectIndex}`, context, fragmentFrame);
  const point = parseCdxmlPoint(textElement.attributes.p);
  const text = textContent(textElement.children);
  const color = colorForCdxmlIndex(textElement.attributes.color, context.colorTable);
  const spans: TextObject["spans"] = [];
  for (const node of textElement.children) {
    const run = childElements({ ...textElement, children: [node] }, "s")[0];
    if (run) {
      const runColor = colorForCdxmlIndex(run.attributes.color, context.colorTable);
      const face = parseInteger(run.attributes.face) ?? 0;
      spans.push({
        text: textContent(run.children),
        script: face & 32 ? "subscript" : face & 64 ? "superscript" : "normal",
        style: {
          ...(runColor ? { color: runColor } : {}),
          ...(face & 1 ? { fontWeight: 700 } : {}),
          ...(face & 2 ? { fontStyle: "italic" } : {})
        }
      });
    } else {
      const plain = textContent([node]);
      if (plain) spans.push({ text: plain, script: "normal", style: {} });
    }
  }
  const object: TextObject = {
    id: `cdxml_text_${pageIndex + 1}_${objectIndex}`,
    type: "text",
    x: point.x,
    y: point.y,
    width: Math.max(36, text.length * 8),
    height: 24,
    rotation: 0,
    style: color ? { color } : {},
    text,
    spans: childElements(textElement, "s").length ? spans : [],
    compatibility: {
      sourceFormat: "cdxml",
      originalId: textElement.attributes.id,
      warnings: [],
      unknown: {
        cdxmlTextElement: serializeVisibleTree([{ t: textElement.children, ":@": textElement.attributes }]),
        cdxmlTextFontTable: textFontTable(textElement, context),
        cdxmlTextColorTable: objectCdxmlColorTable(textElement, context.colorTable),
        // A run names a font left out for its size: an unchanged save must not copy that id back out.
        ...(context.fonts.omittedIds.size && findElements(textElement.children, "s").some(run =>
          run.attributes.font !== undefined && context.fonts.omittedIds.has(run.attributes.font)) ? { cdxmlTextFontOmitted: true } : {})
      }
    }
  };
  restoreFramedCaption(object, textElement, context);
  object.compatibility!.unknown.cdxmlTextNativeState = textSourceState(object);
  return object;
}

// The whole table for the first text and while the document's budget lasts (shared, as before),
// then only the fonts this text's own runs name: export needs no more to write every font the
// source runs refer to, and the first text still lists the rest.
function textFontTable(element: XmlElementView, context: ImportPageContext): readonly CdxmlFont[] {
  const { table, byId, usage, tableChars } = context.fonts;
  if (!usage.fontTableEntries || (usage.fontTableEntries + table.length <= cdxmlLimits.textFontTableCopies &&
      usage.fontTableChars + tableChars <= cdxmlLimits.textFontTableCopyChars)) {
    usage.fontTableEntries += table.length;
    usage.fontTableChars += tableChars;
    return table;
  }
  const own = new Map<string, CdxmlFont>();
  for (const run of findElements(element.children, "s")) {
    const id = run.attributes.font;
    if (id === undefined || own.has(id)) continue;
    const font = lookupCdxmlFont(byId, id);
    if (font) own.set(id, font);
  }
  usage.fontTableEntries += own.size;
  return trackCdxmlFontTable([...own.values()]);
}

// Only adopt the single-line layout when every visible run has an exact mapping.
function restoreFramedCaption(object: TextObject, element: XmlElementView, context: ImportPageContext): void {
  const a = element.attributes;
  const box = parseCaptionBoundingBox(a.BoundingBox);
  const alignments: Record<string, string> = { Center: "center", Right: "right", Left: "left", Full: "justify" };
  const align = alignments[a.Justification ?? "Left"];
  const runs = childElements(element, "s");
  if (runs.length > cdxmlLimits.captionRuns) {
    context.warnings.push({ code: "cdxml.text_runs_truncated", sourceObjectId: object.id,
      message: `${context.sourceFormat} import: text ${a.id ?? object.id} has ${runs.length} styled runs, more than the ` +
        `${cdxmlLimits.captionRuns} supported; its caption frame and run fonts were not restored, and it was imported as plain styled text.` });
    return;
  }
  if ((!box && a.BoundingBox !== undefined) || !parseCaptionPoint(a.p) || !align || !runs.length || runs.length !== object.spans.length ||
      Object.keys(a).some(k => !["id", "p", "BoundingBox", "Justification", "color"].includes(k))) return;
  const usage = context.fonts.usage;
  if (usage.captionRunLimitReached || usage.captionRuns + runs.length > cdxmlLimits.documentCaptionRuns) {
    if (!usage.captionRunLimitReached) {
      usage.captionRunLimitReached = true;
      context.warnings.push({ code: "cdxml.document_caption_runs_limited", sourceObjectId: object.id,
        message: `${context.sourceFormat} import: the captions in this document have more than ${cdxmlLimits.documentCaptionRuns} styled runs ` +
          `in total; from text ${a.id ?? object.id} on, captions past that total were imported as plain styled text, without their caption frame and run fonts.` });
    }
    // Saving writes it as plain styled text too, not its unchanged source frame and fonts.
    object.compatibility!.unknown.cdxmlCaptionRunsLimited = true;
    return;
  }
  usage.captionRuns += runs.length;
  // The caption's own style takes its first run's font and size. A run states only what differs
  // from that (another font or size, or bold, italic, underline: importText already set the bold
  // and italic), never a value equal to the caption's, so whole-caption formatting still reaches
  // every run instead of being overridden by an explicit regular run.
  const spans: TextObject["spans"] = [];
  let captionFont = "", captionSizePx = 0;
  for (const [i, run] of runs.entries()) {
    const font = lookupCdxmlFont(context.fonts.byId, run.attributes.font)?.name;
    const size = parseNumber(run.attributes.size), face = parseInteger(run.attributes.face ?? "0");
    if (!font || !size || size <= 0 || face === undefined || (face & ~103) || (face & 96) === 96 ||
        Object.keys(run.attributes).some(k => !["font", "size", "face", "color"].includes(k))) return;
    const sizePx = cdxmlToCssPx(size);
    if (i === 0) { captionFont = font; captionSizePx = sizePx; }
    spans.push({ ...object.spans[i], style: { ...object.spans[i].style,
      ...(font !== captionFont ? { fontFamily: font } : {}), ...(sizePx !== captionSizePx ? { fontSizePx: sizePx } : {}),
      ...(face & 4 ? { textDecoration: "underline" } : {}) } });
  }
  Object.assign(object, box ?? {}, { spans, style: { ...object.style, fontFamily: captionFont,
    fontSizePx: captionSizePx, textAlign: align } });
  Object.assign(object.compatibility!.unknown, { sourceCdxmlAttributes: { ...a },
    cdxmlTextFrameOrigin: { x: object.x, y: object.y }, cdxmlTextFrameSize: { width: object.width, height: object.height } });
}

function importGraphic(
  element: XmlElementView,
  pageIndex: number,
  objectIndex: number,
  context: ImportPageContext,
  /** A linked charge sign: its placeholder warning waits until its atom link is checked (importChargeSigns). */
  chargeSign = false
): GraphicObject | ArrowObject | BracketObject | UnknownCompatibilityObject | undefined {
  for (const caption of findElements(element.children, "t")) {
    context.warnings.push({ code: "cdxml.graphic_text_not_imported", sourceObjectId: element.attributes.id,
      message: `${context.sourceFormat} text ${caption.attributes.id ?? "<unnamed>"} inside graphic ${element.attributes.id ?? "<unnamed>"} cannot be represented as a native graphic caption; it was not imported as editable text.` });
  }
  if (element.attributes.SupersededBy) {
    context.warnings.push({ code: "cdxml.graphic_superseded", message: `${context.sourceFormat} graphic ${element.attributes.id ?? "<unnamed>"} (${element.attributes.GraphicType ?? "unspecified"}) was skipped because it is superseded by ${element.attributes.SupersededBy}.` });
    return undefined;
  }

  const box = parseBoundingBox(element.attributes.BoundingBox);
  if (element.attributes.GraphicType === "Bracket" && !["Square", "Round", "Curly"].includes(element.attributes.BracketType)) {
    context.warnings.push({ code: "cdxml.bracket_type_preserved", sourceObjectId: element.attributes.id,
      message: `${context.sourceFormat} bracket ${element.attributes.id ?? "(unknown)"} has unsupported bracket kind "${element.attributes.BracketType ?? "unspecified"}"; it is not imported as a native glyph and is not written to visible export. Its source remains an unknown compatibility object.` });
    // Its frame is the graphic BoundingBox, which codec v1 wrote x-first like every native graphic.
    return importUnknownCompatibilityObject(element, pageIndex, objectIndex, context.sourceFormat, "xy");
  }
  if (element.attributes.GraphicType === "Bracket" && ["Square", "Round", "Curly"].includes(element.attributes.BracketType)) {
    if (hasUnmappedBracketStyle(element.attributes)) {
      context.warnings.push({ code: "cdxml.bracket_style_preserved", sourceObjectId: `cdxml_bracket_${pageIndex + 1}_${objectIndex}`,
        message: "Bracket styling that has no native mapping was preserved in compatibility metadata; the default native glyph style is displayed." });
    }
    const facing = bracketFrameFromAttributes(element.attributes);
    const frame = bracketBoundsInFrame(box, facing.rotation);
    const bracketKind = element.attributes.BracketType === "Round" ? "round" : element.attributes.BracketType === "Curly" ? "curly" : "square";
    const bracket: BracketObject = { id: `cdxml_bracket_${pageIndex + 1}_${objectIndex}`, type: "bracket", ...frame, ...facing, style: {},
      bracketKind,
      containedObjectIds: [], compatibility: { sourceFormat: "cdxml", originalId: element.attributes.id,
        warnings: [], unknown: { cdxmlBracket: element, cdxmlCoordinateSpace: "xy", cdxmlBracketState: JSON.stringify([undefined, undefined, undefined, undefined]),
          ...(element.attributes.color !== undefined ? { cdxmlCurveColor: colorForCdxmlIndex(element.attributes.color, context.colorTable) } : {}) } } };
    // An absent side draws the legacy opening glyph without making a plain bracket require
    // 1.2. Keep explicit sides for non-default facing; bracket groups restore the opening
    // side when they establish a meaningful relation.
    if (facing.rotation === 0 && facing.side === "open") delete bracket.side;
    bracket.compatibility!.unknown.cdxmlBracketGeometry = bracketGeometryKey(bracket);
    return bracket;
  }
  const separateHeads = cdxmlArrowMarkers(element);
  const noHead = isCdxmlNoHead(element.attributes.ArrowType);
  if (element.attributes.GraphicType === "Line" &&
      (!noHead || separateHeads.markerStart || separateHeads.markerEnd)) {
    // Both head encodings share the line-style warning before either import path returns.
    const lineType = element.attributes.LineType;
    if (lineType !== undefined && !["solid", "dashed", "bold", "wavy"].includes(normalizedCdxmlToken(lineType))) {
      context.warnings.push({ code: "cdxml.arrow_line_type_approximation", sourceObjectId: element.attributes.id,
        message: `${context.sourceFormat} arrow ${element.attributes.id ?? "(unknown)"} has unmapped LineType="${lineType}"; the arrowhead and reaction links are imported, while its line style is approximated and the source LineType is retained in compatibility data and visible export.` });
    }
    if (noHead) {
      // Binary line graphics may use the same head/tail properties as standalone arrows.
      return importArrowGraphic(element, pageIndex, objectIndex, context);
    }
    // ArrowType="HalfHead" is a single-barbed (fishhook) arrow: one electron, not two. Mapping it
    // onto a full reaction arrow asserted different chemistry, and a re-export then laundered it to
    // ArrowType="FullHead" with nothing said. Native fishhooks are one-sided but not
    // left/right-handed, so this is an approximation and is reported as one.
    if (normalizedCdxmlToken(element.attributes.ArrowType) === "halfhead") {
      return importHalfHeadArrowAsFishhook(element, pageIndex, objectIndex, context);
    }
    const arrowKind = arrowKindFromCdxml(element.attributes.ArrowType!);
    // Reaction and resonance arrows come in as editable art arrows (draggable ends, arc, arrowhead
    // size), tagged so a later export re-emits them as reaction arrows. Only unknown kinds keep
    // the legacy `reaction-arrow` representation.
    if (arrowKind === "forward" || arrowKind === "resonance" || arrowKind === "equilibrium" || arrowKind === "retrosynthesis") {
      return importReactionArrowAsArtArrow(element, pageIndex, objectIndex, context, arrowKind);
    }
    const start = parseCdxmlXyPoint(element.attributes.Tail3D) ?? parseCdxmlXyPoint(element.attributes.Start) ?? { x: box.x, y: box.y };
    const end = parseCdxmlXyPoint(element.attributes.Head3D) ?? parseCdxmlXyPoint(element.attributes.End) ?? { x: box.x + box.width, y: box.y + box.height };
    const color = colorForCdxmlIndex(element.attributes.color, context.colorTable);
    return {
      id: `cdxml_arrow_${pageIndex + 1}_${objectIndex}`,
      type: "reaction-arrow",
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      rotation: 0,
      style: color ? { strokeColor: color } : {},
      arrowKind,
      start: { kind: "point", point: start },
      end: { kind: "point", point: end },
      labels: [],
      compatibility: {
        sourceFormat: "cdxml",
        originalId: element.attributes.id,
        warnings: [],
        unknown: {}
      }
    };
  }

  const graphicType = element.attributes.GraphicType;
  if ((graphicType === "Symbol" || graphicType === "Orbital") && !chargeSign) {
    // Lone pairs were taken natively before this point, and charge signs linked to their atom's charge
    // become charge marks after it (importChargeSigns); every other symbol, and every orbital, has
    // no native shape and is drawn as a labelled placeholder box. Said at import, not only on SVG export.
    context.warnings.push(graphicPlaceholderWarning(element, context.sourceFormat));
  }
  return importShapeGraphic(element, pageIndex, objectIndex, context, "graphic");
}

function graphicPlaceholderWarning(element: XmlElementView, sourceFormat: string): CompatibilityConversionWarning {
  const graphicType = element.attributes.GraphicType;
  const subtype = graphicType === "Symbol" ? element.attributes.SymbolType : element.attributes.OrbitalType;
  return { code: "cdxml.graphic_placeholder", sourceObjectId: element.attributes.id,
    message: `${sourceFormat} ${graphicType} graphic ${element.attributes.id ?? "(unknown)"}${subtype ? ` (${graphicType === "Symbol" ? "SymbolType" : "OrbitalType"} "${subtype}")` : ""} has no native shape; it is shown as a placeholder, and its source attributes are retained for ${sourceFormat} export.` };
}

const chargeSignSymbols: Readonly<Record<string, { sign: 1 | -1; circled: boolean }>> = {
  Plus: { sign: 1, circled: false }, Minus: { sign: -1, circled: false },
  CirclePlus: { sign: 1, circled: true }, CircleMinus: { sign: -1, circled: true }
};

type PendingChargeSign = { element: XmlElementView; object: DocumentObject; sign: 1 | -1; circled: boolean; ref?: string };

/** A charge-sign symbol (Plus, Minus, CirclePlus, CircleMinus), with the atom its represent link names. */
function chargeSignOf(element: XmlElementView): Omit<PendingChargeSign, "object"> | undefined {
  const type = element.attributes.SymbolType;
  if (element.attributes.GraphicType !== "Symbol" || element.attributes.SupersededBy || type === undefined ||
      !Object.hasOwn(chargeSignSymbols, type)) return undefined;
  const symbol = chargeSignSymbols[type];
  const refs = childElements(element, "represent");
  const ref = refs.length === 1 && refs[0].attributes.attribute === "Charge" ? refs[0].attributes.object : undefined;
  return { element, ...symbol, ...(ref ? { ref } : {}) };
}

/** The attributes a charge-sign symbol may carry and still be imported whole as a charge mark. */
const chargeSignAttributes = new Set(["id", "BoundingBox", "Z", "GraphicType", "SymbolType", "color"]);

/** What a linked charge sign carries beyond its kept attributes and one represent link: these are
 * not part of the imported mark. */
function chargeSignDroppedData(element: XmlElementView): string[] {
  const dropped = Object.keys(element.attributes).filter(key => !chargeSignAttributes.has(key)).map(key => `attribute ${key}`);
  for (const child of element.children) {
    const view = elementView(child);
    if (!view) {
      if (String(child["#text"] ?? "").trim().length > 0) dropped.push("text content");
      continue;
    }
    // A linked sign has exactly one represent child (chargeSignOf); it is the link.
    if (view.name === "represent") {
      for (const key of Object.keys(view.attributes)) if (key !== "attribute" && key !== "object") dropped.push(`represent attribute ${key}`);
      if (view.children.some(grandchild => elementView(grandchild) || String(grandchild["#text"] ?? "").trim().length > 0)) {
        dropped.push("represent content");
      }
      continue;
    }
    dropped.push(`<${view.name}> element`);
  }
  return [...new Set(dropped)];
}

/**
 * A charge sign whose represent link names an atom carrying a charge of exactly that sign (+1 for a
 * plus, -1 for a minus) is that atom's charge drawn: it becomes the charge tool's own attached mark at
 * the sign's centre, sized from the sign's BoundingBox handle, and the atom's charge, which stays the
 * chemistry, is credited to it (`markCharge`) without being counted twice. A larger charge is not
 * what one sign shows, so it is not credited. Every other sign keeps its placeholder and says why.
 */
function importChargeSigns(signs: readonly PendingChargeSign[], objects: DocumentObject[], context: ImportPageContext): void {
  const molecules = new Map<string, { molecule: MoleculeObject; atoms: Map<string, MoleculeAtom> }>();
  for (const object of objects) if (object.type === "molecule" && !molecules.has(object.id)) {
    const atoms = new Map<string, MoleculeAtom>();
    for (const atom of object.atoms) if (!atoms.has(atom.id)) atoms.set(atom.id, atom);
    molecules.set(object.id, { molecule: object, atoms });
  }
  const positions = new Map(objects.map((object, index) => [object, index]));
  const signed = (value: number) => value > 0 ? `+${value}` : String(value);
  for (const pending of signs) {
    const { element, object, sign, circled, ref } = pending;
    const anchor = ref === undefined ? undefined : context.atomAnchorsBySourceId.get(ref);
    const entry = anchor?.objectId ? molecules.get(anchor.objectId) : undefined;
    const molecule = entry?.molecule;
    const atom = anchor?.atomId ? entry?.atoms.get(anchor.atomId) : undefined;
    const charge = atom?.formalCharge ?? 0;
    const points = element.attributes.BoundingBox?.trim().split(/\s+/).map(Number);
    const [cx, cy, hx, hy] = points?.length === 4 && points.every(Number.isFinite) ? points.map(cdxmlToCssPx) : [];
    // The handle's distance from the centre is the sign's size: the source draws a sign about 0.53 of
    // that distance wide, and a plain charge mark draws its bar 0.54 of its size wide, so a mark that
    // size draws about as wide as the source sign (a 7.5 pt handle draws a 4 pt sign).
    // Rounded to a thousandth of a pixel, so the 4-decimal points a save writes read back as the same size.
    const size = cx === undefined ? NaN : Math.round(Math.hypot(cx - hx, cy - hy) * 1000) / 1000;
    const index = positions.get(object);
    const placeable = size > 0 && Number.isFinite(size) && index !== undefined;
    if (molecule && atom && charge === sign && (atom.markCharge ?? 0) === 0 && placeable) {
      atom.markCharge = charge;
      const color = colorForCdxmlIndex(element.attributes.color, context.colorTable);
      // At the charge tool's own size the stroke is its default, which the tool leaves unstated.
      const stroke = chargeSignStrokeWidthPx(size);
      const mark: ElectronMarkObject = { id: object.id, type: "electron-mark", markKind: "charge", charge,
        chargeStyle: circled ? "circled" : "plain",
        x: cx - size / 2, y: cy - size / 2, width: size, height: size, rotation: 0,
        style: { source: "chemdraft-native-charge", ...(stroke === 1.5 ? {} : { strokeWidth: stroke }), ...(color ? { color } : {}) },
        anchor: { kind: "atom", objectId: molecule.id, atomId: atom.id }, atomAssociation: "explicit",
        compatibility: { sourceFormat: "cdxml", originalId: element.attributes.id, warnings: [], unknown: { cdxmlCoordinateSpace: "xy" } } };
      objects[index] = mark;
      const dropped = chargeSignDroppedData(element);
      if (dropped.length) context.warnings.push({ code: "cdxml.charge_symbol_data_dropped", sourceObjectId: element.attributes.id,
        message: `${context.sourceFormat} charge sign ${element.attributes.id ?? "(unknown)"} (${element.attributes.SymbolType}) was imported as atom ${ref}'s ` +
          `charge mark, but its ${dropped.join(", ")} ${dropped.length === 1 ? "has" : "have"} no place on a charge mark; ` +
          `${dropped.length === 1 ? "it was" : "they were"} not imported and will not be saved. No atom's charge was changed.` });
      continue;
    }
    const symbolId = element.attributes.id ?? "(unknown)";
    const reason = ref === undefined
      ? "is not linked to any atom's charge"
      : !atom
        ? `is linked to atom ${ref}, which is not one atom of this page`
        : Math.sign(charge) !== sign
          ? `is ${sign > 0 ? "+" : "-"} but atom ${ref} has charge ${signed(charge)}`
          : charge !== sign
            ? `cannot show atom ${ref}'s whole charge ${signed(charge)}: only a charge of exactly +1 or -1 is imported as a sign's charge mark`
            : placeable
              ? `is a second sign for atom ${ref}, whose charge ${signed(charge)} another sign already shows`
              : `cannot be placed as atom ${ref}'s charge ${signed(charge)} (no usable position or size)`;
    // An unlinked sign said it was a placeholder on import (importGraphic); a linked one says it here.
    if (ref !== undefined) context.warnings.push(graphicPlaceholderWarning(element, context.sourceFormat));
    context.warnings.push({ code: "cdxml.charge_symbol_mismatch",
      sourceObjectId: element.attributes.id,
      message: `${context.sourceFormat} charge sign ${symbolId} (${element.attributes.SymbolType}, ${sign > 0 ? "+" : "-"}) ${reason}; ` +
        "it is kept as a placeholder and no atom's charge was changed." });
  }
}

/** Import a CDXML reaction/resonance arrow as an editable art-arrow graphic (the reverse of
 *  {@link exportGraphicAsCdxmlArrow}). Reuses the line-graphic importer for correct
 *  geometry/style, then tags it: single filled head for a reaction (forward) arrow, heads at both
 *  ends for a resonance arrow, plus the `artToolId` that round-trips its chemical identity. */
function importReactionArrowAsArtArrow(
  element: XmlElementView,
  pageIndex: number,
  objectIndex: number,
  context: ImportPageContext,
  arrowKind: "forward" | "resonance" | "equilibrium" | "retrosynthesis"
): GraphicObject {
  if (normalizedCdxmlToken(element.attributes.ArrowType) === "hollow") {
    // Legacy Hollow is a forward arrow; share the modern open-head approximation and preservation.
    return importArrowGraphic({ ...element, attributes: {
      ...element.attributes, ArrowheadHead: "Full", ArrowheadType: "Hollow"
    } }, pageIndex, objectIndex, context);
  }
  const graphic = importShapeGraphic(element, pageIndex, objectIndex, context, "graphic");
  // The two-shaft forms: equilibrium is opposed half-arrows, one head per shaft; retrosynthesis runs
  // both shafts the same way under a single open head.
  const equilibrium = arrowKind === "equilibrium";
  const retro = arrowKind === "retrosynthesis";
  // Sizes and gaps mirror the native arrow tools (documentWorkflow's artShapeTool defaults) so an
  // imported arrow is indistinguishable from a drawn one — an imported retro arrow used to carry an
  // 80%-wider shaft gap, and imported heads were 10px against the tools' 16px.
  const marker = equilibrium
    ? { kind: "half-arrow" as const, sizePx: defaultCdxmlHalfArrowheadSizePx }
    : { kind: "filled-arrow" as const, sizePx: defaultCdxmlArrowheadSizePx };
  const artToolId = equilibrium
    ? "equilibriumArrow"
    : retro
      ? "retroArrow"
      : arrowKind === "resonance" ? "resonanceArrow" : "reactionArrow";
  // `LineType="Wavy"` survives only on the single-shaft arrows. The wavy generator emits ONE shaft
  // and ignores `dualShaft`, so keeping the kind here would collapse an equilibrium's two opposed
  // shafts — and a retrosynthetic arrow's parallel pair plus its "=>" head — into a single wavy line
  // while `dualShaft` still claimed otherwise, trading a small loss for the arrow's whole identity.
  const dualShaft = equilibrium || retro;
  if (dualShaft && graphic.data.artPathKind === "wavy") {
    context.warnings.push(
      warning(
        "cdxml.wavy_dual_shaft_arrow_straightened",
        `A wavy ${arrowKind} arrow was imported with a straight shaft: its two shafts are drawn geometry, which ChemDraft cannot currently draw as a wave. The arrow's chemistry is unchanged.`
      )
    );
  }
  return {
    ...graphic,
    graphicKind: "path",
    data: {
      ...graphic.data,
      // Only DEFAULT the path kind, as the `<arrow>` importer does. `graphicDataFromCdxmlShape` has
      // already read `LineType="Wavy"` off this element, and `exportGraphicAsCdxmlArrow`
      // writes that same attribute back out — so overwriting it here straightened a wavy shaft on
      // the way in, including on files this codec had just written itself.
      artPathKind: dualShaft ? "line" : graphic.data.artPathKind ?? "line",
      // A retrosynthetic arrow has no marker: its "=>" head is part of the path geometry.
      ...(retro ? {} : { markerEnd: marker }),
      ...(arrowKind === "resonance" || equilibrium ? { markerStart: marker } : {}),
      ...(equilibrium ? { dualShaft: true, dualShaftGapPx: 7 } : {}),
      ...(retro ? { dualShaft: true, dualShaftParallel: true, dualShaftGapPx: 5 } : {}),
      artToolId
    }
  };
}

/** Import `ArrowType="HalfHead"` as a native fishhook: a `half-arrow` head on the fishhook tool,
 *  which is the honest representation of a one-electron arrow. It is deliberately NOT tagged as a
 *  semantic reaction arrow — that tagging is what made a re-export write `ArrowType="FullHead"`. */
function importHalfHeadArrowAsFishhook(
  element: XmlElementView,
  pageIndex: number,
  objectIndex: number,
  context: ImportPageContext
): GraphicObject {
  const graphic = importShapeGraphic(element, pageIndex, objectIndex, context, "graphic");
  context.warnings.push(
    warning(
      "cdxml.half_head_arrow_import_approximation",
      "A half-headed (fishhook) arrow was imported as ChemDraft's fishhook arrow, and exports as an Arrow object with a HalfLeft head. Its single-barb chemistry round-trips; the barb's left/right handedness does not, because native fishhook heads are one-sided but not handed."
    )
  );
  return {
    ...graphic,
    graphicKind: "path",
    data: {
      ...graphic.data,
      // Defaulted, not overwritten — as above, and for the same reason.
      artPathKind: graphic.data.artPathKind ?? "line",
      markerEnd: { kind: "half-arrow", sizePx: defaultCdxmlHalfArrowheadSizePx },
      artToolId: "fishhookArrow"
    }
  };
}

/**
 * Import a standalone `<arrow>` as a native art arrow, the same shape the
 * `<graphic GraphicType="Line" ArrowType=…>` path produces.
 *
 * The tool is read from the heads and shaft spacing: one head is a
 * reaction arrow, heads at both ends a resonance arrow, a single barb a fishhook. A headless
 * `<arrow>` without shaft spacing is left untagged — it is a line, and should not claim to be a
 * chemical arrow — but it still becomes a path so a head can be added to it later.
 */
function importArrowGraphic(
  element: XmlElementView,
  pageIndex: number,
  objectIndex: number,
  context: ImportPageContext
): GraphicObject {
  const graphic = importShapeGraphic(element, pageIndex, objectIndex, context, "arrow");
  const markers = cdxmlArrowMarkers(element);
  const spacing = parseNumber(element.attributes.ArrowShaftSpacing) ?? 0;
  const spaced = spacing > 0;
  // ChemDraft's spacing identifies its edited equilibrium arrows with a single open head.
  const chemDraftEquilibrium = context.isChemDraftSource && spacing === cdxmlEquilibriumShaftSpacing;
  const retro = spaced && !chemDraftEquilibrium &&
    !markers.markerStart && markers.markerEnd?.kind === "open-arrow" &&
    normalizedCdxmlToken(element.attributes.ArrowheadType) === "angle";
  // Shaft spacing retains the two-shaft identity even when either or both heads were removed.
  const equilibrium = spaced && !retro;
  const arc = !spaced && explicitArcFromCdxml(element.attributes);
  if (arc) Object.assign(graphic.data, arc);
  if (arc || (!Number(element.attributes.AngularSize ?? 0) && Number(element.attributes.HeadSize) > 0)) {
    graphic.compatibility!.unknown.sourceCdxmlAttributes = { ...element.attributes };
    const size = parseNumber(element.attributes.HeadSize);
    if (size !== undefined && size > 0) {
      for (const m of [markers.markerStart, markers.markerEnd]) if (m) m.sizePx = cdxmlToCssPx(size / 100);
    }
  }
  const artToolId = equilibrium ? "equilibriumArrow" : retro ? "retroArrow" : artToolIdForImportedArrowMarkers(markers);
  const lineType = element.attributes.LineType;
  if (element.name === "arrow" && lineType !== undefined && !["solid", "dashed", "bold", "wavy"].includes(normalizedCdxmlToken(lineType))) {
    context.warnings.push({ code: "cdxml.arrow_line_type_approximation", sourceObjectId: element.attributes.id,
      message: `${context.sourceFormat} arrow ${element.attributes.id ?? "(unknown)"} has unmapped LineType="${lineType}"; the arrowhead and reaction links are imported, while its line style is approximated and the source LineType is retained in compatibility data and visible export.` });
  }
  if (normalizedCdxmlToken(element.attributes.ArrowheadType) === "hollow" && (markers.markerStart || markers.markerEnd)) {
    graphic.compatibility!.unknown.cdxmlHollowArrowMarkers = JSON.stringify([markers.markerStart?.kind, markers.markerEnd?.kind]);
    context.warnings.push({ code: "cdxml.arrow_hollow_head_approximation", sourceObjectId: graphic.id,
      message: `${context.sourceFormat} arrow "${element.attributes.id ?? graphic.id}" uses an open native arrowhead for the hollow head; its Hollow type is retained for unchanged export.` });
  }
  if ((equilibrium || retro) && graphic.data.artPathKind === "wavy") {
    context.warnings.push(warning("cdxml.wavy_dual_shaft_arrow_straightened",
      `A wavy ${equilibrium ? "equilibrium" : "retrosynthesis"} arrow was imported with a straight shaft: its two shafts are drawn geometry, which ChemDraft cannot currently draw as a wave. The arrow's chemistry is unchanged.`));
  }
  return {
    ...graphic,
    graphicKind: "path",
    data: {
      ...graphic.data,
      // Only default the path kind — an <arrow> can carry real geometry of its own (a wavy shaft,
      // for one), and overwriting that would straighten it on import.
      artPathKind: equilibrium || retro ? "line" : graphic.data.artPathKind ?? "line",
      ...(retro ? {} : markers),
      ...(equilibrium ? { dualShaft: true, dualShaftGapPx: 7 } : {}),
      ...(retro ? { dualShaft: true, dualShaftParallel: true, dualShaftGapPx: 5 } : {}),
      ...(artToolId === undefined ? {} : { artToolId })
    }
  };
}

/** CDXML curves use the existing editable art-arrow representation, including for electron
 * pushing. Unlike the anchored mechanism object, it can express independent heads and any number
 * of cubic segments without inventing chemistry anchors that the source curve never stated. */
function importCurveGraphic(
  element: XmlElementView,
  pageIndex: number,
  objectIndex: number,
  context: ImportPageContext
): DocumentObject {
  const nodes = curveNodesFromCdxml(element.attributes.CurvePoints);
  if (!nodes) {
    const object = importUnknownCompatibilityObject(element, pageIndex, objectIndex, context.sourceFormat, "xy");
    const message = `${context.sourceFormat} curve "${element.attributes.id ?? object.id}" has invalid or unsupported CurvePoints; the original curve is preserved for ${context.sourceFormat} export.`;
    context.warnings.push({ code: "cdxml.curve_points_preserved", message, sourceObjectId: object.id });
    return { ...object, compatibility: { ...object.compatibility!, unknown: {
      cdxmlCurveAttributes: element.attributes,
      cdxmlCurveColor: colorForCdxmlIndex(element.attributes.color, context.colorTable) ?? defaultCdxmlStrokeColor,
      // Its frame is the curve BoundingBox, x-first in codec v1 exactly as for a valid curve.
      cdxmlCoordinateSpace: "xy"
    } } };
  }
  const id = `cdxml_graphic_${pageIndex + 1}_${objectIndex}`;
  const markers = cdxmlArrowMarkers(element);
  const hasHead = Boolean(markers.markerStart || markers.markerEnd);
  const fishhook = markers.markerStart?.kind === "half-arrow" || markers.markerEnd?.kind === "half-arrow";
  const points = nodes.flatMap(node => [node.point, ...(node.inControl ? [node.inControl] : []), ...(node.outControl ? [node.outControl] : [])]);
  const box = parseCdxmlXyBoundingBox(element.attributes.BoundingBox) ?? paddedBoundsForPoints(points, 1);
  const warnings: CompatibilityWarning[] = [];
  const note = (code: string, message: string) => {
    warnings.push({ code, message, objectId: id });
    context.warnings.push({ code, message, sourceObjectId: id });
  };
  if (hasHead && ["HeadSize", "ArrowheadCenterSize", "ArrowheadWidth"].some(name => element.attributes[name] !== undefined)) {
    note("cdxml.curve_head_size_approximation", `${context.sourceFormat} curve "${element.attributes.id ?? id}" uses native default arrowhead dimensions; the source HeadSize, ArrowheadCenterSize and ArrowheadWidth attributes are retained exactly for ${context.sourceFormat} export.`);
  }
  if ([element.attributes.ArrowheadHead, element.attributes.ArrowheadTail].some(head =>
    ["halfleft", "halfright"].includes(normalizedCdxmlToken(head)))) {
    note("cdxml.curve_half_head_handedness_approximation", `${context.sourceFormat} curve "${element.attributes.id ?? id}" uses the native fishhook orientation; the source half-head handedness is retained exactly for ${context.sourceFormat} export.`);
  }
  if (normalizedCdxmlToken(element.attributes.ArrowheadType) === "hollow" && hasHead) {
    note("cdxml.curve_hollow_head_approximation", `${context.sourceFormat} curve "${element.attributes.id ?? id}" uses an open native arrowhead for the hollow head; its original ArrowheadType is retained for ${context.sourceFormat} export.`);
  }
  if ([element.attributes.ArrowheadHead, element.attributes.ArrowheadTail].some(head =>
    !["", "none", "unspecified", "full", "half", "halfleft", "halfright", "angle"].includes(normalizedCdxmlToken(head))) ||
    (hasHead && !["", "solid", "full", "half", "angle", "hollow"].includes(normalizedCdxmlToken(element.attributes.ArrowheadType)))) {
    note("cdxml.curve_head_approximation", `${context.sourceFormat} curve "${element.attributes.id ?? id}" has unrecognized arrowhead attributes; its native head is approximate and the original attributes are retained for ${context.sourceFormat} export.`);
  }
  const lineType = normalizedCdxmlToken(element.attributes.LineType);
  if (lineType && !["solid", "dashed", "bold"].includes(lineType)) {
    note("cdxml.curve_line_type_approximation", `${context.sourceFormat} curve "${element.attributes.id ?? id}" has LineType="${element.attributes.LineType}"; the Bezier is drawn as a solid native stroke and the source LineType is retained for ${context.sourceFormat} export.`);
  }
  const ignoredCurveTypeFlags = ignoredCdxCurveTypeFlags(element.attributes);
  if (ignoredCurveTypeFlags.length) {
    note("cdxml.curve_type_flags_ignored", `${context.sourceFormat} curve "${element.attributes.id ?? id}" has CurveType="${element.attributes.CurveType}" with flags this import does not honour (${ignoredCurveTypeFlags.join(", ")}); they are not drawn, and the source CurveType is retained for ${context.sourceFormat} export.`);
  }
  const effectiveElement = { ...element, attributes: { ...context.curveLineDefaults, ...element.attributes } };
  if (["LineWidth", "BoldWidth"].some(name => effectiveElement.attributes[name] !== undefined &&
    !((parseNumber(effectiveElement.attributes[name]) ?? 0) > 0))) {
    note("cdxml.curve_line_width_approximation", `${context.sourceFormat} curve "${element.attributes.id ?? id}" has an invalid line width; a native default is used and the source width attributes are retained for ${context.sourceFormat} export.`);
  }
  return {
    id, type: "graphic", ...box, rotation: 0,
    graphicKind: "path",
    style: graphicStyleFromCdxmlCurve(effectiveElement, context.colorTable, message => note("cdxml.curve_fill_type_approximation", message)),
    data: {
      artPathKind: "bezier", pathNodes: nodes,
      ...(cdxmlCurveIsClosed(element.attributes) ? { pathClosed: true } : {}),
      ...markers,
      ...(hasHead ? { artToolId: fishhook ? "fishhookCurved" : "curvedArrow90" } : {})
    },
    compatibility: {
      sourceFormat: "cdxml", originalId: element.attributes.id, warnings,
      unknown: { cdxmlElementName: "curve", cdxmlCurveAttributes: element.attributes, cdxmlCoordinateSpace: "xy" }
    }
  };
}

/** Read x/y pairs without rounding. Support both a start + cubic triples and the CDXML spline
 * spelling (incoming handle, knot, outgoing handle for each node, including the exterior handles).
 * Three points describe one quadratic; degree elevation to cubic is an exact format conversion. */
function curveNodesFromCdxml(value: string | undefined): GraphicPathNode[] | undefined {
  if (!value?.trim()) return undefined;
  const coordinates = value.trim().split(/\s+/).map(Number);
  if (coordinates.length % 2 || !coordinates.every(Number.isFinite)) return undefined;
  const points: Point[] = [];
  for (let index = 0; index < coordinates.length; index += 2) {
    points.push({ x: cdxmlToCssPx(coordinates[index]), y: cdxmlToCssPx(coordinates[index + 1]) });
  }
  if (points.length === 2) return points.map(point => ({ point }));
  if (points.length === 3) {
    const [start, control, end] = points;
    return [
      { point: start, outControl: { x: start.x + (control.x - start.x) * 2 / 3, y: start.y + (control.y - start.y) * 2 / 3 } },
      { point: end, inControl: { x: end.x + (control.x - end.x) * 2 / 3, y: end.y + (control.y - end.y) * 2 / 3 } }
    ];
  }
  if (points.length >= 4 && (points.length - 1) % 3 === 0) {
    const nodes: GraphicPathNode[] = [];
    for (let index = 0; index < points.length; index += 3) {
      nodes.push({ point: points[index],
        ...(index > 0 ? { inControl: points[index - 1] } : {}),
        ...(index + 1 < points.length ? { outControl: points[index + 1] } : {}) });
    }
    return nodes;
  }
  if (points.length >= 6 && points.length % 3 === 0) {
    const nodes: GraphicPathNode[] = [];
    for (let index = 0; index < points.length; index += 3) {
      nodes.push({ point: points[index + 1], inControl: points[index], outControl: points[index + 2] });
    }
    return nodes;
  }
  return undefined;
}

function cdxmlCurveIsClosed(attributes: Record<string, string>): boolean {
  if (attributes.Closed === undefined) {
    const curveType = cdxCurveTypeBits(attributes);
    return curveType !== undefined && (curveType & CDX_CURVE_TYPE_CLOSED) !== 0;
  }
  return ["yes", "true", "1"].includes(normalizedCdxmlToken(attributes.Closed));
}

// The legacy CurveType bitfield (CDX property 0x0A08, CDXML attribute CurveType). These bit values
// come from the published CDX format specification (its CDXCurveType enumeration), not from this
// repository, which only names the property (cdxTags.ts). Explicit Closed, FillType, LineType and
// Arrowhead* attributes always win over the matching bits.
const CDX_CURVE_TYPE_CLOSED = 0x0001;
const CDX_CURVE_TYPE_FILLED = 0x0080;
const CDX_CURVE_TYPE_SHADED = 0x0100;
const CDX_CURVE_TYPE_LINE_FLAGS: ReadonlyArray<readonly [number, string]> = [[0x0002, "dashed"], [0x0004, "bold"]];
const CDX_CURVE_TYPE_ARROW_FLAGS: ReadonlyArray<readonly [number, string]> = [[0x0008, "arrow at end"],
  [0x0010, "arrow at start"], [0x0020, "half arrow at end"], [0x0040, "half arrow at start"]];
const CDX_CURVE_TYPE_DOUBLED = 0x0200;
const CDX_CURVE_TYPE_KNOWN = 0x03ff;

/** The CurveType bits as an unsigned 16-bit value (the binary reader decodes the property signed). */
function cdxCurveTypeBits(attributes: Record<string, string>): number | undefined {
  const value = parseInteger(attributes.CurveType?.trim());
  return value === undefined ? undefined : value & 0xffff;
}

/** The fill a curve's CurveType states, used only when the curve has no explicit FillType. */
function cdxCurveTypeFill(attributes: Record<string, string>): "solid" | "shaded" | undefined {
  if (attributes.FillType !== undefined) return undefined;
  const curveType = cdxCurveTypeBits(attributes);
  if (curveType === undefined) return undefined;
  return curveType & CDX_CURVE_TYPE_FILLED ? "solid" : curveType & CDX_CURVE_TYPE_SHADED ? "shaded" : undefined;
}

/** CurveType flags this import does not honour, named; flags an explicit attribute overrides are not listed. */
function ignoredCdxCurveTypeFlags(attributes: Record<string, string>): string[] {
  const curveType = cdxCurveTypeBits(attributes);
  if (curveType === undefined) return [];
  const ignored: string[] = [];
  if (attributes.LineType === undefined) {
    for (const [bit, name] of CDX_CURVE_TYPE_LINE_FLAGS) if (curveType & bit) ignored.push(name);
  }
  // Heads are read per end: ArrowheadHead is the end head and ArrowheadTail the start head, and ArrowheadType
  // alone draws neither. An end's bits are lost unless that end's own attribute is present (even as None).
  for (const [bit, name] of CDX_CURVE_TYPE_ARROW_FLAGS) {
    const attribute = name.endsWith("at end") ? "ArrowheadHead" : "ArrowheadTail";
    if (curveType & bit && attributes[attribute] === undefined) ignored.push(name);
  }
  if (curveType & CDX_CURVE_TYPE_DOUBLED) ignored.push("doubled");
  const unknown = curveType & ~CDX_CURVE_TYPE_KNOWN & 0xffff;
  for (let bit = 0x0400; bit <= 0x8000; bit <<= 1) {
    if (unknown & bit) ignored.push(`unknown bit 0x${bit.toString(16).padStart(4, "0")}`);
  }
  return ignored;
}

/** The native arrow tool an imported `<arrow>` stands for, judged by which ends carry heads. */
function artToolIdForImportedArrowMarkers(
  markers: Pick<GraphicObject["data"], "markerStart" | "markerEnd">
): string | undefined {
  const head = markers.markerEnd?.kind;
  const tail = markers.markerStart?.kind;
  if (head === undefined && tail === undefined) {
    return undefined;
  }
  // A single barb is one electron, not two — the same distinction ArrowType="HalfHead" carries.
  if (head === "half-arrow" || tail === "half-arrow") {
    return "fishhookArrow";
  }
  return head !== undefined && tail !== undefined ? "resonanceArrow" : "reactionArrow";
}

/** A standalone `<arrow>` carries its heads in three attributes rather than the closed `ArrowType`
 *  enum a `<graphic GraphicType="Line">` reaction arrow uses: `ArrowheadHead`/`ArrowheadTail` say
 *  which ends are headed, and `ArrowheadType` says how they are drawn. Keying only off `ArrowType`
 *  — which an `<arrow>` element never carries — imported every ChemDraw arrow as a bare line. */
function cdxmlArrowMarkers(element: XmlElementView): Pick<GraphicObject["data"], "markerStart" | "markerEnd"> {
  const arrowheadType = normalizedCdxmlToken(element.attributes.ArrowheadType);
  const isCurve = element.name === "curve";
  const markerEnd = cdxmlArrowMarker(element.attributes.ArrowheadHead, arrowheadType, isCurve);
  const markerStart = cdxmlArrowMarker(element.attributes.ArrowheadTail, arrowheadType, isCurve);
  return {
    ...(markerEnd ? { markerEnd } : {}),
    ...(markerStart ? { markerStart } : {})
  };
}

function cdxmlArrowMarker(arrowhead: string | undefined, arrowheadType: string, isCurve: boolean): GraphicMarker | undefined {
  const head = normalizedCdxmlToken(arrowhead);
  // An absent attribute and "Unspecified" both mean the end is unheaded — which is why ChemDraw
  // writes a plain line arrow as `ArrowheadType="Solid"` with no `ArrowheadHead` at all.
  if (head === "" || head === "none" || head === "unspecified") {
    return undefined;
  }
  // Curve aliases stay scoped here: <arrow> keeps its historical full-head fallback for Half,
  // ArrowheadType=Half and a per-end Angle token.
  if (head === "halfleft" || head === "halfright" || (isCurve && (head === "half" || arrowheadType === "half"))) {
    // Native fishhook heads are one-sided but not left/right-handed, so both spellings land on the
    // same marker; a ChemDraft-authored arrow keeps its exact head in the embedded payload.
    return { kind: "half-arrow", sizePx: defaultCdxmlHalfArrowheadSizePx };
  }
  // "Full" (and any head spelling this build doesn't know) draws a head; `ArrowheadType` picks which
  // one. "Hollow" and "Angle" are both unfilled, and `open-arrow` is the nearest native head to
  // either; an unstated type means ChemDraw's default solid head.
  return {
    kind: (isCurve && head === "angle") || arrowheadType === "hollow" || arrowheadType === "angle" ? "open-arrow" : "filled-arrow",
    sizePx: defaultCdxmlArrowheadSizePx
  };
}

function importShapeGraphic(
  element: XmlElementView,
  pageIndex: number,
  objectIndex: number,
  context: ImportPageContext,
  elementName: "graphic" | "arrow"
): GraphicObject {
  const id = `cdxml_graphic_${pageIndex + 1}_${objectIndex}`;
  const type = elementName === "arrow"
    ? graphicTypeForCdxmlArrow(element)
    : element.attributes.GraphicType;
  const linePoints = cdxmlLinePointsForShape(element);
  const box = graphicBoundsForCdxmlShape(element, type, linePoints);
  const style = graphicStyleFromCdxmlCurve(element, context.colorTable);
  const data = graphicDataFromCdxmlShape(element, type, linePoints, box);
  const graphicKind = graphicKindFromCdxmlShape(type, data);

  return {
    id,
    type: "graphic",
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    rotation: 0,
    style,
    graphicKind,
    data,
    compatibility: {
      sourceFormat: "cdxml",
      originalId: element.attributes.id,
      warnings: [],
      unknown: {
        cdxmlElementName: elementName,
        cdxmlGraphicType: type,
        ...(elementName === "graphic" && type === "Line" && element.attributes.ArrowType !== undefined && isCdxmlNoHead(element.attributes.ArrowType)
          ? { cdxmlArrowType: element.attributes.ArrowType } : {}),
        ...((graphicKind === "unknown" || graphicKind === "ellipse") && elementName === "graphic" ? { cdxmlGraphicAttributes: { ...element.attributes },
          cdxmlGraphicColorTable: objectCdxmlColorTable(element, context.colorTable),
          ...(graphicKind === "ellipse" ? { cdxmlGraphicStyle: { ...style } } : {}) } : {}),
        ...(element.attributes.OvalType ? { cdxmlOvalType: element.attributes.OvalType } : {}),
        ...(element.attributes.RectangleType ? { cdxmlRectangleType: element.attributes.RectangleType } : {}),
        ...(element.attributes.LineType !== undefined ? { cdxmlLineType: element.attributes.LineType } : {}),
        ...(element.attributes.AngularSize ? { cdxmlAngularSize: element.attributes.AngularSize } : {}),
        ...(element.attributes.CornerRadius ? { cdxmlCornerRadius: element.attributes.CornerRadius } : {}),
        ...(element.attributes.ShadowSize ? { cdxmlShadowSize: element.attributes.ShadowSize } : {}),
        ...(element.attributes.BoundingBox ? { cdxmlBoundingBox: element.attributes.BoundingBox } : {}),
        ...(element.attributes.color ? { cdxmlColor: element.attributes.color } : {}),
        cdxmlCoordinateSpace: "xy"
      }
    }
  };
}

function graphicTypeForCdxmlArrow(element: XmlElementView): string {
  return element.attributes.AngularSize ? "Arc" : "Line";
}

function cdxmlLinePointsForShape(element: XmlElementView): { start: Point; end: Point } | undefined {
  // Tail3D/Head3D are 3D "x y z"; Start/End are 2D "x y". Both are x-first, so one parser order
  // serves all four — the real ChemDraw file that settled this carries an <arrow> with Head3D
  // "341 232 0" / Tail3D "260 232 0" and a BoundingBox "260 227.62 341 235.38" that only agrees
  // with those endpoints read left-top-right-bottom.
  const tail = parseCdxmlXyPoint(element.attributes.Tail3D) ?? parseCdxmlXyPoint(element.attributes.Start);
  const head = parseCdxmlXyPoint(element.attributes.Head3D) ?? parseCdxmlXyPoint(element.attributes.End);
  return tail && head ? { start: tail, end: head } : undefined;
}

function graphicBoundsForCdxmlShape(
  element: XmlElementView,
  type: string | undefined,
  linePoints: { start: Point; end: Point } | undefined
): { x: number; y: number; width: number; height: number } {
  if (type === "Line" || type === "Arc") {
    return parseCdxmlXyBoundingBox(element.attributes.BoundingBox)
      ?? (linePoints ? paddedBoundsForPoints([linePoints.start, linePoints.end], type === "Arc" ? 12 : 1) : undefined)
      ?? parseBoundingBox(element.attributes.BoundingBox);
  }

  const axisBounds = graphicAxisBounds(element);
  if (axisBounds) {
    return axisBounds;
  }

  return parseCdxmlXyBoundingBox(element.attributes.BoundingBox) ?? parseBoundingBox(element.attributes.BoundingBox);
}

function graphicAxisBounds(element: XmlElementView): { x: number; y: number; width: number; height: number } | undefined {
  const center = parseCdxmlXyPoint(element.attributes.Center3D);
  const majorAxisEnd = parseCdxmlXyPoint(element.attributes.MajorAxisEnd3D);
  const minorAxisEnd = parseCdxmlXyPoint(element.attributes.MinorAxisEnd3D);
  if (!center || !majorAxisEnd || !minorAxisEnd) {
    return undefined;
  }

  const radiusX = Math.max(Math.abs(majorAxisEnd.x - center.x), Math.abs(minorAxisEnd.x - center.x), 0.5);
  const radiusY = Math.max(Math.abs(majorAxisEnd.y - center.y), Math.abs(minorAxisEnd.y - center.y), 0.5);
  return {
    x: center.x - radiusX,
    y: center.y - radiusY,
    width: radiusX * 2,
    height: radiusY * 2
  };
}

function paddedBoundsForPoints(points: readonly Point[], padding: number): { x: number; y: number; width: number; height: number } {
  const bounds = boundsForPoints(points);
  return {
    x: bounds.x - padding,
    y: bounds.y - padding,
    width: Math.max(1, bounds.width + padding * 2),
    height: Math.max(1, bounds.height + padding * 2)
  };
}

function graphicStyleFromCdxmlShape(
  element: XmlElementView,
  colorTable: CdxmlColorTable
): GraphicObject["style"] {
  const strokeColor = colorForCdxmlIndex(element.attributes.color, colorTable) ?? defaultCdxmlStrokeColor;
  const style: GraphicObject["style"] = {
    strokeColor,
    fillColor: defaultCdxmlFillColor,
    strokeWidth: defaultCdxmlLineWidthPx
  };
  const lineType = normalizedCdxmlToken(element.attributes.LineType);
  const ovalType = normalizedCdxmlToken(element.attributes.OvalType);
  const rectangleType = normalizedCdxmlToken(element.attributes.RectangleType);

  if (lineType === "dashed" || rectangleType.includes("dashed")) {
    style.strokeDasharray = "3 4";
  }
  if (lineType === "bold") {
    style.strokeWidth = defaultCdxmlBoldWidthPx;
  }
  if (ovalType.includes("filled") || rectangleType.includes("filled")) {
    style.fillColor = strokeColor;
    style.fillMode = "solid";
  }
  if (ovalType.includes("shaded") || rectangleType.includes("shaded")) {
    style.fillColor = strokeColor;
    style.fillMode = "gloss";
    style.strokeWidth = 1.5;
  }
  if (ovalType.includes("shadow") || rectangleType.includes("shadow")) {
    style.effect = "shadow";
    if (!rectangleType.includes("filled") && !rectangleType.includes("shaded") && normalizedCdxmlToken(element.attributes.FillType) !== "none") {
      style.fillColor = rectangleType.includes("shadow") ? "#ffffff" : defaultCdxmlFillColor;
    }
  }
  return style;
}

function graphicStyleFromCdxmlCurve(element: XmlElementView, colorTable: CdxmlColorTable, warn?: (message: string) => void): GraphicObject["style"] {
  const style = graphicStyleFromCdxmlShape(element, colorTable);
  const curveTypeFill = element.name === "curve" ? cdxCurveTypeFill(element.attributes) : undefined;
  const fillType = curveTypeFill ?? normalizedCdxmlToken(element.attributes.FillType);
  if (["solid", "2", "shaded", "4"].includes(fillType)) {
    style.fillColor = style.strokeColor;
    // Shape subtypes already define gloss; only curves need the solid approximation.
    style.fillMode ??= "solid";
  } else if (["none", "1"].includes(fillType)) {
    style.fillColor = "none";
    delete style.fillMode;
  }
  if (fillType && !["unspecified", "0", "none", "1", "solid", "2"].includes(fillType)) {
    const source = curveTypeFill ? `CurveType="${element.attributes.CurveType}" (shaded)` : `FillType="${element.attributes.FillType}"`;
    warn?.(`Curve "${element.attributes.id ?? "(unknown)"}" has ${source} with no native equivalent; ` +
      (["shaded", "4"].includes(fillType) ? "a solid fill is used" : "no fill is used") + `; the source ${curveTypeFill ? "CurveType" : "FillType"} is retained for export.`);
  }
  const width = normalizedCdxmlToken(element.attributes.LineType) === "bold"
    ? parseNumber(element.attributes.BoldWidth) ?? parseNumber(element.attributes.LineWidth)
    : parseNumber(element.attributes.LineWidth);
  if (width !== undefined && width > 0) style.strokeWidth = cdxmlToCssPx(width);
  return style;
}

/**
 * The `MarginWidth` (points) in force on `element`: its own when it states a usable one, else `inherited`. CDXML
 * style attributes apply to what an element contains, so the root's reaches every fragment unless a page, group or
 * fragment between them states its own. An unusable value is reported and the enclosing margin kept.
 */
function inheritedCdxmlMarginWidthPt(
  element: XmlElementView,
  inherited: number | undefined,
  sourceFormat: "CDXML" | "CDX",
  warnings: CompatibilityConversionWarning[]
): number | undefined {
  const raw = element.attributes.MarginWidth;
  if (raw === undefined) return inherited;
  const value = cdxmlMarginWidthAttributePt(raw);
  if (value !== undefined) return value;
  const id = element.attributes.id;
  warnings.push({ code: "cdxml.margin_width_invalid", ...(id !== undefined ? { sourceObjectId: id } : {}),
    message: `${sourceFormat} <${element.name}${id !== undefined ? ` id="${id}"` : ""}> has MarginWidth="${raw}", which is not a bond margin ` +
      `from 0 to 50 points; it was not imported, and ${inherited === undefined ? "ChemDraft's own margin" : `the enclosing ${inherited} pt margin`} applies.` });
  return inherited;
}

function cdxmlCurveLineDefaults(attributes: Record<string, string>): Record<string, string> {
  return Object.fromEntries(["LineWidth", "BoldWidth"].flatMap(name =>
    attributes[name] === undefined ? [] : [[name, attributes[name]]]));
}

function graphicDataFromCdxmlShape(
  element: XmlElementView,
  type: string | undefined,
  linePoints: { start: Point; end: Point } | undefined,
  box: { x: number; y: number; width: number; height: number }
): GraphicObject["data"] {
  const data: GraphicObject["data"] = {};
  const lineType = normalizedCdxmlToken(element.attributes.LineType);
  const rectangleType = normalizedCdxmlToken(element.attributes.RectangleType);

  if (linePoints && type !== "Arc") {
    data.lineStart = linePoints.start;
    data.lineEnd = linePoints.end;
  }
  if (type === "Arc") {
    data.artPathKind = "arc";
    data.arcSweepRadians = clampArcSweepRadians(degreesToRadians(parseNumber(element.attributes.AngularSize) ?? 180));
    if (linePoints) {
      const center = objectCenter(box);
      const rx = Math.max(box.width / 2 - 4, 1);
      const ry = Math.max(box.height / 2 - 4, 1);
      data.arcStartRadians = ellipseAngleRadiansForPoint(center, rx, ry, linePoints.start);
    }
  } else if (lineType === "wavy") {
    data.artPathKind = "wavy";
  } else if (type === "Line") {
    data.artPathKind = "line";
  }
  if (rectangleType.includes("roundedge") || element.attributes.CornerRadius) {
    data.cornerRadiusPx = cdxmlCornerRadiusToCssPx(element.attributes.CornerRadius);
  }

  return data;
}

function graphicKindFromCdxmlShape(type: string | undefined, data: GraphicObject["data"]): GraphicObject["graphicKind"] {
  if (type === "Oval") {
    return "ellipse";
  }
  if (type === "Rectangle") {
    return "rect";
  }
  if (type === "Arc" || data.artPathKind === "wavy" || data.artPathKind === "arc") {
    return "path";
  }
  if (type === "Line") {
    return "line";
  }
  return graphicKindFromCdxml(type);
}

function normalizedCdxmlToken(value: string | undefined): string {
  return value?.replace(/\s+/g, "").toLowerCase() ?? "";
}

function isCdxmlNoHead(value: string | undefined): boolean {
  return ["", "nohead", "none", "unspecified", "0"].includes(normalizedCdxmlToken(value));
}

function cdxmlCornerRadiusToCssPx(value: string | undefined): number {
  const radius = parseNumber(value);
  if (radius === undefined) {
    return 0;
  }
  return cdxmlToCssPx(radius / defaultCdxmlCornerRadiusFactor);
}

/** The page-space box enclosing `objects`, or undefined when there is none to enclose. */
function unionObjectBounds(
  objects: readonly DocumentObject[]
): { x: number; y: number; width: number; height: number } | undefined {
  // A loop, not `Math.min(...values)`: spreading a hostile file's 150,000-member group overflows the
  // argument stack and threw out of the open instead of failing safely.
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const object of objects) {
    if (![object.x, object.y, object.width, object.height].every((value) => Number.isFinite(value))) {
      continue;
    }
    left = Math.min(left, object.x);
    top = Math.min(top, object.y);
    right = Math.max(right, object.x + object.width);
    bottom = Math.max(bottom, object.y + object.height);
  }
  if (left === Infinity) {
    return undefined;
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Where an unknown object stands on the page: its own BoundingBox when it has a usable one, else a
 *  1x1 frame at its `p`, and only then the page origin. Placing every unknown object at the origin
 *  stacked them there and stretched an enclosing group's frame (the union of its members) to it.
 *
 *  Codec v1 transposition: the frame is read x-first, so a caller whose element codec v1 wrote
 *  x-first (a `<curve>` or `<graphic>` BoundingBox) passes `coordinateSpace: "xy"`, and the object is
 *  tagged as native objects of that source are, so the v1 transpose leaves it alone. Every other
 *  caller passes nothing: codec v1 never wrote those elements (unknown objects were not exported to
 *  the visible layer at all), steps, schemes and bracketed groups carry no BoundingBox or `p` in
 *  practice, and invalid long tags are added after the transpose has run. */
function unknownCompatibilityObjectFrame(element: XmlElementView): { x: number; y: number; width: number; height: number } {
  const box = parseCdxmlXyBoundingBox(element.attributes.BoundingBox);
  if (box) return box;
  const point = parseCdxmlXyPoint(element.attributes.p);
  return point ? { ...point, width: 1, height: 1 } : { x: 0, y: 0, width: 1, height: 1 };
}

/**
 * A ChemDraft picture for an embedded object whose PNG or JPEG `readEmbeddedPicture` accepted, at the
 * frame the object's placeholder box would have had. The source element is kept in
 * `compatibility.unknown.cdxmlEmbeddedObject`, the element a placeholder keeps in `raw`, with one
 * change: its picture text (the PNG or JPEG attribute) is `EMBEDDED_PICTURE_DATA_MARKER`, because the
 * picture's bytes are already the picture's own data, and `cdxmlEmbeddedPictureSource` holds what
 * rebuilds that text exactly from them (`embeddedObjectSourceElement`). So the picture's bytes are
 * stored once, and ChemDraft data still holds everything the file had (its other picture formats,
 * attributes and children); an object whose text would not rebuild exactly is never shown
 * (`readEmbeddedPicture` gives a reason) and stays release's placeholder. Export writes nothing new for
 * a shown picture: it is a picture like any other, kept in ChemDraft data only (`exportGraphicObject`),
 * with the same source id the placeholder had.
 */
function importEmbeddedPicture(
  element: XmlElementView,
  picture: EmbeddedPicture,
  pageIndex: number,
  objectIndex: number
): GraphicObject {
  return {
    id: `cdxml_picture_${pageIndex + 1}_${objectIndex}`,
    type: "graphic",
    graphicKind: "image",
    ...unknownCompatibilityObjectFrame(element),
    rotation: 0,
    style: {},
    data: { image: picture.image },
    compatibility: {
      sourceFormat: "cdxml",
      originalId: element.attributes.id,
      warnings: [],
      unknown: {
        cdxmlEmbeddedObject: { ...element, attributes: { ...element.attributes, [picture.source.attribute]: EMBEDDED_PICTURE_DATA_MARKER } },
        cdxmlEmbeddedPictureSource: picture.source
      }
    }
  };
}

/**
 * The source element of a picture opened from a CDX or CDXML embedded object, exactly as the file
 * held it (the element release keeps in a placeholder's `raw`): the kept element with its picture
 * text rebuilt from the picture's bytes and checked against the recorded length and SHA-256
 * (`embeddedPictureSourceText`). Undefined for any other object, and for a picture whose data is no
 * longer the bytes the file held (replaced since) or whose kept record is damaged. Never throws.
 */
export function embeddedObjectSourceElement(object: DocumentObject): XmlElementView | undefined {
  if (object.type !== "graphic" || object.graphicKind !== "image" || !object.data.image) return undefined;
  const kept = object.compatibility?.unknown.cdxmlEmbeddedObject;
  const source = object.compatibility?.unknown.cdxmlEmbeddedPictureSource;
  if (!isRecord(kept) || typeof kept.name !== "string" || !Array.isArray(kept.children) || !isRecord(kept.attributes)) return undefined;
  if (!isRecord(source) || (source.attribute !== "PNG" && source.attribute !== "JPEG")) return undefined;
  const attributes = kept.attributes as Record<string, unknown>;
  if (attributes[source.attribute] !== EMBEDDED_PICTURE_DATA_MARKER) return undefined;
  const text = embeddedPictureSourceText(object.data.image, source as unknown as EmbeddedPictureSource);
  if (text === undefined) return undefined;
  return {
    name: kept.name,
    children: kept.children as OrderedXmlTree,
    attributes: { ...(attributes as Record<string, string>), [source.attribute]: text }
  };
}

/**
 * A `<bioshape>` of a type ChemDraft draws (`DRAWN_BIOSHAPE_TYPES`), placed by a box or oriented
 * axes, becomes a native closed Bezier path (`importDrawnBioshape`). Any other stays a placeholder
 * box at the frame its BoundingBox or oriented axes give, with a warning naming its type; its
 * element is kept in `raw`. Either way the frame the import placed it at is recorded
 * (`cdxmlBioshapeFrame`), so export measures a move from it, and visible CDXML and CDX export write
 * the bioshape back from the kept element (`exportBioshape`). Its colors are kept as the colors they
 * name (`cdxmlBioshapeColors`), with the source color table they index (`cdxmlGraphicColorTable`), so
 * a save keeps both the color and, where it can, the index.
 * Its coordinates are x-first, as every graphic's are: the codec-v1 transpose leaves it alone.
 *
 * A drawn type is drawn only while the import's drawing limit (`bioshapeDrawingFits`) allows it,
 * checked before its outline is built. Past the limit it is a placeholder like an undrawn type, and is
 * counted (`BioshapeDrawingBudget.placeholders`) for the import's one warning, in place of its own.
 */
function importBioshape(element: XmlElementView, pageIndex: number, objectIndex: number, context: ImportPageContext): DocumentObject {
  const colors: Record<string, string> = {};
  for (const attribute of ["color", "bgcolor"] as const) {
    const color = colorForCdxmlIndex(element.attributes[attribute], context.colorTable);
    if (color !== undefined) colors[attribute] = color;
  }
  const colorRecord = Object.keys(colors).length ? { cdxmlBioshapeColors: colors, cdxmlGraphicColorTable: objectCdxmlColorTable(element, context.colorTable) } : {};
  const placement = bioshapePlacement(element.attributes);
  const overLimit = placement !== undefined && !bioshapeDrawingFits(context.bioshapeBudget);
  if (placement && !overLimit) return importDrawnBioshape(element, placement, pageIndex, objectIndex, context, colors, colorRecord);

  const object = importUnknownCompatibilityObject(element, pageIndex, objectIndex, context.sourceFormat, "xy");
  const message = bioshapeImportWarning(context.sourceFormat, element.attributes.id, element.attributes, overLimit);
  if (overLimit) context.bioshapeBudget.placeholders += 1;
  else context.warnings.push({ code: "cdxml.bioshape_not_drawn", sourceObjectId: object.id, message });
  const frame = bioshapeFrame(element.attributes);
  return {
    ...object,
    ...frame,
    warning: message,
    compatibility: {
      ...object.compatibility!,
      unknown: {
        ...object.compatibility!.unknown,
        // Where this import placed it: export measures a move or resize from here (`storedBioshapeFrame`).
        cdxmlBioshapeFrame: { ...frame },
        ...colorRecord
      }
    }
  };
}

/** Whether a bioshape's FillType says it has no fill ("None", or its binary code 1). */
function bioshapeUnfilled(attributes: Readonly<Record<string, string>>): boolean {
  return ["none", "1"].includes(normalizedCdxmlToken(attributes.FillType));
}

/** Default bioshape line width: one CDXML point. */
const defaultBioshapeLineWidthPoints = 1;

/**
 * A drawn bioshape: a native `graphic` path (closed Bezier nodes in page space, in the unrotated
 * frame `bioshapePlacement` gives, turned by `rotation`), stroked in `color` and filled with `bgcolor`
 * (white when the file names none, so the shape reads as solid; no fill at all when its FillType is
 * None), at its LineWidth. It draws, selects, moves, resizes, recolors and groups as any native path
 * does, on the canvas and in SVG and PDF alike.
 *
 * What export needs to write the `<bioshape>` back is kept in `compatibility.unknown`: the source
 * element (`cdxmlBioshape`), the frame and rotation it was placed at (`cdxmlBioshapeFrame`,
 * `cdxmlBioshapeRotation`), the colors it was drawn in (`cdxmlBioshapeStyle`), from which a recolor
 * is told apart, and the nodes as imported (`cdxmlBioshapeNodes`), from which an edit of the outline
 * itself is told apart from a move or resize. Its nodes are counted against the import's drawing
 * limit (`context.bioshapeBudget`), which the caller has checked.
 */
function importDrawnBioshape(
  element: XmlElementView,
  placement: BioshapePlacement,
  pageIndex: number,
  objectIndex: number,
  context: ImportPageContext,
  colors: Readonly<Record<string, string>>,
  colorRecord: Record<string, unknown>
): GraphicObject {
  const id = `cdxml_bioshape_${pageIndex + 1}_${objectIndex}`;
  const message = bioshapeDrawnWarning(context.sourceFormat, element.attributes.id, element.attributes);
  context.warnings.push({ code: "cdxml.bioshape_drawn_approximation", sourceObjectId: id, message });
  const nodes = bioshapePathNodes(placement, element.attributes);
  context.bioshapeBudget.nodes += nodes.length;
  const adjusted = bioshapeParameterWarning(context.sourceFormat, element.attributes.id, placement, element.attributes);
  if (adjusted) context.warnings.push({ code: "cdxml.bioshape_parameters_adjusted", sourceObjectId: id, message: adjusted });
  const lineWidth = parseNumber(element.attributes.LineWidth);
  const style = {
    strokeColor: colors.color ?? defaultCdxmlStrokeColor,
    // FillType None: drawn as an outline only; any other fill type is filled with bgcolor.
    fillColor: bioshapeUnfilled(element.attributes) ? "none" : colors.bgcolor ?? "#ffffff"
  };
  return {
    id,
    type: "graphic",
    ...placement.frame,
    rotation: placement.rotation,
    graphicKind: "path",
    style: {
      source: "cdxml-bioshape",
      ...style,
      strokeWidth: cdxmlToCssPx(lineWidth !== undefined && lineWidth > 0 ? lineWidth : defaultBioshapeLineWidthPoints)
    },
    data: { artPathKind: "bezier", pathNodes: nodes, pathClosed: true },
    compatibility: {
      sourceFormat: "cdxml",
      originalId: element.attributes.id,
      warnings: [{ code: "cdxml.bioshape_drawn_approximation", message, objectId: id },
        ...(adjusted ? [{ code: "cdxml.bioshape_parameters_adjusted", message: adjusted, objectId: id }] : [])],
      unknown: {
        cdxmlCoordinateSpace: "xy",
        cdxmlBioshape: { name: element.name, attributes: { ...element.attributes }, children: element.children },
        cdxmlBioshapeFrame: { ...placement.frame },
        cdxmlBioshapeRotation: placement.rotation,
        cdxmlBioshapeStyle: style,
        cdxmlBioshapeNodes: nodes,
        ...colorRecord
      }
    }
  };
}

function importUnknownCompatibilityObject(
  element: XmlElementView,
  pageIndex: number,
  objectIndex: number,
  sourceFormat: "CDXML" | "CDX",
  coordinateSpace?: "xy"
): UnknownCompatibilityObject {
  return {
    id: `cdxml_unknown_${pageIndex + 1}_${objectIndex}`,
    type: "unknown-compatibility-object",
    ...unknownCompatibilityObjectFrame(element),
    rotation: 0,
    style: {},
    sourceFormat: "cdxml",
    sourceObjectType: element.name,
    warning: `Unsupported ${sourceFormat} object "${element.name}" was preserved as an unknown compatibility object.`,
    raw: element,
    compatibility: {
      sourceFormat: "cdxml",
      originalId: element.attributes.id,
      warnings: [],
      unknown: coordinateSpace ? { cdxmlCoordinateSpace: coordinateSpace } : {}
    }
  };
}

function visibleHashForParsedTree(tree: OrderedXmlTree): string {
  return sha256Utf8Hex(canonicalizeXmlTree(stripChemDraftObjectTags(tree)));
}

function stripChemDraftObjectTags(tree: OrderedXmlTree): OrderedXmlTree {
  return tree.flatMap((node) => {
    const element = elementView(node);
    if (!element) {
      return keepCanonicalNode(node) ? [node] : [];
    }
    if (isChemDraftObjectTag(element)) {
      return [];
    }
    return [
      {
        [element.name]: stripChemDraftObjectTags(element.children),
        ...(Object.keys(element.attributes).length > 0 ? { ":@": element.attributes } : {})
      }
    ];
  });
}

function canonicalizeXmlTree(tree: OrderedXmlTree): string {
  return tree.map(canonicalizeNode).join("");
}

function canonicalizeNode(node: OrderedXmlNode): string {
  if (typeof node["#text"] === "string") {
    const text = node["#text"];
    return text.trim().length === 0 ? "" : escapeXmlText(text);
  }
  const cdata = cdataContent(node["#cdata"]);
  if (cdata !== undefined) {
    return escapeXmlText(cdata);
  }

  const element = elementView(node);
  if (!element || element.name.startsWith("?") || element.name === "#comment") {
    return "";
  }

  const attributes = Object.entries(element.attributes)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, value]) => ` ${name}="${escapeXmlAttribute(value)}"`)
    .join("");
  const children = canonicalizeXmlTree(element.children);
  return children.length === 0
    ? `<${element.name}${attributes}/>`
    : `<${element.name}${attributes}>${children}</${element.name}>`;
}

function keepCanonicalNode(node: OrderedXmlNode): boolean {
  if (typeof node["#text"] === "string") {
    return node["#text"].trim().length > 0;
  }
  if (typeof node["#comment"] === "string") {
    return false;
  }
  const cdata = cdataContent(node["#cdata"]);
  if (cdata !== undefined) {
    return cdata.trim().length > 0;
  }
  const element = elementView(node);
  return element === undefined || !element.name.startsWith("?");
}

function findChemDraftObjectTags(tree: OrderedXmlTree): Record<string, string> {
  const tags: Record<string, string> = {};
  for (const element of findElements(tree, "objecttag")) {
    const name = element.attributes.Name;
    if (!name?.startsWith(ChemDraftObjectTagPrefix)) {
      continue;
    }
    tags[name] = element.attributes.Value ?? textContent(element.children);
  }
  return tags;
}

function findElements(tree: OrderedXmlTree, name: string): XmlElementView[] {
  const matches: XmlElementView[] = [];
  for (const node of tree) {
    const element = elementView(node);
    if (!element) {
      continue;
    }
    if (element.name === name) {
      matches.push(element);
    }
    matches.push(...findElements(element.children, name));
  }
  return matches;
}

function isChemDraftObjectTag(element: XmlElementView): boolean {
  return element.name === "objecttag" && element.attributes.Name?.startsWith(ChemDraftObjectTagPrefix) === true;
}

// The native payload is megabytes of base64url on a large drawing, so both directions work on
// preallocated byte arrays. Growing a string one character at a time was most of a 5,000-molecule
// save, and pushing decoded bytes into a number[] was a third of reopening it. Node's Buffer would
// do this natively, but this code also runs in the WebView, where there is no Buffer.
const base64UrlEncodeCodes = Uint8Array.from(base64UrlAlphabet, (char) => char.charCodeAt(0));
const base64UrlDecodeTable = (() => {
  const table = new Int16Array(128).fill(-1);
  for (let index = 0; index < base64UrlAlphabet.length; index += 1) {
    table[base64UrlAlphabet.charCodeAt(index)] = index;
  }
  return table;
})();

// Unpadded base64url: a trailing group of one byte becomes two characters and a group of two
// becomes three, never "=" padding. Files already on disk were written that way, so the output
// must stay byte-identical to the character-by-character encoder this replaced.
export function encodeBase64UrlBytes(bytes: Uint8Array): string {
  const length = bytes.length;
  const remainder = length % 3;
  const wholeGroupsEnd = length - remainder;
  const out = new Uint8Array((wholeGroupsEnd / 3) * 4 + (remainder === 0 ? 0 : remainder + 1));
  let write = 0;
  for (let index = 0; index < wholeGroupsEnd; index += 3) {
    const triple = (bytes[index] << 16) | (bytes[index + 1] << 8) | bytes[index + 2];
    out[write] = base64UrlEncodeCodes[triple >> 18];
    out[write + 1] = base64UrlEncodeCodes[(triple >> 12) & 0x3f];
    out[write + 2] = base64UrlEncodeCodes[(triple >> 6) & 0x3f];
    out[write + 3] = base64UrlEncodeCodes[triple & 0x3f];
    write += 4;
  }
  if (remainder === 1) {
    const first = bytes[wholeGroupsEnd];
    out[write] = base64UrlEncodeCodes[first >> 2];
    out[write + 1] = base64UrlEncodeCodes[(first << 4) & 0x3f];
  } else if (remainder === 2) {
    const pair = (bytes[wholeGroupsEnd] << 8) | bytes[wholeGroupsEnd + 1];
    out[write] = base64UrlEncodeCodes[pair >> 10];
    out[write + 1] = base64UrlEncodeCodes[(pair >> 4) & 0x3f];
    out[write + 2] = base64UrlEncodeCodes[(pair << 2) & 0x3f];
  }
  // Every code is ASCII, so a UTF-8 decode is the identity and turns the whole array into a string
  // in one native call.
  return new TextDecoder().decode(out);
}

export function decodeBase64UrlBytes(value: string): Uint8Array {
  const length = value.length;
  const remainder = length % 4;
  // One leftover character cannot carry a whole byte, so no encoder produces it.
  if (remainder === 1) {
    throw new Error("Invalid base64url payload.");
  }
  const wholeGroupsEnd = length - remainder;
  const bytes = new Uint8Array((wholeGroupsEnd / 4) * 3 + (remainder === 0 ? 0 : remainder - 1));
  let write = 0;
  for (let index = 0; index < wholeGroupsEnd; index += 4) {
    const quad =
      (base64UrlSextet(value, index) << 18) |
      (base64UrlSextet(value, index + 1) << 12) |
      (base64UrlSextet(value, index + 2) << 6) |
      base64UrlSextet(value, index + 3);
    bytes[write] = quad >> 16;
    bytes[write + 1] = (quad >> 8) & 0xff;
    bytes[write + 2] = quad & 0xff;
    write += 3;
  }
  if (remainder >= 2) {
    const high = (base64UrlSextet(value, wholeGroupsEnd) << 6) | base64UrlSextet(value, wholeGroupsEnd + 1);
    if (remainder === 2) {
      bytes[write] = high >> 4;
    } else {
      const triple = (high << 6) | base64UrlSextet(value, wholeGroupsEnd + 2);
      bytes[write] = triple >> 10;
      bytes[write + 1] = (triple >> 2) & 0xff;
    }
  }
  return bytes;
}

function base64UrlSextet(value: string, index: number): number {
  const code = value.charCodeAt(index);
  const sextet = code < 128 ? base64UrlDecodeTable[code] : -1;
  if (sextet < 0) {
    throw new Error("Invalid base64url payload.");
  }
  return sextet;
}

function createIdAllocator(pageIndex: number, reservedIds: ReadonlySet<string> = new Set()): IdAllocator {
  let nextId = pageIndex * 10000 + 1;
  const claimed = new Set<string>();
  return {
    next() {
      while (reservedIds.has(String(nextId)) || claimed.has(String(nextId))) nextId += 1;
      const value = String(nextId);
      nextId += 1;
      claimed.add(value);
      return value;
    },
    sourceId(value) {
      if (!/^[\w.:-]+$/.test(value) || claimed.has(value)) return this.next();
      claimed.add(value);
      return value;
    }
  };
}

function idFor(ids: Map<string, string>, nativeId: string, allocator: IdAllocator): string {
  const existing = ids.get(nativeId);
  if (existing) {
    return existing;
  }
  const allocated = allocator.next();
  ids.set(nativeId, allocated);
  return allocated;
}

function bondRefKey(ref: BondRef): string {
  return `${ref.objectId}::${ref.bondId}`;
}

function bondRefFromKey(key: string): BondRef {
  const separatorIndex = key.indexOf("::");
  return {
    objectId: separatorIndex >= 0 ? key.slice(0, separatorIndex) : key,
    bondId: separatorIndex >= 0 ? key.slice(separatorIndex + 2) : ""
  };
}

function crossingPairKey(bonds: [BondRef, BondRef]): string {
  return canonicalBondRefs(bonds).map(bondRefKey).join("|");
}

function canonicalBondRefs(bonds: [BondRef, BondRef]): [BondRef, BondRef] {
  const [left, right] = bonds;
  return bondRefKey(left).localeCompare(bondRefKey(right)) <= 0 ? [left, right] : [right, left];
}

function sameBondRef(left: BondRef, right: BondRef): boolean {
  return left.objectId === right.objectId && left.bondId === right.bondId;
}

function splitCdxmlIdList(value: string | undefined): string[] {
  return value?.trim().split(/\s+/).filter((item) => item.length > 0) ?? [];
}

function cdxmlBondOrder(
  bond: MoleculeBond,
  molecule: MoleculeObject,
  warnings: CompatibilityConversionWarning[]
): string {
  const { order } = bond;
  const sourceObjectId = molecule.id;
  if (order === "single") {
    return "1";
  }
  if (order === "double") {
    return "2";
  }
  if (order === "triple") {
    return "3";
  }
  if (order === "aromatic") {
    warnings.push({
      code: "cdxml.aromatic_bond_approximation",
      message: "Native aromatic/delocalised bond order was preserved as CDXML Order=\"1.5\". This does not establish ring aromaticity or choose a Kekule structure.",
      sourceObjectId,
      bondIds: [bond.id]
    });
    return "1.5";
  }
  // Keep unsupported source values through the visible layer too. The native enum deliberately
  // says only `unknown`; it cannot encode a partial, query or future CDXML order's exact spelling.
  // Only consult this payload while the bond is still unknown, and never restore a known order
  // from malformed/stale metadata. Explicit chemical edits always take precedence.
  const preservedOrders = molecule.compatibility?.unknown.cdxmlUnknownBondOrdersByBondId;
  const preserved = isRecord(preservedOrders) ? preservedOrders[bond.id] : undefined;
  const value = typeof preserved === "string" && nativeBondOrderFromCdxml(preserved) === "unknown"
    ? preserved : "any";
  warnings.push({
    code: "cdxml.unknown_bond_order",
    message: `Native unknown bond order was exported as CDXML Order="${value}"; its chemical order remains unknown.`,
    sourceObjectId,
    bondIds: [bond.id]
  });
  return value;
}

function isCdxmlDativeOrder(order: string | undefined): boolean {
  return order?.trim().toLowerCase() === "dative";
}

function moleculeBondOrderFromCdxml(
  order: string | undefined,
  warnings: CompatibilityConversionWarning[],
  sourceObjectId: string,
  bondId: string,
  sourceFormat: "CDXML" | "CDX"
): MoleculeBond["order"] {
  const nativeOrder = nativeBondOrderFromCdxml(order);
  if (nativeOrder === "aromatic") {
    warnings.push({
      code: "cdxml.aromatic_bond_import_approximation",
      message: `${sourceFormat} aromatic/delocalised order was preserved as native aromatic, including outside rings; no ring aromaticity or Kekule structure was inferred.`,
      sourceObjectId,
      bondIds: [bondId]
    });
  } else if (nativeOrder === "unknown") {
    warnings.push({
      code: "cdxml.bond_order_import_unsupported",
      message: `Unsupported ${sourceFormat} bond order "${order}" was imported as unknown; the original order value is preserved for ${sourceFormat} export.`,
      sourceObjectId,
      bondIds: [bondId]
    });
  }
  return nativeOrder;
}

function nativeBondOrderFromCdxml(order: string | undefined): MoleculeBond["order"] {
  if (order === "1" || order === undefined) {
    return "single";
  }
  if (order === "2") {
    return "double";
  }
  if (order === "3") {
    return "triple";
  }
  if (isCdxmlDativeOrder(order)) {
    // A dative bond is native: a single bond drawn dashed (`isDativeBond`). The dashed style is
    // applied by the caller, after the bond's own Display, so the pair always reads back as dative.
    return "single";
  }
  if (order === "1.5" || order?.toLowerCase() === "aromatic") {
    return "aromatic";
  }
  return "unknown";
}

// ChemDraw encodes wedge/hash stereo on <b> via Display. The "Begin" variants put the
// narrow (stereocenter) end at B; the "End" variants put it at E. ChemDraft keeps the
// narrow end at fromAtomId, so the "End" variants import with B/E swapped. Older and
// alternate visible styles such as Hash, Dash, and Bold map into ChemDraft's native
// display styles without warning.
const cdxmlBondDisplays: Record<string, { bondStyle: BondDisplayStyle; narrowAtEnd: boolean }> = {
  Wavy: { bondStyle: "wavy", narrowAtEnd: false },
  Bold: { bondStyle: "bold", narrowAtEnd: false },
  Dash: { bondStyle: "dashed", narrowAtEnd: false },
  Hash: { bondStyle: "hashed", narrowAtEnd: false },
  WedgeBegin: { bondStyle: "wedge", narrowAtEnd: false },
  WedgeEnd: { bondStyle: "wedge", narrowAtEnd: true },
  WedgedHashBegin: { bondStyle: "hashed", narrowAtEnd: false },
  WedgedHashEnd: { bondStyle: "hashed", narrowAtEnd: true }
};

const cdxmlBeginDisplayByBondStyle = {
  wavy: "Wavy",
  bold: "Bold",
  dashed: "Dash",
  wedge: "WedgeBegin",
  hashed: "WedgedHashBegin"
} as const;

function cdxmlBondDisplay(
  display: string | undefined,
  order: string | undefined
): { bondStyle: BondDisplayStyle; narrowAtEnd: boolean } | undefined {
  // Wavy on a single bond means explicitly unknown stereo at B (native fromAtomId).
  // Other orders, including Wavy double bonds, retain their unsupported-display behavior.
  if (display === "Wavy" && order !== "1" && order !== undefined) {
    return undefined;
  }
  return display ? cdxmlBondDisplays[display] : undefined;
}

function cdxmlBondDisplayForBondStyle(display: MoleculeBond["display"]): string | undefined {
  const bondStyle = display?.bondStyle;
  if (!bondStyle || bondStyle === "dashed-second-line") {
    return undefined;
  }
  return cdxmlBeginDisplayByBondStyle[bondStyle];
}

/**
 * A double bond's second line drawn dashed (`Display2="Dash"`): with a solid first line (no Display, or
 * Display="Solid") it is the one-line-dashed style; with a dashed first line both lines are dashed. Any other
 * combination is not read here and is warned about by the caller.
 */
function cdxmlDoubleBondSecondLineStyle(attributes: Record<string, string | undefined>): BondDisplayStyle | undefined {
  if (attributes.Display2 !== "Dash") return undefined;
  if (attributes.Display === undefined || attributes.Display === "Solid") return "dashed-second-line";
  return attributes.Display === "Dash" ? "dashed" : undefined;
}

/**
 * An ordinary atom's NumHydrogens, by the owner's ruling for 1.2.3: where it disagrees with the
 * count ChemDraft derives from the atom's bonds, charge and radicals — layout-engine's
 * `atomDerivedHydrogenCount`, the one copy of that calculation, which the drawn label, the formula
 * and `nativeAtomValidationState` share (AGENTS.md §9) — it is kept exactly as written
 * (`hydrogenCount`), counted as a typed label spelling it would be (chem-core's
 * `atomStatedHydrogenCount`), the atom is badged, and one warning per fragment names each such atom
 * and both counts (AGENTS.md §7). A count that agrees is not stored: the atom already counts it.
 *
 * A carbon bonded only datively is no exception: its label draws no H, but its formula counts the
 * derived ones, so a count that differs is kept and shown as a typed "C" … "CH4" would be. A
 * hydrogen atom (H, D or T) keeps a stated 0, which is what a typed H, D or T label means (it agrees:
 * a hydrogen atom derives no hydrogen, a lone one being one atom, a radical, owner decision
 * 2026-11-23). Any other count on a hydrogen atom cannot be kept, since no typed label draws a
 * hydrogen atom carrying hydrogens of its own: it is not stored, and a second warning says so. An atom whose label is not an element (an unknown atom, a generic label)
 * keeps what the file states, for the file's sake; on a label naming no element (the unknown atom
 * "*", a generic label such as A or R1) or an abbreviation (OMe, Ph) nothing counts it, so a count
 * other than 0 is reported and badged (`notCountedStatedHydrogens`).
 * Mutates `candidates`; returns the warnings.
 */
function keepStatedHydrogens(
  candidates: readonly MoleculeAtom[],
  atoms: readonly MoleculeAtom[],
  bonds: readonly MoleculeBond[],
  statedHydrogensByAtomId: ReadonlyMap<string, number>,
  cdxmlIdByAtomId: ReadonlyMap<string, string>,
  sourceFormat: string,
  objectId: string
): CompatibilityConversionWarning[] {
  if (candidates.length === 0) return [];
  const resolution = nativeBondOrderResolution(atoms, bonds);
  // Every count is derived before any is stored: a stored count is part of the resolution's key.
  const decisions = candidates.map((atom) => {
    const stated = statedHydrogensByAtomId.get(atom.id)!;
    const element = nativeElementFromAtomLabel(atom.element);
    const derived = element ? atomDerivedHydrogenCount(atom, bonds, atoms, resolution) : undefined;
    return { atom, element, stated, derived };
  });
  type Named = { atomId: string; label: string; stated: number };
  const mismatches: (Named & { derived: number })[] = [];
  const notKept: Named[] = [];
  for (const { atom, element, stated, derived } of decisions) {
    const hydrogenAtom = atom.element === "H" || atom.element === "D" || atom.element === "T";
    const label = `atom ${cdxmlIdByAtomId.get(atom.id) ?? atom.id} (${element ?? atom.element})`;
    if (derived === stated && !(hydrogenAtom && stated === 0)) continue;
    if (hydrogenAtom && stated !== 0) {
      notKept.push({ atomId: atom.id, label, stated });
      continue;
    }
    atom.hydrogenCount = stated;
    if (!element || derived === undefined || derived === stated) continue;
    mismatches.push({ atomId: atom.id, label, stated, derived });
  }
  const hydrogens = (count: number) => `${count} hydrogen${count === 1 ? "" : "s"}`;
  const warnings: CompatibilityConversionWarning[] = [];
  if (mismatches.length > 0) {
    const [only] = mismatches;
    warnings.push({
      code: "cdxml.atom_hydrogen_count_kept",
      message: mismatches.length === 1
        ? `${sourceFormat} import: ${only!.label} states ${hydrogens(only!.stated)}; ChemDraft derives ${only!.derived}. The stated count is kept, and the atom is flagged.`
        : `${sourceFormat} import: ${mismatches.length} atoms state hydrogen counts ChemDraft derives differently: ` +
          `${mismatches.map((item) => `${item.label} states ${item.stated}, derives ${item.derived}`).join("; ")}. ` +
          "The stated counts are kept, and the atoms are flagged.",
      sourceObjectId: objectId,
      atomIds: mismatches.map((item) => item.atomId)
    });
  }
  if (notKept.length > 0) {
    const [only] = notKept;
    warnings.push({
      code: "cdxml.atom_hydrogen_count_not_kept",
      message: notKept.length === 1
        ? `${sourceFormat} import: ${only!.label} states ${hydrogens(only!.stated)}, which a hydrogen atom cannot carry: ` +
          "only 0 can be kept, as a typed H, D or T label means. The stated count was not kept."
        : `${sourceFormat} import: ${notKept.length} hydrogen atoms state hydrogen counts a hydrogen atom cannot carry: ` +
          `${notKept.map((item) => `${item.label} states ${item.stated}`).join("; ")}. ` +
          "Only 0 can be kept, as a typed H, D or T label means. The stated counts were not kept.",
      sourceObjectId: objectId,
      atomIds: notKept.map((item) => item.atomId)
    });
  }
  return warnings;
}

/**
 * One warning per fragment naming each atom that now stores a hydrogen count nothing counts
 * (chem-core `atomIgnoresStatedHydrogenCount`, the rule the atom validator, the native open report
 * and the plugin host share). In practice that is a label naming no element stating a count other
 * than 0: an unknown atom "*" (an Element naming nothing, an unlabeled nickname node, a "*" generic
 * label) or another generic label (A, Q, M, X, an R-group such as R1). Its label draws none, the
 * formula counts none, the molfile writes a placeholder with no valence and RDKit gives a
 * placeholder no hydrogens, so its SMILES is the same whatever the file states. An abbreviation
 * (OMe, Ph, CF3, as the label grammar reads it) is reported too: its hydrogens come from what it
 * stands for, never from a count stated on the atom. The count is kept for the
 * file's round trip (CDXML and CDX write it back), the atom is badged, and this says it is not
 * counted, in chem-core's `statedHydrogenCountNotCountedText` wording (AGENTS.md §7). A stated 0 is
 * what such an atom counts anyway, and is not reported. A hydrogen atom's count other than 0 is not
 * kept on an ordinary atom (`keepStatedHydrogens` reports it); one a literal label kept is named here.
 * `bonds` are the fragment's kept bonds: a typed "Ac", "Pr" or "Ts" on a bond is the group the label
 * grammar reads (acetyl, n-propyl, tosyl), an abbreviation, so a count it states is named too.
 */
function notCountedStatedHydrogens(
  atoms: readonly MoleculeAtom[],
  bonds: readonly MoleculeBond[],
  cdxmlIdByAtomId: ReadonlyMap<string, string>,
  sourceFormat: string,
  objectId: string
): CompatibilityConversionWarning[] {
  const notCounted = atoms.filter((atom) => atomIgnoresStatedHydrogenCount(atom, bonds));
  if (notCounted.length === 0) return [];
  return [{
    code: "cdxml.atom_hydrogen_count_not_counted",
    message: `${sourceFormat} import: ${statedHydrogenCountNotCountedText(notCounted, (atom) => cdxmlIdByAtomId.get(atom.id) ?? atom.id, bonds)}`,
    sourceObjectId: objectId,
    atomIds: notCounted.map((atom) => atom.id)
  }];
}

function cdxmlAtomStereoAssignment(value: string | undefined): "R" | "S" | undefined {
  const normalized = value?.trim().toUpperCase();
  return normalized === "R" || normalized === "S" ? normalized : undefined;
}

function atomicNumberForElement(element: string): number | undefined {
  return atomicNumberForElementSymbol(element);
}

/** Only ChemDraft's own codec-v1 files carry a y-first visible layer; every other producer (and our
 *  own v2 output) writes spec order and needs no correction. Keyed off the codec tag rather than
 *  CreationProgram so a foreign file can never be transposed by accident. */
function importTransformForTree(tree: OrderedXmlTree): CdxmlImportTransform {
  const tags = findChemDraftObjectTags(tree);
  return tags[ChemDraftObjectTags.codecVersion] === CdxmlEnvelopeCodecVersionV1
    ? "transpose-legacy-v1"
    : "none";
}

function importCdxmlColorTable(tree: OrderedXmlTree, sourceFormat: string, warnings: CompatibilityConversionWarning[]): CdxmlColorTable {
  const colorByIndex = new Map<number, string>([
    [0, "#000000"],
    [1, "#ffffff"]
  ]);
  const colorElements = childElements(findElements(tree, "colortable")[0] ?? { name: "colortable", attributes: {}, children: [] }, "color");
  if (colorElements.length > cdxmlLimits.colorTable) {
    warnings.push(warning("cdxml.color_table_truncated", `${sourceFormat} import: the color table lists ${colorElements.length} colors, ` +
      `more than the ${cdxmlLimits.colorTable} supported (color indices are 16-bit); only the first ${cdxmlLimits.colorTable} were imported, ` +
      "and an object colored by a later index takes the default or inherited color."));
  }
  const colors = colorElements.length > 0
    ? colorElements.slice(0, cdxmlLimits.colorTable).map((element) => rgbToHexColor(
        colorComponentFromCdxml(element.attributes.r),
        colorComponentFromCdxml(element.attributes.g),
        colorComponentFromCdxml(element.attributes.b)
      ))
    : [...standardCdxmlColorTable];
  colors.forEach((color, index) => {
    colorByIndex.set(index + 2, color);
  });
  return { colorByIndex, warnings, copies: { entries: 0 } };
}

// The color table an imported text or graphic stores: the whole table (one shared record) for the
// first object and while the document's copy budget lasts, then only the colors this element's own
// attributes (and its runs' attributes) refer to. See cdxmlLimits.objectColorTableCopies.
function objectCdxmlColorTable(element: XmlElementView, colorTable: CdxmlColorTable): Readonly<Record<string, string>> {
  const copies = colorTable.copies ??= { entries: 0 };
  const size = colorTable.colorByIndex.size;
  if (!copies.entries || copies.entries + size <= cdxmlLimits.objectColorTableCopies) {
    copies.entries += size;
    return copies.shared ??= Object.fromEntries(colorTable.colorByIndex);
  }
  const own: Record<string, string> = {};
  const visit = (view: XmlElementView) => {
    for (const [name, value] of Object.entries(view.attributes)) {
      if (!/color$/i.test(name) || !/^\d+$/.test(value.trim())) continue;
      const index = Number(value);
      const color = colorTable.colorByIndex.get(index);
      if (color !== undefined) own[index] = color;
    }
    for (const child of view.children) {
      const childView = elementView(child);
      if (childView) visit(childView);
    }
  };
  visit(element);
  copies.entries += Object.keys(own).length;
  copies.partial = true;
  return own;
}

/**
 * Past the copy budget, later objects store only the colors they use, so deleting the objects that
 * hold whole copies would drop the palette's unused entries on the next save. Then (and only then:
 * an ordinary document's state is unchanged) the first page stores ONE whole copy of the source
 * table (cdxmlColorTable, at most 65,536 entries, ~1.2 MB of JSON once), which export merges before
 * the objects' tables, and every page records the source table's size (cdxmlColorTableSize), so a
 * save after that page is deleted can name the entries it no longer has instead of dropping them
 * silently.
 */
function attachDocumentColorTable(pages: DocumentPage[], colorTable: CdxmlColorTable): void {
  const copies = colorTable.copies;
  if (!copies?.partial || !pages.length) return;
  const whole = copies.shared ??= Object.fromEntries(colorTable.colorByIndex);
  const size = [...colorTable.colorByIndex.keys()].filter(index => index >= 2).length;
  pages.forEach((page, pageIndex) => {
    const unknown = page.compatibility?.unknown;
    if (!unknown) return;
    unknown.cdxmlColorTableSize = size;
    if (pageIndex === 0) unknown.cdxmlColorTable = whole;
  });
}

function colorForCdxmlIndex(value: string | undefined, colorTable: CdxmlColorTable): string | undefined {
  if (value === undefined) return undefined;
  const index = /^\d+$/.test(value.trim()) ? Number(value) : NaN;
  const color = colorTable.colorByIndex.get(index);
  if (color === undefined) {
    colorTable.warnings.push(warning("cdxml.color_index_invalid", `CDXML color index "${value}" is invalid or outside the color table; the default or inherited color was used.`));
  }
  return color;
}

function colorComponentFromCdxml(value: string | undefined): number {
  const parsed = parseNumber(value) ?? 0;
  return Math.max(0, Math.min(255, Math.round(parsed * 255)));
}

function rgbToHexColor(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((component) => component.toString(16).padStart(2, "0")).join("")}`;
}

function hexToRgb(value: string): { r: number; g: number; b: number } | undefined {
  const match = /^#?([0-9a-f]{6})$/i.exec(value.trim());
  if (!match) {
    return undefined;
  }
  const hex = match[1];
  return {
    r: Number.parseInt(hex.slice(0, 2), 16),
    g: Number.parseInt(hex.slice(2, 4), 16),
    b: Number.parseInt(hex.slice(4, 6), 16)
  };
}

function formatColorComponent(value: number): string {
  return formatNumber(Math.max(0, Math.min(255, value)) / 255);
}

function formatXyPoint(point: Point): string {
  return `${formatNumber(cssPxToCdxml(point.x))} ${formatNumber(cssPxToCdxml(point.y))} 0`;
}

function parseCdxmlXyPoint(point: string | undefined): Point | undefined {
  if (!point) {
    return undefined;
  }
  const [x, y] = point.trim().split(/\s+/).map(Number);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return undefined;
  }
  return {
    x: cdxmlToCssPx(x),
    y: cdxmlToCssPx(y)
  };
}

/** Exactly `count` finite numbers, else undefined: a trailing token (`"40 38 80 52 NaN"`) makes the value malformed. */
function exactFiniteNumbers(value: string | undefined, count: number): number[] | undefined {
  const tokens = value?.trim().split(/\s+/);
  const numbers = tokens?.length === count ? tokens.map(Number) : undefined;
  return numbers?.every(Number.isFinite) ? numbers : undefined;
}

/** A caption's p: exactly "x y", both finite. The lenient reader also serves Point3D attributes. */
function parseCaptionPoint(point: string | undefined): Point | undefined {
  return exactFiniteNumbers(point, 2) ? parseCdxmlXyPoint(point) : undefined;
}

/** A caption's BoundingBox: exactly "left top right bottom", all finite. */
function parseCaptionBoundingBox(box: string | undefined): { x: number; y: number; width: number; height: number } | undefined {
  return exactFiniteNumbers(box, 4) ? parseCdxmlXyBoundingBox(box) : undefined;
}

/** A coordinate attribute anywhere in the tree that is not a whole number of finite pairs (or triples),
 *  or a caption p or BoundingBox without exactly its 2 or 4 finite numbers. */
function hasMalformedCaptionCoordinates(tree: OrderedXmlTree): boolean {
  return tree.some(node => {
    const element = elementView(node);
    if (!element) return false;
    return Object.entries(element.attributes).some(([name, text]) => {
      if (element.name === "t" && name === "p") return !parseCaptionPoint(text);
      if (element.name === "t" && name === "BoundingBox") return !parseCaptionBoundingBox(text);
      const values = text.trim().split(/\s+/).map(Number);
      const stride = visibleCoordinateStride(name, values.length);
      if (!stride) return false;
      return values.length % stride !== 0 || values.some(value => !Number.isFinite(value));
    }) || hasMalformedCaptionCoordinates(element.children);
  });
}

/** Spec-order 2D position: "x y", falling back to the origin when absent or malformed. */
function parseCdxmlPoint(point: string | undefined): Point {
  return parseCdxmlXyPoint(point) ?? { x: 0, y: 0 };
}


function formatXyBoundingBox(points: readonly Point[]): string {
  const bounds = boundsForPoints(points);
  return [
    formatNumber(cssPxToCdxml(bounds.x)),
    formatNumber(cssPxToCdxml(bounds.y)),
    formatNumber(cssPxToCdxml(bounds.x + bounds.width)),
    formatNumber(cssPxToCdxml(bounds.y + bounds.height))
  ].join(" ");
}

/** CDXRectangle is "left top right bottom". */
function formatBoundingBox(object: { x: number; y: number; width: number; height: number }): string {
  return `${formatNumber(cssPxToCdxml(object.x))} ${formatNumber(cssPxToCdxml(object.y))} ${formatNumber(cssPxToCdxml(object.x + object.width))} ${formatNumber(cssPxToCdxml(object.y + object.height))}`;
}

function formatLineBoundingBox(start: Point, end: Point): string {
  return `${formatNumber(cssPxToCdxml(Math.min(start.x, end.x)))} ${formatNumber(cssPxToCdxml(Math.min(start.y, end.y)))} ${formatNumber(cssPxToCdxml(Math.max(start.x, end.x)))} ${formatNumber(cssPxToCdxml(Math.max(start.y, end.y)))}`;
}

/** Spec-order rectangle: "left top right bottom", falling back to a 1x1 frame at the origin when
 *  the attribute is absent or malformed. One reader, so a corner-reversed box normalizes the same
 *  way everywhere. */
function parseBoundingBox(box: string | undefined): { x: number; y: number; width: number; height: number } {
  return parseCdxmlXyBoundingBox(box) ?? { x: 0, y: 0, width: 1, height: 1 };
}

function parseCdxmlXyBoundingBox(box: string | undefined): { x: number; y: number; width: number; height: number } | undefined {
  if (!box) {
    return undefined;
  }
  const [x1, y1, x2, y2] = box.trim().split(/\s+/).map(Number);
  if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) {
    return undefined;
  }
  const left = Math.min(x1, x2);
  const top = Math.min(y1, y2);
  const right = Math.max(x1, x2);
  const bottom = Math.max(y1, y2);
  return {
    x: cdxmlToCssPx(left),
    y: cdxmlToCssPx(top),
    width: Math.max(1, cdxmlToCssPx(right - left)),
    height: Math.max(1, cdxmlToCssPx(bottom - top))
  };
}

function boundsForAtoms(atoms: readonly MoleculeAtom[]): { x: number; y: number; width: number; height: number } {
  const xs = atoms.map((atom) => atom.x);
  const ys = atoms.map((atom) => atom.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const maxX = Math.max(...xs);
  const maxY = Math.max(...ys);
  return {
    x: minX - 8,
    y: minY - 8,
    width: Math.max(16, maxX - minX + 16),
    height: Math.max(16, maxY - minY + 16)
  };
}

function boundsForDocumentObjects(objects: readonly DocumentObject[]): { x: number; y: number; width: number; height: number } {
  return boundsForPoints(objects.flatMap((object) => [
    { x: object.x, y: object.y },
    { x: object.x + object.width, y: object.y + object.height }
  ]));
}

function boundsForPoints(points: readonly Point[]): { x: number; y: number; width: number; height: number } {
  // Imported curves can contain enough nodes to overflow the argument stack of Math.min(...xs).
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY)
  };
}

function resolveAnchorPoint(anchor: Anchor, objectsById: ReadonlyMap<string, DocumentObject>): Point | undefined {
  if (anchor.kind === "point" && anchor.point) {
    return anchor.point;
  }
  if (anchor.objectId) {
    const object = objectsById.get(anchor.objectId);
    if (object) {
      return { x: object.x + object.width / 2, y: object.y + object.height / 2 };
    }
  }
  return undefined;
}

/**
 * CDXML `ArrowType` spellings, which are what other programs actually write and read.
 *
 * Earlier ChemDraft builds emitted the internal lowercase kind names instead, so those are still
 * accepted on import — otherwise documents this app itself wrote would come back as `unknown`.
 */
const cdxmlArrowTypeByKind: Readonly<Record<Exclude<ArrowObject["arrowKind"], "unknown">, string>> = {
  forward: "FullHead",
  resonance: "Resonance",
  equilibrium: "Equilibrium",
  retrosynthesis: "RetroSynthetic"
};

const arrowKindByCdxmlArrowType: ReadonlyMap<string, ArrowObject["arrowKind"]> = new Map([
  // Real CDXML spellings.
  ["fullhead", "forward"],
  ["hollow", "forward"],
  // "halfhead" is absent on purpose: a half-headed arrow is one-electron chemistry and is
  // intercepted before this lookup (see importHalfHeadArrowAsFishhook). Mapping it to "forward"
  // here is what used to launder it into a two-electron reaction arrow.
  ["resonance", "resonance"],
  ["equilibrium", "equilibrium"],
  ["retrosynthetic", "retrosynthesis"],
  // Legacy ChemDraft output.
  ["forward", "forward"],
  ["retrosynthesis", "retrosynthesis"]
] as const);

/** The CDXML spelling for a kind, or `undefined` for `"unknown"` — which has no honest spelling. */
export function cdxmlArrowTypeForKind(arrowKind: ArrowObject["arrowKind"]): string | undefined {
  return arrowKind === "unknown" ? undefined : cdxmlArrowTypeByKind[arrowKind];
}

function arrowKindFromCdxml(value: string): ArrowObject["arrowKind"] {
  return arrowKindByCdxmlArrowType.get(value.trim().toLowerCase()) ?? "unknown";
}

function graphicKindFromCdxml(value: string | undefined): GraphicObject["graphicKind"] {
  if (value === "line" || value === "rect" || value === "ellipse" || value === "path" || value === "image") {
    return value;
  }
  if (value === "Line") {
    return "line";
  }
  if (value === "Rectangle") {
    return "rect";
  }
  if (value === "Oval") {
    return "ellipse";
  }
  if (value === "Arc") {
    return "path";
  }
  return "unknown";
}

function parseInteger(value: string | undefined): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : undefined;
}

function parseNumber(value: string | undefined): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

// One scan decides whether escaping is needed at all, and a value with nothing to escape is
// returned untouched rather than copied by each replace pass. Most values need none, including the
// base64url payload, whose alphabet has no XML-special characters.
const XML_TEXT_SPECIAL = /[&<>\r]/;
const XML_ATTRIBUTE_SPECIAL = /[&<>"'\r\n\t]/;

function escapeXmlText(value: string): string {
  if (!XML_TEXT_SPECIAL.test(value)) {
    return value;
  }
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\r/g, "&#13;");
}

function escapeXmlAttribute(value: string): string {
  if (!XML_ATTRIBUTE_SPECIAL.test(value)) {
    return value;
  }
  return escapeXmlText(value)
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    .replace(/\t/g, "&#9;")
    .replace(/\n/g, "&#10;");
}

function indent(value: string, spaces: number): string {
  // Only indent the structural boundary before this serialized object. Its internal
  // newlines may be visible text, including styled conditions and atom labels.
  return `${" ".repeat(spaces)}${value}`;
}

function warning(code: string, message: string): CompatibilityConversionWarning {
  return { code, message };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
