import { atomicNumberForElementSymbol, isDativeBond, molfileWritableBonds, type MoleculeObject } from "@chemdraft/chem-core";
import { expandNativeMoleculeLabelGroups, nativeAtomChargeSupportsValence } from "@chemdraft/document-workflow-core";
import { nativeBondOrderResolution, nativeSingleHeavyElementLabelValence } from "@chemdraft/layout-engine";

/**
 * Typed labels the storage spelling would write as their one heavy element (`OH`, `NH2`, `CH3`:
 * `nativeSingleHeavyElementLabelValence`) whose bonds, stated hydrogens and radicals are more than
 * that element can hold at the atom's charge (a typed "NH3" or "OH2" on one bond, an "NH2" with
 * charge -1, an "OH" on a double bond, a typed "NH3" or "BH3" on a dative bond), each with the reason.
 *
 * Bonds are counted exactly as the V2000 writer counts them into the explicit valence it writes
 * (`literalAtomValences` in chem-core's molfile writer): every bond it writes, at its order, with an
 * aromatic bond at its Kekulé order. V2000 has no coordination bond, so a dative (dashed) bond is
 * written as a plain single bond and counts 1 at both ends, where the canvas's own valence badge
 * (`nativeBondOrderResolution`, `nativeAtomChargeSupportsValence`) counts it as 0. An atom whose
 * valence the writer leaves out (an unresolved aromatic bond) is not spelled with a valence, so it
 * is not listed. Spelled, a listed atom would carry an explicit valence RDKit refuses: RDKit's embed
 * of the molfile fails, and the conformer worker re-embeds it on OpenChemLib with no warning at all,
 * so the view would open on the fallback engine without saying why. Labels the live reading writes
 * out as a group, or marks as a placeholder, are not spelled and are not listed.
 */
type OverfilledSpelledLabel = {
  label: string;
  spelled: { element: string; hydrogens: number };
  formalCharge: number;
  bonds: { order: number; single: number; double: number; triple: number; dative: number };
  radicals: number;
  canvasFlags: boolean;
};

function findOverfilledSpelledLabels(molecule: MoleculeObject): Map<string, OverfilledSpelledLabel> {
  const overfilled = new Map<string, OverfilledSpelledLabel>();
  let groupAtomIds: Set<string> | undefined;
  let written: Map<string, { order: number; single: number; double: number; triple: number; dative: number; unresolved: boolean }> | undefined;
  let resolution: ReturnType<typeof nativeBondOrderResolution> | undefined;
  for (const atom of molecule.atoms) {
    // A molfile symbol is written as itself, never spelled (chem-core's molfile writer).
    if (atom.element === "D" || atom.element === "T" || atom.element === "*" ||
        atomicNumberForElementSymbol(atom.element) !== undefined) continue;
    const spelled = nativeSingleHeavyElementLabelValence(atom.element);
    if (!spelled) continue;
    if (!groupAtomIds) {
      const { expansions, placeholderAtoms } = expandNativeMoleculeLabelGroups(molecule);
      groupAtomIds = new Set([...placeholderAtoms.keys(), ...expansions.map(({ atomId }) => atomId)]);
    }
    if (groupAtomIds.has(atom.id)) continue;
    resolution ??= nativeBondOrderResolution(molecule.atoms, molecule.bonds);
    written ??= writtenBondValences(molecule, resolution.kekuleOrders);
    const bonds = written.get(atom.id) ?? { order: 0, single: 0, double: 0, triple: 0, dative: 0, unresolved: false };
    if (bonds.unresolved) continue;
    const radicals = atom.markRadicals ?? 0;
    const total = bonds.order + spelled.hydrogens + radicals;
    if (nativeAtomChargeSupportsValence(spelled.element, total, atom.formalCharge)) continue;
    // The canvas counts a dative bond as 0, so it badges the label only if it overfills without them.
    const canvasTotal = (resolution.bondOrderUsage.get(atom.id) ?? 0) + spelled.hydrogens + radicals;
    const canvasFlags = !nativeAtomChargeSupportsValence(spelled.element, canvasTotal, atom.formalCharge);
    overfilled.set(atom.id, {
      label: atom.element.trim(), spelled, formalCharge: atom.formalCharge, bonds, radicals, canvasFlags
    });
  }
  return overfilled;
}

/** A typed label Spin 3D can flatten on its dashed bond, and the bond itself, ends as drawn. */
export type SupportedDativeContact = {
  bondId: string;
  fromAtomId: string;
  toAtomId: string;
  labelAtomId: string;
  partnerAtomId: string;
  label: string;
  spelled: { element: string; hydrogens: number };
};

const supportedDativeLabels: ReadonlySet<string> = new Set(["NH3", "OH2", "BH3"]);
const supportedDativePartners: ReadonlySet<string> = new Set(["B", "C", "N", "O"]);

/**
 * The one dashed-bond drawing Spin 3D can check and flatten although its label is listed above: the
 * molecule's only typed NH3, OH2 or BH3, neutral, terminal, with no radical and no stated count, on
 * the molecule's only dashed bond, drawn either way round, to a plain neutral B, C, N or O that has
 * exactly one other bond, an ordinary single. A dashed bond counts zero valence at both ends, so the
 * graph without it keeps every atom's hydrogens (`Spin3dStereoReference` checks that both ends do).
 * Undefined for everything else, a label the canvas flags too included.
 */
export function supportedDativeContact(
  molecule: MoleculeObject, overfilled: ReadonlyMap<string, OverfilledSpelledLabel> = findOverfilledSpelledLabels(molecule)
): SupportedDativeContact | undefined {
  if (overfilled.size !== 1) return undefined;
  const [labelAtomId, detail] = [...overfilled][0]!;
  if (detail.bonds.dative === 0 || detail.canvasFlags) return undefined;
  const typed = molecule.atoms.filter(atom => atom.labelLiteral === true && supportedDativeLabels.has(atom.element.trim()));
  const dashed = molecule.bonds.filter(bond => bond.display?.bondStyle === "dashed");
  const [label] = typed;
  const [bond] = dashed;
  if (typed.length !== 1 || dashed.length !== 1 || !label || !bond || label.id !== labelAtomId || !isDativeBond(bond) ||
      molecule.bonds.filter(other => other.id === bond.id).length !== 1) return undefined;
  if (label.formalCharge !== 0 || (label.markRadicals ?? 0) !== 0 || label.hydrogenCount !== undefined) return undefined;
  const bondsOf = (id: string) => molecule.bonds.filter(other => other.fromAtomId === id || other.toAtomId === id);
  if (bondsOf(label.id).length !== 1) return undefined;
  const partnerAtomId = bond.fromAtomId === label.id ? bond.toAtomId : bond.fromAtomId;
  const partner = molecule.atoms.find(atom => atom.id === partnerAtomId);
  if (!partner || partner.labelLiteral === true || !supportedDativePartners.has(partner.element) ||
      partner.formalCharge !== 0 || (partner.markRadicals ?? 0) !== 0) return undefined;
  const ordinary = bondsOf(partner.id).filter(other => other !== bond);
  if (ordinary.length !== 1 || ordinary[0]!.order !== "single") return undefined;
  return {
    bondId: bond.id, fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId,
    labelAtomId: label.id, partnerAtomId, label: detail.label, spelled: detail.spelled
  };
}

export function overfilledSpelledLabels(molecule: MoleculeObject): Map<string, string> {
  const overfilled = findOverfilledSpelledLabels(molecule);
  const flattens = supportedDativeContact(molecule, overfilled) !== undefined;
  return new Map([...overfilled].map(([id, detail]) => [id, overfilledLabelWarning(
    detail.label, detail.spelled, detail.formalCharge, detail.bonds, detail.radicals, detail.canvasFlags, flattens)]));
}

/** Ledger spin3d-flatten-overfilled-label-refuse-upfront: Spin3dStereoReference reports this before
 * asking RDKit to read a valence it cannot represent. One error names every offending drawn label.
 * A label Spin 3D reads without its dashed bond (`supportedDativeContact`) is not refused. */
export function overfilledSpelledLabelFlattenRefusal(molecule: MoleculeObject): string | undefined {
  const found = findOverfilledSpelledLabels(molecule);
  if (found.size === 0 || supportedDativeContact(molecule, found)) return undefined;
  const overfilled = [...found.values()];
  const labels = overfilled.map(overfilledLabelFlattenDetail);
  return `${labels.join("; ")}. ` +
    (labels.length === 1 ? "Fix the label or its charge, then flatten." : "Fix each label or its charge, then flatten.");
}

function overfilledLabelFlattenDetail(detail: OverfilledSpelledLabel): string {
  const { label, spelled, formalCharge, bonds, radicals } = detail;
  const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;
  const byKind = (count: number, kind: string) => count === 1 ? `a ${kind} bond` : plural(count, `${kind} bond`);
  const ordinaryBonds = [
    ...(bonds.single > 0 ? [byKind(bonds.single, "single")] : []),
    ...(bonds.double > 0 ? [byKind(bonds.double, "double")] : []),
    ...(bonds.triple > 0 ? [byKind(bonds.triple, "triple")] : [])
  ];
  if (ordinaryBonds.length === 0 && bonds.dative === 0) ordinaryBonds.push("0 bonds");
  const parts = [
    ...ordinaryBonds,
    ...(bonds.dative > 0 ? [plural(bonds.dative, "dative bond")] : []),
    plural(spelled.hydrogens, "hydrogen"),
    ...(radicals > 0 ? [radicals === 1 ? "a radical" : plural(radicals, "radical")] : [])
  ];
  const filledBy = parts.length < 3 ? parts.join(" and ") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  const holder = formalCharge === 0 ? spelled.element
    : `${spelled.element} with charge ${formalCharge > 0 ? "+" : ""}${formalCharge}`;
  const dative = bonds.dative === 0 ? "" : bonds.dative === 1
    ? " once its dative bond is written as a single bond"
    : " once its dative bonds are written as single bonds";
  return `atom label "${label}" has ${filledBy} on ${spelled.element}, more than ${holder} allows${dative}`;
}

/**
 * Per atom, the bond orders the V2000 writer adds into an explicit valence (`bondValenceIncrements`
 * without V3000 metal handling): each bond it writes (`molfileWritableBonds`) at its order, an aromatic
 * bond at its Kekulé order or, without one, marking its atoms unresolved (the writer then writes them
 * no valence); `dative` counts the dashed bonds among them, written as single.
 */
function writtenBondValences(molecule: MoleculeObject, kekuleOrders: ReadonlyMap<string, number>) {
  const byAtom = new Map<string, { order: number; single: number; double: number; triple: number; dative: number; unresolved: boolean }>();
  const entry = (id: string) => {
    let value = byAtom.get(id);
    if (!value) byAtom.set(id, value = { order: 0, single: 0, double: 0, triple: 0, dative: 0, unresolved: false });
    return value;
  };
  for (const bond of molfileWritableBonds(molecule)) {
    const kekule = bond.order === "aromatic" ? kekuleOrders.get(bond.id) : undefined;
    const order = bond.order === "aromatic" ? (kekule === 1 || kekule === 2 ? kekule : undefined)
      : bond.order === "single" ? 1 : bond.order === "double" ? 2 : bond.order === "triple" ? 3 : undefined;
    for (const id of [bond.fromAtomId, bond.toAtomId]) {
      const value = entry(id);
      if (order === undefined) { value.unresolved = true; continue; }
      value.order += order;
      if (isDativeBond(bond)) value.dative += 1;
      else if (order === 1) value.single += 1;
      else if (order === 2) value.double += 1;
      else value.triple += 1;
    }
  }
  return byAtom;
}

/**
 * The warning for one overfilled label, each count named for what it is: bonds to other atoms, dative
 * bonds (with why they count), stated hydrogens, and radicals, which are unpaired electrons and never
 * bonds. "Fix the label or its charge" is advised only when the canvas flags the label too,
 * and flatten is called blocked only when it is (`flattens`: `supportedDativeContact`).
 */
function overfilledLabelWarning(
  label: string,
  spelled: { element: string; hydrogens: number },
  formalCharge: number,
  bonds: { order: number; dative: number },
  radicals: number,
  canvasFlags: boolean,
  flattens: boolean
): string {
  const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;
  const otherOrder = bonds.order - bonds.dative;
  const parts = [
    ...(otherOrder > 0 || bonds.dative === 0 ? [`${otherOrder} to other atoms`] : []),
    ...(bonds.dative > 0 ? [plural(bonds.dative, "dative bond")] : []),
    `${spelled.hydrogens} H`
  ];
  const holder = formalCharge === 0 ? `a neutral ${spelled.element}`
    : `${spelled.element} with charge ${formalCharge > 0 ? "+" : ""}${formalCharge}`;
  return `Atom label "${label}" puts ${bonds.order + spelled.hydrogens} bonds on ${spelled.element} (${parts.join(" + ")})` +
    (radicals > 0 ? ` and carries ${plural(radicals, "radical")}` : "") +
    `, more than ${holder} can hold` +
    (bonds.dative > 0 ? ` once the 3D engine's molfile writes ${bonds.dative === 1 ? "its dative bond" : "its dative bonds"} as single` : "") +
    "; written as a dummy atom (*), so the 3D engine places it without its hydrogens." +
    (canvasFlags ? " Fix the label or its charge to model it." : "") +
    (flattens ? "" : " Flatten remains blocked until the label is fixed.");
}
