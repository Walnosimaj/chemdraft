import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { nativeTextSubscriptBottomEm } from "./textMetrics";
import {
  ChemDraftSyntheticStylePreset,
  SketchStylePreset,
  DocumentPageSchema,
  createEmptyDocument,
  nativeDrawingStyleFromObjectStyle,
  stylePresetToObjectStyle,
  type DocumentObject,
  type DocumentPage,
  type ElectronMarkObject,
  type GraphicObject,
  type MoleculeObject
} from "@chemdraft/chem-core";
import {
  atomDisplayLabel,
  atomDegrees,
  atomLabelAnchorOffset,
  atomLabelLayout,
  atomLabelGlyphBounds,
  moleculeDrawnBounds,
  moleculeDrawnBoundsLimit,
  moleculeSelectionBounds,
  atomLabelRunAdvance,
  atomLabelHaloWidthPx,
  averageDefinedDepthWeights,
  bondRefKey,
  crossingPairKey,
  depthCuedLabelColor,
  depthCuedLabelScale,
  dativeDeprotonationCount,
  doubleBondSecondaryFlushEnds,
  findNearestAtomAtPoint,
  findNearestBondHit,
  findNearestAtomHit,
  nativeMoleculeRings,
  nativeMoleculeBondDrawingStyle,
  nativeMoleculeRingAtPoint,
  NativeAtomLabelStyleMapKeys,
  planBondExtension,
  bondGrowthAngleDegrees,
  linearBondGrowthAimDegrees,
  ringAttachmentAngleMetrics,
  ringAttachmentCenterAngle,
  ringAttachmentIsClear,
  ringAttachmentRotationAims,
  selectRingAttachmentRotation,
  planNativeArtVisual,
  planPageSvgRender,
  planMoleculeAtomLabels,
  planFreeformBondExtension,
  aimPlacementVertices,
  placementAimDegrees,
  planReactionArrowGeometry,
  bracketGlyphPathD,
  importedRingDoubleBondPlacements,
  reconcileRingDoubleBondSides,
  ringInteriorDoubleBondSides,
  type ResolvedBondCrossing,
  type BondExtensionPlanningInput,
  type PageSvgElementFragment,
  type PageSvgFragment
} from "./index";
import { elementFragments } from "./testing";
import { patrickHandAdvances, patrickHandInkBounds } from "./patrickHandMetrics.generated";
import { presetRenderingCases, presetRenderingMolecule } from "./presetRendering.fixture";

const baseInput = {
  atoms: [
    { id: "atom_001", x: 160, y: 220 },
    { id: "atom_002", x: 240, y: 220 }
  ],
  bonds: [{ fromAtomId: "atom_001", toAtomId: "atom_002" }],
  bondLength: 80,
  hitRadius: 104,
  pageBounds: { x: 0, y: 0, width: 816, height: 1056 },
  objectBounds: { x: 152, y: 204, width: 96, height: 32 }
} satisfies Omit<BondExtensionPlanningInput, "clickPoint">;

describe("preset colour and handwriting regression coverage", () => {
  it.each(presetRenderingCases)("$name resolves sparse bond and atom colours for every ink layer", ({ style }) => {
    const variants = [undefined, "double", "triple", "wedge", "hashed", "dashed", "bold"] as const;
    for (const variant of variants) {
      const molecule = presetRenderingMolecule(style,
        variant && variant !== "double" && variant !== "triple" ? { bondStyle: variant } : undefined,
        variant === "double" || variant === "triple" ? variant : "single");
      const ink = planPageSvgRender(pageWithObjects([molecule])).fragments.flatMap(elementFragments);
      const bonds = ink.filter(f => f.tag !== "g" && (String(f.attrs.class).includes("native-bond-line") || f.attrs.class === "native-bond-hash"));
      const rough = ink.filter(f => f.attrs.class === "native-molecule-sketch");
      expect(bonds.length + rough.length).toBeGreaterThan(0);
      for (const fragment of bonds) {
        const color = fragment.attrs[fragment.tag === "polygon" ? "fill" : "stroke"];
        expect(color).toBe(fragment.key.includes("-b0-") ? "#c03080" : "#126082");
      }
      for (const fragment of rough) {
        const numbers = String(fragment.attrs.d).match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi)!.map(Number);
        const xs = numbers.filter((_, index) => index % 2 === 0);
        const targetBond = Math.min(...xs) < 200;
        if (targetBond) expect(Math.max(...xs)).toBeLessThan(200);
        const color = fragment.attrs.stroke === "none" ? fragment.attrs.fill : fragment.attrs.stroke;
        expect(color).toBe(targetBond ? "#c03080" : "#126082");
      }
      expect(ink.find(f => f.key === `label-${molecule.id}-o`)?.attrs.fill).toBe("#267a38");
      expect(ink.find(f => f.key === `label-${molecule.id}-n`)?.attrs.fill).toBe("#126082");
    }
  });

  it.each(["C", "HC", "CH3", "H3C", "13CH2+", "CH2-", "Mg", "gyp", "j", "Cl", "OMe"])(
    "encloses Patrick Hand's actual ink for %s in every label alignment", label => {
      for (const alignment of ["automatic", "left", "center", "right"] as const) {
        for (const anchor of [undefined, { side: "start", length: 1 }, { side: "end", length: 1 }] as const) {
          const drawing = { ...SketchStylePreset.drawing, atomLabelPaddingPx: 0, atomLabelAlignment: alignment };
          const layout = atomLabelLayout(label, drawing, anchor);
          for (const run of layout.runs) {
            // A charge sign is drawn at 0.75 of the label (#655 b), a mass number at 0.88, a subscript at 0.72.
            const size = drawing.atomLabelFontSizePx * (run.script === "normal" ? 1
              : run.script === "superscript" ? (/[+-]/.test(run.text) ? 0.75 : 0.88) : 0.72);
            const advance = [...run.text].reduce((sum, ch) => sum + patrickHandAdvances[ch.codePointAt(0)!]!, 0) * size;
            let cursor = run.x - (run.textAnchor === "middle" ? advance / 2 : run.textAnchor === "end" ? advance : 0);
            for (const ch of run.text) {
              const [xmin, ymin, xmax, ymax] = patrickHandInkBounds[ch.codePointAt(0)!]!;
              expect(layout.bounds.x).toBeLessThanOrEqual(cursor + xmin * size + 1e-9);
              expect(layout.bounds.x + layout.bounds.width + 1e-9).toBeGreaterThanOrEqual(cursor + xmax * size);
              expect(layout.bounds.y).toBeLessThanOrEqual(run.y + (0.35 - ymax) * size + 1e-9);
              expect(layout.bounds.y + layout.bounds.height + 1e-9).toBeGreaterThanOrEqual(run.y + (0.35 - ymin) * size);
              cursor += patrickHandAdvances[ch.codePointAt(0)!]! * size;
            }
          }
        }
      }
    }
  );

  it("uses handwriting outline metrics for glyph bounds instead of returning the padded label box", () => {
    const molecule = presetRenderingMolecule(stylePresetToObjectStyle(SketchStylePreset));
    const plan = planMoleculeAtomLabels(molecule).find(plan => plan.atom.id === "o")!;
    const ink = atomLabelGlyphBounds(plan);
    expect(ink.width).toBeLessThan(plan.layout.bounds.width);
    expect(ink.height).toBeLessThan(plan.layout.bounds.height);
    expect(ink.y).toBeCloseTo((0.35 - 0.665) * plan.fontSizePx, 8);
  });

  it("recolours an existing Sketch's mixed hash, ordinary and wedge ink without changing seeded geometry", () => {
    let molecule = presetRenderingMolecule(stylePresetToObjectStyle(SketchStylePreset));
    molecule.style.bondColors = {};
    molecule.bonds[0]!.display = { bondStyle: "hashed" };
    molecule.bonds[2]!.display = { bondStyle: "wedge" };
    const rough = () => planPageSvgRender(pageWithObjects([molecule])).fragments.flatMap(elementFragments)
      .filter(f => f.attrs.class === "native-molecule-sketch");
    const before = rough();
    molecule = { ...molecule, style: { ...molecule.style, bondColors: { b1: "#c03080" } } };
    const after = rough();
    const subpaths = (paths: PageSvgElementFragment[]) => paths.flatMap(path => String(path.attrs.d)
      .split(/(?=M)/).map(part => part.trim()).filter(Boolean)).sort();
    expect(subpaths(after)).toEqual(subpaths(before));
    for (const path of after) {
      const numbers = String(path.attrs.d).match(/-?\d*\.?\d+/g)!.map(Number);
      const xs = numbers.filter((_, index) => index % 2 === 0);
      const target = Math.min(...xs) > 200 && Math.max(...xs) < 300;
      expect(path.attrs.stroke === "none" ? path.attrs.fill : path.attrs.stroke).toBe(target ? "#c03080" : "#126082");
    }
    expect(after.some(path => path.attrs.stroke === "#c03080")).toBe(true);
  });

  it.each(presetRenderingCases)("$name keeps selection frames around every label's ink", ({ style }) => {
    // #766: the frame ended inside a label in every font but the handwriting one.
    const molecule = presetRenderingMolecule(style);
    molecule.atoms = [
      { id: "c", element: "C", labelLiteral: true, x: 140, y: 160, formalCharge: 0 },
      { id: "hc", element: "HC", labelLiteral: true, x: 184, y: 160, formalCharge: 0 }
    ];
    molecule.bonds = [];
    molecule.x = 140; molecule.y = 160; molecule.width = 44; molecule.height = 0;
    const frame = moleculeSelectionBounds(molecule);
    const partFrame = moleculeSelectionBounds(molecule, { x: 184, y: 160, width: 0, height: 0 }, new Set(["hc"]));
    for (const plan of planMoleculeAtomLabels(molecule)) {
      const ink = atomLabelGlyphBounds(plan);
      for (const bounds of plan.atom.id === "hc" ? [frame, partFrame] : [frame]) {
        expect(bounds.x).toBeLessThanOrEqual(plan.anchor.x + ink.x);
        expect(bounds.x + bounds.width).toBeGreaterThanOrEqual(plan.anchor.x + ink.x + ink.width);
        expect(bounds.y).toBeLessThanOrEqual(plan.anchor.y + ink.y);
        expect(bounds.y + bounds.height).toBeGreaterThanOrEqual(plan.anchor.y + ink.y + ink.height);
      }
    }
    // Only the selected atom's label counts toward a part's frame: the C label at x 140 stays outside it.
    expect(partFrame.x).toBeGreaterThan(160);
  });

  it.each(presetRenderingCases)("$name returns the frame itself when every label fits inside it", ({ style }) => {
    const molecule = presetRenderingMolecule(style);
    molecule.atoms = [{ id: "n", element: "N", x: 160, y: 160, formalCharge: 0 }];
    molecule.bonds = [];
    molecule.x = 100; molecule.y = 100; molecule.width = 120; molecule.height = 120;
    expect(moleculeSelectionBounds(molecule)).toBe(molecule);
  });

  // #766: a copy measures a molecule's drawing only where `moleculeDrawnBoundsLimit` could reach its crop's edge.
  it.each(presetRenderingCases)("$name: the drawn-bounds limit holds every label and bond drawn", ({ style }) => {
    const base = presetRenderingMolecule(style);
    const atoms: MoleculeObject["atoms"] = [
      { id: "r", element: "C", x: 200, y: 200, formalCharge: 0 },
      { id: "e", element: "CO2CH2CH2OCH3", labelLiteral: true, x: 230, y: 200, formalCharge: 0 },
      { id: "b", element: "NHBoc", labelLiteral: true, x: 170, y: 200, formalCharge: 0 },
      { id: "n", element: "N", x: 200, y: 170, formalCharge: 1, isotope: 15 },
      { id: "s", element: "S", x: 200, y: 230, formalCharge: -1, labelOffset: { x: 12, y: 40 } }
    ];
    const bonds: MoleculeObject["bonds"] = [
      { id: "b0", fromAtomId: "r", toAtomId: "e", order: "double" },
      { id: "b1", fromAtomId: "r", toAtomId: "b", order: "single", display: { bondStyle: "wedge" } },
      { id: "b2", fromAtomId: "r", toAtomId: "n", order: "single", display: { bondStyle: "bold" } },
      { id: "b3", fromAtomId: "r", toAtomId: "s", order: "single" }
    ];
    for (const extra of [{}, { rotation: 35 }, { style: { ...base.style, atomLabelPlacements: { n: "above", e: "below" } } }]) {
      const molecule = { ...base, atoms, bonds, x: 150, y: 160, width: 100, height: 80, ...extra } as MoleculeObject;
      const drawn = moleculeDrawnBounds(molecule)!, limit = moleculeDrawnBoundsLimit(molecule)!;
      expect(drawn.width).toBeGreaterThan(60);
      expect(limit.x).toBeLessThanOrEqual(drawn.x);
      expect(limit.y).toBeLessThanOrEqual(drawn.y);
      expect(limit.x + limit.width).toBeGreaterThanOrEqual(drawn.x + drawn.width);
      expect(limit.y + limit.height).toBeGreaterThanOrEqual(drawn.y + drawn.height);
    }
  });
});

describe("native subscript ink", () => {
  it("ends digit and non-descender subscripts at their shifted baseline", () => {
    expect(nativeTextSubscriptBottomEm("4")).toBe(0.4);
    expect(nativeTextSubscriptBottomEm("0123456789ABCdef+−-–—")).toBe(0.4);
  });

  it("reserves script descent for descender letters and punctuation", () => {
    expect(nativeTextSubscriptBottomEm("Hp")).toBeCloseTo(0.5512, 8);
    for (const glyph of "gjpqyQ()[]{},;|_") {
      expect(nativeTextSubscriptBottomEm(`4${glyph}`)).toBeCloseTo(0.5512, 8);
    }
  });
});

describe("layout-engine molecule growth planning", () => {
  it("turns a ring about its atom from the preferred orientation in 15 degree steps", () => {
    const aims = ringAttachmentRotationAims({ sourceAtom: { x: 100, y: 50 }, centerAngle: Math.PI / 6, aimDistance: 44 });
    expect(aims.map(({ rotationDegrees }) => rotationDegrees)).toEqual([
      0, -15, 15, -30, 30, -45, 45, -60, 60, -75, 75, -90, 90, -105, 105, -120, 120, -135, 135, -150, 150, -165, 165, 180
    ]);
    for (const { rotationDegrees, point } of aims) {
      expect(Math.hypot(point.x - 100, point.y - 50)).toBeCloseTo(44, 8);
      const aimDegrees = Math.atan2(point.y - 50, point.x - 100) * 180 / Math.PI;
      expect(((aimDegrees - 30 - rotationDegrees) % 360 + 540) % 360 - 180).toBeCloseTo(0, 6);
    }
  });

  it("measures the ring centre direction from the atoms added at the source", () => {
    expect(ringAttachmentCenterAngle({ x: 0, y: 0 }, [{ x: 10, y: 10 }, { x: 10, y: -10 }, { x: 30, y: 0 }]))
      .toBeCloseTo(0, 8);
    expect(ringAttachmentCenterAngle({ x: 0, y: 0 }, [])).toBeUndefined();
  });

  describe("ring attachment angles", () => {
    // Existing bond runs left from the source; a ring bond pair opens `half` degrees either side of `centre`.
    const source = { id: "source", x: 0, y: 0 };
    const ringBondsAt = (centre: number, half: number) => [centre - half, centre + half].map((degrees, index) => ({
      atom: { id: `r${index}`, x: 22 * Math.cos(degrees * Math.PI / 180), y: 22 * Math.sin(degrees * Math.PI / 180) },
      bond: { fromAtomId: "source", toAtomId: `r${index}` }
    }));
    const metricsFor = (centre: number, half = 60) => ringAttachmentAngleMetrics({
      atoms: [source, { id: "parent", x: -22, y: 0 }], bonds: [{ fromAtomId: "source", toAtomId: "parent" }],
      addedAtoms: ringBondsAt(centre, half).map(({ atom }) => atom),
      addedBonds: ringBondsAt(centre, half).map(({ bond }) => bond),
      sourceAtomId: "source"
    })!;

    it("is symmetric with every angle 120 degrees when the old bond bisects the exterior", () => {
      const metrics = metricsFor(0);
      expect(metrics.minAngleDegrees).toBeCloseTo(120, 6);
      expect(metrics.asymmetryDegrees).toBeCloseTo(0, 6);
    });

    it("reports the 60/120/180 layout of a ring turned 60 degrees", () => {
      const metrics = metricsFor(60);
      expect(metrics.minAngleDegrees).toBeCloseTo(60, 6);
      expect(metrics.asymmetryDegrees).toBeCloseTo(120, 6);
    });

    it("measures across every existing bond", () => {
      const metrics = ringAttachmentAngleMetrics({
        atoms: [source, { id: "parent", x: -22, y: 0 }, { id: "up", x: 0, y: -22 }],
        bonds: [{ fromAtomId: "source", toAtomId: "parent" }, { fromAtomId: "source", toAtomId: "up" }],
        addedAtoms: ringBondsAt(45, 60).map(({ atom }) => atom),
        addedBonds: ringBondsAt(45, 60).map(({ bond }) => bond),
        sourceAtomId: "source"
      })!;
      // Ring bonds at -15 and 105 degrees: 15 to the old bond straight up (-90), the least of all four.
      expect(metrics.minAngleDegrees).toBeCloseTo(75, 6);
    });

    it("has no angular constraint on a bare atom and declines a ring without two bonds there", () => {
      const ring = ringBondsAt(0, 60);
      expect(ringAttachmentAngleMetrics({
        atoms: [source], bonds: [], addedAtoms: ring.map(({ atom }) => atom),
        addedBonds: ring.map(({ bond }) => bond), sourceAtomId: "source"
      })).toEqual({ minAngleDegrees: 180, asymmetryDegrees: 0 });
      expect(ringAttachmentAngleMetrics({
        atoms: [source], bonds: [], addedAtoms: [ring[0]!.atom], addedBonds: [ring[0]!.bond], sourceAtomId: "source"
      })).toBeUndefined();
    });
  });

  describe("choosing a ring rotation", () => {
    const turn = (rotationDegrees: number, minAngleDegrees: number, asymmetryDegrees = 0) =>
      ({ rotationDegrees, minAngleDegrees, asymmetryDegrees });

    it("takes the most symmetric rotation among those reaching 90 degrees", () => {
      expect(selectRingAttachmentRotation([turn(15, 120, 30), turn(-45, 95, 10), turn(30, 60, 0)])).toBe(1);
    });

    it("breaks a tie by the smaller turn, then the negative direction", () => {
      expect(selectRingAttachmentRotation([turn(60, 100, 20), turn(30, 100, 20)])).toBe(1);
      expect(selectRingAttachmentRotation([turn(30, 100, 20), turn(-30, 100, 20)])).toBe(1);
    });

    it("accepts exactly 90 degrees", () => {
      expect(selectRingAttachmentRotation([turn(-30, 90, 120)])).toBe(0);
    });

    it("accepts an exact 90-degree turn that rounded vertices measure a few thousandths short", () => {
      // Source (780,300), neighbour (800.801,307.162): the -30 turn measures 89.99915.
      expect(selectRingAttachmentRotation([turn(-30, 89.99915, 120)])).toBe(0);
      expect(selectRingAttachmentRotation([turn(-30, 89.9, 120)])).toBeUndefined();
    });

    it("treats asymmetries within rounding noise as a tie", () => {
      expect(selectRingAttachmentRotation([turn(30, 100, 20.004), turn(-30, 100, 20)])).toBe(1);
      expect(selectRingAttachmentRotation([turn(-30, 100, 20.004), turn(30, 100, 20)])).toBe(0);
    });

    it("refuses when no rotation reaches 90 degrees, however wide the best one is", () => {
      expect(selectRingAttachmentRotation([turn(90, 89, 120), turn(75, 51, 100), turn(105, 15, 140)])).toBeUndefined();
      expect(selectRingAttachmentRotation([turn(120, 0, 180)])).toBeUndefined();
      expect(selectRingAttachmentRotation([])).toBeUndefined();
    });
  });

  const ringAtoms = [
    { id: "source", x: 0, y: 0 },
    { id: "a", x: 11, y: -Math.sqrt(3) * 11 },
    { id: "b", x: 33, y: -Math.sqrt(3) * 11 },
    { id: "c", x: 44, y: 0 },
    { id: "d", x: 33, y: Math.sqrt(3) * 11 },
    { id: "e", x: 11, y: Math.sqrt(3) * 11 }
  ];
  const ringBonds = ringAtoms.map((atom, index) => ({
    fromAtomId: atom.id, toAtomId: ringAtoms[(index + 1) % ringAtoms.length].id
  }));
  const clearRingInput = {
    atoms: [ringAtoms[0], { id: "parent", x: -22, y: 0 }],
    bonds: [{ fromAtomId: "source", toAtomId: "parent" }],
    addedAtoms: ringAtoms.slice(1), addedBonds: ringBonds,
    sourceAtomId: "source", bondLength: 22
  };

  it("accepts a clean ring with bonds meeting existing geometry at the source", () => {
    expect(ringAttachmentIsClear(clearRingInput)).toBe(true);
  });

  it.each([11, 22, 44])("uses the growth clearance threshold at bond length %s", (bondLength) => {
    const scale = bondLength / 22;
    const atoms = clearRingInput.atoms.map((atom) => ({ ...atom, x: atom.x * scale, y: atom.y * scale }));
    const addedAtoms = clearRingInput.addedAtoms.map((atom) => ({ ...atom, x: atom.x * scale, y: atom.y * scale }));
    const obstacle = { id: "obstacle", x: addedAtoms[0].x, y: addedAtoms[0].y - bondLength * 0.44 };
    expect(ringAttachmentIsClear({ ...clearRingInput, atoms: [...atoms, obstacle], addedAtoms, bondLength })).toBe(false);
    expect(ringAttachmentIsClear({ ...clearRingInput, atoms: [...atoms, { ...obstacle,
      y: addedAtoms[0].y - bondLength * 0.46 }], addedAtoms, bondLength })).toBe(true);
  });

  it("rejects a ring bond crossing an existing bond even with well-separated atoms", () => {
    expect(ringAttachmentIsClear({
      ...clearRingInput,
      atoms: [...clearRingInput.atoms, { id: "top", x: 22, y: -44 }, { id: "bottom", x: 22, y: 44 }],
      bonds: [...clearRingInput.bonds, { fromAtomId: "top", toAtomId: "bottom" }]
    })).toBe(false);
  });

  it("rejects a ring that wraps around an existing atom without crossing any bond", () => {
    expect(ringAttachmentIsClear({
      ...clearRingInput,
      atoms: [...clearRingInput.atoms, { id: "inner", x: 22, y: 0 }]
    })).toBe(false);
  });

  it("rejects a hexagon drawn around a cyclopropane at a narrow gap", () => {
    // Source at the top edge; its cyclopropane neighbours leave a ~60 degree gap that the hexagon fills.
    const bondLength = 22;
    const atoms = [
      { id: "source", x: 0, y: 0 },
      { id: "p1", x: 11, y: -bondLength * 0.5 },
      { id: "p2", x: 11, y: bondLength * 0.5 },
      { id: "cp", x: 33, y: 0 }
    ];
    const bonds = [
      { fromAtomId: "source", toAtomId: "p1" }, { fromAtomId: "source", toAtomId: "p2" },
      { fromAtomId: "p1", toAtomId: "p2" }, { fromAtomId: "p2", toAtomId: "cp" }
    ];
    expect(ringAttachmentIsClear({
      atoms, bonds, addedAtoms: clearRingInput.addedAtoms, addedBonds: ringBonds,
      sourceAtomId: "source", bondLength
    })).toBe(false);
  });

  it("rejects a collinear overlapping bond at the shared source", () => {
    expect(ringAttachmentIsClear({
      ...clearRingInput,
      atoms: [ringAtoms[0], { id: "parent", x: 22, y: -Math.sqrt(3) * 22 }]
    })).toBe(false);
  });

  it("reports atom degrees from native molecule graph edges", () => {
    expect(atomDegrees(baseInput.atoms, baseInput.bonds)).toEqual(new Map([
      ["atom_001", 1],
      ["atom_002", 1]
    ]));
  });

  it("plans 120-degree growth from the nearest eligible atom", () => {
    const plan = planBondExtension({
      ...baseInput,
      clickPoint: { x: 300, y: 220 }
    });

    // The click sits on the axis, so the two ±120° candidates tie — and ties break UPWARD
    // (page y grows downward), matching ChemDraw's rising sprouts.
    expect(plan?.sourceAtomId).toBe("atom_002");
    expect(plan?.terminalAtomId).toBe("atom_002");
    expect(plan?.neighborAtomIds).toEqual(["atom_001"]);
    expect(plan?.newAtomPoint.x).toBeCloseTo(280, 3);
    expect(plan?.newAtomPoint.y).toBeCloseTo(150.718, 3);
    expect(plan?.direction.x).toBeCloseTo(0.5, 3);
    expect(plan?.direction.y).toBeCloseTo(-0.866, 3);
  });

  it("grows straight through a terminal alkyne carbon, however the click leans", () => {
    for (const clickPoint of [{ x: 300, y: 220 }, { x: 282, y: 290 }, { x: 248, y: 212 }]) {
      const plan = planBondExtension({
        ...baseInput,
        bonds: [{ fromAtomId: "atom_001", toAtomId: "atom_002", order: "triple" }],
        clickPoint
      });
      expect(plan?.sourceAtomId).toBe("atom_002");
      expect(plan?.direction.x).toBeCloseTo(1, 6);
      expect(plan?.direction.y).toBeCloseTo(0, 6);
      expect(plan?.newAtomPoint.x).toBeCloseTo(320, 3);
      expect(plan?.newAtomPoint.y).toBeCloseTo(220, 3);
    }
  });

  it.each([
    ["a triple bond", [{ fromAtomId: "a", toAtomId: "b", order: "triple" }], 180],
    ["two double bonds (an allene centre)", [
      { fromAtomId: "a", toAtomId: "b", order: "double" },
      { fromAtomId: "c", toAtomId: "a", order: "double" }
    ], 180],
    ["one double bond", [{ fromAtomId: "a", toAtomId: "b", order: "double" }], 120],
    ["single and aromatic bonds", [
      { fromAtomId: "a", toAtomId: "b", order: "single" },
      { fromAtomId: "a", toAtomId: "c", order: "aromatic" }
    ], 120],
    ["bonds with no order", [{ fromAtomId: "a", toAtomId: "b" }], 120],
    ["a triple bond elsewhere in the molecule", [
      { fromAtomId: "a", toAtomId: "b", order: "single" },
      { fromAtomId: "b", toAtomId: "c", order: "triple" }
    ], 120]
  ] as const)("gives an atom with %s a %s-degree growth angle", (_name, bonds, expected) => {
    expect(bondGrowthAngleDegrees("a", bonds, 120)).toBe(expected);
  });

  it("keeps a non-default chain angle off an sp atom", () => {
    expect(bondGrowthAngleDegrees("a", [{ fromAtomId: "a", toAtomId: "b", order: "single" }], 112)).toBe(112);
    expect(bondGrowthAngleDegrees("a", [{ fromAtomId: "a", toAtomId: "b", order: "triple" }], 112)).toBe(180);
  });

  it("aims a bond dragged off an sp end straight through it, and declines anywhere else", () => {
    const atoms = [{ id: "b", x: 0, y: 0 }, { id: "a", x: 30, y: -30 }, { id: "c", x: 60, y: -30 }];
    const triple = [{ fromAtomId: "b", toAtomId: "a", order: "triple" }];
    expect(linearBondGrowthAimDegrees("a", atoms, triple)).toBeCloseTo(-45, 9);
    expect(linearBondGrowthAimDegrees("b", atoms, triple)).toBeCloseTo(135, 9);
    expect(linearBondGrowthAimDegrees("a", atoms, [{ fromAtomId: "a", toAtomId: "b", order: "single" }])).toBeUndefined();
    expect(linearBondGrowthAimDegrees("a", atoms, [{ fromAtomId: "a", toAtomId: "b", order: "double" }])).toBeUndefined();
    // An allene centre already has two collinear bonds: no single straight-through aim remains.
    expect(linearBondGrowthAimDegrees("a", atoms, [
      { fromAtomId: "a", toAtomId: "b", order: "double" },
      { fromAtomId: "a", toAtomId: "c", order: "double" }
    ])).toBeUndefined();
    expect(linearBondGrowthAimDegrees("missing", atoms, triple)).toBeUndefined();
  });

  // Ethyne flush with the right edge of an 816-wide page: the straight-through position for a third
  // carbon lies off the page and clamps back onto the sp carbon itself.
  const edgeEthyne = {
    atoms: [{ id: "c1", x: 776, y: 300 }, { id: "c2", x: 816, y: 300 }],
    bonds: [{ fromAtomId: "c1", toAtomId: "c2", order: "triple" }],
    pageBounds: { x: 0, y: 0, width: 816, height: 1056 }
  };
  const turnFromParent = (point: { x: number; y: number }) => {
    const [parent, source] = edgeEthyne.atoms;
    const first = Math.atan2(parent!.y - source!.y, parent!.x - source!.x);
    const second = Math.atan2(point.y - source!.y, point.x - source!.x);
    return Math.abs(((second - first) * 180 / Math.PI + 540) % 360 - 180);
  };

  it("never grows a zero-length bond off an sp end at the page edge: it takes the chain angle instead", () => {
    const plan = planBondExtension({
      ...edgeEthyne,
      clickPoint: { x: 816, y: 300 },
      preferredAtomId: "c2",
      bondLength: 40,
      hitRadius: 10,
      targetBondAngleDegrees: 120
    });
    expect(plan).toBeDefined();
    expect(plan!.sourceAtomId).toBe("c2");
    // The chain-angle position, clamped to the page like any growth at the edge: a real bond, bent.
    expect(Math.hypot(plan!.newAtomPoint.x - 816, plan!.newAtomPoint.y - 300)).toBeGreaterThanOrEqual(20);
    expect(turnFromParent(plan!.newAtomPoint)).toBeLessThan(150);
    expect(plan!.newAtomPoint.x).toBeLessThanOrEqual(816);
  });

  it("still grows an sp end straight through when the page has room", () => {
    const plan = planBondExtension({
      ...edgeEthyne,
      pageBounds: { x: 0, y: 0, width: 1000, height: 1056 },
      clickPoint: { x: 816, y: 300 },
      preferredAtomId: "c2",
      bondLength: 40,
      hitRadius: 10,
      targetBondAngleDegrees: 120
    });
    expect(plan!.newAtomPoint.x).toBeCloseTo(856, 6);
    expect(plan!.newAtomPoint.y).toBeCloseTo(300, 6);
  });

  it("finds another bond-growth position when the caller needs a new atom", () => {
    const input = {
      ...edgeEthyne,
      atoms: [...edgeEthyne.atoms, { id: "existing", x: 856, y: 300 }],
      pageBounds: { x: 0, y: 0, width: 1000, height: 1056 },
      clickPoint: { x: 816, y: 300 },
      preferredAtomId: "c2",
      bondLength: 40,
      hitRadius: 10
    };
    expect(planBondExtension(input)?.targetAtomId).toBe("existing");
    const plan = planBondExtension({ ...input, allowExistingTarget: false });
    expect(plan).toBeDefined();
    expect(plan!.targetAtomId).toBeUndefined();
    expect(turnFromParent(plan!.newAtomPoint)).toBeCloseTo(120, 6);
  });

  it("declines rather than grow a bond with no visible length anywhere on the page", () => {
    // A 1 px page: every direction clamps back onto the source.
    expect(planBondExtension({
      atoms: [{ id: "c1", x: 0, y: 0 }, { id: "c2", x: 1, y: 0 }],
      bonds: [{ fromAtomId: "c1", toAtomId: "c2", order: "triple" }],
      pageBounds: { x: 0, y: 0, width: 1, height: 1 },
      clickPoint: { x: 1, y: 0 },
      preferredAtomId: "c2",
      bondLength: 40,
      hitRadius: 10
    })).toBeUndefined();
  });

  it("lets a drag's straight-through snap give way to the chain angle at the page edge", () => {
    const linearAim = linearBondGrowthAimDegrees("c2", edgeEthyne.atoms, edgeEthyne.bonds)!;
    expect(linearAim).toBeCloseTo(0, 9);
    // The pointer is dragged up and right of the sp carbon, beyond the page edge.
    const plan = planFreeformBondExtension({
      ...edgeEthyne,
      sourceAtomId: "c2",
      endPoint: { x: 836, y: 265 },
      bondLength: 40,
      directionDegrees: linearAim,
      minimumBondLength: 12
    });
    expect(plan).toBeDefined();
    expect(Math.hypot(plan!.newAtomPoint.x - 816, plan!.newAtomPoint.y - 300)).toBeGreaterThanOrEqual(20);
    expect(turnFromParent(plan!.newAtomPoint)).toBeLessThan(150);
    expect(plan!.newAtomPoint.x).toBeLessThanOrEqual(816);
    // Toward the pointer: up the page.
    expect(plan!.newAtomPoint.y).toBeLessThan(300);
  });

  it("never swaps a free-angle (Alt/Option) aim for another angle at the page edge: it declines", () => {
    // Horizontal alkyne ending on the right edge; the free aim runs straight through, off the page.
    const straight = planFreeformBondExtension({
      ...edgeEthyne,
      sourceAtomId: "c2",
      endPoint: { x: 856, y: 300 },
      bondLength: 40,
      directionDegrees: 0,
      freeAngle: true,
      minimumBondLength: 12
    });
    expect(straight).toBeUndefined();
    // Any aim with a rightward component has no length on the page either.
    expect(planFreeformBondExtension({
      ...edgeEthyne,
      sourceAtomId: "c2",
      endPoint: { x: 836, y: 265 },
      bondLength: 40,
      directionDegrees: -60,
      freeAngle: true,
      minimumBondLength: 12
    })).toBeUndefined();
    // The same straight-through angle as a snap (no free angle) still falls back to the chain angle.
    const snapped = planFreeformBondExtension({
      ...edgeEthyne,
      sourceAtomId: "c2",
      endPoint: { x: 836, y: 265 },
      bondLength: 40,
      directionDegrees: 0,
      minimumBondLength: 12
    });
    expect(snapped).toBeDefined();
    expect(turnFromParent(snapped!.newAtomPoint)).toBeLessThan(150);
  });

  it("keeps a free-angle aim exactly when it fits on the page", () => {
    // Up the page from the sp carbon on the right edge: 90° off the straight-through line.
    const plan = planFreeformBondExtension({
      ...edgeEthyne,
      sourceAtomId: "c2",
      endPoint: { x: 816, y: 260 },
      bondLength: 40,
      directionDegrees: -90,
      freeAngle: true,
      minimumBondLength: 12
    });
    expect(plan!.newAtomPoint.x).toBeCloseTo(816, 6);
    expect(plan!.newAtomPoint.y).toBeCloseTo(260, 6);
    // With room past the edge, the free aim straight through is kept too.
    const roomy = planFreeformBondExtension({
      ...edgeEthyne,
      pageBounds: { x: 0, y: 0, width: 1000, height: 1056 },
      sourceAtomId: "c2",
      endPoint: { x: 856, y: 300 },
      bondLength: 40,
      directionDegrees: 0,
      freeAngle: true,
      minimumBondLength: 12
    });
    expect(roomy!.newAtomPoint.x).toBeCloseTo(856, 6);
    expect(roomy!.newAtomPoint.y).toBeCloseTo(300, 6);
  });

  it("does not let a drag's straight-through snap land a bond on another atom", () => {
    const atoms = [...edgeEthyne.atoms, { id: "x", x: 856, y: 300 }];
    const plan = planFreeformBondExtension({
      ...edgeEthyne,
      atoms,
      pageBounds: { x: 0, y: 0, width: 1000, height: 1056 },
      sourceAtomId: "c2",
      endPoint: { x: 836, y: 335 },
      bondLength: 40,
      directionDegrees: linearBondGrowthAimDegrees("c2", atoms, edgeEthyne.bonds),
      minimumBondLength: 12,
      snapHitRadius: 0
    });
    expect(plan).toBeDefined();
    expect(Math.hypot(plan!.newAtomPoint.x - 856, plan!.newAtomPoint.y - 300)).toBeGreaterThan(10);
    expect(turnFromParent(plan!.newAtomPoint)).toBeCloseTo(120, 6);
  });

  it("uses the click side to choose between the two 120-degree candidates", () => {
    const plan = planBondExtension({
      ...baseInput,
      clickPoint: { x: 282, y: 290 }
    });

    expect(plan?.terminalAtomId).toBe("atom_002");
    expect(plan?.newAtomPoint.x).toBeCloseTo(280, 3);
    expect(plan?.newAtomPoint.y).toBeCloseTo(289.282, 3);
  });

  it("lets subtle pointer movement steer terminal growth above or below the chain", () => {
    const upward = planBondExtension({
      ...baseInput,
      clickPoint: { x: 248, y: 212 }
    });
    const downward = planBondExtension({
      ...baseInput,
      clickPoint: { x: 248, y: 228 }
    });

    expect(upward?.sourceAtomId).toBe("atom_002");
    expect(downward?.sourceAtomId).toBe("atom_002");
    expect(upward?.newAtomPoint.x).toBeCloseTo(downward?.newAtomPoint.x ?? 0, 3);
    expect(upward?.newAtomPoint.y).toBeLessThan(220);
    expect(downward?.newAtomPoint.y).toBeGreaterThan(220);
  });

  it("lets explicit steering choose a soft-crowded terminal direction", () => {
    const upwardCrowded = planBondExtension({
      ...baseInput,
      atoms: [
        { id: "atom_001", x: 180, y: 100 },
        { id: "atom_002", x: 100, y: 100 },
        { id: "atom_soft_neighbor", x: 100, y: 176 }
      ],
      bonds: [{ fromAtomId: "atom_001", toAtomId: "atom_002" }],
      objectBounds: { x: 72, y: 92, width: 108, height: 84 },
      clickPoint: { x: 97, y: 108 }
    });

    expect(upwardCrowded?.sourceAtomId).toBe("atom_002");
    expect(upwardCrowded?.newAtomPoint.x).toBeCloseTo(60, 3);
    expect(upwardCrowded?.newAtomPoint.y).toBeCloseTo(169.282, 3);
  });

  it("targets an existing atom at the guided endpoint instead of placing a duplicate", () => {
    const duplicateEndpoint = planBondExtension({
      ...baseInput,
      atoms: [
        { id: "atom_001", x: 180, y: 100 },
        { id: "atom_002", x: 100, y: 100 },
        { id: "atom_duplicate_neighbor", x: 60, y: 169.282 }
      ],
      bonds: [{ fromAtomId: "atom_001", toAtomId: "atom_002" }],
      objectBounds: { x: 72, y: 92, width: 108, height: 84 },
      clickPoint: { x: 97, y: 108 }
    });

    expect(duplicateEndpoint?.sourceAtomId).toBe("atom_002");
    expect(duplicateEndpoint?.targetAtomId).toBe("atom_duplicate_neighbor");
    expect(duplicateEndpoint?.newAtomPoint.x).toBeCloseTo(60, 3);
    expect(duplicateEndpoint?.newAtomPoint.y).toBeCloseTo(169.282, 3);
  });

  it("keeps inward clicks on an atom from creating duplicate bonds over the neighbor", () => {
    const plan = planBondExtension({
      ...baseInput,
      clickPoint: { x: 210, y: 220 }
    });

    // Inward along the axis, both ±120° candidates align equally with the click — the tie
    // breaks upward.
    expect(plan?.terminalAtomId).toBe("atom_002");
    expect(plan?.newAtomPoint.x).toBeCloseTo(280, 3);
    expect(plan?.newAtomPoint.y).toBeCloseTo(150.718, 3);
  });

  it("offers ring closure when the selected 120-degree endpoint lands on an existing atom", () => {
    const bondLength = 80;
    const source = { id: "atom_006", x: 340, y: 230.718 };
    const closingDirection = { x: Math.cos(Math.PI / 3), y: Math.sin(Math.PI / 3) };
    const outwardDirection = { x: Math.cos(-Math.PI / 3), y: Math.sin(-Math.PI / 3) };
    const openCyclohexane = {
      atoms: [
        { id: "atom_001", x: 380, y: 300 },
        { id: "atom_002", x: 340, y: 369.282 },
        { id: "atom_003", x: 260, y: 369.282 },
        { id: "atom_004", x: 220, y: 300 },
        { id: "atom_005", x: 260, y: 230.718 },
        source
      ],
      bonds: [
        { fromAtomId: "atom_001", toAtomId: "atom_002" },
        { fromAtomId: "atom_002", toAtomId: "atom_003" },
        { fromAtomId: "atom_003", toAtomId: "atom_004" },
        { fromAtomId: "atom_004", toAtomId: "atom_005" },
        { fromAtomId: "atom_005", toAtomId: "atom_006" }
      ],
      bondLength,
      hitRadius: 12,
      maxBondsPerAtom: 4,
      preferredAtomId: "atom_006",
      pageBounds: baseInput.pageBounds
    };

    const closure = planBondExtension({
      ...openCyclohexane,
      clickPoint: {
        x: source.x + closingDirection.x * 6,
        y: source.y + closingDirection.y * 6
      }
    });
    const outward = planBondExtension({
      ...openCyclohexane,
      clickPoint: {
        x: source.x + outwardDirection.x * 6,
        y: source.y + outwardDirection.y * 6
      }
    });

    expect(closure).toMatchObject({
      sourceAtomId: "atom_006",
      targetAtomId: "atom_001",
      newAtomPoint: { x: 380, y: 300 }
    });
    expect(outward?.sourceAtomId).toBe("atom_006");
    expect(outward?.targetAtomId).toBeUndefined();
    expect(outward?.newAtomPoint.x).toBeCloseTo(source.x + outwardDirection.x * bondLength, 3);
    expect(outward?.newAtomPoint.y).toBeCloseTo(source.y + outwardDirection.y * bondLength, 3);
  });

  it("allows branching from non-terminal atoms while carbon valence is available", () => {
    const plan = planBondExtension({
      ...baseInput,
      atoms: [
        { id: "atom_001", x: 160, y: 220 },
        { id: "atom_002", x: 240, y: 220 },
        { id: "atom_003", x: 320, y: 220 }
      ],
      bonds: [
        { fromAtomId: "atom_001", toAtomId: "atom_002" },
        { fromAtomId: "atom_002", toAtomId: "atom_003" }
      ],
      objectBounds: { x: 152, y: 204, width: 176, height: 32 },
      clickPoint: { x: 240, y: 300 }
    });

    expect(plan?.sourceAtomId).toBe("atom_002");
    expect(plan?.neighborAtomIds).toEqual(["atom_001", "atom_003"]);
    expect(plan?.newAtomPoint.x).toBeCloseTo(240, 3);
    expect(plan?.newAtomPoint.y).toBeCloseTo(300, 3);
  });

  it("finds atom-level hover hits regardless of degree", () => {
    const hit = findNearestAtomHit({
      atoms: baseInput.atoms,
      bonds: baseInput.bonds,
      point: { x: 241, y: 222 },
      hitRadius: 16,
      maxBondsPerAtom: 4
    });

    expect(hit).toEqual({
      atomId: "atom_002",
      degree: 1,
      availableBonds: Number.POSITIVE_INFINITY,
      distance: Math.sqrt(5)
    });

    expect(findNearestAtomHit({
      atoms: [{ id: "atom_001", x: 160, y: 220 }],
      bonds: [
        { fromAtomId: "atom_001", toAtomId: "atom_a" },
        { fromAtomId: "atom_001", toAtomId: "atom_b" },
        { fromAtomId: "atom_001", toAtomId: "atom_c" },
        { fromAtomId: "atom_001", toAtomId: "atom_d" }
      ],
      point: { x: 160, y: 220 },
      hitRadius: 16,
      maxBondsPerAtom: 4
    })).toMatchObject({ atomId: "atom_001", degree: 4, availableBonds: Number.POSITIVE_INFINITY });
  });

  it("finds nearest atoms without valence filtering for edit hit testing", () => {
    const hit = findNearestAtomAtPoint({
      atoms: baseInput.atoms,
      point: { x: 241, y: 222 },
      hitRadius: 16
    });

    expect(hit).toEqual({
      atomId: "atom_002",
      distance: Math.sqrt(5)
    });
  });

  it("finds bond-level hover hits and reports terminal endpoints", () => {
    const hit = findNearestBondHit({
      atoms: [
        { id: "atom_001", x: 160, y: 220 },
        { id: "atom_002", x: 240, y: 220 },
        { id: "atom_003", x: 320, y: 220 }
      ],
      bonds: [
        { id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002" },
        { id: "bond_002", fromAtomId: "atom_002", toAtomId: "atom_003" }
      ],
      point: { x: 202, y: 224 },
      hitRadius: 8
    });

    expect(hit).toMatchObject({
      bondId: "bond_001",
      fromAtomId: "atom_001",
      toAtomId: "atom_002",
      distance: 4,
      terminalAtomIds: ["atom_001"],
      nearestTerminalAtomId: "atom_001"
    });
  });

  it("rejects bond hover hits outside the line tolerance", () => {
    expect(findNearestBondHit({
      atoms: baseInput.atoms,
      bonds: [{ id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002" }],
      point: { x: 200, y: 245 },
      hitRadius: 8
    })).toBeUndefined();
  });

  it("plans growth from atoms that already have four bonds", () => {
    expect(planBondExtension({
      ...baseInput,
      atoms: [
        { id: "atom_001", x: 160, y: 220 },
        { id: "atom_002", x: 240, y: 220 },
        { id: "atom_003", x: 200, y: 150 },
        { id: "atom_004", x: 200, y: 290 },
        { id: "atom_005", x: 120, y: 220 }
      ],
      bonds: [
        { fromAtomId: "atom_001", toAtomId: "atom_002" },
        { fromAtomId: "atom_001", toAtomId: "atom_003" },
        { fromAtomId: "atom_001", toAtomId: "atom_004" },
        { fromAtomId: "atom_001", toAtomId: "atom_005" }
      ],
      preferredAtomId: "atom_001",
      objectBounds: { x: 112, y: 134, width: 136, height: 172 },
      clickPoint: { x: 100, y: 220 }
    })).toMatchObject({ sourceAtomId: "atom_001" });
  });

  it("rejects distant clicks that are outside the active molecule hit envelope", () => {
    expect(planBondExtension({
      ...baseInput,
      clickPoint: { x: 600, y: 600 }
    })).toBeUndefined();
  });

  it("clamps planned atoms to page bounds", () => {
    const plan = planBondExtension({
      ...baseInput,
      atoms: [
        { id: "atom_001", x: 736, y: 220 },
        { id: "atom_002", x: 808, y: 220 }
      ],
      objectBounds: { x: 728, y: 204, width: 88, height: 32 },
      clickPoint: { x: 815, y: 220 }
    });

    expect(plan?.newAtomPoint.x).toBe(816);
    expect(plan?.newAtomPoint.y).toBeCloseTo(150.718, 3);
  });

  it("plans free-angle growth at the default bond length before custom-length breakaway", () => {
    const plan = planFreeformBondExtension({
      atoms: baseInput.atoms,
      bonds: baseInput.bonds,
      sourceAtomId: "atom_002",
      endPoint: { x: 311, y: 247 },
      bondLength: 80,
      pageBounds: baseInput.pageBounds,
      maxBondsPerAtom: 4
    });

    expect(plan?.sourceAtomId).toBe("atom_002");
    expect(plan?.lengthMode).toBe("default");
    expect(Math.hypot((plan?.newAtomPoint.x ?? 0) - 240, (plan?.newAtomPoint.y ?? 0) - 220)).toBeCloseTo(80, 3);
    expect(plan?.newAtomPoint.x).toBeCloseTo(314.776, 3);
    expect(plan?.newAtomPoint.y).toBeCloseTo(248.436, 3);
    expect(plan?.direction.x).toBeCloseTo(0.935, 3);
    expect(plan?.direction.y).toBeCloseTo(0.355, 3);
  });

  it("uses the supplied placement aim and standard length even past the old breakaway", () => {
    const atoms = structuredClone(baseInput.atoms);
    const bonds = structuredClone(baseInput.bonds);
    const plan = planFreeformBondExtension({
      ...baseInput, sourceAtomId: "atom_002", endPoint: { x: 500, y: 320 },
      directionDegrees: 30, standardLength: true
    })!;
    expect(plan.lengthMode).toBe("default");
    expect(placementAimDegrees(atoms[1], plan.newAtomPoint)).toBeCloseTo(30, 10);
    expect(Math.hypot(plan.newAtomPoint.x - atoms[1].x, plan.newAtomPoint.y - atoms[1].y)).toBeCloseTo(80, 10);
    expect(baseInput.atoms).toEqual(atoms);
    expect(baseInput.bonds).toEqual(bonds);
  });

  it.each([0, 30, -30, 60, -60, 180])("clamps off-page standard placement along its %s° aim", (degrees) => {
    const plan = planFreeformBondExtension({
      ...baseInput, sourceAtomId: "atom_002", endPoint: { x: 500, y: 320 },
      directionDegrees: degrees, standardLength: true,
      pageBounds: { x: 220, y: 200, width: 60, height: 40 }
    })!;
    expect(plan).toBeDefined();
    expect(plan.lengthMode).toBe("default");
    expect(placementAimDegrees(baseInput.atoms[1], plan.newAtomPoint)).toBeCloseTo(degrees, 10);
    expect(plan.newAtomPoint.x).toBeGreaterThanOrEqual(220);
    expect(plan.newAtomPoint.x).toBeLessThanOrEqual(280);
    expect(plan.newAtomPoint.y).toBeGreaterThanOrEqual(200);
    expect(plan.newAtomPoint.y).toBeLessThanOrEqual(240);
    expect(Math.hypot(plan.newAtomPoint.x - 240, plan.newAtomPoint.y - 220)).toBeLessThan(80);
  });

  it("declines aimed placement that clamping would shorten below the minimum bond length", () => {
    const aimedExtension = (sourceX: number) => planFreeformBondExtension({
      atoms: [
        { id: "atom_001", x: sourceX - 80, y: 220 },
        { id: "atom_002", x: sourceX, y: 220 }
      ],
      bonds: [{ fromAtomId: "atom_001", toAtomId: "atom_002" }],
      sourceAtomId: "atom_002",
      endPoint: { x: 900, y: 220 },
      bondLength: 80,
      pageBounds: baseInput.pageBounds,
      directionDegrees: 0,
      standardLength: true
    });

    expect(aimedExtension(816)).toBeUndefined();
    expect(aimedExtension(800)?.newAtomPoint).toEqual({ x: 816, y: 220 });
    expect(aimedExtension(805)).toBeUndefined();
  });

  it("aims a vertex plan while preserving lengths and stopping at the page edge", () => {
    const points = [{ x: 40, y: 40 }, { x: 120, y: 40 }, { x: 160, y: 80 }];
    const aimed = aimPlacementVertices(points, 30);
    expect(placementAimDegrees(aimed[0], aimed[1])).toBeCloseTo(30, 10);
    for (let i = 1; i < points.length; i++) expect(Math.hypot(aimed[i].x - aimed[i - 1].x, aimed[i].y - aimed[i - 1].y))
      .toBeCloseTo(Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y), 10);
    expect(aimPlacementVertices(points, 30, { x: 0, y: 0, width: 200, height: 90 })).toEqual(aimed.slice(0, 2));
  });

  it("breaks freeform growth into custom length only after a larger drag", () => {
    const plan = planFreeformBondExtension({
      atoms: baseInput.atoms,
      bonds: baseInput.bonds,
      sourceAtomId: "atom_002",
      endPoint: { x: 380, y: 280 },
      bondLength: 80,
      pageBounds: baseInput.pageBounds,
      customLengthBreakawayDistance: 112
    });

    expect(plan?.lengthMode).toBe("custom");
    expect(plan?.newAtomPoint).toEqual({ x: 380, y: 280 });
  });

  it("keeps freeform growth custom after breakaway so the bond can become shorter", () => {
    const plan = planFreeformBondExtension({
      atoms: baseInput.atoms,
      bonds: baseInput.bonds,
      sourceAtomId: "atom_002",
      endPoint: { x: 266, y: 222 },
      bondLength: 80,
      pageBounds: baseInput.pageBounds,
      customLengthBreakawayDistance: 112,
      forceCustomLength: true
    });

    expect(plan?.lengthMode).toBe("custom");
    expect(plan?.newAtomPoint).toEqual({ x: 266, y: 222 });
    expect(Math.hypot((plan?.newAtomPoint.x ?? 0) - 240, (plan?.newAtomPoint.y ?? 0) - 220)).toBeLessThan(80);
  });

  it("snaps custom freeform growth to an existing eligible atom", () => {
    const plan = planFreeformBondExtension({
      atoms: [
        ...baseInput.atoms,
        { id: "atom_003", x: 320, y: 272 }
      ],
      bonds: baseInput.bonds,
      sourceAtomId: "atom_002",
      endPoint: { x: 322, y: 271 },
      bondLength: 80,
      pageBounds: baseInput.pageBounds,
      maxBondsPerAtom: 4,
      forceCustomLength: true,
      snapHitRadius: 18
    });

    expect(plan).toMatchObject({
      sourceAtomId: "atom_002",
      targetAtomId: "atom_003",
      lengthMode: "custom",
      newAtomPoint: { x: 320, y: 272 }
    });
  });

  it.each(["guided", "freeform"] as const)("%s growth snaps to a degree-four target even with an explicit degree cap", mode => {
    const target = { id: "target", x: 280, y: 220 - Math.sqrt(3) * 40 };
    const input = {
      ...baseInput,
      atoms: [...baseInput.atoms, target],
      bonds: [...baseInput.bonds, ...Array.from({ length: 4 }, (_, i) => ({ fromAtomId: target.id, toAtomId: `other${i}` }))],
      maxBondsPerAtom: 1
    };
    const plan = mode === "guided"
      ? planBondExtension({ ...input, preferredAtomId: "atom_002", clickPoint: target })
      : planFreeformBondExtension({ ...input, sourceAtomId: "atom_002", endPoint: target, forceCustomLength: true });
    expect(plan).toMatchObject({ sourceAtomId: "atom_002", targetAtomId: target.id, newAtomPoint: { x: target.x, y: target.y } });
  });

  it("allows saturated sources but rejects drags that are too short", () => {
    expect(planFreeformBondExtension({
      atoms: [
        { id: "atom_001", x: 160, y: 220 },
        { id: "atom_002", x: 240, y: 220 },
        { id: "atom_003", x: 160, y: 140 },
        { id: "atom_004", x: 160, y: 300 },
        { id: "atom_005", x: 80, y: 220 }
      ],
      bonds: [
        { fromAtomId: "atom_001", toAtomId: "atom_002" },
        { fromAtomId: "atom_001", toAtomId: "atom_003" },
        { fromAtomId: "atom_001", toAtomId: "atom_004" },
        { fromAtomId: "atom_001", toAtomId: "atom_005" }
      ],
      sourceAtomId: "atom_001",
      endPoint: { x: 210, y: 210 },
      bondLength: 80,
      pageBounds: baseInput.pageBounds,
      maxBondsPerAtom: 4
    })).toMatchObject({ sourceAtomId: "atom_001" });

    expect(planFreeformBondExtension({
      atoms: baseInput.atoms,
      bonds: baseInput.bonds,
      sourceAtomId: "atom_002",
      endPoint: { x: 244, y: 222 },
      bondLength: 80,
      pageBounds: baseInput.pageBounds,
      minimumBondLength: 12
    })).toBeUndefined();
  });
});

const timestamp = "2026-06-06T00:00:00.000Z";

function pageWithObjects(objects: DocumentObject[]): DocumentPage {
  const page = createEmptyDocument({ now: timestamp }).pages[0];
  return {
    ...page,
    objects
  };
}

function moleculeObject(overrides: Partial<MoleculeObject> = {}): MoleculeObject {
  return {
    id: "mol_001",
    type: "molecule",
    x: 120,
    y: 120,
    width: 120,
    height: 120,
    rotation: 0,
    style: {
      ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
      source: "chemdraft-native-drawing"
    },
    structureFormat: "smiles",
    structure: "CC",
    atoms: [
      { id: "atom_001", element: "C", x: 140, y: 180, formalCharge: 0 },
      { id: "atom_002", element: "C", x: 220, y: 180, formalCharge: 0 }
    ],
    bonds: [
      { id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" }
    ],
    chemistry: {
      formula: "C2H6",
      atomCount: 2,
      bondCount: 1,
      totalCharge: 0,
      radicalCount: 0,
      isotopeLabels: [],
      stereochemistry: [],
      warnings: []
    },
    superatoms: [],
    rGroups: [],
    ...overrides
  };
}

// Deliberately straightforward reference: all bond pairs, array-based override lookup,
// and independent intersection/clearance calculations (no production sweep or override map).
function referencePageCrossings(page: DocumentPage): ResolvedBondCrossing[] {
  const candidates = page.objects.flatMap((object, objectLayerIndex) => {
    if (object.type !== "molecule") return [];
    const transform = (atom: { x: number; y: number }) => {
      if (object.rotation === 0) return { x: atom.x, y: atom.y };
      const center = { x: object.x + object.width / 2, y: object.y + object.height / 2 };
      const angle = object.rotation * Math.PI / 180;
      const dx = atom.x - center.x;
      const dy = atom.y - center.y;
      return {
        x: center.x + dx * Math.cos(angle) - dy * Math.sin(angle),
        y: center.y + dx * Math.sin(angle) + dy * Math.cos(angle)
      };
    };
    return object.bonds.flatMap((bond, bondIndex) => {
      const from = object.atoms.find((atom) => atom.id === bond.fromAtomId);
      const to = object.atoms.find((atom) => atom.id === bond.toAtomId);
      return from && to ? [{
        ref: { objectId: object.id, bondId: bond.id }, objectLayerIndex, bondIndex,
        bond, start: transform(from), end: transform(to),
        style: nativeMoleculeBondDrawingStyle(object, bond.id)
      }] : [];
    });
  });
  const crossings: ResolvedBondCrossing[] = [];
  const cross = (a: { x: number; y: number }, b: { x: number; y: number }) => a.x * b.y - a.y * b.x;
  const clampClearance = (value: number) => Math.max(7, Math.min(30, value));
  const stroke = (candidate: typeof candidates[number]) => candidate.bond.display?.bondStyle === "bold"
    ? candidate.style.bondBoldWidthPx : candidate.style.bondStrokeWidthPx;
  for (let i = 0; i < candidates.length; i += 1) {
    const left = candidates[i]!;
    for (let j = i + 1; j < candidates.length; j += 1) {
      const right = candidates[j]!;
      if (left.ref.objectId === right.ref.objectId && [left.bond.fromAtomId, left.bond.toAtomId].some(
        (id) => id === right.bond.fromAtomId || id === right.bond.toAtomId
      )) continue;
      const a = { x: left.end.x - left.start.x, y: left.end.y - left.start.y };
      const b = { x: right.end.x - right.start.x, y: right.end.y - right.start.y };
      const denominator = cross(a, b);
      if (Math.abs(denominator) <= 0.000001) continue;
      const delta = { x: right.start.x - left.start.x, y: right.start.y - left.start.y };
      const t = cross(delta, b) / denominator;
      const u = cross(delta, a) / denominator;
      if (t <= 0.0001 || t >= 0.9999 || u <= 0.0001 || u >= 0.9999) continue;
      const point = { x: left.start.x + a.x * t, y: left.start.y + a.y * t };
      const angleSin = Math.abs(denominator) / (Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y));
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(angleSin)) continue;
      const key = crossingPairKey([left.ref, right.ref]);
      const override = page.crossings.find((candidate) => crossingPairKey(candidate.bonds) === key);
      const frontMatches = (candidate: typeof left) => override?.front.objectId === candidate.ref.objectId &&
        override.front.bondId === candidate.ref.bondId;
      // Independent depth oracle: first matching override, then layer, within-object bond
      // index, then the composite key. An unrelated override front falls through to defaults.
      const depth = frontMatches(left) ? 1 : frontMatches(right) ? -1
        : left.objectLayerIndex !== right.objectLayerIndex ? left.objectLayerIndex - right.objectLayerIndex
        : left.ref.objectId === right.ref.objectId && left.bondIndex !== right.bondIndex ? left.bondIndex - right.bondIndex
        : bondRefKey(left.ref).localeCompare(bondRefKey(right.ref));
      const front = depth >= 0 ? left : right;
      const back = depth >= 0 ? right : left;
      const bonds: ResolvedBondCrossing["bonds"] = bondRefKey(left.ref).localeCompare(bondRefKey(right.ref)) <= 0
        ? [left.ref, right.ref] : [right.ref, left.ref];
      const gap = front.style.bondSpacingMode === "percent"
        ? Math.max(0.5, front.style.bondLengthPx * front.style.bondSpacingPercent / 100)
        : front.style.multipleBondGapPx;
      const footprint = front.bond.display?.bondStyle === "wedge" || front.bond.display?.bondStyle === "hashed"
        ? Math.max(4, front.style.bondStrokeWidthPx * 2.2, front.style.bondBoldWidthPx * 1.05, front.style.bondLengthPx * 0.24)
        : front.bond.display?.bondStyle === "bold"
          ? front.bond.order === "double"
            ? 2 * Math.max(gap, stroke(front) + 1.5 * front.style.bondStrokeWidthPx - gap / 2) + front.style.bondStrokeWidthPx
            : front.bond.order === "triple"
              ? 2 * Math.max(gap, stroke(front) / 2 + front.style.bondStrokeWidthPx * 1.5) + front.style.bondStrokeWidthPx
              : Math.max(stroke(front), 2 * stroke(front) - front.style.bondStrokeWidthPx)
        : stroke(front) + (front.bond.order === "triple" ? gap * 2 : front.bond.order === "double" ? gap : 0);
      crossings.push({
        key, bonds, front: front.ref, back: back.ref, point,
        clearancePx: clampClearance(override?.clearancePx ?? (
          (footprint + stroke(back) + back.style.bondOverlapClearancePx * 0.75) / Math.max(0.28, Math.abs(angleSin))
        )),
        hasOverride: override !== undefined
      });
    }
  }
  return publicCrossings(crossings);
}

function publicCrossings(crossings: readonly ResolvedBondCrossing[]): ResolvedBondCrossing[] {
  // The sweep and all-pairs traversal can visit equal-key crossings in different orders.
  // Compare every field of these crossings while normalizing only their tied ordering.
  return crossings.map(({ key, bonds, front, back, point, clearancePx, hasOverride }) => ({
    key, bonds, front, back, point, clearancePx, hasOverride
  })).sort((left, right) => left.key.localeCompare(right.key) ||
    JSON.stringify(left).localeCompare(JSON.stringify(right)));
}

function referenceDepthWarnings(crossings: readonly ResolvedBondCrossing[]) {
  // Preserve precisely the old three-edge semantics, rather than detecting arbitrary cycles.
  for (const first of crossings) {
    for (const second of crossings) {
      if (bondRefKey(first.back) !== bondRefKey(second.front)) continue;
      for (const third of crossings) {
        if (bondRefKey(second.back) === bondRefKey(third.front) && bondRefKey(third.back) === bondRefKey(first.front)) {
          return [{
            code: "crossing.depth_cycle",
            message: "The page contains a cyclic over/under relationship that may not be realizable as a 3D weave."
          }];
        }
      }
    }
  }
  return [];
}

function benzeneMolecule(overrides: Partial<MoleculeObject> = {}): MoleculeObject {
  return moleculeObject({
    id: "mol_benzene",
    structure: "c1ccccc1",
    x: 120,
    y: 120,
    width: 180,
    height: 120,
    atoms: [
      { id: "atom_001", element: "C", x: 140, y: 180, formalCharge: 0 },
      { id: "atom_002", element: "C", x: 180, y: 140, formalCharge: 0 },
      { id: "atom_003", element: "C", x: 240, y: 140, formalCharge: 0 },
      { id: "atom_004", element: "C", x: 280, y: 180, formalCharge: 0 },
      { id: "atom_005", element: "C", x: 240, y: 220, formalCharge: 0 },
      { id: "atom_006", element: "C", x: 180, y: 220, formalCharge: 0 }
    ],
    bonds: [
      { id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" },
      { id: "bond_002", fromAtomId: "atom_002", toAtomId: "atom_003", order: "double" },
      { id: "bond_003", fromAtomId: "atom_003", toAtomId: "atom_004", order: "single" },
      { id: "bond_004", fromAtomId: "atom_004", toAtomId: "atom_005", order: "double" },
      { id: "bond_005", fromAtomId: "atom_005", toAtomId: "atom_006", order: "single" },
      { id: "bond_006", fromAtomId: "atom_006", toAtomId: "atom_001", order: "double" }
    ],
    ...overrides
  });
}

function fusedAceneMolecule(ringCount: 2 | 3, overrides: Partial<MoleculeObject> = {}): MoleculeObject {
  const atoms = [
    { id: "atom_001", element: "C", x: 100, y: 180, formalCharge: 0 },
    { id: "atom_002", element: "C", x: 140, y: 110, formalCharge: 0 },
    { id: "atom_003", element: "C", x: 220, y: 110, formalCharge: 0 },
    { id: "atom_004", element: "C", x: 260, y: 180, formalCharge: 0 },
    { id: "atom_005", element: "C", x: 220, y: 250, formalCharge: 0 },
    { id: "atom_006", element: "C", x: 140, y: 250, formalCharge: 0 },
    { id: "atom_007", element: "C", x: 300, y: 80, formalCharge: 0 },
    { id: "atom_008", element: "C", x: 360, y: 140, formalCharge: 0 },
    { id: "atom_009", element: "C", x: 360, y: 220, formalCharge: 0 },
    { id: "atom_010", element: "C", x: 300, y: 280, formalCharge: 0 },
    ...(ringCount === 3 ? [
      { id: "atom_011", element: "C", x: 420, y: 80, formalCharge: 0 },
      { id: "atom_012", element: "C", x: 480, y: 140, formalCharge: 0 },
      { id: "atom_013", element: "C", x: 480, y: 220, formalCharge: 0 },
      { id: "atom_014", element: "C", x: 420, y: 280, formalCharge: 0 }
    ] : [])
  ];
  const bonds: MoleculeObject["bonds"] = [
    { id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" },
    { id: "bond_002", fromAtomId: "atom_002", toAtomId: "atom_003", order: "single" },
    { id: "bond_003", fromAtomId: "atom_003", toAtomId: "atom_004", order: "single" },
    { id: "bond_004", fromAtomId: "atom_004", toAtomId: "atom_005", order: "single" },
    { id: "bond_005", fromAtomId: "atom_005", toAtomId: "atom_006", order: "single" },
    { id: "bond_006", fromAtomId: "atom_006", toAtomId: "atom_001", order: "single" },
    { id: "bond_007", fromAtomId: "atom_003", toAtomId: "atom_007", order: "single" },
    { id: "bond_008", fromAtomId: "atom_007", toAtomId: "atom_008", order: "single" },
    { id: "bond_009", fromAtomId: "atom_008", toAtomId: "atom_009", order: "single" },
    { id: "bond_010", fromAtomId: "atom_009", toAtomId: "atom_010", order: "single" },
    { id: "bond_011", fromAtomId: "atom_010", toAtomId: "atom_004", order: "single" },
    ...(ringCount === 3 ? [
      { id: "bond_012", fromAtomId: "atom_008", toAtomId: "atom_011", order: "single" as const },
      { id: "bond_013", fromAtomId: "atom_011", toAtomId: "atom_012", order: "single" as const },
      { id: "bond_014", fromAtomId: "atom_012", toAtomId: "atom_013", order: "single" as const },
      { id: "bond_015", fromAtomId: "atom_013", toAtomId: "atom_014", order: "single" as const },
      { id: "bond_016", fromAtomId: "atom_014", toAtomId: "atom_009", order: "single" as const }
    ] : [])
  ];

  return moleculeObject({
    id: ringCount === 3 ? "mol_anthracene" : "mol_naphthalene",
    structure: ringCount === 3 ? "anthracene-fixture" : "naphthalene-fixture",
    x: 80,
    y: 60,
    width: ringCount === 3 ? 420 : 300,
    height: 240,
    atoms,
    bonds,
    ...overrides
  });
}

function topLevelObjectRuns(fragments: readonly PageSvgElementFragment[]): string[] {
  return fragments.reduce<string[]>((runs, fragment) => {
    const objectId = String(fragment.attrs["data-object-id"] ?? "");
    if (objectId && runs[runs.length - 1] !== objectId) {
      runs.push(objectId);
    }
    return runs;
  }, []);
}

function visiblePrimitiveSignature(
  fragments: readonly PageSvgFragment[],
  inheritedAttrs: Record<string, unknown> = {}
): string[] {
  return fragments.flatMap((fragment) => {
    if (fragment.kind === "text") {
      return [];
    }

    const attrs = { ...inheritedAttrs, ...fragment.attrs };
    const className = String(attrs.class ?? "");
    const current = fragment.tag !== "g" &&
      className !== "native-bond-hit-target" &&
      className !== "native-bond-hover-decorator" &&
      className !== "native-atom-hit-target" &&
      className !== "native-crossing-hit-target"
      ? [[
          fragment.tag,
          attrs["data-object-id"],
          attrs["data-object-type"],
          attrs["data-bond-id"],
          attrs["data-bond-layer-id"],
          attrs.class,
          attrs.x1,
          attrs.y1,
          attrs.x2,
          attrs.y2,
          attrs.x,
          attrs.y,
          attrs["text-anchor"]
        ].filter((value) => value !== undefined && value !== "").join("|")]
      : [];

    return [
      ...current,
      ...visiblePrimitiveSignature(fragment.children, attrs)
    ];
  });
}

describe("large molecules", () => {
  function chainOntoBenzene(chainLength: number): MoleculeObject {
    const benzene = benzeneMolecule();
    const atoms = [...benzene.atoms];
    const bonds = [...benzene.bonds];
    let previous = "atom_001";
    for (let index = 0; index < chainLength; index += 1) {
      const id = `chain_${index}`;
      atoms.push({ id, element: "C", x: 100 - index * 14, y: 180 + (index % 2) * 8, formalCharge: 0 });
      bonds.push({ id: `chain_bond_${index}`, fromAtomId: previous, toAtomId: id, order: "single" });
      previous = id;
    }
    return moleculeObject({ ...benzene, id: "mol_long", atoms, bonds });
  }

  it("still finds the ring at the end of a long chain once bridges are skipped", () => {
    const rings = nativeMoleculeRings(chainOntoBenzene(3000));
    expect(rings).toHaveLength(1);
    expect(rings[0]!.bondIds).toEqual(["bond_001", "bond_002", "bond_003", "bond_004", "bond_005", "bond_006"]);
  });

  it("does not mistake two parallel bonds for bridges, and still finds fused rings", () => {
    const naphthalene = nativeMoleculeRings(fusedAceneMolecule(2));
    expect(naphthalene).toHaveLength(2);
    const benzene = benzeneMolecule();
    const doubled = moleculeObject({
      ...benzene,
      bonds: [...benzene.bonds, { id: "bond_parallel", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" }]
    });
    expect(nativeMoleculeRings(doubled).length).toBeGreaterThanOrEqual(1);
  });

  it("labels every atom of a long chain the way a short chain labels them", () => {
    const long = chainOntoBenzene(2000);
    const short = chainOntoBenzene(3);
    const labelOf = (molecule: MoleculeObject, atomId: string) =>
      atomDisplayLabel(molecule.atoms.find((atom) => atom.id === atomId)!, molecule.bonds, undefined, molecule.atoms);
    // The terminal carbon, an interior chain carbon, and the ring junction.
    expect(labelOf(long, "chain_1999")).toBe(labelOf(short, "chain_2"));
    expect(labelOf(long, "chain_500")).toBe(labelOf(short, "chain_1"));
    expect(labelOf(long, "atom_001")).toBe(labelOf(short, "atom_001"));
  });
});

describe("layout-engine page SVG planner", () => {
  it("reports stable native molecule ring keys for benzene, naphthalene, and anthracene", () => {
    const benzeneRings = nativeMoleculeRings(benzeneMolecule());
    expect(benzeneRings).toHaveLength(1);
    expect(benzeneRings[0]).toMatchObject({
      ringKey: "bond_001|bond_002|bond_003|bond_004|bond_005|bond_006",
      bondIds: ["bond_001", "bond_002", "bond_003", "bond_004", "bond_005", "bond_006"]
    });
    expect(benzeneRings[0]?.area).toBeGreaterThan(0);
    expect(benzeneRings[0]?.center).toMatchObject({ x: 210, y: 180 });

    const naphthaleneRings = nativeMoleculeRings(fusedAceneMolecule(2));
    expect(naphthaleneRings).toHaveLength(2);
    expect(new Set(naphthaleneRings.map((ring) => ring.ringKey)).size).toBe(2);

    const anthraceneRings = nativeMoleculeRings(fusedAceneMolecule(3));
    expect(anthraceneRings).toHaveLength(3);
    expect(new Set(anthraceneRings.map((ring) => ring.ringKey)).size).toBe(3);
  });

  it("resolves the ring whose interior contains a point", () => {
    const molecule = benzeneMolecule();
    const ring = nativeMoleculeRings(molecule)[0]!;
    expect(nativeMoleculeRingAtPoint(molecule, ring.center)?.ringKey).toBe(ring.ringKey);
  });

  it("returns no ring when the point is outside every interior", () => {
    expect(nativeMoleculeRingAtPoint(benzeneMolecule(), { x: -1000, y: -1000 })).toBeUndefined();
  });

  it("picks the containing ring per interior in a fused system", () => {
    const molecule = fusedAceneMolecule(3);
    nativeMoleculeRings(molecule).forEach((ring) => {
      expect(nativeMoleculeRingAtPoint(molecule, ring.center)?.ringKey).toBe(ring.ringKey);
    });
  });

  it("keeps native molecule ring keys stable after moving, rotating, and scaling the object", () => {
    const molecule = fusedAceneMolecule(3);
    const before = nativeMoleculeRings(molecule).map((ring) => ring.ringKey);
    const transformed = {
      ...molecule,
      x: molecule.x + 34,
      y: molecule.y - 18,
      width: molecule.width * 1.8,
      height: molecule.height * 0.75,
      rotation: 37,
      transform: {
        rotationDegrees: 37,
        scaleX: 1.8,
        scaleY: 0.75,
        tiltXDegrees: 12,
        tiltYDegrees: -8
      }
    } satisfies MoleculeObject;

    expect(nativeMoleculeRings(transformed).map((ring) => ring.ringKey)).toEqual(before);
  });

  it("produces one globally ordered fragment stream for multiple molecules", () => {
    const page = pageWithObjects([
      moleculeObject({ id: "mol_back" }),
      moleculeObject({ id: "mol_front" })
    ]);

    const plan = planPageSvgRender(page);

    expect(topLevelObjectRuns(plan.fragments)).toEqual(["mol_back", "mol_front"]);
    expect(plan.fragments.map((fragment) => fragment.key)).not.toContain("object-mol_back");
    expect(plan.fragments.map((fragment) => fragment.key)).not.toContain("object-mol_front");
    expect(plan.fragments.every((fragment) => fragment.attrs["data-object-id"] !== undefined)).toBe(true);
    expect(plan.fragments.filter((fragment) => fragment.attrs["data-bond-layer-id"] === "bond_001")).toHaveLength(2);
  });

  it("keeps later bonds over earlier crossing bonds inside one molecule", () => {
    const crossingMolecule = moleculeObject({
      id: "mol_crossing",
      structure: "CC.CC",
      atoms: [
        { id: "atom_back_001", element: "C", x: 140, y: 180, formalCharge: 0 },
        { id: "atom_back_002", element: "C", x: 220, y: 180, formalCharge: 0 },
        { id: "atom_front_001", element: "C", x: 180, y: 140, formalCharge: 0 },
        { id: "atom_front_002", element: "C", x: 180, y: 220, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_back", fromAtomId: "atom_back_001", toAtomId: "atom_back_002", order: "single" },
        { id: "bond_front", fromAtomId: "atom_front_001", toAtomId: "atom_front_002", order: "single" }
      ]
    });

    const plan = planPageSvgRender(pageWithObjects([crossingMolecule]));
    const elements = plan.fragments.flatMap(elementFragments);
    const bondLayers = plan.fragments
      .filter((child) => child.attrs["data-bond-layer-id"]);
    const backLines = elements.filter((fragment) =>
      String(fragment.attrs.class).includes("native-bond-line") && fragment.attrs["data-bond-id"] === "bond_back"
    );
    const frontLines = elements.filter((fragment) =>
      String(fragment.attrs.class).includes("native-bond-line") && fragment.attrs["data-bond-id"] === "bond_front"
    );

    expect(bondLayers.map((child) => child.attrs["data-bond-layer-id"])).toEqual(["bond_back", "bond_front"]);
    expect(plan.crossings).toHaveLength(1);
    expect(plan.crossings[0].front).toEqual({ objectId: "mol_crossing", bondId: "bond_front" });
    expect(backLines).toHaveLength(2);
    expect(frontLines).toHaveLength(1);
    expect(elements.some((fragment) => fragment.attrs.class === "native-bond-knockout")).toBe(false);
  });

  it("does not plan a false whole-junction gap for bonds sharing one atom", () => {
    const geminalMolecule = moleculeObject({
      id: "mol_geminal",
      structure: "CC(C)C",
      atoms: [
        { id: "atom_center", element: "C", x: 180, y: 180, formalCharge: 0 },
        { id: "atom_left", element: "C", x: 140, y: 180, formalCharge: 0 },
        { id: "atom_up", element: "C", x: 200, y: 140, formalCharge: 0 },
        { id: "atom_right", element: "C", x: 220, y: 165, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_left", fromAtomId: "atom_left", toAtomId: "atom_center", order: "single" },
        { id: "bond_up", fromAtomId: "atom_center", toAtomId: "atom_up", order: "single" },
        { id: "bond_right", fromAtomId: "atom_center", toAtomId: "atom_right", order: "single" }
      ]
    });

    const plan = planPageSvgRender(pageWithObjects([geminalMolecule]));
    const elements = plan.fragments.flatMap(elementFragments);
    const upLine = elements.find((fragment) =>
      String(fragment.attrs.class).includes("native-bond-line") && fragment.attrs["data-bond-id"] === "bond_up"
    );
    const upKnockout = elements.find((fragment) =>
      fragment.attrs.class === "native-bond-knockout" && fragment.attrs["data-bond-id"] === "bond_up"
    );

    expect(plan.crossings).toHaveLength(0);
    expect(upLine).toMatchObject({ attrs: { x1: 180, y1: 180 } });
    expect(upKnockout).toBeUndefined();
  });

  it("resolves cross-object crossings with the later object as the default front bond", () => {
    const back = moleculeObject({
      id: "mol_back",
      atoms: [
        { id: "atom_001", element: "C", x: 140, y: 180, formalCharge: 0 },
        { id: "atom_002", element: "C", x: 220, y: 180, formalCharge: 0 }
      ],
      bonds: [{ id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" }]
    });
    const front = moleculeObject({
      id: "mol_front",
      atoms: [
        { id: "atom_001", element: "C", x: 180, y: 140, formalCharge: 0 },
        { id: "atom_002", element: "C", x: 180, y: 220, formalCharge: 0 }
      ],
      bonds: [{ id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" }]
    });

    const plan = planPageSvgRender(pageWithObjects([back, front]));
    const elements = plan.fragments.flatMap(elementFragments);
    const backFragment = plan.fragments.find((fragment) =>
      fragment.attrs["data-object-id"] === "mol_back" && fragment.attrs["data-bond-layer-id"] === "bond_001"
    );
    const backLines = backFragment ? elementFragments(backFragment).filter((fragment) =>
      String(fragment.attrs.class).includes("native-bond-line") && fragment.attrs["data-bond-id"] === "bond_001"
    ) : [];
    const crossingHit = elements.find((fragment) => fragment.attrs.class === "native-crossing-hit-target");
    const backHoverDecorators = backFragment ? elementFragments(backFragment).filter((fragment) =>
      fragment.attrs.class === "native-bond-hover-decorator" && fragment.attrs["data-bond-id"] === "bond_001"
    ) : [];

    expect(plan.crossings).toHaveLength(1);
    expect(plan.crossings[0]).toMatchObject({
      front: { objectId: "mol_front", bondId: "bond_001" },
      back: { objectId: "mol_back", bondId: "bond_001" },
      point: { x: 180, y: 180 }
    });
    expect(backLines).toHaveLength(2);
    expect(crossingHit).toMatchObject({
      attrs: {
        "data-hit-target": "crossing",
        "data-crossing-key": "mol_back::bond_001|mol_front::bond_001",
        cx: 180,
        cy: 180
      }
    });
    expect(backHoverDecorators).toHaveLength(2);
  });

  it("re-plans a molecule only when it, its layer, or the crossing gaps on its bonds change", () => {
    const horizontal = moleculeObject({
      id: "mol_back",
      atoms: [
        { id: "atom_001", element: "C", x: 140, y: 180, formalCharge: 0 },
        { id: "atom_002", element: "C", x: 220, y: 180, formalCharge: 0 }
      ],
      bonds: [{ id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" }]
    });
    const vertical = (x: number) => moleculeObject({
      id: "mol_front",
      atoms: [
        { id: "atom_001", element: "C", x, y: 140, formalCharge: 0 },
        { id: "atom_002", element: "C", x, y: 220, formalCharge: 0 }
      ],
      bonds: [{ id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" }]
    });
    const backFragments = (page: DocumentPage) =>
      planPageSvgRender(page).fragments.filter((fragment) => fragment.attrs["data-object-id"] === "mol_back");
    const front = vertical(180);
    const first = backFragments(pageWithObjects([horizontal, front]));

    // The same objects again: the planned fragments are reused, not rebuilt.
    const again = backFragments(pageWithObjects([horizontal, front]));
    expect(again).toHaveLength(first.length);
    again.forEach((fragment, index) => expect(fragment).toBe(first[index]));

    // The molecule in front moves, so the gap it cuts in this one moves: re-planned, and different.
    const shifted = backFragments(pageWithObjects([horizontal, vertical(200)]));
    expect(shifted[0]).not.toBe(first[0]);
    expect(shifted).not.toEqual(first);

    // A new layer index re-plans too (the index is written into the fragments).
    const reordered = backFragments(pageWithObjects([front, horizontal]));
    expect(reordered[0]).not.toBe(first[0]);
  });

  it("uses explicit crossing overrides to flip the local gap", () => {
    const back = moleculeObject({
      id: "mol_back",
      atoms: [
        { id: "atom_001", element: "C", x: 140, y: 180, formalCharge: 0 },
        { id: "atom_002", element: "C", x: 220, y: 180, formalCharge: 0 }
      ],
      bonds: [{ id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" }]
    });
    const front = moleculeObject({
      id: "mol_front",
      atoms: [
        { id: "atom_001", element: "C", x: 180, y: 140, formalCharge: 0 },
        { id: "atom_002", element: "C", x: 180, y: 220, formalCharge: 0 }
      ],
      bonds: [{ id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" }]
    });
    const crossings: DocumentPage["crossings"] = [{
      bonds: [
        { objectId: "mol_back", bondId: "bond_001" },
        { objectId: "mol_front", bondId: "bond_001" }
      ],
      front: { objectId: "mol_back", bondId: "bond_001" }
    }];
    const page = {
      ...pageWithObjects([back, front]),
      crossings
    };

    const plan = planPageSvgRender(page);
    const frontFragment = plan.fragments.find((fragment) =>
      fragment.attrs["data-object-id"] === "mol_front" && fragment.attrs["data-bond-layer-id"] === "bond_001"
    );
    const frontMoleculeLines = frontFragment ? elementFragments(frontFragment).filter((fragment) =>
      String(fragment.attrs.class).includes("native-bond-line") && fragment.attrs["data-bond-id"] === "bond_001"
    ) : [];

    expect(plan.crossings[0]).toMatchObject({
      front: { objectId: "mol_back", bondId: "bond_001" },
      back: { objectId: "mol_front", bondId: "bond_001" },
      hasOverride: true
    });
    expect(frontMoleculeLines).toHaveLength(2);
  });

  it.each([false, true])("warns exactly once only when three crossing bonds form a depth cycle (cyclic=%s)", (cyclic) => {
    const objects = [
      [[140, 180], [220, 180]],
      [[180, 140], [180, 220]],
      [[140, 140], [220, 220]]
    ].map((ends, index) => moleculeObject({
      id: `mol_depth_${index}`,
      atoms: ends.map(([x, y], atomIndex) => ({
        id: `atom_00${atomIndex + 1}`, element: "C", x, y, formalCharge: 0
      }))
    }));
    const page = pageWithObjects(objects);
    if (cyclic) {
      // Default: 2 > 1 > 0. Flip only 0/2, closing 0 > 2 > 1 > 0.
      const front = { objectId: objects[0].id, bondId: "bond_001" };
      page.crossings = [{
        bonds: [front, { objectId: objects[2].id, bondId: "bond_001" }],
        front
      }];
    }

    const plan = planPageSvgRender(page);
    expect(plan.crossings).toHaveLength(3);
    expect(plan.warnings).toEqual(cyclic ? [{
      code: "crossing.depth_cycle",
      message: "The page contains a cyclic over/under relationship that may not be realizable as a 3D weave."
    }] : []);
  });

  it("preserves the absence of a depth warning for a four-edge cycle without a three-edge cycle", () => {
    const objects = [
      [[140, 160], [220, 160]],
      [[160, 140], [160, 220]],
      [[140, 200], [220, 200]],
      [[200, 140], [200, 220]]
    ].map((ends, index) => moleculeObject({
      id: `mol_four_cycle_${index}`,
      atoms: ends.map(([x, y], atomIndex) => ({
        id: `atom_00${atomIndex + 1}`, element: "C", x, y, formalCharge: 0
      }))
    }));
    const refs = objects.map((object) => ({ objectId: object.id, bondId: "bond_001" }));
    const page = pageWithObjects(objects);
    page.crossings = refs.map((front, index) => ({
      bonds: [front, refs[(index + 1) % refs.length]],
      front
    }));

    const plan = planPageSvgRender(page);
    expect(plan.crossings).toHaveLength(4);
    expect(plan.crossings.map(({ front, back }) => [front.objectId, back.objectId])).toEqual([
      [objects[0].id, objects[1].id],
      [objects[3].id, objects[0].id],
      [objects[1].id, objects[2].id],
      [objects[2].id, objects[3].id]
    ]);
    expect(plan.warnings).toEqual([]);
  });

  it.each([
    { name: "duplicate object ids", refs: [
      { objectId: "A", bondId: "b" }, { objectId: "B", bondId: "b" },
      { objectId: "C", bondId: "b" }, { objectId: "A", bondId: "b" }
    ] },
    { name: "colliding composite bond keys", refs: [
      { objectId: "x::y", bondId: "z" }, { objectId: "x", bondId: "y::z" }
    ] }
  ])("warns about default depth cycles with $name", ({ refs }) => {
    const page = pageWithObjects(refs.map((ref, index) => {
      const angle = index * Math.PI / 4;
      const atoms = [-1, 1].map((sign, atomIndex) => ({
        id: `a${index}_${atomIndex}`, element: "C", formalCharge: 0,
        x: 180 + sign * 60 * Math.cos(angle), y: 180 + sign * 60 * Math.sin(angle)
      }));
      return moleculeObject({
        id: ref.objectId, atoms,
        bonds: [{ id: ref.bondId, fromAtomId: atoms[0]!.id, toAtomId: atoms[1]!.id, order: "single" }]
      });
    }));
    expect(DocumentPageSchema.safeParse(page).success).toBe(true);
    const expected = referencePageCrossings(page);
    const warnings = [{
      code: "crossing.depth_cycle",
      message: "The page contains a cyclic over/under relationship that may not be realizable as a 3D weave."
    }];
    expect(expected).toHaveLength(refs.length === 4 ? 6 : 1);
    expect(referenceDepthWarnings(expected)).toEqual(warnings);
    const actual = planPageSvgRender(page);
    expect(publicCrossings(actual.crossings)).toEqual(expected);
    expect(actual.warnings).toEqual(warnings);

    // An unrelated overridden edge must not hide default cycles when keys are merged.
    // Its nonmatching front preserves the default order.
    page.objects.push(...["isolated_left", "isolated_right"].map((id, index) => moleculeObject({
      id,
      atoms: [
        { id: "atom_001", element: "C", formalCharge: 0, x: 400, y: 400 + index * 80 },
        { id: "atom_002", element: "C", formalCharge: 0, x: 480, y: 480 - index * 80 }
      ]
    })));
    page.crossings.push({
      bonds: [{ objectId: "isolated_left", bondId: "bond_001" }, { objectId: "isolated_right", bondId: "bond_001" }],
      front: { objectId: "absent", bondId: "absent" }
    });
    const withOverride = referencePageCrossings(page);
    expect(withOverride.filter((crossing) => crossing.hasOverride)).toHaveLength(1);
    expect(publicCrossings(planPageSvgRender(page).crossings)).toEqual(withOverride);
    expect(planPageSvgRender(page).warnings).toEqual(warnings);
  });

  it("matches all-pairs crossing resolution and brute-force depth warnings on seeded random pages", () => {
    let seed = 0x123d3f;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    let cyclicPages = 0;
    let noncyclicOverridePages = 0;
    let duplicateIdPages = 0;
    let compositeCollisionPages = 0;
    let nonmatchingFronts = 0;
    for (let sample = 0; sample < 240; sample += 1) {
      const forceCycle = sample % 6 === 5;
      const objects = Array.from({ length: 3 + Math.floor(random() * 3) }, (_, objectIndex) => {
        const bondCount = 1 + Math.floor(random() * 3);
        const atoms = Array.from({ length: bondCount * 2 }, (_, atomIndex) => {
          const angle = objectIndex * Math.PI / 3;
          const sign = atomIndex === 0 ? -1 : 1;
          return {
            id: `a${objectIndex}_${atomIndex}`, element: "C", formalCharge: 0,
            x: forceCycle && objectIndex < 3 && atomIndex < 2 ? 180 + sign * 60 * Math.cos(angle) : 100 + random() * 160,
            y: forceCycle && objectIndex < 3 && atomIndex < 2 ? 180 + sign * 60 * Math.sin(angle) : 100 + random() * 160
          };
        });
        const bonds = Array.from({ length: bondCount }, (_, bondIndex) => ({
          id: `b${bondIndex}`, fromAtomId: `a${objectIndex}_${bondIndex * 2}`, toAtomId: `a${objectIndex}_${bondIndex * 2 + 1}`,
          order: (["single", "double", "triple"] as const)[Math.floor(random() * 3)]!,
          display: { bondStyle: ([undefined, "bold", "wedge", "hashed"] as const)[Math.floor(random() * 4)] }
        }));
        return moleculeObject({
          id: `random_${sample}_${objectIndex}`, atoms, bonds,
          rotation: forceCycle ? 0 : Math.floor(random() * 4) * 30
        });
      });
      if (sample % 6 === 0 || sample % 6 === 1) {
        objects[objects.length - 1]!.id = objects[0]!.id;
        duplicateIdPages += 1;
      } else if (sample % 6 === 2 || sample % 6 === 3) {
        objects[0]!.id = "x::y";
        objects[0]!.bonds[0]!.id = "z";
        objects[1]!.id = "x";
        objects[1]!.bonds[0]!.id = "y::z";
        compositeCollisionPages += 1;
      }
      const page = pageWithObjects(objects);
      const refs = objects.flatMap((object) => object.bonds.map((bond) => ({ objectId: object.id, bondId: bond.id })));
      if (sample % 2 === 1) {
        // Include nonintersecting pairs, reversed pair order and duplicate overrides.
        for (let i = 0; i < refs.length; i += 1) {
          for (let j = i + 1; j < refs.length; j += 1) {
            if (random() > 0.25) continue;
            const bonds: ResolvedBondCrossing["bonds"] = random() < 0.5 ? [refs[i]!, refs[j]!] : [refs[j]!, refs[i]!];
            const front = random() < 0.2 ? { objectId: "absent", bondId: "absent" }
              : random() < 0.5 ? bonds[0] : bonds[1];
            if (front.objectId === "absent") nonmatchingFronts += 1;
            const clearancePx = random() < 0.5 ? undefined : random() * 45;
            page.crossings.push({ bonds, front, clearancePx });
            if (random() < 0.2) page.crossings.push({ bonds: [bonds[1], bonds[0]], front: bonds[0], clearancePx: 30 });
          }
        }
      }
      if (forceCycle) {
        const [a, b, c] = objects.slice(0, 3).map((object) => ({ objectId: object.id, bondId: "b0" }));
        // First-match overrides force a > c > b > a, regardless of other random overrides.
        page.crossings.unshift(
          { bonds: [a!, c!], front: a! },
          { bonds: [c!, b!], front: c! },
          { bonds: [b!, a!], front: b! }
        );
      }
      const expected = referencePageCrossings(page);
      const warnings = referenceDepthWarnings(expected);
      const actual = planPageSvgRender(page);
      expect(publicCrossings(actual.crossings), `sample ${sample}`).toEqual(expected);
      expect(actual.warnings, `sample ${sample}`).toEqual(warnings);
      if (forceCycle) expect(warnings).toHaveLength(1);
      if (warnings.length) cyclicPages += 1;
      else if (expected.some((crossing) => crossing.hasOverride)) noncyclicOverridePages += 1;
    }
    expect(cyclicPages).toBeGreaterThanOrEqual(40);
    expect(noncyclicOverridePages).toBeGreaterThan(0);
    expect(duplicateIdPages).toBe(80);
    expect(compositeCollisionPages).toBe(80);
    expect(nonmatchingFronts).toBeGreaterThan(0);
  });

  it("resolves the 256 overlapping benzene rings identically to the all-pairs reference", () => {
    const base = benzeneMolecule();
    const benzene = benzeneMolecule({
      x: 120, y: 90, width: 180, height: 180,
      atoms: base.atoms.map((atom, index) => ({
        ...atom,
        x: 210 + 90 * Math.cos(index * Math.PI / 3),
        y: 180 + 90 * Math.sin(index * Math.PI / 3)
      }))
    });
    const page = pageWithObjects(Array.from({ length: 256 }, (_, index) => {
      const dx = (index % 16) * 24;
      const dy = Math.floor(index / 16) * 24;
      return {
        ...benzene,
        id: `mol_perf_benzene_${index}`,
        x: benzene.x + dx,
        y: benzene.y + dy,
        atoms: benzene.atoms.map((atom) => ({ ...atom, x: atom.x + dx, y: atom.y + dy }))
      };
    }));

    const plan = planPageSvgRender(page);
    const expected = referencePageCrossings(page);

    // Guard the workload too: a sparse fixture would not catch the old cubic cycle check.
    expect(plan.crossings.length).toBeGreaterThan(20_000);
    expect(publicCrossings(plan.crossings)).toEqual(expected);
    // On this large no-override graph the strict layer order proves acyclicity without
    // making the test's brute-force three-edge search itself the performance bottleneck.
    const layerById = new Map(page.objects.map((object, index) => [object.id, index]));
    expect(expected.every((crossing) => !crossing.hasOverride &&
      layerById.get(crossing.front.objectId)! > layerById.get(crossing.back.objectId)!
    )).toBe(true);
    expect(plan.warnings).toEqual([]);
  }, 10_000);

  it("ignores endpoint touches instead of creating spurious crossing gaps", () => {
    const horizontal = moleculeObject({
      id: "mol_horizontal",
      atoms: [
        { id: "atom_001", element: "C", x: 140, y: 180, formalCharge: 0 },
        { id: "atom_002", element: "C", x: 180, y: 180, formalCharge: 0 }
      ]
    });
    const vertical = moleculeObject({
      id: "mol_vertical",
      atoms: [
        { id: "atom_001", element: "C", x: 180, y: 180, formalCharge: 0 },
        { id: "atom_002", element: "C", x: 180, y: 220, formalCharge: 0 }
      ]
    });

    expect(planPageSvgRender(pageWithObjects([horizontal, vertical])).crossings).toHaveLength(0);
  });

  it("preserves mixed object order across text, charge marks, arrows, and graphics", () => {
    const page = pageWithObjects([
      {
        id: "text_001",
        type: "text",
        x: 10,
        y: 20,
        width: 100,
        height: 40,
        rotation: 0,
        style: {},
        text: "hello",
        spans: []
      },
      {
        id: "charge_001",
        type: "electron-mark",
        x: 130,
        y: 20,
        width: 24,
        height: 24,
        rotation: 0,
        style: {},
        markKind: "charge",
        anchor: { kind: "point", point: { x: 142, y: 32 } },
        charge: -1
      },
      {
        id: "arrow_001",
        type: "reaction-arrow",
        x: 170,
        y: 20,
        width: 80,
        height: 24,
        rotation: 0,
        style: {},
        arrowKind: "forward",
        start: { kind: "point", point: { x: 170, y: 32 } },
        end: { kind: "point", point: { x: 250, y: 32 } },
        labels: []
      },
      {
        id: "graphic_001",
        type: "graphic",
        x: 270,
        y: 20,
        width: 60,
        height: 30,
        rotation: 0,
        style: {},
        graphicKind: "rect",
        data: {}
      }
    ]);

    const plan = planPageSvgRender(page);

    expect(topLevelObjectRuns(plan.fragments)).toEqual([
      "text_001",
      "charge_001",
      "arrow_001",
      "graphic_001"
    ]);
    expect(plan.fragments.filter((fragment) => fragment.attrs["data-object-id"] === "arrow_001")).toHaveLength(2);
    const arrowFragments = plan.fragments.filter((fragment) => fragment.attrs["data-object-id"] === "arrow_001");
    expect(arrowFragments.map((fragment) => fragment.tag)).toEqual(["line", "polygon"]);
    expect(arrowFragments.flatMap((fragment) => fragment.children)).toEqual([]);
  });

  it("renders bracket objects as real glyph paths instead of the labeled fallback", () => {
    const page = pageWithObjects([
      {
        id: "bracket_001",
        type: "bracket",
        x: 40,
        y: 60,
        width: 16,
        height: 64,
        rotation: 0,
        style: {},
        bracketKind: "curly",
        containedObjectIds: []
      }
    ]);

    const plan = planPageSvgRender(page);
    const bracketFragments = plan.fragments.filter(
      (fragment) => fragment.attrs["data-object-id"] === "bracket_001"
    );

    expect(bracketFragments.map((fragment) => fragment.tag)).toEqual(["path"]);
    expect(bracketFragments[0].attrs["data-bracket-kind"]).toBe("curly");
    expect(bracketFragments[0].attrs.transform).toContain("translate(40 60)");
    expect(String(bracketFragments[0].attrs.d)).toContain("C");
    expect(plan.warnings.map((warning) => warning.code)).not.toContain("export.svg.object_fallback");
  });

  it("shares one bracket glyph outline across bracket kinds", () => {
    expect(bracketGlyphPathD("square", 16, 64)).toBe("M 15 0 L 0 0 L 0 63 L 15 63");
    expect(bracketGlyphPathD("curly", 16, 64)).toContain("C");
    expect(bracketGlyphPathD("round", 16, 64).startsWith("M 15 0 C")).toBe(true);
    // Polymer and unknown fall back to the square outline.
    expect(bracketGlyphPathD("polymer", 16, 64)).toBe(bracketGlyphPathD("square", 16, 64));
    expect(bracketGlyphPathD("unknown", 16, 64)).toBe(bracketGlyphPathD("square", 16, 64));
  });

  it("plans reaction-arrow geometry per arrow kind", () => {
    const start = { x: 0, y: 0 };
    const end = { x: 100, y: 0 };

    const forward = planReactionArrowGeometry("forward", start, end);
    expect(forward.lines).toHaveLength(1);
    expect(forward.heads).toHaveLength(1);
    expect(forward.heads[0].filled).toBe(true);
    expect(forward.heads[0].points[0]).toEqual(end);

    const resonance = planReactionArrowGeometry("resonance", start, end);
    expect(resonance.lines).toHaveLength(1);
    expect(resonance.heads).toHaveLength(2);
    expect(resonance.heads[0].points[0]).toEqual(end);
    expect(resonance.heads[1].points[0]).toEqual(start);

    const equilibrium = planReactionArrowGeometry("equilibrium", start, end);
    expect(equilibrium.lines).toHaveLength(2);
    expect(equilibrium.heads).toHaveLength(2);
    // Two parallel shafts offset symmetrically about the centerline.
    expect(equilibrium.lines[0].start.y).toBeCloseTo(-equilibrium.lines[1].start.y);
    // The top harpoon tips at the end side, the bottom harpoon at the start side.
    expect(equilibrium.heads[0].points[0].x).toBeCloseTo(100);
    expect(equilibrium.heads[1].points[0].x).toBeCloseTo(0);

    const retro = planReactionArrowGeometry("retrosynthesis", start, end);
    expect(retro.lines).toHaveLength(4);
    expect(retro.heads).toHaveLength(0);
    // Chevron legs meet at the end point.
    expect(retro.lines[2].start).toEqual(end);
    expect(retro.lines[3].start).toEqual(end);

    const unknown = planReactionArrowGeometry("unknown", start, end);
    expect(unknown.lines).toHaveLength(1);
    expect(unknown.heads).toHaveLength(0);

    const degenerate = planReactionArrowGeometry("forward", start, start);
    expect(degenerate.lines).toHaveLength(1);
    expect(degenerate.heads).toHaveLength(0);
  });

  it("skips group metadata while exporting grouped children", () => {
    const page = pageWithObjects([
      {
        id: "text_group_child",
        type: "text",
        x: 10,
        y: 20,
        width: 100,
        height: 40,
        rotation: 0,
        style: {},
        text: "grouped",
        spans: []
      },
      {
        id: "group_001",
        type: "group",
        x: 10,
        y: 20,
        width: 100,
        height: 40,
        rotation: 0,
        style: {},
        childObjectIds: ["text_group_child"]
      }
    ]);

    const plan = planPageSvgRender(page);

    expect(plan.fragments.some((fragment) => fragment.attrs["data-object-id"] === "group_001")).toBe(false);
    expect(plan.fragments.some((fragment) => fragment.attrs["data-object-id"] === "text_group_child")).toBe(true);
    expect(plan.warnings.some((warning) => warning.objectId === "group_001")).toBe(false);
  });

  it("keeps the visible primitive stream stable while flattening object wrappers", () => {
    const page = pageWithObjects([
      moleculeObject({
        id: "mol_snapshot",
        structure: "CC",
        atoms: [
          { id: "atom_001", element: "C", x: 120, y: 160, formalCharge: 0 },
          { id: "atom_002", element: "O", x: 164, y: 160, formalCharge: -1 }
        ],
        bonds: [{ id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "double", display: { doubleBondSide: "left" } }]
      }),
      {
        id: "text_snapshot",
        type: "text",
        x: 220,
        y: 160,
        width: 80,
        height: 32,
        rotation: 0,
        style: {},
        text: "N+",
        spans: []
      },
      {
        id: "charge_snapshot",
        type: "electron-mark",
        x: 320,
        y: 160,
        width: 18,
        height: 18,
        rotation: 0,
        style: {},
        markKind: "charge",
        anchor: { kind: "point", point: { x: 329, y: 169 } },
        charge: 1
      }
    ]);

    expect(visiblePrimitiveSignature(planPageSvgRender(page).fragments)).toMatchInlineSnapshot(`
      [
        "line|mol_snapshot|molecule|bond_001|bond_001|native-bond-line native-bond-double|120|160|155.75|160",
        "line|mol_snapshot|molecule|bond_001|bond_001|native-bond-line native-bond-double|124.5|164.8|151.25|164.8",
        "text|mol_snapshot|molecule|native-atom-label-run|0|0|middle",
        "text|mol_snapshot|molecule|native-atom-label-run|5.650499999999999|-3.5319374999999997|start",
        "text|text_snapshot|text|220|178|start",
        "tspan|text_snapshot|text|220|178|start",
        "circle|charge_snapshot|electron-mark",
        "line|charge_snapshot|electron-mark|325.832|169|332.168|169",
        "line|charge_snapshot|electron-mark|329|165.832|329|172.168",
      ]
    `);
  });

  const chargeMarkObject = (
    id: string,
    charge: number,
    overrides: Partial<ElectronMarkObject> = {}
  ): ElectronMarkObject => ({
    id,
    type: "electron-mark",
    x: 320,
    y: 160,
    width: 18,
    height: 18,
    rotation: 0,
    style: {},
    markKind: "charge",
    anchor: { kind: "point", point: { x: 329, y: 169 } },
    charge,
    ...overrides
  });

  const plannedChargeMark = (id: string, charge: number, overrides: Partial<ElectronMarkObject> = {}) =>
    planPageSvgRender(pageWithObjects([chargeMarkObject(id, charge, overrides)])).fragments
      .filter((fragment) => fragment.attrs["data-object-id"] === id);

  const fragmentsByTag = (fragments: PageSvgElementFragment[], tag: string) =>
    fragments.filter((fragment) => fragment.tag === tag);

  const numeralText = (numeral: PageSvgElementFragment | undefined) =>
    numeral?.children.map((child) => (child.kind === "text" ? child.text : "")).join("");

  it("renders a multi-magnitude charge mark as a circled numeral glyph", () => {
    // planPageSvgRender flattens the object wrapper, so each of the mark's primitives lands in
    // the top-level stream carrying the object's data-* attributes.
    const fragments = plannedChargeMark("charge_double", 2);

    // The reported charge is sign × magnitude, and the glyph keeps the circled default style.
    expect(fragments[0]?.attrs).toMatchObject({
      "data-mark-kind": "charge",
      "data-charge": 2,
      "data-charge-style": "circled"
    });

    const ring = fragmentsByTag(fragments, "circle");
    const numeral = fragmentsByTag(fragments, "text");
    expect(ring).toHaveLength(1);
    expect(numeral).toHaveLength(1);
    // Multi-magnitude marks use the larger 0.42·min radius so the ring clears the numeral.
    expect(ring[0]?.attrs.r).toBe(18 * 0.42);
    // Vector bars can't carry the count, so the mark is bold centered text — no bar lines.
    expect(numeral[0]?.attrs).toMatchObject({
      x: 329,
      y: 169,
      "text-anchor": "middle",
      "dominant-baseline": "central",
      "font-size": 18 * 0.42 * 1.35,
      "font-weight": 700
    });
    expect(numeralText(numeral[0])).toBe("2+");
    expect(fragmentsByTag(fragments, "line")).toHaveLength(0);
  });

  it("renders a negative multi-magnitude charge mark with the minus numeral", () => {
    const fragments = plannedChargeMark("charge_triple_minus", -3);

    expect(fragments[0]?.attrs["data-charge"]).toBe(-3);
    const numeral = fragmentsByTag(fragments, "text");
    expect(numeral).toHaveLength(1);
    expect(numeralText(numeral[0])).toBe("3−");
    expect(fragmentsByTag(fragments, "line")).toHaveLength(0);
  });

  it("keeps ±1 charge marks as circled vector bars with no numeral", () => {
    for (const charge of [1, -1]) {
      const fragments = plannedChargeMark(`charge_${charge > 0 ? "plus" : "minus"}`, charge);

      expect(fragments[0]?.attrs["data-charge"]).toBe(charge);
      expect(fragmentsByTag(fragments, "text")).toHaveLength(0);
      // The ring plus the − bar, and a second vertical bar for +.
      expect(fragmentsByTag(fragments, "circle")).toHaveLength(1);
      expect(fragmentsByTag(fragments, "line")).toHaveLength(charge > 0 ? 2 : 1);
    }
  });

  it("places the radical dot clear of a multi-magnitude numeral glyph", () => {
    const fragments = plannedChargeMark("charge_radical_double", 2, { radical: true });

    // A radical mark is uncircled: no ring, and the fragments advertise the radical form.
    expect(fragments[0]?.attrs).toMatchObject({
      "data-charge": 2,
      "data-charge-style": "plain",
      "data-charge-radical": "true"
    });
    expect(fragments.some((fragment) => fragment.key.startsWith("charge-circle-"))).toBe(false);

    const numeral = fragmentsByTag(fragments, "text");
    expect(numeral).toHaveLength(1);
    expect(numeralText(numeral[0])).toBe("2+");

    const dot = fragments.find((fragment) => fragment.key.startsWith("charge-radical-"));
    expect(dot?.attrs.cy).toBe(169);
    expect(dot?.attrs.r).toBe(2.1);
    // The dot offset derives from the numeral's half-extent (font-size × two bold glyphs) plus
    // the dot radius and clearance — not the circled-mark 0.75·radius — so it clears the glyph
    // edge instead of landing on it.
    const fontSize = Number(numeral[0]?.attrs["font-size"]);
    const dotCx = Number(dot?.attrs.cx);
    expect(dotCx).toBeCloseTo(329 - (fontSize * 0.6 + 3.1), 6);
    expect(dotCx + 2.1).toBeLessThanOrEqual(329 - fontSize * 0.6);
  });

  it("keeps a ±1 radical dot separate from its sign and inside the symbol frame", () => {
    const fragments = planPageSvgRender(pageWithObjects([
      chargeMarkObject("charge_radical_single", 1, { radical: true })
    ]), { directElectronMarkEditing: true }).fragments;

    expect(fragments[0]?.attrs["data-charge-style"]).toBe("plain");
    expect(fragments[0]?.attrs["data-charge-radical"]).toBe("true");
    const dot = fragments.find((fragment) => fragment.key.startsWith("charge-radical-"));
    const bar = fragments.find((fragment) => fragment.key.startsWith("charge-bar-"));
    expect(Number(dot?.attrs.cx) + Number(dot?.attrs.r)).toBeLessThan(
      Number(bar?.attrs.x1) - Number(bar?.attrs["stroke-width"]) / 2);
    expect(Number(dot?.attrs.cx) - Number(dot?.attrs.r)).toBeGreaterThanOrEqual(329 - 9);
    expect(Number(bar?.attrs.x2) + Number(bar?.attrs["stroke-width"]) / 2).toBeLessThanOrEqual(329 + 9);
  });

  it("plans atom-label visibility, implicit hydrogens, colors, and transparent backgrounds", () => {
    const molecule = moleculeObject({
      id: "mol_atom_labels",
      structure: "CC[H]",
      atoms: [
        { id: "atom_001", element: "C", x: 120, y: 160, formalCharge: 0 },
        { id: "atom_002", element: "C", x: 180, y: 160, formalCharge: 0 },
        { id: "atom_003", element: "C", x: 240, y: 160, formalCharge: 0 },
        { id: "atom_004", element: "H", x: 300, y: 160, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" },
        { id: "bond_002", fromAtomId: "atom_002", toAtomId: "atom_003", order: "single" },
        { id: "bond_003", fromAtomId: "atom_003", toAtomId: "atom_004", order: "single" }
      ],
      style: {
        atomLabelShowTerminalCarbons: true,
        atomLabelHideImplicitHydrogens: false,
        atomLabelColor: "#111111",
        atomLabelColors: { atom_003: "#c75c12" },
        atomLabelBackgroundColor: "transparent",
        atomLabelFontStyle: "italic",
        atomLabelPlacement: "above",
        atomLabelAlignment: "left"
      }
    });

    const labels = new Map(planMoleculeAtomLabels(molecule).map((plan) => [plan.atom.id, plan]));

    // Its bond leaves to the right, so the hydrogens lead: H3C, as HO does.
    expect(labels.get("atom_001")?.label).toBe("H3C");
    expect(labels.get("atom_002")).toBeUndefined();
    expect(labels.get("atom_003")?.label).toBe("CH2");
    expect(labels.get("atom_003")?.color).toBe("#c75c12");
    expect(labels.get("atom_003")?.backgroundVisible).toBe(false);
    expect(labels.get("atom_003")?.anchorOffset.y).toBeLessThan(0);
    expect(labels.get("atom_004")?.label).toBe("H");

    const fragments = planPageSvgRender(pageWithObjects([molecule])).fragments.flatMap(elementFragments);
    expect(fragments.some((fragment) => fragment.attrs.class === "native-atom-label-background")).toBe(false);
    expect(fragments.find((fragment) => fragment.attrs["data-atom-label"] === "CH2")?.attrs).toMatchObject({
      fill: "#c75c12",
      "font-style": "italic"
    });
  });

  it("lays out trailing-subscript labels and leading hydrogens with the element on the atom", () => {
    const drawingStyle = {
      ...ChemDraftSyntheticStylePreset.drawing,
      atomLabelPlacement: "above" as const
    };
    const atom = { id: "atom_label_baseline", element: "N", x: 120, y: 160, formalCharge: 0 };

    expect(Object.fromEntries(
      ["NH2", "CH3", "OH", "OH-", "NH3+", "H2N"].map((label) => {
        const layout = atomLabelLayout(label, drawingStyle);
        return [label, {
          layout,
          anchor: atomLabelAnchorOffset(atom, label, drawingStyle, layout)
        }];
      })
    )).toMatchInlineSnapshot(`
      {
        "CH3": {
          "anchor": {
            "x": 0,
            "y": -16.658,
          },
          "layout": {
            "bounds": {
              "height": 22.816000000000003,
              "width": 28.6,
              "x": -11.3,
              "y": -10.100000000000001,
            },
            "runs": [
              {
                "script": "normal",
                "text": "CH",
                "textAnchor": "middle",
                "x": 0,
                "y": 0,
              },
              {
                "script": "subscript",
                "text": "3",
                "textAnchor": "start",
                "x": 9.9,
                "y": 5.1000000000000005,
              },
            ],
          },
        },
        "H2N": {
          "anchor": {
            "x": 0,
            "y": -16.658,
          },
          "layout": {
            "bounds": {
              "height": 22.816000000000003,
              "width": 31.6648,
              "x": -24.2498,
              "y": -10.100000000000001,
            },
            "runs": [
              {
                "script": "normal",
                "text": "H",
                "textAnchor": "end",
                "x": -11.4198,
                "y": 0,
              },
              {
                "script": "subscript",
                "text": "2",
                "textAnchor": "end",
                "x": -5.415,
                "y": 5.1000000000000005,
              },
              {
                "script": "normal",
                "text": "N",
                "textAnchor": "middle",
                "x": 0,
                "y": 0,
              },
            ],
          },
        },
        "NH2": {
          "anchor": {
            "x": 0,
            "y": -16.658,
          },
          "layout": {
            "bounds": {
              "height": 22.816000000000003,
              "width": 28.6,
              "x": -11.3,
              "y": -10.100000000000001,
            },
            "runs": [
              {
                "script": "normal",
                "text": "NH",
                "textAnchor": "middle",
                "x": 0,
                "y": 0,
              },
              {
                "script": "subscript",
                "text": "2",
                "textAnchor": "start",
                "x": 9.9,
                "y": 5.1000000000000005,
              },
            ],
          },
        },
        "NH3+": {
          "anchor": {
            "x": 0,
            "y": -17.468937500000003,
          },
          "layout": {
            "bounds": {
              "height": 24.437875000000002,
              "width": 34.675,
              "x": -11.3,
              "y": -11.721875,
            },
            "chargeHitBounds": {
              "height": 11.700000000000001,
              "width": 6.569999999999999,
              "x": 15.75,
              "y": -9.721875,
            },
            "runs": [
              {
                "script": "normal",
                "text": "NH",
                "textAnchor": "middle",
                "x": 0,
                "y": 0,
              },
              {
                "script": "subscript",
                "text": "3",
                "textAnchor": "start",
                "x": 9.9,
                "y": 5.1000000000000005,
              },
              {
                "script": "superscript",
                "text": "+",
                "textAnchor": "start",
                "x": 15.75,
                "y": -3.871875,
              },
            ],
          },
        },
        "OH": {
          "anchor": {
            "x": 0,
            "y": -15.350000000000001,
          },
          "layout": {
            "bounds": {
              "height": 20.200000000000003,
              "width": 22.6,
              "x": -11.3,
              "y": -10.100000000000001,
            },
            "runs": [
              {
                "script": "normal",
                "text": "OH",
                "textAnchor": "middle",
                "x": 0,
                "y": 0,
              },
            ],
          },
        },
        "OH-": {
          "anchor": {
            "x": 0,
            "y": -15.99096875,
          },
          "layout": {
            "bounds": {
              "height": 21.4819375,
              "width": 29.489500000000003,
              "x": -11.3,
              "y": -11.3819375,
            },
            "chargeHitBounds": {
              "height": 11.700000000000001,
              "width": 3.7462500000000003,
              "x": 10.5645,
              "y": -9.3819375,
            },
            "runs": [
              {
                "script": "normal",
                "text": "OH",
                "textAnchor": "middle",
                "x": 0,
                "y": 0,
              },
              {
                "script": "superscript",
                "text": "-",
                "textAnchor": "start",
                "x": 10.5645,
                "y": -3.5319374999999997,
              },
            ],
          },
        },
      }
    `);
  });

  it.each(["CO2Me", "CO2H"])("lays out every body run in order for %s", (label) => {
    const layout = atomLabelLayout(label, ChemDraftSyntheticStylePreset.drawing);

    expect(layout.runs.map(({ text, script }) => ({ text, script }))).toEqual([
      { text: "CO", script: "normal" },
      { text: "2", script: "subscript" },
      { text: label.slice(3), script: "normal" }
    ]);
    expect(layout.runs[2]!.x).toBeGreaterThan(layout.runs[1]!.x);
  });

  it("emits an interior-digit nickname label in source order in the page render plan", () => {
    const molecule = moleculeObject({
      id: "mol_interior_digit_label",
      structure: "COC",
      atoms: [
        {
          id: "atom_nickname",
          element: "CO2Me",
          x: 140,
          y: 180,
          formalCharge: 0,
          labelLiteral: true
        }
      ],
      bonds: []
    });

    const renderedCharacters = planPageSvgRender(pageWithObjects([molecule])).fragments
      .flatMap(elementFragments)
      .filter((fragment) => fragment.attrs.class === "native-atom-label-run")
      .flatMap((fragment) => fragment.children)
      .filter((fragment) => fragment.kind === "text")
      .flatMap((fragment) => Array.from(fragment.text));

    expect(renderedCharacters).toEqual(["C", "O", "2", "M", "e"]);
  });

  it("places an alcohol hydrogen away from its right-hand bond and anchors the oxygen at the atom", () => {
    const molecule = moleculeObject({
      id: "mol_directional_alcohol_label",
      atoms: [
        { id: "atom_oxygen", element: "O", x: 120, y: 140, formalCharge: 0 },
        { id: "atom_carbon", element: "C", x: 142, y: 158, formalCharge: 0 },
        { id: "atom_next", element: "C", x: 164, y: 150, formalCharge: 0 }
      ],
      bonds: [
        {
          id: "bond_wedge",
          fromAtomId: "atom_oxygen",
          toAtomId: "atom_carbon",
          order: "single",
          display: { bondStyle: "wedge" }
        },
        {
          id: "bond_next",
          fromAtomId: "atom_carbon",
          toAtomId: "atom_next",
          order: "single"
        }
      ],
      style: {
        ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
        atomLabelHideImplicitHydrogens: false
      }
    });

    expect(atomDisplayLabel(
      molecule.atoms[0]!,
      molecule.bonds,
      nativeDrawingStyleFromObjectStyle(molecule.style),
      molecule.atoms
    )).toBe("HO");

    const oxygenLabel = planMoleculeAtomLabels(molecule)
      .find((plan) => plan.atom.id === "atom_oxygen");
    expect(oxygenLabel?.label).toBe("HO");
    expect(oxygenLabel?.layout.runs).toMatchObject([
      { text: "H", x: expect.any(Number), textAnchor: "end" },
      { text: "O", x: 0, textAnchor: "middle" }
    ]);
    const hydrogenRight = oxygenLabel?.layout.runs[0]?.x;
    expect(hydrogenRight).toBeDefined();
    // The H ends where the O's glyph begins (half its advance left of the atom), as in "OH": clear
    // of the O, with no extra space between them.
    const oxygenAdvance = atomLabelRunAdvance({ text: "O", script: "normal" }, oxygenLabel!.drawingStyle);
    expect(hydrogenRight!).toBeCloseTo(-oxygenAdvance / 2, 6);
  });

  it("resolves sparse atom-label style overrides per atom", () => {
    const molecule = moleculeObject({
      id: "mol_sparse_atom_labels",
      atoms: [
        { id: "atom_oh", element: "O", x: 120, y: 160, formalCharge: 0 },
        { id: "atom_nh", element: "N", x: 180, y: 160, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_001", fromAtomId: "atom_oh", toAtomId: "atom_nh", order: "single" }
      ],
      style: {
        atomLabelFontSizePx: 12,
        atomLabelFontWeight: 400,
        atomLabelFontStyle: "normal",
        atomLabelColor: "#111111",
        atomLabelBackgroundColor: "transparent",
        atomLabelPaddingPx: 1,
        atomLabelBondClearancePx: 2,
        atomLabelHideImplicitHydrogens: true,
        atomLabelFontSizes: { atom_oh: 20 },
        atomLabelFontWeights: { atom_oh: 700 },
        atomLabelFontStyles: { atom_oh: "italic" },
        atomLabelColors: { atom_oh: "#1f5fbf" },
        atomLabelBackgroundColors: { atom_oh: "#fff0c2" },
        atomLabelPaddings: { atom_oh: 6 },
        atomLabelBondClearances: { atom_oh: 9 },
        atomLabelPlacements: { atom_oh: "above" },
        atomLabelAlignments: { atom_oh: "left" }
      }
    });

    const labels = new Map(planMoleculeAtomLabels(molecule).map((plan) => [plan.atom.id, plan]));
    const oxygenLabel = labels.get("atom_oh");
    const nitrogenLabel = labels.get("atom_nh");

    expect(oxygenLabel).toMatchObject({
      label: "O",
      color: "#1f5fbf",
      backgroundColor: "#fff0c2",
      backgroundVisible: true,
      fontSizePx: 20,
      fontWeight: 700,
      fontStyle: "italic"
    });
    expect(oxygenLabel?.anchorOffset.y).toBeLessThan(0);
    expect(nitrogenLabel).toMatchObject({
      label: "N",
      color: "#111111",
      backgroundColor: "transparent",
      backgroundVisible: false,
      fontSizePx: 12,
      fontWeight: 400,
      fontStyle: "normal"
    });

    const fragments = planPageSvgRender(pageWithObjects([molecule])).fragments.flatMap(elementFragments);
    const labelGroups = fragments.filter((fragment) => fragment.attrs.class === "native-atom-label");
    expect(labelGroups.find((fragment) => fragment.attrs["data-atom-label"] === "O")?.attrs).toMatchObject({
      fill: "#1f5fbf",
      "font-size": 20,
      "font-weight": 700,
      "font-style": "italic"
    });
    expect(labelGroups.find((fragment) => fragment.attrs["data-atom-label"] === "N")?.attrs).toMatchObject({
      fill: "#111111",
      "font-size": 12,
      "font-weight": 400,
      "font-style": "normal"
    });
    // Per-atom backgrounds render as the label's glyph-hugging halo: a stroked text copy painted
    // UNDER the fill copy (not paint-order, which Illustrator ignores and paints over the fill).
    // The O override colors its halo (width tracks its 20px font); N's "transparent" background
    // opts out of the knockout entirely.
    const haloRuns = fragments.filter((fragment) => fragment.attrs.class === "native-atom-label-halo");
    const oxygenHalo = haloRuns.find((fragment) => fragment.attrs.stroke === "#fff0c2");
    expect(oxygenHalo).toBeDefined();
    expect(Number(oxygenHalo?.attrs["stroke-width"])).toBeCloseTo(20 * 0.3, 5);
    expect(haloRuns).toHaveLength(1); // N has no halo copy at all
    expect(labelGroups.every((fragment) => fragment.attrs["paint-order"] === undefined)).toBe(true);
    expect(fragments.filter((fragment) => fragment.attrs.class === "native-atom-label-background")).toHaveLength(0);
  });

  it("keeps the atom-label style key list aligned with the resolver and its rendered output", () => {
    // Static guard: every object.style.atomLabel* map the resolver reads must be copied when a
    // label becomes an attached atom. The resolver is intentionally private; render plans below
    // prove each listed map has an observable per-atom effect.
    const source = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    const resolverStart = source.indexOf("function nativeMoleculeAtomLabelColor(");
    const resolverEnd = source.indexOf("function nativeMoleculeStrokeOpacity(", resolverStart);
    expect(resolverStart).toBeGreaterThanOrEqual(0);
    expect(resolverEnd).toBeGreaterThan(resolverStart);
    const resolverMapKeys = [...source.slice(resolverStart, resolverEnd).matchAll(/object\.style\.(atomLabel\w+)/g)]
      .map((match) => match[1]!)
      .filter((key, index, keys) => keys.indexOf(key) === index)
      .sort();
    expect(resolverMapKeys).toEqual([...NativeAtomLabelStyleMapKeys].sort());

    const targetId = "atom_target";
    const base = moleculeObject({
      atoms: [
        { id: targetId, element: "O", x: 120, y: 160, formalCharge: 0 },
        { id: "atom_neighbor", element: "C", x: 180, y: 160, formalCharge: 0 }
      ],
      bonds: [{ id: "bond_target", fromAtomId: targetId, toAtomId: "atom_neighbor", order: "single" }],
      style: {
        ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
        // A margin below its 0.2 em cap and no molecule-wide clearance, so a per-atom bond clearance (a minimum
        // gap under that cap) shows.
        bondMarginWidthPx: 1,
        atomLabelBondClearancePx: 0,
        atomLabelShowTerminalCarbons: true,
        atomLabelHideImplicitHydrogens: false
      }
    });
    const values: Record<(typeof NativeAtomLabelStyleMapKeys)[number], unknown> = {
      atomLabelFontFamilies: "Georgia",
      atomLabelFontSizes: 24,
      atomLabelFontWeights: 700,
      atomLabelFontStyles: "italic",
      atomLabelColors: "#123456",
      atomLabelBackgroundColors: "#abcdef",
      atomLabelPaddings: 8,
      atomLabelBondClearances: 18,
      atomLabelAlignments: "left",
      atomLabelPlacements: "above",
      atomLabelShowTerminalCarbonsByAtomId: false,
      atomLabelHideImplicitHydrogensByAtomId: true
    };

    for (const key of NativeAtomLabelStyleMapKeys) {
      const target = key === "atomLabelShowTerminalCarbonsByAtomId"
        ? { ...base, atoms: [{ ...base.atoms[0]!, element: "C" }, base.atoms[1]!] }
        : base;
      const styled = {
        ...target,
        style: { ...target.style, [key]: { [targetId]: values[key] } }
      } as MoleculeObject;
      if (key === "atomLabelBondClearances") {
        expect(planPageSvgRender(pageWithObjects([styled]))).not.toEqual(planPageSvgRender(pageWithObjects([target])));
      } else {
        const styledPlan = planMoleculeAtomLabels(styled).find((plan) => plan.atom.id === targetId);
        const unstyledPlan = planMoleculeAtomLabels(target).find((plan) => plan.atom.id === targetId);
        expect(styledPlan).not.toEqual(unstyledPlan);
      }
    }
  });

  it("keeps explicit atom label offsets and chemically required labels ahead of molecule defaults", () => {
    const molecule = moleculeObject({
      atoms: [
        { id: "atom_001", element: "C", x: 120, y: 160, formalCharge: 0, labelOffset: { x: 8, y: -6 } },
        { id: "atom_002", element: "C", x: 180, y: 160, formalCharge: 1 },
        { id: "atom_003", element: "O", x: 240, y: 160, formalCharge: 0 },
        { id: "atom_004", element: "H", x: 300, y: 160, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" },
        { id: "bond_002", fromAtomId: "atom_002", toAtomId: "atom_003", order: "single" },
        { id: "bond_003", fromAtomId: "atom_003", toAtomId: "atom_004", order: "single" }
      ],
      style: {
        atomLabelShowTerminalCarbons: false,
        atomLabelHideImplicitHydrogens: true,
        atomLabelPlacement: "below"
      }
    });
    const drawingStyle = nativeDrawingStyleFromObjectStyle(molecule.style);

    expect(atomDisplayLabel(molecule.atoms[0]!, molecule.bonds, drawingStyle, molecule.atoms)).toBeUndefined();
    expect(atomDisplayLabel(molecule.atoms[1]!, molecule.bonds, drawingStyle, molecule.atoms)).toBe("C+");
    expect(atomDisplayLabel(molecule.atoms[2]!, molecule.bonds, drawingStyle, molecule.atoms)).toBe("O");
    expect(atomDisplayLabel(molecule.atoms[3]!, molecule.bonds, drawingStyle, molecule.atoms)).toBe("H");
    expect(atomLabelAnchorOffset(molecule.atoms[0]!, "C", drawingStyle)).toEqual({ x: 8, y: -6 });
  });

  it("keeps a leading digit run (a typed 13C) to the left of the symbol as a mass-number superscript", () => {
    const drawingStyle = nativeDrawingStyleFromObjectStyle(stylePresetToObjectStyle(ChemDraftSyntheticStylePreset));
    const layout = atomLabelLayout("13C", drawingStyle);
    // A mass number is a superscript (¹³C), not the subscript a trailing count gets (CH₃).
    expect(layout.runs.map(({ text, script }) => ({ text, script }))).toEqual([
      { text: "13", script: "superscript" },
      { text: "C", script: "normal" }
    ]);
    expect(layout.runs[0]!.x).toBeLessThan(layout.runs[1]!.x);
    expect(layout.runs[0]!.y).toBeLessThan(0);
    // A count after the symbol is still a subscript, and the leading mass number still leads.
    expect(atomLabelLayout("13CH3", drawingStyle).runs.map(({ text, script }) => ({ text, script }))).toEqual([
      { text: "13", script: "superscript" },
      { text: "CH", script: "normal" },
      { text: "3", script: "subscript" }
    ]);
    // The box grows to the left to hold the leading run.
    expect(layout.bounds.x).toBeLessThan(atomLabelLayout("C", drawingStyle).bounds.x);
  });

  it("counts a dashed double bond's full valence in the atom label", () => {
    const carbonyl = moleculeObject({
      atoms: [
        { id: "c", element: "C", x: 0, y: 0, formalCharge: 0 },
        { id: "o", element: "O", x: 30, y: 0, formalCharge: 0 }
      ],
      bonds: [{ id: "b", fromAtomId: "c", toAtomId: "o", order: "double", display: { bondStyle: "dashed" } }],
      style: { atomLabelHideImplicitHydrogens: false }
    });
    expect(atomDisplayLabel(carbonyl.atoms[1], carbonyl.bonds, nativeDrawingStyleFromObjectStyle(carbonyl.style), carbonyl.atoms)).toBe("O");
  });

  it("does not deprotonate a chalcogen donor for a dashed double bond to a metal", () => {
    const graph = moleculeObject({
      atoms: [
        { id: "s", element: "S", x: 0, y: 0, formalCharge: 0 },
        { id: "c", element: "C", x: -30, y: 0, formalCharge: 0 },
        { id: "zn", element: "Zn", x: 30, y: 0, formalCharge: 0 }
      ],
      bonds: [
        { id: "cs", fromAtomId: "c", toAtomId: "s", order: "single" },
        { id: "sz", fromAtomId: "s", toAtomId: "zn", order: "double", display: { bondStyle: "dashed" } }
      ]
    });
    expect(dativeDeprotonationCount(graph.atoms[0], graph.bonds, graph.atoms)).toBe(0);
  });

  it("takes the proton off a pyrrole-type N–H that donates a dative bond to a metal, and only that one", () => {
    // Imidazole: N1 is pyrrole-type (two single ring bonds, each neighbour in a double bond), N3
    // is pyridine-type. A dashed bond from N1 to zinc means imidazolate coordination — no free pair
    // to donate — so the label reads N; a dashed bond from an amine NH2 or to a non-metal costs nothing.
    const imidazole = (dativeTo: "Zn" | "C") => moleculeObject({
      atoms: [
        { id: "n1", element: "N", x: 100, y: 100, formalCharge: 0 },
        { id: "c2", element: "C", x: 130, y: 80, formalCharge: 0 },
        { id: "n3", element: "N", x: 160, y: 100, formalCharge: 0 },
        { id: "c4", element: "C", x: 150, y: 135, formalCharge: 0 },
        { id: "c5", element: "C", x: 110, y: 135, formalCharge: 0 },
        { id: "m", element: dativeTo, x: 70, y: 70, formalCharge: 0 }
      ],
      bonds: [
        { id: "b1", fromAtomId: "n1", toAtomId: "c2", order: "single" },
        { id: "b2", fromAtomId: "c2", toAtomId: "n3", order: "double" },
        { id: "b3", fromAtomId: "n3", toAtomId: "c4", order: "single" },
        { id: "b4", fromAtomId: "c4", toAtomId: "c5", order: "double" },
        { id: "b5", fromAtomId: "c5", toAtomId: "n1", order: "single" },
        { id: "b6", fromAtomId: "n1", toAtomId: "m", order: "single", display: { bondStyle: "dashed" } }
      ],
      style: { atomLabelHideImplicitHydrogens: false }
    });
    const label = (molecule: ReturnType<typeof moleculeObject>, atomId: string) =>
      atomDisplayLabel(molecule.atoms.find((atom) => atom.id === atomId)!, molecule.bonds, nativeDrawingStyleFromObjectStyle(molecule.style), molecule.atoms);

    const toZinc = imidazole("Zn");
    expect(label(toZinc, "n1")).toBe("N");
    expect(label(toZinc, "n3")).toBe("N");
    const dashedDouble = imidazole("Zn");
    dashedDouble.bonds[5].order = "double";
    expect(dativeDeprotonationCount(dashedDouble.atoms[0], dashedDouble.bonds, dashedDouble.atoms)).toBe(0);
    // A dashed display on a neighbouring double bond still supplies conjugation.
    const dashedConjugation = imidazole("Zn");
    dashedConjugation.bonds[1].display = { bondStyle: "dashed" };
    expect(dativeDeprotonationCount(dashedConjugation.atoms[0], dashedConjugation.bonds, dashedConjugation.atoms)).toBe(1);
    // A dashed bond to a carbon is a partial bond, not a coordination: the N–H stays.
    expect(label(imidazole("C"), "n1")).toBe("NH");

    const amine = moleculeObject({
      atoms: [
        { id: "c1", element: "C", x: 100, y: 100, formalCharge: 0 },
        { id: "n1", element: "N", x: 130, y: 100, formalCharge: 0 },
        { id: "zn", element: "Zn", x: 160, y: 100, formalCharge: 0 }
      ],
      bonds: [
        { id: "b1", fromAtomId: "c1", toAtomId: "n1", order: "single" },
        { id: "b2", fromAtomId: "n1", toAtomId: "zn", order: "single", display: { bondStyle: "dashed" } }
      ],
      style: { atomLabelHideImplicitHydrogens: false }
    });
    expect(label(amine, "n1")).toBe("NH2");
  });

  it("takes the proton off a thiol that binds a metal, and leaves a thioether and an alcohol alone", () => {
    // R–SH binding gold is a thiolate: the drawn label is S, not SH. A thioether has no proton to
    // lose, and an alcohol keeps its own — water and alcohols coordinate metals neutral all the
    // time, so O is deliberately outside this rule.
    const donor = (element: string, covalentNeighbors: number, dativeTo: string) => {
      const atoms = [
        { id: "d", element, x: 130, y: 100, formalCharge: 0 },
        { id: "c1", element: "C", x: 100, y: 100, formalCharge: 0 },
        { id: "m", element: dativeTo, x: 160, y: 120, formalCharge: 0 },
        ...(covalentNeighbors > 1 ? [{ id: "c2", element: "C", x: 130, y: 70, formalCharge: 0 }] : [])
      ];
      const bonds = [
        { id: "b1", fromAtomId: "c1", toAtomId: "d", order: "single" as const },
        { id: "b2", fromAtomId: "d", toAtomId: "m", order: "single" as const, display: { bondStyle: "dashed" as const } },
        ...(covalentNeighbors > 1
          ? [{ id: "b3", fromAtomId: "d", toAtomId: "c2", order: "single" as const }]
          : [])
      ];
      return moleculeObject({ atoms, bonds, style: { atomLabelHideImplicitHydrogens: false } });
    };
    const label = (molecule: ReturnType<typeof moleculeObject>) =>
      atomDisplayLabel(
        molecule.atoms.find((atom) => atom.id === "d")!,
        molecule.bonds,
        nativeDrawingStyleFromObjectStyle(molecule.style),
        molecule.atoms
      );

    expect(label(donor("S", 1, "Au"))).toBe("S");
    // Post-transition metals use the same classification as molfile coordination export.
    expect(label(donor("S", 1, "Al"))).toBe("S");
    expect(label(donor("S", 1, "Sb"))).toBe("SH");
    // A selenol behaves the same way.
    expect(label(donor("Se", 1, "Au"))).toBe("Se");
    // A thioether has both bonds spoken for already: nothing to take off, and it still reads S.
    expect(label(donor("S", 2, "Au"))).toBe("S");
    // A dashed bond to a carbon is a partial bond, not coordination: the S–H stays.
    expect(label(donor("S", 1, "C"))).toBe("SH");
    // An alcohol coordinates neutral: the O–H stays.
    expect(label(donor("O", 1, "Au"))).toBe("OH");
  });

  it("draws the carbon at the end of a dashed (dative) bond as a plain stick, not a labeled CH4", () => {
    // A dashed bond contributes no covalent valence, so a carbon whose only bond is dashed has
    // valenceUsed 0 exactly like a naked atom. Only a carbon with NO bond is naked; the dashed
    // bond's carbon is a skeleton vertex and must render unlabeled like any other stick end.
    const molecule = moleculeObject({
      atoms: [
        { id: "atom_001", element: "C", x: 120, y: 160, formalCharge: 0 },
        { id: "atom_002", element: "C", x: 160, y: 160, formalCharge: 0 },
        { id: "atom_003", element: "C", x: 240, y: 160, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single", display: { bondStyle: "dashed" } }
      ],
      style: { atomLabelShowTerminalCarbons: false, atomLabelHideImplicitHydrogens: false }
    });
    const drawingStyle = nativeDrawingStyleFromObjectStyle(molecule.style);

    expect(atomDisplayLabel(molecule.atoms[0]!, molecule.bonds, drawingStyle, molecule.atoms)).toBeUndefined();
    expect(atomDisplayLabel(molecule.atoms[1]!, molecule.bonds, drawingStyle, molecule.atoms)).toBeUndefined();
    // A genuinely naked carbon (no bond at all) still shows its symbol.
    expect(atomDisplayLabel(molecule.atoms[2]!, molecule.bonds, drawingStyle, molecule.atoms)).toBe("CH4");
  });

  it("labels a dative-only carbon as C, not CH4, under the terminal-carbon style", () => {
    // The terminal-carbon style shows the label; the hydrogen count must not pretend a carbon
    // whose only bond is a coordination bond has four spare valences.
    const molecule = moleculeObject({
      atoms: [
        { id: "atom_001", element: "C", x: 120, y: 160, formalCharge: 0 },
        { id: "atom_002", element: "Fe", x: 160, y: 160, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single", display: { bondStyle: "dashed" } }
      ],
      style: { atomLabelShowTerminalCarbons: true, atomLabelHideImplicitHydrogens: false }
    });
    const drawingStyle = nativeDrawingStyleFromObjectStyle(molecule.style);
    expect(atomDisplayLabel(molecule.atoms[0]!, molecule.bonds, drawingStyle, molecule.atoms)).toBe("C");
  });

  it("resolves native drawing styles per object", () => {
    const page = pageWithObjects([
      moleculeObject({
        id: "mol_red",
        style: {
          ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
          bondColors: { bond_001: "#ff0000" }
        }
      }),
      moleculeObject({
        id: "mol_blue",
        style: {
          ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
          bondColors: { bond_001: "#0000ff" }
        }
      })
    ]);

    const lineStrokes = planPageSvgRender(page).fragments
      .flatMap(elementFragments)
      .filter((fragment) => String(fragment.attrs.class).includes("native-bond-line"))
      .map((fragment) => fragment.attrs.stroke);

    expect(lineStrokes).toEqual(["#ff0000", "#0000ff"]);
  });

  it("resolves native bond drawing styles per selected bond override", () => {
    const page = pageWithObjects([
      moleculeObject({
        id: "mol_sparse_bonds",
        style: {
          ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
          bondColor: "#111111",
          bondStrokeWidthPx: 2,
          bondLineCap: "butt",
          bondColors: { bond_001: "#1f5fbf" },
          bondStrokeWidths: { bond_001: 7 },
          bondLineCaps: { bond_001: "round" }
        }
      })
    ]);

    const bondLines = planPageSvgRender(page).fragments
      .flatMap(elementFragments)
      .filter((fragment) => String(fragment.attrs.class).includes("native-bond-line"));
    const selectedBondLines = bondLines.filter((fragment) => fragment.attrs["data-bond-id"] === "bond_001");

    expect(selectedBondLines.length).toBeGreaterThan(0);
    expect(selectedBondLines.every((fragment) => fragment.attrs.stroke === "#1f5fbf")).toBe(true);
    expect(selectedBondLines.every((fragment) => fragment.attrs["stroke-width"] === 7)).toBe(true);
    expect(selectedBondLines.every((fragment) => fragment.attrs["stroke-linecap"] === "round")).toBe(true);
  });

  it("applies percent bond spacing and bold width in native molecule rendering", () => {
    const page = pageWithObjects([
      moleculeObject({
        id: "mol_percent_spacing",
        atoms: [
          { id: "atom_001", element: "C", x: 120, y: 160, formalCharge: 0 },
          { id: "atom_002", element: "O", x: 164, y: 160, formalCharge: 0 }
        ],
        bonds: [
          { id: "bond_double", fromAtomId: "atom_001", toAtomId: "atom_002", order: "double" }
        ],
        style: {
          ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
          bondLengthPx: 44,
          bondSpacingMode: "percent",
          bondSpacingPercent: 50,
          multipleBondGapPx: 3
        }
      }),
      moleculeObject({
        id: "mol_bold_width",
        atoms: [
          { id: "atom_003", element: "C", x: 220, y: 160, formalCharge: 0 },
          { id: "atom_004", element: "C", x: 276, y: 160, formalCharge: 0 }
        ],
        bonds: [
          { id: "bond_bold", fromAtomId: "atom_003", toAtomId: "atom_004", order: "single", display: { bondStyle: "bold" } }
        ],
        style: {
          ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
          bondBoldWidthPx: 7
        }
      })
    ]);

    const fragments = planPageSvgRender(page).fragments.flatMap(elementFragments);
    const doubleLines = fragments.filter((fragment) => fragment.attrs["data-bond-id"] === "bond_double");
    const boldLine = fragments.find((fragment) =>
      fragment.attrs["data-bond-id"] === "bond_bold" &&
      String(fragment.attrs.class).includes("native-bond-line")
    );

    expect(Math.abs(Number(doubleLines[0]?.attrs.y1) - Number(doubleLines[1]?.attrs.y1))).toBeCloseTo(22, 6);
    expect(boldLine?.tag).toBe("polygon");
    const ys = String(boldLine?.attrs.points).split(" ").map(point => Number(point.split(",")[1]));
    expect(Math.max(...ys) - Math.min(...ys)).toBe(7);
  });

  it("uses native hash spacing for hashed wedge density", () => {
    const page = pageWithObjects([
      moleculeObject({
        id: "mol_hash_spacing",
        atoms: [
          { id: "atom_001", element: "C", x: 120, y: 160, formalCharge: 0 },
          { id: "atom_002", element: "C", x: 216, y: 160, formalCharge: 0 }
        ],
        bonds: [
          { id: "bond_hash", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single", display: { bondStyle: "hashed" } }
        ],
        style: {
          ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
          bondHashSpacingPx: 4
        }
      })
    ]);

    const hashes = planPageSvgRender(page).fragments
      .flatMap(elementFragments)
      .filter((fragment) => fragment.attrs.class === "native-bond-hash");

    expect(hashes).toHaveLength(24);
  });

  it("uses a 24%-of-bond wedge base and five visually distinct hash bars on a full bond", () => {
    const page = pageWithObjects([
      moleculeObject({
        id: "mol_stereo_proportions",
        atoms: [
          { id: "atom_001", element: "C", x: 120, y: 140, formalCharge: 0 },
          { id: "atom_002", element: "C", x: 142, y: 140, formalCharge: 0 },
          { id: "atom_003", element: "C", x: 120, y: 180, formalCharge: 0 },
          { id: "atom_004", element: "C", x: 142, y: 180, formalCharge: 0 }
        ],
        bonds: [
          { id: "bond_wedge", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single", display: { bondStyle: "wedge" } },
          { id: "bond_hash", fromAtomId: "atom_003", toAtomId: "atom_004", order: "single", display: { bondStyle: "hashed" } }
        ]
      })
    ]);
    const fragments = planPageSvgRender(page).fragments.flatMap(elementFragments);
    const wedge = fragments.find((fragment) =>
      fragment.tag === "polygon" && fragment.attrs["data-bond-id"] === "bond_wedge"
    );
    const points = String(wedge?.attrs.points ?? "").split(/\s+/).map((point) => {
      const [x, y] = point.split(",").map(Number);
      return { x, y };
    });
    const tip = points[0];
    const wideLeft = points[1];
    const wideRight = points[2];
    if (!tip || !wideLeft || !wideRight) {
      throw new Error("Expected a three-point solid wedge polygon.");
    }
    const wideCenter = {
      x: (wideLeft.x + wideRight.x) / 2,
      y: (wideLeft.y + wideRight.y) / 2
    };
    const wedgeLength = Math.hypot(wideCenter.x - tip.x, wideCenter.y - tip.y);
    const wedgeWidth = Math.hypot(wideRight.x - wideLeft.x, wideRight.y - wideLeft.y);
    expect(wedgeLength).toBeCloseTo(22, 6);
    expect(wedgeWidth).toBeCloseTo(5.28, 6);
    expect(wedgeWidth / wedgeLength).toBeCloseTo(0.24, 6);

    const hashes = fragments.filter((fragment) => fragment.attrs.class === "native-bond-hash");
    expect(hashes).toHaveLength(5);
    expect(hashes.map((hash) => (Number(hash.attrs.x1) + Number(hash.attrs.x2)) / 2))
      .toEqual([124.4, 128.8, 133.2, 137.6, 142]);
    const hashWidths = hashes.map((hash) =>
      Math.hypot(
        Number(hash.attrs.x2) - Number(hash.attrs.x1),
        Number(hash.attrs.y2) - Number(hash.attrs.y1)
      )
    );
    expect(Math.min(...hashWidths)).toBeGreaterThanOrEqual(2);
    expect(Math.max(...hashWidths)).toBeLessThanOrEqual(wedgeWidth);
    expect(Number(hashes[0]?.attrs.x1)).toBeGreaterThan(120);
  });

  it("uses depth-cued hash stroke widths for density, white gaps, and effect sources", () => {
    const molecule = moleculeObject({
      id: "mol_hash_depth",
      atoms: [
        { id: "atom_far_from", element: "C", x: 120, y: 120, formalCharge: 0 },
        { id: "atom_far_to", element: "C", x: 142, y: 120, formalCharge: 0 },
        { id: "atom_mid_from", element: "C", x: 120, y: 160, formalCharge: 0 },
        { id: "atom_mid_to", element: "C", x: 142, y: 160, formalCharge: 0 },
        { id: "atom_near_from", element: "C", x: 120, y: 200, formalCharge: 0 },
        { id: "atom_near_to", element: "C", x: 142, y: 200, formalCharge: 0 }
      ],
      bonds: [
        {
          id: "bond_far",
          fromAtomId: "atom_far_from",
          toAtomId: "atom_far_to",
          order: "single",
          display: { bondStyle: "hashed", depthWeight: 0 }
        },
        {
          id: "bond_mid",
          fromAtomId: "atom_mid_from",
          toAtomId: "atom_mid_to",
          order: "single",
          display: { bondStyle: "hashed", depthWeight: 0.5 }
        },
        {
          id: "bond_near",
          fromAtomId: "atom_near_from",
          toAtomId: "atom_near_to",
          order: "single",
          display: { bondStyle: "hashed", depthWeight: 1 }
        }
      ],
      style: {
        ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
        visualEffects: [
          { kind: "shadow", color: "#52616b", opacity: 0.28, offsetX: 4, offsetY: 4, blurPx: 2 }
        ]
      }
    });
    const fragments = planPageSvgRender(pageWithObjects([molecule])).fragments
      .flatMap(elementFragments);
    const cases = [
      { bondId: "bond_far", strokeWidth: 1.2, hashCount: 5 },
      { bondId: "bond_mid", strokeWidth: 2, hashCount: 5 },
      { bondId: "bond_near", strokeWidth: 2.8, hashCount: 3 }
    ];

    for (const { bondId, strokeWidth, hashCount } of cases) {
      const group = fragments.find((fragment) =>
        fragment.tag === "g" &&
        fragment.attrs["data-bond-id"] === bondId &&
        fragment.attrs["data-bond-style"] === "hashed"
      );
      const hashes = group
        ? elementFragments(group).filter((fragment) => fragment.attrs.class === "native-bond-hash")
        : [];
      expect(hashes, bondId).toHaveLength(hashCount);
      expect(hashes.map((hash) => Number(hash.attrs["stroke-width"])), bondId)
        .toEqual(Array(hashCount).fill(strokeWidth));

      const centers = hashes.map((hash) =>
        (Number(hash.attrs.x1) + Number(hash.attrs.x2)) / 2
      );
      const whiteGaps = centers.slice(1).map((center, index) =>
        center - centers[index]! - strokeWidth
      );
      expect(Math.min(...whiteGaps), bondId).toBeGreaterThanOrEqual(strokeWidth - 1e-9);

      const effectHashes = fragments.filter((fragment) =>
        fragment.tag === "line" &&
        fragment.key.startsWith(
          `molecule-effect-source-bond-hash-mol_hash_depth-${bondId}-`
        )
      );
      expect(effectHashes, `${bondId} effect source`).toHaveLength(hashCount);
      expect(effectHashes.map((hash) => Number(hash.attrs["stroke-width"])), `${bondId} effect source`)
        .toEqual(Array(hashCount).fill(strokeWidth));
    }
  });

  it("keeps two visible bars on each short hashed wedge whose broad ends collide", () => {
    const shared = { x: 130, y: 140 };
    const endpoints = {
      bond_hash_left: { x: 120, y: 140 },
      bond_hash_top: { x: 130, y: 130 }
    };
    const molecule = moleculeObject({
      id: "mol_short_hash_collision",
      atoms: [
        { id: "atom_left", element: "C", ...endpoints.bond_hash_left, formalCharge: 0 },
        { id: "atom_top", element: "C", ...endpoints.bond_hash_top, formalCharge: 0 },
        { id: "atom_shared", element: "C", ...shared, formalCharge: 0 }
      ],
      bonds: [
        {
          id: "bond_hash_left",
          fromAtomId: "atom_left",
          toAtomId: "atom_shared",
          order: "single",
          display: { bondStyle: "hashed" }
        },
        {
          id: "bond_hash_top",
          fromAtomId: "atom_top",
          toAtomId: "atom_shared",
          order: "single",
          display: { bondStyle: "hashed" }
        }
      ]
    });
    const fragments = planPageSvgRender(pageWithObjects([molecule])).fragments
      .flatMap(elementFragments);

    for (const bondId of ["bond_hash_left", "bond_hash_top"]) {
      const group = fragments.find((fragment) =>
        fragment.tag === "g" &&
        fragment.attrs["data-bond-id"] === bondId &&
        fragment.attrs["data-bond-style"] === "hashed"
      );
      const hashes = group
        ? elementFragments(group).filter((fragment) => fragment.attrs.class === "native-bond-hash")
        : [];
      expect(hashes, bondId).toHaveLength(2);
      expect(hashes.every((hash) => hash.tag === "line"), bondId).toBe(true);
      const from = endpoints[bondId as keyof typeof endpoints];
      const length = Math.hypot(shared.x - from.x, shared.y - from.y);
      const unit = {
        x: (shared.x - from.x) / length,
        y: (shared.y - from.y) / length
      };
      const axialCenters = hashes.map((hash) => {
        const center = {
          x: (Number(hash.attrs.x1) + Number(hash.attrs.x2)) / 2,
          y: (Number(hash.attrs.y1) + Number(hash.attrs.y2)) / 2
        };
        return (center.x - from.x) * unit.x + (center.y - from.y) * unit.y;
      }).sort((left, right) => left - right);
      const strokeWidth = Number(hashes[0]?.attrs["stroke-width"]);
      expect(strokeWidth, bondId).toBe(2);
      expect(
        axialCenters[1]! - axialCenters[0]! - strokeWidth,
        `${bondId} axial white gap`
      ).toBeGreaterThanOrEqual(strokeWidth - 1e-9);
      expect(hashes.some((hash) => {
        const center = {
          x: (Number(hash.attrs.x1) + Number(hash.attrs.x2)) / 2,
          y: (Number(hash.attrs.y1) + Number(hash.attrs.y2)) / 2
        };
        return Math.hypot(center.x - shared.x, center.y - shared.y) < 0.001;
      }), bondId).toBe(false);
    }
  });

  it("renders two stored solid wedges at one broad endpoint with one shared miter", () => {
    const shared = { x: 160, y: 160 };
    const molecule = moleculeObject({
      id: "mol_shared_wide_wedges",
      atoms: [
        { id: "atom_left", element: "C", x: 130, y: 160, formalCharge: 0 },
        { id: "atom_top", element: "C", x: 160, y: 130, formalCharge: 0 },
        { id: "atom_shared", element: "C", ...shared, formalCharge: 0 }
      ],
      bonds: [
        {
          id: "bond_wedge_left",
          fromAtomId: "atom_left",
          toAtomId: "atom_shared",
          order: "single",
          display: { bondStyle: "wedge" }
        },
        {
          id: "bond_wedge_top",
          fromAtomId: "atom_top",
          toAtomId: "atom_shared",
          order: "single",
          display: { bondStyle: "wedge" }
        }
      ]
    });
    const storedBonds = molecule.bonds.map((bond) => ({
      id: bond.id,
      fromAtomId: bond.fromAtomId,
      toAtomId: bond.toAtomId,
      bondStyle: bond.display?.bondStyle
    }));
    const fragments = planPageSvgRender(pageWithObjects([molecule])).fragments
      .flatMap(elementFragments);

    expect(molecule.bonds.map((bond) => ({
      id: bond.id,
      fromAtomId: bond.fromAtomId,
      toAtomId: bond.toAtomId,
      bondStyle: bond.display?.bondStyle
    }))).toEqual(storedBonds);

    const wedgePoints = ["bond_wedge_left", "bond_wedge_top"].map((bondId) => {
      const wedge = fragments.find((fragment) =>
        fragment.tag === "polygon" &&
        fragment.attrs["data-bond-id"] === bondId &&
        fragment.attrs["data-bond-style"] === "wedge"
      );
      expect(wedge, bondId).toBeDefined();
      return String(wedge?.attrs.points ?? "").split(/\s+/).map((point) => {
        const [x, y] = point.split(",").map(Number);
        return { x, y };
      });
    });
    expect(wedgePoints[0]).toHaveLength(3);
    expect(wedgePoints[1]).toHaveLength(3);

    const sharedMiterPoints = wedgePoints[0]!.filter((leftPoint) =>
      wedgePoints[1]!.some((rightPoint) =>
        Math.hypot(leftPoint.x - rightPoint.x, leftPoint.y - rightPoint.y) < 0.001
      )
    );
    expect(sharedMiterPoints).toHaveLength(1);
    expect(Math.hypot(
      sharedMiterPoints[0]!.x - shared.x,
      sharedMiterPoints[0]!.y - shared.y
    )).toBeGreaterThan(0.001);
  });

  it("keeps a centered base when the adjacent broad wedge is trimmed by an atom label", () => {
    const shared = { x: 160, y: 160 };
    const molecule = moleculeObject({
      id: "mol_shared_wide_trimmed",
      structure: "CC(N)C",
      atoms: [
        { id: "atom_left", element: "C", x: 130, y: 160, formalCharge: 0 },
        { id: "atom_top", element: "N", x: 160, y: 130, formalCharge: 0 },
        { id: "atom_shared", element: "C", ...shared, formalCharge: 0 }
      ],
      bonds: [
        {
          id: "bond_wedge_left",
          fromAtomId: "atom_left",
          toAtomId: "atom_shared",
          order: "single",
          display: { bondStyle: "wedge" }
        },
        {
          id: "bond_wedge_top",
          fromAtomId: "atom_top",
          toAtomId: "atom_shared",
          order: "single",
          display: { bondStyle: "wedge" }
        }
      ]
    });
    const fragments = planPageSvgRender(pageWithObjects([molecule])).fragments
      .flatMap(elementFragments);

    const wedgePoints = ["bond_wedge_left", "bond_wedge_top"].map((bondId) => {
      const wedge = fragments.find((fragment) =>
        fragment.tag === "polygon" &&
        fragment.attrs["data-bond-id"] === bondId &&
        fragment.attrs["data-bond-style"] === "wedge"
      );
      expect(wedge, bondId).toBeDefined();
      return String(wedge?.attrs.points ?? "").split(/\s+/).map((point) => {
        const [x, y] = point.split(",").map(Number);
        return { x, y };
      });
    });

    // The N label trims the top wedge's narrow end, so its own render skips mitering and shrinks
    // its base. A shared miter computed from the top wedge's full atom-to-atom geometry would
    // never meet an edge that is actually drawn: the untrimmed left wedge must fall back to a
    // plain base centered on the shared carbon, and the polygons share no corner.
    expect(wedgePoints[0]).toHaveLength(3);
    expect(wedgePoints[0]![0]).toEqual({ x: 130, y: 160 });
    const baseMidpoint = {
      x: (wedgePoints[0]![1]!.x + wedgePoints[0]![2]!.x) / 2,
      y: (wedgePoints[0]![1]!.y + wedgePoints[0]![2]!.y) / 2
    };
    expect(baseMidpoint.x).toBeCloseTo(shared.x, 6);
    expect(baseMidpoint.y).toBeCloseTo(shared.y, 6);
    const commonPoints = wedgePoints[0]!.filter((leftPoint) =>
      wedgePoints[1]!.some((topPoint) =>
        Math.hypot(leftPoint.x - topPoint.x, leftPoint.y - topPoint.y) < 0.001
      )
    );
    expect(commonPoints).toHaveLength(0);
  });

  it("splits a crossed solid wedge into fragments with one shared base width", () => {
    const wedgeBonds = (bondsWithOptionalCrossing: boolean) => {
      const molecule = moleculeObject({
        id: "mol_crossed_wedge",
        structure: "CC.CC",
        atoms: [
          { id: "atom_tip", element: "C", x: 140, y: 180, formalCharge: 0 },
          { id: "atom_wide", element: "C", x: 196, y: 180, formalCharge: 0 },
          { id: "atom_cross_up", element: "C", x: 185, y: 150, formalCharge: 0 },
          { id: "atom_cross_down", element: "C", x: 185, y: 210, formalCharge: 0 }
        ],
        bonds: [
          {
            id: "bond_wedge",
            fromAtomId: "atom_tip",
            toAtomId: "atom_wide",
            order: "single",
            display: { bondStyle: "wedge" }
          },
          ...(bondsWithOptionalCrossing
            ? [{
                id: "bond_cross",
                fromAtomId: "atom_cross_up",
                toAtomId: "atom_cross_down",
                order: "single" as const
              }]
            : [])
        ]
      });
      return planPageSvgRender(pageWithObjects([molecule])).fragments
        .flatMap(elementFragments)
        .filter((fragment) =>
          fragment.tag === "polygon" && fragment.attrs["data-bond-id"] === "bond_wedge"
        )
        .map((fragment) =>
          String(fragment.attrs.points ?? "").split(/\s+/).map((point) => {
            const [x, y] = point.split(",").map(Number);
            return { x, y };
          })
        );
    };

    const [controlPoints] = wedgeBonds(false);
    const controlBaseWidth = Math.hypot(
      controlPoints![1]!.x - controlPoints![2]!.x,
      controlPoints![1]!.y - controlPoints![2]!.y
    );
    const crossedFragments = wedgeBonds(true);
    expect(crossedFragments).toHaveLength(2);

    // The later bond crosses near the wide end, gap-splitting the wedge. Each fragment's base
    // width must come from the whole trimmed segment, not from its own shorter visible length,
    // or the short wide-end fragment renders a narrower flare than the tip fragment.
    for (const fragmentPoints of crossedFragments) {
      const baseWidth = Math.hypot(
        fragmentPoints[1]!.x - fragmentPoints[2]!.x,
        fragmentPoints[1]!.y - fragmentPoints[2]!.y
      );
      expect(baseWidth).toBeCloseTo(controlBaseWidth, 6);
    }
  });

  it("drops the hashed-wedge terminal band when a crossing gaps the wide end", () => {
    const buildFragments = (withCrossing: boolean) => {
      const molecule = moleculeObject({
        id: "mol_crossed_hash_terminal",
        structure: "CCC.CC",
        style: {
          ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
          bondLengthPx: 28,
          bondHashSpacingPx: 9,
          source: "clipboard-smiles"
        },
        atoms: [
          { id: "atom_tip", element: "C", x: 275.1499818530336, y: 337.37075656112074, formalCharge: 0 },
          { id: "atom_junction", element: "C", x: 292.3483233769756, y: 359.4537761410923, formalCharge: 0 },
          { id: "atom_next", element: "C", x: 320.3566949143234, y: 359.68028607004834, formalCharge: 0 },
          { id: "atom_cross_up", element: "C", x: 291, y: 340, formalCharge: 0 },
          { id: "atom_cross_down", element: "C", x: 291, y: 375, formalCharge: 0 }
        ],
        bonds: [
          {
            id: "bond_hash",
            fromAtomId: "atom_tip",
            toAtomId: "atom_junction",
            order: "single",
            display: { bondStyle: "hashed" }
          },
          { id: "bond_next", fromAtomId: "atom_junction", toAtomId: "atom_next", order: "single" },
          ...(withCrossing
            ? [{
                id: "bond_cross",
                fromAtomId: "atom_cross_up",
                toAtomId: "atom_cross_down",
                order: "single" as const
              }]
            : [])
        ]
      });
      const plan = planPageSvgRender(pageWithObjects([molecule]));
      return {
        crossings: plan.crossings,
        hashFragments: plan.fragments
          .flatMap(elementFragments)
          .filter((fragment) => fragment.attrs.class === "native-bond-hash")
      };
    };

    // Without the crossing this junction absorbs the terminal hash into a solid band.
    expect(buildFragments(false).hashFragments.some((fragment) => fragment.tag === "polygon"))
      .toBe(true);

    // A later bond crossing right at the wide end gaps the individual hashes; the solid terminal
    // band must not paint straight across that same gap, so the plan falls back to a plain
    // terminal crossbar that participates in the normal gap splitting.
    const crossed = buildFragments(true);
    expect(crossed.crossings).toHaveLength(1);
    expect(crossed.hashFragments.length).toBeGreaterThan(0);
    expect(crossed.hashFragments.every((fragment) => fragment.tag === "line")).toBe(true);
  });

  it("miters a solid wedge into the single bond leaving its wide-end carbon", () => {
    const page = pageWithObjects([
      moleculeObject({
        id: "mol_wedge_junction",
        atoms: [
          { id: "atom_tip", element: "C", x: 120, y: 180, formalCharge: 0 },
          { id: "atom_junction", element: "C", x: 142, y: 140, formalCharge: 0 },
          { id: "atom_next", element: "C", x: 170, y: 140, formalCharge: 0 }
        ],
        bonds: [
          {
            id: "bond_wedge",
            fromAtomId: "atom_tip",
            toAtomId: "atom_junction",
            order: "single",
            display: { bondStyle: "wedge" }
          },
          {
            id: "bond_next",
            fromAtomId: "atom_junction",
            toAtomId: "atom_next",
            order: "single"
          }
        ]
      })
    ]);
    const wedge = planPageSvgRender(page).fragments
      .flatMap(elementFragments)
      .find((fragment) =>
        fragment.tag === "polygon" && fragment.attrs["data-bond-id"] === "bond_wedge"
      );

    const points = String(wedge?.attrs.points ?? "").split(/\s+/).map((point) => {
      const [x, y] = point.split(",").map(Number);
      return { x, y };
    });
    expect(points).toHaveLength(5);
    expect(points[0]).toEqual({ x: 120, y: 180 });
    expect(points[1]).toEqual({ x: 144.484, y: 141 });
    expect(points[4]).toEqual({ x: 139.557, y: 139 });
    expect(points[2]!.x).toBeGreaterThan(142);
    expect(points[3]!.x).toBeGreaterThan(142);
    expect(Math.hypot(
      points[2]!.x - points[3]!.x,
      points[2]!.y - points[3]!.y
    )).toBeCloseTo(2, 3);
    expect(points[1]!.y).toEqual(points[2]!.y);
    expect(points[4]!.y).toEqual(points[3]!.y);

    const renderedFragments = planPageSvgRender(page).fragments.flatMap(elementFragments);
    const junction = renderedFragments.find((fragment) =>
      fragment.attrs.class === "native-carbon-junction" &&
      fragment.attrs["data-atom-id"] === "atom_junction"
    );
    expect(junction?.tag).toBe("circle");
    expect(junction?.attrs).toMatchObject({
      cx: 142,
      cy: 140,
      fill: "#000000",
      stroke: "none"
    });
    expect(Number(junction?.attrs.r)).toBeGreaterThan(1);

    const adjacentBond = renderedFragments.find((fragment) =>
      String(fragment.attrs.class).includes("native-bond-line") &&
      fragment.attrs["data-bond-id"] === "bond_next"
    );
    expect(adjacentBond?.attrs).toMatchObject({
      x1: 142,
      y1: 140,
      x2: 170,
      y2: 140
    });
  });

  it("absorbs the terminal hash into the single bond leaving its wide-end carbon", () => {
    const tip = { x: 275.1499818530336, y: 337.37075656112074 };
    const junction = { x: 292.3483233769756, y: 359.4537761410923 };
    const next = { x: 320.3566949143234, y: 359.68028607004834 };
    const page = pageWithObjects([
      moleculeObject({
        id: "mol_hash_junction",
        style: {
          ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
          bondLengthPx: 28,
          bondHashSpacingPx: 9,
          source: "clipboard-smiles"
        },
        atoms: [
          { id: "atom_tip", element: "C", ...tip, formalCharge: 0 },
          { id: "atom_junction", element: "C", ...junction, formalCharge: 0 },
          { id: "atom_next", element: "C", ...next, formalCharge: 0 }
        ],
        bonds: [
          {
            id: "bond_hash",
            fromAtomId: "atom_tip",
            toAtomId: "atom_junction",
            order: "single",
            display: { bondStyle: "hashed" }
          },
          {
            id: "bond_next",
            fromAtomId: "atom_junction",
            toAtomId: "atom_next",
            order: "single"
          }
        ]
      })
    ]);
    const hashes = planPageSvgRender(page).fragments
      .flatMap(elementFragments)
      .filter((fragment) => fragment.attrs.class === "native-bond-hash");

    expect(hashes).toHaveLength(5);
    expect(hashes.slice(0, 4).every((fragment) => fragment.tag === "line")).toBe(true);
    const terminalHash = hashes[4];
    expect(terminalHash?.tag).toBe("polygon");
    expect(terminalHash?.attrs["data-bond-hash-index"]).toBe(4);

    const points = String(terminalHash?.attrs.points ?? "").split(/\s+/).map((point) => {
      const [x, y] = point.split(",").map(Number);
      return { x, y };
    });
    expect(points).toHaveLength(6);

    const adjacent = {
      x: next.x - junction.x,
      y: next.y - junction.y
    };
    const leftContinuation = {
      x: points[2]!.x - points[1]!.x,
      y: points[2]!.y - points[1]!.y
    };
    const rightContinuation = {
      x: points[3]!.x - points[4]!.x,
      y: points[3]!.y - points[4]!.y
    };
    expect(
      leftContinuation.x * adjacent.y - leftContinuation.y * adjacent.x
    ).toBeCloseTo(0, 2);
    expect(
      rightContinuation.x * adjacent.y - rightContinuation.y * adjacent.x
    ).toBeCloseTo(0, 2);
    expect(
      leftContinuation.x * adjacent.x + leftContinuation.y * adjacent.y
    ).toBeGreaterThan(0);
    expect(
      rightContinuation.x * adjacent.x + rightContinuation.y * adjacent.y
    ).toBeGreaterThan(0);

    // No complete crossbar remains centered on the carbon: the fifth stripe is a filled band whose
    // two sides run into the outgoing bond edges, so neither old square-ended hook can protrude.
    expect(hashes.some((fragment) =>
      fragment.tag === "line" &&
      (Number(fragment.attrs.x1) + Number(fragment.attrs.x2)) / 2 === junction.x &&
      (Number(fragment.attrs.y1) + Number(fragment.attrs.y2)) / 2 === junction.y
    )).toBe(false);
  });

  it("keeps a label-trimmed hashed wedge spaced and flared beside a three-bond wedge junction", () => {
    const junction = { x: 378.2910243116096, y: 254.01958718322953 };
    const page = pageWithObjects([
      moleculeObject({
        id: "mol_three_bond_stereo_junction",
        style: {
          ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
          bondLengthPx: 22,
          bondHashSpacingPx: 9,
          source: "clipboard-molfile"
        },
        atoms: [
          {
            id: "atom_nitrogen",
            element: "N",
            x: 374.0139730852311,
            y: 274.14542006770444,
            formalCharge: 0
          },
          { id: "atom_junction", element: "C", ...junction, formalCharge: 0 },
          {
            id: "atom_wedge_tip",
            element: "C",
            x: 396.1099928320028,
            y: 243.7322190731355,
            formalCharge: 0
          },
          {
            id: "atom_plain_neighbor",
            element: "C",
            x: 360.47454969863696,
            y: 243.7322190731355,
            formalCharge: 0
          }
        ],
        bonds: [
          {
            id: "bond_hash",
            fromAtomId: "atom_junction",
            toAtomId: "atom_nitrogen",
            order: "single",
            display: { bondStyle: "hashed" }
          },
          {
            id: "bond_wedge",
            fromAtomId: "atom_wedge_tip",
            toAtomId: "atom_junction",
            order: "single",
            display: { bondStyle: "wedge" }
          },
          {
            id: "bond_plain",
            fromAtomId: "atom_junction",
            toAtomId: "atom_plain_neighbor",
            order: "single"
          }
        ]
      })
    ]);
    const fragments = planPageSvgRender(page).fragments.flatMap(elementFragments);
    const wedge = fragments.find((fragment) =>
      fragment.tag === "polygon" && fragment.attrs["data-bond-id"] === "bond_wedge"
    );
    const wedgePoints = String(wedge?.attrs.points ?? "").split(/\s+/).map((point) => {
      const [x, y] = point.split(",").map(Number);
      return { x, y };
    });
    expect(wedgePoints).toHaveLength(5);

    const plainBond = fragments.find((fragment) =>
      String(fragment.attrs.class).includes("native-bond-line") &&
      fragment.attrs["data-bond-id"] === "bond_plain"
    );
    const plainDirection = {
      x: Number(plainBond?.attrs.x2) - Number(plainBond?.attrs.x1),
      y: Number(plainBond?.attrs.y2) - Number(plainBond?.attrs.y1)
    };
    const upperContinuation = {
      x: wedgePoints[2]!.x - wedgePoints[1]!.x,
      y: wedgePoints[2]!.y - wedgePoints[1]!.y
    };
    const lowerContinuation = {
      x: wedgePoints[3]!.x - wedgePoints[4]!.x,
      y: wedgePoints[3]!.y - wedgePoints[4]!.y
    };
    expect(
      upperContinuation.x * plainDirection.y - upperContinuation.y * plainDirection.x
    ).toBeCloseTo(0, 1);
    expect(
      lowerContinuation.x * plainDirection.y - lowerContinuation.y * plainDirection.x
    ).toBeCloseTo(0, 1);

    const hashes = fragments.filter((fragment) =>
      fragment.attrs.class === "native-bond-hash" &&
      fragment.attrs["data-bond-id"] === undefined
    );
    expect(hashes).toHaveLength(2);
    const widths = hashes.map((hash) =>
      Math.hypot(
        Number(hash.attrs.x2) - Number(hash.attrs.x1),
        Number(hash.attrs.y2) - Number(hash.attrs.y1)
      )
    );
    const centers = hashes.map((hash) => ({
      x: (Number(hash.attrs.x1) + Number(hash.attrs.x2)) / 2,
      y: (Number(hash.attrs.y1) + Number(hash.attrs.y2)) / 2
    }));
    const axialWhiteGap =
      Math.hypot(
        centers[1]!.x - centers[0]!.x,
        centers[1]!.y - centers[0]!.y
      ) - 2;
    // The bond stops one margin (6 px in this style) past N's ink, so the hashed wedge shows 7.74 px of
    // itself and the planner's two bars split it evenly: white between them, a little under one stroke.
    const hashedLine = fragments.find((fragment) =>
      fragment.attrs.class === "native-bond-hit-target" && fragment.attrs["data-bond-id"] === "bond_hash"
    )!;
    const visibleLength = Math.hypot(
      Number(hashedLine.attrs.x2) - Number(hashedLine.attrs.x1),
      Number(hashedLine.attrs.y2) - Number(hashedLine.attrs.y1)
    );
    expect(axialWhiteGap).toBeCloseTo(visibleLength / 2 - 2, 6);
    expect(axialWhiteGap).toBeGreaterThan(0);
    expect(widths[1]).toBeGreaterThan(widths[0]!);
    expect(widths[1]).toBeCloseTo(5.28, 2);
  });

  it("fills every unlabeled internal carbon so independent butt-capped bonds have no junction seam", () => {
    const page = pageWithObjects([
      moleculeObject({
        id: "mol_continuous_chain",
        atoms: [
          { id: "atom_terminal_left", element: "C", x: 100, y: 160, formalCharge: 0 },
          { id: "atom_internal_left", element: "C", x: 122, y: 148, formalCharge: 0 },
          { id: "atom_internal_right", element: "C", x: 144, y: 160, formalCharge: 0 },
          { id: "atom_terminal_right", element: "C", x: 166, y: 148, formalCharge: 0 }
        ],
        bonds: [
          { id: "bond_left", fromAtomId: "atom_terminal_left", toAtomId: "atom_internal_left", order: "single" },
          { id: "bond_middle", fromAtomId: "atom_internal_left", toAtomId: "atom_internal_right", order: "single" },
          { id: "bond_right", fromAtomId: "atom_internal_right", toAtomId: "atom_terminal_right", order: "single" }
        ]
      })
    ]);

    const junctions = planPageSvgRender(page).fragments
      .flatMap(elementFragments)
      .filter((fragment) => fragment.attrs.class === "native-carbon-junction");

    expect(junctions.map((fragment) => fragment.attrs["data-atom-id"]))
      .toEqual(["atom_internal_left", "atom_internal_right"]);
    // Since #655 b r17 each is the lines' clean join reaching the miter of their outer edges (2 units wide here, so
    // 1 / sin 60 degrees from the atom), where it was a disc standing past those edges; since r18 one path of convex
    // pieces (each line's first half-width and the miter quadrilateral), so it stays inside at any widths.
    const atoms = new Map([["atom_internal_left", { x: 122, y: 148 }], ["atom_internal_right", { x: 144, y: 160 }]]);
    for (const fragment of junctions) {
      expect(fragment.tag).toBe("path");
      expect(fragment.attrs.fill).toBe("#000000");
      const atom = atoms.get(String(fragment.attrs["data-atom-id"]))!;
      const numbers = String(fragment.attrs.d).replace(/[MLZ]/g, " ").trim().split(/\s+/).map(Number);
      const reach = Math.max(...numbers.flatMap((value, index) => index % 2 ? [] : [Math.hypot(value - atom.x, numbers[index + 1]! - atom.y)]));
      expect(reach).toBeGreaterThan(1 / Math.sin(Math.PI / 3) - 0.1);
      // Each line's piece reaches half its width along it: its far corners Math.SQRT2 half-widths out.
      expect(reach).toBeLessThan(Math.SQRT2 + 1e-3);
    }
  });

  it("draws an automatic aldehyde with both centered lines joined to the backbone", () => {
    const molecule = moleculeObject({
      id: "mol_aldehyde_double_bond",
      atoms: [
        { id: "atom_backbone", element: "C", x: 120, y: 152, formalCharge: 0 },
        { id: "atom_carbonyl", element: "C", x: 142, y: 140, formalCharge: 0 },
        { id: "atom_oxygen", element: "O", x: 164, y: 162, formalCharge: 0 }
      ],
      bonds: [
        {
          id: "bond_backbone",
          fromAtomId: "atom_backbone",
          toAtomId: "atom_carbonyl",
          order: "single"
        },
        {
          id: "bond_carbonyl",
          fromAtomId: "atom_carbonyl",
          toAtomId: "atom_oxygen",
          order: "double"
        }
      ]
    });
    const fragments = planPageSvgRender(pageWithObjects([molecule])).fragments
      .flatMap(elementFragments);
    const backbone = fragments.find((fragment) =>
      fragment.attrs["data-bond-id"] === "bond_backbone" &&
      String(fragment.attrs.class).includes("native-bond-line")
    );
    const carbonylSegments = fragments.filter((fragment) =>
      fragment.attrs["data-bond-id"] === "bond_carbonyl" &&
      String(fragment.attrs.class).includes("native-bond-line")
    );
    const primary = carbonylSegments.find((fragment) =>
      fragment.attrs["data-bond-segment"] === "primary"
    );
    const secondary = carbonylSegments.find((fragment) =>
      fragment.attrs["data-bond-segment"] === "secondary"
    );
    if (!backbone || !primary || !secondary) {
      throw new Error("Expected backbone, primary carbonyl, and secondary carbonyl lines.");
    }

    // The former terminal-heteroatom inward-side convention is replaced by the general C=X
    // default: both full-length strokes use the same joined geometry as explicit Center.
    const explicit = { ...molecule, bonds: molecule.bonds.map((bond) => bond.order === "double"
      ? { ...bond, display: { doubleBondSide: "center" as const } } : bond) };
    expect(fragments).toEqual(planPageSvgRender(pageWithObjects([explicit])).fragments.flatMap(elementFragments));
    expect(primary.attrs["data-double-bond-side"]).toBe("center");
    expect(secondary.attrs["data-double-bond-side"]).toBe("center");
    const a = { x: Number(backbone.attrs.x1), y: Number(backbone.attrs.y1) };
    const b = { x: Number(backbone.attrs.x2), y: Number(backbone.attrs.y2) };
    for (const line of [primary, secondary]) {
      const x = Number(line.attrs.x1), y = Number(line.attrs.y1);
      const t = ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / ((b.x - a.x) ** 2 + (b.y - a.y) ** 2);
      expect(t).toBeGreaterThanOrEqual(0);
      expect(t).toBeLessThanOrEqual(1 + 1e-8);
      expect(Math.hypot(x - a.x - t * (b.x - a.x), y - a.y - t * (b.y - a.y))).toBeLessThan(1e-8);
    }
  });

  it("ends both lines of a terminal methylene at the same terminal plane", () => {
    const molecule = moleculeObject({
      id: "mol_terminal_methylene",
      atoms: [
        { id: "atom_backbone", element: "C", x: 120, y: 132, formalCharge: 0 },
        { id: "atom_junction", element: "C", x: 142, y: 140, formalCharge: 0 },
        { id: "atom_ch2", element: "C", x: 142, y: 170, formalCharge: 0 }
      ],
      bonds: [
        {
          id: "bond_backbone",
          fromAtomId: "atom_backbone",
          toAtomId: "atom_junction",
          order: "single"
        },
        {
          id: "bond_methylene",
          fromAtomId: "atom_junction",
          toAtomId: "atom_ch2",
          order: "double"
        }
      ]
    });
    const methyleneSegments = planPageSvgRender(pageWithObjects([molecule])).fragments
      .flatMap(elementFragments)
      .filter((fragment) =>
        fragment.attrs["data-bond-id"] === "bond_methylene" &&
        String(fragment.attrs.class).includes("native-bond-line")
      );
    const primary = methyleneSegments.find((fragment) =>
      fragment.attrs["data-bond-segment"] === "primary"
    );
    const secondary = methyleneSegments.find((fragment) =>
      fragment.attrs["data-bond-segment"] === "secondary"
    );
    if (!primary || !secondary) {
      throw new Error("Expected primary and secondary terminal-methylene lines.");
    }

    // The secondary line is inset at the substituted junction...
    expect(Number(secondary.attrs.y1)).toBeGreaterThan(Number(primary.attrs.y1));
    // ...but reaches the same terminal-carbon plane as the primary line.
    expect(Number(secondary.attrs.y2)).toBe(Number(primary.attrs.y2));
  });

  // The 3D spin overlay draws the same double bond and copied the inset formula but not this
  // exception, so ethylene and every terminal alkene drew shortened while spinning and flush once
  // committed. Exported so both callers ask the one question instead of each keeping an answer
  // (AGENTS.md 5.26); pinned here because it is now a contract between two renderers, not a detail.
  it("names the double-bond ends whose secondary line draws flush", () => {
    const atom = (id: string, element: string, x: number, y: number, formalCharge = 0) =>
      ({ id, element, x, y, formalCharge });

    // Ethylene: both ends are terminal CH2, so both draw flush and the molecule stays symmetric.
    const ethylene = moleculeObject({
      id: "mol_flush_ethylene",
      atoms: [atom("a", "C", 120, 160), atom("b", "C", 148, 160)],
      bonds: [{ id: "bond_1", fromAtomId: "a", toAtomId: "b", order: "double" }]
    });
    expect(
      doubleBondSecondaryFlushEnds(ethylene.atoms[0], ethylene.atoms[1], ethylene, ethylene.bonds[0])
    ).toEqual({ from: true, to: true });

    // Propene: only the terminal end is flush, and it is identified as the RIGHT end — swapping
    // from/to would inset the methylene and tuck the substituted junction instead.
    const propene = moleculeObject({
      id: "mol_flush_propene",
      atoms: [atom("j", "C", 142, 140), atom("t", "C", 142, 170), atom("m", "C", 120, 132)],
      bonds: [
        { id: "bond_d", fromAtomId: "j", toAtomId: "t", order: "double" },
        { id: "bond_s", fromAtomId: "j", toAtomId: "m", order: "single" }
      ]
    });
    const [junction, terminal] = propene.atoms;
    expect(doubleBondSecondaryFlushEnds(junction, terminal, propene, propene.bonds[0]))
      .toEqual({ from: false, to: true });
    // …and it follows the atoms, not the argument order.
    expect(doubleBondSecondaryFlushEnds(terminal, junction, propene, propene.bonds[0]))
      .toEqual({ from: true, to: false });

    // A charged terminal carbon is not a methylene, and neither is a heteroatom end (C=O).
    const charged = moleculeObject({
      id: "mol_flush_charged",
      atoms: [atom("a", "C", 120, 160), atom("b", "C", 148, 160, 1)],
      bonds: [{ id: "bond_1", fromAtomId: "a", toAtomId: "b", order: "double" }]
    });
    expect(doubleBondSecondaryFlushEnds(charged.atoms[0], charged.atoms[1], charged, charged.bonds[0]))
      .toEqual({ from: true, to: false });

    const carbonyl = moleculeObject({
      id: "mol_flush_carbonyl",
      atoms: [atom("c", "C", 120, 160), atom("o", "O", 148, 160)],
      bonds: [{ id: "bond_1", fromAtomId: "c", toAtomId: "o", order: "double" }]
    });
    expect(doubleBondSecondaryFlushEnds(carbonyl.atoms[0], carbonyl.atoms[1], carbonyl, carbonyl.bonds[0]))
      .toEqual({ from: false, to: false });

    // Single bonds have no secondary line at all.
    const single = moleculeObject({
      id: "mol_flush_single",
      atoms: [atom("a", "C", 120, 160), atom("b", "C", 148, 160)],
      bonds: [{ id: "bond_1", fromAtomId: "a", toAtomId: "b", order: "single" }]
    });
    expect(doubleBondSecondaryFlushEnds(single.atoms[0], single.atoms[1], single, single.bonds[0]))
      .toEqual({ from: false, to: false });
  });

  it("renders ethylene's double bond symmetrically with both lines full length", () => {
    const molecule = moleculeObject({
      id: "mol_ethylene",
      atoms: [
        { id: "atom_ch2_left", element: "C", x: 120, y: 160, formalCharge: 0 },
        { id: "atom_ch2_right", element: "C", x: 148, y: 160, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_ethylene", fromAtomId: "atom_ch2_left", toAtomId: "atom_ch2_right", order: "double" }
      ]
    });
    const segments = planPageSvgRender(pageWithObjects([molecule])).fragments
      .flatMap(elementFragments)
      .filter((fragment) =>
        fragment.attrs["data-bond-id"] === "bond_ethylene" &&
        String(fragment.attrs.class).includes("native-bond-line")
      );
    const primary = segments.find((fragment) => fragment.attrs["data-bond-segment"] === "primary");
    const secondary = segments.find((fragment) => fragment.attrs["data-bond-segment"] === "secondary");
    if (!primary || !secondary) {
      throw new Error("Expected primary and secondary ethylene lines.");
    }

    // Both carbons are terminal methylenes, so neither end of the secondary line is inset: a
    // symmetric molecule must not render flush at one end and inset at the other.
    expect(Number(secondary.attrs.x1)).toBe(Number(primary.attrs.x1));
    expect(Number(secondary.attrs.x2)).toBe(Number(primary.attrs.x2));
  });

  it("straddles a symmetric ketone C=O evenly instead of picking an arbitrary side", () => {
    const molecule = moleculeObject({
      id: "mol_ketone",
      atoms: [
        { id: "atom_methyl_left", element: "C", x: 120, y: 160, formalCharge: 0 },
        { id: "atom_carbonyl", element: "C", x: 142, y: 160, formalCharge: 0 },
        { id: "atom_methyl_right", element: "C", x: 164, y: 160, formalCharge: 0 },
        { id: "atom_oxygen", element: "O", x: 142, y: 132, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_left", fromAtomId: "atom_methyl_left", toAtomId: "atom_carbonyl", order: "single" },
        { id: "bond_right", fromAtomId: "atom_carbonyl", toAtomId: "atom_methyl_right", order: "single" },
        { id: "bond_carbonyl", fromAtomId: "atom_carbonyl", toAtomId: "atom_oxygen", order: "double" }
      ]
    });
    const segments = planPageSvgRender(pageWithObjects([molecule])).fragments
      .flatMap(elementFragments)
      .filter((fragment) =>
        fragment.attrs["data-bond-id"] === "bond_carbonyl" &&
        String(fragment.attrs.class).includes("native-bond-line")
      );
    const primary = segments.find((fragment) => fragment.attrs["data-bond-segment"] === "primary");
    const secondary = segments.find((fragment) => fragment.attrs["data-bond-segment"] === "secondary");
    if (!primary || !secondary) {
      throw new Error("Expected primary and secondary ketone lines.");
    }

    const segmentLength = (fragment: PageSvgElementFragment) => Math.hypot(
      Number(fragment.attrs.x2) - Number(fragment.attrs.x1),
      Number(fragment.attrs.y2) - Number(fragment.attrs.y1)
    );
    // This now follows the general automatic C=X rule, rather than the old undecidable
    // terminal-heteroatom exception. Symmetric joins still mirror around x = 142.
    expect(segmentLength(primary)).toBeCloseTo(segmentLength(secondary), 6);
    expect(Number(primary.attrs.x1) + Number(secondary.attrs.x1)).toBeCloseTo(284, 6);
    expect(Number(primary.attrs.x2) + Number(secondary.attrs.x2)).toBeCloseTo(284, 6);
    expect(Number(primary.attrs.x1)).not.toBeCloseTo(142, 3);
  });

  it("keeps a collinear wedge's ink behind its wide-end atom when the miter is rejected", () => {
    const molecule = moleculeObject({
      id: "mol_collinear_wedge",
      atoms: [
        { id: "atom_tip", element: "C", x: 120, y: 160, formalCharge: 0 },
        { id: "atom_wide", element: "C", x: 148, y: 160, formalCharge: 0 },
        { id: "atom_far", element: "C", x: 176, y: 160, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_wedge", fromAtomId: "atom_tip", toAtomId: "atom_wide", order: "single", display: { bondStyle: "wedge" } },
        { id: "bond_next", fromAtomId: "atom_wide", toAtomId: "atom_far", order: "single" }
      ]
    });
    const wedge = planPageSvgRender(pageWithObjects([molecule])).fragments
      .flatMap(elementFragments)
      .find((fragment) =>
        fragment.tag === "polygon" &&
        fragment.attrs["data-bond-id"] === "bond_wedge" &&
        fragment.attrs["data-bond-style"] === "wedge"
      );
    if (!wedge) {
      throw new Error("Expected a wedge polygon.");
    }

    // A straight chain rejects the taper-edge miter; the wedge must then fall back to its plain
    // centered base rather than extending continuation overlap that flares outside the 2 px
    // continuing stroke (a visible barb past the wide atom).
    const points = String(wedge.attrs.points ?? "").split(/\s+/).map((point) => {
      const [x, y] = point.split(",").map(Number);
      return { x, y };
    });
    expect(points).toHaveLength(3);
    for (const point of points) {
      expect(point.x).toBeLessThanOrEqual(148 + 1e-6);
    }
  });

  it("removes a hash rather than compressing gaps when a heteroatom label trims the bond", () => {
    const molecule = moleculeObject({
      id: "mol_trimmed_hash",
      atoms: [
        { id: "atom_001", element: "C", x: 120, y: 160, formalCharge: 0 },
        { id: "atom_002", element: "O", x: 148, y: 160, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_hash", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single", display: { bondStyle: "hashed" } }
      ],
      // The preset already draws implicit hydrogens, so the oxygen label reads "OH" — wide
      // enough to trim a hash off the bond, which is the behavior under test.
      style: {
        ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
        bondLengthPx: 28
      }
    });
    const hashes = planPageSvgRender(pageWithObjects([molecule])).fragments
      .flatMap(elementFragments)
      .filter((fragment) => fragment.attrs.class === "native-bond-hash");
    const widths = hashes.map((hash) =>
      Math.hypot(
        Number(hash.attrs.x2) - Number(hash.attrs.x1),
        Number(hash.attrs.y2) - Number(hash.attrs.y1)
      )
    );

    expect(hashes.length).toBeGreaterThanOrEqual(2);
    expect(hashes.length).toBeLessThan(4);
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(2);
    expect(widths.at(-1)).toBeGreaterThan(widths[0]!);
    const centers = hashes.map((hash) => ({
      x: (Number(hash.attrs.x1) + Number(hash.attrs.x2)) / 2,
      y: (Number(hash.attrs.y1) + Number(hash.attrs.y2)) / 2
    }));
    const axialWhiteGaps = centers.slice(1).map((center, index) =>
      Math.hypot(
        center.x - centers[index]!.x,
        center.y - centers[index]!.y
      ) - 2
    );
    expect(Math.min(...axialWhiteGaps)).toBeGreaterThanOrEqual(2);
  });

  it("caps a label-trimmed wedge width by its actual visible length", () => {
    const molecule = moleculeObject({
      id: "mol_trimmed_wedge",
      atoms: [
        { id: "atom_001", element: "C", x: 120, y: 160, formalCharge: 0 },
        { id: "atom_002", element: "O", x: 142, y: 160, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_wedge", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single", display: { bondStyle: "wedge" } }
      ]
    });
    const wedge = planPageSvgRender(pageWithObjects([molecule])).fragments
      .flatMap(elementFragments)
      .find((fragment) => fragment.tag === "polygon" && fragment.attrs["data-bond-id"] === "bond_wedge");
    const points = String(wedge?.attrs.points ?? "").split(/\s+/).map((point) => {
      const [x, y] = point.split(",").map(Number);
      return { x, y };
    });
    const tip = points[0];
    const wideLeft = points[1];
    const wideRight = points[2];
    if (!tip || !wideLeft || !wideRight) {
      throw new Error("Expected a three-point label-trimmed wedge polygon.");
    }
    const wideCenter = {
      x: (wideLeft.x + wideRight.x) / 2,
      y: (wideLeft.y + wideRight.y) / 2
    };
    const visibleLength = Math.hypot(wideCenter.x - tip.x, wideCenter.y - tip.y);
    const visibleWidth = Math.hypot(wideRight.x - wideLeft.x, wideRight.y - wideLeft.y);

    expect(visibleLength).toBeLessThan(22);
    expect(visibleWidth / visibleLength).toBeLessThanOrEqual(0.281);
  });

  it("uses bond margin width when trimming bonds away from atom labels", () => {
    const lowMargin = moleculeObject({
      id: "mol_margin_low",
      atoms: [
        { id: "atom_001", element: "C", x: 120, y: 160, formalCharge: 0 },
        { id: "atom_002", element: "O", x: 220, y: 160, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_margin", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" }
      ],
      style: {
        ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
        atomLabelBondClearancePx: 0,
        bondMarginWidthPx: 0
      }
    });
    const highMargin = {
      ...lowMargin,
      id: "mol_margin_high",
      style: {
        ...lowMargin.style,
        bondMarginWidthPx: 24
      }
    };
    const lowLine = planPageSvgRender(pageWithObjects([lowMargin])).fragments
      .flatMap(elementFragments)
      .find((fragment) =>
        String(fragment.attrs.class).includes("native-bond-line") &&
        fragment.attrs["data-bond-id"] === "bond_margin"
      );
    const highLine = planPageSvgRender(pageWithObjects([highMargin])).fragments
      .flatMap(elementFragments)
      .find((fragment) =>
        String(fragment.attrs.class).includes("native-bond-line") &&
        fragment.attrs["data-bond-id"] === "bond_margin"
      );

    const smallMargin = { ...lowMargin, id: "mol_margin_small", style: { ...lowMargin.style, bondMarginWidthPx: 2 } };
    const smallLine = planPageSvgRender(pageWithObjects([smallMargin])).fragments
      .flatMap(elementFragments)
      .find((fragment) =>
        String(fragment.attrs.class).includes("native-bond-line") &&
        fragment.attrs["data-bond-id"] === "bond_margin"
      );

    // A margin under 0.2 em of the label is kept as set; a wider one clips at 0.2 em (3 units at 15-unit
    // labels), so a large margin no longer cuts the bond back by its whole width.
    expect(Number(smallLine?.attrs.x2)).toBeCloseTo(Number(lowLine?.attrs.x2) - 2, 6);
    expect(Number(highLine?.attrs.x2)).toBeCloseTo(Number(lowLine?.attrs.x2) - 0.2 * ChemDraftSyntheticStylePreset.drawing.atomLabelFontSizePx, 6);
  });

  it("renders molecule structure indicators from native and compatibility metadata", () => {
    const molecule = moleculeObject({
      id: "mol_indicators",
      atoms: [
        { id: "atom_001", element: "C", x: 120, y: 160, formalCharge: 0 },
        { id: "atom_002", element: "C", x: 180, y: 160, formalCharge: 0 },
        { id: "atom_003", element: "O", x: 180, y: 100, formalCharge: 0 },
        { id: "atom_004", element: "C", x: 180, y: 220, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_stereo", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single", display: { bondStyle: "wedge" } },
        { id: "bond_query", fromAtomId: "atom_002", toAtomId: "atom_003", order: "unknown" },
        { id: "bond_reaction", fromAtomId: "atom_002", toAtomId: "atom_004", order: "single" }
      ],
      style: {
        ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
        atomIndicatorShowQuery: true,
        atomIndicatorShowStereochemistry: true,
        atomIndicatorShowEnhancedStereochemistry: true,
        atomIndicatorShowAtomNumbers: true,
        bondIndicatorShowQuery: true,
        bondIndicatorShowStereochemistry: true,
        bondIndicatorShowReaction: true
      },
      compatibility: {
        sourceFormat: "cdxml",
        warnings: [],
        unknown: {
          atomQueryIds: ["atom_003"],
          enhancedStereoByAtomId: { atom_002: "or1" },
          reactionBondIds: ["bond_reaction"]
        }
      }
    });

    const fragments = planPageSvgRender(pageWithObjects([molecule])).fragments.flatMap(elementFragments);
    const atomIndicators = fragments.filter((fragment) => fragment.attrs["data-atom-indicator"]);
    const bondIndicators = fragments.filter((fragment) => fragment.attrs["data-bond-indicator"]);

    expect(atomIndicators.map((fragment) => fragment.attrs["data-atom-indicator"])).toEqual([
      "number", "number", "number", "number", "query", "stereochemistry", "enhanced-stereochemistry"
    ]);
    expect(atomIndicators.find((fragment) =>
      fragment.attrs["data-atom-indicator"] === "enhanced-stereochemistry"
    )?.children).toEqual([{ kind: "text", key: "atom-indicator-text-mol_indicators-enhanced-stereochemistry-atom_002", text: "OR1" }]);
    expect(bondIndicators.map((fragment) => fragment.attrs["data-bond-indicator"])).toEqual([
      "query", "stereochemistry", "reaction"
    ]);

    const disabled = {
      ...molecule,
      style: {
        ...molecule.style,
        atomIndicatorShowQuery: false,
        atomIndicatorShowStereochemistry: false,
        atomIndicatorShowEnhancedStereochemistry: false,
        atomIndicatorShowAtomNumbers: false,
        bondIndicatorShowQuery: false,
        bondIndicatorShowStereochemistry: false,
        bondIndicatorShowReaction: false
      }
    };
    const disabledFragments = planPageSvgRender(pageWithObjects([disabled])).fragments.flatMap(elementFragments);
    expect(disabledFragments.some((fragment) => fragment.attrs["data-atom-indicator"])).toBe(false);
    expect(disabledFragments.some((fragment) => fragment.attrs["data-bond-indicator"])).toBe(false);
  });

  it("never invents enhanced-stereo (ABS) or reaction (RXN) indicators without metadata", () => {
    // With the show flags ON, a drawn wedge stereocenter and a reaction-looking source format but
    // NO enhanced-stereo / reaction-bond metadata: enhanced stereo and reaction are chemical
    // assertions that come only from imported metadata — a bare wedge is not "ABS", and the
    // source-format string alone must not paint every bond "RXN".
    const molecule = moleculeObject({
      id: "mol_no_invented_indicators",
      atoms: [
        { id: "atom_001", element: "C", x: 120, y: 160, formalCharge: 0 },
        { id: "atom_002", element: "C", x: 180, y: 160, formalCharge: 0 },
        { id: "atom_003", element: "O", x: 180, y: 100, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_stereo", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single", display: { bondStyle: "wedge" } },
        { id: "bond_002", fromAtomId: "atom_002", toAtomId: "atom_003", order: "single" }
      ],
      style: {
        ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
        atomIndicatorShowEnhancedStereochemistry: true,
        bondIndicatorShowReaction: true
      },
      compatibility: { sourceFormat: "mdl-rxn", warnings: [], unknown: {} }
    });

    const fragments = planPageSvgRender(pageWithObjects([molecule])).fragments.flatMap(elementFragments);
    expect(fragments.some((fragment) => fragment.attrs["data-atom-indicator"] === "enhanced-stereochemistry")).toBe(false);
    expect(fragments.some((fragment) => fragment.attrs["data-bond-indicator"] === "reaction")).toBe(false);
  });

  it("renders explicit line graphics without fallback labels", () => {
    const page = pageWithObjects([
      {
        id: "graphic_line",
        type: "graphic",
        x: 20,
        y: 30,
        width: 80,
        height: 1,
        rotation: 0,
        style: {},
        graphicKind: "line",
        data: {
          lineStart: { x: 20, y: 30 },
          lineEnd: { x: 100, y: 30 }
        }
      }
    ]);

    const fragments = planPageSvgRender(page).fragments.flatMap(elementFragments);
    expect(fragments.map((fragment) => fragment.tag)).toEqual(["line"]);
    expect(fragments[0]?.attrs).toMatchObject({
      "data-object-id": "graphic_line",
      class: "graphic-glyph-stroke",
      x1: 20,
      y1: 30,
      x2: 100,
      y2: 30
    });
  });

  it("renders shared visual effect fragments for native molecule graphs", () => {
    const page = pageWithObjects([
      moleculeObject({
        id: "mol_effects",
        structure: "CO",
        atoms: [
          { id: "atom_001", element: "C", x: 140, y: 180, formalCharge: 0 },
          { id: "atom_002", element: "O", x: 220, y: 180, formalCharge: 0 }
        ],
        style: {
          ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
          source: "chemdraft-native-drawing",
          visualEffects: [
            { kind: "shadow", color: "#52616b", opacity: 0.28, offsetX: 6, offsetY: 6, blurPx: 3 },
            { kind: "glow", color: "#fdd835", opacity: 0.42, blurPx: 7, spreadPx: 1.2 },
            { kind: "sketch", color: "#111111", seed: 713, roughness: 1.25, bowing: 0.8, strokeWidth: 1.5 }
          ]
        }
      })
    ]);

    const fragments = planPageSvgRender(page).fragments.flatMap(elementFragments);
    const effectFilter = fragments.find((fragment) =>
      fragment.tag === "filter" && fragment.attrs.id === "molecule-effects-mol_effects"
    );
    expect(effectFilter?.attrs).toMatchObject({
      filterUnits: "userSpaceOnUse"
    });
    expect(Number(effectFilter?.attrs.x)).toBeLessThan(120);
    expect(Number(effectFilter?.attrs.y)).toBeLessThan(120);
    expect(fragments.some((fragment) =>
      fragment.tag === "feFlood" && fragment.attrs["flood-color"] === "#fdd835"
    )).toBe(true);
    expect(fragments.find((fragment) =>
      fragment.attrs["data-molecule-effect-source"] === "true"
    )?.attrs.filter).toBe("url(#molecule-effects-mol_effects)");
    expect(fragments.some((fragment) => fragment.key.startsWith("molecule-effect-source-label-"))).toBe(false);
    expect(fragments.some((fragment) =>
      fragment.attrs.class === "native-molecule-sketch" &&
      fragment.attrs["data-molecule-effect"] === "sketch"
    )).toBe(true);
    expect(fragments.some((fragment) => String(fragment.attrs.class).includes("native-bond-line"))).toBe(true);
    expect(fragments.some((fragment) => fragment.attrs.class === "native-atom-label")).toBe(true);
  });

  it("renders molecule fill underlays and stroke opacity from art style metadata", () => {
    const page = pageWithObjects([
      moleculeObject({
        id: "mol_fill",
        structure: "C1CCCCC1",
        atoms: [
          { id: "atom_001", element: "C", x: 140, y: 180, formalCharge: 0 },
          { id: "atom_002", element: "C", x: 180, y: 140, formalCharge: 0 },
          { id: "atom_003", element: "C", x: 240, y: 140, formalCharge: 0 },
          { id: "atom_004", element: "C", x: 280, y: 180, formalCharge: 0 },
          { id: "atom_005", element: "C", x: 240, y: 220, formalCharge: 0 },
          { id: "atom_006", element: "C", x: 180, y: 220, formalCharge: 0 }
        ],
        bonds: [
          { id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" },
          { id: "bond_002", fromAtomId: "atom_002", toAtomId: "atom_003", order: "single" },
          { id: "bond_003", fromAtomId: "atom_003", toAtomId: "atom_004", order: "single" },
          { id: "bond_004", fromAtomId: "atom_004", toAtomId: "atom_005", order: "single" },
          { id: "bond_005", fromAtomId: "atom_005", toAtomId: "atom_006", order: "single" },
          { id: "bond_006", fromAtomId: "atom_006", toAtomId: "atom_001", order: "single" }
        ],
        style: {
          ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
          fillPaint: {
            kind: "linear-gradient",
            units: "object",
            x1: 0,
            y1: 0,
            x2: 1,
            y2: 1,
            stops: [
              { offset: 0, color: "#1d7f68" },
              { offset: 1, color: "#ffffff" }
            ]
          },
          fillOpacity: 0.44,
          strokeOpacity: 0.58
        }
      })
    ]);

    const fragments = planPageSvgRender(page).fragments.flatMap(elementFragments);
    const fill = fragments.find((fragment) => fragment.attrs["data-molecule-fill"] === "true");
    const ringKey = "bond_001|bond_002|bond_003|bond_004|bond_005|bond_006";
    expect(fill?.tag).toBe("path");
    expect(fill?.attrs["data-molecule-fill-ring"]).toBe("true");
    expect(fill?.attrs["data-ring-key"]).toBe(ringKey);
    expect(fill?.attrs.fill).toBe(`url(#molecule-fill-mol_fill-${ringKey.replaceAll("|", "_")})`);
    expect(fill?.attrs["fill-opacity"]).toBe(0.44);
    expect(fill?.attrs.d).toBe("M 140 180 L 180 140 L 240 140 L 280 180 L 240 220 L 180 220 Z");
    expect(fragments.some((fragment) =>
      fragment.tag === "linearGradient" && fragment.attrs.id === `molecule-fill-mol_fill-${ringKey.replaceAll("|", "_")}`
    )).toBe(true);
    expect(fragments.find((fragment) =>
      String(fragment.attrs.class).includes("native-bond-line")
    )?.attrs["stroke-opacity"]).toBe(0.58);
  });

  it("fills fused molecule rings as separate ring interiors instead of an expanded outer hull", () => {
    const page = pageWithObjects([
      fusedAceneMolecule(2, {
        id: "mol_fused_fill",
        style: {
          ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
          fillPaint: { kind: "solid", color: "#d02626" }
        }
      })
    ]);

    const fragments = planPageSvgRender(page).fragments.flatMap(elementFragments);
    const fills = fragments.filter((fragment) => fragment.attrs["data-molecule-fill-ring"] === "true");
    const pathD = fills.map((fill) => String(fill.attrs.d ?? ""));
    const pathNumbers = pathD.flatMap((path) => [...path.matchAll(/-?\d+(?:\.\d+)?/g)].map((match) => Number(match[0])));

    expect(fills).toHaveLength(2);
    expect(new Set(fills.map((fill) => fill.attrs["data-ring-key"])).size).toBe(2);
    expect(pathD).toContain("M 100 180 L 140 110 L 220 110 L 260 180 L 220 250 L 140 250 Z");
    expect(pathD.some((path) => path.startsWith("M 220 110") && path.includes("L 300 80"))).toBe(true);
    expect(fills.every((fill) => fill.attrs.fill === "#d02626")).toBe(true);
    expect(pathNumbers.every((value) => value >= 80 && value <= 360)).toBe(true);
  });

  it("renders anthracene ring fills as independently styleable paths", () => {
    const base = fusedAceneMolecule(3);
    const ringKeys = nativeMoleculeRings(base).map((ring) => ring.ringKey);
    const page = pageWithObjects([
      {
        ...base,
        id: "mol_ring_styles",
        style: {
          ...base.style,
          fillPaint: { kind: "solid", color: "#f8faf9" },
          ringStyles: {
            [ringKeys[0]!]: { fillColor: "#ff0000", fillOpacity: 0.25 },
            [ringKeys[1]!]: { fillColor: "#00ff00", fillOpacity: 0.5 },
            [ringKeys[2]!]: { fillColor: "#0000ff", fillOpacity: 0.75 }
          }
        }
      }
    ]);

    const fills = planPageSvgRender(page).fragments
      .flatMap(elementFragments)
      .filter((fragment) => fragment.attrs["data-molecule-fill-ring"] === "true");

    expect(fills).toHaveLength(3);
    expect(fills.map((fill) => fill.attrs["data-ring-key"])).toEqual(ringKeys);
    expect(fills.map((fill) => fill.attrs.fill)).toEqual(["#ff0000", "#00ff00", "#0000ff"]);
    expect(fills.map((fill) => fill.attrs["fill-opacity"])).toEqual([0.25, 0.5, 0.75]);
  });

  it("fills macrocycle interiors even when the ring is larger than small aromatic scaffolds", () => {
    const atomCount = 16;
    const center = { x: 240, y: 220 };
    const radius = 90;
    const atoms = Array.from({ length: atomCount }, (_, index) => {
      const angle = (Math.PI * 2 * index) / atomCount;
      return {
        id: `atom_${String(index + 1).padStart(3, "0")}`,
        element: "C",
        x: Number((center.x + Math.cos(angle) * radius).toFixed(3)),
        y: Number((center.y + Math.sin(angle) * radius).toFixed(3)),
        formalCharge: 0
      };
    });
    const bonds = atoms.map((atom, index) => ({
      id: `bond_${String(index + 1).padStart(3, "0")}`,
      fromAtomId: atom.id,
      toAtomId: atoms[(index + 1) % atomCount]!.id,
      order: "single" as const
    }));
    const page = pageWithObjects([
      moleculeObject({
        id: "mol_macro_fill",
        x: 140,
        y: 120,
        width: 200,
        height: 200,
        structure: "macrocycle-sp3",
        atoms,
        bonds,
        style: {
          ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
          fillPaint: { kind: "solid", color: "#d02626" }
        }
      })
    ]);

    const fragments = planPageSvgRender(page).fragments.flatMap(elementFragments);
    const fill = fragments.find((fragment) => fragment.attrs["data-molecule-fill"] === "true");
    const pathD = String(fill?.attrs.d ?? "");

    expect(fill?.tag).toBe("path");
    expect((pathD.match(/M /g) ?? [])).toHaveLength(1);
    expect((pathD.match(/ L /g) ?? [])).toHaveLength(atomCount - 1);
    expect(pathD).toContain("330 220");
    expect(pathD).toContain("150 220");
  });

  it("does not invent molecule fills for acyclic chains", () => {
    const page = pageWithObjects([
      moleculeObject({
        id: "mol_chain_fill",
        style: {
          ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset),
          fillPaint: { kind: "solid", color: "#d02626" }
        }
      })
    ]);

    const fragments = planPageSvgRender(page).fragments.flatMap(elementFragments);

    expect(fragments.find((fragment) => fragment.attrs["data-molecule-fill"] === "true")).toBeUndefined();
  });

  it("renders styled native art graphics as exportable shape primitives", () => {
    const page = pageWithObjects([
      {
        id: "art_arc",
        type: "graphic",
        x: 40,
        y: 60,
        width: 58,
        height: 58,
        rotation: 0,
        style: {
          strokeColor: "#1d7f68",
          strokeWidth: 2,
          strokeDasharray: "3 4"
        },
        graphicKind: "path",
        data: {
          artPathKind: "arc",
          arcSweepRadians: Math.PI * 1.5,
          artToolId: "arc270Dashed"
        }
      },
      {
        id: "art_ellipse",
        type: "graphic",
        x: 120,
        y: 60,
        width: 72,
        height: 34,
        rotation: 0,
        style: {
          strokeColor: "#111111",
          fillColor: "#b3261e",
          strokeWidth: 1.5,
          fillMode: "gloss",
          fillOpacity: 0.48,
          tiltXDegrees: 18,
          tiltYDegrees: -12
        },
        graphicKind: "ellipse",
        data: {
          artToolId: "ellipseGloss"
        }
      },
      {
        id: "art_rect",
        type: "graphic",
        x: 210,
        y: 60,
        width: 72,
        height: 40,
        rotation: 0,
        style: {
          strokeColor: "#111111",
          fillColor: "#f8faf9",
          strokeWidth: 2,
          effect: "shadow"
        },
        graphicKind: "rect",
        data: {
          cornerRadiusPx: 7,
          artToolId: "roundedRectShadow"
        }
      }
    ]);

    const plan = planPageSvgRender(page);
    const fragments = plan.fragments.flatMap(elementFragments);

    const svgDefinitionTags = new Set([
      "defs",
      "radialGradient",
      "stop",
      "filter",
      "feMorphology",
      "feGaussianBlur",
      "feOffset",
      "feFlood",
      "feComposite",
      "feMerge",
      "feMergeNode"
    ]);
    const visibleFragments = fragments.filter((fragment) =>
      !svgDefinitionTags.has(fragment.tag) &&
      fragment.attrs.class !== "graphic-glyph-effect-source" &&
      fragment.attrs["data-graphic-effect"] === undefined
    );
    const ellipsePath = visibleFragments.find((fragment) => fragment.attrs["data-object-id"] === "art_ellipse");
    const glossGradient = fragments.find((fragment) => fragment.tag === "radialGradient");
    const glossStops = fragments.filter((fragment) => fragment.tag === "stop");
    const shadowLayers = fragments.filter((fragment) => fragment.attrs["data-graphic-effect"] === "shadow");

    expect(visibleFragments.map((fragment) => fragment.tag)).toEqual(["path", "path", "rect"]);
    expect(visibleFragments[0]?.attrs).toMatchObject({
      "data-object-id": "art_arc",
      class: "graphic-glyph-stroke graphic-glyph-path",
      stroke: "#1d7f68",
      "stroke-dasharray": "3 4",
      "stroke-linejoin": "round"
    });
    expect(String(visibleFragments[0]?.attrs.d)).toContain("A 25 25 0 1 1");
    expect(ellipsePath?.attrs).toMatchObject({
      "data-object-id": "art_ellipse",
      class: "graphic-glyph-stroke graphic-glyph-projected-shape",
      fill: "url(#graphic-gloss-art_ellipse)",
      stroke: "#111111"
    });
    expect(ellipsePath?.attrs["fill-opacity"]).toBeUndefined();
    expect(glossGradient?.attrs).toMatchObject({
      id: "graphic-gloss-art_ellipse",
      gradientUnits: "userSpaceOnUse"
    });
    expect(String(glossGradient?.attrs.gradientTransform)).toContain("matrix(");
    expect(glossStops.map((fragment) => fragment.attrs["stop-color"])).toEqual([
      "#f6e5e4",
      "#dfa4a1",
      "#b3261e",
      "#4f110d"
    ]);
    expect(glossStops.every((fragment) => fragment.attrs["stop-opacity"] === 0.48)).toBe(true);
    expect(visibleFragments[2]?.attrs).toMatchObject({
      "data-object-id": "art_rect",
      fill: "#f8faf9",
      rx: 7,
      ry: 7
    });
    expect(shadowLayers).toHaveLength(3);
    expect(shadowLayers[0]?.attrs).toMatchObject({
      "data-graphic-effect": "shadow",
      fill: "#52616b",
      stroke: "#52616b",
      transform: "translate(6 6)"
    });
    expect(plan.warnings.map((warning) => warning.code)).toEqual([]);
  });

  it("exports native graphic paint plans as SVG gradients and stroke metadata", () => {
    const page = pageWithObjects([
      {
        id: "art_gradient_rect",
        type: "graphic",
        x: 50,
        y: 70,
        width: 120,
        height: 80,
        rotation: 0,
        style: {
          opacity: 0.82,
          fillPaint: {
            kind: "linear-gradient",
            units: "object",
            x1: 0,
            y1: 0,
            x2: 1,
            y2: 0.5,
            stops: [
              { offset: 1, color: "#1648ff", opacity: 0.35 },
              { offset: 0, color: "#ffffff" }
            ]
          },
          strokePaint: {
            kind: "solid",
            color: "#1d7",
            opacity: 0.6
          },
          strokeWidth: 4,
          strokeLineCap: "square",
          strokeLineJoin: "bevel",
          strokeMiterLimit: 8
        },
        graphicKind: "rect",
        data: {
          cornerRadiusPx: 10
        }
      },
      {
        id: "art_gradient_line",
        type: "graphic",
        x: 200,
        y: 90,
        width: 80,
        height: 1,
        rotation: 0,
        style: {
          strokePaint: {
            kind: "linear-gradient",
            units: "object",
            x1: 0,
            y1: 0,
            x2: 1,
            y2: 0,
            stops: [
              { offset: 0, color: "#111111" },
              { offset: 1, color: "#b3261e", opacity: 0.7 }
            ]
          },
          strokeWidth: 3,
          strokeLineCap: "round",
          fillPaint: { kind: "none" }
        },
        graphicKind: "line",
        data: {
          lineStart: { x: 200, y: 90 },
          lineEnd: { x: 280, y: 90 }
        }
      }
    ]);

    const fragments = planPageSvgRender(page).fragments.flatMap(elementFragments);
    const rect = fragments.find((fragment) => fragment.attrs["data-object-id"] === "art_gradient_rect" && fragment.tag === "rect");
    const line = fragments.find((fragment) => fragment.attrs["data-object-id"] === "art_gradient_line" && fragment.tag === "line");
    const rectFillGradient = fragments.find((fragment) => fragment.attrs.id === "graphic-fill-art_gradient_rect");
    const lineStrokeGradient = fragments.find((fragment) => fragment.attrs.id === "graphic-stroke-art_gradient_line");
    const rectFillStops = fragments.filter((fragment) => String(fragment.key).startsWith("graphic-fill-art_gradient_rect-stop-"));
    const lineStrokeStops = fragments.filter((fragment) => String(fragment.key).startsWith("graphic-stroke-art_gradient_line-stop-"));

    expect(rect?.attrs).toMatchObject({
      "data-object-id": "art_gradient_rect",
      fill: "url(#graphic-fill-art_gradient_rect)",
      stroke: "#11dd77",
      "stroke-opacity": 0.6,
      "stroke-linecap": "square",
      "stroke-linejoin": "bevel",
      "stroke-miterlimit": 8,
      rx: 10,
      ry: 10
    });
    expect(fragments.find((fragment) => fragment.attrs["data-object-id"] === "art_gradient_rect")?.attrs.opacity).toBe(0.82);
    expect(rectFillGradient?.attrs).toMatchObject({
      id: "graphic-fill-art_gradient_rect",
      x1: 50,
      y1: 70,
      x2: 170,
      y2: 110,
      gradientUnits: "userSpaceOnUse"
    });
    expect(rectFillStops.map((stop) => stop.attrs)).toEqual([
      { offset: "0%", "stop-color": "#ffffff", "stop-opacity": undefined },
      { offset: "100%", "stop-color": "#1648ff", "stop-opacity": 0.35 }
    ]);

    expect(line?.attrs).toMatchObject({
      "data-object-id": "art_gradient_line",
      stroke: "url(#graphic-stroke-art_gradient_line)",
      "stroke-linecap": "round"
    });
    expect(lineStrokeGradient?.attrs).toMatchObject({
      id: "graphic-stroke-art_gradient_line",
      x1: 200,
      y1: 90,
      x2: 280,
      y2: 90,
      gradientUnits: "userSpaceOnUse"
    });
    expect(lineStrokeStops.map((stop) => stop.attrs)).toEqual([
      { offset: "0%", "stop-color": "#111111", "stop-opacity": undefined },
      { offset: "100%", "stop-color": "#b3261e", "stop-opacity": 0.7 }
    ]);
  });

  it("renders circular arc graphics from radian start and sweep metadata", () => {
    const page = pageWithObjects([
      {
        id: "art_open_arc",
        type: "graphic",
        x: 40,
        y: 60,
        width: 58,
        height: 58,
        rotation: 0,
        style: {
          strokeColor: "#111111",
          strokeWidth: 2,
          fillColor: "#ff0000",
          fillPaint: { kind: "solid", color: "#ff0000", opacity: 0.4 },
          fillOpacity: 0.5
        },
        graphicKind: "path",
        data: {
          artPathKind: "arc",
          arcStartRadians: 0,
          arcSweepRadians: Math.PI * 1.5
        }
      }
    ]);

    const fragments = planPageSvgRender(page).fragments.flatMap(elementFragments);

    expect(fragments[0]?.attrs.d).toBe("M 94 89 A 25 25 0 1 1 69 64");
    expect(fragments[0]?.attrs.fill).toBe("none");
  });

  it("exports open-stroke native graphics without stale fill paint", () => {
    const page = pageWithObjects([
      {
        id: "art_line",
        type: "graphic",
        x: 40,
        y: 60,
        width: 82,
        height: 46,
        rotation: 0,
        style: {
          strokeColor: "#111111",
          strokeWidth: 6,
          strokeDasharray: "0 6",
          strokeLineCap: "round",
          fillColor: "#ff0000",
          fillPaint: { kind: "solid", color: "#ff0000", opacity: 0.5 },
          fillOpacity: 0.4
        },
        graphicKind: "path",
        data: {
          artPathKind: "line"
        }
      },
      {
        id: "art_wavy",
        type: "graphic",
        x: 140,
        y: 60,
        width: 82,
        height: 46,
        rotation: 0,
        style: {
          strokeColor: "#1648ff",
          strokeWidth: 2,
          fillColor: "#ff0000",
          fillPaint: { kind: "solid", color: "#ff0000", opacity: 0.5 }
        },
        graphicKind: "path",
        data: {
          artPathKind: "wavy"
        }
      }
    ]);

    const fragments = planPageSvgRender(page).fragments.flatMap(elementFragments);
    const line = fragments.find((fragment) => fragment.attrs["data-object-id"] === "art_line");
    const wavy = fragments.find((fragment) => fragment.attrs["data-object-id"] === "art_wavy");

    expect(line?.attrs).toMatchObject({
      fill: "none",
      stroke: "#111111",
      "stroke-width": 6,
      "stroke-dasharray": "0 6",
      "stroke-linecap": "round"
    });
    expect(line?.attrs["fill-opacity"]).toBeUndefined();
    expect(wavy?.attrs).toMatchObject({
      fill: "none",
      stroke: "#1648ff"
    });
    expect(wavy?.attrs["fill-opacity"]).toBeUndefined();
  });

  it("plans native art projection bounds and gloss gradients from the same object transform", () => {
    const sphere = {
      id: "gloss_sphere",
      type: "graphic",
      x: 120,
      y: 160,
      width: 48,
      height: 48,
      rotation: 0,
      style: {
        fillColor: "#1648ff",
        fillMode: "gloss",
        strokeColor: "#1648ff"
      },
      graphicKind: "ellipse",
      data: {}
    } satisfies GraphicObject;

    const unrotated = planNativeArtVisual(sphere, { coordinateSpace: "local" });
    const rotated = planNativeArtVisual({ ...sphere, rotation: 90 }, { coordinateSpace: "local" });
    const tilted = planNativeArtVisual({
      ...sphere,
      style: {
        ...sphere.style,
        tiltXDegrees: 24
      }
    }, { coordinateSpace: "local" });

    expect(unrotated.frameBounds).toEqual({ x: 0, y: 0, width: 48, height: 48 });
    expect(rotated.frameBounds).toEqual({ x: 0, y: 0, width: 48, height: 48 });
    expect(unrotated.glossGradient?.gradientTransform).toBeUndefined();
    expect(rotated.glossGradient?.gradientTransform).toBeUndefined();
    expect(rotated.projectedShapePathD).toBeUndefined();
    expect(tilted.glossGradient?.gradientTransform).toContain("matrix(");
    expect(tilted.projectedShapePathD).toContain("M ");
  });

  it("plans projected path frames from the visible generated path geometry", () => {
    const line = {
      id: "path_line_bounds",
      type: "graphic",
      x: 120,
      y: 160,
      width: 82,
      height: 46,
      rotation: 0,
      style: {
        strokeColor: "#111111",
        strokeWidth: 2,
        tiltYDegrees: 35
      },
      graphicKind: "path",
      data: {
        artPathKind: "line"
      }
    } satisfies GraphicObject;

    const plan = planNativeArtVisual(line, { coordinateSpace: "local" });

    expect(plan.frameBounds).not.toEqual({ x: 0, y: 0, width: 82, height: 46 });
    expect(plan.projectionTransform).toContain("matrix(");
  });

  it("exports native bent graphic paths through the explicit middle handle", () => {
    const page = pageWithObjects([
      {
        id: "art_bent_line",
        type: "graphic",
        x: 94,
        y: 84,
        width: 132,
        height: 92,
        rotation: 0,
        style: {
          strokeColor: "#111111",
          strokeWidth: 2
        },
        graphicKind: "path",
        data: {
          artPathKind: "quadratic",
          lineStart: { x: 100, y: 170 },
          pathControlPoint: { x: 160, y: 90 },
          lineEnd: { x: 220, y: 170 }
        }
      }
    ]);

    const fragments = planPageSvgRender(page).fragments.flatMap(elementFragments);
    expect(fragments[0]?.attrs).toMatchObject({
      "data-object-id": "art_bent_line",
      class: "graphic-glyph-stroke graphic-glyph-path",
      d: "M 100 170 Q 160 10 220 170"
    });

    const midpointY = 0.25 * 170 + 0.5 * 10 + 0.25 * 170;
    expect(midpointY).toBe(90);
  });

  it("renders flattened depth cues as a grey-to-black bond color ramp", () => {
    const page = pageWithObjects([
      moleculeObject({
        id: "mol_depth",
        atoms: [
          { id: "atom_001", element: "C", x: 140, y: 180, formalCharge: 0 },
          { id: "atom_002", element: "C", x: 180, y: 180, formalCharge: 0 },
          { id: "atom_003", element: "C", x: 220, y: 180, formalCharge: 0 },
          { id: "atom_004", element: "C", x: 260, y: 180, formalCharge: 0 }
        ],
        bonds: [
          { id: "bond_far", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single", display: { depthWeight: 0 } },
          { id: "bond_mid", fromAtomId: "atom_002", toAtomId: "atom_003", order: "single", display: { depthWeight: 0.5 } },
          { id: "bond_near", fromAtomId: "atom_003", toAtomId: "atom_004", order: "single", display: { depthWeight: 1 } }
        ]
      })
    ]);

    const lines = planPageSvgRender(page).fragments
      .flatMap(elementFragments)
      .filter((fragment) => String(fragment.attrs.class).includes("native-bond-line"));

    expect(lines.map((fragment) => fragment.attrs["data-bond-id"])).toEqual(["bond_far", "bond_mid", "bond_near"]);
    expect(lines.map((fragment) => fragment.attrs.stroke)).toEqual(["#969696", "#4b4b4b", "#000000"]);
    expect(lines.map((fragment) => fragment.attrs["stroke-width"])).toEqual([1.2, 2, 2.8]);
  });
});

describe("ring-interior double bond side", () => {
  // Regular hexagon centred on (100,100), radius 40, Kekulé doubles on 001-002 / 003-004 /
  // 005-006, plus a FAR exocyclic substituent on atom_001. The old substituent-mass heuristic
  // is dominated by the distant substituent and flips the 001-002 inner line OUTSIDE; the
  // ring-interior rule must keep it inside (toward the centroid) regardless.
  function benzeneWithFarSubstituent(): MoleculeObject {
    return moleculeObject({
      id: "benzene",
      structure: "c1ccccc1",
      atoms: [
        { id: "atom_001", element: "C", x: 140, y: 100, formalCharge: 0 },
        { id: "atom_002", element: "C", x: 120, y: 134.64, formalCharge: 0 },
        { id: "atom_003", element: "C", x: 80, y: 134.64, formalCharge: 0 },
        { id: "atom_004", element: "C", x: 60, y: 100, formalCharge: 0 },
        { id: "atom_005", element: "C", x: 80, y: 65.36, formalCharge: 0 },
        { id: "atom_006", element: "C", x: 120, y: 65.36, formalCharge: 0 },
        { id: "atom_007", element: "O", x: 300, y: 100, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_12", fromAtomId: "atom_001", toAtomId: "atom_002", order: "double" },
        { id: "bond_23", fromAtomId: "atom_002", toAtomId: "atom_003", order: "single" },
        { id: "bond_34", fromAtomId: "atom_003", toAtomId: "atom_004", order: "double" },
        { id: "bond_45", fromAtomId: "atom_004", toAtomId: "atom_005", order: "single" },
        { id: "bond_56", fromAtomId: "atom_005", toAtomId: "atom_006", order: "double" },
        { id: "bond_61", fromAtomId: "atom_006", toAtomId: "atom_001", order: "single" },
        { id: "bond_17", fromAtomId: "atom_001", toAtomId: "atom_007", order: "single" }
      ]
    });
  }

  // Given a ring double bond, which geometric side ("left" = +normal) faces the ring centroid.
  function interiorSideOf(molecule: MoleculeObject, bondId: string): "left" | "right" {
    const bond = molecule.bonds.find((candidate) => candidate.id === bondId)!;
    const from = molecule.atoms.find((atom) => atom.id === bond.fromAtomId)!;
    const to = molecule.atoms.find((atom) => atom.id === bond.toAtomId)!;
    const len = Math.hypot(to.x - from.x, to.y - from.y);
    const nx = -(to.y - from.y) / len;
    const ny = (to.x - from.x) / len;
    const centroid = { x: 100, y: 100 };
    const midX = (from.x + to.x) / 2;
    const midY = (from.y + to.y) / 2;
    return (centroid.x - midX) * nx + (centroid.y - midY) * ny >= 0 ? "left" : "right";
  }

  it("points every ring double bond's inner line toward the ring interior", () => {
    const molecule = benzeneWithFarSubstituent();
    const sides = ringInteriorDoubleBondSides(molecule);
    for (const bondId of ["bond_12", "bond_34", "bond_56"]) {
      expect(sides.get(bondId)).toBe(interiorSideOf(molecule, bondId));
    }
  });

  it("keeps the inner line inside even when a far exocyclic substituent would flip a neighbor-mass heuristic", () => {
    const molecule = benzeneWithFarSubstituent();
    // Sanity: the far substituent really does out-mass the ring neighbours for bond_12, i.e.
    // the OLD neighbor-sum would have chosen the opposite (outside) side.
    const bond = molecule.bonds.find((candidate) => candidate.id === "bond_12")!;
    const from = molecule.atoms.find((atom) => atom.id === bond.fromAtomId)!;
    const to = molecule.atoms.find((atom) => atom.id === bond.toAtomId)!;
    const len = Math.hypot(to.x - from.x, to.y - from.y);
    const nx = -(to.y - from.y) / len;
    const ny = (to.x - from.x) / len;
    const midX = (from.x + to.x) / 2;
    const midY = (from.y + to.y) / 2;
    const neighborIds = ["atom_006", "atom_003", "atom_007"]; // ring neighbours + substituent
    const neighborScore = neighborIds.reduce((sum, atomId) => {
      const atom = molecule.atoms.find((candidate) => candidate.id === atomId)!;
      return sum + (atom.x - midX) * nx + (atom.y - midY) * ny;
    }, 0);
    const neighborSide = neighborScore >= 0 ? "left" : "right";
    expect(neighborSide).not.toBe(interiorSideOf(molecule, "bond_12"));
    // The ring-interior rule ignores that and stays inside.
    expect(ringInteriorDoubleBondSides(molecule).get("bond_12")).toBe(interiorSideOf(molecule, "bond_12"));
  });

  it("does not assign a side to non-ring (chain) double bonds", () => {
    const molecule = moleculeObject({
      id: "acrolein",
      structure: "C=CC=O",
      atoms: [
        { id: "atom_001", element: "C", x: 100, y: 100, formalCharge: 0 },
        { id: "atom_002", element: "C", x: 140, y: 100, formalCharge: 0 },
        { id: "atom_003", element: "C", x: 180, y: 100, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_12", fromAtomId: "atom_001", toAtomId: "atom_002", order: "double" },
        { id: "bond_23", fromAtomId: "atom_002", toAtomId: "atom_003", order: "single" }
      ]
    });
    expect(ringInteriorDoubleBondSides(molecule).size).toBe(0);
  });

  it.each([false, true])("keeps a theta-graph offset into the omitted ring (longer third path: %s)", longerPath => {
    const points = {
      u: [0, 0], v: [0, 6], a1: [-3, 2], a2: [-3, 4], b1: [0, 2], b2: [0, 4], c1: [3, 2], c2: [3, 4],
      ...(longerPath ? { c3: [4, 3] } : {})
    };
    const paths = [["u", "a1", "a2", "v"], ["u", "b1", "b2", "v"],
      longerPath ? ["u", "c1", "c3", "c2", "v"] : ["u", "c1", "c2", "v"]];
    const molecule = moleculeObject({
      atoms: Object.entries(points).map(([id, [x, y]]) => ({ id, element: "C", x, y, formalCharge: 0 })),
      bonds: paths.flatMap(path => path.slice(1).map((toAtomId, i) => {
        const fromAtomId = path[i]!;
        const id = `${fromAtomId}-${toAtomId}`;
        return id === "b1-b2"
          ? { id, fromAtomId, toAtomId, order: "double", display: { doubleBondSide: "right", doubleBondSideSource: "imported" } }
          : { id, fromAtomId, toAtomId, order: "single" };
      }))
    });

    expect(ringInteriorDoubleBondSides(molecule).get("b1-b2")).toBe("left");
    expect(importedRingDoubleBondPlacements(molecule).interiorSides.get("b1-b2")).toBe("right");
    const bonds = reconcileRingDoubleBondSides(molecule, molecule, undefined, { repairStationaryOffsets: true });
    expect(bonds.find(bond => bond.id === "b1-b2")?.display)
      .toEqual({ doubleBondSide: "right", doubleBondSideSource: "imported" });
  });

  it("repairs an offset that faces a chorded perimeter and lies outside its owning ring", () => {
    const molecule = moleculeObject({
      atoms: [
        { id: "b1", element: "C", x: 0, y: 0, formalCharge: 0 },
        { id: "b2", element: "C", x: 0, y: 6, formalCharge: 0 },
        { id: "a", element: "C", x: -1, y: 3, formalCharge: 0 },
        { id: "c", element: "C", x: 4, y: 3, formalCharge: 0 }
      ],
      bonds: [
        { id: "b1-b2", fromAtomId: "b1", toAtomId: "b2", order: "double",
          display: { doubleBondSide: "right", doubleBondSideSource: "imported" } },
        { id: "b2-a", fromAtomId: "b2", toAtomId: "a", order: "single" },
        { id: "a-b1", fromAtomId: "a", toAtomId: "b1", order: "single" },
        { id: "a-c", fromAtomId: "a", toAtomId: "c", order: "single" },
        { id: "c-b1", fromAtomId: "c", toAtomId: "b1", order: "single" }
      ]
    });

    const [bond] = reconcileRingDoubleBondSides(molecule, molecule, undefined, { repairStationaryOffsets: true });
    expect(bond?.display?.doubleBondSide).toBe("left");
  });

  it("preserves the imported offset when a diamond chain exhausts the owning-ring search", () => {
    // Each diamond doubles the number of chordless paths between the double bond's endpoints.
    const count = 12;
    const atoms: MoleculeObject["atoms"] = Array.from({ length: count + 1 }, (_, i) => ({
      id: `join-${i}`, element: "C", x: 2 * i, y: 0, formalCharge: 0
    }));
    const bonds: MoleculeObject["bonds"] = [{
      id: "double", fromAtomId: "join-0", toAtomId: `join-${count}`, order: "double",
      display: { doubleBondSide: "right", doubleBondSideSource: "imported" }
    }];
    for (let i = 0; i < count; i++) {
      for (const y of [1, 2]) {
        const id = `branch-${i}-${y}`;
        atoms.push({ id, element: "C", x: 2 * i + 1, y, formalCharge: 0 });
        bonds.push(
          { id: `${id}-start`, fromAtomId: `join-${i}`, toAtomId: id, order: "single" },
          { id: `${id}-end`, fromAtomId: id, toAtomId: `join-${i + 1}`, order: "single" }
        );
      }
    }
    const molecule = moleculeObject({ atoms, bonds });

    expect(ringInteriorDoubleBondSides(molecule).get("double")).toBe("left");
    expect(reconcileRingDoubleBondSides(molecule, molecule, undefined, { repairStationaryOffsets: true })).toBe(bonds);
  });
});

describe("atom-label depth cueing", () => {
  it("averages only the defined incident bond weights", () => {
    expect(averageDefinedDepthWeights([0.2, 0.8])).toBeCloseTo(0.5);
    expect(averageDefinedDepthWeights([undefined, 0.6])).toBeCloseTo(0.6);
  });

  it("returns undefined when no incident bond is depth-cued (planar view)", () => {
    expect(averageDefinedDepthWeights([])).toBeUndefined();
    expect(averageDefinedDepthWeights([undefined, undefined])).toBeUndefined();
  });

  it("fades a far label toward grey and keeps a near label at its base colour", () => {
    // weight 0 = farthest → the fixed far-grey; weight 1 = nearest → unchanged base.
    expect(depthCuedLabelColor("#111111", 0)).toBe("#7d7d7d");
    expect(depthCuedLabelColor("#111111", 1)).toBe("#111111");
    // A mid-depth label sits between the two, still darker than the bond fog (150).
    const mid = depthCuedLabelColor("#111111", 0.5);
    expect(mid).not.toBe("#111111");
    expect(mid).not.toBe("#7d7d7d");
  });

  it("passes the colour through unchanged when there is no depth cue", () => {
    expect(depthCuedLabelColor("#b3261e", undefined)).toBe("#b3261e");
  });

  it("scales labels gently by depth (0.92 far … 1.08 near), no scale when uncued", () => {
    expect(depthCuedLabelScale(0)).toBeCloseTo(0.92);
    expect(depthCuedLabelScale(1)).toBeCloseTo(1.08);
    expect(depthCuedLabelScale(undefined)).toBe(1);
  });

  it("sizes the knockout halo from the label font size", () => {
    expect(atomLabelHaloWidthPx({ atomLabelFontSizePx: 15 } as never)).toBeCloseTo(4.5);
  });
});

describe("shared SVG export of arrow marker and shaft-mark visuals", () => {
  // These two visuals are planned by the art engine and drawn by the desktop canvas; the shared
  // export renderer must agree, or a scientific figure leaving the app disagrees with the drawing
  // the user reviewed on screen (AGENTS.md: exported arrows must match the canvas).
  function arrowGraphic(overrides: Partial<GraphicObject> = {}): GraphicObject {
    return {
      id: "art_arrow_export",
      type: "graphic",
      x: 120,
      y: 84,
      width: 132,
      height: 24,
      rotation: 0,
      style: {
        strokeColor: "#111111",
        strokeWidth: 2
      },
      graphicKind: "path",
      data: {
        artPathKind: "line"
      },
      ...overrides
    } satisfies GraphicObject;
  }

  function exportedElements(object: GraphicObject) {
    return planPageSvgRender(pageWithObjects([object])).fragments.flatMap(elementFragments);
  }

  it("exports a fishhook half-arrow as a single-sided barb, not the bar fallback", () => {
    const elements = exportedElements(arrowGraphic({
      data: {
        artPathKind: "line",
        artToolId: "fishhookArrow",
        markerEnd: { kind: "half-arrow", sizePx: 16 }
      }
    }));
    const marker = elements.find((fragment) => fragment.attrs["data-graphic-marker"] === "end");

    expect(marker).toBeDefined();
    // A bar fallback is a two-point open path with fill:none; the barb is a filled closed triangle.
    expect(marker?.attrs.fill).not.toBe("none");
    expect(String(marker?.attrs.d)).toContain("Z");
    expect(String(marker?.attrs.d).match(/L /g) ?? []).toHaveLength(2);
  });

  it("exports both equilibrium half-arrow heads as barbs", () => {
    const elements = exportedElements(arrowGraphic({
      data: {
        artPathKind: "line",
        artToolId: "equilibriumArrow",
        dualShaft: true,
        dualShaftGapPx: 7,
        markerStart: { kind: "half-arrow", sizePx: 14 },
        markerEnd: { kind: "half-arrow", sizePx: 14 }
      }
    }));
    const markers = elements.filter((fragment) => fragment.attrs["data-graphic-marker"] !== undefined);

    expect(markers).toHaveLength(2);
    for (const marker of markers) {
      expect(marker.attrs.fill).not.toBe("none");
      expect(String(marker.attrs.d)).toContain("Z");
    }
  });

  it("exports the no-reaction cross across the shaft", () => {
    const elements = exportedElements(arrowGraphic({
      data: {
        artPathKind: "line",
        artToolId: "noReactionArrow",
        shaftMark: "cross",
        markerEnd: { kind: "filled-arrow", sizePx: 16 }
      }
    }));
    const cross = elements.find((fragment) => fragment.attrs["data-graphic-shaft-mark"] === "cross");

    expect(cross).toBeDefined();
    // Two independent strokes (the ✗), stroked not filled.
    expect(String(cross?.attrs.d).match(/M /g) ?? []).toHaveLength(2);
    expect(cross?.attrs.fill).toBe("none");
    expect(cross?.attrs.stroke).toBe("#111111");
  });

  it("honours an explicit no-reaction cross size in the export", () => {
    const small = exportedElements(arrowGraphic({
      data: { artPathKind: "line", artToolId: "noReactionArrow", shaftMark: "cross", shaftMarkSizePx: 8 }
    })).find((fragment) => fragment.attrs["data-graphic-shaft-mark"] === "cross");
    const large = exportedElements(arrowGraphic({
      data: { artPathKind: "line", artToolId: "noReactionArrow", shaftMark: "cross", shaftMarkSizePx: 32 }
    })).find((fragment) => fragment.attrs["data-graphic-shaft-mark"] === "cross");

    const armLength = (fragment: typeof small) => {
      const numbers = String(fragment?.attrs.d).match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
      return Math.hypot(numbers[2] - numbers[0], numbers[3] - numbers[1]);
    };

    expect(armLength(small)).toBeCloseTo(8, 1);
    expect(armLength(large)).toBeCloseTo(32, 1);
  });
});

describe("implicit hydrogens and formal charge", () => {
  const atom = (element: string, formalCharge: number, id = "a1") => ({
    id, element, x: 0, y: 0, formalCharge
  });
  const bondTo = (id: string) => ({
    id: `b_${id}`, fromAtomId: "a1", toAtomId: id, order: "single" as const
  });

  it("renders literal (text-typed) atoms exactly as labeled — no auto-drawn hydrogens", () => {
    // labelLiteral is the per-atom mark the text tool leaves: the label means what it says,
    // whatever the document style does for drawn atoms.
    const literal = (element: string, formalCharge: number) => ({ ...atom(element, formalCharge), labelLiteral: true });
    expect(atomDisplayLabel(literal("O", 0), [bondTo("c1")], undefined, [])).toBe("O");
    expect(atomDisplayLabel(literal("N", 0), [], undefined, [])).toBe("N");
    expect(atomDisplayLabel(literal("C", 0), [], undefined, [])).toBe("C");
    expect(atomDisplayLabel(literal("N", 1), [bondTo("c1"), bondTo("c2"), bondTo("c3")], undefined, [])).toBe("N+");
  });

  it("counts implicit hydrogens against the CHARGED valence, not the neutral one", () => {
    // The drawn hydrogen count must follow the charge: counting against the neutral valence
    // invented hydrogens that are not there (an alkoxide drew as "OH-", a trisubstituted
    // carbocation as "CH+").

    // Alkoxide: one bond, no hydrogen.
    expect(atomDisplayLabel(atom("O", -1), [bondTo("c1")], undefined, [])).toBe("O-");
    // Neutral alcohol oxygen with one bond keeps its hydrogen.
    expect(atomDisplayLabel(atom("O", 0), [bondTo("c1")], undefined, [])).toBe("OH");

    // Carbocation with three bonds: no hydrogen.
    expect(atomDisplayLabel(atom("C", 1), [bondTo("c1"), bondTo("c2"), bondTo("c3")], undefined, [])).toBe("C+");
    // Carbanion also takes three bonds.
    expect(atomDisplayLabel(atom("C", -1), [bondTo("c1"), bondTo("c2"), bondTo("c3")], undefined, [])).toBe("C-");

    // Ammonium takes four bonds, so a fully substituted one has no hydrogen and is not
    // over-counted as hypervalent either.
    expect(atomDisplayLabel(atom("N", 1), [bondTo("c1"), bondTo("c2"), bondTo("c3"), bondTo("c4")], undefined, [])).toBe("N+");
    // Protonated amine: three bonds on N+ leaves one hydrogen.
    expect(atomDisplayLabel(atom("N", 1), [bondTo("c1"), bondTo("c2"), bondTo("c3")], undefined, [])).toBe("NH+");

    // A halide anion takes no bonds and no hydrogen.
    expect(atomDisplayLabel(atom("Cl", -1), [], undefined, [])).toBe("Cl-");
    // Naked drawn atoms follow the same fill: lone neutral chlorine reads as the hydride pair.
    expect(atomDisplayLabel(atom("Cl", 0), [], undefined, [])).toBe("ClH");
    expect(atomDisplayLabel(atom("C", 0), [], undefined, [])).toBe("CH4");
    // Charged naked atoms are deliberate ions and keep the charged-valence fill.
    expect(atomDisplayLabel(atom("O", 1), [], undefined, [])).toBe("OH3+");
  });
});
