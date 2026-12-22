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

interface StyledBond extends BondShape {
  id: string;
  fromAtomId: string;
  toAtomId: string;
}

/**
 * A rewrite of a molecule's bonds (a plugin write) that resubmits a one-line-dashed double bond
 * without any bondStyle keeps the style: the same bond (by id and its two atoms, or else by the
 * same two atoms) still an uncrossed double bond. Another explicit bondStyle wins. Returns `after`
 * itself when nothing is kept.
 */
export function keepDashedSecondLineStyles<T extends StyledBond>(before: readonly StyledBond[], after: readonly T[]): readonly T[] {
  const styled = before.filter(isDashedSecondLineBond);
  if (!styled.length) return after;
  const joins = (bond: StyledBond, other: StyledBond) =>
    (bond.fromAtomId === other.fromAtomId && bond.toAtomId === other.toAtomId) ||
    (bond.fromAtomId === other.toAtomId && bond.toAtomId === other.fromAtomId);
  const kept = new Set<T>();
  for (const old of styled) {
    const same = after.find(bond => bond.id === old.id && joins(bond, old)) ??
      (after.some(bond => bond.id === old.id) ? undefined : after.find(bond => joins(bond, old)));
    if (same && same.display?.bondStyle === undefined && bondKeepsDashedSecondLine(same)) kept.add(same);
  }
  if (!kept.size) return after;
  return after.map(bond => kept.has(bond)
    ? { ...bond, display: { ...bond.display, bondStyle: DashedSecondLineBondStyle } } : bond);
}
