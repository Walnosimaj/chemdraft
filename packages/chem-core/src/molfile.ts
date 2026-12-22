/**
 * Minimal V2000 molfile writer (Phase 5.0).
 *
 * Serializes a `MoleculeObject`'s graph + 2D coordinates + wedge/hash stereo into a
 * V2000 molblock that both OpenChemLib and RDKit parse. It is the inverse of the
 * app's molfile import and the bridge that lets the 3D-spin pipeline hand a drawn
 * molecule to the conformer engine and write the flattened result back into
 * `molecule.structure`.
 *
 * Two hard contracts:
 *   1. ATOM ORDER is preserved exactly (`mol.atoms` order == molblock atom order),
 *      so `ConformerAtomMapping.coords3dByOriginalAtom` (indexed by original atom)
 *      stays aligned after a round-trip through the engine.
 *   2. FRAME. The math/molfile frame is y-UP; ChemDraft documents are y-DOWN. Pass
 *      `fromDocFrame: true` to negate y on write (doc → molfile). Wedge/hash styles
 *      are NEVER swapped — only y is negated. (See the coordinate-frame contract in
 *      docs/architecture/3d-spin-flatten.md.)
 *
 * Field widths mirror `tools/rdkit-oracle/oracle.py` `_build_molblock`, which is
 * proven against RDKit in the Phase 1C/2 tests.
 *
 * Isotopes write as V2000 `M  ISO` / V3000 `MASS=`; D/T retain their element symbols.
 * Numbered R-group labels write dummy atoms mapped with their drawn number (R1 → [*:1]).
 * Known limitations:
 *   - `unknown` bond order is written as type 8 (any) in both formats, with a warning. Readers
 *     treat it as a query bond with no chemical order; chemistry and 3D engine callers must use
 *     `unknownBondOrders: "refuse"`. Geometry-only layout requires tested query-bond support.
 *   - Dative (dashed single) bonds have no V2000 encoding: V2000 writes them as single bonds with
 *     a warning; V3000 preserves them as bond type 9 (coordination), which CTfile-aware parsers
 *     read back as dative. Dashed display on another bond order is omitted with a warning rather
 *     than replacing that bond's chemical order with a coordination bond.
 *   - An atom label that is not an element symbol (a condensed label like "CH3", an
 *     abbreviation like "Ph") writes as a dummy atom ("*") with a warning — the group the label
 *     spells is not represented in the molfile. Consumers inside the app that RANK atoms (CIP
 *     perception, the plugin hand-off) ask for `abbreviations: "rgroup"` instead; see the option.
 *     Known abbreviations never reach this writer as labels on the export and analysis paths:
 *     document-workflow-core expands them into real atoms first, and `superatomGroups` writes each
 *     expansion as a `SUP` S-group carrying its label.
 *   - A literal (text-typed) atom on an unknown-order or unresolved aromatic bond gets no explicit
 *     valence field, with a warning; resolved aromatic bonds count at the caller's Kekulé orders.
 *   - An element atom's own stated hydrogen count (`atomStatedHydrogenCount`: a CDXML NumHydrogens
 *     kept on an atom with no aromatic bond, including a carbon bonded only datively and an H, D or T
 *     atom stating 0) is written through the same explicit valence as a
 *     literal atom's, bond-order sum plus the count, so every reader counts the stated hydrogens.
 *     Where that field cannot hold it (an unknown-order bond, a sum past 14) the writer warns.
 *   - Coordinates ≥1e6 / counts >999 cannot fit V2000's fixed columns; the writer trims
 *     coordinate precision to preserve alignment and throws on >999 atoms/bonds.
 */

import { bridgeBondIndices, isDativeBond } from "./bondGraph";
import { isDashedSecondLineBond, reportDashedSecondLineBond } from "./dashedSecondLineBond";
import { elementSymbols, isMetalSymbol } from "./elements";
import { atomImpliedRadicalCount, atomStatedHydrogenCount } from "./hydrogenHints";
import type { ChemDraftDocument, MoleculeAtom, MoleculeBond, MoleculeObject } from "./schemas";
import { moleculeBracketWarningMessages } from "./brackets";
import { isRepeatUnitBoundaryBond } from "./repeatUnitMembership";
import { rGroupNumberFromLabel } from "./rGroups";

export interface MolfileWriteOptions {
  /** Live bracket context when available; cached chemistry warnings are used otherwise. */
  document?: ChemDraftDocument;
  /** Preserve unknown orders as query type 8 (default), or refuse before writing engine input. */
  unknownBondOrders?: "any" | "refuse";
  /** Negate y on write (ChemDraft document y-down → molfile y-up). Default false. */
  fromDocFrame?: boolean;
  /** Uniform 2D multiplier before formatting. Default 1 preserves drawing units. */
  coordinateScale?: number;
  /** Optional legacy collector. Warnings are also ALWAYS returned in MolfileWriteResult. */
  warnings?: string[];
  /** User-facing output format when this writer is an internal conversion step. */
  messageFormat?: "SMILES";
  /**
   * How an atom whose label is not an element symbol ("Ph", "CH3", "CO2H") is written.
   *
   * - `"dummy"` (default): the CTfile dummy atom "*". Right for a file that leaves the app —
   *   every reader parses it — but OpenChemLib reads "*" as a CARBON, so inside the app it is
   *   wrong for anything that ranks substituents: a center bearing "Ph" and a methyl reads as
   *   two identical carbons and stops being a stereocenter.
   * - `"rgroup"`: an R-group pseudo-atom — `R#` with an `M  RGP` entry (V2000) or `RGROUPS=`
   *   (V3000) — drawn R1–R99 keep their numbers; other labels get unused numbers in first-seen
   *   order, so equal labels rank equal and different labels rank apart from each other and
   *   from every element. Still a standard
   *   molfile. OpenChemLib tells R1–R16 apart (a seventeenth label reads as "?", still no
   *   element) and honours only the V2000 form, so perception must use V2000.
   *
   * Either way the group itself is not represented, and the writer warns.
   */
  abbreviations?: "dummy" | "rgroup";
  /**
   * Bond id → the order (1 or 2) each aromatic bond takes in a Kekulé structure. These orders are
   * written in both formats, preserving the resolved ring N–H tautomer as well as literal atom
   * valences. chem-core has no valence model: callers use layout-engine's
   * `nativeBondOrderResolution(...).kekuleOrders`. An unresolved bond stays type 4 (aromatic) with a
   * warning, and an adjacent literal atom gets no valence field (its sum is not known).
   */
  kekuleBondOrders: ReadonlyMap<string, number>;
  /**
   * Spells a condensed label as one element carrying a stated number of hydrogens ("OH" → O with
   * one, "NH2" → N with two), or returns undefined. A spelled atom is written as that element with
   * an explicit valence of its bond-order sum plus those hydrogens, so a reader counts exactly the
   * hydrogens the label names — never a placeholder, never its own default valence. Aromatic bonds
   * count at their `kekuleBondOrders` order. When the valence cannot say it exactly — an aromatic
   * bond has no resolved order, a bond has unknown order, or the sum passes 14 — the label is not
   * spelled and takes the placeholder path with a warning instead. Label parsing lives with the caller (the app's
   * condensed-label grammar is above this package).
   */
  spellLabel?: (label: string) => { element: string; hydrogens: number } | undefined;
  /**
   * Superatom S-groups (CTfile `SUP`) to write: each names the atoms an abbreviation was expanded
   * into, and its label, so a reader that contracts abbreviations shows "OMe" again while the file
   * still carries every atom. The crossing bonds are found here (bonds with exactly one end in the
   * group). Callers expand the label first; chem-core knows no abbreviation table. Atom ids not in
   * the molecule are ignored, and a group left with no atoms is not written.
   */
  superatomGroups?: readonly { label: string; atomIds: readonly string[] }[];
  /** SRU membership resolved by the document exporter; crossing bonds are derived from it. */
  repeatUnitGroups?: readonly {
    objectId: string;
    label: string;
    atomIds: readonly string[];
    connectivity?: "eu" | "ht" | "hh";
  }[];
  /**
   * Atoms to write as placeholders even though their label is a valid symbol, each with the reason
   * the warning gives — a bonded "Ar" is how chemists write aryl, not argon. They take the same
   * placeholder as any other unwritable label (`abbreviations` decides which), and never a valence.
   */
  placeholderAtoms?: ReadonlyMap<string, string>;
}

const BOND_ORDER_CODE: Record<MoleculeBond["order"], number> = {
  single: 1,
  double: 2,
  triple: 3,
  aromatic: 4,
  unknown: 8
};

// CTfile type codes are not valence contributions: aromatic and query bonds need resolved orders.
const BOND_VALENCE_INCREMENT: Record<MoleculeBond["order"], number | undefined> = {
  single: 1,
  double: 2,
  triple: 3,
  aromatic: undefined,
  unknown: undefined
};

/** An engine cannot assign chemical meaning to an unknown-order bond. Callers add context. */
export class UnknownBondOrderError extends Error {
  readonly bondIds: string[];

  constructor(bondIds: readonly string[]) {
    super(`${bondIds.length === 1 ? "Bond" : "Bonds"} ${bondIds.join(", ")} ${bondIds.length === 1 ? "has" : "have"} an unknown bond order.`);
    this.name = "UnknownBondOrderError";
    this.bondIds = [...bondIds];
  }
}

function handleUnknownBondOrders(mol: MoleculeObject, options: MolfileWriteOptions): void {
  const ids = mol.bonds.filter((bond) => bond.order === "unknown").map((bond) => bond.id);
  if (ids.length === 0) return;
  const error = new UnknownBondOrderError(ids);
  if (options.unknownBondOrders === "refuse") throw error;
  options.warnings?.push(error.message.slice(0, -1) +
    "; written as bond type 8 (any), which readers treat as a query bond with no chemical order.");
}

// Defined beside the bond-graph helpers so hydrogenHints can use it without importing this writer.
export { isDativeBond };

export interface MolfileWriteResult {
  contents: string;
  warnings: string[];
}

function resolvedMolfileBondCode(bond: MoleculeBond, options: MolfileWriteOptions): number {
  if (bond.order !== "aromatic") return BOND_ORDER_CODE[bond.order];
  const order = options.kekuleBondOrders.get(bond.id);
  return order === 1 || order === 2 ? order : 4;
}

/** One note per unresolved ring system, including mixed aromatic/explicit ring bonds. */
function warnUnresolvedAromaticBonds(
  atoms: readonly MoleculeAtom[], bonds: readonly MoleculeBond[], options: MolfileWriteOptions
): void {
  const unresolved = bonds.filter((bond) => bond.order === "aromatic" &&
    ![1, 2].includes(options.kekuleBondOrders.get(bond.id) ?? 0));
  if (unresolved.length === 0) return;
  const otherEnd = (index: number, id: string): string =>
    bonds[index]!.fromAtomId === id ? bonds[index]!.toAtomId : bonds[index]!.fromAtomId;
  const bridges = bridgeBondIndices(bonds, otherEnd, (bond) => !isDativeBond(bond));
  const adjacency = new Map<string, string[]>();
  bonds.forEach((bond, index) => {
    if (bridges.has(index) || isDativeBond(bond)) return;
    for (const [from, to] of [[bond.fromAtomId, bond.toAtomId], [bond.toAtomId, bond.fromAtomId]] as const) {
      const neighbours = adjacency.get(from) ?? [];
      neighbours.push(to);
      adjacency.set(from, neighbours);
    }
  });
  const seen = new Set<string>();
  const unresolvedIds = new Set(unresolved.flatMap((bond) => [bond.fromAtomId, bond.toAtomId]));
  const literalIds = new Set(atoms.filter((atom) => atom.labelLiteral && unresolvedIds.has(atom.id)).map((atom) => atom.id));
  for (const bond of unresolved) {
    if (seen.has(bond.fromAtomId) && seen.has(bond.toAtomId)) continue;
    const system = new Set([bond.fromAtomId, bond.toAtomId]);
    const queue = [...system];
    for (let i = 0; i < queue.length; i += 1) {
      for (const next of adjacency.get(queue[i]!) ?? []) {
        if (system.has(next)) continue;
        system.add(next);
        queue.push(next);
      }
    }
    for (const id of system) seen.add(id);
    const ids = [...system].sort();
    const literal = ids.filter((id) => literalIds.has(id));
    options.warnings?.push(
      (options.messageFormat
        ? `Aromatic bonds at atoms ${ids.join(", ")} have no resolved Kekulé order; the structure engine interpreted them for ${options.messageFormat}.`
        : `Aromatic bonds at atoms ${ids.join(", ")} have no resolved Kekulé order; preserved as type 4 (aromatic).`) +
      (literal.length > 0 ? (options.messageFormat
        ? ` Hydrogen counts at literal atoms ${literal.join(", ")} could not be specified; the structure engine may add hydrogens.`
        : ` Literal atoms ${literal.join(", ")} are written without a valence field, so a reader may add hydrogens.`) : "")
    );
  }
}

function v3000BondAtomIds(bond: MoleculeBond, metalAtomIds: ReadonlySet<string>): [string, string] {
  // CTfile type 9 is directional: donor first, acceptor second. Drawing from the metal must not
  // turn an amine donor into an acceptor and cost it a hydrogen when a chemistry engine reads it.
  if (isDativeBond(bond) && metalAtomIds.has(bond.fromAtomId) && !metalAtomIds.has(bond.toAtomId)) {
    return [bond.toAtomId, bond.fromAtomId];
  }
  return [bond.fromAtomId, bond.toAtomId];
}

/**
 * A dashed display on a non-single bond cannot mean coordination without destroying its chemical
 * order. Keep the order and report the lost display style instead of silently changing chemistry.
 */
function warnUnsupportedDashedBondStyles(bonds: readonly MoleculeBond[], options: MolfileWriteOptions): void {
  for (const bond of bonds) {
    if (isDashedSecondLineBond(bond)) reportDashedSecondLineBond(options.warnings, options.messageFormat);
    if (bond.display?.bondStyle === "dashed" && bond.order !== "single") {
      const code = resolvedMolfileBondCode(bond, options);
      const emittedOrder = code === 1 ? "single" : code === 2 ? "double" : code === 3 ? "triple" : code === 8 ? "any" : "aromatic";
      const article = bond.order === "aromatic" || bond.order === "unknown" ? "an" : "a";
      options.warnings?.push(
        options.messageFormat
          ? `Dashed display on ${article} ${bond.order} bond is not a coordination bond; written to ${options.messageFormat} as ${emittedOrder}, dashed style not preserved.`
          : `Dashed display on ${article} ${bond.order} bond is not a coordination bond; written as bond type ${code} (${emittedOrder}), dashed style not preserved.`
      );
    }
  }
}

/**
 * Every IUPAC element symbol plus CTfile's D, T and dummy atom "*". The molfile atom column must hold
 * one of these — never a display label. Built from the native model's ordered element table; the
 * app's own list (layout-engine's `nativeElementSymbols`) lives above this package boundary.
 */
const MOLFILE_ATOM_SYMBOLS = new Set<string>([...elementSymbols, "D", "T", "*"]);

/**
 * What one bond adds to the explicit valence of each of its atoms, as a reader of `format` counts
 * it, or undefined for an unknown-order bond or an aromatic bond with no resolved Kekulé order.
 * Aromatic type 4 and query type 8 are codes, not counts: an aromatic bond is single or double
 * depending on the ring's Kekulé pattern, and 1.5 per
 * bond matched that only by accident (a benzene C, 3) and was wrong elsewhere (a furan O read 3, a
 * fused C 4.5). V2000 emits dative as single; V3000 readers count a coordination bond only at its
 * acceptor, so its donor gets nothing. The spell guard checks candidate symbols and the final
 * literal-valence pass uses the same endpoint order as the written bond.
 */
function bondValenceIncrements(
  bond: MoleculeBond,
  kekuleBondOrders: ReadonlyMap<string, number>,
  v3000MetalAtomIds?: ReadonlySet<string>
): [[string, number], [string, number]] | undefined {
  const kekuleOrder = bond.order === "aromatic" ? kekuleBondOrders.get(bond.id) : undefined;
  if (bond.order === "aromatic" && kekuleOrder !== 1 && kekuleOrder !== 2) return undefined;
  const order = kekuleOrder ?? BOND_VALENCE_INCREMENT[bond.order];
  if (order === undefined) return undefined;
  const dative = v3000MetalAtomIds !== undefined && isDativeBond(bond);
  const [from, to] = dative ? v3000BondAtomIds(bond, v3000MetalAtomIds) : [bond.fromAtomId, bond.toAtomId];
  return [[from, dative ? 0 : order], [to, order]];
}

/** The largest explicit valence the CTfile valence field holds (V2000 vvv, V3000 VAL=). */
const MAX_EXPLICIT_VALENCE = 14;

/** Explicit valence stops a reader adding hydrogens to a literal element label. */
function literalAtomValences(
  atoms: readonly MoleculeAtom[],
  bonds: readonly MoleculeBond[],
  format: "V2000" | "V3000",
  warnings: string[] | undefined,
  kekuleBondOrders: ReadonlyMap<string, number>,
  spelledHydrogens: ReadonlyMap<string, number> = new Map(),
  placeholderAtoms: ReadonlyMap<string, string> = new Map(),
  messageFormat?: MolfileWriteOptions["messageFormat"],
  v3000MetalAtomIds?: ReadonlySet<string>
): Map<string, number> {
  const valences = new Map(atoms
    .filter((atom) =>
      atom.labelLiteral === true && atom.element !== "*" && MOLFILE_ATOM_SYMBOLS.has(atom.element) &&
      !placeholderAtoms.has(atom.id)
    )
    .map((atom) => [atom.id, 0]));
  // A spelled condensed label starts from the hydrogens it names; its bonds are added below.
  for (const [id, hydrogens] of spelledHydrogens) {
    valences.set(id, hydrogens);
  }
  if (valences.size === 0) return valences;
  const atomById = new Map(atoms.map((atom) => [atom.id, atom]));
  const unresolved = new Set<string>();
  const unknownContact = new Set<string>();
  for (const bond of bonds) {
    const increments = bondValenceIncrements(bond, kekuleBondOrders, v3000MetalAtomIds);
    if (!increments) {
      unresolved.add(bond.fromAtomId);
      unresolved.add(bond.toAtomId);
      if (bond.order === "unknown") {
        unknownContact.add(bond.fromAtomId);
        unknownContact.add(bond.toAtomId);
      }
      continue;
    }
    for (const [id, increment] of increments) {
      if (valences.has(id)) valences.set(id, valences.get(id)! + increment);
    }
  }
  const unknownLiteralIds = [...unknownContact].filter((id) => valences.has(id)).sort();
  if (unknownLiteralIds.length > 0) {
    warnings?.push(
      `Literal atoms ${unknownLiteralIds.join(", ")} have an unknown-order bond; written without a valence field, so a reader may add hydrogens.`
    );
  }
  for (const id of unresolved) {
    if (!valences.has(id)) continue;
    // The unknown-contact and ring-system warnings report the omitted literal-atom valences.
    valences.delete(id);
  }
  for (const [id, valence] of valences) {
    // CTfile's explicit valence is an integer from 1 to 14, plus a zero-valence sentinel. An
    // unrepresentable sum gets no field and a warning rather than a clamped value that would
    // invent hydrogens — or an exception that would abort the whole export, cleanup or 3D pass
    // this writer is feeding.
    if (!Number.isInteger(valence) || valence > MAX_EXPLICIT_VALENCE) {
      const atom = atomById.get(id)!;
      warnings?.push(
        messageFormat
          ? `Literal atom "${atom.element}" has a bond-order sum of ${valence}, which the structure engine cannot receive exactly for ${messageFormat}; the engine may add hydrogens.`
          : `Literal atom "${atom.element}" has a bond-order sum of ${valence}, which the ${format} valence field cannot hold; written without it, so a reader may add hydrogens.`
      );
      valences.delete(id);
    }
  }
  return valences;
}

/**
 * The symbols for the molfile atom column, in atom order, plus the R-group assignments that
 * `abbreviations: "rgroup"` produced. A label that is not an element symbol (a condensed label
 * like "CH3", an abbreviation like "Ph") written verbatim is an invalid molfile — and at four or
 * more characters it overflows V2000's fixed 3-char column, corrupting every field that follows.
 * Write a placeholder and warn instead (AGENTS.md §5.7/§14): the dummy atom "*" by default, or an
 * R-group numbered per distinct label so readers keep the labels apart (see the option).
 */
function molfileAtomSymbols(
  atoms: readonly MoleculeAtom[],
  bonds: readonly MoleculeBond[],
  format: "V2000" | "V3000",
  options: MolfileWriteOptions
): {
  symbols: string[];
  rgroups: { atomNumber: number; rgroup: number }[];
  /**
   * Hydrogens stated by each atom `spellLabel` spelled, or by an element atom's own stated count
   * (`atomStatedHydrogenCount`), keyed by atom id. Each is carried by the explicit valence.
   */
  spelledHydrogens: Map<string, number>;
} {
  const rgroupByLabel = new Map<string, number>();
  const usedRgroups = new Set(atoms.flatMap((atom) => {
    const number = rGroupNumberFromLabel(atom.element);
    return number === undefined ? [] : [number];
  }));
  const rgroups: { atomNumber: number; rgroup: number }[] = [];
  const spelledHydrogens = new Map<string, number>();
  const directSymbol = (atom: MoleculeAtom) => !options.placeholderAtoms?.has(atom.id) &&
    MOLFILE_ATOM_SYMBOLS.has(atom.element) && !(options.abbreviations === "rgroup" && atom.element === "*");
  const spelledLabels = new Map<string, { element: string; hydrogens: number }>();
  if (options.spellLabel) {
    for (const atom of atoms) {
      if (directSymbol(atom) || options.placeholderAtoms?.has(atom.id)) continue;
      if (options.abbreviations !== "rgroup" && rGroupNumberFromLabel(atom.element) !== undefined) continue;
      const spelled = options.spellLabel(atom.element);
      if (spelled && spelled.element !== "*" && MOLFILE_ATOM_SYMBOLS.has(spelled.element) &&
        Number.isInteger(spelled.hydrogens) && spelled.hydrogens >= 0) {
        spelledLabels.set(atom.id, spelled);
      }
    }
  }
  // Bond-order sums and unresolved bond contact, computed only when a label might be spelled: a
  // spelled atom's hydrogens are carried by its explicit valence, so the sum decides whether
  // spelling is even possible.
  let bondValence: Map<string, { sum: number; unresolvedAromatic: boolean; unknownOrder: boolean }> | undefined;
  const bondValenceOf = (atomId: string) => {
    if (!bondValence) {
      const valence = new Map<string, { sum: number; unresolvedAromatic: boolean; unknownOrder: boolean }>();
      const entryOf = (id: string) => {
        const entry = valence.get(id) ?? { sum: 0, unresolvedAromatic: false, unknownOrder: false };
        valence.set(id, entry);
        return entry;
      };
      const v3000MetalAtomIds = format === "V3000" ? new Set(atoms.filter(atom => {
        const symbol = directSymbol(atom) ? atom.element : spelledLabels.get(atom.id)?.element;
        return symbol !== undefined && isMetalSymbol(symbol);
      }).map(atom => atom.id)) : undefined;
      for (const bond of bonds) {
        const increments = bondValenceIncrements(bond, options.kekuleBondOrders, v3000MetalAtomIds);
        if (!increments) {
          for (const id of [bond.fromAtomId, bond.toAtomId]) {
            const entry = entryOf(id);
            if (bond.order === "unknown") entry.unknownOrder = true;
            else entry.unresolvedAromatic = true;
          }
          continue;
        }
        for (const [id, increment] of increments) entryOf(id).sum += increment;
      }
      bondValence = valence;
    }
    return bondValence.get(atomId) ?? { sum: 0, unresolvedAromatic: false, unknownOrder: false };
  };
  const symbols = atoms.map((atom, index) => {
    const drawnRgroup = rGroupNumberFromLabel(atom.element);
    // A numbered R-group is a dummy atom with its drawn number as the atom map. Never send a
    // display label to an engine's atom-symbol parser, where it may acquire an internal number.
    if (drawnRgroup !== undefined && options.abbreviations !== "rgroup") return "*";
    const placeholderReason = options.placeholderAtoms?.get(atom.id);
    // A literal "*" label (a pasted dummy atom) is a valid molfile symbol, but in rgroup mode it
    // must not pass through: OpenChemLib reads "*" as a carbon, which is exactly the misranking
    // this mode exists to prevent. It is a group the file does not spell, like any other label.
    if (directSymbol(atom)) {
      // A count the atom states for itself (`atomStatedHydrogenCount`) takes the explicit valence a
      // typed literal label's hydrogens take, so a reader counts exactly those hydrogens: an O
      // stated with 0 H is written as a typed "O" is. When the valence cannot say it exactly, the
      // element is still written and the writer says the count may be lost.
      const stated = atomStatedHydrogenCount(atom, bonds);
      if (stated !== undefined) {
        const { sum, unresolvedAromatic, unknownOrder } = bondValenceOf(atom.id);
        const lost = unknownOrder ? "it has an unknown-order bond"
          : unresolvedAromatic ? "it has an aromatic bond with no resolved Kekulé order"
          : sum + stated > MAX_EXPLICIT_VALENCE
            ? `its bond orders and stated hydrogens sum to ${sum + stated}, past the ${format} valence field's limit of ${MAX_EXPLICIT_VALENCE}`
            : undefined;
        if (lost === undefined) {
          spelledHydrogens.set(atom.id, stated);
        } else {
          options.warnings?.push(
            `Atom ${atom.id} (${atom.element}) states ${stated} hydrogen${stated === 1 ? "" : "s"}, which cannot be carried by an explicit valence because ${lost}; ` +
            (options.messageFormat
              ? "the structure engine may add hydrogens."
              : "written without a valence field, so a reader may add hydrogens.")
          );
        }
      } else if (atomImpliedRadicalCount(atom, bonds) > 0) {
        // A lone hydrogen atom is one atom, a radical (owner decision 2026-11-23): the zero-valence
        // sentinel, as a stated 0 takes, so a reader adds no hydrogen and gives it one radical
        // electron. With no valence field RDKit would read a lone H as H2.
        spelledHydrogens.set(atom.id, 0);
      }
      return atom.element;
    }
    const spelled = spelledLabels.get(atom.id);
    // Why a label that spells cleanly still cannot be written as its element, if it cannot.
    let unspellable: string | undefined;
    if (spelled) {
      // A spelled label is only as good as the explicit valence that carries its hydrogens. An
      // unknown-order or unresolved aromatic bond leaves that valence unknown, and a sum past the
      // field's ceiling cannot be written at all. Writing the bare element in either case lets the
      // reader pick its own hydrogen count (AGENTS.md §5.7), so fall through to the placeholder,
      // which at least says the group is not represented.
      const { sum, unresolvedAromatic, unknownOrder } = bondValenceOf(atom.id);
      if (unknownOrder) {
        unspellable = "it has an unknown-order bond, so the hydrogen count it states cannot be carried by an explicit valence";
      } else if (unresolvedAromatic) {
        unspellable = "it has an aromatic bond with no resolved Kekulé order, so the hydrogen count it states cannot be carried by an explicit valence";
      } else if (sum + spelled.hydrogens > MAX_EXPLICIT_VALENCE) {
        unspellable = `its bond orders and stated hydrogens sum to ${sum + spelled.hydrogens}, past the ${format} valence field's limit of ${MAX_EXPLICIT_VALENCE}`;
      } else {
        spelledHydrogens.set(atom.id, spelled.hydrogens);
        return spelled.element;
      }
    }
    let symbol = "*";
    let placeholder = "a dummy atom (*)";
    if (options.abbreviations === "rgroup") {
      let rgroup = drawnRgroup ?? rgroupByLabel.get(atom.element);
      if (rgroup === undefined) {
        rgroup = 1;
        while (usedRgroups.has(rgroup)) rgroup += 1;
        usedRgroups.add(rgroup);
        rgroupByLabel.set(atom.element, rgroup);
      }
      rgroups.push({ atomNumber: index + 1, rgroup });
      symbol = "R#";
      placeholder = `R-group placeholder R${rgroup}`;
    }
    const target = options.messageFormat ?? "the molfile";
    // SMILES conversion classifies and deduplicates its label warnings by their existing prefix.
    if (atom.element === "X" && options.messageFormat !== "SMILES") {
      options.warnings?.push(
        `Connection point "X" at atom ${index + 1} was written as ${placeholder}. Its label is lost in ${target}.`
      );
    } else {
      const reason = unspellable ? `; it cannot be written as ${spelled!.element} because ${unspellable}` : "";
      const what = placeholderReason === undefined
        ? `Atom label "${atom.element}" is not an element symbol${reason}`
        : `Atom label "${atom.element}" stands for a group here (${placeholderReason})`;
      options.warnings?.push(`${what}; written as ${placeholder} — the label's group is not represented in ${target}.`);
    }
    return symbol;
  });
  return { symbols, rgroups, spelledHydrogens };
}

/** Scaled interchange must be finite and representable; raw internal mode retains its contract. */
function scaledCoordinate(value: number, scale: number, options: MolfileWriteOptions, atomId: string, v2000 = false): number {
  const result = value * scale;
  if (options.coordinateScale !== undefined) {
    if (!Number.isFinite(result)) throw new Error(`MOL export failed: atom ${atomId} has non-finite coordinates.`);
    const formatted = result.toFixed(4);
    if (v2000 && (formatted.length > 10 || /e/i.test(formatted))) {
      throw new Error(`MOL V2000 export failed: atom ${atomId} coordinate exceeds the fixed-width range.`);
    }
  }
  return result;
}

function f10_4(value: number): string {
  // Guard -0 and non-finite so the column never corrupts.
  const safe = Number.isFinite(value) ? value + 0 : 0;
  let text = safe.toFixed(4);
  if (text.length > 10) {
    // Coordinate too large for the fixed 10-char column: drop decimal places so the
    // column stays exactly 10 wide rather than shifting every field that follows.
    text = safe.toFixed(Math.max(0, 4 - (text.length - 10)));
    if (text.length > 10) {
      text = text.slice(0, 10); // pathological magnitude — clamp width to preserve alignment
    }
  }
  return text.padStart(10);
}

function i3(value: number): string {
  // Never exceed the fixed 3-char column: a wider value would shift the counts line and
  // every subsequent column. Callers guard atom/bond counts to ≤999 (the V2000 limit), so
  // truncation here is purely defensive against an unexpected overflow.
  const text = String(Math.trunc(value));
  return text.length > 3 ? text.slice(-3) : text.padStart(3);
}

function i4(value: number): string {
  return String(value).padStart(4);
}

function bondStereoFlag(bond: MoleculeBond): number {
  if (bond.order === "double" && bond.stereo === "either") return 3;
  if (bond.order !== "single") return 0;
  const style = bond.display?.bondStyle;
  if (style === "wedge") return 1; // up (narrow end at fromAtomId)
  if (style === "hashed") return 6; // down
  if (style === "wavy") return 4; // unknown at fromAtomId
  return 0;
}

/**
 * MDL `RAD` atom-radical code from the drawn unpaired-electron count. One dot is an ordinary
 * (doublet) radical; two dots on the same atom is written as a triplet, the conventional reading
 * when spin pairing isn't tracked separately (matching how other drawing tools serialize it).
 * Three or more unpaired electrons have no MDL code: omit the property and warn instead of
 * substituting a triplet. 0 means "not a radical" and is never written as a property line.
 */
function mdlRadicalCode(markRadicals: number | undefined, atomId: string, options: MolfileWriteOptions): number {
  if (!markRadicals || markRadicals <= 0) return 0;
  if (markRadicals > 2) {
    options.warnings?.push(`Atom ${atomId} has ${markRadicals} radical electrons; MDL radical codes cannot represent this count. The radical property was omitted.`);
    return 0;
  }
  return markRadicals === 1 ? 2 : 3;
}

/**
 * The bonds the V2000 writer emits and counts: those whose two endpoints are both in the atom
 * list. A bond with a missing endpoint is dropped, so the declared bond count matches the bond
 * lines written.
 */
export function molfileWritableBonds(mol: Pick<MoleculeObject, "atoms" | "bonds">): MoleculeBond[] {
  const atomIds = new Set(mol.atoms.map((atom) => atom.id));
  return mol.bonds.filter((bond) => atomIds.has(bond.fromAtomId) && atomIds.has(bond.toAtomId));
}

/**
 * Serialize `mol` to a V2000 molblock. Atoms are written in `mol.atoms` order with
 * 1-based bond indices; wedge/hash become bond stereo flags (1/6) at the narrow end
 * (`fromAtomId`); nonzero formal charges become `M  CHG` lines.
 */
export function moleculeToMolfileV2000(mol: MoleculeObject, options: MolfileWriteOptions): MolfileWriteResult {
  const bracketWarnings = moleculeBracketWarningMessages(mol, options.document);
  const warningsOut = options.warnings;
  const warnings: string[] = [...bracketWarnings];
  options = { ...options, warnings };
  handleUnknownBondOrders(mol, options);
  const ySign = options.fromDocFrame ? -1 : 1;
  const coordinateScale = options.coordinateScale ?? 1;
  if (!Number.isFinite(coordinateScale) || coordinateScale <= 0) {
    throw new Error("MOL coordinate scale must be finite and positive.");
  }
  const atoms = mol.atoms;

  const atomIndex = new Map(atoms.map((atom, index) => [atom.id, index + 1] as const)); // 1-based

  // Drop dangling bonds (endpoint not in the atom list) BEFORE writing the counts line, so
  // the declared bond count matches the number of bond lines actually emitted — otherwise a
  // fixed-width parser reads atom/property lines as phantom bonds.
  const writableBonds = molfileWritableBonds(mol);

  // V2000 atom/bond counts live in 3-char columns: values >999 cannot be represented and
  // would corrupt the whole molblock. Refuse rather than emit a silently-broken file.
  if (atoms.length > 999 || writableBonds.length > 999) {
    throw new Error(
      `V2000 supports at most 999 atoms and 999 bonds (got ${atoms.length} atoms, ${writableBonds.length} bonds).`
    );
  }

  const hasStereo = writableBonds.some((bond) => [1, 6].includes(bondStereoFlag(bond)));
  const chiralFlag = hasStereo ? 1 : 0;

  const dativeBondCount = writableBonds.filter(isDativeBond).length;
  warnUnsupportedDashedBondStyles(writableBonds, options);
  warnUnresolvedAromaticBonds(atoms, writableBonds, options);
  // moleculeSmiles already reports this loss; retain the export warning only for MOL callers.
  if (dativeBondCount > 0 && options.messageFormat !== "SMILES") {
    options.warnings?.push(
      `V2000 has no coordination bond type: ${dativeBondCount} dative (dashed) bond${dativeBondCount === 1 ? "" : "s"} written as plain single. Export V3000 to preserve ${dativeBondCount === 1 ? "it" : "them"}.`
    );
  }

  const lines: string[] = ["", "  ChemDraft", ""];
  lines.push(`${i3(atoms.length)}${i3(writableBonds.length)}  0  0  ${chiralFlag}  0  0  0  0  0999 V2000`);

  const { symbols, rgroups, spelledHydrogens } = molfileAtomSymbols(atoms, writableBonds, "V2000", options);
  const literalValences = literalAtomValences(
    atoms, writableBonds, "V2000", options.warnings, options.kekuleBondOrders, spelledHydrogens, options.placeholderAtoms, options.messageFormat
  );
  atoms.forEach((atom, index) => {
    const x = f10_4(scaledCoordinate(atom.x, coordinateScale, options, atom.id, true));
    const y = f10_4(scaledCoordinate(ySign * atom.y, coordinateScale, options, atom.id, true));
    const z = f10_4(0);
    const valence = literalValences.get(atom.id);
    const valenceCode = valence === undefined ? 0 : valence === 0 ? 15 : valence;
    // vvv occupies columns 49–51, after mass, charge, parity, H count and stereo-care.
    const atomMap = rGroupNumberFromLabel(atom.element) ?? 0;
    lines.push(`${x}${y}${z} ${symbols[index]!.padEnd(3)} 0  0  0  0  0${i3(valenceCode)}  0  0  0${i3(atomMap)}  0  0`);
  });

  for (const bond of writableBonds) {
    const from = atomIndex.get(bond.fromAtomId)!;
    const to = atomIndex.get(bond.toAtomId)!;
    lines.push(`${i3(from)}${i3(to)}${i3(resolvedMolfileBondCode(bond, options))}${i3(bondStereoFlag(bond))}  0  0  0`);
  }

  // Charge property lines: up to 8 (atom, charge) pairs per "M  CHG" line.
  const charged = atoms
    .map((atom, index) => ({ atomNumber: index + 1, charge: atom.formalCharge }))
    .filter((entry) => entry.charge !== 0);
  for (let i = 0; i < charged.length; i += 8) {
    const chunk = charged.slice(i, i + 8);
    const body = chunk.map((entry) => `${i4(entry.atomNumber)}${i4(entry.charge)}`).join("");
    lines.push(`M  CHG${i3(chunk.length)}${body}`);
  }

  const isotopes = atoms.flatMap((atom, index) => atom.isotope === undefined
    ? [] : [{ atomNumber: index + 1, mass: atom.isotope }]);
  for (let i = 0; i < isotopes.length; i += 8) {
    const chunk = isotopes.slice(i, i + 8);
    const body = chunk.map((entry) => `${i4(entry.atomNumber)}${i4(entry.mass)}`).join("");
    lines.push(`M  ISO${i3(chunk.length)}${body}`);
  }

  // Radical property lines: same up-to-8-pairs-per-line shape as M CHG above.
  const radicals = atoms
    .map((atom, index) => ({ atomNumber: index + 1, radicalCode: mdlRadicalCode(atom.markRadicals, atom.id, options) }))
    .filter((entry) => entry.radicalCode !== 0);
  for (let i = 0; i < radicals.length; i += 8) {
    const chunk = radicals.slice(i, i + 8);
    const body = chunk.map((entry) => `${i4(entry.atomNumber)}${i4(entry.radicalCode)}`).join("");
    lines.push(`M  RAD${i3(chunk.length)}${body}`);
  }

  // R-group property lines: (atom, R-group number) pairs, the CTfile "M  RGP" shape. Only ever
  // present when `abbreviations: "rgroup"` placed an "R#" atom.
  for (let i = 0; i < rgroups.length; i += 8) {
    const chunk = rgroups.slice(i, i + 8);
    const body = chunk.map((entry) => `${i4(entry.atomNumber)}${i4(entry.rgroup)}`).join("");
    lines.push(`M  RGP${i3(chunk.length)}${body}`);
  }

  // Superatom S-groups: type (STY, up to 8 per line), atoms (SAL) and crossing bonds (SBL, up to
  // 15 per line each), and the label (SMT).
  const sgroups = molfileSgroups(atoms, writableBonds, options, "V2000");
  for (let i = 0; i < sgroups.length; i += 8) {
    const chunk = sgroups.slice(i, i + 8);
    lines.push(`M  STY${i3(chunk.length)}${chunk.map((group, offset) => ` ${i3(i + offset + 1)} ${group.type}`).join("")}`);
  }
  sgroups.forEach((sgroup, index) => {
    const number = index + 1;
    for (let i = 0; i < sgroup.atomNumbers.length; i += 15) {
      const chunk = sgroup.atomNumbers.slice(i, i + 15);
      lines.push(`M  SAL ${i3(number)}${i3(chunk.length)}${chunk.map((atom) => ` ${i3(atom)}`).join("")}`);
    }
    for (let i = 0; i < sgroup.bondNumbers.length; i += 15) {
      const chunk = sgroup.bondNumbers.slice(i, i + 15);
      lines.push(`M  SBL ${i3(number)}${i3(chunk.length)}${chunk.map((bond) => ` ${i3(bond)}`).join("")}`);
    }
    lines.push(`M  SMT ${i3(number)} ${sgroup.label}`);
    if (sgroup.type === "SRU") lines.push(`M  SCN  1 ${i3(number)} ${sgroup.connectivity!.toUpperCase()}`);
  });

  lines.push("M  END");
  warningsOut?.push(...warnings);
  return { contents: lines.join("\n") + "\n", warnings };
}

/**
 * V3000 (extended) molblock. No 999-atom ceiling and explicit per-atom CHG fields, so it is the
 * "MOL Text" flavor Copy As offers alongside the classic V2000 form.
 */
export function moleculeToMolfileV3000(mol: MoleculeObject, options: MolfileWriteOptions): MolfileWriteResult {
  const bracketWarnings = moleculeBracketWarningMessages(mol, options.document);
  const warningsOut = options.warnings;
  const warnings: string[] = [...bracketWarnings];
  options = { ...options, warnings };
  handleUnknownBondOrders(mol, options);
  const ySign = options.fromDocFrame ? -1 : 1;
  const coordinateScale = options.coordinateScale ?? 1;
  if (!Number.isFinite(coordinateScale) || coordinateScale <= 0) {
    throw new Error("MOL coordinate scale must be finite and positive.");
  }
  const atoms = mol.atoms;
  const atomIndex = new Map(atoms.map((atom, index) => [atom.id, index + 1] as const)); // 1-based
  const writableBonds = mol.bonds.filter(
    (bond) => atomIndex.has(bond.fromAtomId) && atomIndex.has(bond.toAtomId)
  );
  const hasStereo = writableBonds.some((bond) => [1, 6].includes(bondStereoFlag(bond)));
  warnUnsupportedDashedBondStyles(writableBonds, options);
  warnUnresolvedAromaticBonds(atoms, writableBonds, options);
  const sgroups = molfileSgroups(atoms, writableBonds, options, "V3000");

  const lines: string[] = [
    "",
    "  ChemDraft",
    "",
    "  0  0  0  0  0  0  0  0  0  0999 V3000",
    "M  V30 BEGIN CTAB",
    `M  V30 COUNTS ${atoms.length} ${writableBonds.length} ${sgroups.length} 0 ${hasStereo ? 1 : 0}`,
    "M  V30 BEGIN ATOM"
  ];

  const { symbols, rgroups, spelledHydrogens } = molfileAtomSymbols(atoms, writableBonds, "V3000", options);
  const metalAtomIds = new Set(atoms.filter((_, index) => isMetalSymbol(symbols[index]!)).map(atom => atom.id));
  const literalValences = literalAtomValences(
    atoms, writableBonds, "V3000", options.warnings, options.kekuleBondOrders,
    spelledHydrogens, options.placeholderAtoms, options.messageFormat, metalAtomIds
  );
  const rgroupByAtomNumber = new Map(rgroups.map((entry) => [entry.atomNumber, entry.rgroup]));
  atoms.forEach((atom, index) => {
    const charge = atom.formalCharge !== 0 ? ` CHG=${atom.formalCharge}` : "";
    const isotope = atom.isotope !== undefined ? ` MASS=${atom.isotope}` : "";
    const radicalCode = mdlRadicalCode(atom.markRadicals, atom.id, options);
    const radical = radicalCode !== 0 ? ` RAD=${radicalCode}` : "";
    const rgroup = rgroupByAtomNumber.get(index + 1);
    const rgroups30 = rgroup !== undefined ? ` RGROUPS=(1 ${rgroup})` : "";
    const valence = literalValences.get(atom.id);
    const valence30 = valence !== undefined ? ` VAL=${valence === 0 ? -1 : valence}` : "";
    lines.push(
      `M  V30 ${index + 1} ${symbols[index]!} ${round4(scaledCoordinate(atom.x, coordinateScale, options, atom.id))} ${round4(ySign * scaledCoordinate(atom.y, coordinateScale, options, atom.id))} 0 ${rGroupNumberFromLabel(atom.element) ?? 0}` +
      `${charge}${isotope}${radical}${rgroups30}${valence30}`
    );
  });

  lines.push("M  V30 END ATOM", "M  V30 BEGIN BOND");
  writableBonds.forEach((bond, index) => {
    const [from, to] = v3000BondAtomIds(bond, metalAtomIds);
    const stereo = bondStereoFlag(bond);
    const config = stereo === 1 ? " CFG=1" : stereo === 6 ? " CFG=3" : (stereo === 3 || stereo === 4) ? " CFG=2" : "";
    lines.push(
      `M  V30 ${index + 1} ${isDativeBond(bond) ? 9 : resolvedMolfileBondCode(bond, options)} ${atomIndex.get(from)!} ${atomIndex.get(to)!}${config}`
    );
  });
  lines.push("M  V30 END BOND");
  if (sgroups.length > 0) {
    lines.push("M  V30 BEGIN SGROUP");
    sgroups.forEach((sgroup, index) => {
      const crossing = sgroup.bondNumbers.length > 0
        ? ` XBONDS=(${sgroup.bondNumbers.length} ${sgroup.bondNumbers.join(" ")})`
        : "";
      lines.push(...v3000ContinuedLines(
        `${index + 1} ${sgroup.type} 0 ATOMS=(${sgroup.atomNumbers.length} ${sgroup.atomNumbers.join(" ")})${crossing} LABEL=${v3000Value(sgroup.label)}`
        + (sgroup.type === "SRU" ? ` CONNECT=${sgroup.connectivity!.toUpperCase()}` : "")
      ));
    });
    lines.push("M  V30 END SGROUP");
  }
  lines.push("M  V30 END CTAB", "M  END");
  warningsOut?.push(...warnings);
  return { contents: lines.join("\n") + "\n", warnings };
}

/** One `superatomGroups` entry resolved to 1-based atom and crossing-bond numbers. */
interface SuperatomSgroup {
  type: "SUP" | "SRU";
  connectivity?: "eu" | "ht" | "hh";
  label: string;
  atomNumbers: number[];
  bondNumbers: number[];
}

function superatomSgroups(
  atoms: readonly MoleculeAtom[],
  writableBonds: readonly MoleculeBond[],
  options: MolfileWriteOptions
): SuperatomSgroup[] {
  if (!options.superatomGroups?.length) return [];
  const atomNumberById = new Map(atoms.map((atom, index) => [atom.id, index + 1] as const));
  return options.superatomGroups.flatMap((group) => {
    const members = new Set(group.atomIds.filter((id) => atomNumberById.has(id)));
    if (members.size === 0 || group.label.length === 0) return [];
    const atomNumbers = [...members].map((id) => atomNumberById.get(id)!).sort((left, right) => left - right);
    const bondNumbers = writableBonds
      .map((bond, index) => ({ bond, number: index + 1 }))
      .filter(({ bond }) => members.has(bond.fromAtomId) !== members.has(bond.toAtomId))
      .map(({ number }) => number);
    return [{ type: "SUP", label: group.label, atomNumbers, bondNumbers }];
  });
}

function molfileSgroups(
  atoms: readonly MoleculeAtom[], writableBonds: readonly MoleculeBond[],
  options: MolfileWriteOptions, format: "V2000" | "V3000"
): SuperatomSgroup[] {
  const groups = superatomSgroups(atoms, writableBonds, options);
  const atomNumbers = new Map(atoms.map((atom, index) => [atom.id, index + 1]));
  for (const group of options.repeatUnitGroups ?? []) {
    const members = new Set(group.atomIds);
    const reason = members.size === 0 || [...members].some(id => !atomNumbers.has(id))
      ? "its atom membership is incomplete"
      : !group.label || /[\r\n\x00-\x1f]/.test(group.label) ||
        (format === "V2000" && (group.label.length > 69 || /[^\x20-\x7e]/.test(group.label)))
        ? "its repeat label cannot be represented in this format"
        : format === "V2000" && groups.length >= 999 ? "the SGroup count exceeds 999" : undefined;
    if (reason) {
      options.warnings?.push(`${format} cannot represent repeat unit ${group.label} (bracket ${group.objectId}): ${reason}; only the bare structure is written.`);
      continue;
    }
    groups.push({ type: "SRU", label: group.label, connectivity: group.connectivity ?? "eu",
      atomNumbers: [...members].map(id => atomNumbers.get(id)!).sort((a, b) => a - b),
      bondNumbers: writableBonds.flatMap((bond, index) =>
        isRepeatUnitBoundaryBond(bond, members) ? [index + 1] : []) });
  }
  return groups;
}

/** A V3000 property value, quoted when it holds a space, a quote or nothing (CTfile rule). */
function v3000Value(value: string): string {
  return /^[^\s"]+$/.test(value) ? value : `"${value.replace(/"/g, "\"\"")}"`;
}

/**
 * A V3000 line, continued across physical lines when it would pass 80 characters: each line but
 * the last ends in " -", and a reader joins the parts after their "M  V30 " prefixes. Breaks fall
 * only between space-separated tokens, so the joined text is exactly `content`.
 */
function v3000ContinuedLines(content: string): string[] {
  const prefix = "M  V30 ";
  const limit = 80 - prefix.length - 2;
  const lines: string[] = [];
  let current = "";
  for (const token of content.split(" ")) {
    const next = current.length === 0 ? token : `${current} ${token}`;
    if (next.length > limit && current.length > 0) {
      lines.push(`${prefix}${current} -`);
      current = token;
    } else {
      current = next;
    }
  }
  lines.push(`${prefix}${current}`);
  return lines;
}

function round4(value: number): string {
  return Number(value.toFixed(4)).toString();
}
