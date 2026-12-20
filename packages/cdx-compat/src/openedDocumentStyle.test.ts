// #655 b round 21 (ledger: cdxml-import-ignores-file-acs-settings): a CDXML or CDX file's root drawing settings are
// the opened document's drawing style. A file drawn with ACS 1996 settings (14.4 pt bonds, 10 pt labels) used to open
// with the base style's 15 px letters and 2 px lines at its 19.2 px bonds, which left the bonds next to labels as
// stubs. It now opens in the matching preset, as choosing that preset would style it, and its coordinates and
// chemistry are exactly what they were.
//
// Every CDXML here is written from this file's own coordinates (points); the existing fixtures are read from
// packages/fixtures. No private reference file is read.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  Acs1996StylePreset, DefaultNativeTextStyle, DocumentStylePreset, RscJournalStylePreset, cdxmlImportedStylePresetId, moleculeToMolfileV2000,
  nativeDrawingStyleFromObjectStyle, stylePresetToObjectStyle, type ChemDraftDocument, type MoleculeObject
} from "@chemdraft/chem-core";
import { nativeBondOrderResolution } from "@chemdraft/layout-engine";
import { resetRdkitForTesting } from "../../rdkit-adapter/src/conformer";
import { computeStructureIdentifiers } from "../../rdkit-adapter/src/identifiers";
import { installRealRdkitModuleLoader } from "../../rdkit-adapter/src/testing";
import {
  CdxmlOpenedDocumentStylePresetId, cdxmlPresetMatchTolerance, exportDocumentToCdx, importCdx, openChemDraftPayload
} from "./index";

beforeAll(() => installRealRdkitModuleLoader());
afterAll(() => resetRdkitForTesting());

const pt = 4 / 3;

/** The root settings a file drawn with ACS 1996 settings states, as a drawing program writes them. */
const acsRoot = 'BondLength="14.4" LineWidth="0.6" BoldWidth="2" HashSpacing="2.5" MarginWidth="1.6" BondSpacing="18" '
  + 'ChainAngle="120" LabelFont="3" LabelSize="10" LabelFace="96" CaptionFont="3" CaptionSize="10"';

interface FileAtom { id: string; p: [number, number]; element?: number; charge?: number; isotope?: number; hydrogens: number; label?: string; t?: [number, number] }

function cdxml(root: string, atoms: readonly FileAtom[], bonds: readonly [string, string, number, string?][]): string {
  const nodes = atoms.map((atom) => `<n id="${atom.id}" p="${atom.p.join(" ")}"`
    + (atom.element ? ` Element="${atom.element}"` : "") + (atom.charge ? ` Charge="${atom.charge}"` : "")
    + (atom.isotope ? ` Isotope="${atom.isotope}"` : "") + ` NumHydrogens="${atom.hydrogens}">`
    + (atom.label ? `<t p="${atom.t!.join(" ")}" LabelJustification="Left"><s font="3" size="10" face="96">${atom.label}</s></t>` : "")
    + "</n>").join("\n");
  const links = bonds.map(([from, to, order, display], index) =>
    `<b id="${100 + index}" B="${from}" E="${to}" Order="${order}"${display ? ` Display="${display}"` : ""}/>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<CDXML ${root}>
<fonttable><font id="3" charset="iso-8859-1" name="Arial"/></fonttable>
<page id="1"><fragment id="2">
${nodes}
${links}
</fragment></page></CDXML>`;
}

const nitroBonds: [string, string, number][] = [
  ["3", "4", 1], ["3", "8", 2], ["4", "5", 2], ["5", "6", 1], ["6", "7", 2], ["7", "8", 1], ["8", "9", 1], ["9", "10", 2], ["9", "11", 1]
];

/** The four shapes of the pictures the owner rejected, each at ACS geometry, from this file's own coordinates. */
const shapes: Record<string, [FileAtom[], [string, string, number, string?][]]> = {
  // A rotated nitrobenzene, a 3D model's projection.
  "rotated nitrobenzene": [[
    { id: "3", p: [40.9691, 19.7124], hydrogens: 1 }, { id: "4", p: [26.6534, 18], hydrogens: 1 },
    { id: "5", p: [18, 29.4638], hydrogens: 1 }, { id: "6", p: [23.5766, 42.66], hydrogens: 1 },
    { id: "7", p: [37.8405, 44.4909], hydrogens: 1 }, { id: "8", p: [46.5067, 32.9984], hydrogens: 0 },
    { id: "9", p: [61.5215, 34.8601], element: 7, charge: 1, hydrogens: 0, label: "N", t: [57.9115, 38.4401] },
    { id: "10", p: [65.9852, 46.7311], element: 8, hydrogens: 0, label: "O", t: [62.0952, 50.3111] },
    { id: "11", p: [68.8673, 24.4273], element: 8, charge: -1, hydrogens: 0, label: "O", t: [64.9773, 28.0073] }
  ], nitroBonds],
  // An 18O-labelled, wedged 1-aminoethanol: an isotope, a stereo bond and multi-letter labels.
  "labelled aminoethanol": [[
    { id: "3", p: [20, 40], hydrogens: 3 }, { id: "4", p: [32.47, 32.8], hydrogens: 1 },
    { id: "5", p: [44.94, 40], element: 7, hydrogens: 2, label: "NH2", t: [41.34, 43.6] },
    { id: "6", p: [32.47, 18.4], element: 8, isotope: 18, hydrogens: 1, label: "OH", t: [28.87, 22] }
  ], [["3", "4", 1], ["4", "5", 1], ["4", "6", 1, "WedgeBegin"]]],
  // The same nitrobenzene at ideal angles.
  "flat nitrobenzene": [[
    { id: "3", p: [47.2, 27.529], hydrogens: 1 }, { id: "4", p: [32.8, 27.529], hydrogens: 1 },
    { id: "5", p: [25.6, 40], hydrogens: 1 }, { id: "6", p: [32.8, 52.471], hydrogens: 1 },
    { id: "7", p: [47.2, 52.471], hydrogens: 1 }, { id: "8", p: [54.4, 40], hydrogens: 0 },
    { id: "9", p: [68.8, 40], element: 7, charge: 1, hydrogens: 0, label: "N", t: [65.2, 43.6] },
    { id: "10", p: [76, 52.47], element: 8, hydrogens: 0, label: "O", t: [72.4, 56.07] },
    { id: "11", p: [76, 27.53], element: 8, charge: -1, hydrogens: 0, label: "O", t: [72.4, 31.13] }
  ], nitroBonds],
  // Silver methanesulfonate, Ag+ bonded to the O-.
  "silver sulfonate": [[
    { id: "3", p: [46.5085, 26.5747], hydrogens: 3 },
    { id: "4", p: [35.0694, 29.0993], element: 16, hydrogens: 0, label: "S", t: [31.7344, 32.6793] },
    { id: "5", p: [37.8906, 39.5374], element: 8, hydrogens: 0, label: "O", t: [34.0006, 43.1174] },
    { id: "6", p: [31.7497, 18], element: 8, hydrogens: 0, label: "O", t: [27.8597, 21.58] },
    { id: "7", p: [24.4775, 33.0627], element: 8, charge: -1, hydrogens: 0, label: "O", t: [20.5875, 36.6427] },
    { id: "8", p: [18, 49.6768], element: 47, charge: 1, hydrogens: 0, label: "Ag", t: [11.885, 53.2568] }
  ], [["3", "4", 1], ["4", "5", 2], ["4", "6", 2], ["4", "7", 1], ["7", "8", 1]]]
};

function open(contents: string): ChemDraftDocument {
  const result = openChemDraftPayload(contents);
  expect(result.document, JSON.stringify(result.warnings)).toBeDefined();
  return result.document!;
}

const molecules = (document: ChemDraftDocument) =>
  document.pages.flatMap((page) => page.objects.filter((object): object is MoleculeObject => object.type === "molecule"));

/** The drawing-style keys root settings decide on a molecule: a preset's, which include the bond margin. */
const drawingStyleKeys = new Set(Object.keys(stylePresetToObjectStyle(Acs1996StylePreset)));

/** The document with every style the root settings decide taken out: what must not change when they apply. Other
 *  molecule style (atom and bond colours) stays in the comparison. */
function withoutDrawingStyle(document: ChemDraftDocument) {
  return {
    ...document,
    styles: {},
    pages: document.pages.map((page) => ({ ...page, objects: page.objects.map((object) => object.type === "molecule"
      ? { ...object, style: Object.fromEntries(Object.entries(object.style).filter(([key]) => !drawingStyleKeys.has(key))) }
      : object) }))
  };
}

async function canonicalSmiles(molecule: MoleculeObject): Promise<string> {
  const molfile = moleculeToMolfileV2000(molecule, {
    fromDocFrame: true, kekuleBondOrders: nativeBondOrderResolution(molecule.atoms, molecule.bonds).kekuleOrders
  }).contents;
  const result = await computeStructureIdentifiers(molfile);
  if (!result?.smiles) throw new Error("RDKit could not canonicalize the molecule");
  return result.smiles;
}

describe("a file's root drawing settings are the opened document's style", () => {
  it.each(Object.keys(shapes))("the %s, drawn with ACS 1996 settings, opens in the ACS 1996 preset", (name) => {
    const [atoms, bonds] = shapes[name]!;
    const document = open(cdxml(acsRoot, atoms, bonds));
    // Every structure takes the preset as choosing it writes it, and the document's defaults are the preset's.
    for (const molecule of molecules(document)) expect(molecule.style).toEqual(stylePresetToObjectStyle(Acs1996StylePreset));
    expect(document.styles.drawing).toEqual(nativeDrawingStyleFromObjectStyle({ ...Acs1996StylePreset.drawing }));
    expect(document.styles.text).toEqual({ ...DefaultNativeTextStyle, fontFamily: Acs1996StylePreset.drawing.atomLabelFontFamily,
      fontSizePx: Acs1996StylePreset.drawing.atomLabelFontSizePx, fontWeight: Acs1996StylePreset.drawing.atomLabelFontWeight });
  });

  it.each(Object.keys(shapes))("the %s keeps its coordinates and chemistry exactly", async (name) => {
    const [atoms, bonds] = shapes[name]!;
    const styled = open(cdxml(acsRoot, atoms, bonds));
    const unstyled = open(cdxml("", atoms, bonds));
    // Atoms (positions, elements, charges, isotopes, hydrogens), bonds (orders, wedges), frames and every other
    // object are identical; only the style the root settings decide differs.
    expect(withoutDrawingStyle(styled)).toEqual(withoutDrawingStyle(unstyled));
    const [before] = molecules(unstyled);
    const [after] = molecules(styled);
    expect(after!.atoms).toEqual(before!.atoms);
    expect(after!.bonds).toEqual(before!.bonds);
    expect(await canonicalSmiles(after!)).toBe(await canonicalSmiles(before!));
  }, 60000);

  it("values within the match tolerance still open in the preset; a value past it opens as the file's own style", () => {
    const [atoms, bonds] = shapes["flat nitrobenzene"]!;
    const near = acsRoot.replace('BondLength="14.4"', 'BondLength="14.43"').replace('LineWidth="0.6"', 'LineWidth="0.605"');
    expect(molecules(open(cdxml(near, atoms, bonds)))[0]!.style).toEqual(stylePresetToObjectStyle(Acs1996StylePreset));
    expect(cdxmlPresetMatchTolerance.lengthPt).toBeLessThan(0.05);

    const thicker = open(cdxml(acsRoot.replace('LineWidth="0.6"', 'LineWidth="0.65"'), atoms, bonds));
    const style = molecules(thicker)[0]!.style;
    // ACS 1996 in every other setting, at the file's line width, and named as the file's own style stated over ACS 1996
    // (#655 b round 23: drawn by ACS 1996's rules).
    expect(style).toEqual({ ...stylePresetToObjectStyle(Acs1996StylePreset), stylePresetId: cdxmlImportedStylePresetId(Acs1996StylePreset.id),
      bondStrokeWidthPx: Number((0.65 * pt).toFixed(4)) });
    expect((thicker.styles.drawing as { stylePresetId: string }).stylePresetId).toBe(cdxmlImportedStylePresetId(Acs1996StylePreset.id));
  });

  it("a file at another preset's geometry opens in that preset", () => {
    const [atoms, bonds] = shapes["flat nitrobenzene"]!;
    const rsc = 'BondLength="12.2" LineWidth="0.5" BoldWidth="1.6" HashSpacing="1.8" BondSpacing="20" LabelFont="3" LabelSize="7"';
    expect(molecules(open(cdxml(rsc, atoms, bonds)))[0]!.style).toEqual(stylePresetToObjectStyle(RscJournalStylePreset));
  });

  it("a file matching no preset opens with its stated settings over Document style", () => {
    const [atoms, bonds] = shapes["flat nitrobenzene"]!;
    const own = open(cdxml('BondLength="30" LineWidth="1" BoldWidth="4" HashSpacing="2.7" MarginWidth="2" BondSpacing="12" '
      + 'LabelFont="3" LabelSize="12" LabelFace="1"', atoms, bonds));
    expect(molecules(own)[0]!.style).toEqual({
      ...stylePresetToObjectStyle(DocumentStylePreset), stylePresetId: CdxmlOpenedDocumentStylePresetId,
      bondLengthPx: 40, bondStrokeWidthPx: 1.3333, bondBoldWidthPx: 5.3333, bondHashSpacingPx: 3.6,
      bondMarginWidthPx: 2.6667, atomLabelBondClearancePx: 2.6667, bondSpacingMode: "percent", bondSpacingPercent: 12,
      multipleBondGapPx: 4.8, atomLabelFontSizePx: 16, atomLabelFontWeight: 700, atomLabelFontStyle: "normal"
    });
  });

  it("a page, group or fragment MarginWidth that differs from the root's stays that molecule's", () => {
    const [atoms, bonds] = shapes["flat nitrobenzene"]!;
    const contents = cdxml(acsRoot, atoms, bonds).replace('<fragment id="2">', '<fragment id="2" MarginWidth="1">');
    expect(molecules(open(contents))[0]!.style).toEqual({ ...stylePresetToObjectStyle(Acs1996StylePreset),
      bondMarginWidthPx: 1.3333, atomLabelBondClearancePx: 1.3333 });
  });

  it("a file with no BondLength opens as before, and names the settings it did not apply", () => {
    const [atoms, bonds] = shapes["flat nitrobenzene"]!;
    const result = openChemDraftPayload(cdxml('LineWidth="0.6" LabelFont="3" LabelSize="10"', atoms, bonds));
    expect(molecules(result.document!)[0]!.style).toEqual({});
    expect(result.document!.styles).toEqual({});
    expect(result.warnings.find((warning) => warning.code === "cdxml.document_style_without_bond_length")?.message)
      .toBe("CDXML document states LineWidth, LabelFont, LabelSize but no usable BondLength, so its drawing settings were not applied as the document's style.");
    expect(molecules(open(cdxml("", atoms, bonds)))[0]!.style).toEqual({});
  });

  it("an unusable setting is named and left out, and the rest still apply", () => {
    const [atoms, bonds] = shapes["flat nitrobenzene"]!;
    const result = openChemDraftPayload(cdxml(acsRoot.replace('LineWidth="0.6"', 'LineWidth="thick"'), atoms, bonds));
    expect(result.warnings.find((warning) => warning.code === "cdxml.document_style_value_invalid")?.message)
      .toBe('CDXML document setting LineWidth="thick" is not usable (expected a number from 0.05 to 20); it was not applied to the document\'s drawing style.');
    expect(molecules(result.document!)[0]!.style).toEqual(stylePresetToObjectStyle(Acs1996StylePreset));
  });

  it("a binary CDX carrying the same settings opens in the preset too", () => {
    const [atoms, bonds] = shapes["silver sulfonate"]!;
    const source = open(cdxml("", atoms, bonds));
    const bytes = exportDocumentToCdx(source, { documentStyle: { bondLengthPt: 14.4, lineWidthPt: 0.6, boldWidthPt: 2,
      hashSpacingPt: 2.5, marginWidthPt: 1.6, bondSpacingPercent: 18, labelFontName: "Arial", labelSizePt: 10, labelFace: 96 } }).bytes;
    const opened = importCdx(bytes).document!;
    expect(opened.styles.drawing).toEqual(nativeDrawingStyleFromObjectStyle({ ...Acs1996StylePreset.drawing }));
    for (const molecule of molecules(opened)) expect(molecule.style).toEqual(stylePresetToObjectStyle(Acs1996StylePreset));
    const plain = importCdx(exportDocumentToCdx(source).bytes).document!;
    expect(withoutDrawingStyle(opened)).toEqual(withoutDrawingStyle(plain));
  });
});

describe("every CDXML fixture keeps its objects, coordinates and chemistry when its root states ACS 1996 settings", () => {
  const directory = join(__dirname, "../../fixtures/cdxml");
  const styleAttributes = /\s(?:BondLength|LineWidth|BoldWidth|HashSpacing|MarginWidth|BondSpacing|ChainAngle|LabelFont|LabelSize|LabelFace|CaptionFont|CaptionSize|CaptionFace)="[^"]*"/g;
  const files = readdirSync(directory).filter((file) => file.endsWith(".cdxml")).sort();

  it.each(files)("%s", (file) => {
    const source = readFileSync(join(directory, file), "utf8");
    const rootTag = /<CDXML\b[^>]*>/.exec(source);
    if (!rootTag) return;
    const bare = rootTag[0].replace(styleAttributes, "");
    // No LabelFont here: a fixture's font table need not hold an id 3. No LineWidth or BoldWidth either: a root
    // LineWidth has always been the default stroke of the file's curves and shapes, which is not what this checks.
    const acs = bare.replace(/<CDXML\b/, '<CDXML BondLength="14.4" HashSpacing="2.5" MarginWidth="1.6" BondSpacing="18" LabelSize="10"');
    const unstyled = openChemDraftPayload(source.replace(rootTag[0], bare));
    const styled = openChemDraftPayload(source.replace(rootTag[0], acs));
    expect(Boolean(styled.document)).toBe(Boolean(unstyled.document));
    if (!styled.document || !unstyled.document) return;
    for (const molecule of molecules(styled.document)) expect(molecule.style.stylePresetId).toBe(Acs1996StylePreset.id);
    expect(withoutDrawingStyle(styled.document)).toEqual(withoutDrawingStyle(unstyled.document));
  });
});
