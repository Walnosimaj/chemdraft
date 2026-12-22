import { describe, expect, it } from "vitest";
import type { ChemDraftDocument, MechanismArrowObject, MoleculeObject } from "@chemdraft/chem-core";
import { exportDocumentToSvg } from "@chemdraft/export-engine";
import { planPageSvgRender } from "@chemdraft/layout-engine";
import { elementFragments } from "@chemdraft/layout-engine/testing";
import {
  createMechanismArrowBetween, createNativeSavePayload, createPhase4Document, insertNativeSingleBondMolecule, openNativeDocument
} from "./documentWorkflow";
import { mechanismArrowKindForToolCommand } from "./documentWindow/commands/toolCommandSpecs";

type Point = { x: number; y: number };

function withArrow(kind: "half-headed" | "full-headed"): ChemDraftDocument {
  const document = insertNativeSingleBondMolecule(createPhase4Document("Arrows"), { x: 300, y: 300 });
  const molecule = document.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
  return createMechanismArrowBetween(document, kind,
    { kind: "atom", objectId: molecule.id, atomId: molecule.atoms[0]!.id },
    { kind: "atom", objectId: molecule.id, atomId: molecule.atoms[1]!.id });
}

const arrowOf = (document: ChemDraftDocument) =>
  document.pages[0]!.objects.find((object): object is MechanismArrowObject => object.type === "mechanism-arrow")!;

function head(document: ChemDraftDocument): Point[] {
  const arrow = arrowOf(document);
  const polygon = planPageSvgRender(document.pages[0]!).fragments.flatMap(elementFragments)
    .find(fragment => fragment.key === `mechanism-head-${arrow.id}`)!;
  return String(polygon.attrs.points).trim().split(/\s+/).map(pair => {
    const [x, y] = pair.split(",").map(Number);
    return { x: x!, y: y! };
  });
}

describe("the half-headed (fishhook) mechanism arrow", () => {
  it("is what the Half-Headed Arrow tool draws", () => {
    expect(mechanismArrowKindForToolCommand("tool.mechanismFishhook")).toBe("half-headed");
    expect(mechanismArrowKindForToolCommand("tool.mechanismArrow")).toBe("full-headed");
  });

  it("draws a head with one barb, on one side of the shaft, and keeps it through a native save and reopen", () => {
    const half = withArrow("half-headed");
    const [tip, ...halfBarbs] = head(half);
    const [fullTip, left, right] = head(withArrow("full-headed"));
    expect(tip).toEqual(fullTip);
    // The full head's back corners lie either side of the shaft; the half head keeps only one side.
    const back = { x: (left!.x + right!.x) / 2, y: (left!.y + right!.y) / 2 };
    const across = (point: Point) => (point.x - back.x) * (left!.x - back.x) + (point.y - back.y) * (left!.y - back.y);
    expect(across(left!)).toBeGreaterThan(0);
    expect(across(right!)).toBeLessThan(0);
    expect(halfBarbs).toHaveLength(2);
    for (const corner of halfBarbs) expect(across(corner)).toBeGreaterThan(0);
    expect(exportDocumentToSvg(half).contents).toContain('data-mechanism-arrow-kind="half-headed"');

    const reopened = openNativeDocument(createNativeSavePayload(half).contents).document!;
    expect(arrowOf(reopened)).toEqual(arrowOf(half));
    expect(head(reopened)).toEqual(head(half));
  });
});
