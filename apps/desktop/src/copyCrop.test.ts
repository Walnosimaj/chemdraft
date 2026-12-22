import { describe, expect, it } from "vitest";
import {
  applyPatches, TextObjectSchema, type ChemDraftDocument, type DocumentObject, type MoleculeAtom, type MoleculeBond,
  type MoleculeObject, type TextObject
} from "@chemdraft/chem-core";
import { moleculeGeometryFromAtoms, phase4Timestamp } from "@chemdraft/document-workflow-core";
import {
  atomLabelGlyphBounds, planMoleculeAtomLabels, textVisualBoundsForPageFit, transformPointForObject, type LayoutBounds
} from "@chemdraft/layout-engine";
import {
  copyAsScopedDocument, createNativeArtGraphicObject, createNativeSingleBondMolecule, createPhase4Document, exportPhase4Svg
} from "./documentWorkflow";

// GitHub #766: Copy cropped the picture to each molecule's stored atom frame plus 16 px, so a label that reaches
// past its atom (phenyl-CH2-CO2Et's ester) was cut off in the pasted picture.

const bond = 30;
const dx = bond * Math.cos(Math.PI / 6);
const dy = bond / 2;

type Spec = { element?: string; x: number; y: number; formalCharge?: number };

function molecule(specs: Spec[], bonds: [number, number, MoleculeBond["order"]?][], extra: Partial<MoleculeObject> = {}): MoleculeObject {
  const atoms: MoleculeAtom[] = specs.map((spec, index) => ({
    id: `a${index}`, element: spec.element ?? "C", x: spec.x, y: spec.y, formalCharge: spec.formalCharge ?? 0,
    ...(spec.element && spec.element.length > 2 ? { labelLiteral: true } : {})
  }));
  const template = createNativeSingleBondMolecule(createPhase4Document("template"));
  return {
    ...template, id: "mol", ...moleculeGeometryFromAtoms(atoms), atoms,
    bonds: bonds.map(([from, to, order], index) => ({ id: `b${index}`, fromAtomId: `a${from}`, toAtomId: `a${to}`, order: order ?? "single" })),
    ...extra
  };
}

function documentWith(...objects: DocumentObject[]): ChemDraftDocument {
  const document = createPhase4Document("Copy crop");
  const page = document.pages[0]!;
  return applyPatches(document, [
    ...objects.map(object => ({ op: "addObject" as const, pageId: page.id, object })),
    { op: "setSelection", pageId: page.id, objectIds: [] }
  ], { now: phase4Timestamp });
}

/** A benzene ring centred at (cx, cy), flat side up, atoms a0..a5 clockwise from the right-hand vertex. */
function ring(cx: number, cy: number): Spec[] {
  return Array.from({ length: 6 }, (_, index) => {
    const angle = (index * Math.PI) / 3;
    return { x: cx + bond * Math.cos(angle), y: cy + bond * Math.sin(angle) };
  });
}
const ringBonds: [number, number, MoleculeBond["order"]][] = [[0, 1, "double"], [1, 2, "single"], [2, 3, "double"], [3, 4, "single"], [4, 5, "double"], [5, 0, "single"]];

/** Phenyl-CH2-CO2Et: the ring, then CH2, then the typed ester label on the right. */
function benzylEster(label = "CO2Et", extra: Partial<MoleculeObject> = {}): MoleculeObject {
  const atoms = ring(200, 200);
  const ch2 = { x: atoms[0]!.x + dx, y: atoms[0]!.y - dy };
  return molecule([...atoms, ch2, { element: label, x: ch2.x + dx, y: ch2.y + dy }], [...ringBonds, [0, 6], [6, 7]], extra);
}

/** Each drawn label's ink and layout box on the page, turned with its molecule. */
function labelBoxes(object: MoleculeObject): LayoutBounds[] {
  return planMoleculeAtomLabels(object).flatMap(plan => {
    const glyph = atomLabelGlyphBounds(plan);
    return [plan.layout.bounds, glyph].map(box => {
      const corners = [
        { x: plan.anchor.x + box.x, y: plan.anchor.y + box.y },
        { x: plan.anchor.x + box.x + box.width, y: plan.anchor.y + box.y },
        { x: plan.anchor.x + box.x + box.width, y: plan.anchor.y + box.y + box.height },
        { x: plan.anchor.x + box.x, y: plan.anchor.y + box.y + box.height }
      ].map(point => transformPointForObject(object, point));
      const x = Math.min(...corners.map(p => p.x)), y = Math.min(...corners.map(p => p.y));
      return { x, y, width: Math.max(...corners.map(p => p.x)) - x, height: Math.max(...corners.map(p => p.y)) - y };
    });
  });
}

function copied(document: ChemDraftDocument) {
  const page = copyAsScopedDocument(document).pages[0]!;
  return { page, molecule: page.objects.find((object): object is MoleculeObject => object.type === "molecule")! };
}

/** The least room between any of `boxes` and the page edges: negative when something is cut off. */
function clearance(boxes: readonly LayoutBounds[], page: { width: number; height: number }) {
  return Math.min(...boxes.flatMap(box => [box.x, box.y, page.width - box.x - box.width, page.height - box.y - box.height]));
}

describe("Copy holds every drawn label (#766)", () => {
  it("phenyl-CH2-CO2Et: the ester label lies inside the copied page with the copy margin", () => {
    const source = benzylEster();
    const labels = labelBoxes(source);
    // The label reaches far past the stored frame: the old crop ended inside it.
    expect(Math.max(...labels.map(box => box.x + box.width))).toBeGreaterThan(source.x + source.width + 16);
    const { page, molecule } = copied(documentWith(source));
    const right = Math.max(...labelBoxes(molecule).map(box => box.x + box.width));
    expect(page.width - right).toBeCloseTo(16, 6);
    expect(clearance(labelBoxes(molecule), page)).toBeGreaterThanOrEqual(8);
    // The other three sides keep the stored-frame crop.
    expect(molecule.x).toBeCloseTo(16, 9);
    expect(molecule.y).toBeCloseTo(16, 9);
    expect(page.height).toBe((source.y + source.height) - source.y + 32);
  });

  it("the copied SVG picture reaches past the ester label", async () => {
    const { page, molecule: copy } = copied(documentWith(benzylEster()));
    const svg = (await exportPhase4Svg(copyAsScopedDocument(documentWith(benzylEster())), { includeWarnings: false })).contents;
    const viewBox = svg.match(/viewBox="([^"]+)"/)![1]!.split(/\s+/).map(Number);
    expect(viewBox[2]).toBeCloseTo(page.width, 3);
    expect(viewBox[2]! - Math.max(...labelBoxes(copy).map(box => box.x + box.width))).toBeGreaterThanOrEqual(8);
  });

  it("a label on the left (CO2Et typed at a chain's left end) moves the left edge out", () => {
    const atoms = ring(300, 200);
    const ch2 = { x: atoms[3]!.x - dx, y: atoms[3]!.y - dy };
    const source = molecule([...atoms, ch2, { element: "CO2Et", x: ch2.x - dx, y: ch2.y + dy }], [...ringBonds, [3, 6], [6, 7]]);
    expect(Math.min(...labelBoxes(source).map(box => box.x))).toBeLessThan(source.x - 16);
    const { page, molecule: copy } = copied(documentWith(source));
    expect(clearance(labelBoxes(copy), page)).toBeGreaterThanOrEqual(8);
  });

  it("a turned molecule (phenyl-CH2-CO2Et at 180°) keeps its label, now on the left", () => {
    const { page, molecule: copy } = copied(documentWith(benzylEster("CO2Et", { rotation: 180 })));
    expect(clearance(labelBoxes(copy), page)).toBeGreaterThanOrEqual(8);
  });

  it("labels placed above and below the structure stay inside the page", () => {
    const top = { x: 200, y: 200 }, bottom = { x: 200, y: 200 + bond * 3 };
    const source = molecule([
      { element: "NH2", ...top }, { x: 200 + dx, y: 200 + dy }, { x: 200 + dx, y: 200 + dy + bond }, { element: "NH2", ...bottom }
    ], [[0, 1], [1, 2], [2, 3]]);
    const placed = { ...source, style: { ...source.style, atomLabelPlacements: { a0: "above", a3: "below" } } } as MoleculeObject;
    const reach = labelBoxes(placed);
    // Without the placement a label sits on its atom; with it, the label is lifted off the stored frame.
    expect(Math.min(...reach.map(box => box.y)) < placed.y || Math.max(...reach.map(box => box.y + box.height)) > placed.y + placed.height)
      .toBe(true);
    const { page, molecule: copy } = copied(documentWith(placed));
    expect(clearance(labelBoxes(copy), page)).toBeGreaterThanOrEqual(8);
  });

  it.each(["NHBoc", "NH3+"])("a terminal %s label at the right edge stays inside the page", (label) => {
    const charged = label === "NH3+";
    const atoms = ring(200, 200);
    const source = molecule([...atoms, { element: charged ? "NH3" : label, x: atoms[0]!.x + bond, y: atoms[0]!.y, formalCharge: charged ? 1 : 0 }],
      [...ringBonds, [0, 6]]);
    const { page, molecule: copy } = copied(documentWith(source));
    expect(clearance(labelBoxes(copy), page)).toBeGreaterThanOrEqual(8);
  });

  it.each([["O", 0], ["SO3", 8]])("a charge on a terminal %s at the right edge stays inside the page", (element, reachPast) => {
    const atoms = ring(200, 200);
    const source = molecule([...atoms, { element, x: atoms[0]!.x + bond, y: atoms[0]!.y, formalCharge: -1 }], [...ringBonds, [0, 6]]);
    // SO3−'s sign ends on the old crop's edge (16 px past the frame), leaving no margin; O− reaches past the frame
    // by only 5 px and keeps the old crop.
    expect(Math.max(...labelBoxes(source).map(box => box.x + box.width)) > source.x + source.width + reachPast).toBe(true);
    const { page, molecule: copy } = copied(documentWith(source));
    expect(planMoleculeAtomLabels(copy).some(plan => plan.layout.runs.some(run => run.script === "superscript"))).toBe(true);
    expect(clearance(labelBoxes(copy), page)).toBeGreaterThanOrEqual(8);
  });
});

/** A rounded art rectangle at (200, 200), with `effects` when given. */
function art(effects?: readonly Record<string, unknown>[]): DocumentObject {
  const plain = createNativeArtGraphicObject(createPhase4Document("art"), { x: 200, y: 200 }, "tool.art.rectGloss")!;
  return effects ? { ...plain, style: { ...plain.style, effects } } as DocumentObject : plain;
}

describe("Copy among many molecules", () => {
  // Only molecules that could reach the crop's edge are measured; the rest keep the crop as it was.
  it("holds a CO2Et at the right edge of a grid of ethanols, and keeps the stored-frame crop on the other sides", () => {
    const grid = Array.from({ length: 60 }, (_, index) => {
      const x = 100 + (index % 10) * 70, y = 100 + Math.floor(index / 10) * 60;
      return { ...molecule([{ x, y }, { x: x + dx, y: y - dy }, { element: "O", x: x + 2 * dx, y }], [[0, 1], [1, 2]]), id: `g${index}` };
    });
    const ester = { ...benzylEster(), id: "ester" };
    const shift = (grid[9]!.x + grid[9]!.width) - ester.x - 20;
    const placed = { ...ester, x: ester.x + shift, atoms: ester.atoms.map(atom => ({ ...atom, x: atom.x + shift })) };
    const objects = [...grid, placed];
    const page = copyAsScopedDocument(documentWith(...objects)).pages[0]!;
    const copy = page.objects.find((object): object is MoleculeObject => object.id === "ester")!;
    expect(clearance(labelBoxes(copy), page)).toBeGreaterThanOrEqual(8);
    const minX = Math.min(...objects.map(object => object.x)), minY = Math.min(...objects.map(object => object.y));
    const maxY = Math.max(...objects.map(object => object.y + object.height));
    expect(copy.x - placed.x).toBe(16 - minX);
    expect(copy.y - placed.y).toBe(16 - minY);
    expect(page.height).toBe(maxY - minY + 32);
  });
});

describe("a copy whose drawing fits its stored frame keeps exactly its old crop", () => {
  it.each([
    ["ethanol", () => molecule([{ x: 200, y: 200 }, { x: 200 + dx, y: 200 - dy }, { element: "O", x: 200 + 2 * dx, y: 200 }], [[0, 1], [1, 2]])],
    ["benzene", () => molecule(ring(200, 200), ringBonds)]
  ])("%s", (_name, build) => {
    const source = build();
    const { page, molecule: copy } = copied(documentWith(source));
    // The legacy page: the stored frame plus 16 px on every side, to the bit.
    expect(page.width).toBe((source.x + source.width) - source.x + 32);
    expect(page.height).toBe((source.y + source.height) - source.y + 32);
    expect(copy.x).toBe(source.x + (16 - source.x));
    expect(copy.y).toBe(source.y + (16 - source.y));
    expect(clearance(labelBoxes(copy), page)).toBeGreaterThanOrEqual(8);
  });

  // Only molecules, text and tables grow the crop: art keeps its frame crop, shadow and glow included.
  it.each([
    ["plain art", () => art()],
    ["shadowed art", () => art([{ kind: "shadow", color: "#111111", opacity: 0.28, offsetX: 6, offsetY: 6, blurPx: 4 }])],
    ["glowing art", () => art([{ kind: "glow", color: "#1d7f68", opacity: 0.4, blurPx: 8 }])]
  ])("%s", (_name, build) => {
    const source = build();
    const page = copyAsScopedDocument(documentWith(source)).pages[0]!;
    const copy = page.objects[0]!;
    expect(page.width).toBe((source.x + source.width) - source.x + 32);
    expect(page.height).toBe((source.y + source.height) - source.y + 32);
    expect(copy.x).toBe(source.x + (16 - source.x));
    expect(copy.y).toBe(source.y + (16 - source.y));
  });
});

describe("Copy holds a text box's overflowing lines", () => {
  it("grows the page to the lines painted below and beside a small box", () => {
    const text: TextObject = TextObjectSchema.parse({ id: "caption", type: "text", text: "MMMMM\nMMMMM\nMMMMM",
      x: 100, y: 100, width: 20, height: 20, rotation: 0, spans: [],
      style: { fontFamily: "Courier New", fontSizePx: 20, lineHeight: 1, paragraphSpacingPx: 0 } });
    const drawn = textVisualBoundsForPageFit(text);
    expect(drawn.width).toBeGreaterThan(text.width + 16);
    const page = copyAsScopedDocument(documentWith(text)).pages[0]!;
    const copy = page.objects.find((object): object is TextObject => object.type === "text")!;
    expect(clearance([textVisualBoundsForPageFit(copy)], page)).toBeGreaterThanOrEqual(8);
    expect(page.width).toBeCloseTo(drawn.width + 32, 6);
    expect(page.height).toBeCloseTo(drawn.height + 32, 6);
  });
});
