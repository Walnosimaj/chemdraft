// The CLI's render bounds follow the drawn label (docs/plans/PLANS.md, label anchoring): a group label anchored
// on its atom ("MeO" with its bond on the right) reaches the other way from its atom than the old
// centred label did, and the rendered image must still hold all of it.

import { createEmptyDocument, nativeDrawingStyleFromObjectStyle, TextObjectSchema, type ChemDraftDocument } from "@chemdraft/chem-core";
import { atomLabelLayout, planMoleculeAtomLabels, textVisualBoundsForPageFit, transformPointForObject } from "@chemdraft/layout-engine";
import { describe, expect, it } from "vitest";

import { documentVisualBounds } from "./document";

function methoxyDocument(carbonX: number): ChemDraftDocument {
  const document = createEmptyDocument({ title: "Label Bounds", now: "2026-10-10T00:00:00.000Z" });
  return {
    ...document,
    pages: [{
      ...document.pages[0]!,
      objects: [{
        id: "mol", type: "molecule", x: 200, y: 280, width: 120, height: 40, rotation: 0,
        style: { source: "chemdraft-native-drawing" },
        structureFormat: "smiles", structure: "", superatoms: [], rGroups: [],
        atoms: [
          { id: "ome", element: "OMe", x: 260, y: 300, formalCharge: 0, labelLiteral: true },
          { id: "c1", element: "C", x: carbonX, y: 300, formalCharge: 0 }
        ],
        bonds: [{ id: "b1", fromAtomId: "ome", toAtomId: "c1", order: "single" }]
      }]
    }]
  };
}

describe("CLI render bounds hold an anchored group label", () => {
  it.each([false, true])("ignores nested invisible group frames (includeObjectFrames=%s)", (includeObjectFrames) => {
    const document = methoxyDocument(300);
    const page = document.pages[0]!;
    page.objects.push({
      id: "caption", type: "text", text: "Label", spans: [],
      x: 220, y: 350, width: 80, height: 20, rotation: 0, style: {}
    });
    const expected = documentVisualBounds(document, includeObjectFrames);
    page.objects.push({
      id: "inner", type: "group", childObjectIds: ["mol", "caption"],
      x: 200, y: 280, width: 120, height: 90, rotation: 0, style: {}
    }, {
      // A stale outer wrapper must not change the crop either.
      id: "outer", type: "group", childObjectIds: ["inner", "caption"],
      x: -1000, y: -1000, width: 2000, height: 2000, rotation: 0, style: {}
    });
    expect(documentVisualBounds(document, includeObjectFrames)).toEqual(expected);
  });

  it.each([
    ["right", 300, "MeO"],
    ["left", 220, "OMe"]
  ] as const)("OMe with its bond on the %s (carbon at x=%d), drawn %s", (side, carbonX, drawn) => {
    const document = methoxyDocument(carbonX);
    const molecule = document.pages[0]!.objects[0]!;
    if (molecule.type !== "molecule") throw new Error("Expected the molecule.");
    const plan = planMoleculeAtomLabels(molecule).find((candidate) => candidate.atom.id === "ome")!;
    expect(plan.label).toBe(drawn);
    const left = plan.anchor.x + plan.layout.bounds.x;
    const right = left + plan.layout.bounds.width;
    const bounds = documentVisualBounds(document);
    expect(bounds.minX).toBeLessThanOrEqual(left + 0.001);
    expect(bounds.maxX).toBeGreaterThanOrEqual(right - 0.001);
    // It reaches away from its bond, unlike the old centred label.
    const centred = atomLabelLayout("OMe", nativeDrawingStyleFromObjectStyle(molecule.style)).bounds;
    if (side === "right") expect(left).toBeLessThan(260 + centred.x);
    else expect(right).toBeGreaterThan(260 + centred.x + centred.width);
  });
});

// #766: the CLI crop measured a text box by its stored frame, cutting the lines painted past it, and a turned
// molecule's labels unturned.
describe("CLI render bounds hold what is drawn past a stored frame", () => {
  it("holds a text box's overflowing lines, and keeps a fitting box's frame", () => {
    const document = methoxyDocument(300);
    const page = document.pages[0]!;
    const caption = TextObjectSchema.parse({ id: "caption", type: "text", text: "MMMMM\nMMMMM\nMMMMM",
      x: 100, y: 400, width: 20, height: 20, rotation: 0, spans: [],
      style: { fontFamily: "Courier New", fontSizePx: 20, lineHeight: 1, paragraphSpacingPx: 0 } });
    page.objects.push(caption);
    const drawn = textVisualBoundsForPageFit(caption);
    expect(drawn.y + drawn.height).toBeGreaterThan(caption.y + caption.height + 20);
    const bounds = documentVisualBounds(document);
    expect(bounds.maxY).toBeGreaterThanOrEqual(drawn.y + drawn.height - 1e-9);
    expect(bounds.maxX).toBeGreaterThanOrEqual(Math.min(drawn.x + drawn.width, 300) - 1e-9);
    const fitting = { ...caption, text: "M", width: 300, height: 300 };
    expect(textVisualBoundsForPageFit(fitting)).toEqual({ x: 100, y: 400, width: 300, height: 300 });
  });

  it("holds a turned molecule's label where it is drawn", () => {
    const document = methoxyDocument(300);
    const molecule = document.pages[0]!.objects[0]!;
    if (molecule.type !== "molecule") throw new Error("Expected the molecule.");
    Object.assign(molecule, { rotation: 90 });
    const plan = planMoleculeAtomLabels(molecule).find((candidate) => candidate.atom.id === "ome")!;
    const box = plan.layout.bounds;
    const corners = [
      { x: plan.anchor.x + box.x, y: plan.anchor.y + box.y },
      { x: plan.anchor.x + box.x + box.width, y: plan.anchor.y + box.y + box.height }
    ].map((point) => transformPointForObject(molecule, point));
    const bounds = documentVisualBounds(document);
    for (const corner of corners) {
      expect(bounds.minY).toBeLessThanOrEqual(corner.y + 1e-9);
      expect(bounds.maxY).toBeGreaterThanOrEqual(corner.y - 1e-9);
    }
  });
});
