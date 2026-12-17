import { measureNativeTextSpanLineWidth, nativeTextCharacterWidthFactor, nativeTextScriptFontScale } from "@chemdraft/layout-engine";
import { describe, expect, it } from "vitest";
import { createEmptyDocument, nativeTextStyleFromObjectStyle, type ElectronMarkObject, type TextSpan, type MoleculeObject } from "@chemdraft/chem-core";
import { layoutGrid } from "../src/gridLayout";
import { estimateNativeTextLineWidth, estimateNativeTextSpanLineWidth, nativeTextObjectSizeForSpanLines, nativeTextObjectSizeForText, insertNativeTextObject } from "../src/textObjects";

describe("grid object ids", () => {
  it.each([true, false])("preserves the pre-move CLI allocation sequence (all labels: %s)", (allLabels) => {
    const entries = ["A", "B", "C"].map((label, index) => ({
      molecule: {
        id: `source_${index}`, type: "molecule", x: 0, y: 0, width: 40, height: 20,
        rotation: 0, style: {}, structureFormat: "smiles", structure: "C",
        atoms: [{ id: "a", element: "C", x: 0, y: 0, formalCharge: 0 }],
        bonds: [], superatoms: [], rGroups: []
      } satisfies MoleculeObject,
      bounds: { minX: 0, minY: 0, maxX: 40, maxY: 20 },
      label: allLabels || index !== 1 ? label : null
    }));
    const layout = layoutGrid({ entries, columns: 2, gutter: 32, anchor: { x: 24, y: 24 }, pageWidth: 800 });

    // Before the move, the CLI appended each molecule, then called insertNativeTextObject.
    let previous = createEmptyDocument({ title: "ChemDraft grid" });
    entries.forEach((entry, index) => {
      const page = previous.pages[0]!;
      previous = { ...previous, pages: [{ ...page, objects: [...page.objects, layout.molecules[index]!] }] };
      if (entry.label !== null) previous = insertNativeTextObject(previous, { x: 24, y: 24 }, entry.label);
    });
    const ids = layout.document.pages[0]!.objects.map(object => object.id);
    expect(ids).toEqual(previous.pages[0]!.objects.map(object => object.id));
    expect(ids).toEqual(allLabels
      ? ["mol_grid_001", "text_002", "mol_grid_002", "text_004", "mol_grid_003", "text_006"]
      : ["mol_grid_001", "text_002", "mol_grid_002", "mol_grid_003", "text_005"]);
  });
});

describe("grid radical marks", () => {
  const molecule: MoleculeObject = {
    id: "source", type: "molecule", x: 0, y: 0, width: 40, height: 20,
    rotation: 0, style: {}, structureFormat: "smiles", structure: "C",
    atoms: [{ id: "a", element: "C", x: 0, y: 0, formalCharge: 0, markRadicals: 1 }],
    bonds: [], superatoms: [], rGroups: []
  };
  const dot: ElectronMarkObject = {
    id: "source_a_radical_1", type: "electron-mark", markKind: "radical-dot", x: 10, y: -20,
    width: 18, height: 18, rotation: 0, style: { source: "chemdraft-native-charge" },
    anchor: { kind: "atom", objectId: molecule.id, atomId: "a" }, atomAssociation: "explicit"
  };
  const options = { columns: 2, gutter: 32, anchor: { x: 24, y: 24 }, pageWidth: 800 };
  const entries = ["A", "B"].map(label => ({
    molecule, marks: [dot], label, bounds: { minX: 0, minY: 0, maxX: 40, maxY: 20 }
  }));

  it("places each entry's marks with its molecule even when source ids repeat", () => {
    const layout = layoutGrid({ ...options, entries });
    const [a, b] = layout.molecules;
    const [labelA, labelB] = layout.labels;
    expect(layout.document.pages[0]!.objects.map(object => object.type)).toEqual([
      "molecule", "electron-mark", "text", "molecule", "electron-mark", "text"
    ]);
    expect(layout.document.pages[0]!.objects).toEqual([a, layout.marks[0], labelA, b, layout.marks[1], labelB]);
    expect(layout.marks.map(mark => mark.id)).toEqual(["mol_grid_001_a_radical_1", "mol_grid_002_a_radical_1"]);
    layout.marks.forEach((mark, index) => {
      const owner = layout.molecules[index]!;
      expect(mark.anchor).toEqual({ kind: "atom", objectId: owner.id, atomId: "a" });
      expect(mark.x - owner.atoms[0]!.x).toBe(10);
      expect(mark.y - owner.atoms[0]!.y).toBe(-20);
    });
    expect(layoutGrid({ ...options, entries: entries.map(entry => ({ ...entry, marks: undefined })) }).marks).toEqual([]);
  });

  it("refuses a mark anchored to another molecule", () => {
    const wrong = { ...dot, anchor: { ...dot.anchor, objectId: "other" } };
    expect(() => layoutGrid({ ...options, entries: [{ ...entries[0]!, marks: [wrong] }, entries[1]!] })).toThrow(
      expect.objectContaining({
        name: "RadicalRepresentationError", radicalRepresentationRefusal: true,
        message: 'Grid entry 1: electron mark "source_a_radical_1" is not anchored to its molecule.'
      })
    );
  });

  it("prefixes custom mark ids and suffixes repeated ids", () => {
    const first = { ...dot, id: "custom" };
    const second = { ...dot, id: "source_custom" };
    const layout = layoutGrid({ ...options, entries: [{ ...entries[0]!, marks: [first, second] }] });
    expect(layout.marks.map(mark => mark.id)).toEqual(["mol_grid_001_custom", "mol_grid_001_custom_"]);
  });
});

describe("shared text sizing", () => {
  it.each(["Installed face, Arial", "Helvetica Neue", "Menlo", "Monaco", "Consolas", "sans-serif", "serif", "monospace"])(
    "sizes new grid labels moderately for %s", fontFamily => {
      const molecule: MoleculeObject = {
        id: "source", type: "molecule", x: 0, y: 0, width: 40, height: 20,
        rotation: 0, style: {}, structureFormat: "smiles", structure: "C",
        atoms: [{ id: "a", element: "C", x: 0, y: 0, formalCharge: 0 }], bonds: [], superatoms: [], rGroups: []
      };
      const layout = layoutGrid({ style: "document", textStyle: { fontFamily, fontSizePx: 18 },
        entries: [{ molecule, bounds: { minX: 0, minY: 0, maxX: 40, maxY: 20 }, label: "HiAW" }],
        columns: 1, gutter: 32, anchor: { x: 24, y: 24 }, pageWidth: 800 });
      // .815 + .601 + .723 + .976 em, plus existing 6 px box padding.
      expect(layout.labels[0]!.width).toBe(62.07);
      expect(layout.document.pages[0]!.width).toBe(142.07);
      expect(layout.labels[0]!.text).toBe("HiAW");
    }
  );
  it("delegates line and span sizing to metrics without narrowing any legacy line", () => {
    const style = nativeTextStyleFromObjectStyle({ fontSizePx: 18, letterSpacingPx: 1 });
    for (const text of ["CCCCCCCCC", "iiii", "MW% 123", "hé🧪", "\t", ""]) {
      const spans: TextSpan[] = [{ text, script: "normal", style: {} }];
      const legacy = [...text].reduce((sum, char, index) =>
        sum + 18 * nativeTextCharacterWidthFactor(char) + (index > 0 ? 1 : 0), 0);
      expect(estimateNativeTextSpanLineWidth(spans, style)).toBe(measureNativeTextSpanLineWidth(spans, style));
      expect(estimateNativeTextLineWidth(text, style)).toBeGreaterThanOrEqual(legacy);
      expect(nativeTextObjectSizeForText(text, style).width).toBeGreaterThanOrEqual(Math.max(36, legacy + 6));
    }
    const spans: TextSpan[] = [
      { text: "CC", script: "normal", style: { fontWeight: 700, fontSizePx: 24 } },
      { text: "C", script: "subscript", style: { letterSpacingPx: 2 } }
    ];
    const legacy = 24 * 0.62 * 2 + 1 + 18 * nativeTextScriptFontScale * 0.62 + 2;
    const measured = measureNativeTextSpanLineWidth(spans, style);
    expect(estimateNativeTextSpanLineWidth(spans, style)).toBe(measured);
    expect(measured).toBeGreaterThanOrEqual(legacy);
    expect(nativeTextObjectSizeForSpanLines([spans], style).contentWidth).toBe(measured);
    expect(nativeTextObjectSizeForSpanLines([spans], style).width).toBeCloseTo(measured + 6, 2);
    expect(nativeTextObjectSizeForText("CCC", style, { spans }).width).toBeCloseTo(measured + 6, 2);
    expect(nativeTextObjectSizeForText("CCCCCCCCC", { fontSizePx: 18 }).width).toBe(123.13);
    expect(nativeTextObjectSizeForText("CCCCCCCCC", style, {
      spans: [{ text: "CCCCCCCCC", script: "subscript", style: {} }]
    }).width).toBeGreaterThanOrEqual(nativeTextObjectSizeForText("CCCCCCCCC", style).width);
  });
});
