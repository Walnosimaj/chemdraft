/**
 * A double bond drawn with its second line dashed (bondStyle "dashed-second-line"), as in a
 * transition state. It is display only: chemically an ordinary double bond, never a dative bond.
 * Molfile and SMILES cannot say it, so writers emit a plain double bond and one warning built here.
 */

interface BondShape {
  order?: string;
  stereo?: string;
  display?: { bondStyle?: string };
}

export const DashedSecondLineBondStyle = "dashed-second-line";

/** Whether a bond of this order and stereo can carry the style; elsewhere the schema drops it. */
export function bondKeepsDashedSecondLine(bond: Pick<BondShape, "order" | "stereo">): boolean {
  return bond.order === "double" && bond.stereo === undefined;
}

export function isDashedSecondLineBond(bond: BondShape): boolean {
  return bond.display?.bondStyle === DashedSecondLineBondStyle && bondKeepsDashedSecondLine(bond);
}

/** The one writer warning for this style; `format` is "SMILES" for the SMILES writer. */
export function dashedSecondLineWriterWarning(format?: "SMILES"): string {
  return format
    ? `A double bond with one dashed line has no ${format} form; written to ${format} as double, dashed style not preserved.`
    : "A double bond with one dashed line has no molfile form; written as bond type 2 (double), dashed style not preserved.";
}

/** Adds the warning once per write, however many such bonds the molecule holds. */
export function reportDashedSecondLineBond(warnings: string[] | undefined, format?: "SMILES"): void {
  const warning = dashedSecondLineWriterWarning(format);
  if (warnings && !warnings.includes(warning)) warnings.push(warning);
}

/**
 * True only for this style's own writer warning, and only when the molecule written really holds
 * such a bond. Callers that refuse on any writer warning let exactly this one through.
 */
export function isDashedSecondLineWriterWarning(warning: string, bonds: readonly BondShape[]): boolean {
  return (warning === dashedSecondLineWriterWarning() || warning === dashedSecondLineWriterWarning("SMILES"))
    && bonds.some(isDashedSecondLineBond);
}

/** The writer warnings left once this style's own warning is let through. */
export function warningsBesideDashedSecondLine(warnings: readonly string[], bonds: readonly BondShape[]): string[] {
  return warnings.filter(warning => !isDashedSecondLineWriterWarning(warning, bonds));
}
