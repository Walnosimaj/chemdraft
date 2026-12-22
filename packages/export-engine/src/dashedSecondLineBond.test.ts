// @vitest-environment jsdom
// A double bond with one dashed line (bondStyle "dashed-second-line") dashes exactly one of its two lines in Export
// SVG and in PDF; a plain double dashes none and a both-lines-dashed double dashes both.

import { applyPatch, createEmptyDocument, type ChemDraftDocument, type MoleculeBond, type MoleculeObject } from "@chemdraft/chem-core";
import { describe, expect, it, vi } from "vitest";
import { exportDocumentToPdf } from "./pdf";
import { exportDocumentToSvg } from "./svg";

const timestamp = "2026-12-22T00:00:00.000Z";
type BondStyle = NonNullable<MoleculeBond["display"]>["bondStyle"];

/** A level C=C from (100, 200) to (180, 200) between two single bonds, its second line on the left. */
function document(bondStyle: BondStyle): ChemDraftDocument {
  const carbon = (id: string, x: number, y: number) => ({ id, element: "C", x, y, formalCharge: 0 });
  const object: MoleculeObject = {
    id: "m", type: "molecule", x: 0, y: 0, width: 400, height: 400, rotation: 0,
    structureFormat: "smiles", structure: "", superatoms: [], rGroups: [], style: {},
    atoms: [carbon("a", 100, 200), carbon("b", 180, 200), carbon("p", 60, 240), carbon("q", 220, 160)],
    bonds: [
      { id: "ab", fromAtomId: "a", toAtomId: "b", order: "double",
        display: { doubleBondSide: "left", ...(bondStyle ? { bondStyle } : {}) } },
      { id: "pa", fromAtomId: "p", toAtomId: "a", order: "single" },
      { id: "bq", fromAtomId: "b", toAtomId: "q", order: "single" }
    ]
  };
  return applyPatch(createEmptyDocument({ now: timestamp }), { op: "addObject", pageId: "page_001", object }, { now: timestamp });
}

const attribute = (attributes: string, name: string) => attributes.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))?.[1];

function svgBondLines(bondStyle: BondStyle) {
  const svg = exportDocumentToSvg(document(bondStyle)).contents;
  return [...svg.matchAll(/<line\b([^>]*\bdata-bond-id="ab"[^>]*)\/?>/g)].map(([, attributes]) => ({
    segment: attribute(attributes!, "data-bond-segment"),
    y: Number(attribute(attributes!, "y1")),
    dashed: attribute(attributes!, "stroke-dasharray") !== undefined
  })).filter(line => line.segment === "primary" || line.segment === "secondary");
}

/** Stroked lines in an uncompressed jsPDF page, with their dash array when one is set. */
function pdfLines(pdf: string) {
  const blocks = [...pdf.matchAll(/q\n[\d.]+ w\n[\d.]+ G\n(?:\[([^\]]*)\] ([\d.]+) d\n)?([\d.-]+ [\d.-]+ [\d.-]+ [\d.-]+ [\d.-]+ [\d.-]+) cm\n([\d.-]+) ([\d.-]+) m\n([\d.-]+) ([\d.-]+) l\nS\n/g)];
  return blocks.map(([, dashes, , , x1, y1, x2, y2]) => ({
    dashed: dashes !== undefined, x1: Number(x1), y1: Number(y1), x2: Number(x2), y2: Number(y2)
  }));
}

async function pdfLevelLines(bondStyle: BondStyle) {
  const canvasContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  try {
    const result = await exportDocumentToPdf(document(bondStyle), { domParser: new DOMParser(), compress: false });
    // Only the double bond's lines are level.
    return pdfLines(Buffer.from(result.bytes).toString("latin1")).filter(line => Math.abs(line.y1 - line.y2) < 1e-6);
  } finally { canvasContext.mockRestore(); }
}

describe("a double bond with one dashed line in exports", () => {
  it("SVG: the second line is dashed and the first is solid", () => {
    const lines = svgBondLines("dashed-second-line");
    expect(lines).toHaveLength(2);
    expect(lines.find(line => line.segment === "primary")).toMatchObject({ y: 200, dashed: false });
    expect(lines.find(line => line.segment === "secondary")).toMatchObject({ dashed: true });
    expect(svgBondLines(undefined).filter(line => line.dashed)).toHaveLength(0);
    expect(svgBondLines("dashed").filter(line => line.dashed)).toHaveLength(2);
  });

  it("PDF: exactly one of the two lines carries a dash array, the offset one", async () => {
    const lines = await pdfLevelLines("dashed-second-line");
    expect(lines).toHaveLength(2);
    const dashed = lines.filter(line => line.dashed);
    expect(dashed).toHaveLength(1);
    const solid = lines.find(line => !line.dashed)!;
    expect(solid.y1).toBeCloseTo(200, 3);
    expect(Math.abs(dashed[0]!.y1 - 200)).toBeGreaterThan(1);
    expect((await pdfLevelLines(undefined)).filter(line => line.dashed)).toHaveLength(0);
    expect((await pdfLevelLines("dashed")).filter(line => line.dashed)).toHaveLength(2);
  });
});
