import { describe, expect, it } from "vitest";
import { applyPatches, type ChemDraftDocument, type MoleculeAtom, type MoleculeBond, type MoleculeObject } from "@chemdraft/chem-core";
import { moleculeGeometryFromAtoms, phase4Timestamp } from "@chemdraft/document-workflow-core";
import { planMoleculeAtomLabels, type LayoutBounds } from "@chemdraft/layout-engine";
import {
  createNativeSingleBondMolecule, createPhase4Document, nativeMoleculeCenter, resizeNativeMoleculeObject, rotateDocumentObject
} from "./documentWorkflow";
import { documentObjectCenter } from "./documentWindow/documentLookup";
import { objectResizeScaleFromDrag } from "./documentWindow/gestures/transformInputMath";
import { moleculeResizeScaleCenter, moleculeTransformFrameForSelection } from "./documentWindow/selection/pointerPicks";

// GitHub #766: the selection frame's corners ended in the middle of a CO2Et label: only the handwriting font's
// labels were held by it. The frame is drawn chrome: resize and rotation still act about the stored frame, and a
// corner drag measures its scale so that the drawn corner follows the pointer.

const bond = 30;
const dx = bond * Math.cos(Math.PI / 6);
const dy = bond / 2;

/** Phenyl-CH2-X (X = CO2Et by default) with the ring centred at (cx, 200); ring atoms r0..r5, then ch2, then x. */
function benzyl(id: string, label = "CO2Et", cx = 200): MoleculeObject {
  const atoms: MoleculeAtom[] = Array.from({ length: 6 }, (_, index) => ({
    id: `r${index}`, element: "C", formalCharge: 0,
    x: cx + bond * Math.cos((index * Math.PI) / 3), y: 200 + bond * Math.sin((index * Math.PI) / 3)
  }));
  const ch2 = { id: "ch2", element: "C", formalCharge: 0, x: atoms[0]!.x + dx, y: atoms[0]!.y - dy };
  atoms.push(ch2, { id: "x", element: label, formalCharge: 0, x: ch2.x + dx, y: ch2.y + dy,
    ...(label.length > 2 ? { labelLiteral: true } : {}) });
  const bonds: MoleculeBond[] = [
    ...Array.from({ length: 6 }, (_, index) => ({ id: `rb${index}`, fromAtomId: `r${index}`, toAtomId: `r${(index + 1) % 6}`,
      order: (index % 2 === 0 ? "double" : "single") as MoleculeBond["order"] })),
    { id: "b6", fromAtomId: "r0", toAtomId: "ch2", order: "single" },
    { id: "b7", fromAtomId: "ch2", toAtomId: "x", order: "single" }
  ];
  const template = createNativeSingleBondMolecule(createPhase4Document("template"));
  return { ...template, id, ...moleculeGeometryFromAtoms(atoms), atoms, bonds };
}

function documentWith(...molecules: MoleculeObject[]): ChemDraftDocument {
  const document = createPhase4Document("Selection frame");
  const page = document.pages[0]!;
  return applyPatches(document, [
    ...molecules.map(object => ({ op: "addObject" as const, pageId: page.id, object })),
    { op: "setSelection", pageId: page.id, objectIds: molecules.map(object => object.id) }
  ], { now: phase4Timestamp });
}

function labelBox(object: MoleculeObject, atomId: string): LayoutBounds {
  const plan = planMoleculeAtomLabels(object).find(candidate => candidate.atom.id === atomId)!;
  return { x: plan.anchor.x + plan.layout.bounds.x, y: plan.anchor.y + plan.layout.bounds.y,
    width: plan.layout.bounds.width, height: plan.layout.bounds.height };
}

function holds(outer: LayoutBounds, inner: LayoutBounds) {
  expect(outer.x).toBeLessThanOrEqual(inner.x + 1e-9);
  expect(outer.y).toBeLessThanOrEqual(inner.y + 1e-9);
  expect(outer.x + outer.width).toBeGreaterThanOrEqual(inner.x + inner.width - 1e-9);
  expect(outer.y + outer.height).toBeGreaterThanOrEqual(inner.y + inner.height - 1e-9);
}

const pageFrame = (object: MoleculeObject, frame: LayoutBounds) => ({ ...frame, x: object.x + frame.x, y: object.y + frame.y });
const coordinates = (document: ChemDraftDocument, id: string) =>
  (document.pages[0]!.objects.find(object => object.id === id) as MoleculeObject).atoms.map(atom => [atom.x, atom.y]);

describe("the molecule selection frame holds the selected labels (#766)", () => {
  it("a whole phenyl-CH2-CO2Et: the frame reaches past the ester label in the default font", () => {
    const molecule = benzyl("m");
    const ester = labelBox(molecule, "x");
    expect(ester.x + ester.width).toBeGreaterThan(molecule.x + molecule.width);
    holds(pageFrame(molecule, moleculeTransformFrameForSelection(molecule, undefined)), ester);
  });

  it("a part selection counts only its own atoms' labels", () => {
    const molecule = benzyl("m");
    const ester = labelBox(molecule, "x");
    const ringAtoms = new Set(["r0", "r1", "r2", "r3", "r4", "r5"]);
    const ringBounds = { x: 200 - bond, y: 200 - bond, width: bond * 2, height: bond * 2 };
    const ringFrame = pageFrame(molecule, moleculeTransformFrameForSelection(molecule, ringBounds, ringAtoms));
    expect(ringFrame.x + ringFrame.width).toBeLessThan(ester.x);
    const esterAtom = molecule.atoms.find(atom => atom.id === "x")!;
    const esterFrame = pageFrame(molecule, moleculeTransformFrameForSelection(molecule,
      { x: esterAtom.x, y: esterAtom.y, width: 0, height: 0 }, new Set(["x"])));
    holds(esterFrame, ester);
  });

  it("a molecule whose labels fit keeps its frame exactly", () => {
    const molecule = benzyl("m", "C");
    expect(moleculeTransformFrameForSelection(molecule, undefined)).toEqual({ x: 0, y: 0, width: molecule.width, height: molecule.height });
  });
});

describe("resize and rotation are unchanged by a wide label", () => {
  it("a corner drag scales the atoms about the stored frame's centre, as with no label", () => {
    const ester = benzyl("m"), plain = benzyl("m", "C");
    const center = documentObjectCenter(ester);
    expect(center).toEqual(documentObjectCenter(plain));
    // The same pointer travel from the stored frame's corner gives the same scale and the same atoms.
    const start = { x: ester.x + ester.width, y: ester.y + ester.height };
    const end = { x: start.x + 24, y: start.y + 12 };
    const scale = objectResizeScaleFromDrag(center, start, end, false);
    const resized = coordinates(resizeNativeMoleculeObject(documentWith(ester), "m", scale), "m");
    expect(resized).toEqual(coordinates(resizeNativeMoleculeObject(documentWith(plain), "m", scale), "m"));
    ester.atoms.forEach((atom, index) => {
      expect(resized[index]![0]).toBeCloseTo(center.x + (atom.x - center.x) * scale.x, 9);
      expect(resized[index]![1]).toBeCloseTo(center.y + (atom.y - center.y) * scale.y, 9);
    });
    // Repeating the resize from the result does not creep: it scales about the same centre again.
    const once = resizeNativeMoleculeObject(documentWith(ester), "m", scale);
    const onceMolecule = once.pages[0]!.objects[0] as MoleculeObject;
    expect(documentObjectCenter(onceMolecule).x).toBeCloseTo(center.x, 9);
    expect(documentObjectCenter(onceMolecule).y).toBeCloseTo(center.y, 9);
  });

  it("a rotation turns the atoms about their centre, not the frame that holds the label", () => {
    const ester = benzyl("m"), plain = benzyl("m", "C");
    const pivot = nativeMoleculeCenter(ester);
    const frame = pageFrame(ester, moleculeTransformFrameForSelection(ester, undefined));
    expect(frame.x + frame.width / 2).not.toBeCloseTo(pivot.x, 1);
    const turned = coordinates(rotateDocumentObject(documentWith(ester), "m", 30), "m");
    expect(turned).toEqual(coordinates(rotateDocumentObject(documentWith(plain), "m", 30), "m"));
    ester.atoms.forEach((atom, index) => {
      const x = atom.x - pivot.x, y = atom.y - pivot.y;
      const distance = Math.hypot(turned[index]![0]! - pivot.x, turned[index]![1]! - pivot.y);
      expect(distance).toBeCloseTo(Math.hypot(x, y), 6);
    });
  });
});

describe("a corner drag keeps a labelled frame's corner with the pointer", () => {
  /** How far the drawn frame's right edge ends behind the pointer after a Shift-drag of `corner` by `travel` px right. */
  function cornerLag(molecule: MoleculeObject, corner: "top-right" | "bottom-right", travel: number): number {
    const frame = pageFrame(molecule, moleculeTransformFrameForSelection(molecule, undefined));
    const press = { x: frame.x + frame.width, y: corner === "bottom-right" ? frame.y + frame.height : frame.y };
    const pointer = { x: press.x + travel, y: press.y };
    const scale = objectResizeScaleFromDrag(moleculeResizeScaleCenter(molecule, corner), press, pointer, true);
    const resized = resizeNativeMoleculeObject(documentWith(molecule), molecule.id, scale).pages[0]!.objects[0] as MoleculeObject;
    const after = pageFrame(resized, moleculeTransformFrameForSelection(resized, undefined));
    return pointer.x - (after.x + after.width);
  }

  it.each(["bottom-right", "top-right"] as const)("phenyl-CH2-CO2Et, %s: as close as the unlabeled molecule's", (corner) => {
    for (const travel of [20, 80, -20]) {
      expect(cornerLag(benzyl("m"), corner, travel)).toBeCloseTo(cornerLag(benzyl("m", "C"), corner, travel), 1);
    }
  });

  it("a molecule whose labels fit measures about its stored frame's centre, as before", () => {
    const plain = benzyl("m", "C");
    expect(moleculeResizeScaleCenter(plain, "bottom-right")).toEqual(documentObjectCenter(plain));
    // A label on the right moves the measuring centre right for a right corner only.
    const ester = benzyl("m");
    expect(moleculeResizeScaleCenter(ester, "top-right").x).toBeGreaterThan(documentObjectCenter(ester).x);
    expect(moleculeResizeScaleCenter(ester, "top-left").x).toBe(documentObjectCenter(ester).x);
  });
});
