// @vitest-environment jsdom

// The reporter's nitrobenzenes (#655 b), opened from CDXML through the app's own open path and exported as SVG,
// as the pictures were made: a charge sign keeps the label's bond gap from every bond line the export draws,
// and sits on no bond. The CDXML is written here from those files' atom and label coordinates (points), not
// read from them. The sign's ink is the module's own glyph box for the run the export wrote; every bond line
// is read from the exported SVG. Default-style nitrobenzene pasted as SMILES is checked the same way, in the
// default style and with ACS 1996 applied.

import { describe, expect, it } from "vitest";
import { Acs1996StylePreset, applyPatches, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { createSmilesMolecule, pastedStructureDepictionFromMolfile } from "@chemdraft/document-workflow-core";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import {
  atomLabelBondGapPx,
  atomLabelBondMinimumDrawnLength,
  atomLabelBondMinimumGapPx,
  atomLabelBondMinimumVisibleLength,
  planMoleculeAtomLabels
} from "@chemdraft/layout-engine";
import { boxSegmentDistance, chargeSignInkOnPage, chargeSignShapesOnPage, strokeShapesGap, type DrawnBondStroke } from "@chemdraft/layout-engine/testing";
import { createPhase4Document, exportPhase4Svg, openNativeDocument } from "./documentWorkflow";
import { nativeStylePresetPatchForSelection } from "./nativeStylePresetCommand";

interface FileAtom { id: string; p: [number, number]; element?: number; charge?: number; hydrogens: number; label?: string; t?: [number, number] }

/** A one-fragment CDXML page, its labels given only a text position and justification (no BoundingBox), as the
 * reporter's files. */
function cdxml(atoms: readonly FileAtom[], bonds: readonly [string, string, number][]): string {
  const nodes = atoms.map((atom) => `<n id="${atom.id}" p="${atom.p.join(" ")}"`
    + (atom.element ? ` Element="${atom.element}"` : "") + (atom.charge ? ` Charge="${atom.charge}"` : "")
    + ` NumHydrogens="${atom.hydrogens}">`
    + (atom.label ? `<t p="${atom.t!.join(" ")}" LabelJustification="Left"><s font="3" size="10" face="96">${atom.label}</s></t>` : "")
    + "</n>").join("\n");
  const links = bonds.map(([from, to, order], index) => `<b id="${100 + index}" B="${from}" E="${to}" Order="${order}"/>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<CDXML BondLength="14.4" LabelFont="3" LabelSize="10" LabelFace="96">
<fonttable><font id="3" charset="iso-8859-1" name="Arial"/></fonttable>
<page id="1"><fragment id="2">
${nodes}
${links}
</fragment></page></CDXML>`;
}

const nitroBonds: [string, string, number][] = [
  ["3", "4", 1], ["3", "8", 2], ["4", "5", 2], ["5", "6", 1], ["6", "7", 2], ["7", "8", 1], ["8", "9", 1], ["9", "10", 2], ["9", "11", 1]
];

/** a-export: a rotated nitrobenzene (a 3D model's projection). */
const rotated = cdxml([
  { id: "3", p: [40.9691, 19.7124], hydrogens: 1 }, { id: "4", p: [26.6534, 18], hydrogens: 1 },
  { id: "5", p: [18, 29.4638], hydrogens: 1 }, { id: "6", p: [23.5766, 42.66], hydrogens: 1 },
  { id: "7", p: [37.8405, 44.4909], hydrogens: 1 }, { id: "8", p: [46.5067, 32.9984], hydrogens: 0 },
  { id: "9", p: [61.5215, 34.8601], element: 7, charge: 1, hydrogens: 0, label: "N", t: [57.9115, 38.4401] },
  { id: "10", p: [65.9852, 46.7311], element: 8, hydrogens: 0, label: "O", t: [62.0952, 50.3111] },
  { id: "11", p: [68.8673, 24.4273], element: 8, charge: -1, hydrogens: 0, label: "O", t: [64.9773, 28.0073] }
], nitroBonds);

/** c-ideal-flat: the same nitrobenzene at ideal angles. */
const flat = cdxml([
  { id: "3", p: [47.2, 27.529], hydrogens: 1 }, { id: "4", p: [32.8, 27.529], hydrogens: 1 },
  { id: "5", p: [25.6, 40], hydrogens: 1 }, { id: "6", p: [32.8, 52.471], hydrogens: 1 },
  { id: "7", p: [47.2, 52.471], hydrogens: 1 }, { id: "8", p: [54.4, 40], hydrogens: 0 },
  { id: "9", p: [68.8, 40], element: 7, charge: 1, hydrogens: 0, label: "N", t: [65.2, 43.6] },
  { id: "10", p: [76, 52.47], element: 8, hydrogens: 0, label: "O", t: [72.4, 56.07] },
  { id: "11", p: [76, 27.53], element: 8, charge: -1, hydrogens: 0, label: "O", t: [72.4, 31.13] }
], nitroBonds);

/** d-sulfonate: silver methanesulfonate, Ag+ bonded to the O-. */
const sulfonate = cdxml([
  { id: "3", p: [46.5085, 26.5747], hydrogens: 3 },
  { id: "4", p: [35.0694, 29.0993], element: 16, hydrogens: 0, label: "S", t: [31.7344, 32.6793] },
  { id: "5", p: [37.8906, 39.5374], element: 8, hydrogens: 0, label: "O", t: [34.0006, 43.1174] },
  { id: "6", p: [31.7497, 18], element: 8, hydrogens: 0, label: "O", t: [27.8597, 21.58] },
  { id: "7", p: [24.4775, 33.0627], element: 8, charge: -1, hydrogens: 0, label: "O", t: [20.5875, 36.6427] },
  { id: "8", p: [18, 49.6768], element: 47, charge: 1, hydrogens: 0, label: "Ag", t: [11.885, 53.2568] }
], [["3", "4", 1], ["4", "5", 2], ["4", "6", 2], ["4", "7", 1], ["7", "8", 1]]);

function opened(contents: string): ChemDraftDocument {
  const result = openNativeDocument(contents);
  expect(result.document, JSON.stringify(result.warnings)).toBeDefined();
  return result.document!;
}

const smiles = "c1ccccc1[N+](=O)[O-]";

/** Nitrobenzene pasted as SMILES into a new drawing, in the default style or with ACS 1996 applied. */
function pastedNitrobenzene(style: "default" | "ACS 1996"): ChemDraftDocument {
  let document = createPhase4Document("Nitrobenzene");
  const object = createSmilesMolecule(document, { x: 300, y: 300 },
    pastedStructureDepictionFromMolfile(depictSmiles2D(smiles).molfile), smiles);
  document = applyPatches(document, [{ op: "addObject", pageId: document.pages[0]!.id, object }]);
  if (style === "ACS 1996") document = applyPatches(document, nativeStylePresetPatchForSelection(document, Acs1996StylePreset.id, [object.id]).patches);
  return document;
}

/** Every bond line the exported SVG draws, as strokes. */
function exportedStrokes(svg: string): DrawnBondStroke[] {
  const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
  return [...parsed.querySelectorAll("line[data-bond-id][data-bond-segment]")].map((line) => ({
    bondId: line.getAttribute("data-bond-id")!,
    x1: Number(line.getAttribute("x1")), y1: Number(line.getAttribute("y1")),
    x2: Number(line.getAttribute("x2")), y2: Number(line.getAttribute("y2")),
    width: Number(line.getAttribute("stroke-width"))
  }));
}

/** The charge runs the exported SVG writes, by label text, with the group's translation. */
function exportedChargeRuns(svg: string): { label: string; x: number; y: number; anchor: string; dx: number; dy: number }[] {
  const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
  return [...parsed.querySelectorAll("g[data-atom-label]")].flatMap((group) => {
    const run = group.querySelector('text[data-atom-label-run="charge"]');
    if (!run) return [];
    const [, dx, dy] = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(group.getAttribute("transform") ?? "")!;
    return [{ label: group.getAttribute("data-atom-label")!, x: Number(run.getAttribute("x")), y: Number(run.getAttribute("y")),
      anchor: run.getAttribute("text-anchor") ?? "start", dx: Number(dx), dy: Number(dy) }];
  });
}

async function checkSigns(document: ChemDraftDocument) {
  const molecule = document.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
  const svg = (await exportPhase4Svg(document, { includeWarnings: false })).contents;
  const strokes = exportedStrokes(svg);
  const runs = exportedChargeRuns(svg);
  const atomById = new Map(molecule.atoms.map((atom) => [atom.id, atom]));
  const signs = planMoleculeAtomLabels(molecule).filter((plan) => !plan.labelAnchor && /^[A-Z][a-z]?[+-]$/.test(plan.label));
  expect(signs.length).toBeGreaterThan(0);
  const measured: Record<string, { leastGap: number; nearest: string }> = {};
  for (const plan of signs) {
    // The export wrote this sign where the plan put it.
    const sign = plan.layout.runs.at(-1)!;
    const written = runs.find((run) => run.label === plan.label && Math.abs(run.dx - plan.anchor.x) < 1e-3 && Math.abs(run.dy - plan.anchor.y) < 1e-3)!;
    expect(written, plan.label).toBeDefined();
    // Written to 0.001 units.
    expect(Math.abs(written.x - sign.x)).toBeLessThanOrEqual(0.0005 + 1e-9);
    expect(Math.abs(written.y - sign.y)).toBeLessThanOrEqual(0.0005 + 1e-9);
    expect(written.anchor).toBe(sign.textAnchor);
    const ink = chargeSignInkOnPage(plan);
    // The gap is kept from the sign's glyph ink (the rounded boxes bonds are clipped at, #655 b r14).
    const shapes = chargeSignShapesOnPage(plan);
    const gap = atomLabelBondGapPx(plan.drawingStyle, plan.drawingStyle, molecule.style.atomLabelBondClearancePx as number | undefined);
    let leastGap = Number.POSITIVE_INFINITY;
    let nearest = "";
    // Each bond line by line: its least gap to the sign and its shortest line.
    const byBond = new Map<string, { gap: number; shortest: number }>();
    for (const stroke of strokes) {
      const between = strokeShapesGap(stroke, shapes);
      const length = Math.hypot(stroke.x2 - stroke.x1, stroke.y2 - stroke.y1);
      const seen = byBond.get(stroke.bondId);
      byBond.set(stroke.bondId, { gap: Math.min(seen?.gap ?? Number.POSITIVE_INFINITY, between), shortest: Math.min(seen?.shortest ?? Number.POSITIVE_INFINITY, length) });
      if (between < leastGap) {
        leastGap = between;
        nearest = stroke.bondId;
      }
    }
    for (const [bondId, { gap: bondGap, shortest }] of byBond) {
      const bond = molecule.bonds.find((candidate) => candidate.id === bondId)!;
      const [from, to] = [atomById.get(bond.fromAtomId)!, atomById.get(bond.toAtomId)!];
      const floor = atomLabelBondMinimumDrawnLength(Math.hypot(to.x - from.x, to.y - from.y));
      const own = bond.fromAtomId === plan.atom.id || bond.toAtomId === plan.atom.id;
      if (shortest <= atomLabelBondMinimumVisibleLength(Number.POSITIVE_INFINITY) + 2e-3) {
        // A line between two labels with no room for both gaps keeps only its hair
        // (`atomLabelBondMinimumVisibleLength`), its gaps giving way equally; it still meets no ink.
        expect(bondGap, `${plan.label} sign to ${bondId}, a hair`).toBeGreaterThan(0);
      } else if (own && shortest <= floor + 2e-3) {
        // Since #655 b r27 a sign stays beside its letter where it keeps half a line width from its own atom's bonds,
        // and such a bond it sits within the gap of is clipped past it only as far as keeps the bond's floor: a line
        // of its own atom held at its floor keeps at least half a line width from the sign (the rotated
        // nitrobenzene's N-O-, 1.17 pt from the "+"). Only its own atom's bonds: every other bond keeps the whole gap.
        expect(bondGap, `${plan.label} sign to its own ${bondId}, held at its floor`).toBeGreaterThanOrEqual(
          atomLabelBondMinimumGapPx(plan.drawingStyle) - 1e-3);
      } else {
        expect(bondGap, `${plan.label} sign to ${bondId} (${shortest} long)`).toBeGreaterThanOrEqual(gap - 1e-3);
      }
    }
    // Nowhere on the path from its atom to a bonded neighbour, but a bond leaving the atom up and to the right, over
    // which a sign raised after its symbol stays since #655 b r14 (the bond clipped at the sign instead).
    const raisedAfter = ink.x > plan.anchor.x && ink.y + ink.height / 2 < plan.anchor.y;
    for (const bond of molecule.bonds) {
      const otherId = bond.fromAtomId === plan.atom.id ? bond.toAtomId : bond.toAtomId === plan.atom.id ? bond.fromAtomId : undefined;
      const other = otherId === undefined ? undefined : atomById.get(otherId);
      if (!other || (raisedAfter && other.x > plan.atom.x && other.y < plan.atom.y)) continue;
      expect(boxSegmentDistance(ink, plan.atom, other), `${plan.label} on ${bond.id}`).toBeGreaterThan(0);
    }
    measured[`${plan.label} ${plan.atom.id}`] = { leastGap, nearest };
  }
  return measured;
}

describe("charge signs keep the label's bond gap from every exported bond line", () => {
  it.each([
    ["the rotated nitrobenzene (a-export)", rotated],
    ["the flat nitrobenzene (c-ideal-flat)", flat],
    ["the silver sulfonate (d-sulfonate)", sulfonate]
  ])("in %s, opened from CDXML", async (_name, contents) => {
    const document = opened(contents);
    const molecule = document.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
    // Each file's text position and LabelJustification centre its label's symbol on the atom. No label opens off its
    // atom (it used to, by the text position's 4.8 px from the symbol's centre): since #655 b r14 a label of one
    // element symbol, charged or not, is centred on its atom whatever the file says, with no offset at all.
    expect(molecule.atoms.some((atom) => atom.element !== "C")).toBe(true);
    for (const atom of molecule.atoms) expect(atom.labelOffset, atom.id).toBeUndefined();
    await checkSigns(document);
  });

  it.each(["default", "ACS 1996"] as const)("in nitrobenzene pasted as SMILES, %s style", async (style) => {
    await checkSigns(pastedNitrobenzene(style));
  });
});
