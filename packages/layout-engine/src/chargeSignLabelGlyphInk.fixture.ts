// Test-only measure of a charge sign's ink against atom labels by their glyph ink, worked out here
// independently of the placement code: each label as `planMoleculeAtomLabels` plans it, each glyph's ink as
// `atomLabelRunClipShapes` gives it (its ink box with its corners rounded to its outline), and plain
// point-to-rounded-box geometry. A run whose glyphs are not known keeps its ink box (`atomLabelInkBoxes`).

import type { MoleculeObject } from "@chemdraft/chem-core";
import {
  atomLabelInkBoxes,
  atomLabelRunClipShapes,
  planMoleculeAtomLabels,
  type AtomLabelClipShape,
  type LayoutPoint
} from "./index";

/** The free space a placed sign keeps from a label's ink, in px (as from a bond's). */
export const signLabelInkClearancePx = 1;

/** How far `point` is from a glyph shape (a box, its corners rounded by `radii`): zero or below inside it. */
export function glyphShapeDistance(point: LayoutPoint, shape: AtomLabelClipShape): number {
  const { x, y, width, height } = shape.box;
  const right = x + width, bottom = y + height;
  if (shape.radii) {
    const [tl, tr, br, bl] = shape.radii;
    const corner = (cx: number, cy: number, r: number) => Math.hypot(point.x - cx, point.y - cy) - r;
    if (tl > 0 && point.x < x + tl && point.y < y + tl) return corner(x + tl, y + tl, tl);
    if (tr > 0 && point.x > right - tr && point.y < y + tr) return corner(right - tr, y + tr, tr);
    if (br > 0 && point.x > right - br && point.y > bottom - br) return corner(right - br, bottom - br, br);
    if (bl > 0 && point.x < x + bl && point.y > bottom - bl) return corner(x + bl, bottom - bl, bl);
  }
  return Math.hypot(Math.max(x - point.x, 0, point.x - right), Math.max(y - point.y, 0, point.y - bottom));
}

/** `point` (page) in the molecule's own unturned frame: turned back about the molecule's frame centre. */
function unturned(molecule: MoleculeObject, point: LayoutPoint): LayoutPoint {
  if (!molecule.rotation) return point;
  const cx = molecule.x + molecule.width / 2, cy = molecule.y + molecule.height / 2;
  const angle = -molecule.rotation * Math.PI / 180;
  const dx = point.x - cx, dy = point.y - cy;
  return { x: cx + dx * Math.cos(angle) - dy * Math.sin(angle), y: cy + dx * Math.sin(angle) + dy * Math.cos(angle) };
}

/**
 * The least distance from a disc of `reach` centred on the page point `centre` (a sign's ink) to any label's
 * glyph ink of `molecules` (as each is drawn: pass the molecule with the sign's charge on its atom). Below
 * `signLabelInkClearancePx`, the sign's ink meets the label. Infinity where no label is drawn.
 */
export function signLabelGlyphInkGap(molecules: readonly MoleculeObject[], centre: LayoutPoint, reach: number): number {
  let least = Infinity;
  for (const molecule of molecules) {
    const local = unturned(molecule, centre);
    for (const plan of planMoleculeAtomLabels(molecule)) {
      const shapes = (plan.fontFamily === plan.drawingStyle.atomLabelFontFamily
        ? atomLabelRunClipShapes(plan.layout.runs, plan.drawingStyle) : undefined)
        ?? atomLabelInkBoxes(plan).map(box => ({ box, round: false }));
      for (const shape of shapes) {
        const placed = { ...shape, box: { ...shape.box, x: plan.anchor.x + shape.box.x, y: plan.anchor.y + shape.box.y } };
        least = Math.min(least, glyphShapeDistance(local, placed) - reach);
      }
    }
  }
  return least;
}

/** Whether a sign of ink `reach` centred on `centre` meets a label of `molecules` by glyph ink. */
export function signMeetsLabelGlyphInk(molecules: readonly MoleculeObject[], centre: LayoutPoint, reach: number): boolean {
  return signLabelGlyphInkGap(molecules, centre, reach) < signLabelInkClearancePx;
}

/** `molecule` as drawn once a charge mark of `charge` (with a radical ion's dot, `radical`) sits on `atomId`. */
export function chargedByMark(molecule: MoleculeObject, atomId: string, charge: number, radical = false): MoleculeObject {
  return { ...molecule, atoms: molecule.atoms.map(atom => atom.id !== atomId ? atom
    : { ...atom, formalCharge: atom.formalCharge + charge, markCharge: (atom.markCharge ?? 0) + charge,
      ...(radical ? { markRadicals: (atom.markRadicals ?? 0) + 1 } : {}) }) };
}
