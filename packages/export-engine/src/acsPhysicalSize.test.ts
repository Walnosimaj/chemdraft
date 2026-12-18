// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
  Acs1996StylePreset,
  RscJournalStylePreset,
  applyPatches,
  createEmptyDocument,
  pageLayoutSvgSize,
  type ChemDraftDocument,
  type ChemDraftStylePreset,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { applyNativeStylePreset } from "@chemdraft/document-workflow-core";
import { exportDocumentToCdxml, exportDocumentToSvg } from "./index";
import { exportDocumentToPdf } from "./pdf";

function physicalLengthInPoints(length: string): number {
  const match = length.match(/^([\d.]+)(in|mm|px|pt)?$/);
  if (!match) throw new Error(`Unrecognized physical length: ${length}`);
  const value = Number(match[1]);
  switch (match[2] ?? "px") {
    case "in": return value * 72;
    case "mm": return value * 72 / 25.4;
    case "pt": return value;
    case "px": return value * 0.75;
  }
  throw new Error(`Unrecognized physical length: ${length}`);
}

function physicalMolecule(): MoleculeObject {
  const atoms = Array.from({ length: 6 }, (_, index) => {
    const angle = index * Math.PI / 3;
    return {
      id: `ring-${index}`,
      element: "C",
      x: 150 + 30 * Math.cos(angle),
      y: 160 + 30 * Math.sin(angle),
      formalCharge: 0
    };
  });
  atoms.push(
    { id: "ethyl-a", element: "C", x: 300, y: 160, formalCharge: 0 },
    { id: "ethyl-b", element: "C", x: 330, y: 160, formalCharge: 0 },
    { id: "methyl", element: "C", x: 300, y: 260, formalCharge: 0 },
    { id: "oxygen", element: "O", x: 330, y: 260, formalCharge: 0 }
  );
  return {
    id: "physical",
    type: "molecule",
    x: 100,
    y: 100,
    width: 250,
    height: 200,
    rotation: 0,
    style: { bondLengthPx: 30 },
    structureFormat: "unknown",
    structure: "",
    atoms,
    bonds: [
      ...Array.from({ length: 6 }, (_, index) => ({
        id: `ring-bond-${index}`,
        fromAtomId: `ring-${index}`,
        toAtomId: `ring-${(index + 1) % 6}`,
        order: index % 2 === 0 ? "double" as const : "single" as const
      })),
      { id: "ethane", fromAtomId: "ethyl-a", toAtomId: "ethyl-b", order: "single" },
      { id: "methanol", fromAtomId: "methyl", toAtomId: "oxygen", order: "single" }
    ],
    superatoms: [],
    rGroups: []
  };
}

function documentWithPreset(preset: ChemDraftStylePreset): ChemDraftDocument {
  const document = createEmptyDocument();
  document.pages[0]!.objects = [physicalMolecule()];
  document.selection.objectIds = ["physical"];
  const plan = applyNativeStylePreset(document, preset.id, "selection");
  return applyPatches(document, plan.patches);
}

function molecule(document: ChemDraftDocument): MoleculeObject {
  const object = document.pages[0]!.objects[0];
  if (object?.type !== "molecule") throw new Error("Missing physical molecule");
  return object;
}

function modelBondLength(document: ChemDraftDocument, bondId: string): number {
  const object = molecule(document);
  const bond = object.bonds.find(candidate => candidate.id === bondId)!;
  const from = object.atoms.find(atom => atom.id === bond.fromAtomId)!;
  const to = object.atoms.find(atom => atom.id === bond.toAtomId)!;
  return Math.hypot(to.x - from.x, to.y - from.y);
}

function svgBond(svg: Document) {
  const line = svg.querySelector('line[data-bond-id="ethane"][data-bond-segment="primary"]');
  if (!line) throw new Error("Missing exported ethane line");
  return {
    length: Math.hypot(
      Number(line.getAttribute("x2")) - Number(line.getAttribute("x1")),
      Number(line.getAttribute("y2")) - Number(line.getAttribute("y1"))
    ),
    strokeWidth: Number(line.getAttribute("stroke-width"))
  };
}

function svgPointsPerUnit(svg: Document): number {
  const root = svg.documentElement;
  const viewBox = (root.getAttribute("viewBox") ?? "").split(/\s+/).map(Number);
  return physicalLengthInPoints(root.getAttribute("width") ?? "") / viewBox[2]!;
}

function expectPoints(actual: number, expected: number, context: string) {
  expect(Math.abs(actual - expected), `${context}: ${actual} pt`).toBeLessThanOrEqual(0.01);
}

describe("publisher preset physical export size", () => {
  it("keeps ACS bonds at 14.4 pt in the page, SVG, PDF and CDXML, with 0.6 pt lines and 10 pt labels", async () => {
    const document = documentWithPreset(Acs1996StylePreset);
    const page = document.pages[0]!;
    const units = modelBondLength(document, "ethane");
    expect(units).toBeCloseTo(19.2, 12);
    const pagePointsPerUnit = physicalLengthInPoints(pageLayoutSvgSize(page.layout).width) / page.width;
    expectPoints(units * pagePointsPerUnit, 14.4, "page model");

    const svgText = exportDocumentToSvg(document).contents;
    const svg = new DOMParser().parseFromString(svgText, "image/svg+xml");
    const svgScale = svgPointsPerUnit(svg);
    const bond = svgBond(svg);
    expectPoints(bond.length * svgScale, 14.4, "SVG bond");
    expectPoints(bond.strokeWidth * svgScale, 0.6, "SVG line width");
    const label = svg.querySelector("g[data-atom-label]");
    expectPoints(Number(label?.getAttribute("font-size")) * svgScale, 10, "SVG label font");

    const context = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const bbox = Object.getOwnPropertyDescriptor(SVGElement.prototype, "getBBox");
    Object.defineProperty(SVGElement.prototype, "getBBox", {
      configurable: true,
      value: () => ({ x: 0, y: 0, width: 20, height: 16 })
    });
    try {
      const result = await exportDocumentToPdf(document, { compress: false });
      const pdf = Buffer.from(result.bytes).toString("latin1");
      const mediaBox = pdf.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
      expect(mediaBox).not.toBeNull();
      const pdfPointsPerUnit = Number(mediaBox![1]) / page.width;
      const strokes = [...pdf.matchAll(/([-\d.]+) ([-\d.]+) m\n([-\d.]+) ([-\d.]+) l\nS/g)]
        .map(match => Math.hypot(Number(match[3]) - Number(match[1]), Number(match[4]) - Number(match[2])) * pdfPointsPerUnit);
      expect(strokes.some(length => Math.abs(length - 14.4) <= 0.01), `PDF stroke lengths: ${strokes.join(", ")}`).toBe(true);
    } finally {
      context.mockRestore();
      if (bbox) Object.defineProperty(SVGElement.prototype, "getBBox", bbox);
      else Reflect.deleteProperty(SVGElement.prototype, "getBBox");
    }

    const cdxml = new DOMParser().parseFromString(
      exportDocumentToCdxml(document).contents,
      "application/xml"
    );
    const atoms = new Map([...cdxml.querySelectorAll("n")].map(atom => [atom.getAttribute("id"), atom.getAttribute("p")?.split(/\s+/).map(Number)]));
    const cdxmlBond = cdxml.querySelector("b");
    const from = atoms.get(cdxmlBond?.getAttribute("B") ?? null);
    const to = atoms.get(cdxmlBond?.getAttribute("E") ?? null);
    expect(from).toBeDefined();
    expect(to).toBeDefined();
    expectPoints(Math.hypot(to![0]! - from![0]!, to![1]! - from![1]!), 14.4, "CDXML bond");
  });

  it("keeps RSC bonds at 12.2 pt in SVG", () => {
    const document = documentWithPreset(RscJournalStylePreset);
    const svg = new DOMParser().parseFromString(exportDocumentToSvg(document).contents, "image/svg+xml");
    const scale = svgPointsPerUnit(svg);
    const bond = svgBond(svg);

    expectPoints(modelBondLength(document, "ethane") * 0.75, 12.2, "RSC page model");
    expectPoints(bond.length * scale, 12.2, "RSC SVG bond");
    expectPoints(bond.strokeWidth * scale, 0.5, "RSC SVG line width");
    const label = svg.querySelector("g[data-atom-label]");
    expectPoints(Number(label?.getAttribute("font-size")) * scale, 7, "RSC SVG label font");
  });
});
