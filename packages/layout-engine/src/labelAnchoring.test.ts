// A group label meets its bond at the atom it bonds to (docs/plans/PLANS.md, label anchoring): "OMe" with its
// O on the atom, drawn "MeO" with the bond on its right. Display only: the stored label is never
// touched. The stress cases below check, for each label and bond direction, what is drawn, which
// character sits on the atom, and where the bond stops against the label's box, against the old
// centred layout. (The numbers are in PR #97's body.)

import { describe, expect, it } from "vitest";
import {
  ChemDraftSyntheticStylePreset,
  createEmptyDocument,
  drawnLabelBondSide,
  nativeDrawingStyleFromObjectStyle,
  stylePresetToObjectStyle,
  type MoleculeAtom,
  type MoleculeObject
} from "@chemdraft/chem-core";

import {
  atomDisplayLabelPlacement,
  atomLabelBondMarginPx,
  atomLabelGlyphBounds,
  atomLabelInkBoxes,
  atomLabelLayout,
  atomLabelRunClipShapes,
  bandReachIntoClipShape,
  bondLineSegments,
  nativeGroupLabelDisplay,
  nonElementAtomLabelPlacement,
  planBondExtension,
  planMoleculeAtomLabels,
  planPageSvgRender,
  type AtomLabelLayoutRun,
  type AtomLabelPlan,
  type PageSvgElementFragment
} from "./index";
import { atomLabelGlyphBoxes, elementFragments } from "./testing";

describe("how a group label is drawn the way round its bond reads", () => {
  it.each([
    // [label, bond side, drawn text, anchor side, anchor length]
    ["OMe", "left", "OMe", "start", 1],
    ["OMe", "right", "MeO", "end", 1],
    ["MeO", "left", "OMe", "start", 1],
    ["CO2Me", "left", "CO2Me", "start", 1],
    ["CO2Me", "right", "MeO2C", "end", 1],
    ["COOMe", "right", "MeOOC", "end", 1],
    ["CO2H", "right", "HO2C", "end", 1],
    ["CF3", "right", "F3C", "end", 1],
    ["NHBoc", "left", "NHBoc", "start", 1],
    ["NHBoc", "right", "BocHN", "end", 1],
    ["NMe2", "right", "Me2N", "end", 1],
    ["CH2Ph", "right", "PhH2C", "end", 1],
    // A substituent that spells the atom it bonds by turns with the label, so that atom still
    // faces the head: "MeOH2C", never "OMeH2C".
    ["CH2OMe", "left", "CH2OMe", "start", 1],
    ["CH2OMe", "right", "MeOH2C", "end", 1],
    ["MeOH2C", "left", "CH2OMe", "start", 1],
    ["CH2CO2Me", "right", "MeO2CH2C", "end", 1],
    ["SiMe3", "left", "SiMe3", "start", 2],
    ["SiMe3", "right", "Me3Si", "end", 2],
    ["SCN", "left", "SCN", "start", 1],
    // No spelling of its own atom: the letter nearest the bond sits on the atom.
    ["Ph", "left", "Ph", "start", 1],
    ["Ph", "right", "Ph", "end", 1],
    ["TMS", "right", "TMS", "end", 1],
    // Its reversal would read as another group ("MeOC"), so it stays as typed.
    ["COMe", "right", "COMe", "end", 1]
  ] as const)("%s with its bond on the %s: drawn %s, %s %d on the atom", (label, side, text, anchorSide, length) => {
    expect(nativeGroupLabelDisplay(label, side)).toEqual({ text, anchor: { side: anchorSide, length } });
  });

  it.each([
    ["SCN", "right", "cyano with its bond on the right reads as a bare formula, and is never drawn CNS"],
    ["CH2CN", "right", "the same for a cyano composite"],
    ["Ome", "left", "unrecognised text is not a group"],
    ["CONH2", "left", "a bare formula is not a group"],
    ["CH2NMe2", "left", "two heavy atoms (NMe2 is no table abbreviation) are not one group"],
    ["CH2NMe2", "right", "the same with its bond on the right"]
  ] as const)("%s with its bond on the %s keeps the centred layout: %s", (label, side, _why) => {
    expect(nativeGroupLabelDisplay(label, side)).toBeUndefined();
  });
});

describe("a group label on a ring vertex points out of the ring", () => {
  const style = { ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset), source: "chemdraft-native-drawing" as const };
  const radius = 30;
  /** A hexagon, "vertical-sided" (a vertex at the top) or "flat-topped", with `label` on vertex `at`. */
  function ring(orientation: "vertical-sided" | "flat-topped", at: number, label: string, literal = true): MoleculeObject {
    const start = orientation === "vertical-sided" ? -90 : 0;
    const atoms: MoleculeAtom[] = Array.from({ length: 6 }, (_, index) => {
      const angle = ((start + 60 * index) * Math.PI) / 180;
      return {
        id: `v${index}`, element: index === at ? label : "C",
        x: 300 + radius * Math.cos(angle), y: 300 + radius * Math.sin(angle), formalCharge: 0,
        ...(index === at && literal ? { labelLiteral: true } : {})
      };
    });
    return {
      id: "ring", type: "molecule", x: 260, y: 260, width: 80, height: 80, rotation: 0, style,
      structureFormat: "smiles", structure: "", superatoms: [], rGroups: [], atoms,
      bonds: atoms.map((atom, index) => ({ id: `b${index}`, fromAtomId: atom.id, toAtomId: atoms[(index + 1) % 6]!.id, order: "single" as const }))
    };
  }
  const planAt = (molecule: MoleculeObject, at: number) =>
    planMoleculeAtomLabels(molecule).find((plan) => plan.atom.id === `v${at}`)!;

  it.each([[0, "OMe", "start"], [3, "MeO", "end"]] as const)(
    "an OMe substituent grown from cyclohexane vertex %d draws %s with its O on the attachment",
    (at, text, anchorSide) => {
      const original = ring("flat-topped", at, "C", false);
      const source = original.atoms[at]!;
      const drawingStyle = nativeDrawingStyleFromObjectStyle(original.style);
      const extension = planBondExtension({ atoms: original.atoms, bonds: original.bonds,
        clickPoint: source, preferredAtomId: source.id, bondLength: drawingStyle.bondLengthPx,
        hitRadius: 8, targetBondAngleDegrees: drawingStyle.chainAngleDegrees,
        pageBounds: { x: 0, y: 0, width: 792, height: 612 } });
      expect(extension).toBeDefined();
      const direction = at === 0 ? 1 : -1;
      const substituent: MoleculeAtom = { id: "OMe", element: "OMe", labelLiteral: true,
        formalCharge: 0, ...extension!.newAtomPoint };
      expect((substituent.x - source.x) * direction).toBeGreaterThan(0);
      const molecule: MoleculeObject = { ...original,
        atoms: [...original.atoms, substituent],
        bonds: [...original.bonds, { id: "attachment", fromAtomId: source.id, toAtomId: substituent.id, order: "single" }] };
      const plan = planMoleculeAtomLabels(molecule).find(candidate => candidate.atom.id === substituent.id)!;
      expect(molecule.atoms.slice(0, 6)).toEqual(original.atoms);
      expect(molecule.bonds.slice(0, 6)).toEqual(original.bonds);
      expect(plan.atom).toBe(substituent);
      expect(plan.label).toBe(text);
      expect(plan.labelAnchor).toEqual({ side: anchorSide, length: 1 });
      expect(plan.anchor).toEqual({ x: substituent.x, y: substituent.y });
      const run = plan.layout.runs[0]!;
      expect(run.text).toBe(text);
      expect(run.textAnchor).toBe(anchorSide);
      const glyph = drawingStyle.atomLabelFontSizePx * 0.62;
      const oxygenLeft = anchorSide === "start" ? run.x : run.x - glyph;
      expect(oxygenLeft).toBeLessThanOrEqual(0);
      expect(oxygenLeft + glyph).toBeGreaterThanOrEqual(0);
      const box = plan.layout.bounds;
      expect(at === 0 ? box.x + box.width : -box.x).toBeGreaterThan(glyph * 2);
      const line = planPageSvgRender({ ...createEmptyDocument().pages[0]!, objects: [molecule] })
        .fragments.flatMap(elementFragments)
        .find(fragment => String(fragment.attrs.class).includes("native-bond-line") && fragment.attrs["data-bond-id"] === "attachment")!;
      const endX = Number(line.attrs.x2);
      expect((substituent.x - endX) * direction).toBeGreaterThanOrEqual(glyph / 2);
      expect((endX - source.x) * direction).toBeGreaterThan(0);
    }
  );

  // The side each vertex's bonds pull to; "tie" for the top and bottom of a vertical-sided ring.
  const sides = {
    "vertical-sided": ["tie", "left", "left", "tie", "right", "right"],
    "flat-topped": ["left", "left", "right", "right", "right", "left"]
  } as const;
  const drawnFor = (label: "OMe" | "NMe", side: "left" | "right" | "tie") =>
    side === "right" ? { text: label === "OMe" ? "MeO" : "MeN", anchor: "end" } : { text: label, anchor: "start" };

  it.each((["vertical-sided", "flat-topped"] as const).flatMap((orientation) =>
    (["OMe", "NMe"] as const).flatMap((label) => [0, 1, 2, 3, 4, 5].map((at) => [label, at, orientation] as const))
  ))("%s on vertex %d of a %s ring", (label, at, orientation) => {
    const molecule = ring(orientation, at, label);
    const plan = planAt(molecule, at);
    const expected = drawnFor(label, sides[orientation][at]!);
    expect({ text: plan.label, anchor: plan.labelAnchor?.side }).toEqual(expected);
    // Display only: the planned atom is the stored one, with no recorded side added.
    expect(plan.atom).toBe(molecule.atoms[at]);
    expect(plan.atom.labelBondSide).toBeUndefined();
  });

  it("keeps a label as typed where its bonds pull neither way (the top of a vertical-sided ring)", () => {
    expect({ text: planAt(ring("vertical-sided", 0, "MeO"), 0).label, anchor: planAt(ring("vertical-sided", 0, "MeO"), 0).labelAnchor?.side })
      .toEqual({ text: "MeO", anchor: "end" });
    expect({ text: planAt(ring("vertical-sided", 3, "OMe"), 3).label, anchor: planAt(ring("vertical-sided", 3, "OMe"), 3).labelAnchor?.side })
      .toEqual({ text: "OMe", anchor: "start" });
  });

  it("leaves element labels as they were: a typed NH, and a ring N drawn with its H", () => {
    // Vertex 5 of a vertical-sided ring pulls right, which would turn a group label.
    const typed = planAt(ring("vertical-sided", 5, "NH"), 5);
    expect({ label: typed.label, anchor: typed.labelAnchor }).toEqual({ label: "NH", anchor: undefined });
    const element = planAt(ring("vertical-sided", 5, "N", false), 5);
    expect({ label: element.label, anchor: element.labelAnchor }).toEqual({ label: "NH", anchor: undefined });
  });

  it.each([0, 30, 60, 89.99, 90, 90.01, 120, 180, 240, 270, 300, 330])(
    "a one-bond label keeps chem-core's side test exactly: bond at %d°",
    (degrees) => {
      const radians = (degrees * Math.PI) / 180;
      const atom: MoleculeAtom = { id: "L", element: "OMe", x: 300, y: 300, formalCharge: 0, labelLiteral: true };
      const neighbour: MoleculeAtom = { id: "c", element: "C", x: 300 + 30 * Math.cos(radians), y: 300 - 30 * Math.sin(radians), formalCharge: 0 };
      const molecule: MoleculeObject = {
        id: "one", type: "molecule", x: 260, y: 260, width: 80, height: 80, rotation: 0, style,
        structureFormat: "smiles", structure: "", superatoms: [], rGroups: [], atoms: [atom, neighbour],
        bonds: [{ id: "b", fromAtomId: "L", toAtomId: "c", order: "single" }]
      };
      const plan = planMoleculeAtomLabels(molecule).find((candidate) => candidate.atom.id === "L")!;
      expect(plan.labelAnchor?.side).toBe(drawnLabelBondSide(atom, [neighbour]) === "right" ? "end" : "start");
    }
  );
});

describe("label anchoring stress: OMe, CO2Me, NHBoc, Ph and TMS at four bond directions", () => {
  const style = { ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset), source: "chemdraft-native-drawing" as const };
  const drawingStyle = nativeDrawingStyleFromObjectStyle(style);
  const bondLength = 40;
  const directions = {
    left: { x: -1, y: 0 },
    right: { x: 1, y: 0 },
    up: { x: 0, y: -1 },
    down: { x: 0, y: 1 }
  } as const;

  /** The label on L, bonded to a carbon chain that runs off in `direction`. */
  function labelled(label: string, direction: { x: number; y: number }): MoleculeObject {
    const at = (steps: number): Pick<MoleculeAtom, "x" | "y"> => ({ x: 300 + direction.x * bondLength * steps, y: 300 + direction.y * bondLength * steps });
    return {
      id: "mol", type: "molecule", x: 200, y: 200, width: 200, height: 200, rotation: 0, style,
      structureFormat: "smiles", structure: "", superatoms: [], rGroups: [],
      atoms: [
        { id: "L", element: label, ...at(0), formalCharge: 0, labelLiteral: true },
        { id: "c1", element: "C", ...at(1), formalCharge: 0 },
        { id: "c2", element: "C", ...at(2), formalCharge: 0 }
      ],
      bonds: [
        { id: "b1", fromAtomId: "L", toAtomId: "c1", order: "single" },
        { id: "b2", fromAtomId: "c1", toAtomId: "c2", order: "single" }
      ]
    };
  }

  /** How far along `direction` from the atom a box (relative to the atom) reaches. */
  function boxReach(box: { x: number; y: number; width: number; height: number }, direction: { x: number; y: number }): number {
    const along = (low: number, high: number, d: number) => d > 0.0001 ? high / d : d < -0.0001 ? low / d : Number.POSITIVE_INFINITY;
    return Math.min(along(box.x, box.x + box.width, direction.x), along(box.y, box.y + box.height, direction.y));
  }

  it.each(
    ["OMe", "CO2Me", "NHBoc", "Ph", "TMS"].flatMap((label) =>
      (Object.keys(directions) as (keyof typeof directions)[]).map((direction) => [label, direction] as const))
  )("%s with its bond going %s", (label, directionName) => {
    const direction = directions[directionName];
    const molecule = labelled(label, direction);
    const plan = planMoleculeAtomLabels(molecule).find((candidate) => candidate.atom.id === "L")!;
    // Display only: the planned atom is the stored one, label and all.
    expect(plan.atom).toBe(molecule.atoms[0]);
    expect(plan.atom.element).toBe(label);

    const bondLine = planPageSvgRender({ ...createEmptyDocument({ now: "2026-10-10T00:00:00.000Z" }).pages[0]!, objects: [molecule] })
      .fragments.flatMap(elementFragments)
      .find((fragment) => String(fragment.attrs.class).includes("native-bond-line") && fragment.attrs["data-bond-id"] === "b1")!;
    const ends = [
      { x: Number(bondLine.attrs.x1), y: Number(bondLine.attrs.y1) },
      { x: Number(bondLine.attrs.x2), y: Number(bondLine.attrs.y2) }
    ];
    const bondEnd = Math.min(...ends.map((end) => Math.hypot(end.x - 300, end.y - 300)));
    // The bond stops one margin past the ink of the glyphs it leaves from (each glyph's own ink,
    // `atomLabelRunClipShapes`, #655 b), not at the padded label box or the run's advance box, and never runs
    // into any glyph's ink. The margin is at most 0.2 em of the label (`atomLabelBondMarginPx`): 3 units here,
    // not the default style's 6. A glyph's rounded corner may hold the end a hair further out than the margin.
    const inkBoxes = atomLabelInkBoxes(plan).map((ink) => ({ ...ink, x: plan.anchorOffset.x + ink.x, y: plan.anchorOffset.y + ink.y }));
    const anchorRunIndex = plan.labelAnchor?.side === "end"
      ? plan.layout.runs.map((run) => run.script).lastIndexOf("normal")
      : 0;
    const halfStroke = drawingStyle.bondStrokeWidthPx / 2;
    const anchorInkReach = Math.max(...atomLabelRunClipShapes([plan.layout.runs[anchorRunIndex]!], plan.drawingStyle)!
      .map((shape) => bandReachIntoClipShape({ ...shape, box: { ...shape.box, x: plan.anchorOffset.x + shape.box.x, y: plan.anchorOffset.y + shape.box.y } },
        direction, -halfStroke, halfStroke)));
    expect(anchorInkReach).toBeLessThanOrEqual(boxReach(inkBoxes[anchorRunIndex]!, direction) + 1e-9);
    const margin = atomLabelBondMarginPx(drawingStyle, plan.drawingStyle);
    expect(margin).toBeCloseTo(0.2 * drawingStyle.atomLabelFontSizePx, 9);
    expect(bondEnd).toBeGreaterThanOrEqual(anchorInkReach + margin - 1e-3);
    expect(bondEnd).toBeLessThanOrEqual(anchorInkReach + margin + 0.05);
    for (const ink of inkBoxes) {
      // Distance from the drawn centre line (the atom's ray past bondEnd) to the box, less the half stroke.
      const nearest = Array.from({ length: 201 }, (_, step) => bondEnd + (step / 200) * (bondLength - bondEnd)).map((t) => {
        const point = { x: direction.x * t, y: direction.y * t };
        return Math.hypot(Math.max(ink.x - point.x, 0, point.x - ink.x - ink.width), Math.max(ink.y - point.y, 0, point.y - ink.y - ink.height));
      });
      expect(Math.min(...nearest) - halfStroke).toBeGreaterThan(0);
    }

    // The character on the atom spans x = 0: the O of OMe, the C of CO2Me, the N of NHBoc, and the
    // bond-end letter of Ph and TMS. (The centred layout put the middle of the whole label there.)
    const fontSize = drawingStyle.atomLabelFontSizePx;
    const glyph = fontSize * 0.62;
    const anchorSide = plan.labelAnchor?.side;
    expect(anchorSide).toBe(directionName === "right" ? "end" : "start");
    const anchorRun = anchorSide === "end" ? plan.layout.runs.filter((run) => run.script === "normal").at(-1)! : plan.layout.runs[0]!;
    const glyphLeft = anchorRun.textAnchor === "end"
      ? anchorRun.x - glyph
      : anchorRun.textAnchor === "middle" ? anchorRun.x - (anchorRun.text.length * glyph) / 2 : anchorRun.x;
    expect(glyphLeft).toBeLessThanOrEqual(0);
    expect(glyphLeft + glyph).toBeGreaterThanOrEqual(0);

    // And the bond reaches the label at least as far as the centred label would let it, both kept a
    // margin from their ink: much farther along a horizontal bond (CO2Me with its bond on the right),
    // no less far up or down. (The centred layout's padded box is at least as far out as its ink.)
    const centredReach = boxReach(atomLabelLayout(label, drawingStyle).bounds, direction);
    expect(bondEnd).toBeLessThanOrEqual(centredReach + drawingStyle.bondMarginWidthPx + 0.001);
  });
});

describe("a cyano label recorded with its bond on the left, drawn with it on the right", () => {
  it.each([
    // [label, drawn text]: the C (or the head carrying it) meets the bond at the label's right end.
    ["CN", "NC"],
    ["SCN", "NCS"],
    ["OCN", "NCO"]
  ] as const)("%s is drawn %s, its attachment on the atom", (label, text) => {
    expect(nativeGroupLabelDisplay(label, "right", "left")).toEqual({ text, anchor: { side: "end", length: 1 } });
  });

  it.each(["CH2CN", "NMeCN"])("%s has no unambiguous turned text, so it is not drawn as a group", label => {
    expect(nativeGroupLabelDisplay(label, "right", "left")).toBeUndefined();
  });

  it("reads with the drawn side when no reading side is given, as before", () => {
    expect(nativeGroupLabelDisplay("CN", "right")).toBeUndefined();
    expect(nativeGroupLabelDisplay("CN", "left", "left")).toEqual({ text: "CN", anchor: { side: "start", length: 1 } });
  });

  const atoms = (record?: MoleculeAtom["labelBondSide"]): MoleculeAtom[] => [
    { id: "label", element: "CN", x: 0, y: 0, formalCharge: 0, labelLiteral: true, ...(record ? { labelBondSide: record } : {}) },
    { id: "ring", element: "C", x: 30, y: 0, formalCharge: 0 }
  ];
  const bonds = [{ id: "b", fromAtomId: "ring", toAtomId: "label", order: "single" as const }];

  it("draws a recorded-left CN whose bond lies on its right as NC", () => {
    const molecule = atoms({ side: "left", atomId: "ring" });
    expect(atomDisplayLabelPlacement(molecule[0]!, bonds, undefined, molecule)).toEqual({
      label: "NC", anchor: { side: "end", length: 1 }
    });
  });

  it("ignores a record for another atom and reads the drawn side, as the chemistry does", () => {
    const molecule = atoms({ side: "left", atomId: "elsewhere" });
    expect(atomDisplayLabelPlacement(molecule[0]!, bonds, undefined, molecule)).toEqual({ label: "CN" });
  });
});

// A typed NH3+ on the left end of a bond used to keep the centred "NH3+" layout: N on the atom with
// H3 and the plus running out along the bond, and the bond clipped against the whole box, so a stub
// of bond showed between the 3 and the plus. Owner decision 2026-11-30 (Q:nh3plus-left-end-overlaps-
// bond): draw it H3N+ with N on the atom and the sign clear of the bond start. Display only, and only
// for this terminal ammonium; the general charge-suffix rule (Q:charge-sign-on-bond-path) stays open.
describe("a terminal NH3+ draws N on its atom with its plus clear of the bond", () => {
  const style = { ...stylePresetToObjectStyle(ChemDraftSyntheticStylePreset), source: "chemdraft-native-drawing" as const };
  const drawingStyle = nativeDrawingStyleFromObjectStyle(style);
  const bondLength = 22;
  type Point = { x: number; y: number };
  type Box = { x: number; y: number; width: number; height: number };
  type Form = { element: string; formalCharge: number };
  // The two stored forms: the literal text with no charge, and the literal body with the real charge.
  const forms: readonly (readonly [string, Form])[] = [
    ["the stored literal NH3+ (charge 0)", { element: "NH3+", formalCharge: 0 }],
    ["the literal NH3 with formal charge +1", { element: "NH3", formalCharge: 1 }]
  ];

  /** The label atom L at (300, 300), bonded to one carbon `bondLength` away at `degrees` (0 = right, 90 = up). */
  function ammonium(form: Form, degrees: number, options: {
    bold?: boolean;
    atom?: Partial<MoleculeAtom>;
    order?: "single" | "double" | "triple";
    style?: Partial<MoleculeObject["style"]>;
  } = {}): MoleculeObject {
    const radians = (degrees * Math.PI) / 180;
    return {
      id: "mol", type: "molecule", x: 250, y: 250, width: 100, height: 100, rotation: 0, style: { ...style, ...options.style },
      structureFormat: "smiles", structure: "", superatoms: [], rGroups: [],
      atoms: [
        { id: "L", element: form.element, x: 300, y: 300, formalCharge: form.formalCharge, labelLiteral: true, ...options.atom },
        { id: "c1", element: "C", x: 300 + bondLength * Math.cos(radians), y: 300 - bondLength * Math.sin(radians), formalCharge: 0 }
      ],
      bonds: [{ id: "b1", fromAtomId: "L", toAtomId: "c1", order: options.order ?? "single", ...(options.bold ? { display: { bondStyle: "bold" as const } } : {}) }]
    };
  }

  function rendered(molecule: MoleculeObject): { plan: AtomLabelPlan; bondInk: PageSvgElementFragment[] } {
    const fragments = planPageSvgRender({ ...createEmptyDocument({ now: "2026-11-30T00:00:00.000Z" }).pages[0]!, objects: [molecule] })
      .fragments.flatMap(elementFragments);
    return {
      plan: planMoleculeAtomLabels(molecule).find((candidate) => candidate.atom.id === "L")!,
      bondInk: fragments.filter((fragment) => String(fragment.attrs.class).includes("native-bond-line") && fragment.attrs["data-bond-id"] === "b1")
    };
  }

  /** A run's glyph ink box on the page (`atomLabelGlyphBounds`, Helvetica/Arial metrics). */
  const glyphBox = (plan: AtomLabelPlan, run: AtomLabelLayoutRun): Box => {
    const box = atomLabelGlyphBounds({ ...plan, layout: { ...plan.layout, runs: [run] } });
    return { ...box, x: plan.anchor.x + box.x, y: plan.anchor.y + box.y };
  };
  const corners = (box: Box): Point[] => [
    { x: box.x, y: box.y }, { x: box.x + box.width, y: box.y },
    { x: box.x + box.width, y: box.y + box.height }, { x: box.x, y: box.y + box.height }
  ];
  const pointSegmentDistance = (p: Point, a: Point, b: Point): number => {
    const dx = b.x - a.x, dy = b.y - a.y, squared = dx * dx + dy * dy;
    const t = squared === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / squared));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  };
  const turn = (p: Point, q: Point, r: Point) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  const segmentDistance = (a: Point, b: Point, c: Point, d: Point): number =>
    turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0
      ? 0
      : Math.min(pointSegmentDistance(a, c, d), pointSegmentDistance(b, c, d), pointSegmentDistance(c, a, b), pointSegmentDistance(d, a, b));
  const inside = (p: Point, polygon: readonly Point[]): boolean => polygon.length > 2 && polygon.every((vertex, index) => {
    const next = polygon[(index + 1) % polygon.length]!;
    return turn(vertex, next, p) >= 0;
  }) || polygon.length > 2 && polygon.every((vertex, index) => turn(vertex, polygon[(index + 1) % polygon.length]!, p) <= 0);
  const polygonDistance = (a: readonly Point[], b: readonly Point[]): number => {
    if (a.some((p) => inside(p, b)) || b.some((p) => inside(p, a))) return 0;
    const edges = (polygon: readonly Point[]) => polygon.map((p, index) => [p, polygon[(index + 1) % polygon.length]!] as const);
    return Math.min(...edges(a).flatMap(([p, q]) => edges(b).map(([r, s]) => segmentDistance(p, q, r, s))));
  };
  /** How far a glyph box is from the bond's rendered ink: a stroked line, or a bold band's polygon. */
  const inkDistance = (ink: PageSvgElementFragment, box: Box): number => {
    if (ink.tag === "line") {
      const from = { x: Number(ink.attrs.x1), y: Number(ink.attrs.y1) };
      const to = { x: Number(ink.attrs.x2), y: Number(ink.attrs.y2) };
      return polygonDistance(corners(box), [from, to]) - Number(ink.attrs["stroke-width"]) / 2;
    }
    expect(ink.tag).toBe("polygon");
    const points = String(ink.attrs.points).trim().split(/\s+/).map((pair) => {
      const [x, y] = pair.split(",").map(Number);
      return { x: x!, y: y! };
    });
    return polygonDistance(corners(box), points);
  };
  /** Where the bond starts at L, given L's label and layout (`bondLineSegments`, as the renderer calls it). */
  const bondStart = (molecule: MoleculeObject, label: string, layout: AtomLabelPlan["layout"]): Point => {
    const [segment] = bondLineSegments(molecule.atoms[0]!, molecule.atoms[1]!, molecule, molecule.bonds[0]!, drawingStyle,
      label, undefined, drawingStyle, undefined, undefined, layout, undefined);
    return { x: segment!.x1, y: segment!.y1 };
  };

  const rightward = [
    ["horizontal", 0, false],
    ["upper right", 30, false],
    ["steep upper right", 60, false],
    ["lower right", -30, false],
    ["bold horizontal", 0, true],
    ["bold upper right", 30, true]
  ] as const;

  it.each(forms.flatMap(([name, form]) => rightward.map(([bondName, degrees, bold]) => [name, bondName, form, degrees, bold] as const)))(
    "%s on the left end of a %s single bond draws H3N+, N on the atom, the plus clear of the bond",
    (_name, _bondName, form, degrees, bold) => {
      const molecule = ammonium(form, degrees, { bold });
      const before = structuredClone(molecule);
      const { plan, bondInk } = rendered(molecule);

      expect(plan.label).toBe("H3N+");
      expect(plan.labelAnchor).toMatchObject({ side: "end", length: 1 });
      expect(plan.anchor).toEqual({ x: 300, y: 300 });
      expect(plan.layout.runs.map((run) => run.text)).toEqual(["H", "3", "N", "+"]);
      const [hydrogen, count, nitrogen, plus] = plan.layout.runs.map((run) => glyphBox(plan, run)) as [Box, Box, Box, Box];
      // N is centred on the atom; H3 reads before it, on the side away from the bond.
      expect(nitrogen.x + nitrogen.width / 2).toBeCloseTo(300, 6);
      expect(hydrogen.x + hydrogen.width).toBeLessThanOrEqual(count.x + 1e-6);
      expect(count.x + count.width).toBeLessThanOrEqual(nitrogen.x + 1e-6);
      // The sign is raised: its ink ends at the bond's start on the atom or above. Since #655 b the sign is drawn at
      // 0.75 em with its baseline 0.36 em above the label's, so the glyph-extent box (whose 0.03 em descent is
      // Courier's; an Arial or Helvetica "+" sits on its baseline) ends 0.0125 em below the atom's line.
      expect(plus.y + plus.height).toBeLessThan(300 + 0.02 * plan.drawingStyle.atomLabelFontSizePx);

      // No bond ink between the 3 and the plus, or through any glyph: the plus clears the drawn bond.
      expect(bondInk.length).toBeGreaterThan(0);
      for (const ink of bondInk) {
        expect(inkDistance(ink, plus), "plus to bond ink").toBeGreaterThanOrEqual(0.5);
        for (const glyph of [hydrogen, count, nitrogen]) {
          expect(inkDistance(ink, glyph), "glyph to bond ink").toBeGreaterThan(0);
        }
      }

      // The plus no longer shortens the bond: it starts where the same body without the sign has it,
      // laid out with the same N anchor, style and bond direction.
      const reference = atomLabelLayout("H3N", plan.drawingStyle, plan.labelAnchor);
      const expected = bondStart(molecule, "H3N", reference);
      const actual = bondStart(molecule, plan.label, plan.layout);
      expect(actual.x).toBeCloseTo(expected.x, 6);
      expect(actual.y).toBeCloseTo(expected.y, 6);
      if (!bold) {
        expect(Number(bondInk[0]!.attrs.x1)).toBeCloseTo(expected.x, 6);
        expect(Number(bondInk[0]!.attrs.y1)).toBeCloseTo(expected.y, 6);
      }

      // Display only: the stored atom, its text and charge, and the molecule are untouched.
      expect(molecule).toEqual(before);
      expect(plan.atom).toBe(molecule.atoms[0]);
      expect(plan.atom.element).toBe(form.element);
      expect(plan.atom.formalCharge).toBe(form.formalCharge);
    }
  );

  // Round 2 of F-marks-03: the sign must clear every stroke the bond actually draws, not a band as
  // wide as a default bold bond along its centre line. A double bond draws two strokes, a triple
  // three, and a bold bond its own resolved width (here a per-bond 9 px).
  const strokeCases: readonly (readonly [string, Parameters<typeof ammonium>[2] & {}])[] = [
    ["double", { order: "double" }],
    ["triple", { order: "triple" }],
    ["bold single with a 9 px per-bond width", { bold: true, style: { bondBoldWidths: { b1: 9 } } }]
  ];
  it.each(forms.flatMap(([name, form]) => strokeCases.map(([bondName, options]) => [name, bondName, form, options] as const)))(
    "%s on the left end of a horizontal %s bond keeps its plus clear of every bond stroke",
    (_name, _bondName, form, options) => {
      const molecule = ammonium(form, 0, options);
      const before = structuredClone(molecule);
      const { plan, bondInk } = rendered(molecule);
      expect(plan.label).toBe("H3N+");
      expect(plan.anchor).toEqual({ x: 300, y: 300 });
      const [hydrogen, count, nitrogen, plus] = plan.layout.runs.map((run) => glyphBox(plan, run)) as [Box, Box, Box, Box];
      expect(nitrogen.x + nitrogen.width / 2).toBeCloseTo(300, 6);
      expect(bondInk.length).toBe(options.order === "triple" ? 3 : options.order === "double" ? 2 : 1);
      for (const ink of bondInk) {
        expect(inkDistance(ink, plus), `plus to ${String(ink.attrs["data-bond-segment"])} bond ink`).toBeGreaterThanOrEqual(0.5);
        for (const glyph of [hydrogen, count, nitrogen]) expect(inkDistance(ink, glyph), "glyph to bond ink").toBeGreaterThan(0);
      }
      // The plan's box encloses the moved sign, for selection and measurement.
      const bounds = { ...plan.layout.bounds, x: plan.anchor.x + plan.layout.bounds.x, y: plan.anchor.y + plan.layout.bounds.y };
      expect(plus.x).toBeGreaterThanOrEqual(bounds.x - 1e-6);
      expect(plus.y).toBeGreaterThanOrEqual(bounds.y - 1e-6);
      expect(plus.x + plus.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1e-6);
      expect(molecule).toEqual(before);
      expect(plan.atom.formalCharge).toBe(form.formalCharge);
    }
  );

  // Review follow-ups on PR #540. A label with a background the user set draws a halo that knocks the
  // bond out half its stroke width beyond the glyph, so its plus keeps that much more than the bare gap
  // from every stroke's ink. A label without one (the default) draws no halo, and its plus keeps only
  // the bare gap (0.06 em), sitting closer to the bond than a halo would have pushed it.
  it.each(forms.flatMap(([name, form]) => ([4, 6] as const).map((width) => [name, width, form] as const)))(
    "%s keeps its plus half a halo width clear of a horizontal %s px bond's ink only when it draws a halo",
    (_name, width, form) => {
      const bare = rendered(ammonium(form, 0, { style: { bondStrokeWidthPx: width } }));
      const bareGap = inkDistance(bare.bondInk[0]!, glyphBox(bare.plan, bare.plan.layout.runs.at(-1)!));
      expect(bare.bondInk).toHaveLength(1);
      expect(bare.plan.backgroundVisible).toBe(false);
      expect(bareGap).toBeGreaterThanOrEqual(bare.plan.drawingStyle.atomLabelFontSizePx * 0.06 - 1e-6);

      const { plan, bondInk } = rendered(ammonium(form, 0, {
        style: { bondStrokeWidthPx: width, atomLabelBackgroundColors: { L: "#fff0c2" } }
      }));
      const plus = glyphBox(plan, plan.layout.runs[plan.layout.runs.length - 1]!);
      expect(bondInk).toHaveLength(1);
      expect(plan.backgroundVisible).toBe(true);
      const halo = plan.drawingStyle.atomLabelFontSizePx * 0.3;
      expect(inkDistance(bondInk[0]!, plus)).toBeGreaterThanOrEqual(halo / 2 - 1e-6);
      expect(bareGap).toBeLessThan(halo / 2);
    }
  );

  // A wedge widening toward the ammonium is far wider there than the default bold band the sign cleared.
  // The molecule's own wedge width is used: a 120 px bond outside a preset draws a 24%-of-bond base.
  it.each(forms.map(([name, form]) => [name, form] as const))(
    "%s keeps its plus clear of a wedge widening toward it at the wedge's drawn width",
    (_name, form) => {
      const long = 120;
      const base = ammonium(form, 0, { style: { stylePresetId: "custom-wedge-test", bondLengthPx: long } });
      const molecule: MoleculeObject = {
        ...base,
        atoms: [base.atoms[0]!, { ...base.atoms[1]!, x: 300 + long }],
        // From the carbon to the ammonium: the narrow end at the carbon, the wide end at the label.
        bonds: [{ id: "b1", fromAtomId: "c1", toAtomId: "L", order: "single", display: { bondStyle: "wedge" } }]
      };
      const fragments = planPageSvgRender({ ...createEmptyDocument({ now: "2026-12-10T00:00:00.000Z" }).pages[0]!, objects: [molecule] })
        .fragments.flatMap(elementFragments);
      const wedge = fragments.find((fragment) => fragment.tag === "polygon" && fragment.attrs["data-bond-id"] === "b1")!;
      const plan = planMoleculeAtomLabels(molecule).find((candidate) => candidate.atom.id === "L")!;
      expect(plan.label).toBe("H3N+");
      const plus = glyphBox(plan, plan.layout.runs[plan.layout.runs.length - 1]!);
      // Sanity: the wedge really is wide at the label, far past the default 4.8 px clearance.
      const ys = String(wedge.attrs.points).trim().split(/\s+/).map((pair) => Number(pair.split(",")[1]));
      expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(20);
      expect(inkDistance(wedge, plus), "plus to wedge ink").toBeGreaterThanOrEqual(0.5);
    }
  );

  it.each(forms.flatMap(([name, form]) => ([["horizontal", 180], ["upper left", 150]] as const).map(([bondName, degrees]) => [name, bondName, form, degrees] as const)))(
    "%s on the right end of a %s bond keeps NH3+ with N on the atom and H3 outside",
    (_name, _bondName, form, degrees) => {
      const molecule = ammonium(form, degrees);
      const before = structuredClone(molecule);
      const { plan, bondInk } = rendered(molecule);
      expect(plan.label).toBe("NH3+");
      expect(plan.labelAnchor).toEqual({ side: "start", length: 1 });
      // One ordinary single bond draws exactly one ink segment: a dropped bond must fail, not skip the loop.
      expect(bondInk).toHaveLength(1);
      expect(plan.layout.runs.map((run) => run.text)).toEqual(["NH", "3", "+"]);
      // N leads its run ("NH"), drawn from the atom outward: glyph by glyph, N, H and 3 read left to right.
      const [nitrogenGlyph, hydrogenGlyph, countGlyph, plusGlyph] = atomLabelGlyphBoxes(plan.layout.runs, plan.drawingStyle);
      expect([nitrogenGlyph, hydrogenGlyph, countGlyph, plusGlyph].map((glyph) => glyph!.text)).toEqual(["N", "H", "3", "+"]);
      expect(plan.anchor.x + (nitrogenGlyph!.left + nitrogenGlyph!.right) / 2).toBeCloseTo(300, 6);
      expect(nitrogenGlyph!.right).toBeLessThanOrEqual(hydrogenGlyph!.left + 1e-6);
      expect(hydrogenGlyph!.right).toBeLessThanOrEqual(countGlyph!.left + 1e-6);
      // The sign keeps its ordinary raised place after the label's right end.
      expect(plusGlyph!.left).toBeGreaterThanOrEqual(countGlyph!.right - 1e-6);
      for (const ink of bondInk) {
        for (const run of plan.layout.runs) expect(inkDistance(ink, glyphBox(plan, run))).toBeGreaterThan(0);
      }
      expect(molecule).toEqual(before);
      expect(plan.atom.formalCharge).toBe(form.formalCharge);
    }
  );

  it.each(forms)("%s placed by hand keeps its old centred layout", (_name, form) => {
    const molecule = ammonium(form, 0, { atom: { labelOffset: { x: 3, y: -2 } } });
    const { plan } = rendered(molecule);
    expect(plan.label).toBe("NH3+");
    expect(plan.labelAnchor).toBeUndefined();
    expect(plan.layout).toEqual(atomLabelLayout("NH3+", drawingStyle));
    expect(plan.anchorOffset).toEqual({ x: 3, y: -2 });
  });

  it.each([
    ["an explicit alignment", { atomLabelAlignment: "left" as const }],
    ["an explicit placement", { atomLabelPlacement: "above" as const }]
  ])("a terminal NH3+ under %s keeps its old text", (_why, override) => {
    const atom: MoleculeAtom = { id: "L", element: "NH3+", x: 300, y: 300, formalCharge: 0, labelLiteral: true };
    expect(nonElementAtomLabelPlacement(atom, [{ x: 322, y: 300 }], { ...drawingStyle, ...override })).toEqual({ label: "NH3+" });
  });

  it.each([
    // [stored text, formal charge, mark charge, neighbours, displayed as today]
    ["NH3+", 1, 0, [{ x: 322, y: 300 }], "NH3++"],
    ["NH3+", -1, 0, [{ x: 322, y: 300 }], "NH3+-"],
    ["NH3", 2, 0, [{ x: 322, y: 300 }], "NH32+"],
    ["NH3", 1, 1, [{ x: 322, y: 300 }], "NH3"],
    ["NH2", 1, 0, [{ x: 322, y: 300 }], "NH2+"],
    ["NH3+", 0, 0, [{ x: 322, y: 300 }, { x: 311, y: 281 }], "NH3+"],
    ["NH3+", 0, 0, [], "NH3+"]
  ] as const)("%s (charge %d, mark %d) with %j keeps its display %s", (element, formalCharge, markCharge, neighbours, label) => {
    const atom: MoleculeAtom = { id: "L", element, x: 300, y: 300, formalCharge, labelLiteral: true, ...(markCharge ? { markCharge } : {}) };
    expect(nonElementAtomLabelPlacement(atom, neighbours, drawingStyle)).toEqual({ label });
  });

  it.each([
    // [stored text, formal charge, neighbour x, drawn text, anchor side]
    ["NH3+", 0, 322, "H3N+", "end"],
    ["H3N+", 0, 322, "H3N+", "end"],
    ["H3N", 1, 322, "H3N+", "end"],
    ["NH3", 1, 278, "NH3+", "start"],
    ["H3N+", 0, 278, "NH3+", "start"]
  ] as const)("%s with charge %d and its bond toward x = %d draws %s, N at the %s", (element, formalCharge, neighbourX, text, side) => {
    const atom: MoleculeAtom = { id: "L", element, x: 300, y: 300, formalCharge, labelLiteral: true };
    const placement = nonElementAtomLabelPlacement(atom, [{ x: neighbourX, y: 300 }], drawingStyle)!;
    expect(placement.label).toBe(text);
    expect(placement.anchor).toMatchObject({ side, length: 1 });
  });

  it("leaves an ordinary charged N, and an N whose charge is a separate mark, on their own path", () => {
    for (const [atom, label] of [
      [{ id: "L", element: "N", x: 300, y: 300, formalCharge: 1 }, "H3N+"],
      [{ id: "L", element: "N", x: 300, y: 300, formalCharge: 1, markCharge: 1 }, "H3N"]
    ] as const) {
      const molecule = ammonium({ element: "N", formalCharge: 0 }, 0);
      molecule.atoms[0] = atom;
      const before = structuredClone(molecule);
      const { plan } = rendered(molecule);
      expect(plan.label).toBe(label);
      expect(plan.labelAnchor).toBeUndefined();
      expect(plan.layout).toEqual(atomLabelLayout(label, drawingStyle));
      expect(molecule).toEqual(before);
    }
  });

  // The live Spin 3D overlay places each label from its projected neighbours through the same entry
  // point (`nonElementAtomLabelPlacement`, then `atomLabelLayout`); flatten commits the drawing the
  // page plan draws. Both must give the same text, anchor and runs.
  it.each(forms.flatMap(([name, form]) => ([["horizontal", 0], ["upper right", 30]] as const).map(([bondName, degrees]) => [name, bondName, form, degrees] as const)))(
    "%s spun to a %s bond lays out as the flat plan does",
    (_name, _bondName, form, degrees) => {
      const radians = (degrees * Math.PI) / 180;
      const projected = { x: 412.375, y: 207.625 };
      const neighbour = { x: projected.x + bondLength * Math.cos(radians), y: projected.y - bondLength * Math.sin(radians) };
      const stored: MoleculeAtom = { id: "L", element: form.element, x: 10, y: 10, formalCharge: form.formalCharge, labelLiteral: true };
      const flat = ammonium(form, degrees);
      flat.atoms[0] = { ...flat.atoms[0]!, ...projected };
      flat.atoms[1] = { ...flat.atoms[1]!, ...neighbour };
      const plan = planMoleculeAtomLabels(flat).find((candidate) => candidate.atom.id === "L")!;
      // The overlay lays each label out in the label style its plan resolved (`atomLabelStyles`), which
      // carries whether the label draws a halo, and so how far its sign keeps from the bond.
      const placement = nonElementAtomLabelPlacement({ ...stored, ...projected }, [neighbour], plan.drawingStyle)!;
      const layout = atomLabelLayout(placement.label, plan.drawingStyle, placement.anchor);
      expect(placement.label).toBe("H3N+");
      expect(placement.label).toBe(plan.label);
      expect(placement.anchor).toEqual(plan.labelAnchor);
      expect(layout.runs).toEqual(plan.layout.runs);
      expect(layout).toEqual(plan.layout);
      expect(stored).toEqual({ id: "L", element: form.element, x: 10, y: 10, formalCharge: form.formalCharge, labelLiteral: true });
    }
  );
});
