import { describe, expect, it } from "vitest";
import {
  Acs1996StylePreset,
  ChemDraftSyntheticStylePreset,
  DocumentStylePreset,
  createEmptyDocument,
  stylePresetToObjectStyle,
  type ChemDraftStylePreset,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { nativeMultipleBondGapPx, planPageSvgRender } from "./index";
import { elementFragments } from "./testing";

interface BondLines {
  primary: { x1: number; y1: number; x2: number; y2: number };
  secondary: { x1: number; y1: number; x2: number; y2: number };
  fromInset: number;
  toInset: number;
  secondaryLength: number;
}

function regularRing(preset: ChemDraftStylePreset, size: number, labelledFrom = false): MoleculeObject {
  const bondLength = preset.drawing.bondLengthPx;
  const radius = bondLength / (2 * Math.sin(Math.PI / size));
  const atoms = Array.from({ length: size }, (_, index) => {
    const angle = -Math.PI / 2 + index * 2 * Math.PI / size;
    return {
      id: `a${index}`,
      element: labelledFrom && index === 0 ? "N" : "C",
      x: 200 + radius * Math.cos(angle),
      y: 200 + radius * Math.sin(angle),
      formalCharge: 0
    };
  });
  return {
    id: "ring",
    type: "molecule",
    x: 100,
    y: 100,
    width: 200,
    height: 200,
    rotation: 0,
    style: stylePresetToObjectStyle(preset),
    structureFormat: "smiles",
    structure: "",
    atoms,
    bonds: atoms.map((atom, index) => ({
      id: `b${index}`,
      fromAtomId: atom.id,
      toAtomId: atoms[(index + 1) % size]!.id,
      order: index === 0 || (size === 6 && index % 2 === 0) ? "double" : "single"
    })),
    superatoms: [],
    rGroups: []
  };
}

function renderedBond(molecule: MoleculeObject, bondId = "b0"): BondLines {
  const page = createEmptyDocument().pages[0]!;
  page.objects = [molecule];
  const fragments = planPageSvgRender(page).fragments.flatMap(elementFragments)
    .filter(fragment => fragment.attrs["data-bond-id"] === bondId
      && String(fragment.attrs.class).split(" ").includes("native-bond-line"));
  const read = (segment: "primary" | "secondary") => {
    const fragment = fragments.find(candidate => candidate.attrs["data-bond-segment"] === segment);
    if (!fragment) throw new Error(`Missing ${segment} line for ${bondId}`);
    return {
      x1: Number(fragment.attrs.x1), y1: Number(fragment.attrs.y1),
      x2: Number(fragment.attrs.x2), y2: Number(fragment.attrs.y2)
    };
  };
  const primary = read("primary");
  const secondary = read("secondary");
  const dx = primary.x2 - primary.x1;
  const dy = primary.y2 - primary.y1;
  const primaryLength = Math.hypot(dx, dy);
  const unit = { x: dx / primaryLength, y: dy / primaryLength };
  return {
    primary,
    secondary,
    fromInset: (secondary.x1 - primary.x1) * unit.x + (secondary.y1 - primary.y1) * unit.y,
    toInset: (primary.x2 - secondary.x2) * unit.x + (primary.y2 - secondary.y2) * unit.y,
    secondaryLength: Math.hypot(secondary.x2 - secondary.x1, secondary.y2 - secondary.y1)
  };
}

describe("publisher-preset ring inner lines", () => {
  it("cuts a benzene inner line at the neighboring inner-line intersections", () => {
    const molecule = regularRing(Acs1996StylePreset, 6);
    const lines = renderedBond(molecule);
    const gap = nativeMultipleBondGapPx(Acs1996StylePreset.drawing);
    const expectedInset = gap / Math.tan(120 * Math.PI / 360);

    expect(lines.fromInset).toBeCloseTo(expectedInset, 3);
    expect(lines.toInset).toBeCloseTo(expectedInset, 3);
    expect(lines.secondaryLength / Acs1996StylePreset.drawing.bondLengthPx)
      .toBeCloseTo(0.792, 3);
  });

  it("uses gap times cotangent(54 degrees) at each end in a regular five-membered ring", () => {
    const molecule = regularRing(Acs1996StylePreset, 5);
    const lines = renderedBond(molecule);
    const expectedInset = nativeMultipleBondGapPx(Acs1996StylePreset.drawing) * Math.tan(36 * Math.PI / 180);

    expect(lines.fromInset).toBeCloseTo(expectedInset, 3);
    expect(lines.toInset).toBeCloseTo(expectedInset, 3);
  });

  it("skips the label-clipped nitrogen end and still cuts the carbon corner", () => {
    const molecule = regularRing(Acs1996StylePreset, 5, true);
    const lines = renderedBond(molecule);
    const expectedCarbonInset = nativeMultipleBondGapPx(Acs1996StylePreset.drawing) * Math.tan(36 * Math.PI / 180);

    expect(lines.fromInset).toBeCloseTo(0, 6);
    expect(lines.toInset).toBeCloseTo(expectedCarbonInset, 3);
    expect(lines.secondaryLength).toBeLessThan(Math.hypot(
      lines.primary.x2 - lines.primary.x1,
      lines.primary.y2 - lines.primary.y1
    ));
  });

  it("ignores a nearly collinear neighbor instead of producing non-finite insets", () => {
    const bondLength = Acs1996StylePreset.drawing.bondLengthPx;
    const molecule: MoleculeObject = {
      id: "nearly-collinear",
      type: "molecule",
      x: 50,
      y: 100,
      width: 100,
      height: 100,
      rotation: 0,
      style: stylePresetToObjectStyle(Acs1996StylePreset),
      structureFormat: "smiles",
      structure: "CC=C",
      atoms: [
        { id: "a", element: "C", x: 100, y: 200, formalCharge: 0 },
        { id: "b", element: "C", x: 100 + bondLength, y: 200, formalCharge: 0 },
        { id: "n", element: "C", x: 109.6, y: 200 + 1e-8, formalCharge: 0 }
      ],
      bonds: [
        { id: "ab", fromAtomId: "a", toAtomId: "b", order: "double", display: { doubleBondSide: "left" } },
        { id: "an", fromAtomId: "a", toAtomId: "n", order: "single" }
      ],
      superatoms: [],
      rGroups: []
    };
    const lines = renderedBond(molecule, "ab");

    for (const coordinate of Object.values(lines.primary).concat(Object.values(lines.secondary))) {
      expect(Number.isFinite(coordinate)).toBe(true);
    }
    expect(lines.fromInset).toBeCloseTo(0, 6);
    expect(lines.secondaryLength).toBeCloseTo(bondLength, 6);
  });

  it("scales both geometric insets proportionally to retain 25% of the actual long bond", () => {
    const style = Acs1996StylePreset.drawing;
    const bondLength = 40;
    const angle = 10 * Math.PI / 180;
    const molecule: MoleculeObject = {
      id: "acute",
      type: "molecule",
      x: 50,
      y: 100,
      width: 200,
      height: 150,
      rotation: 0,
      style: stylePresetToObjectStyle(Acs1996StylePreset),
      structureFormat: "smiles",
      structure: "CC=CC",
      atoms: [
        { id: "a", element: "C", x: 100, y: 200, formalCharge: 0 },
        { id: "b", element: "C", x: 100 + bondLength, y: 200, formalCharge: 0 },
        { id: "an", element: "C", x: 100 + bondLength * Math.cos(angle), y: 200 + bondLength * Math.sin(angle), formalCharge: 0 },
        { id: "bn", element: "C", x: 100 + bondLength * (1 - Math.cos(angle)), y: 200 + bondLength * Math.sin(angle), formalCharge: 0 }
      ],
      bonds: [
        { id: "ab", fromAtomId: "a", toAtomId: "b", order: "double", display: { doubleBondSide: "left" } },
        { id: "aan", fromAtomId: "a", toAtomId: "an", order: "single" },
        { id: "bbn", fromAtomId: "b", toAtomId: "bn", order: "single" }
      ],
      superatoms: [],
      rGroups: []
    };
    const lines = renderedBond(molecule, "ab");

    expect(lines.secondaryLength).toBeCloseTo(bondLength * 0.25, 3);
    expect(lines.fromInset).toBeCloseTo(lines.toInset, 3);
    expect(lines.fromInset + lines.toInset).toBeCloseTo(bondLength * 0.75, 3);
  });

  it("applies a custom molecule-level inset at both ends of an ACS benzene double bond", () => {
    const molecule = regularRing(Acs1996StylePreset, 6);
    molecule.style.doubleBondInsetPx = 2;
    const lines = renderedBond(molecule);

    expect(lines.fromInset).toBeCloseTo(2, 6);
    expect(lines.toInset).toBeCloseTo(2, 6);
  });

  it("keeps the geometric inset when a molecule stores the preset's own value", () => {
    const molecule = regularRing(Acs1996StylePreset, 6);
    molecule.style.doubleBondInsetPx = Acs1996StylePreset.drawing.doubleBondInsetPx;
    const lines = renderedBond(molecule);
    const expectedInset = nativeMultipleBondGapPx(Acs1996StylePreset.drawing) / Math.tan(120 * Math.PI / 360);

    expect(lines.fromInset).toBeCloseTo(expectedInset, 6);
    expect(lines.toInset).toBeCloseTo(expectedInset, 6);
  });

  it("keeps an explicit per-bond inset ahead of the molecule-level value", () => {
    const molecule = regularRing(Acs1996StylePreset, 6);
    molecule.style.doubleBondInsetPx = 2;
    molecule.style.bondDoubleBondInsets = { b0: 1.25 };
    const lines = renderedBond(molecule);

    expect(lines.fromInset).toBeCloseTo(1.25, 6);
    expect(lines.toInset).toBeCloseTo(1.25, 6);
  });

  it.each([ChemDraftSyntheticStylePreset, DocumentStylePreset])("keeps $name's fixed 4.5-unit inset and 13-unit minimum", preset => {
    const ring = regularRing(preset, 6);
    const ringLines = renderedBond(ring);
    expect(ringLines.fromInset).toBeCloseTo(4.5, 3);
    expect(ringLines.toInset).toBeCloseTo(4.5, 3);

    const labelled = regularRing(preset, 5, true);
    const labelledLines = renderedBond(labelled);
    const trimmedLength = Math.hypot(
      labelledLines.primary.x2 - labelledLines.primary.x1,
      labelledLines.primary.y2 - labelledLines.primary.y1
    );
    const legacyInset = Math.min(4.5, Math.max(0, (trimmedLength - 13) / 2));
    expect(labelledLines.fromInset).toBeCloseTo(legacyInset, 3);
    expect(labelledLines.toInset).toBeCloseTo(legacyInset, 3);
  });
});
