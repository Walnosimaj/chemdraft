import { z } from "zod";
import { ChemDraftDocumentSchema, type ChemDraftDocument } from "./schemas";
import { normalizeBracketPairs } from "./brackets";
import { nativeSchemaInventory, NativeDocumentBaselineAppVersion, NativeDocumentFeatureVersions, NativeDocumentForwardReadVersion, NativeDocumentFormatVersion } from "./documentFeatures";
import { NativeFieldPatternSchema, nativeFieldPatternMatches, nativeFieldPatternsOverlap, nativeFieldPatternValues } from "./nativeFieldPatterns";
import { DefaultNativeDrawingStyle, NativeStylePresets, isCdxmlImportedStylePresetId } from "./styles";
import {
  compareNativeVersions, isNativeRecord, NativeVersionSchema, ownNativeValue,
  setNativeValue, stableExtensionPath, type NativeExtension
} from "./nativeCompatibilityState";
import { describeRenumberedId, duplicateObjectIdsMessage, renumberDuplicatePageObjectIds } from "./objectIds";

export type NativeDocumentWarningCode =
  | "NATIVE_UNKNOWN_FIELD_PRESERVED"
  | "NATIVE_BOND_STYLE_FALLBACK"
  | "NATIVE_STYLE_PRESET_FALLBACK"
  | "NATIVE_CHEMISTRY_ENUM_FALLBACK"
  | "NATIVE_BRACKET_USAGE_PRESERVED"
  | "NATIVE_VISUAL_ENUM_FALLBACK"
  | "NATIVE_DUPLICATE_OBJECT_IDS_RENUMBERED";

export interface NativeDocumentReadWarning {
  code: NativeDocumentWarningCode;
  path: (string | number)[];
  originalValue: unknown;
  message: string;
}

export interface NativeDocumentReadResult {
  document: ChemDraftDocument;
  warnings: NativeDocumentReadWarning[];
  /** Absent on legacy files; the schema string still identifies the v1 object model. */
  formatVersion: string | undefined;
  /** Effective minimum; legacy files default to the released v1.1.1 baseline. */
  minAppVersion: string;
}

export class NativeDocumentReadError extends Error {
  constructor(
    public readonly code: "NATIVE_INVALID_DOCUMENT" | "NATIVE_UNSUPPORTED_CHEMISTRY" | "NATIVE_UNSUPPORTED_VALUE",
    public readonly path: (string | number)[],
    public readonly originalValue: unknown,
    detail: string
  ) {
    super(`Unsupported or invalid ChemDraft document: ${path.join(".") || "<root>"}: ${detail}`);
    this.name = "NativeDocumentReadError";
  }
}

/**
 * Forward reader for an already-decoded native file. Strict parsing and patch validation remain
 * strict. Legacy classifiers still degrade in every file, as in the released reader.
 * Other forward handling requires a newer writer contract or minimum app.
 * Legacy migrations are supplied by document.ts to avoid a reader/migration import cycle.
 */
export function readNativeDocument(
  candidate: unknown,
  migrateLegacy: (candidate: unknown) => ChemDraftDocument
): NativeDocumentReadResult {
  const formatVersion = fileVersion(candidate, "formatVersion");
  const minAppVersion = fileVersion(candidate, "minAppVersion") ?? NativeDocumentBaselineAppVersion;
  const { patterns: ignorableFields, droppedUnused } = fileIgnorableFields(candidate);
  const newer = (formatVersion !== undefined && compareNativeVersions(formatVersion, NativeDocumentFormatVersion) > 0)
    || compareNativeVersions(minAppVersion, NativeDocumentForwardReadVersion) > 0;

  if (!newer) {
    // This field is internal state, never a file capability. Do not accept a forged sidecar.
    if (ownNativeValue(ownNativeValue(candidate, "compatibility"), "nativeExtensions") !== undefined) {
      throw new NativeDocumentReadError("NATIVE_INVALID_DOCUMENT", ["compatibility", "nativeExtensions"], undefined,
        "nativeExtensions is reserved for in-memory read state.");
    }
  }

  // JSON cloning both detaches untrusted objects and gives preservation exactly JSON semantics.
  const working = JSON.parse(JSON.stringify(candidate, (_key, value: unknown) => {
    // JSON.parse can produce Infinity for an overflowing exponent. Never silently turn that into
    // null while cloning opaque future data for preservation.
    if (typeof value === "number" && !Number.isFinite(value)) {
      throw new NativeDocumentReadError("NATIVE_INVALID_DOCUMENT", [], value, "Native JSON numbers must be finite.");
    }
    return value;
  })) as unknown;
  // An unused declaration the 1.2.4 reader accepted is dropped, so the document never carries it.
  if (droppedUnused && isNativeRecord(working)) {
    if (ignorableFields.length) setNativeValue(working, "ignorableFields", ignorableFields);
    else delete working.ignorableFields;
  }
  const warnings: NativeDocumentReadWarning[] = [];
  const extensions: NativeExtension[] = [];

  // The schema has no id-uniqueness rule, so a hand-made or third-party file can hold two objects
  // with one id on a page, or two atoms (or bonds) with one id in a molecule, which no write can then
  // address safely. Renumber the later copies before anything else reads the ids (bracket pairing,
  // preserved-extension paths). Ids only, never chemistry.
  const renumbered = renumberDuplicatePageObjectIds(working);
  if (renumbered.length) {
    const message = duplicateObjectIdsMessage(renumbered);
    console.warn("Native document open: renumbered duplicate same-page object ids and repeated atom/bond ids", message,
      renumbered.map(describeRenumberedId).join("; "));
    warnings.push({ code: "NATIVE_DUPLICATE_OBJECT_IDS_RENUMBERED", path: ["pages"], originalValue: renumbered, message });
  }

  const preserve = (
    path: (string | number)[],
    kind: NativeExtension["kind"],
    code: NativeDocumentWarningCode,
    originalValue: unknown,
    fallbackValue?: unknown,
    warning?: { path: (string | number)[]; originalValue: unknown }
  ) => {
    // Resolve identities and fingerprint arrays only after known fields/defaults are normalized.
    extensions.push({ path, kind, originalValue,
      ...(fallbackValue !== undefined ? { fallbackValue } : {}) });
    const warningPath = warning?.path ?? path;
    const warningOriginal = warning ? warning.originalValue : originalValue;
    warnings.push({ code, path: warningPath, originalValue: warningOriginal,
      message: code === "NATIVE_BRACKET_USAGE_PRESERVED"
        ? `Unknown bracket usage ${JSON.stringify(warningOriginal)} in object ${String(ownNativeValue(valueAtPath(working, path.slice(0, 4)), "id"))} was kept as-is; ChemDraft does not interpret it.`
        : kind === "field" ? `Preserved unrecognized field ${path.join(".")}.`
        : `Unsupported value ${JSON.stringify(warningOriginal)} at ${warningPath.join(".")}; using ${JSON.stringify(fallbackValue) ?? "the default"}.` });
  };

  // A future writer might happen to use our internal key. Preserve it as file data, never execute it.
  const compatibility = ownNativeValue(working, "compatibility");
  if (isNativeRecord(compatibility) && Object.hasOwn(compatibility, "nativeExtensions")) {
    preserve(["compatibility", "nativeExtensions"], "field", "NATIVE_UNKNOWN_FIELD_PRESERVED", compatibility.nativeExtensions);
    delete compatibility.nativeExtensions;
  }

  if (newer) normalizeStylePresetIds(working, preserve);
  const finish = (document: ChemDraftDocument): NativeDocumentReadResult => {
    preserveOmittedJsonKeys(working, document, [], preserve);
    // Orphan cleanup removes the active usage marker along with the pair's known semantics.
    // Keep an unrecognized source usage even in that case; it remains uninterpreted file data.
    for (const extension of extensions) {
      const path = extension.path as (string | number)[];
      if (isBracketUsagePath(working, path) && valueAtPath(document, path) === undefined) {
        delete extension.fallbackValue;
      }
    }
    if (extensions.length) document.compatibility.nativeExtensions = extensions.map((extension) => ({
      ...extension, path: stableExtensionPath(document, extension.path as (string | number)[])
    }));
    return { document, warnings, formatVersion, minAppVersion };
  };
  while (true) {
    const parsed = ChemDraftDocumentSchema.safeParse(working);
    if (parsed.success) {
      // Zod deliberately omits __proto__ record keys. Keep them as inert file data, just like
      // unknown strict-object keys, rather than installing them on the active metadata object.
      return finish(normalizeBracketPairs(parsed.data));
    }
    let changed = false;
    for (const issue of parsed.error.issues) {
      if (issue.code === z.ZodIssueCode.unrecognized_keys) {
        const parent = valueAtPath(working, issue.path);
        if (!isNativeRecord(parent)) continue;
        for (const key of issue.keys) {
          if (!Object.hasOwn(parent, key)) continue;
          const path = [...issue.path, key];
          const ignorable = newer && ignorableFields.some((pattern) => nativeFieldPatternMatches(working, path, pattern));
          if (!ignorable && isUnknownAtomKind(path)) {
            throw new NativeDocumentReadError("NATIVE_UNSUPPORTED_CHEMISTRY", path, parent[key],
              `Unsupported atom kind ${JSON.stringify(parent[key])}; chemical identity cannot be preserved.`);
          }
          if (!ignorable && isUnknownChemicalField(working, path)) {
            throw new NativeDocumentReadError("NATIVE_UNSUPPORTED_CHEMISTRY", path, parent[key],
              `Unsupported chemistry field "${key}" with value ${JSON.stringify(parent[key])}; it is not declared in ignorableFields, so chemical identity cannot be preserved. The file may have been saved by a newer version of ChemDraft.`);
          }
          if (!newer) continue; // Keep main's existing legacy migration/strict-key behavior.
          preserve(path, "field", "NATIVE_UNKNOWN_FIELD_PRESERVED", ownNativeValue(parent, key));
          delete parent[key];
          changed = true;
        }
      } else if (issue.code === z.ZodIssueCode.invalid_enum_value || issue.code === z.ZodIssueCode.invalid_union_discriminator) {
        const originalValue = valueAtPath(working, issue.path);
        // Missing discriminators and wrong types are malformed structure, never future enum values.
        if (typeof originalValue !== "string") throw new NativeDocumentReadError("NATIVE_INVALID_DOCUMENT", issue.path, originalValue, issue.message);
        const fallback = chemistryFallback(working, issue.path) ?? visualFallback(working, issue.path);
        if (!fallback) throwUnsupportedValue(issue.path, originalValue);
        if (!newer && fallback.value !== "unknown") continue;
        const replacementPath = fallback.container ? issue.path.slice(0, -1) : issue.path;
        const parent = valueAtPath(working, replacementPath.slice(0, -1));
        const key = replacementPath.at(-1)!;
        if (fallback.container && Array.isArray(parent) && typeof key === "number") {
          preserve(replacementPath, "enum", fallback.code, parent[key], fallback.value,
            { path: issue.path, originalValue });
          parent[key] = fallback.value;
          changed = true;
          continue;
        }
        if (!isNativeRecord(parent)) continue;
        preserve(replacementPath, "enum", fallback.code, valueAtPath(working, replacementPath), fallback.value,
          { path: issue.path, originalValue });
        if (fallback.value === undefined) delete parent[key];
        else setNativeValue(parent, key, fallback.value);
        changed = true;
      } else if (issue.code === z.ZodIssueCode.invalid_literal) {
        if (!newer) continue;
        throwUnsupportedValue(issue.path, valueAtPath(working, issue.path));
      } else {
        if (!newer) continue;
        throw new NativeDocumentReadError("NATIVE_INVALID_DOCUMENT", issue.path, valueAtPath(working, issue.path), issue.message);
      }
    }
    if (!changed) {
      // document.ts's legacy migration already uses the strict normalizing validator.
      if (!newer) return finish(migrateLegacy(working));
      throw new NativeDocumentReadError("NATIVE_INVALID_DOCUMENT", [], undefined, parsed.error.message);
    }
  }
}

function fileVersion(candidate: unknown, key: string): string | undefined {
  const value = ownNativeValue(candidate, key);
  if (value === undefined) return undefined;
  const parsed = NativeVersionSchema.safeParse(value);
  if (!parsed.success) throw new NativeDocumentReadError("NATIVE_INVALID_DOCUMENT", [key], value,
    "Version must be a stable major.minor.patch string.");
  return parsed.data;
}

let knownFields: string[] | undefined;

/**
 * Known chemistry fields the 1.2.4 reader did not know, so it accepted a header declaring one
 * ignorable. A file that never uses such a field keeps opening as it did there: the unused
 * declaration is dropped (no chemistry is involved). A file that uses the field is refused.
 */
const FieldsUnknownToReader124: readonly string[] = ["pages.*.objects.*[type=molecule].atoms.*.labelAsGroup"];

function fileIgnorableFields(candidate: unknown): { patterns: string[]; droppedUnused: boolean } {
  const value = ownNativeValue(candidate, "ignorableFields");
  if (value === undefined) return { patterns: [], droppedUnused: false };
  const parsed = z.array(NativeFieldPatternSchema).safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw new NativeDocumentReadError("NATIVE_INVALID_DOCUMENT", ["ignorableFields", ...issue.path], value,
      `Malformed ignorableFields header: ${issue.message}`);
  }
  const droppable = (field: string) => FieldsUnknownToReader124.includes(field)
    && nativeFieldPatternValues(candidate, field).length === 0;
  const patterns = parsed.data.filter((pattern, index) => {
    const fields = knownNonIgnorableFieldsOverlapping(pattern);
    if (!fields.length) return true;
    const field = fields.find((known) => !droppable(known));
    if (field === undefined) return false;
    throw new NativeDocumentReadError("NATIVE_INVALID_DOCUMENT", ["ignorableFields", index], pattern,
      `Malformed ignorableFields header: known field ${field} is not registered as a newer display-only field and cannot be declared ignorable.`);
  });
  return { patterns, droppedUnused: patterns.length !== parsed.data.length };
}

/** Every known field a header pattern could name that is not a registered display-only addition. */
function knownNonIgnorableFieldsOverlapping(pattern: string): string[] {
  knownFields ??= [...nativeSchemaInventory(ChemDraftDocumentSchema)].filter((token) => token.startsWith("field:"));
  const fields: string[] = [];
  for (const token of knownFields) {
    if (!nativeFieldPatternsOverlap(pattern, token.slice(6))) continue;
    const feature = NativeDocumentFeatureVersions[token];
    // Baseline fields never belong in this header. In particular a file cannot override
    // known chemistry semantics, even when that field is absent from the actual payload.
    if (feature?.kind === "feature" && feature.ignorable) continue;
    fields.push(token.slice(6));
  }
  return fields;
}

/**
 * Writer-side guard: refuse to save an ignorableFields header that names known chemistry or any
 * other known field that is not a registered display-only addition. Such a file would not reopen
 * here, and an older forward reader could drop the field from active chemistry.
 */
export function assertWritableIgnorableFields(patterns: readonly string[]): void {
  for (const pattern of patterns) {
    const [field] = knownNonIgnorableFieldsOverlapping(pattern);
    if (field !== undefined) {
      throw new Error(`Cannot save ignorableFields pattern ${pattern}: known field ${field} is not registered as a newer display-only field and cannot be declared ignorable.`);
    }
  }
}

function valueAtPath(root: unknown, path: (string | number)[]): unknown {
  return path.reduce<unknown>((value, key) => ownNativeValue(value, key), root);
}

function isUnknownAtomKind(path: (string | number)[]): boolean {
  return /^pages\.\d+\.objects\.\d+\.atoms\.\d+\.(kind|type|atomKind)$/.test(path.join("."));
}

function isUnknownChemicalField(root: unknown, path: (string | number)[]): boolean {
  if (path[0] !== "pages" || path[2] !== "objects") return false;
  const object = valueAtPath(root, path.slice(0, 4));
  const type = ownNativeValue(object, "type");
  if (type === "molecule") {
    // All unknown molecule fields and chemistry subcontainers fail closed. Only the existing
    // rendering/placement/style and provenance containers are purely visual or descriptive.
    if (path.length === 5) return true;
    return !["style", "transform", "compatibility", "bounds"].includes(String(path[4]));
  }
  if (["reaction", "superatom", "r-group-label", "generic-atom-label", "mechanism-arrow", "electron-mark", "bracket"].includes(String(type))) {
    return path.length === 5 || !["style", "compatibility", "bounds"].includes(String(path[4]));
  }
  return false;
}

function throwUnsupportedValue(path: (string | number)[], originalValue: unknown): never {
  const chemistry = /\.(atoms|bonds)\.\d+\.(order|stereo|kind|type|atomKind|element|formalCharge|isotope|markRadicals)$/.test(path.join("."))
    || path.at(-1) === "structureFormat" || path.at(-1) === "expandedStructureFormat"
    || path.at(-1) === "markKind" || path.at(-1) === "role" || path.at(-1) === "querySemantics"
    || path.at(-1) === "side" || path.at(-1) === "type" || path.at(-1) === "arrowKind" || path.at(-1) === "mappingState"
    || path.at(-1) === "kind";
  throw new NativeDocumentReadError(chemistry ? "NATIVE_UNSUPPORTED_CHEMISTRY" : "NATIVE_UNSUPPORTED_VALUE", path, originalValue,
    `Unsupported value ${JSON.stringify(originalValue)}; ${chemistry ? "chemical identity cannot be preserved" : "no safe fallback is defined"}.`);
}

function isBracketUsagePath(root: unknown, path: (string | number)[]): boolean {
  return /^pages\.\d+\.objects\.\d+\.bracketUsage$/.test(path.join("."))
    && ownNativeValue(valueAtPath(root, path.slice(0, 4)), "type") === "bracket";
}

/** Legacy chemistry classifiers and opaque bracket usages; unknown fields and malformed types stay strict. */
function chemistryFallback(root: unknown, path: (string | number)[]): { value: "unknown"; code: NativeDocumentWarningCode; container?: boolean } | undefined {
  // The strict model uses an uninterpreted marker; the extension retains the exact source string
  // for re-save. This is never a default usage such as generic or sru.
  if (isBracketUsagePath(root, path)) return { value: "unknown", code: "NATIVE_BRACKET_USAGE_PRESERVED" };
  const key = path.join(".");
  const type = ownNativeValue(valueAtPath(root, path.slice(0, 4)), "type");
  const molecule = type === "molecule" && (
    /^pages\.\d+\.objects\.\d+\.bonds\.\d+\.order$/.test(key)
    || /^pages\.\d+\.objects\.\d+\.structureFormat$/.test(key)
    || /^pages\.\d+\.objects\.\d+\.superatoms\.\d+\.expandedStructureFormat$/.test(key));
  const expansion = type === "superatom" && /^pages\.\d+\.objects\.\d+\.metadata\.expandedStructureFormat$/.test(key);
  const classifier = /^pages\.\d+\.objects\.\d+\.(mappingState|arrowKind|markKind)$/.test(key)
    && ((type === "reaction" && path.at(-1) === "mappingState")
      || (type === "mechanism-arrow" && path.at(-1) === "arrowKind")
      || (type === "electron-mark" && path.at(-1) === "markKind"));
  return molecule || expansion || classifier ? { value: "unknown", code: "NATIVE_CHEMISTRY_ENUM_FALLBACK" } : undefined;
}

function visualFallback(root: unknown, path: (string | number)[]): { value: unknown; code: NativeDocumentWarningCode; container?: boolean } | undefined {
  const key = path.join(".");
  if (/^pages\.\d+\.objects\.\d+\.bonds\.\d+\.display\.bondStyle$/.test(key)) {
    return { value: undefined, code: "NATIVE_BOND_STYLE_FALLBACK" };
  }
  let value: unknown;
  if (/^pages\.\d+\.objects\.\d+\.bonds\.\d+\.display\.doubleBondSide$/.test(key)) value = "automatic";
  else if (/^pages\.\d+\.layout\.presetId$/.test(key)) value = "custom";
  else if (/^pages\.\d+\.layout\.orientation$/.test(key)) {
    const layout = valueAtPath(root, path.slice(0, -1));
    value = Number(ownNativeValue(layout, "widthPx")) > Number(ownNativeValue(layout, "heightPx")) ? "landscape" : "portrait";
  } else if (/^pages\.\d+\.objects\.\d+\.columns\.\d+\.align$/.test(key)) value = "unknown";
  else if (/^pages\.\d+\.objects\.\d+\.tableStyle\.preset$/.test(key)) value = "unknown";
  else if (/^pages\.\d+\.objects\.\d+\.(graphicKind|bracketKind)$/.test(key)) value = "unknown";
  else if (/^pages\.\d+\.objects\.\d+\.arrowKind$/.test(key)
    && ownNativeValue(valueAtPath(root, path.slice(0, -1)), "type") === "reaction-arrow") value = "unknown";
  else if (/^pages\.\d+\.objects\.\d+\.style\.strokeLineCap$/.test(key)) value = "butt";
  else if (/^pages\.\d+\.objects\.\d+\.style\.strokeLineJoin$/.test(key)) value = "miter";
  else if (/^pages\.\d+\.objects\.\d+\.style\.fillMode$/.test(key)) value = "solid";
  else if (/^pages\.\d+\.objects\.\d+\.style\.(strokePaint|fillPaint)\.kind$/.test(key)) value = "none";
  else if (/^pages\.\d+\.objects\.\d+\.columns\.\d+\.width\.mode$/.test(key)) value = "auto";
  else if (/^pages\.\d+\.objects\.\d+\.data\.marker(Start|End)\.kind$/.test(key)) value = "none";
  else if (/^pages\.\d+\.objects\.\d+\.chargeStyle$/.test(key)) value = "circled";
  else if (/^pages\.\d+\.objects\.\d+\.(columns\.\d+|rows\.\d+\.cells\.\d+)\.formula$/.test(key)) value = "off";
  else if (/^pages\.\d+\.objects\.\d+\..*spans\.\d+\.script$/.test(key)) value = "normal";
  else if (/^pages\.\d+\.objects\.\d+\.(style\.effect|data\.(artPathKind|shaftMark))$/.test(key)) value = undefined;
  else if (/^pages\.\d+\.objects\.\d+\.style\.(visualEffects|inactiveVisualEffects|effects|inactiveEffects)\.\d+\.kind$/.test(key)) {
    // An invisible known effect is neutral and keeps array positions stable for preservation.
    return { value: { kind: "shadow", opacity: 0 }, code: "NATIVE_VISUAL_ENUM_FALLBACK", container: true };
  } else return undefined;
  return { value, code: "NATIVE_VISUAL_ENUM_FALLBACK" };
}

function normalizeStylePresetIds(
  root: unknown,
  preserve: (path: (string | number)[], kind: NativeExtension["kind"], code: NativeDocumentWarningCode,
    originalValue: unknown, fallbackValue?: unknown) => void
): void {
  // A file's own style (opened from CDXML or CDX, over any core base) is a style this version draws, like the core presets.
  const known = new Set<string>(NativeStylePresets.map(preset => preset.id));
  // Metadata is deliberately open. Recognize this particular rendering setting, without walking
  // arbitrary plugin payloads or converting an unrelated property with the same name.
  const inspect = (style: unknown, path: (string | number)[]) => {
    if (!isNativeRecord(style) || !Object.hasOwn(style, "stylePresetId")) return;
    const id = style.stylePresetId;
    if (typeof id !== "string") throw new NativeDocumentReadError("NATIVE_INVALID_DOCUMENT", [...path, "stylePresetId"], id,
      "Style preset id must be a string.");
    if (known.has(id) || isCdxmlImportedStylePresetId(id)) return;
    preserve([...path, "stylePresetId"], "enum", "NATIVE_STYLE_PRESET_FALLBACK", id, DefaultNativeDrawingStyle.stylePresetId);
    style.stylePresetId = DefaultNativeDrawingStyle.stylePresetId;
  };
  const pages = ownNativeValue(root, "pages");
  inspect(ownNativeValue(ownNativeValue(root, "styles"), "drawing"), ["styles", "drawing"]);
  if (!Array.isArray(pages)) return;
  pages.forEach((page, pageIndex) => {
    const objects = ownNativeValue(page, "objects");
    if (Array.isArray(objects)) objects.forEach((object, objectIndex) => {
      if (ownNativeValue(object, "type") === "molecule") {
        inspect(ownNativeValue(object, "style"), ["pages", pageIndex, "objects", objectIndex, "style"]);
      }
    });
  });
}

function preserveOmittedJsonKeys(
  source: unknown,
  parsed: unknown,
  path: (string | number)[],
  preserve: (path: (string | number)[], kind: NativeExtension["kind"], code: NativeDocumentWarningCode, originalValue: unknown) => void
): void {
  if (Array.isArray(source) && Array.isArray(parsed)) {
    source.forEach((item, index) => preserveOmittedJsonKeys(item, parsed[index], [...path, index], preserve));
  } else if (isNativeRecord(source) && isNativeRecord(parsed)) {
    for (const key of Object.keys(source)) {
      if (key === "__proto__" && !Object.hasOwn(parsed, key)) {
        preserve([...path, key], "field", "NATIVE_UNKNOWN_FIELD_PRESERVED", ownNativeValue(source, key));
      } else if (Object.hasOwn(parsed, key)) {
        preserveOmittedJsonKeys(ownNativeValue(source, key), ownNativeValue(parsed, key), [...path, key], preserve);
      }
    }
  }
}
