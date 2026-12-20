import { describe, expect, it } from "vitest";
import { Acs1996StylePreset, CdxmlImportedStylePresetId, DocumentStylePreset, RscJournalStylePreset, createEmptyDocument,
  readDocument, readSerializedDocument, serializeDocument,
  stylePresetToObjectStyle, type ChemDraftStylePreset, type MoleculeObject } from "@chemdraft/chem-core";
import { nativeMoleculeBondDrawingStyle, nativeMultipleBondGapPx, planPageSvgRender } from "./index";
import { elementFragments } from "./testing";

/** A style opened from a CDXML file that matches no core preset (#655 b round 22): BondLength 30, LineWidth 1,
 *  BoldWidth 4, HashSpacing 2.7 and BondSpacing 12 % over Document style, as cdx-compat opens it. */
const OpenedFileStyle: ChemDraftStylePreset = {
  id: CdxmlImportedStylePresetId, name: "Opened file's style", source: "imported", sourceFormat: "CDXML",
  drawing: { ...DocumentStylePreset.drawing, stylePresetId: CdxmlImportedStylePresetId, bondLengthPx: 40, bondStrokeWidthPx: 1.3333,
    bondBoldWidthPx: 5.3333, bondHashSpacingPx: 3.6, bondSpacingMode: "percent", bondSpacingPercent: 12, multipleBondGapPx: 4.8 }
};

describe.each([Acs1996StylePreset, RscJournalStylePreset, OpenedFileStyle])("$name geometry", preset => {
  function render(bondStyle: "wedge" | "hashed" | undefined, order: "single" | "double" = "single",
    forwardCompatibleRoundTrip = false) {
    const document = createEmptyDocument();
    const molecule: MoleculeObject = {
      id: "m", type: "molecule", x: 100, y: 100, width: preset.drawing.bondLengthPx, height: 10, rotation: 0,
      style: stylePresetToObjectStyle(preset), structure: "CC", structureFormat: "smiles", superatoms: [], rGroups: [],
      atoms: [{ id: "a", element: "C", x: 100, y: 100, formalCharge: 0 },
        { id: "b", element: "C", x: 100 + preset.drawing.bondLengthPx, y: 100, formalCharge: 0 }],
      bonds: [{ id: "ab", fromAtomId: "a", toAtomId: "b", order,
        display: { ...(bondStyle ? { bondStyle } : {}), ...(order === "double" ? { doubleBondSide: "center" as const } : {}) } }]
    };
    document.pages[0]!.objects = [molecule];
    if (forwardCompatibleRoundTrip) {
      const opened = readDocument({ ...document, formatVersion: "1.3.0", minAppVersion: "1.3.0",
        futureSettings: { kept: true } }).document;
      const reopened = readSerializedDocument(serializeDocument(opened));
      expect(reopened.formatVersion).toBe("1.3.0");
      return planPageSvgRender(reopened.document.pages[0]!).fragments.flatMap(elementFragments);
    }
    return planPageSvgRender(document.pages[0]!).fragments.flatMap(elementFragments);
  }

  it("draws the broad wedge end at the explicit publisher bold width", () => {
    const wedge = render("wedge").find(fragment => fragment.tag === "polygon" && fragment.attrs["data-bond-id"] === "ab")!;
    const points = String(wedge.attrs.points).split(/\s+/).map(point => point.split(",").map(Number));
    expect(Math.hypot(points[1]![0]! - points[2]![0]!, points[1]![1]! - points[2]![1]!))
      .toBeCloseTo(preset.drawing.bondBoldWidthPx, 2);
  });

  it("keeps the publisher wedge width after a forward-compatible round trip", () => {
    const wedge = render("wedge", "single", true)
      .find(fragment => fragment.tag === "polygon" && fragment.attrs["data-bond-id"] === "ab")!;
    const points = String(wedge.attrs.points).split(/\s+/).map(point => point.split(",").map(Number));
    expect(Math.hypot(points[1]![0]! - points[2]![0]!, points[1]![1]! - points[2]![1]!))
      .toBeCloseTo(preset.drawing.bondBoldWidthPx, 2);
  });

  it("uses the explicit broad width and the sourced spacing for hashed wedges", () => {
    const hashes = render("hashed").filter(fragment => fragment.tag === "line" && fragment.attrs.class === "native-bond-hash");
    const lengths = hashes.map(({ attrs }) => Math.hypot(Number(attrs.x2) - Number(attrs.x1), Number(attrs.y2) - Number(attrs.y1)));
    expect(hashes).toHaveLength(Math.round(preset.drawing.bondLengthPx / preset.drawing.bondHashSpacingPx));
    expect(lengths.at(-1)).toBeCloseTo(preset.drawing.bondBoldWidthPx, 2);
    expect(lengths[0]).toBeLessThan(lengths.at(-1)!);
    for (const hash of hashes) expect(Number(hash.attrs["stroke-width"])).toBeCloseTo(preset.drawing.bondStrokeWidthPx, 2);
  });

  it("renders the percent double-bond gap through the shared page plan", () => {
    const lines = render(undefined, "double").filter(fragment => fragment.tag === "line" && fragment.attrs["data-bond-id"] === "ab"
      && String(fragment.attrs.class).split(" ").includes("native-bond-line"));
    expect(lines).toHaveLength(2);
    const gap = Math.abs(Number(lines[0]!.attrs.y1) - Number(lines[1]!.attrs.y1));
    expect(gap).toBeCloseTo(preset.drawing.bondLengthPx * preset.drawing.bondSpacingPercent / 100, 2);
    expect(gap).toBeCloseTo(nativeMultipleBondGapPx(preset.drawing), 2);
  });
});

describe("a file's own style keeps a BoldWidth the file states for bold bonds", () => {
  it("even where it equals the default preset's width scaled to the line width", () => {
    // 2.4 px bold at a 1 px line is the default preset's 4.8 px at its 2 px line: a comparison with the default
    // preset once replaced it with the computed bold width. The style is stated over Document style, and is compared
    // with Document style's width as Document style compares it (#655 b round 23): at a 1 px line that is 2.0 px.
    const molecule: MoleculeObject = {
      id: "m", type: "molecule", x: 100, y: 100, width: 40, height: 10, rotation: 0,
      style: { ...stylePresetToObjectStyle(OpenedFileStyle), bondStrokeWidthPx: 1, bondBoldWidthPx: 2.4 },
      structure: "CC", structureFormat: "smiles", superatoms: [], rGroups: [],
      atoms: [{ id: "a", element: "C", x: 100, y: 100, formalCharge: 0 }, { id: "b", element: "C", x: 140, y: 100, formalCharge: 0 }],
      bonds: [{ id: "ab", fromAtomId: "a", toAtomId: "b", order: "single", display: { bondStyle: "bold" } }]
    };
    expect(nativeMoleculeBondDrawingStyle(molecule, "ab").bondBoldWidthPx).toBe(2.4);
  });
});
