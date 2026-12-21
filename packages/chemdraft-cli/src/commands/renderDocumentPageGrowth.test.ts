// #655 b round 24 (review of round 23, M2): render-document draws a page through the same `exportPageGrownToContent`
// (document-workflow-core) as the desktop's Page export. A CDXML file saves its page around its drawing; switched to
// Document style, the flat nitrobenzene is drawn larger on that same page and its O− sign reaches past the right edge.
// The PDF (native page size) cut it off before; now the page grows by the export frame's margin. A document whose
// content fits is not touched, so it renders byte for byte as before.
//
// Every CDXML here is written from this file's own coordinates (points). No file is read.

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exportDocumentToSvg, ensureSvgFontsLoaded } from "@chemdraft/export-engine";
import { exportDocumentToPdf } from "@chemdraft/export-engine/pdf";
import { openChemDraftPayload } from "@chemdraft/cdx-compat";
import { DocumentStylePreset, applyPatch, serializeDocument, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { applyNativeStylePreset, exportPageGrownToContent } from "@chemdraft/document-workflow-core";
import { planMoleculeAtomLabels } from "@chemdraft/layout-engine";
import { chargeSignShapesOnPage, labelInkShapesOnPage, plannedBondStrokes } from "@chemdraft/layout-engine/testing";
import { runCli } from "../cli";
import { cropDocumentSvgToContent, renderDefaults } from "../document";
import { loadAgentDocument } from "../documentInput";
import type { CliIo } from "../output";
import { rasterizeSvgPictureWithResvg } from "../svgPictureRaster";
import { withPdfDom } from "./export";

const acsRoot = 'BondLength="14.4" LineWidth="0.6" BoldWidth="2" HashSpacing="2.5" MarginWidth="1.6" BondSpacing="18" '
  + 'ChainAngle="120" LabelFont="3" LabelSize="10" LabelFace="96" CaptionFont="3" CaptionSize="10"';
/** The flat nitrobenzene: id, position, element, charge, hydrogens, label and the label's text position. */
const atoms: [id: string, x: number, y: number, element: number, charge: number, hydrogens: number, label?: string, tx?: number, ty?: number][] = [
  ["3", 47.2, 27.529, 6, 0, 1], ["4", 32.8, 27.529, 6, 0, 1], ["5", 25.6, 40, 6, 0, 1], ["6", 32.8, 52.471, 6, 0, 1],
  ["7", 47.2, 52.471, 6, 0, 1], ["8", 54.4, 40, 6, 0, 0], ["9", 68.8, 40, 7, 1, 0, "N", 65.2, 43.6],
  ["10", 76, 52.47, 8, 0, 0, "O", 72.4, 56.07], ["11", 76, 27.53, 8, -1, 0, "O", 72.4, 31.13]
];
const bonds: [from: string, to: string, order: number][] = [
  ["3", "4", 1], ["3", "8", 2], ["4", "5", 2], ["5", "6", 1], ["6", "7", 2], ["7", "8", 1], ["8", "9", 1], ["9", "10", 2], ["9", "11", 1]
];

/** The drawing at ACS 1996 settings on a page saved around it: 86 × 62 pt. */
function openedTight(): ChemDraftDocument {
  const nodes = atoms.map(([id, x, y, element, charge, hydrogens, label, tx, ty]) => `<n id="${id}" p="${x} ${y}"`
    + (element !== 6 ? ` Element="${element}"` : "") + (charge ? ` Charge="${charge}"` : "") + ` NumHydrogens="${hydrogens}">`
    + (label ? `<t p="${tx} ${ty}" LabelJustification="Left"><s font="3" size="10" face="96">${label}</s></t>` : "") + "</n>").join("\n");
  const links = bonds.map(([from, to, order], index) => `<b id="${100 + index}" B="${from}" E="${to}" Order="${order}"/>`).join("\n");
  const opened = openChemDraftPayload(`<?xml version="1.0" encoding="UTF-8"?>
<CDXML ${acsRoot}>
<fonttable><font id="3" charset="iso-8859-1" name="Arial"/></fonttable>
<page id="1" BoundingBox="0 0 86 62"><fragment id="2">
${nodes}
${links}
</fragment></page></CDXML>`);
  expect(opened.document, JSON.stringify(opened.warnings)).toBeDefined();
  return opened.document!;
}

/** The style preset applied to the whole document, as choosing it with nothing selected does. */
function switched(document: ChemDraftDocument, presetId: string): ChemDraftDocument {
  const unselected = { ...document, selection: { ...document.selection, objectIds: [] } };
  return applyPatch(unselected, applyNativeStylePreset(unselected, presetId, "document"));
}

const moleculeOf = (document: ChemDraftDocument) =>
  document.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
type Box = { x: number; y: number; width: number; height: number };
/** Every letter's and sign's ink box and every bond line's stroke, on the page. */
function inkBoxes(molecule: MoleculeObject): Box[] {
  const plans = planMoleculeAtomLabels(molecule);
  const glyphs = [...plans.flatMap(labelInkShapesOnPage), ...plans.flatMap(chargeSignShapesOnPage)].map((shape) => shape.box);
  const strokes = plannedBondStrokes(molecule).map((stroke) => ({
    x: Math.min(stroke.x1, stroke.x2) - stroke.width / 2, y: Math.min(stroke.y1, stroke.y2) - stroke.width / 2,
    width: Math.abs(stroke.x2 - stroke.x1) + stroke.width, height: Math.abs(stroke.y2 - stroke.y1) + stroke.width }));
  return [...glyphs, ...strokes];
}
const inside = (box: Box, bounds: Box) => box.x >= bounds.x - 1e-6 && box.y >= bounds.y - 1e-6
  && box.x + box.width <= bounds.x + bounds.width + 1e-6 && box.y + box.height <= bounds.y + bounds.height + 1e-6;
/** The PDF page's size in CSS px (the page dictionary is written uncompressed). */
const mediaBox = (bytes: Uint8Array): Box => {
  const [width, height] = Buffer.from(bytes).toString("latin1").match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/)!.slice(1).map(Number) as [number, number];
  return { x: 0, y: 0, width: width / 0.75, height: height / 0.75 };
};

let directory: string;
beforeAll(async () => { directory = await mkdtemp(join(tmpdir(), "chemdraft-render-page-growth-")); });
afterAll(async () => { await rm(directory, { recursive: true, force: true }); });

async function render(document: ChemDraftDocument, name: string, extension: "svg" | "pdf") {
  const input = join(directory, `${name}.chemdraft`);
  await writeFile(input, serializeDocument(document));
  const output = join(directory, `${name}.${extension}`);
  const stdout: string[] = [];
  const io: CliIo = { stdout: (line) => stdout.push(line), stderr: () => undefined };
  const code = await runCli(["render-document", "--document", input, "--out", output], io);
  expect(code, stdout.join("\n")).toBe(0);
  return { input, bytes: await readFile(output) };
}

describe("render-document grows a page whose content has outgrown it, as the app's Page export does", { timeout: 60_000 }, () => {
  it("the switched flat nitrobenzene: the PDF's page holds every letter, sign (the O−'s '−' included) and bond", async () => {
    const document = switched(openedTight(), DocumentStylePreset.id);
    const page = document.pages[0]!;
    // The switch keeps the file's page: 86 × 62 pt.
    expect([page.width, page.height]).toEqual([86 / 0.75, 62 / 0.75]);
    const molecule = moleculeOf(document);
    const sign = planMoleculeAtomLabels(molecule).flatMap(chargeSignShapesOnPage).map((shape) => shape.box)
      .sort((a, b) => b.x + b.width - (a.x + a.width))[0]!;
    // Before round 24 the CLI's PDF kept that page, and the O− sign reached past its right edge.
    expect(sign.x + sign.width).toBeGreaterThan(page.width);

    const pdf = await render(document, "switched", "pdf");
    const pdfBounds = mediaBox(pdf.bytes);
    // The shared helper's page, to the PDF's own precision: the content's right and bottom plus the 16 px margin.
    const grown = exportPageGrownToContent(document).pages[0]!;
    expect(pdfBounds.width).toBeCloseTo(grown.width, 2);
    expect(pdfBounds.height).toBeCloseTo(grown.height, 2);
    expect(pdfBounds.width).toBeGreaterThan(page.width);
    // The page grew only to the right and bottom, so nothing moved: the drawing's own boxes are the PDF's.
    expect(moleculeOf(exportPageGrownToContent(document)).atoms).toEqual(molecule.atoms);
    // What render-document drew: the document as it reads the file back.
    const loaded = moleculeOf((await loadAgentDocument(pdf.input)).document!);
    const boxes = inkBoxes(loaded);
    expect(boxes.length).toBeGreaterThan(molecule.bonds.length);
    for (const box of [...boxes, sign]) expect(inside(box, pdfBounds), JSON.stringify(box)).toBe(true);
    // SVG and PNG are cropped to their content with --padding, never drawn at the page, so the page's size could not
    // cut them off before round 24 either; there is nothing to assert for them here.
  });

  it("a drawing that fits its page renders byte for byte as before", async () => {
    const document = openedTight();
    // The shared helper returns the very same document, so nothing downstream can change.
    expect(exportPageGrownToContent(document)).toBe(document);

    const pdf = await render(document, "fits", "pdf");
    const loaded = (await loadAgentDocument(pdf.input)).document!;
    expect(exportPageGrownToContent(loaded)).toBe(loaded);
    expect(mediaBox(pdf.bytes).width).toBeCloseTo(86 / 0.75, 3);
    expect(mediaBox(pdf.bytes).height).toBeCloseTo(62 / 0.75, 3);
    // The PDF and SVG render-document wrote before round 24: the loaded document, exported without the helper.
    const before = await withPdfDom((domParser) => exportDocumentToPdf(loaded, { domParser, rasterizeSvgPicture: rasterizeSvgPictureWithResvg }));
    // jsPDF writes a random file /ID and the clock's /CreationDate (and /ModDate, if any) per export, so two exports
    // of one document differ there and nowhere else; the export options pin neither, so both are stripped.
    const withoutIdAndDates = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1")
      .replace(/\/ID \[ <[0-9A-F]+> <[0-9A-F]+> \]/g, "/ID")
      .replace(/\/(CreationDate|ModDate) \([^)]*\)/g, "/$1");
    const written = Buffer.from(pdf.bytes).toString("latin1");
    expect(written).toMatch(/\/ID \[ <[0-9A-F]+> <[0-9A-F]+> \]/);
    expect(written).toMatch(/\/CreationDate \(D:\d{14}/);
    expect(withoutIdAndDates(pdf.bytes)).toBe(withoutIdAndDates(before.bytes));

    const svg = await render(document, "fits", "svg");
    await ensureSvgFontsLoaded(loaded);
    const exported = exportDocumentToSvg(loaded, { background: "#ffffff" });
    const previous = cropDocumentSvgToContent(exported.contents, loaded, renderDefaults.padding, "white", true, "fit").svg;
    expect(svg.bytes.toString("utf8")).toBe(previous);
  });
});
