// The drawn-radical element rule shared by every SMILES path, kept free of this package's own imports
// so that radicalRepresentation.ts, moleculeSmiles.ts (which radicalRepresentation.ts imports) and
// molecule.ts can all use it.
import { atomicNumberForElementSymbol } from "@chemdraft/chem-core";

/**
 * The elements ChemDraft draws radical dots on: H, B, C, N, O, F, Si, P, S, Cl, As, Se, Br, Te, I and
 * the noble gases (He, Ne, Ar, Kr, Xe, Rn, Og), by atomic number.
 */
const RADICAL_DRAWING_ELEMENTS: ReadonlySet<number> = new Set([
  1, 5, 6, 7, 8, 9, 14, 15, 16, 17, 33, 34, 35, 52, 53,
  2, 10, 18, 36, 54, 86, 118
]);

/**
 * Whether ChemDraft draws radical dots on an element: H, B, C, N, O, F, Si, P, S, Cl, As, Se, Br, Te,
 * I or a noble gas. Every other element is a metal (s-block, p-block metals such as Ge and Sb, d-block
 * and f-block), on which no radical is ever drawn.
 */
export function isRadicalDrawingElement(atomicNumber: number): boolean {
  return RADICAL_DRAWING_ELEMENTS.has(atomicNumber);
}

/**
 * Whether ChemDraft draws radical dots on an atom a molfile labels `element`: H, D and T are hydrogen,
 * and a label that names no element (a query or pseudo atom) keeps whatever radical it states, so the
 * radical guards still see it. Every metal is false (`isRadicalDrawingElement`).
 */
export function elementDrawsRadicals(element: string): boolean {
  if (element === "D" || element === "T") return true;
  const atomicNumber = atomicNumberForElementSymbol(element);
  return atomicNumber === undefined || isRadicalDrawingElement(atomicNumber);
}

/**
 * The radical electrons ChemDraft draws on an atom RDKit reads with `radicals` unpaired electrons.
 * Owner ruling (2026-12-11): radical dots are drawn only on H, B, C, N, O, F, Si, P, S, Cl, As, Se, Br,
 * Te, I and the noble gases (`isRadicalDrawingElement`). Every other element, every metal ([Na],
 * [Pb+2], [Sn], [Bi+3], [Cu+2], [Gd+3]), is never a radical for drawing purposes: it is drawn
 * closed-shell, with no dot, no refusal and no warning. Only desktop single SMILES paste applies this
 * rule (narrowed 2026-12-12): the CLI, MCP, list and grid paste, plugins and render-document keep
 * release 1.2.5's behaviour, and MOL, SDF and SMILES export keep the radicals RDKit reads.
 */
export function drawnRadicalCount(atomicNumber: number, radicals: number): number {
  return isRadicalDrawingElement(atomicNumber) ? radicals : 0;
}
