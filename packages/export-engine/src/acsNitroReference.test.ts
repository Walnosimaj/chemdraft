// #655 b r27: the owner drew nitrobenzene by hand in the ACS 1996 style (14.4 pt bonds, 0.6 pt lines, 10 pt Arial
// labels, a 7.5 pt sign, a 1.6 pt margin), and two of our rules differed from it. (a) Its N-O lines are 3.05 to 4.27 pt
// long: the bond floor next to a label is now 3 pt or 20% of the bond (`atomLabelBondMinimumDrawnLength`; 40% in r18 to
// r26 held them at 5.76 pt). (b) The floor still lifts a true sliver to 3 pt. (c) Its N's "+" sits beside the letter at
// its upper right, the sign's ink centre about 5.8 pt right of and 2.6 pt above the letter's ink centre; through r26 the
// sign moved off the rising N-O- by the label's whole bond gap. It still never touches a bond of its atom. Every number
// is read from the SVG that Export SVG writes (`exportedLabelInk.testUtils`); every document is built in the test.

import {
  Acs1996StylePreset,
  ChemDraftSyntheticStylePreset,
  applyPatch,
  createEmptyDocument,
  stylePresetToObjectStyle,
  type ChemDraftDocument,
  type ChemDraftStylePreset,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { atomLabelBondMinimumDrawnLength } from "@chemdraft/layout-engine";
import { describe, expect, it } from "vitest";
import { exportedLabels, exportedLines, lineInkGap, pt, type ExportedLabel, type ExportedLine, type PageGlyphInk } from "./exportedLabelInk.testUtils";
import { exportDocumentToSvg } from "./svg";

const acs = Acs1996StylePreset.drawing;
const timestamp = "2026-12-20T00:00:00.000Z";

/** A point `length` from `from` at `degrees` (counter-clockwise from the right; the page's y runs down). */
const at = (from: { x: number; y: number }, degrees: number, length: number) =>
  ({ x: from.x + length * Math.cos((degrees * Math.PI) / 180), y: from.y - length * Math.sin((degrees * Math.PI) / 180) });

function documentOf(preset: ChemDraftStylePreset, atoms: MoleculeAtom[], bonds: MoleculeBond[], style: MoleculeObject["style"] = {}): ChemDraftDocument {
  const object: MoleculeObject = {
    id: "m", type: "molecule", x: 0, y: 0, width: 400, height: 400, rotation: 0,
    structureFormat: "smiles", structure: "", superatoms: [], rGroups: [],
    style: { ...stylePresetToObjectStyle(preset), ...style }, atoms, bonds
  };
  return applyPatch(createEmptyDocument({ now: timestamp }), { op: "addObject", pageId: "page_001", object }, { now: timestamp });
}

/** Nitrobenzene at ACS 1996: the ring round (200, 200), the nitro group on the ring carbon at `ringDegrees`, its O-
 * and =O at `oxideDegrees` and `oxoDegrees` from the N; its bonds `scale` times the preset's, with `style` over it. */
function nitrobenzene(ringDegrees: number, oxideDegrees: number, oxoDegrees: number, style: MoleculeObject["style"] = {}, scale = 1): ChemDraftDocument {
  const L = acs.bondLengthPx * scale;
  const ring = Array.from({ length: 6 }, (_, index): MoleculeAtom =>
    ({ id: `c${index}`, element: "C", ...at({ x: 200, y: 200 }, ringDegrees + 60 * index, L), formalCharge: 0 }));
  const n = at(ring[0]!, ringDegrees, L);
  return documentOf(Acs1996StylePreset, [
    ...ring,
    { id: "n", element: "N", ...n, formalCharge: 1 },
    { id: "o1", element: "O", ...at(n, oxideDegrees, L), formalCharge: -1 },
    { id: "o2", element: "O", ...at(n, oxoDegrees, L), formalCharge: 0 }
  ], [
    ...ring.map((atom, index): MoleculeBond => ({ id: `r${index}`, fromAtomId: atom.id, toAtomId: `c${(index + 1) % 6}`, order: index % 2 ? "double" : "single" })),
    { id: "cn", fromAtomId: "c0", toAtomId: "n", order: "single" },
    { id: "no1", fromAtomId: "n", toAtomId: "o1", order: "single" },
    { id: "no2", fromAtomId: "n", toAtomId: "o2", order: "double" }
  ], style);
}

/** The owner's orientation: the nitro group on the ring's right, its O- up and to the right, its =O down and right. */
const ownersNitrobenzene = () => nitrobenzene(0, 60, -60);

const exported = (document: ChemDraftDocument) => {
  const svg = exportDocumentToSvg(document).contents;
  return { labels: exportedLabels(svg), lines: exportedLines(svg) };
};

const lengthPt = (line: ExportedLine) => Math.hypot(line.x2 - line.x1, line.y2 - line.y1) / pt;
const centre = (ink: PageGlyphInk) => ({ x: (ink.left + ink.right) / 2, y: (ink.top + ink.bottom) / 2 });

/** Where a label's sign's ink centre lies from its letter's ink centre, in pt (y down), each glyph's own outline
 * extents (`sansSerifLabelFontInk`), and the sign's rounded ink box (what a bond is clipped at). */
function signFromLetter(label: ExportedLabel) {
  const letter = centre(label.runs[0]!.font[0]!);
  const signRun = label.runs.find((run) => /[+\-]/.test(run.text))!;
  const sign = centre(signRun.font[0]!);
  return { x: (sign.x - letter.x) / pt, y: (sign.y - letter.y) / pt, clip: signRun.clip[0]! };
}

describe("(a) the owner's ACS 1996 nitro group: N-O lines 3.0 to 4.4 pt (the floor 3 pt or 20% of the bond)", () => {
  it("states the floor at ACS 1996: 3 pt, which 20% of its 14.4 pt bond (2.88 pt) does not pass", () => {
    expect(acs.bondLengthPx / pt).toBeCloseTo(14.4, 9);
    expect(acs.atomLabelFontSizePx / pt).toBeCloseTo(10, 9);
    expect(acs.atomLabelFontFamily).toMatch(/Arial/);
    expect(atomLabelBondMinimumDrawnLength(acs.bondLengthPx) / pt).toBeCloseTo(3, 9);
  });

  it.each([
    ["the owner's orientation (the nitro group on the ring's right, O- up)", ownersNitrobenzene],
    ["the nitro group on the ring's right, =O up", () => nitrobenzene(0, -60, 60)],
    ["the nitro group above the ring", () => nitrobenzene(90, 150, 30)],
    ["the nitro group on the ring's upper left", () => nitrobenzene(150, 210, 90)]
  ])("draws every N-O line 3.0 to 4.4 pt in %s", (_name, build) => {
    const { lines } = exported(build());
    for (const bondId of ["no1", "no2"]) {
      const drawn = lines.filter((line) => line.bondId === bondId);
      expect(drawn, bondId).toHaveLength(bondId === "no2" ? 2 : 1);
      for (const line of drawn) {
        // 0.005 pt: the 0.001 units the SVG carries its ends to.
        expect(lengthPt(line), bondId).toBeGreaterThanOrEqual(3 - 0.005);
        expect(lengthPt(line), bondId).toBeLessThanOrEqual(4.4);
      }
    }
  });
});

describe("(b) the floor still lifts a sliver to 3 pt", () => {
  it.each([
    // ACS 1996: a level N-O at 12 pt; its ink and both whole 1.6 pt margins would leave 2.45 pt.
    ["ACS 1996, a 12 pt N-O", Acs1996StylePreset, 12 * pt],
    // The default style at its 1.0 pixel scale (one document unit a pixel; 15-unit labels, 2-unit lines): a level N-O
    // at 16 units, its ink and whole margins leaving a sliver.
    ["the default style, a 16-unit N-O", ChemDraftSyntheticStylePreset, 16]
  ])("in %s", (_name, preset, length) => {
    const floor = atomLabelBondMinimumDrawnLength(length);
    // 3 pt, 4 units: 20% of the bond is less.
    expect(floor).toBeCloseTo(4, 9);
    const document = documentOf(preset, [
      { id: "n", element: "N", x: 200, y: 200, formalCharge: 0, hydrogenCount: 0 },
      { id: "o", element: "O", x: 200 + length, y: 200, formalCharge: 0, hydrogenCount: 0 }
    ], [{ id: "b", fromAtomId: "n", toAtomId: "o", order: "single" }]);
    const { labels, lines } = exported(document);
    const [line] = lines.filter((candidate) => candidate.bondId === "b");
    // The margins whole would leave less than the floor: a sliver.
    const ink = labels.flatMap((label) => label.runs.flatMap((run) => run.clip));
    const nRight = Math.max(...ink.filter((glyph) => glyph.character === "N").map((glyph) => glyph.right));
    const oLeft = Math.min(...ink.filter((glyph) => glyph.character === "O").map((glyph) => glyph.left));
    const margin = Math.min(preset.drawing.bondMarginWidthPx, 0.2 * preset.drawing.atomLabelFontSizePx);
    expect(oLeft - nRight - 2 * margin).toBeLessThan(floor);
    // Lifted to 3 pt, the margins giving way, never past half a line width from the ink.
    expect(lengthPt(line!) * pt).toBeCloseTo(floor, 2);
    for (const glyph of ink) expect(lineInkGap(line!, glyph)).toBeGreaterThanOrEqual(preset.drawing.bondStrokeWidthPx / 2 - 0.01);
  });
});

describe("(c) N's + beside the letter, as the owner's ACS 1996 nitrobenzene sets it", () => {
  it("sets the + ink centre within 0.5 pt of 5.8 pt right of and 2.6 pt above the N's ink centre, touching no bond", () => {
    const { labels, lines } = exported(ownersNitrobenzene());
    const nitrogen = labels.find((label) => label.label === "N+")!;
    const plus = signFromLetter(nitrogen);
    expect(Math.hypot(plus.x - 5.8, plus.y - -2.6), `the + at (${plus.x.toFixed(2)}, ${plus.y.toFixed(2)}) pt`).toBeLessThanOrEqual(0.5);
    // Clear of every bond line by at least half a line width (the least a bond end keeps from a glyph).
    for (const line of lines) {
      expect(lineInkGap(line, plus.clip) / pt, `the + to ${line.bondId}`).toBeGreaterThanOrEqual(acs.bondStrokeWidthPx / 2 / pt - 0.005);
    }
    // Through r26 the + moved 0.75 pt farther out, off the rising N-O- by the label's whole 1.6 pt gap.
    expect(plus.x).toBeLessThan(6.3);
  });

  it("keeps the + beside the letter with the =O down and to the right at -24 degrees, the O- at 96, the ring at -144", () => {
    // #655 b r28: through r27 this + was lifted to about (5.85, -4.26) pt: the box enclosing it met the =O's path by
    // its lower left corner, which the "+" glyph leaves empty. Its own rounded ink keeps clear of that path.
    const document = nitrobenzene(36, 96, -24);
    const atoms = (document.pages[0]!.objects[0] as MoleculeObject).atoms;
    const nitrogen = atoms.find((atom) => atom.id === "n")!;
    const degreesTo = (id: string) => {
      const atom = atoms.find((candidate) => candidate.id === id)!;
      return (Math.atan2(nitrogen.y - atom.y, atom.x - nitrogen.x) * 180) / Math.PI;
    };
    expect(degreesTo("o2")).toBeCloseTo(-24, 9);
    expect(degreesTo("o1")).toBeCloseTo(96, 9);
    expect(degreesTo("c0")).toBeCloseTo(-144, 9);
    const { labels, lines } = exported(document);
    const plus = signFromLetter(labels.find((label) => label.label === "N+")!);
    expect(Math.hypot(plus.x - 5.8, plus.y - -2.6), `the + at (${plus.x.toFixed(2)}, ${plus.y.toFixed(2)}) pt`).toBeLessThanOrEqual(0.5);
    for (const line of lines) {
      expect(lineInkGap(line, plus.clip) / pt, `the + to ${line.bondId}`).toBeGreaterThanOrEqual(acs.bondStrokeWidthPx / 2 / pt - 0.005);
    }
    // The =O's lines, which the + now sits within the label's bond gap of, keep the floor.
    for (const line of lines.filter((candidate) => candidate.bondId === "no2")) {
      expect(lengthPt(line)).toBeGreaterThanOrEqual(3 - 0.005);
    }
  });

  it("keeps every charge sign at least half a line width from every bond line, the nitro group turned in 3 degree steps", () => {
    for (const [ring, oxide, oxo] of [[36, 96, -24], [0, 60, -60], [0, -60, 60]] as const) {
      for (let turn = 0; turn < 360; turn += 3) {
        const { labels, lines } = exported(nitrobenzene(ring + turn, oxide + turn, oxo + turn));
        for (const label of labels) {
          const sign = label.runs.find((run) => /[+\-]/.test(run.text));
          if (!sign) continue;
          for (const line of lines) {
            expect(lineInkGap(line, sign.clip[0]!) / pt, `${label.label} to ${line.bondId} at ${ring + turn}`)
              .toBeGreaterThanOrEqual(acs.bondStrokeWidthPx / 2 / pt - 0.005);
          }
        }
      }
    }
  }, 60_000);

  it("leaves the O-'s - where it was (within 0.3 pt of r26's place, 5.02 pt right of and 1.78 pt above the O)", () => {
    const { labels } = exported(ownersNitrobenzene());
    const minus = signFromLetter(labels.find((label) => label.label === "O-")!);
    expect(Math.hypot(minus.x - 5.02, minus.y - -1.78)).toBeLessThanOrEqual(0.3);
  });

  it("scales the beside place with the letters' size", () => {
    for (const sizePt of [7.5, 20]) {
      // The bonds drawn in proportion, so the beside place is as free of them as at 10 pt.
      const scale = sizePt / 10;
      const document = nitrobenzene(0, 60, -60, { atomLabelFontSizePx: sizePt * pt, bondLengthPx: acs.bondLengthPx * scale }, scale);
      const plus = signFromLetter(exported(document).labels.find((label) => label.label === "N+")!);
      expect(plus.x / scale, `${sizePt} pt`).toBeCloseTo(5.85, 1);
      expect(plus.y / scale, `${sizePt} pt`).toBeCloseTo(-2.51, 1);
    }
  });

  it("still moves the + off a bond the beside place would touch: the =O up and to the right", () => {
    // The N=O's two lines leave the N at 60 degrees, one of them through the beside place: the sign goes elsewhere
    // (the lowered place after the N, as through r26) and touches no bond.
    const { labels, lines } = exported(nitrobenzene(0, -60, 60));
    const plus = signFromLetter(labels.find((label) => label.label === "N+")!);
    expect(plus.y).toBeGreaterThan(0);
    for (const line of lines) {
      expect(lineInkGap(line, plus.clip) / pt, `the + to ${line.bondId}`).toBeGreaterThanOrEqual(acs.bondStrokeWidthPx / 2 / pt - 0.005);
    }
  });
});
