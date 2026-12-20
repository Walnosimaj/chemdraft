// #655 b round 21 (ledger: cdxml-import-ignores-file-acs-settings). The rejected pictures were CDXML files drawn with
// ACS 1996 settings (14.4 pt bonds, 10 pt labels) opened with the base style's 15 px letters and 2 px lines at their
// 19.2 px bonds, so the bonds beside labels had no room and were drawn as stubs. A file's root drawing settings are
// now its document style, applied as choosing the matching preset would apply them; switching the drawing's preset
// (Document scope) rescales each structure about its centre to the new preset's bond length.
//
// Each file opens through the app's own open path (`openNativeDocument`); the switch is the preset command's own
// patch (`nativeStylePresetPatchForSelection`, nothing selected: the whole document). Bond lines are read from
// layout-engine's plan (`plannedBondStrokes`). The CDXML is written from the test's own coordinates
// (`testSupport/acsPictureShapes`).

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  Acs1996StylePreset, DocumentStylePreset, applyPatches, moleculeToMolfileV2000, nativeDrawingStyleFromObjectStyle,
  stylePresetToObjectStyle, type ChemDraftDocument, type MoleculeObject
} from "@chemdraft/chem-core";
import { nativeBondOrderResolution } from "@chemdraft/layout-engine";
import { plannedBondStrokes } from "@chemdraft/layout-engine/testing";
import { resetRdkitForTesting } from "../../../packages/rdkit-adapter/src/conformer";
import { computeStructureIdentifiers } from "../../../packages/rdkit-adapter/src/identifiers";
import { installRealRdkitModuleLoader } from "../../../packages/rdkit-adapter/src/testing";
import { openNativeDocument } from "./documentWorkflow";
import { nativeStylePresetPatchForSelection } from "./nativeStylePresetCommand";
import { acsRootSettings, pictureCdxml, pictureShapes } from "./testSupport/acsPictureShapes";

beforeAll(() => installRealRdkitModuleLoader());
afterAll(() => resetRdkitForTesting());

const names = Object.keys(pictureShapes);

function opened(root: string, name: string): ChemDraftDocument {
  const { atoms, bonds } = pictureShapes[name]!;
  const result = openNativeDocument(pictureCdxml(root, atoms, bonds));
  expect(result.document, JSON.stringify(result.warnings)).toBeDefined();
  return result.document!;
}

const moleculeOf = (document: ChemDraftDocument) =>
  document.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;

/** The preset command with nothing selected: the Document scope. (A preset selects what it changed, so a second
 *  one chosen straight after it applies to that selection; the Document scope is chosen with nothing selected.) */
function switched(document: ChemDraftDocument, presetId: string): ChemDraftDocument {
  const unselected = { ...document, selection: { ...document.selection, objectIds: [] } };
  return applyPatches(unselected, nativeStylePresetPatchForSelection(unselected, presetId, []).patches);
}

/** The centre of the atoms' bounds, the point a style change scales a structure about. */
function centre(molecule: MoleculeObject) {
  const xs = molecule.atoms.map((atom) => atom.x), ys = molecule.atoms.map((atom) => atom.y);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}

/** Each atom without its position: element, charge, isotope, hydrogens, marks and labels. */
const chemistryOfAtoms = (molecule: MoleculeObject) => molecule.atoms.map(({ x: _x, y: _y, labelOffset: _offset, ...rest }) => rest);

async function canonicalSmiles(molecule: MoleculeObject): Promise<string> {
  const molfile = moleculeToMolfileV2000(molecule, {
    fromDocFrame: true, kekuleBondOrders: nativeBondOrderResolution(molecule.atoms, molecule.bonds).kekuleOrders
  }).contents;
  const result = await computeStructureIdentifiers(molfile);
  if (!result?.smiles) throw new Error("RDKit could not canonicalize the molecule");
  return result.smiles;
}

/** Every line drawn for a bond with a label at either end, as a fraction of its bond's length, by bond. */
function labelBondLineFractions(molecule: MoleculeObject): Map<string, number[]> {
  const atomById = new Map(molecule.atoms.map((atom) => [atom.id, atom]));
  const strokes = plannedBondStrokes(molecule);
  const fractions = new Map<string, number[]>();
  for (const bond of molecule.bonds) {
    const from = atomById.get(bond.fromAtomId)!, to = atomById.get(bond.toAtomId)!;
    if (from.element === "C" && to.element === "C") continue;
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    fractions.set(bond.id, strokes.filter((stroke) => stroke.bondId === bond.id)
      .map((stroke) => Math.hypot(stroke.x2 - stroke.x1, stroke.y2 - stroke.y1) / length).sort((a, b) => b - a));
  }
  return fractions;
}

/** The molecule drawn natively in a preset at that preset's bond length, built here without the preset command:
 *  every atom scaled about the centre from `fromBondLength`, and the preset's style. */
function nativeReference(molecule: MoleculeObject, fromBondLength: number, preset: typeof DocumentStylePreset): MoleculeObject {
  const scale = preset.drawing.bondLengthPx / fromBondLength;
  const c = centre(molecule);
  return { ...molecule, style: stylePresetToObjectStyle(preset), atoms: molecule.atoms.map((atom) => ({
    ...atom, x: c.x + (atom.x - c.x) * scale, y: c.y + (atom.y - c.y) * scale,
    ...(atom.labelOffset ? { labelOffset: { x: atom.labelOffset.x * scale, y: atom.labelOffset.y * scale } } : {})
  })) };
}

/** The median bond length, which the preset command scales to the preset's. */
function medianBondLength(molecule: MoleculeObject): number {
  const atomById = new Map(molecule.atoms.map((atom) => [atom.id, atom]));
  const lengths = molecule.bonds.map((bond) => {
    const from = atomById.get(bond.fromAtomId)!, to = atomById.get(bond.toAtomId)!;
    return Math.hypot(to.x - from.x, to.y - from.y);
  }).sort((a, b) => a - b);
  const middle = lengths.length >> 1;
  return lengths.length % 2 ? lengths[middle]! : (lengths[middle - 1]! + lengths[middle]!) / 2;
}

describe("IMPORT: a CDXML drawn with ACS 1996 settings opens in that preset, as choosing it would style it", () => {
  it.each(names)("the %s", (name) => {
    const document = opened(acsRootSettings, name);
    // What choosing ACS 1996 for the whole document does to the same drawing opened without its settings.
    const chosen = switched(opened("", name), Acs1996StylePreset.id);
    expect(moleculeOf(document).style).toEqual(moleculeOf(chosen).style);
    expect(document.styles.drawing).toEqual(chosen.styles.drawing);
    expect(document.styles.text).toEqual(chosen.styles.text);
    expect(document.styles.drawing).toEqual(nativeDrawingStyleFromObjectStyle({ ...Acs1996StylePreset.drawing }));
    // Opening never moves an atom: the coordinates are the file's.
    expect(moleculeOf(document).atoms).toEqual(moleculeOf(opened("", name)).atoms);
  });
});

describe("PICTURES: opened fresh it draws as ACS 1996 draws it, switched to Document style as Document style does", () => {
  /** Each line's fraction is the same in both, line for line. */
  const expectSameLines = (actual: Map<string, number[]>, expected: Map<string, number[]>) => {
    expect([...actual.keys()]).toEqual([...expected.keys()]);
    for (const [bondId, lines] of expected) {
      expect(actual.get(bondId)!.length, bondId).toBe(lines.length);
      actual.get(bondId)!.forEach((fraction, index) => expect(fraction, bondId).toBeCloseTo(lines[index]!, 6));
    }
  };

  it.each(names)("the %s", (name) => {
    const document = opened(acsRootSettings, name);
    const molecule = moleculeOf(document);
    const fromBondLength = medianBondLength(molecule);
    const opened_ = labelBondLineFractions(molecule);
    // Opened fresh, every line beside a label is the line the same drawing gets in ACS 1996 at the file's own
    // coordinates.
    expectSameLines(opened_, labelBondLineFractions({ ...molecule, style: stylePresetToObjectStyle(Acs1996StylePreset) }));
    // Switched to Document style, every line is the line the drawing gets natively in Document style at 22 px.
    expectSameLines(labelBondLineFractions(moleculeOf(switched(document, DocumentStylePreset.id))),
      labelBondLineFractions(nativeReference(molecule, fromBondLength, DocumentStylePreset)));
    // Before round 21 the file opened in the base style (15 px letters, 2 px lines at 19.2 px bonds). Now every line
    // beside a label keeps at least as much of its bond, and the shortest keeps more.
    const before = labelBondLineFractions({ ...molecule, style: {} });
    for (const [bondId, lines] of opened_) {
      lines.forEach((fraction, index) => expect(fraction, bondId).toBeGreaterThanOrEqual(before.get(bondId)![index]! - 1e-9));
    }
    const least = (fractions: Map<string, number[]>) => Math.min(...[...fractions.values()].flat());
    expect(least(opened_)).toBeGreaterThan(least(before));
  });

  it("the nitrobenzenes' and the sulfonate's lines between labels, stubs before, keep a fifth of their bond or more", () => {
    const betweenLabels: Record<string, string[]> = {
      "rotated nitrobenzene": ["bond_008", "bond_009"], "flat nitrobenzene": ["bond_008", "bond_009"],
      "silver sulfonate": ["bond_002", "bond_003", "bond_004", "bond_005"]
    };
    const measured: Record<string, [number, number]> = {};
    for (const [name, bondIds] of Object.entries(betweenLabels)) {
      const molecule = moleculeOf(opened(acsRootSettings, name));
      const least = (fractions: Map<string, number[]>) => Math.min(...bondIds.flatMap((id) => fractions.get(id)!));
      measured[name] = [least(labelBondLineFractions({ ...molecule, style: {} })), least(labelBondLineFractions(molecule))];
    }
    // The least fraction of its bond any such line kept: [before round 21, now]. Through #655 b r26 the bond floor was
    // 40% of the bond and the nitrobenzenes kept [0.17, 0.32] and [0.26, 0.4]; since r27 it is 3 pt or 20% (4 units
    // here, 0.21 of the 19.2-unit bond), after the owner's own ACS 1996 nitrobenzene, whose N-O lines are 3.05 to
    // 4.27 pt (0.21 to 0.30 of its bond), and its N+'s sign stays beside the letter, clipping the N-O- it sits near.
    expect(Object.fromEntries(Object.entries(measured).map(([name, [before, now]]) => [name, [Number(before.toFixed(2)), Number(now.toFixed(2))]])))
      .toEqual({ "rotated nitrobenzene": [0.17, 0.24], "flat nitrobenzene": [0.21, 0.21], "silver sulfonate": [0.08, 0.25] });
    for (const [, now] of Object.values(measured)) expect(now).toBeGreaterThanOrEqual(0.2);
  });
});

describe("STYLE SWITCH: ACS 1996 to Document style and back rescales about the structure's centre", () => {
  it.each(names)("the %s", async (name) => {
    const acs = opened(acsRootSettings, name);
    const toDocument = switched(acs, DocumentStylePreset.id);
    const back = switched(toDocument, Acs1996StylePreset.id);
    const [a, d, b] = [acs, toDocument, back].map(moleculeOf) as [MoleculeObject, MoleculeObject, MoleculeObject];
    const smiles = await canonicalSmiles(a);

    // To Document style: bonds at Document's length, every atom scaled about the same fixed point, letters and lines
    // the preset's, so letters and bonds keep the preset's proportion; the document's defaults follow.
    expect(medianBondLength(d)).toBeCloseTo(DocumentStylePreset.drawing.bondLengthPx, 9);
    const scale = DocumentStylePreset.drawing.bondLengthPx / medianBondLength(a);
    const fixed = centre(a);
    expect(centre(d).x).toBeCloseTo(fixed.x, 9);
    expect(centre(d).y).toBeCloseTo(fixed.y, 9);
    d.atoms.forEach((atom, index) => {
      expect(atom.x).toBeCloseTo(fixed.x + (a.atoms[index]!.x - fixed.x) * scale, 9);
      expect(atom.y).toBeCloseTo(fixed.y + (a.atoms[index]!.y - fixed.y) * scale, 9);
    });
    expect(d.style).toEqual(stylePresetToObjectStyle(DocumentStylePreset));
    expect((d.style.atomLabelFontSizePx as number) / (d.style.bondLengthPx as number))
      .toBeCloseTo(DocumentStylePreset.drawing.atomLabelFontSizePx / DocumentStylePreset.drawing.bondLengthPx, 12);
    expect(toDocument.styles.drawing).toEqual(nativeDrawingStyleFromObjectStyle({ ...DocumentStylePreset.drawing }));

    // And back: ACS 1996's bond length about the same point, and ACS 1996's style again.
    expect(medianBondLength(b)).toBeCloseTo(Acs1996StylePreset.drawing.bondLengthPx, 9);
    expect(centre(b).x).toBeCloseTo(fixed.x, 9);
    expect(centre(b).y).toBeCloseTo(fixed.y, 9);
    expect(b.style).toEqual(a.style);
    expect(back.styles).toEqual(acs.styles);

    // Chemistry never changes: atoms (element, charge, isotope, hydrogens), bonds (order, stereo) and the canonical
    // SMILES, at every step.
    for (const molecule of [d, b]) {
      expect(chemistryOfAtoms(molecule)).toEqual(chemistryOfAtoms(a));
      expect(molecule.bonds).toEqual(a.bonds);
      expect(await canonicalSmiles(molecule)).toBe(smiles);
    }
  }, 60000);
});
