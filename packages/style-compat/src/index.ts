import {
  Acs1996StylePreset,
  ChemDraftSyntheticStylePreset,
  type ChemDraftStylePreset,
  type CompatibilityWarning,
  type NativeDrawingStyle
} from "@chemdraft/chem-core";

export interface ChemDrawStyleSheetSourceMetadata {
  format: "chemdraw-cds";
  applicationVersion?: string;
  name?: string;
  fontFamily?: string;
  decodedFields: readonly string[];
  strings: readonly string[];
}

export interface ChemDrawStyleSheetImportResult {
  preset: ChemDraftStylePreset;
  source: ChemDrawStyleSheetSourceMetadata;
  warnings: CompatibilityWarning[];
}

export function importChemDrawStyleSheet(input: Uint8Array | ArrayBuffer | string): ChemDrawStyleSheetImportResult {
  const bytes = bytesFromInput(input);
  if (!hasChemDrawStyleHeader(bytes)) {
    throw new Error("Unsupported style sheet: expected a .cds header.");
  }

  const strings = printableStrings(bytes);
  const applicationVersion = strings.find((value) => /^ChemDraw\b/.test(value));
  const name = strings.find((value) => /\.cds$/i.test(value));
  const fontFamily = strings.find((value) =>
    value !== "VjCD0100" &&
    value !== applicationVersion &&
    value !== name &&
    /^[A-Za-z][A-Za-z0-9 ._-]{1,40}$/.test(value)
  );
  const decoded = decodeChemDrawStyleProperties(bytes);
  const drawing = {
    ...Acs1996StylePreset.drawing,
    ...decoded.patch,
    atomLabelFontFamily: fontStackFromStyleSheet(fontFamily)
  };
  const preset = {
    id: `imported.chemdraw-cds.${slugFromName(name ?? "style")}`,
    name: name?.replace(/\.cds$/i, "") ?? "Imported Style",
    source: "imported",
    sourceFormat: "chemdraw-cds",
    sourceName: name,
    applicationVersion,
    drawing: {
      ...drawing,
      stylePresetId: `imported.chemdraw-cds.${slugFromName(name ?? "style")}`
    }
  } satisfies ChemDraftStylePreset;

  return {
    preset,
    source: {
      format: "chemdraw-cds",
      applicationVersion,
      name,
      fontFamily,
      decodedFields: decoded.decodedFields,
      strings
    },
    warnings: chemDrawStyleSheetWarnings(decoded.decodedFields)
  };
}

function bytesFromInput(input: Uint8Array | ArrayBuffer | string): Uint8Array {
  if (typeof input === "string") {
    return new TextEncoder().encode(input);
  }
  if (input instanceof Uint8Array) {
    return input;
  }

  return new Uint8Array(input);
}

function hasChemDrawStyleHeader(bytes: Uint8Array): boolean {
  const header = new TextDecoder("ascii").decode(bytes.slice(0, 8));
  return header === "VjCD0100";
}

type CdxProperty = {
  tag: number;
  data: Uint8Array;
};

type NativeDrawingStyleImportPatch = Partial<
  Pick<
    NativeDrawingStyle,
    | "chainAngleDegrees"
    | "bondLengthPx"
    | "bondStrokeWidthPx"
    | "bondBoldWidthPx"
    | "bondSpacingPercent"
    | "bondSpacingMode"
    | "multipleBondGapPx"
    | "bondMarginWidthPx"
    | "bondHashSpacingPx"
  >
>;

const cdxStylePropertyTags = {
  chainAngleDegrees: 0x0803,
  bondSpacingPercentTenths: 0x0804,
  bondLengthPoints: 0x0805,
  bondBoldWidthPoints: 0x0806,
  bondStrokeWidthPoints: 0x0807,
  bondMarginWidthPoints: 0x0808,
  bondHashSpacingPoints: 0x0809,
  multipleBondGapPoints: 0x0822
} as const;

const supportedCdxStyleLengths = new Map<number, readonly number[]>([
  [cdxStylePropertyTags.chainAngleDegrees, [4]],
  [cdxStylePropertyTags.bondSpacingPercentTenths, [2]],
  [cdxStylePropertyTags.bondLengthPoints, [4]],
  [cdxStylePropertyTags.bondBoldWidthPoints, [4]],
  [cdxStylePropertyTags.bondStrokeWidthPoints, [4]],
  [cdxStylePropertyTags.bondMarginWidthPoints, [4]],
  [cdxStylePropertyTags.bondHashSpacingPoints, [4]],
  [cdxStylePropertyTags.multipleBondGapPoints, [4]]
]);

const importedCdxStyleFields: ReadonlyArray<readonly [keyof NativeDrawingStyleImportPatch, number, string]> = [
  ["chainAngleDegrees", cdxStylePropertyTags.chainAngleDegrees, "chain angle"],
  ["bondLengthPx", cdxStylePropertyTags.bondLengthPoints, "bond length"],
  ["bondStrokeWidthPx", cdxStylePropertyTags.bondStrokeWidthPoints, "line width"],
  ["bondBoldWidthPx", cdxStylePropertyTags.bondBoldWidthPoints, "bold width"],
  ["bondMarginWidthPx", cdxStylePropertyTags.bondMarginWidthPoints, "margin"],
  ["bondHashSpacingPx", cdxStylePropertyTags.bondHashSpacingPoints, "hash spacing"],
  ["bondSpacingPercent", cdxStylePropertyTags.bondSpacingPercentTenths, "bond spacing"],
  ["multipleBondGapPx", cdxStylePropertyTags.multipleBondGapPoints, "bond spacing"]
];

// The .cds coordinate fields are 16.16 fixed-point values in points. One native
// page unit is 0.75 pt; this matches pagePointUnits in chem-core/src/styles.ts.
const pagePointUnits = (points: number | undefined) => points === undefined ? undefined : points * 4 / 3;

function decodeChemDrawStyleProperties(bytes: Uint8Array): {
  patch: NativeDrawingStyleImportPatch;
  decodedFields: string[];
} {
  const properties = scanCdxStyleProperties(bytes);
  const patch: NativeDrawingStyleImportPatch = {};
  const decodedFields: string[] = [];

  const setNumber = <TKey extends keyof NativeDrawingStyleImportPatch>(
    key: TKey,
    value: number | undefined
  ) => {
    if (value === undefined || !Number.isFinite(value) || value < 0) {
      return;
    }
    patch[key] = roundStyleNumber(value) as NativeDrawingStyleImportPatch[TKey];
    decodedFields.push(key);
  };
  // A zero (or zero-rounding) bond spacing is not a usable setting and must not
  // select a spacing mode, so it counts as not decoded.
  const setPositiveNumber = <TKey extends keyof NativeDrawingStyleImportPatch>(
    key: TKey,
    value: number | undefined
  ) => {
    if (value === undefined || !Number.isFinite(value) || roundStyleNumber(value) <= 0) {
      return;
    }
    setNumber(key, value);
  };

  setNumber(
    "chainAngleDegrees",
    fixed16Property(properties, cdxStylePropertyTags.chainAngleDegrees)
  );
  setPositiveNumber(
    "bondLengthPx",
    pagePointUnits(fixed16Property(properties, cdxStylePropertyTags.bondLengthPoints))
  );
  setPositiveNumber(
    "bondStrokeWidthPx",
    pagePointUnits(fixed16Property(properties, cdxStylePropertyTags.bondStrokeWidthPoints))
  );
  setPositiveNumber(
    "bondBoldWidthPx",
    pagePointUnits(fixed16Property(properties, cdxStylePropertyTags.bondBoldWidthPoints))
  );
  setPositiveNumber(
    "bondSpacingPercent",
    scaleValue(
      signedInt16(uint16Property(properties, cdxStylePropertyTags.bondSpacingPercentTenths)),
      0.1
    )
  );
  if (patch.bondSpacingPercent !== undefined) {
    // A decoded BondSpacing percentage takes precedence when BondSpacingAbs is also present.
    patch.bondSpacingMode = "percent";
    decodedFields.push("bondSpacingMode");
  }
  setPositiveNumber(
    "multipleBondGapPx",
    pagePointUnits(fixed16Property(properties, cdxStylePropertyTags.multipleBondGapPoints))
  );
  if (patch.multipleBondGapPx !== undefined && patch.bondSpacingPercent === undefined) {
    patch.bondSpacingMode = "absolute";
    decodedFields.push("bondSpacingMode");
  }
  setNumber(
    "bondMarginWidthPx",
    pagePointUnits(fixed16Property(properties, cdxStylePropertyTags.bondMarginWidthPoints))
  );
  setPositiveNumber(
    "bondHashSpacingPx",
    pagePointUnits(fixed16Property(properties, cdxStylePropertyTags.bondHashSpacingPoints))
  );

  return {
    patch,
    decodedFields: [...new Set(decodedFields)]
  };
}

function scanCdxStyleProperties(bytes: Uint8Array): CdxProperty[] {
  const properties: CdxProperty[] = [];
  for (let offset = 12; offset <= bytes.length - 4; offset += 1) {
    const tag = uint16At(bytes, offset);
    const expectedLengths = supportedCdxStyleLengths.get(tag);
    if (!expectedLengths) {
      continue;
    }
    const length = uint16At(bytes, offset + 2);
    if (!expectedLengths.includes(length) || offset + 4 + length > bytes.length) {
      continue;
    }
    properties.push({
      tag,
      data: bytes.slice(offset + 4, offset + 4 + length)
    });
    offset += 3 + length;
  }
  return properties;
}

function fixed16Property(properties: readonly CdxProperty[], tag: number): number | undefined {
  const property = properties.find((candidate) => candidate.tag === tag && candidate.data.length === 4);
  if (!property) {
    return undefined;
  }
  return int32At(property.data, 0) / 65536;
}

function uint16Property(properties: readonly CdxProperty[], tag: number): number | undefined {
  const property = properties.find((candidate) => candidate.tag === tag && candidate.data.length === 2);
  return property ? uint16At(property.data, 0) : undefined;
}

function signedInt16(value: number | undefined): number | undefined {
  return value === undefined ? undefined : value >= 0x8000 ? value - 0x10000 : value;
}

function scaleValue(value: number | undefined, scale: number): number | undefined {
  return value === undefined ? undefined : value * scale;
}

function roundStyleNumber(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function uint16At(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | ((bytes[offset + 1] ?? 0) << 8);
}

function int32At(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] ?? 0) |
    ((bytes[offset + 1] ?? 0) << 8) |
    ((bytes[offset + 2] ?? 0) << 16) |
    ((bytes[offset + 3] ?? 0) << 24)
  );
}

function chemDrawStyleSheetWarnings(decodedFields: readonly string[]): CompatibilityWarning[] {
  const imported = importedCdxStyleFields.filter(([field]) => decodedFields.includes(field));
  const importedSettings = [...new Set(imported.map(([, , name]) => name))];
  const hasDecodedFields = decodedFields.length > 0;
  const importedDescription = hasDecodedFields
    ? `Imported ${formatSettingList(importedSettings)}`
    : "Imported .cds style-sheet identity/font metadata and applied ChemDraft-supported drawing defaults";
  return [{
    code: hasDecodedFields ? "style.cds.binary_subset_decode" : "style.cds.partial_binary_decode",
    message: `${importedDescription}; other settings in the file were not read.`
  }];
}

function formatSettingList(settings: readonly string[]): string {
  if (settings.length < 2) {
    return settings[0] ?? "";
  }
  if (settings.length === 2) {
    return `${settings[0]} and ${settings[1]}`;
  }
  return `${settings.slice(0, -1).join(", ")}, and ${settings[settings.length - 1]}`;
}

function printableStrings(bytes: Uint8Array): readonly string[] {
  const values: string[] = [];
  let current = "";

  bytes.forEach((byte) => {
    if (byte >= 32 && byte <= 126) {
      current += String.fromCharCode(byte);
      return;
    }

    if (current.length >= 3) {
      values.push(current);
    }
    current = "";
  });

  if (current.length >= 3) {
    values.push(current);
  }

  return [...new Set(values)];
}

function slugFromName(name: string): string {
  const slug = name
    .replace(/\.cds$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return slug || "style";
}

function fontStackFromStyleSheet(fontFamily: string | undefined): string {
  if (!fontFamily || fontFamily.toLowerCase() === "arial") {
    return ChemDraftSyntheticStylePreset.drawing.atomLabelFontFamily;
  }

  return `${fontFamily}, ${ChemDraftSyntheticStylePreset.drawing.atomLabelFontFamily}`;
}
