// #655 b r14: where a charge sign and its letter land, and where bonds end, measured in the SVG that Export SVG writes
// (`exportDocumentToSvg`), at the ACS 1996 preset (10 pt Arial labels, 0.6 pt lines, a 1.6 pt margin). Every number is
// read from the exported text (`exportedLabelInk.testUtils`): each label run's x, y, dx, dy, font-size and text-anchor,
// each bond line's ends and stroke width, and glyph ink from layout-engine's generated table, so these grade the
// export itself, not the planner's own model of it. Every document is built in the test. 1 pt is 4/3 document units.

import {
  Acs1996StylePreset,
  applyPatch,
  createEmptyDocument,
  stylePresetToObjectStyle,
  type ChemDraftDocument,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { openChemDraftPayload } from "@chemdraft/cdx-compat";
import { describe, expect, it } from "vitest";
import { exportedLabels, exportedLines, lineInkGap, pt, type ExportedLabel, type ExportedLine } from "./exportedLabelInk.testUtils";
import { exportDocumentToSvg } from "./svg";

const acs = Acs1996StylePreset.drawing;
const L = acs.bondLengthPx;
/** The ACS margin: what a bond end keeps from a letter's or a sign's ink. */
const marginPt = acs.bondMarginWidthPx / pt;
const timestamp = "2026-12-19T00:00:00.000Z";

/** A point `length` from `from` at `degrees` (counter-clockwise from the right; the page's y runs down). */
const at = (from: { x: number; y: number }, degrees: number, length = L) =>
  ({ x: from.x + length * Math.cos((degrees * Math.PI) / 180), y: from.y - length * Math.sin((degrees * Math.PI) / 180) });

function documentOf(atoms: MoleculeAtom[], bonds: MoleculeBond[], style: MoleculeObject["style"] = {}): ChemDraftDocument {
  const object: MoleculeObject = {
    id: "m", type: "molecule", x: 0, y: 0, width: 400, height: 400, rotation: 0,
    structureFormat: "smiles", structure: "", superatoms: [], rGroups: [],
    style: { ...stylePresetToObjectStyle(Acs1996StylePreset), ...style }, atoms, bonds
  };
  return applyPatch(createEmptyDocument({ now: timestamp }), { op: "addObject", pageId: "page_001", object }, { now: timestamp });
}

/** Nitrobenzene: the ring around (200, 200), the nitro group on the ring carbon at `ringDegrees`, its O- and =O at
 * `oxideDegrees` and `oxoDegrees` from the N. */
function nitrobenzene(ringDegrees: number, oxideDegrees: number, oxoDegrees: number): ChemDraftDocument {
  const ring = Array.from({ length: 6 }, (_, index): MoleculeAtom =>
    ({ id: `c${index}`, element: "C", ...at({ x: 200, y: 200 }, ringDegrees + 60 * index), formalCharge: 0 }));
  const n = at(ring[0]!, ringDegrees);
  return documentOf([
    ...ring,
    { id: "n", element: "N", ...n, formalCharge: 1 },
    { id: "o1", element: "O", ...at(n, oxideDegrees), formalCharge: -1 },
    { id: "o2", element: "O", ...at(n, oxoDegrees), formalCharge: 0 }
  ], [
    ...ring.map((atom, index): MoleculeBond => ({ id: `r${index}`, fromAtomId: atom.id, toAtomId: `c${(index + 1) % 6}`, order: index % 2 ? "double" : "single" })),
    { id: "cn", fromAtomId: "c0", toAtomId: "n", order: "single" },
    { id: "no1", fromAtomId: "n", toAtomId: "o1", order: "single" },
    { id: "no2", fromAtomId: "n", toAtomId: "o2", order: "double" }
  ]);
}

const exported = (document: ChemDraftDocument) => {
  const svg = exportDocumentToSvg(document).contents;
  return { labels: exportedLabels(svg), lines: exportedLines(svg) };
};

/** A sign's place by its letter, in pt: its ink centre below the letter's ink top, and its ink's left past the
 * letter's ink right (each glyph's own outline extents, `sansSerifLabelFontInk`). */
function signByLetter(label: ExportedLabel) {
  const letter = label.runs[0]!.font.at(-1)!;
  const signRun = label.runs.find((run) => /[+\-]/.test(run.text))!;
  const sign = signRun.font[0]!;
  return {
    drop: ((sign.top + sign.bottom) / 2 - letter.top) / pt,
    gap: (sign.left - letter.right) / pt,
    raisedAfter: signRun.anchor === "start" && sign.left > letter.right && (sign.top + sign.bottom) / 2 < (letter.top + letter.bottom) / 2
  };
}

/** The least gap, in pt, between a bond's drawn lines and a glyph of the label (the rounded ink box bonds are clipped at). */
const lineGap = (lines: readonly ExportedLine[], label: ExportedLabel, character: string) =>
  Math.min(...lines.flatMap((line) => label.runs.flatMap((run) => run.clip.filter((ink) => ink.character === character)
    .map((ink) => lineInkGap(line, ink) / pt))));

const lengthPt = (line: ExportedLine) => Math.hypot(line.x2 - line.x1, line.y2 - line.y1) / pt;

describe("a charge sign's place by its letter, in the exported SVG", () => {
  it.each([
    ["N+ with its bond on the left", documentOf([{ id: "n", element: "N", x: 200, y: 200, formalCharge: 1, hydrogenCount: 0 },
      { id: "c", element: "C", ...at({ x: 200, y: 200 }, 180), formalCharge: 0 }], [{ id: "b", fromAtomId: "c", toAtomId: "n", order: "single" }])],
    ["nitrobenzene, the nitro group on the ring's right", nitrobenzene(0, 60, -60)],
    ["nitrobenzene, the nitro group on the ring's upper left", nitrobenzene(150, 210, 90)]
  ])("sets a + 0.93 pt below N's top and 1.24 pt after its ink: %s", (_name, document) => {
    const nitrogen = exported(document).labels.find((label) => label.label === "N+")!;
    const { drop, gap, raisedAfter } = signByLetter(nitrogen);
    expect(raisedAfter).toBe(true);
    expect(drop).toBeGreaterThanOrEqual(0.93 - 0.1);
    expect(drop).toBeLessThanOrEqual(0.93 + 0.1);
    expect(gap).toBeGreaterThanOrEqual(1.24 - 0.15);
    expect(gap).toBeLessThanOrEqual(1.24 + 0.15);
  });

  it.each([
    ["O- with its bond on the left", documentOf([{ id: "o", element: "O", x: 200, y: 200, formalCharge: -1, hydrogenCount: 0 },
      { id: "c", element: "C", ...at({ x: 200, y: 200 }, 180), formalCharge: 0 }], [{ id: "b", fromAtomId: "c", toAtomId: "o", order: "single" }])],
    ["nitrobenzene, the nitro group on the ring's right", nitrobenzene(0, 60, -60)],
    ["nitrobenzene, the nitro group on the ring's upper left", nitrobenzene(150, 210, 90)]
  ])("sets a - 1.76 pt below O's top and 0.69 pt after its ink: %s", (_name, document) => {
    const oxide = exported(document).labels.find((label) => label.label === "O-")!;
    const { drop, gap, raisedAfter } = signByLetter(oxide);
    expect(raisedAfter).toBe(true);
    expect(drop).toBeGreaterThanOrEqual(1.76 - 0.1);
    expect(drop).toBeLessThanOrEqual(1.76 + 0.1);
    expect(gap).toBeGreaterThanOrEqual(0.69 - 0.15);
    expect(gap).toBeLessThanOrEqual(0.69 + 0.15);
  });

  it("scales both with the label's font size", () => {
    for (const sizePt of [7.5, 20]) {
      const document = documentOf([
        { id: "n", element: "N", x: 100, y: 200, formalCharge: 1, hydrogenCount: 0 },
        { id: "o", element: "O", x: 300, y: 200, formalCharge: -1, hydrogenCount: 0 }
      ], [], { atomLabelFontSizePx: sizePt * pt });
      const { labels } = exported(document);
      const scale = sizePt / 10;
      const plus = signByLetter(labels.find((label) => label.label === "N+")!);
      const minus = signByLetter(labels.find((label) => label.label === "O-")!);
      expect(plus.drop / scale, `${sizePt} pt`).toBeCloseTo(0.93, 1);
      expect(plus.gap / scale, `${sizePt} pt`).toBeCloseTo(1.24, 1);
      expect(minus.drop / scale, `${sizePt} pt`).toBeCloseTo(1.76, 1);
      expect(minus.gap / scale, `${sizePt} pt`).toBeCloseTo(0.69, 1);
    }
  });
});

describe("a sign over its own atom's bond leaving up and to the right, in the exported SVG", () => {
  it.each([20, 30, 40, 50])("keeps an O-'s - raised after it toward a labelled N+ at %d degrees, the bond clearly drawn its margin from every glyph", (degrees) => {
    const o = { x: 200, y: 200 };
    const document = documentOf([
      { id: "o", element: "O", ...o, formalCharge: -1, hydrogenCount: 0 },
      { id: "n", element: "N", ...at(o, degrees), formalCharge: 1, hydrogenCount: 0 }
    ], [{ id: "b", fromAtomId: "o", toAtomId: "n", order: "single" }]);
    const { labels, lines } = exported(document);
    const oxide = labels.find((label) => label.label === "O-")!;
    const nitrogen = labels.find((label) => label.label === "N+")!;
    expect(signByLetter(oxide).raisedAfter).toBe(true);
    expect(signByLetter(nitrogen).raisedAfter).toBe(true);
    const bond = lines.filter((line) => line.bondId === "b");
    expect(bond).toHaveLength(1);
    // Clearly drawn (#655 b r15): at least 1 pt, or two line widths where that is more (two 0.6 pt lines here), not
    // the 0.15 pt hair a bond between two labels shrinks to at the least.
    expect(lengthPt(bond[0]!), `${degrees} degrees`).toBeGreaterThanOrEqual(Math.max(2 * acs.bondStrokeWidthPx / pt, 1) - 0.005);
    // The margin from both signs and both letters (a hair under it where the sampling falls).
    for (const [label, character] of [[oxide, "O"], [oxide, "-"], [nitrogen, "N"], [nitrogen, "+"]] as const) {
      expect(lineGap(bond, label, character), `${degrees} degrees, ${character}`).toBeGreaterThanOrEqual(marginPt - 0.005);
    }
  });

  it("still moves the sign off another atom's bond passing through that place", () => {
    const o = { x: 200, y: 200 };
    // A C-C bond passing level with the "-"'s raised place, 1.1 em across, its atoms away from the O.
    const y = 200 - 0.17 * acs.atomLabelFontSizePx;
    const document = documentOf([
      { id: "o", element: "O", ...o, formalCharge: -1, hydrogenCount: 0 },
      { id: "c", element: "C", ...at(o, 30), formalCharge: 0 },
      { id: "p1", element: "C", x: 205, y, formalCharge: 0 },
      { id: "p2", element: "C", x: 230, y, formalCharge: 0 }
    ], [
      { id: "b", fromAtomId: "o", toAtomId: "c", order: "single" },
      { id: "pp", fromAtomId: "p1", toAtomId: "p2", order: "single" }
    ]);
    const { labels, lines } = exported(document);
    const oxide = labels.find((label) => label.label === "O-")!;
    // Moved off its place by the passing bond (the own bond at 30 degrees alone would leave it there) ...
    const { drop, gap } = signByLetter(oxide);
    expect(Math.abs(drop - 1.76) > 0.1 || Math.abs(gap - 0.69) > 0.15).toBe(true);
    // ... to where the passing line, which is not clipped by the label, keeps the margin from it.
    expect(lineGap(lines.filter((line) => line.bondId === "pp"), oxide, "-")).toBeGreaterThanOrEqual(marginPt - 0.005);
  });
});

describe("a bare element label opened from CDXML is centred on its atom, in the exported SVG", () => {
  /**
   * An "O-" (or "N+") as a file draws it: 10 pt Arial, its element letter centred on the atom (the text position half
   * the letter's advance left of it and 3.58 pt below), the sign at 75% size right after the letter, and the text
   * position `p` at the label's `justification` edge, as the file's own sign width puts it.
   */
  function opened(text: "O-" | "N+", justification: "Left" | "Right" | "Center"): ChemDraftDocument {
    const atom = { x: 150, y: 150 };
    const letterAdvance = text === "O-" ? 7.78 : 7.22;
    const signAdvance = (text === "O-" ? 0.333 : 0.584) * 7.5;
    const left = atom.x - letterAdvance / 2;
    const px = justification === "Right" ? left + letterAdvance + signAdvance
      : justification === "Center" ? left + (letterAdvance + signAdvance) / 2 : left;
    const neighbour = { x: atom.x - 14.4, y: atom.y };
    const cdxml = `<CDXML LabelFont="3" LabelSize="10"><fonttable><font id="3" charset="iso-8859-1" name="Arial"/></fonttable>`
      + `<page id="2"><fragment id="3"><n id="1" p="${atom.x} ${atom.y}" Element="${text === "O-" ? 8 : 7}" Charge="${text === "O-" ? -1 : 1}" NumHydrogens="0">`
      + `<t p="${px} ${atom.y + 3.58}" BoundingBox="${left + 0.4} ${atom.y - 3.8} ${left + letterAdvance + signAdvance} ${atom.y + 3.8}"`
      + ` Justification="${justification}" LabelJustification="${justification}"><s font="3" size="10" face="96">${text}</s></t></n>`
      + `<n id="10" p="${neighbour.x} ${neighbour.y}"/><b id="20" B="10" E="1"/></fragment></page></CDXML>`;
    const result = openChemDraftPayload(cdxml);
    expect(result.document, JSON.stringify(result.warnings)).toBeDefined();
    const molecule = result.document!.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
    molecule.style = stylePresetToObjectStyle(Acs1996StylePreset);
    return result.document!;
  }

  it.each(["Right", "Left", "Center"] as const)("O- and N+ with LabelJustification %s: the letter's ink within 0.05 pt of its atom", (justification) => {
    for (const text of ["O-", "N+"] as const) {
      const document = opened(text, justification);
      const molecule = document.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
      const atom = molecule.atoms.find((candidate) => candidate.element === text[0])!;
      const label = exported(document).labels.find((candidate) => candidate.label === text)!;
      const letter = label.runs[0]!.font[0]!;
      expect(Math.abs((letter.left + letter.right) / 2 - atom.x) / pt, `${text} ${justification}`).toBeLessThanOrEqual(0.05);
      expect(signByLetter(label).raisedAfter).toBe(true);
    }
  });
});

describe("bond ends at N, O and S, in the exported SVG", () => {
  it.each(["N", "O", "S"])("keep 1.60 to 1.90 pt from %s's glyph ink from 0 to 180 degrees", (element) => {
    for (let degrees = 0; degrees <= 180; degrees += 15) {
      const x = { x: 200, y: 200 };
      const document = documentOf([
        { id: "x", element, ...x, formalCharge: 0, hydrogenCount: 0 },
        { id: "c", element: "C", ...at(x, degrees), formalCharge: 0 }
      ], [{ id: "b", fromAtomId: "c", toAtomId: "x", order: "single" }]);
      const { labels, lines } = exported(document);
      const gap = lineGap(lines, labels[0]!, element);
      expect(gap, `${element} at ${degrees}`).toBeGreaterThanOrEqual(1.6 - 0.005);
      expect(gap, `${element} at ${degrees}`).toBeLessThanOrEqual(1.9);
    }
  });
});
