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
import { atomLabelBondMinimumDrawnLength } from "@chemdraft/layout-engine";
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

/** A line's least gap to each of `labels`' glyphs (letters and sign), in pt. */
const labelGapsPt = (line: ExportedLine, labels: readonly ExportedLabel[]) =>
  labels.map((label) => Math.min(...label.runs.flatMap((run) => run.clip.map((ink) => lineInkGap(line, ink) / pt))));

/**
 * Asserts a line between two labels keeps its floor (`atomLabelBondMinimumDrawnLength`: 3 pt or 20% of the bond since
 * #655 b r27, 40% in r18 to r26), or, where the labels' own ink leaves less (both ends at the least gap, half a line width), is no
 * longer than it.
 */
function expectFloorOrCrowded(line: ExportedLine, labels: readonly ExportedLabel[], context: string) {
  const floorPt = atomLabelBondMinimumDrawnLength(L) / pt;
  const crowded = labelGapsPt(line, labels).every((gap) => gap <= acs.bondStrokeWidthPx / 2 / pt + 0.01);
  if (crowded) expect(lengthPt(line), `${context}: crowded, so short of the floor`).toBeLessThanOrEqual(floorPt + 0.005);
  else expect(lengthPt(line), context).toBeGreaterThanOrEqual(floorPt - 0.005);
}

describe("a charge sign's place by its letter, in the exported SVG", () => {
  it.each([
    ["N+ with its bond on the left", documentOf([{ id: "n", element: "N", x: 200, y: 200, formalCharge: 1, hydrogenCount: 0 },
      { id: "c", element: "C", ...at({ x: 200, y: 200 }, 180), formalCharge: 0 }], [{ id: "b", fromAtomId: "c", toAtomId: "n", order: "single" }])],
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
    ["nitrobenzene, the nitro group on the ring's right", nitrobenzene(0, 60, -60)]
  ])("sets a - 1.76 pt below O's top and 0.69 pt after its ink: %s", (_name, document) => {
    const oxide = exported(document).labels.find((label) => label.label === "O-")!;
    const { drop, gap, raisedAfter } = signByLetter(oxide);
    expect(raisedAfter).toBe(true);
    expect(drop).toBeGreaterThanOrEqual(1.76 - 0.1);
    expect(drop).toBeLessThanOrEqual(1.76 + 0.1);
    expect(gap).toBeGreaterThanOrEqual(0.69 - 0.15);
    expect(gap).toBeLessThanOrEqual(0.69 + 0.15);
  });

  // Until #655 b r17 these signs stayed raised after their letters over their own atom's bond leaving up and to the
  // right: the N+'s "+" between N and the O- above it right, and in the other orientation the O-'s "-" between O and
  // the N+. Kept there, either bond would be drawn shorter than its floor (3 pt or, in r18 to r26, 40% of the bond,
  // `atomLabelBondMinimumDrawnLength`), so each sign moves to a place off both N-O bonds' corridors. (Since r18 no
  // sign is left over its own bond at all.) At r18's 40% the N+ and O- ink alone left the N-O- less than its floor,
  // which then kept half a line width at both ends and drew what was left; at r27's 3 pt it keeps its floor.
  it.each([
    ["N+", "the ring's right", nitrobenzene(0, 60, -60)],
    ["O-", "the ring's upper left", nitrobenzene(150, 210, 90)]
  ])("moves the %s sign off its rising N-O bond in nitrobenzene, the nitro group on %s", (label, _side, document) => {
    const { labels, lines } = exported(document);
    const charged = labels.find((candidate) => candidate.label === label)!;
    const atoms = new Map(document.pages[0]!.objects.flatMap((object) => object.type === "molecule" ? object.atoms : []).map((atom) => [atom.id, atom]));
    const sign = charged.runs.flatMap((run) => run.clip.filter((ink) => /[+\-]/.test(ink.character)));
    expect(sign.length).toBe(1);
    for (const bondId of ["no1", "no2"]) {
      const drawn = lines.filter((line) => line.bondId === bondId);
      const n = atoms.get("n")!;
      const o = atoms.get(bondId === "no1" ? "o1" : "o2")!;
      // The bond's corridor: its whole path from atom to atom, as wide as its lines are drawn across it.
      const offsets = drawn.map((line) => ((line.x1 - n.x) * -(o.y - n.y) + (line.y1 - n.y) * (o.x - n.x)) / L);
      const half = Math.max(...offsets.map(Math.abs)) + acs.bondStrokeWidthPx / 2;
      const corridor: ExportedLine = { bondId, x1: n.x, y1: n.y, x2: o.x, y2: o.y, width: 2 * half };
      expect(lineInkGap(corridor, sign[0]!), `${label} to ${bondId}'s corridor`).toBeGreaterThan(0);
      const ends = labels.filter((candidate) => [n, o].some((point) => Math.hypot(candidate.x - point.x, candidate.y - point.y) < 0.5));
      expect(ends, bondId).toHaveLength(2);
      for (const line of drawn) expectFloorOrCrowded(line, ends, bondId);
    }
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
  it.each([20, 30, 40, 50])("an O-'s - toward a labelled N+ at %d degrees is off the bond, which keeps its floor", (degrees) => {
    const o = { x: 200, y: 200 };
    const document = documentOf([
      { id: "o", element: "O", ...o, formalCharge: -1, hydrogenCount: 0 },
      { id: "n", element: "N", ...at(o, degrees), formalCharge: 1, hydrogenCount: 0 }
    ], [{ id: "b", fromAtomId: "o", toAtomId: "n", order: "single" }]);
    const { labels, lines } = exported(document);
    const oxide = labels.find((label) => label.label === "O-")!;
    const nitrogen = labels.find((label) => label.label === "N+")!;
    expect(signByLetter(nitrogen).raisedAfter).toBe(true);
    const bond = lines.filter((line) => line.bondId === "b");
    expect(bond).toHaveLength(1);
    // Clearly drawn: since #655 b r17 at least the floor every label bond keeps (3 pt or 20% of the bond since r27, 3 pt
    // here; 40%, 5.76 pt, in r18 to r26; 4.32 pt in r17; r15 asked 1.2 pt), the "-" off the bond. The ink of O and N alone leaves this
    // bond about its floor, so the margins give way, and where even half a line width at both ends leaves less the
    // line draws what is left.
    const floorPt = atomLabelBondMinimumDrawnLength(L) / pt;
    expectFloorOrCrowded(bond[0]!, [oxide, nitrogen], `${degrees} degrees`);
    // Off the bond's whole path from atom to atom: risen clear of it after the O at 20 degrees, lowered after it at
    // 30. At 40 and 50 degrees, since r27, it stays beside the O where it always goes, the bond passing above it with
    // at least half a line width to spare, as the owner's ACS 1996 drawing sets a sign (through r26 it moved out from
    // the bond by its whole 1.6 pt margin; r16 kept it in place over the bond at 30 to 50 degrees).
    const n = at(o, degrees);
    const corridor: ExportedLine = { bondId: "b", x1: o.x, y1: o.y, x2: n.x, y2: n.y, width: acs.bondStrokeWidthPx };
    const minus = oxide.runs.flatMap((run) => run.clip.filter((ink) => ink.character === "-"));
    expect(minus).toHaveLength(1);
    if (degrees >= 40) {
      const { drop, gap } = signByLetter(oxide);
      expect(drop, `${degrees} degrees`).toBeCloseTo(1.76, 1);
      expect(gap, `${degrees} degrees`).toBeCloseTo(0.69, 1);
      expect(lineInkGap(corridor, minus[0]!) / pt, `${degrees} degrees: the "-" to the bond's path`)
        .toBeGreaterThanOrEqual(acs.bondStrokeWidthPx / 2 / pt - 0.005);
    } else {
      expect(lineInkGap(corridor, minus[0]!) / pt, `${degrees} degrees: the "-" to the bond's path`).toBeGreaterThan(1);
    }
    // The margin from both signs and both letters (a hair under it where the sampling falls), or, where the floor
    // takes it, at least half a line width.
    for (const [label, character] of [[oxide, "O"], [oxide, "-"], [nitrogen, "N"], [nitrogen, "+"]] as const) {
      const gap = lineGap(bond, label, character);
      expect(gap, `${degrees} degrees, ${character}`).toBeGreaterThanOrEqual(acs.bondStrokeWidthPx / 2 / pt - 0.005);
      if (gap < marginPt - 0.005) expect(lengthPt(bond[0]!), `${degrees} degrees, ${character}`).toBeLessThanOrEqual(floorPt + 0.005);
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
    // Moved off its place by the passing bond ...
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
