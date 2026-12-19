import { describe, expect, it } from "vitest";
import { importChemDrawStyleSheet } from "./index";

function syntheticCdsFixture(strings: readonly string[]): Uint8Array {
  const chunks = strings.flatMap((value) => [...new TextEncoder().encode(value), 0]);
  return new Uint8Array([
    ...new TextEncoder().encode("VjCD0100"),
    0,
    0,
    0,
    ...chunks
  ]);
}

function syntheticCdsStyleFixture(strings: readonly string[]): Uint8Array {
  return new Uint8Array([
    ...syntheticCdsFixture(strings),
    ...fixed16Property(0x0803, 120),
    ...uint16Property(0x0804, 180),
    ...fixed16Property(0x0805, 14.4),
    ...fixed16Property(0x0806, 2),
    ...fixed16Property(0x0807, 0.6),
    ...fixed16Property(0x0808, 1.6),
    ...fixed16Property(0x0809, 2.5),
    ...fixed16Property(0x0822, 2.592)
  ]);
}

function fixed16Property(tag: number, value: number): number[] {
  const scaled = Math.round(value * 65536);
  return [
    tag & 0xff,
    tag >> 8,
    4,
    0,
    scaled & 0xff,
    (scaled >> 8) & 0xff,
    (scaled >> 16) & 0xff,
    (scaled >> 24) & 0xff
  ];
}

function uint16Property(tag: number, value: number): number[] {
  return [
    tag & 0xff,
    tag >> 8,
    2,
    0,
    value & 0xff,
    value >> 8
  ];
}

function cdxProperty(tag: number, data: readonly number[]): number[] {
  return [
    tag & 0xff,
    tag >> 8,
    data.length & 0xff,
    data.length >> 8,
    ...data
  ];
}

describe("ChemDraw .cds style-sheet import", () => {
  it("imports supported style-sheet metadata and drawing fields into a ChemDraft style preset", () => {
    const result = importChemDrawStyleSheet(new Uint8Array([
      ...syntheticCdsStyleFixture(["ChemDraw 10.0", "Synthetic Style.cds", "Arial"]),
      ...uint16Property(0x081c, 200),
      ...uint16Property(0x081d, 200),
      ...uint16Property(0x0830, 1)
    ]));

    expect(result.source).toMatchObject({
      format: "chemdraw-cds",
      applicationVersion: "ChemDraw 10.0",
      name: "Synthetic Style.cds",
      fontFamily: "Arial",
      decodedFields: [
        "chainAngleDegrees",
        "bondLengthPx",
        "bondStrokeWidthPx",
        "bondBoldWidthPx",
        "bondSpacingPercent",
        "bondSpacingMode",
        "multipleBondGapPx",
        "bondMarginWidthPx",
        "bondHashSpacingPx"
      ]
    });
    expect(result.preset).toMatchObject({
      id: "imported.chemdraw-cds.synthetic-style",
      name: "Synthetic Style",
      source: "imported",
      sourceFormat: "chemdraw-cds",
      applicationVersion: "ChemDraw 10.0",
      drawing: {
        stylePresetId: "imported.chemdraw-cds.synthetic-style",
        chainAngleDegrees: 120,
        bondLengthPx: 19.2,
        bondStrokeWidthPx: 0.8,
        bondBoldWidthPx: 2.667,
        bondSpacingPercent: 18,
        bondSpacingMode: "percent",
        multipleBondGapPx: 3.456,
        bondMarginWidthPx: 2.133,
        bondHashSpacingPx: 3.333,
        atomLabelFontFamily: "Arial, Helvetica, sans-serif"
      }
    });
    expect(result.preset.drawing.atomLabelFontSizePx).toBeCloseTo(13.333, 3);
    expect(result.warnings).toContainEqual({
      code: "style.cds.binary_subset_decode",
      message: "Imported chain angle, bond length, line width, bold width, margin, hash spacing, and bond spacing; other settings in the file were not read."
    });
  });

  it("uses absolute bond spacing when only the absolute gap is present", () => {
    const result = importChemDrawStyleSheet(new Uint8Array([
      ...syntheticCdsFixture(["Absolute Gap.cds"]),
      ...fixed16Property(0x0822, 2.592)
    ]));

    expect(result.preset.drawing.bondSpacingMode).toBe("absolute");
    expect(result.preset.drawing.multipleBondGapPx).toBe(3.456);
    expect(result.source.decodedFields).toEqual(["multipleBondGapPx", "bondSpacingMode"]);
  });

  it("keeps percent bond spacing when both spacing tags are present", () => {
    const result = importChemDrawStyleSheet(new Uint8Array([
      ...syntheticCdsFixture(["Both Gaps.cds"]),
      ...uint16Property(0x0804, 180),
      ...fixed16Property(0x0822, 2.592)
    ]));

    expect(result.preset.drawing.bondSpacingMode).toBe("percent");
    expect(result.preset.drawing.bondSpacingPercent).toBe(18);
    expect(result.preset.drawing.multipleBondGapPx).toBe(3.456);
  });

  it("converts a 30 pt bond length to 40 native page units", () => {
    const result = importChemDrawStyleSheet(new Uint8Array([
      ...syntheticCdsFixture(["Long Bonds.cds"]),
      ...fixed16Property(0x0805, 30)
    ]));

    expect(result.preset.drawing.bondLengthPx).toBe(40);
  });

  it("decodes style records after a non-style property containing 0x08xx bytes", () => {
    const result = importChemDrawStyleSheet(new Uint8Array([
      ...syntheticCdsFixture(["Stray Bytes.cds"]),
      ...cdxProperty(0x0400, [0x20, 0x08, 0x10, 0x00, 0xff, 0xff]),
      ...fixed16Property(0x0805, 30),
      ...fixed16Property(0x0822, 2.592)
    ]));

    expect(result.preset.drawing.bondLengthPx).toBe(40);
    expect(result.preset.drawing.multipleBondGapPx).toBe(3.456);
    expect(result.preset.drawing.bondSpacingMode).toBe("absolute");
    expect(result.source.decodedFields).toEqual(["bondLengthPx", "multipleBondGapPx", "bondSpacingMode"]);
    expect(result.warnings).toContainEqual({
      code: "style.cds.binary_subset_decode",
      message: "Imported bond length and bond spacing; other settings in the file were not read."
    });
  });

  it("imports absolute bond spacing beside a malformed percent-spacing record", () => {
    const result = importChemDrawStyleSheet(new Uint8Array([
      ...syntheticCdsFixture(["Malformed Percent.cds"]),
      ...cdxProperty(0x0804, [0xb4, 0, 0, 0]),
      ...fixed16Property(0x0822, 2.592)
    ]));

    expect(result.preset.drawing.multipleBondGapPx).toBe(3.456);
    expect(result.preset.drawing.bondSpacingMode).toBe("absolute");
    expect(result.source.decodedFields).toEqual(["multipleBondGapPx", "bondSpacingMode"]);
    expect(result.warnings).toContainEqual({
      code: "style.cds.binary_subset_decode",
      message: "Imported bond spacing; other settings in the file were not read."
    });
  });

  it("ignores a zero absolute gap instead of selecting absolute spacing with no gap", () => {
    const baseline = importChemDrawStyleSheet(syntheticCdsFixture(["Zero Gap.cds"]));
    const result = importChemDrawStyleSheet(new Uint8Array([
      ...syntheticCdsFixture(["Zero Gap.cds"]),
      ...fixed16Property(0x0822, 0)
    ]));

    expect(result.source.decodedFields).toEqual([]);
    expect(result.preset.drawing.bondSpacingMode).toBe(baseline.preset.drawing.bondSpacingMode);
    expect(result.preset.drawing.multipleBondGapPx).toBe(baseline.preset.drawing.multipleBondGapPx);
    expect(result.warnings).toContainEqual({
      code: "style.cds.partial_binary_decode",
      message: "Imported .cds style-sheet identity/font metadata and applied ChemDraft-supported drawing defaults; other settings in the file were not read."
    });
  });

  it("imports the real absolute gap beside a zero percent spacing", () => {
    const result = importChemDrawStyleSheet(new Uint8Array([
      ...syntheticCdsFixture(["Zero Percent.cds"]),
      ...uint16Property(0x0804, 0),
      ...fixed16Property(0x0822, 2.592)
    ]));

    expect(result.preset.drawing.bondSpacingMode).toBe("absolute");
    expect(result.preset.drawing.multipleBondGapPx).toBe(3.456);
    expect(result.source.decodedFields).toEqual(["multipleBondGapPx", "bondSpacingMode"]);
    expect(result.warnings).toContainEqual({
      code: "style.cds.binary_subset_decode",
      message: "Imported bond spacing; other settings in the file were not read."
    });
  });

  it("ignores a negative absolute gap on its own", () => {
    const baseline = importChemDrawStyleSheet(syntheticCdsFixture(["Negative Gap.cds"]));
    const result = importChemDrawStyleSheet(new Uint8Array([
      ...syntheticCdsFixture(["Negative Gap.cds"]),
      ...fixed16Property(0x0822, -2.592)
    ]));

    expect(result.source.decodedFields).toEqual([]);
    expect(result.preset.drawing.bondSpacingMode).toBe(baseline.preset.drawing.bondSpacingMode);
    expect(result.preset.drawing.multipleBondGapPx).toBe(baseline.preset.drawing.multipleBondGapPx);
  });

  it("keeps percent spacing when the absolute gap record is malformed", () => {
    const result = importChemDrawStyleSheet(new Uint8Array([
      ...syntheticCdsFixture(["Malformed Gap.cds"]),
      ...uint16Property(0x0804, 180),
      ...cdxProperty(0x0822, [0xb4, 0])
    ]));

    expect(result.preset.drawing.bondSpacingMode).toBe("percent");
    expect(result.preset.drawing.bondSpacingPercent).toBe(18);
    expect(result.source.decodedFields).toEqual(["bondSpacingPercent", "bondSpacingMode"]);
    expect(result.warnings).toContainEqual({
      code: "style.cds.binary_subset_decode",
      message: "Imported bond spacing; other settings in the file were not read."
    });
  });

  it("ignores zero line width and zero bond length", () => {
    for (const [tag, field] of [[0x0807, "bondStrokeWidthPx"], [0x0805, "bondLengthPx"], [0x0806, "bondBoldWidthPx"], [0x0809, "bondHashSpacingPx"]] as const) {
      const baseline = importChemDrawStyleSheet(syntheticCdsFixture(["Zero Dim.cds"]));
      const result = importChemDrawStyleSheet(new Uint8Array([
        ...syntheticCdsFixture(["Zero Dim.cds"]),
        ...fixed16Property(tag, 0)
      ]));

      expect(result.source.decodedFields).not.toContain(field);
      expect(result.source.decodedFields).toEqual([]);
      expect(result.preset.drawing[field]).toBe(baseline.preset.drawing[field]);
      expect(result.warnings).toContainEqual({
        code: "style.cds.partial_binary_decode",
        message: "Imported .cds style-sheet identity/font metadata and applied ChemDraft-supported drawing defaults; other settings in the file were not read."
      });
    }
  });

  it("ignores a negative signed percent and uses the absolute gap", () => {
    const result = importChemDrawStyleSheet(new Uint8Array([
      ...syntheticCdsFixture(["Negative Percent.cds"]),
      ...cdxProperty(0x0804, [0x9c, 0xff]),
      ...fixed16Property(0x0822, 2.592)
    ]));

    expect(result.preset.drawing.bondSpacingMode).toBe("absolute");
    expect(result.preset.drawing.multipleBondGapPx).toBe(3.456);
    expect(result.source.decodedFields).toEqual(["multipleBondGapPx", "bondSpacingMode"]);
  });

  it("still accepts a zero margin", () => {
    const result = importChemDrawStyleSheet(new Uint8Array([
      ...syntheticCdsFixture(["Zero Margin.cds"]),
      ...fixed16Property(0x0808, 0)
    ]));

    expect(result.preset.drawing.bondMarginWidthPx).toBe(0);
    expect(result.source.decodedFields).toEqual(["bondMarginWidthPx"]);
  });

  it("ignores HeaderPosition instead of decoding it as a multiple-bond gap", () => {
    const result = importChemDrawStyleSheet(new Uint8Array([
      ...syntheticCdsFixture(["Header Only.cds"]),
      ...fixed16Property(0x0816, 36)
    ]));

    expect(result.source.decodedFields).not.toContain("multipleBondGapPx");
    expect(result.preset.drawing.multipleBondGapPx).toBeCloseTo(3.456, 3);
  });

  it("ignores a negative bond length instead of reading its 16.16 value as unsigned", () => {
    const result = importChemDrawStyleSheet(new Uint8Array([
      ...syntheticCdsFixture(["Negative Bonds.cds"]),
      ...fixed16Property(0x0805, -14.4)
    ]));

    expect(result.source.decodedFields).not.toContain("bondLengthPx");
    expect(result.preset.drawing.bondLengthPx).toBe(19.2);
  });

  it("keeps the metadata-only fallback for .cds files without supported drawing records", () => {
    const result = importChemDrawStyleSheet(
      syntheticCdsFixture(["ChemDraw 10.0", "Synthetic Style.cds", "Arial"])
    );

    expect(result.source.decodedFields).toEqual([]);
    expect(result.warnings).toContainEqual({
      code: "style.cds.partial_binary_decode",
      message: "Imported .cds style-sheet identity/font metadata and applied ChemDraft-supported drawing defaults; other settings in the file were not read."
    });
  });

  it("rejects inputs without the ChemDraw style-sheet header", () => {
    expect(() => importChemDrawStyleSheet("not a cds file")).toThrow(
      "Unsupported style sheet: expected a .cds header."
    );
  });
});
