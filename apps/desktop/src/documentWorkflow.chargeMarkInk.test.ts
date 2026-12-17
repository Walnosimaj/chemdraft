import { describe, expect, it } from "vitest";
import { objectFrameBoundsForPageFit, planPageSvgRender, sansSerifAdvanceEm, type PageSvgFragment } from "@chemdraft/layout-engine";
import { applyPatches, type ElectronMarkObject, type MoleculeObject } from "@chemdraft/chem-core";
import { copyAsScopedDocument, createPhase4Document, moveDocumentObject } from "./documentWorkflow";

function radicalMark(size: number, strokeWidth: number | undefined, x: number, y: number): ElectronMarkObject {
  return { id: "mark", type: "electron-mark", x, y, width: size, height: size, rotation: 0,
    style: strokeWidth === undefined ? {} : { strokeWidth }, markKind: "charge", charge: 2, radical: true,
    anchor: { kind: "point", point: { x: x + size / 2, y: y + size / 2 } } };
}

/** The page-axis box of each drawn part of the mark on the page, read off the render plan. */
function drawnPartBoxes(page: ReturnType<typeof copyAsScopedDocument>["pages"][number], id: string) {
  const parts = planPageSvgRender(page).fragments.filter((fragment): fragment is PageSvgFragment & { kind: "element" } =>
    fragment.kind === "element" && fragment.attrs["data-object-id"] === id);
  return parts.flatMap(part => {
    const a = part.attrs;
    // A charge glyph is drawn upright: no part carries a turn.
    expect(a.transform).toBeUndefined();
    const half = a.stroke !== undefined && a.stroke !== "none" ? Number(a["stroke-width"]) / 2 : 0;
    const box = (left: number, top: number, right: number, bottom: number) =>
      ({ dot: part.key.startsWith("charge-radical-"), left: left - half, top: top - half, right: right + half, bottom: bottom + half });
    if (part.tag === "circle") {
      const r = Number(a.r);
      return [box(Number(a.cx) - r, Number(a.cy) - r, Number(a.cx) + r, Number(a.cy) + r)];
    }
    if (part.tag === "line") {
      return [box(Math.min(Number(a.x1), Number(a.x2)), Math.min(Number(a.y1), Number(a.y2)),
        Math.max(Number(a.x1), Number(a.x2)), Math.max(Number(a.y1), Number(a.y2)))];
    }
    if (part.tag === "text") {
      const text = part.children.map(child => child.kind === "text" ? child.text : "").join("");
      const size = Number(a["font-size"]);
      const width = [...text].reduce((sum, character) => sum + (sansSerifAdvanceEm[character] ?? 0.62), 0) * size;
      return [box(Number(a.x) - width / 2, Number(a.y) - size / 2, Number(a.x) + width / 2, Number(a.y) + size / 2)];
    }
    return [];
  });
}

function documentWith(mark: ElectronMarkObject) {
  const document = createPhase4Document("Charge mark ink");
  const page = document.pages[0]!;
  return { page, document: applyPatches(document, [
    { op: "addObject", pageId: page.id, object: mark },
    { op: "setSelection", pageId: page.id, objectIds: [] }
  ]) };
}

describe("a charge mark's ink in Copy As and keep-on-page", () => {
  it("crops an unrotated 72 px 2+ radical mark to its whole ink box (frame joined with ink)", () => {
    const mark = radicalMark(72, 5.5, 300, 300);
    const ink = objectFrameBoundsForPageFit(mark);
    // The dot is drawn left of the stored frame, so a frame crop would cut it off.
    expect(ink.x).toBeLessThan(mark.x);
    const scoped = copyAsScopedDocument(documentWith(mark).document).pages[0]!;
    const copied = scoped.objects.find((object): object is ElectronMarkObject => object.type === "electron-mark")!;
    const copiedInk = objectFrameBoundsForPageFit(copied);
    expect(copiedInk.x).toBeGreaterThanOrEqual(16 - 1e-6);
    expect(copiedInk.y).toBeGreaterThanOrEqual(16 - 1e-6);
    expect(copiedInk.x + copiedInk.width).toBeLessThanOrEqual(scoped.width - 16 + 1e-6);
    expect(copiedInk.y + copiedInk.height).toBeLessThanOrEqual(scoped.height - 16 + 1e-6);
    expect(scoped.width).toBeCloseTo(ink.width + 32, 6);
    expect(scoped.height).toBeCloseTo(ink.height + 32, 6);
  });

  it("keeps a default 18 px 2+ radical mark's dot on the page at every page edge", () => {
    const { page, document } = documentWith(radicalMark(18, undefined, 300, 300));
    const targets = [
      { x: page.width + 500, y: 300 }, { x: -500, y: 300 },
      { x: 300, y: page.height + 500 }, { x: 300, y: -500 }
    ];
    for (const target of targets) {
      const moved = moveDocumentObject(document, "mark", target);
      const mark = moved.pages[0]!.objects.find((object): object is ElectronMarkObject => object.id === "mark")!;
      const ink = objectFrameBoundsForPageFit(mark);
      expect(ink.x).toBeGreaterThanOrEqual(-1e-6);
      expect(ink.y).toBeGreaterThanOrEqual(-1e-6);
      expect(ink.x + ink.width).toBeLessThanOrEqual(page.width + 1e-6);
      expect(ink.y + ink.height).toBeLessThanOrEqual(page.height + 1e-6);
    }
    // The dot is drawn left of the frame, so at the left edge the ink box reaches it, not the frame.
    const left = moveDocumentObject(document, "mark", { x: -500, y: 300 });
    const leftMark = left.pages[0]!.objects.find((object): object is ElectronMarkObject => object.id === "mark")!;
    expect(objectFrameBoundsForPageFit(leftMark).x).toBeCloseTo(0, 6);
    expect(leftMark.x).toBeGreaterThan(0);
  });

  it.each([0, 37, 90, 135])("crops a radical anion turned %s° to hold its upright sign and its dot", rotation => {
    for (const [charge, width, height] of [[-1, 18, 18], [-2, 18, 18], [-1, 54, 18], [-2, 54, 18]] as const) {
      const mark: ElectronMarkObject = { ...radicalMark(18, undefined, 300, 300), width, height, charge, rotation,
        anchor: { kind: "point", point: { x: 300 + width / 2, y: 300 + height / 2 } } };
      const scoped = copyAsScopedDocument(documentWith(mark).document).pages[0]!;
      // The crop is the page-fit bound (upright frame joined with ink) plus the 16 px margin, as at 0°.
      const fit = objectFrameBoundsForPageFit(mark);
      expect(fit).toEqual(objectFrameBoundsForPageFit({ ...mark, rotation: 0 }));
      expect(scoped.width).toBeCloseTo(fit.width + 32, 6);
      expect(scoped.height).toBeCloseTo(fit.height + 32, 6);
      const boxes = drawnPartBoxes(scoped, "mark");
      expect(boxes.some(box => box.dot)).toBe(true);
      expect(boxes.some(box => !box.dot)).toBe(true);
      // Every drawn part, the sign and the dot, lies inside the copied page's margin.
      for (const box of boxes) {
        expect(box.left).toBeGreaterThanOrEqual(16 - 1e-3);
        expect(box.top).toBeGreaterThanOrEqual(16 - 1e-3);
        expect(box.right).toBeLessThanOrEqual(scoped.width - 16 + 1e-3);
        expect(box.bottom).toBeLessThanOrEqual(scoped.height - 16 + 1e-3);
      }
    }
  });

  it.each([0, 37, 90, 135])("crops a plain charge turned %s° to its upright frame", rotation => {
    for (const [charge, width, height] of [[1, 18, 18], [-3, 18, 18], [2, 54, 18], [-1, 54, 18]] as const) {
      const mark: ElectronMarkObject = { ...radicalMark(18, undefined, 300, 300), width, height, charge, rotation,
        radical: false, anchor: { kind: "point", point: { x: 300 + width / 2, y: 300 + height / 2 } } };
      const scoped = copyAsScopedDocument(documentWith(mark).document).pages[0]!;
      expect({ width: scoped.width, height: scoped.height }).toEqual({ width: width + 32, height: height + 32 });
    }
  });
});

/** A one-carbon molecule with an 18 px, 2- radical anion attached to its atom, drawn left of it. */
function moleculeWithAttachedAnion(rotation: number | undefined) {
  const molecule: MoleculeObject = {
    id: "mol", type: "molecule", x: 300, y: 300, width: 20, height: 20, rotation: 0, style: {},
    structureFormat: "smiles", structure: "C", superatoms: [], rGroups: [],
    atoms: [{ id: "c", element: "C", x: 310, y: 310, formalCharge: 0 }], bonds: []
  };
  const document = createPhase4Document("Attached charge ink");
  const page = document.pages[0]!;
  const objects: (MoleculeObject | ElectronMarkObject)[] = [molecule];
  if (rotation !== undefined) {
    objects.push({ ...radicalMark(18, undefined, 280, 301), charge: -2, rotation,
      anchor: { kind: "atom", objectId: "mol", atomId: "c" }, atomAssociation: "explicit" });
  }
  return { page, document: applyPatches(document, [
    ...objects.map(object => ({ op: "addObject" as const, pageId: page.id, object })),
    { op: "setSelection", pageId: page.id, objectIds: [] }
  ]) };
}

describe("dragging a molecule alone to the page edge with its attached charge mark", () => {
  it.each([90, 0])("keeps every drawn part of an attached %s° 2- radical anion on the page at the left edge", rotation => {
    const { page, document } = moleculeWithAttachedAnion(rotation);
    const before = document.pages[0]!.objects.find((object): object is ElectronMarkObject => object.id === "mark")!;
    const moved = moveDocumentObject(document, "mol", { x: -500, y: 300 });
    const movedPage = moved.pages[0]!;
    const molecule = movedPage.objects.find((object): object is MoleculeObject => object.id === "mol")!;
    const mark = movedPage.objects.find((object): object is ElectronMarkObject => object.id === "mark")!;
    // The mark rides along by the molecule's own delta.
    expect(mark.x - before.x).toBeCloseTo(molecule.x - 300, 9);
    expect(mark.y).toBeCloseTo(before.y, 9);
    // The clamp stops where the mark's page-fit bound (upright frame joined with ink) meets the edge.
    expect(objectFrameBoundsForPageFit(mark).x).toBeCloseTo(0, 6);
    const boxes = drawnPartBoxes(movedPage, "mark");
    expect(boxes.some(box => box.dot)).toBe(true);
    for (const box of boxes) {
      expect(box.left).toBeGreaterThanOrEqual(-1e-3);
      expect(box.top).toBeGreaterThanOrEqual(-1e-3);
      expect(box.right).toBeLessThanOrEqual(page.width + 1e-3);
      expect(box.bottom).toBeLessThanOrEqual(page.height + 1e-3);
    }
  });

  it("clamps a molecule with no attached mark to its own frame, as before", () => {
    const { page, document } = moleculeWithAttachedAnion(undefined);
    for (const [target, expected] of [
      [{ x: -500, y: 300 }, { x: 0, y: 300 }],
      [{ x: page.width + 500, y: -500 }, { x: page.width - 20, y: 0 }]
    ] as const) {
      const molecule = moveDocumentObject(document, "mol", target).pages[0]!.objects
        .find((object): object is MoleculeObject => object.id === "mol")!;
      expect({ x: molecule.x, y: molecule.y }).toEqual(expected);
      expect(molecule.atoms[0]!.x - 10).toBe(molecule.x);
    }
  });
});
