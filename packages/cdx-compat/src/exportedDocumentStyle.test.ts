// #655 b round 22 (review of round 21, M2): CDXML export declares the document's own drawing style on the root
// element, so a file exported without the embedded native document reopens in the same style. Before, only a caller's
// explicit `documentStyle` was written there: an ACS 1996 drawing reopened in the base style, while every fragment
// carried a MarginWidth the source never stated (the document style's margin, repeated per structure).
//
// Every CDXML here is written from this file's own coordinates (points). No file is read.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  Acs1996StylePreset, CdxmlImportedStylePresetId, DefaultNativeDrawingStyle, DocumentStylePreset, SketchStylePreset, createEmptyDocument, moleculeToMolfileV2000,
  nativeDrawingStyleFromObjectStyle, stylePresetToObjectStyle, type ChemDraftDocument, type GraphicObject, type MoleculeObject
} from "@chemdraft/chem-core";
import { nativeBondOrderResolution, planPageSvgRender } from "@chemdraft/layout-engine";
import { elementFragments } from "@chemdraft/layout-engine/testing";
import { resetRdkitForTesting } from "../../rdkit-adapter/src/conformer";
import { computeStructureIdentifiers } from "../../rdkit-adapter/src/identifiers";
import { installRealRdkitModuleLoader } from "../../rdkit-adapter/src/testing";
import { cdxmlDocumentStyleFromNativeDrawing, exportDocumentToCdx, exportDocumentToCdxml, importCdx, openChemDraftPayload } from "./index";

beforeAll(() => installRealRdkitModuleLoader());
afterAll(() => resetRdkitForTesting());

const acsRoot = 'BondLength="14.4" LineWidth="0.6" BoldWidth="2" HashSpacing="2.5" MarginWidth="1.6" BondSpacing="18" '
  + 'ChainAngle="120" LabelFont="3" LabelSize="10" LabelFace="96" CaptionFont="3" CaptionSize="10"';
const ownRoot = 'BondLength="30" LineWidth="1" BoldWidth="4" HashSpacing="2.7" MarginWidth="2" BondSpacing="12" '
  + 'LabelFont="3" LabelSize="12" LabelFace="1"';

/** An 18O-labelled, wedged and hashed 2-amino-2-propanol beside a nitrobenzene, at ACS geometry: isotopes,
 *  charges, stereo bonds, ring and exocyclic double bonds, and multi-letter labels. */
const atoms: [id: string, x: number, y: number, element?: number, charge?: number, isotope?: number, hydrogens?: number, label?: string][] = [
  ["3", 20, 40, 6, 0, 0, 3], ["4", 32.47, 32.8, 6, 0, 0, 0], ["5", 44.94, 40, 7, 0, 0, 2, "NH2"],
  ["6", 32.47, 18.4, 8, 0, 18, 1, "OH"], ["7", 20, 25.6, 6, 0, 0, 3],
  ["13", 107.2, 27.529, 6, 0, 0, 1], ["14", 92.8, 27.529, 6, 0, 0, 1], ["15", 85.6, 40, 6, 0, 0, 1], ["16", 92.8, 52.471, 6, 0, 0, 1],
  ["17", 107.2, 52.471, 6, 0, 0, 1], ["18", 114.4, 40, 6, 0, 0, 0], ["19", 128.8, 40, 7, 1, 0, 0, "N"],
  ["20", 136, 52.47, 8, 0, 0, 0, "O"], ["21", 136, 27.53, 8, -1, 0, 0, "O"]
];
const bonds: [from: string, to: string, order: number, display?: string][] = [
  ["3", "4", 1], ["4", "5", 1], ["4", "6", 1, "WedgeBegin"], ["4", "7", 1, "WedgedHashBegin"],
  ["13", "14", 1], ["13", "18", 2], ["14", "15", 2], ["15", "16", 1], ["16", "17", 2], ["17", "18", 1], ["18", "19", 1],
  ["19", "20", 2], ["19", "21", 1]
];

function cdxml(root: string, extra = ""): string {
  const nodes = atoms.map(([id, x, y, element, charge, isotope, hydrogens, label]) => `<n id="${id}" p="${x} ${y}"`
    + (element !== 6 ? ` Element="${element}"` : "") + (charge ? ` Charge="${charge}"` : "") + (isotope ? ` Isotope="${isotope}"` : "")
    + ` NumHydrogens="${hydrogens}">`
    + (label ? `<t p="${x - 3.6} ${y + 3.6}" LabelJustification="Left"><s font="3" size="10" face="96">${label}</s></t>` : "") + "</n>").join("\n");
  const links = bonds.map(([from, to, order, display], index) =>
    `<b id="${100 + index}" B="${from}" E="${to}" Order="${order}"${display ? ` Display="${display}"` : ""}/>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<CDXML ${root}>
<fonttable><font id="3" charset="iso-8859-1" name="Arial"/></fonttable>
<page id="1"><fragment id="2">
${nodes}
${links}
</fragment>${extra}</page></CDXML>`;
}

function open(contents: string): ChemDraftDocument {
  const result = openChemDraftPayload(contents);
  expect(result.document, JSON.stringify(result.warnings)).toBeDefined();
  return result.document!;
}

/** Export without the embedded native document, then open what a reader of the visible CDXML gets. */
function plainRoundTrip(document: ChemDraftDocument): { contents: string; reopened: ChemDraftDocument } {
  const { contents } = exportDocumentToCdxml(document, { embedNativePayload: false });
  return { contents, reopened: open(contents) };
}

const molecules = (document: ChemDraftDocument) =>
  document.pages.flatMap((page) => page.objects.filter((object): object is MoleculeObject => object.type === "molecule"));

const rootTag = (contents: string) => /<CDXML\b[^>]*>/.exec(contents)![0];
const styleAttributeNames = ["BondLength", "LineWidth", "BoldWidth", "HashSpacing", "MarginWidth", "BondSpacing", "ChainAngle",
  "LabelFont", "LabelSize", "LabelFace"];

/** The document without the offsets its labels' text positions gave them. The visible CDXML writes each label at
 *  its own computed position, so a reader never recovers those sub-pixel offsets, with or without a document style
 *  (as before this change); drawings are compared without them. */
function withoutLabelOffsets(document: ChemDraftDocument): ChemDraftDocument {
  return { ...document, pages: document.pages.map((page) => ({ ...page, objects: page.objects.map((object) => object.type === "molecule"
    ? { ...object, atoms: object.atoms.map(({ labelOffset: _offset, ...atom }) => atom) } : object) })) };
}

/** Everything the page plan draws for each molecule's bonds, as bond index, element and coordinates relative to the
 *  molecule's first atom, to 1e-3 px: the same drawing wherever the page puts it, whatever ids import gave. */
function bondPicture(document: ChemDraftDocument): string[] {
  const fragments = planPageSvgRender(document.pages[0]!).fragments.flatMap(elementFragments);
  return molecules(document).flatMap((molecule) => {
    const origin = molecule.atoms[0]!;
    const index = new Map(molecule.bonds.map((bond, position) => [bond.id, position]));
    const shift = (value: unknown, axis: "x" | "y") => (Number(value) - origin[axis]).toFixed(3);
    return fragments.filter((fragment) => index.has(String(fragment.attrs["data-bond-id"])) && fragment.attrs["data-object-id"] !== "")
      .map((fragment) => {
        const { attrs } = fragment;
        const geometry = fragment.tag === "polygon"
          ? String(attrs.points).trim().split(/\s+/).map((point) => point.split(",").map((value, axis) => shift(value, axis ? "y" : "x")).join(",")).join(" ")
          : ["x1", "y1", "x2", "y2"].map((key) => shift(attrs[key], key.startsWith("x") ? "x" : "y")).join(" ");
        return `${index.get(String(attrs["data-bond-id"]))} ${fragment.tag} ${attrs.class ?? ""} ${geometry} ${attrs["stroke-width"] ?? ""}`;
      })
      .sort();
  });
}

async function canonicalSmiles(molecule: MoleculeObject): Promise<string> {
  const molfile = moleculeToMolfileV2000(molecule, {
    fromDocFrame: true, kekuleBondOrders: nativeBondOrderResolution(molecule.atoms, molecule.bonds).kekuleOrders
  }).contents;
  const result = await computeStructureIdentifiers(molfile);
  if (!result?.smiles) throw new Error("RDKit could not canonicalize the molecule");
  return result.smiles;
}

/** Chemistry and relative coordinates, identical before and after: atoms without ids or positions, bond orders and
 *  stereo by atom index, and each atom's position from the first atom. */
async function expectSameChemistry(before: ChemDraftDocument, after: ChemDraftDocument) {
  const [a, b] = [molecules(before), molecules(after)];
  expect(b).toHaveLength(a.length);
  for (const [position, molecule] of a.entries()) {
    const other = b[position]!;
    expect(other.atoms).toHaveLength(molecule.atoms.length);
    expect(other.bonds).toHaveLength(molecule.bonds.length);
    const atomPart = (m: MoleculeObject) => m.atoms.map(({ element, formalCharge, isotope, markCharge, markRadicals, hydrogenCount }) =>
      ({ element, formalCharge, isotope, markCharge, markRadicals, hydrogenCount }));
    expect(atomPart(other)).toEqual(atomPart(molecule));
    const bondPart = (m: MoleculeObject) => {
      const at = new Map(m.atoms.map((atom, index) => [atom.id, index]));
      return m.bonds.map((bond) => [at.get(bond.fromAtomId), at.get(bond.toAtomId), bond.order, bond.stereo, bond.display?.bondStyle]);
    };
    expect(bondPart(other)).toEqual(bondPart(molecule));
    for (const [index, atom] of molecule.atoms.entries()) {
      expect(other.atoms[index]!.x - other.atoms[0]!.x).toBeCloseTo(atom.x - molecule.atoms[0]!.x, 3);
      expect(other.atoms[index]!.y - other.atoms[0]!.y).toBeCloseTo(atom.y - molecule.atoms[0]!.y, 3);
    }
    expect(await canonicalSmiles(other)).toBe(await canonicalSmiles(molecule));
  }
}

describe("CDXML export declares the document's drawing style on the root", () => {
  it("an ACS 1996 file exported without the embedded document reopens in ACS 1996, drawn the same", async () => {
    const source = open(cdxml(acsRoot));
    for (const molecule of molecules(source)) expect(molecule.style).toEqual(stylePresetToObjectStyle(Acs1996StylePreset));
    const { contents, reopened } = plainRoundTrip(source);
    const root = rootTag(contents);
    for (const [name, value] of [["BondLength", "14.4"], ["LineWidth", "0.6"], ["BoldWidth", "2"], ["HashSpacing", "2.5"],
      ["MarginWidth", "1.6"], ["BondSpacing", "18"], ["ChainAngle", "120"], ["LabelSize", "10"], ["LabelFace", "96"]]) {
      expect(root).toContain(` ${name}="${value}"`);
    }
    // The label font is the font table's Arial.
    const fontId = /\sLabelFont="(\d+)"/.exec(root)![1];
    expect(contents).toMatch(new RegExp(`<font id="${fontId}"[^>]*name="Arial"`));
    // The margin is the root's, inherited: no fragment repeats it.
    expect(contents).not.toMatch(/<fragment\b[^>]*MarginWidth=/);

    // Every structure is in the document style, so nothing is named as restyled on reopening.
    expect(exportDocumentToCdxml(source, { embedNativePayload: false }).warnings.map((warning) => warning.code))
      .not.toContain("cdxml.molecule_style_not_document_style");
    expect(reopened.styles.drawing).toEqual(source.styles.drawing);
    expect(reopened.styles.drawing).toEqual(nativeDrawingStyleFromObjectStyle({ ...Acs1996StylePreset.drawing }));
    for (const molecule of molecules(reopened)) expect(molecule.style).toEqual(stylePresetToObjectStyle(Acs1996StylePreset));
    expect(bondPicture(reopened)).toEqual(bondPicture(withoutLabelOffsets(source)));
    await expectSameChemistry(source, reopened);
  }, 60000);

  it("binary CDX carries the same style", async () => {
    const source = open(cdxml(acsRoot));
    const reopened = importCdx(exportDocumentToCdx(source).bytes).document!;
    expect(reopened.styles.drawing).toEqual(source.styles.drawing);
    for (const molecule of molecules(reopened)) expect(molecule.style).toEqual(stylePresetToObjectStyle(Acs1996StylePreset));
    expect(bondPicture(reopened)).toEqual(bondPicture(withoutLabelOffsets(source)));
    await expectSameChemistry(source, reopened);
  }, 60000);

  it("a file's own style (no preset) reopens as the same style, drawn the same", async () => {
    const source = open(cdxml(ownRoot));
    expect((source.styles.drawing as { stylePresetId: string }).stylePresetId).toBe(CdxmlImportedStylePresetId);
    const { contents, reopened } = plainRoundTrip(source);
    expect(contents).not.toMatch(/<fragment\b[^>]*MarginWidth=/);
    expect(reopened.styles).toEqual(source.styles);
    expect(molecules(reopened).map((molecule) => molecule.style)).toEqual(molecules(source).map((molecule) => molecule.style));
    expect(bondPicture(reopened)).toEqual(bondPicture(withoutLabelOffsets(source)));
    await expectSameChemistry(source, reopened);
  }, 60000);

  it("a fragment whose margin differs from the root's keeps it", () => {
    const source = open(cdxml(acsRoot).replace('<fragment id="2">', '<fragment id="2" MarginWidth="1">'));
    const { contents, reopened } = plainRoundTrip(source);
    expect(contents).toMatch(/<fragment\b[^>]*\sMarginWidth="1"/);
    expect(molecules(reopened)[0]!.style).toEqual(molecules(source)[0]!.style);
    expect(molecules(reopened)[0]!.style).toMatchObject({ stylePresetId: Acs1996StylePreset.id, bondMarginWidthPx: 1.3333 });
  });

  it("a native document with no drawing style exports as before and reopens in the default style", async () => {
    const source = open(cdxml(""));
    expect(source.styles).toEqual({});
    const molecule = molecules(source)[0]!;
    // As the app draws a structure in a new document: the default preset's style.
    const native = { ...source, pages: source.pages.map((page) => ({ ...page, objects: page.objects.map((object) =>
      object.type === "molecule" ? { ...object, style: stylePresetToObjectStyle() } : object) })) };
    const { contents, reopened } = plainRoundTrip(native);
    const root = rootTag(contents);
    for (const name of styleAttributeNames) expect(root).not.toContain(` ${name}=`);
    // Its own margin stays on its fragment, as before.
    expect(contents).toMatch(/<fragment\b[^>]*\sMarginWidth="4.5"/);
    expect(reopened.styles).toEqual({});
    expect(exportDocumentToCdxml(createEmptyDocument({ title: "empty" }), { embedNativePayload: false }).contents)
      .not.toMatch(/<CDXML\b[^>]*\sBondLength=/);
    expect(molecule.style).toEqual({});
    // The reopened structure (round 22 checked the source here): no preset, so the default style, with only the
    // margin its fragment states, the default preset's 6 px.
    const reopenedStyle = molecules(reopened)[0]!.style;
    expect(reopenedStyle).toEqual({ bondMarginWidthPx: 6, atomLabelBondClearancePx: 6 });
    expect(nativeDrawingStyleFromObjectStyle(reopenedStyle).stylePresetId).toBe(DefaultNativeDrawingStyle.stylePresetId);
    expect(nativeDrawingStyleFromObjectStyle(reopenedStyle).bondMarginWidthPx).toBe(nativeDrawingStyleFromObjectStyle(molecules(native)[0]!.style).bondMarginWidthPx);
    await expectSameChemistry(native, reopened);
  }, 60000);

  it("a curve that states no width keeps its own when the root declares a LineWidth", () => {
    const curve = '<curve id="90" CurvePoints="150 20 160 10 170 30 180 20"/>';
    const source = open(cdxml("", curve));
    const width = (document: ChemDraftDocument) => (document.pages[0]!.objects
      .find((object): object is GraphicObject => object.type === "graphic")!).style.strokeWidth;
    const before = width(source);
    // The whole document in Document style, whose 1.2994 pt line is not a curve's default 0.6 pt.
    const styled = { ...source, styles: { drawing: nativeDrawingStyleFromObjectStyle({ ...DocumentStylePreset.drawing }) } };
    const { contents, reopened } = plainRoundTrip(styled);
    expect(rootTag(contents)).toMatch(/\sLineWidth="1.2994"/);
    expect(contents).toMatch(/<curve\b[^>]*\sLineWidth="0.6"/);
    expect(width(reopened)).toBeCloseTo(before!, 9);
  });
});

// #655 b round 23 (review of round 22, M2): the root states one style for the whole file and fragments carry only their
// margin, so a structure in another style reopens in the document style. Export names each such structure in a warning
// rather than restyling it silently; it does not write per-fragment styles.
describe("a structure in a style other than the document's is named on export", () => {
  /** The ACS 1996 drawing, and a second structure (ethanol) beside it in its own fragment. */
  const twoStructures = () => open(cdxml(acsRoot, '<fragment id="50"><n id="51" p="200 40"/><n id="52" p="212.47 32.8"/>'
    + '<n id="53" p="224.94 40" Element="8" NumHydrogens="1"><t p="221.34 43.6" LabelJustification="Left"><s font="3" size="10" face="96">OH</s></t></n>'
    + '<b id="60" B="51" E="52" Order="1"/><b id="61" B="52" E="53" Order="1"/></fragment>'));

  it.each(["CDXML", "CDX"] as const)("%s: a structure switched to Document style in an ACS 1996 document is named, and reopens in ACS 1996", async (format) => {
    const source = twoStructures();
    const [first, second] = molecules(source) as [MoleculeObject, MoleculeObject];
    expect(molecules(source)).toHaveLength(2);
    const mixed: ChemDraftDocument = { ...source, pages: source.pages.map((page) => ({ ...page, objects: page.objects.map((object) =>
      object.id === second.id ? { ...second, style: stylePresetToObjectStyle(DocumentStylePreset) } : object) })) };
    const result = format === "CDXML" ? exportDocumentToCdxml(mixed, { embedNativePayload: false }) : exportDocumentToCdx(mixed);
    const restyled = result.warnings.filter((warning) => warning.code === "cdxml.molecule_style_not_document_style");
    expect(restyled).toHaveLength(1);
    // It names the Document-style structure, and not the one in the document style.
    expect(restyled[0]!.message).toContain(`"${second.id}"`);
    expect(restyled[0]!.message).not.toContain(`"${first.id}"`);
    expect(restyled[0]!.message).toMatch(new RegExp(`^${format} export: structure "${second.id}" is drawn in a style other than the document style`));
    // What the warning says happens: a reader of the file's settings opens it in ACS 1996; chemistry and positions do not change.
    const reopened = format === "CDXML" ? open((result as { contents: string }).contents)
      : importCdx((result as { bytes: Uint8Array }).bytes).document!;
    expect(molecules(reopened).map((molecule) => molecule.style.stylePresetId)).toEqual([Acs1996StylePreset.id, Acs1996StylePreset.id]);
    await expectSameChemistry(mixed, reopened);
  }, 60000);

  it("names every structure in another style, and none when all are in the document style", () => {
    const source = twoStructures();
    expect(exportDocumentToCdxml(source).warnings.map((warning) => warning.code)).not.toContain("cdxml.molecule_style_not_document_style");
    const allDocument: ChemDraftDocument = { ...source, pages: source.pages.map((page) => ({ ...page, objects: page.objects.map((object) =>
      object.type === "molecule" ? { ...object, style: stylePresetToObjectStyle(DocumentStylePreset) } : object) })) };
    const [warning] = exportDocumentToCdxml(allDocument).warnings.filter((entry) => entry.code === "cdxml.molecule_style_not_document_style");
    expect(warning!.message).toContain(`2 structures ${molecules(source).map((molecule) => `"${molecule.id}"`).join(", ")} are drawn`);
    // A document whose drawing style is Document style, its structures too: nothing to name.
    const documentStyled = { ...allDocument, styles: { ...allDocument.styles, drawing: nativeDrawingStyleFromObjectStyle({ ...DocumentStylePreset.drawing }) } };
    expect(exportDocumentToCdxml(documentStyled).warnings.map((entry) => entry.code)).not.toContain("cdxml.molecule_style_not_document_style");
  });
});

// #655 b round 24 (review of round 23, M1): the warning compares only what the root states (bond length, line, bold and
// hash widths, margin, bond spacing, chain angle, label font, size and face). Colours, display indicators and effects
// are not on the root, so a reader of the root's settings does not change them, and they never make a structure "restyled".
describe("the restyle warning compares only the settings the root states", () => {
  const restyledCode = "cdxml.molecule_style_not_document_style";
  const codes = (document: ChemDraftDocument) => [
    ...exportDocumentToCdxml(document, { embedNativePayload: false }).warnings, ...exportDocumentToCdx(document).warnings
  ].map((warning) => warning.code);
  const withMoleculeStyle = (document: ChemDraftDocument, change: (molecule: MoleculeObject) => Record<string, unknown>): ChemDraftDocument =>
    ({ ...document, pages: document.pages.map((page) => ({ ...page, objects: page.objects.map((object) =>
      object.type === "molecule" ? { ...object, style: change(object) } : object) })) });

  it("recolouring a structure, or some of its bonds, in an ACS 1996 document does not warn", () => {
    const source = open(cdxml(acsRoot));
    expect(codes(source)).not.toContain(restyledCode);
    const recoloured = withMoleculeStyle(source, (molecule) => ({ ...molecule.style, bondColor: "#c00000", atomLabelColor: "#0000c0",
      atomLabelBackgroundColor: "#ffff00" }));
    expect(codes(recoloured)).not.toContain(restyledCode);
    const bondsRecoloured = withMoleculeStyle(source, (molecule) => ({ ...molecule.style,
      bondColors: Object.fromEntries(molecule.bonds.slice(0, 3).map((bond) => [bond.id, "#00a000"])) }));
    expect(codes(bondsRecoloured)).not.toContain(restyledCode);
    // Display indicators and line caps are not root settings either.
    const indicators = withMoleculeStyle(source, (molecule) => ({ ...molecule.style, atomIndicatorShowAtomNumbers: true,
      bondIndicatorShowStereochemistry: true, bondLineCap: "butt" }));
    expect(codes(indicators)).not.toContain(restyledCode);
  });

  it("a Sketch-style document whose structures are all in Sketch style does not warn", () => {
    const source = open(cdxml(acsRoot));
    const sketch: ChemDraftDocument = {
      ...withMoleculeStyle(source, () => stylePresetToObjectStyle(SketchStylePreset)),
      styles: { ...source.styles, drawing: nativeDrawingStyleFromObjectStyle({ ...SketchStylePreset.drawing }) }
    };
    expect(molecules(sketch).every((molecule) => (molecule.style as { visualEffects?: unknown[] }).visualEffects?.length)).toBe(true);
    expect(codes(sketch)).not.toContain(restyledCode);
  });

  it.each([
    ["a longer bond", { bondLengthPx: Acs1996StylePreset.drawing.bondLengthPx * 1.5 }],
    ["a larger label size", { atomLabelFontSizePx: Acs1996StylePreset.drawing.atomLabelFontSizePx * 1.4 }],
    ["a bold label face", { atomLabelFontWeight: 700 }],
    ["another label font", { atomLabelFontFamily: "Times New Roman, serif" }],
    ["a wider line", { bondStrokeWidthPx: Acs1996StylePreset.drawing.bondStrokeWidthPx * 2 }]
  ] as const)("a structure whose root setting differs from the document's (%s) still warns", (_name, change) => {
    const source = open(cdxml(acsRoot));
    const changed = withMoleculeStyle(source, (molecule) => ({ ...molecule.style, ...change }));
    expect(codes(changed).filter((code) => code === restyledCode)).toHaveLength(2);
  });
});

describe("cdxmlDocumentStyleFromNativeDrawing", () => {
  it("states a preset's settings in points, and nothing for a document without a drawing style", () => {
    expect(cdxmlDocumentStyleFromNativeDrawing({ ...Acs1996StylePreset.drawing })).toEqual({
      bondLengthPt: 14.4, lineWidthPt: 0.6, boldWidthPt: 2, hashSpacingPt: 2.5, marginWidthPt: 1.6, bondSpacingPercent: 18,
      chainAngleDegrees: 120, labelSizePt: 10, labelFace: 96, labelFontName: "Arial"
    });
    for (const absent of [undefined, null, "chemdraft.acs1996", [1, 2]]) expect(cdxmlDocumentStyleFromNativeDrawing(absent)).toBeUndefined();
  });

  it("writes an absolute bond gap as its percent, bold and italic labels in the face, and only a plain first font", () => {
    const style = cdxmlDocumentStyleFromNativeDrawing({ ...DocumentStylePreset.drawing, bondSpacingMode: "absolute", multipleBondGapPx: 5.5,
      atomLabelFontWeight: 700, atomLabelFontStyle: "italic", atomLabelFontFamily: "'Times New Roman', serif" })!;
    expect(style.bondSpacingPercent).toBe(25);
    expect(style.labelFace).toBe(96 | 1 | 2);
    expect(style.labelFontName).toBe("Times New Roman");
    expect(cdxmlDocumentStyleFromNativeDrawing({ ...DocumentStylePreset.drawing, atomLabelFontFamily: "sans-serif" })!.labelFontName).toBeUndefined();
    expect(cdxmlDocumentStyleFromNativeDrawing({ ...DocumentStylePreset.drawing, atomLabelFontFamily: "A;B, Arial" })!.labelFontName).toBeUndefined();
  });

  it("leaves out a setting a reader would refuse", () => {
    // A 100 pt margin is past MarginWidth's 50 pt limit (`readCdxmlDocumentStyle`).
    const style = cdxmlDocumentStyleFromNativeDrawing({ ...DocumentStylePreset.drawing, bondMarginWidthPx: 400 })!;
    expect(style.marginWidthPt).toBeUndefined();
    expect(style.bondLengthPt).toBe(16.5);
  });
});
