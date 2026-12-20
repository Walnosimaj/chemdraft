// #655 b r13: an element letter never moves when its charge sign changes place. A bare "O-" has four places for its
// "-" (raised or lowered, after or before the O); whichever it takes, the O's ink stays centred on its atom in the
// exported SVG (`exportDocumentToSvg`, the path Export SVG takes) and on the canvas (`planPageSvgRender`, whose
// fragments the canvas draws). Every document is built here. 1 pt is 4/3 document units.

import {
  Acs1996StylePreset,
  createEmptyDocument,
  stylePresetToObjectStyle,
  type ChemDraftDocument,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { openChemDraftPayload } from "@chemdraft/cdx-compat";
import { planPageSvgRender, type PageSvgElementFragment } from "@chemdraft/layout-engine";
import { elementFragments } from "@chemdraft/layout-engine/testing";
import { describe, expect, it } from "vitest";
import { exportDocumentToSvg } from "./svg";

const pt = 4 / 3;
const acs = Acs1996StylePreset.drawing;
const fontPx = acs.atomLabelFontSizePx;
// O's advance (Core14 Helvetica, the advance the layout centres it by) and its ink across it, Liberation Sans
// Regular's outline (`sansSerifLabelFontInk`), in em.
const oAdvance = 0.778;
const oInk = { left: 0.0474, right: 0.73 };

type Place = "raised after" | "lowered after" | "raised before" | "lowered before";

/** The directions (degrees counter-clockwise from the right) of O-'s bonds that put its "-" in each place. Since
 * #655 b r14 a bond leaving up and to the right alone (30) keeps the sign raised after the O, so each other place
 * needs a bond that is not rising (0, -30, 150) in the raised place's way as well. */
const placeBonds: Record<Place, number[]> = {
  "raised after": [180],
  "lowered after": [0, 30],
  "raised before": [-30, 0, 30],
  "lowered before": [-30, 0, 30, 150]
};

const at = (x: number, y: number, degrees: number, length = acs.bondLengthPx) =>
  ({ x: x + length * Math.cos((degrees * Math.PI) / 180), y: y - length * Math.sin((degrees * Math.PI) / 180) });

function nativeDocument(degrees: readonly number[]): ChemDraftDocument {
  const o = { x: 200, y: 200 };
  const neighbours = degrees.map((angle, index): MoleculeAtom => ({ id: `c${index}`, element: "C", ...at(o.x, o.y, angle), formalCharge: 0 }));
  const molecule: MoleculeObject = {
    id: "m", type: "molecule", x: 0, y: 0, width: 400, height: 400, rotation: 0,
    structureFormat: "smiles", structure: "", superatoms: [], rGroups: [],
    style: stylePresetToObjectStyle(Acs1996StylePreset),
    atoms: [{ id: "o", element: "O", ...o, formalCharge: -1, hydrogenCount: 0 }, ...neighbours],
    bonds: neighbours.map((atom, index): MoleculeBond => ({ id: `b${index}`, fromAtomId: "o", toAtomId: atom.id, order: "single" }))
  };
  const document = createEmptyDocument({ now: "2026-12-19T00:00:00.000Z" });
  document.pages[0]!.objects = [molecule];
  return document;
}

interface DrawnRun { text: string; x: number; y: number; anchor: string }
interface DrawnLabel { x: number; y: number; runs: DrawnRun[] }

/** The O- label as the exported SVG draws it: its group's translation and each run's position and anchor. */
function exportedLabel(document: ChemDraftDocument): DrawnLabel {
  const svg = exportDocumentToSvg(document).contents;
  const group = svg.match(/<g [^>]*data-atom-label="O-"[^>]*>[\s\S]*?<\/g>/)?.[0];
  expect(group, "the exported SVG draws the O- label").toBeDefined();
  const translate = group!.match(/transform="translate\(([-\d.e]+) ([-\d.e]+)\)"/)!;
  const runs = [...group!.matchAll(/<text\b([^>]*)>([^<]*)<\/text>/g)].map(([, attributes, text]) => ({
    text: text!,
    x: Number(attributes!.match(/\bx="([^"]*)"/)![1]),
    y: Number(attributes!.match(/\by="([^"]*)"/)![1]),
    anchor: attributes!.match(/\btext-anchor="([^"]*)"/)![1]!
  }));
  return { x: Number(translate[1]), y: Number(translate[2]), runs };
}

/** The O- label as the canvas draws it, from the same plan's fragments. */
function canvasLabel(document: ChemDraftDocument): DrawnLabel {
  const fragments = planPageSvgRender(document.pages[0]!).fragments.flatMap(elementFragments);
  const group = fragments.find((fragment) => fragment.tag === "g" && fragment.attrs["data-atom-label"] === "O-")!;
  const [, x, y] = String(group.attrs.transform).match(/translate\(([-\d.e]+) ([-\d.e]+)\)/)!;
  const runs = group.children.filter((child): child is PageSvgElementFragment => child.kind === "element" && child.tag === "text"
    && child.attrs.class === "native-atom-label-run").map((run) => ({
    text: run.children.map((child) => (child.kind === "text" ? child.text : "")).join(""),
    x: Number(run.attrs.x), y: Number(run.attrs.y), anchor: String(run.attrs["text-anchor"])
  }));
  return { x: Number(x), y: Number(y), runs };
}

/** Where the drawn O's ink is centred across, on the page. */
function oInkCentreX(label: DrawnLabel): number {
  const o = label.runs.find((run) => run.text === "O")!;
  const advance = oAdvance * fontPx;
  const origin = label.x + o.x - (o.anchor === "middle" ? advance / 2 : o.anchor === "end" ? advance : 0);
  return origin + ((oInk.left + oInk.right) / 2) * fontPx;
}

/** Which place the drawn "-" takes: after or before the O by its anchor, raised or lowered by its height. */
function placeOf(label: DrawnLabel): Place {
  const sign = label.runs.find((run) => run.text === "-")!;
  return `${sign.y < 0 ? "raised" : "lowered"} ${sign.anchor === "end" ? "before" : "after"}` as Place;
}

describe("the O stays on its atom whichever place its sign takes", () => {
  it.each(Object.keys(placeBonds) as Place[])("in the exported SVG and on the canvas, with the sign %s", (place) => {
    const document = nativeDocument(placeBonds[place]);
    for (const label of [exportedLabel(document), canvasLabel(document)]) {
      expect(placeOf(label)).toBe(place);
      expect(Math.abs(oInkCentreX(label) - 200) / pt).toBeLessThanOrEqual(0.05);
      // The O is drawn on its own, centred: a sign never shares its text run.
      expect(label.runs.find((run) => run.text === "O")).toMatchObject({ x: 0, y: 0, anchor: "middle" });
    }
  });

  /** An O- opened from CDXML: the file draws its O centred on the atom (its text position half O's advance left of
   * the atom), with the label's box around the O and a "-" after it, and states `justification`. */
  function importedDocument(degrees: readonly number[], justification: string): ChemDraftDocument {
    const atom = { x: 150, y: 150 };
    const p = { x: atom.x - (oAdvance * 10) / 2, y: atom.y + 3.58 };
    const box = [p.x + 0.4, atom.y - 3.8, p.x + oAdvance * 10 + 3.3, atom.y + 3.8];
    const length = acs.bondLengthPx / pt;
    const nodes = degrees.map((angle, index) => {
      const at = { x: atom.x + length * Math.cos((angle * Math.PI) / 180), y: atom.y - length * Math.sin((angle * Math.PI) / 180) };
      return `<n id="${10 + index}" p="${at.x} ${at.y}"/><b id="${20 + index}" B="1" E="${10 + index}"/>`;
    }).join("");
    const cdxml = `<CDXML LabelFont="3" LabelSize="10"><fonttable><font id="3" charset="iso-8859-1" name="Arial"/></fonttable>`
      + `<page id="2"><fragment id="3"><n id="1" p="${atom.x} ${atom.y}" Element="8" Charge="-1" NumHydrogens="0">`
      + `<t p="${p.x} ${p.y}" BoundingBox="${box.join(" ")}" LabelJustification="${justification}">`
      + `<s font="3" size="10" face="96">O-</s></t></n>${nodes}</fragment></page></CDXML>`;
    const opened = openChemDraftPayload(cdxml);
    expect(opened.document, JSON.stringify(opened.warnings)).toBeDefined();
    return opened.document!;
  }

  it.each(["Left", "Right", "Center", "Auto", "Best"])("opened from CDXML with LabelJustification %s, wherever ChemDraft puts the sign", (justification) => {
    // Before #655 b r13 a justification other than Left, Right or Center fell back to the centre of the label's box,
    // which the file's "-" pulls 1.85 pt right of the O here: the O was drawn that far off its atom, to whichever
    // side the file's sign is on. Since r14 a label of one element symbol and a charge is centred on its atom
    // whatever its justification says (`cdxmlNodeLabelIsBareElement`).
    const xs = (Object.keys(placeBonds) as Place[]).map((place) => {
      const document = importedDocument(placeBonds[place], justification);
      const molecule = document.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
      const oxygen = molecule.atoms.find((candidate) => candidate.element === "O")!;
      const exported = exportedLabel(document);
      expect(placeOf(exported)).toBe(place);
      const offsets = [exported, canvasLabel(document)].map((label) => (oInkCentreX(label) - oxygen.x) / pt);
      for (const offset of offsets) expect(Math.abs(offset), `${justification}, sign ${place}`).toBeLessThanOrEqual(0.05);
      return offsets[0]!;
    });
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(0.05);
  });
});
