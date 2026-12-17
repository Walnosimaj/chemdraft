import type { MoleculeAtom, MoleculeObject } from "@chemdraft/chem-core";
import { nativeAtomLabelReading, nativeAtomMaxValence, nativeElementFromAtomLabel, nativeStatedLabelCharge, nativeTypedLabelIsAcylium } from "@chemdraft/layout-engine";
import { nativeAtomValidationState, type NativeAtomValidationState } from "./atoms";

export type AtomProblemAction = "hydrogens" | "charge" | "ignore" | "restore";
export interface AtomProblemFix { action: AtomProblemAction; label: string; atom: MoleculeAtom }
/**
 * What the badge shows: the validator's state, plus one sentence when the label's own stated charge
 * ("NH3+") differs from the formal charge the atom stores. Presentation only: the raw state, the
 * stored atom and every export keep their existing reasons, and `invalidDetail` is left as it was.
 */
export function nativeAtomProblemDisplayState(atom: MoleculeAtom, state: NativeAtomValidationState): NativeAtomValidationState {
  const stated = nativeStatedLabelCharge(atom.element);
  if (stated === undefined || stated === atom.formalCharge) return state;
  const sentence = `The label states formal charge ${stated}, but the atom stores formal charge ${atom.formalCharge}.`;
  return { ...state, valid: false, invalidReason: state.invalidReason ? `${state.invalidReason} ${sentence}` : sentence };
}

/** Suggestions are probes of the existing validator, never another set of chemistry rules. */
export function atomProblem(molecule: MoleculeObject, atomId: string) {
  const atom = molecule.atoms.find(a => a.id === atomId);
  if (!atom) return undefined;
  const rawState = nativeAtomValidationState(atom, molecule.bonds, atom.formalCharge, molecule.atoms);
  const state = nativeAtomProblemDisplayState(atom, rawState);
  if (state.valid) return undefined;
  const candidateState = (candidate: MoleculeAtom) => nativeAtomValidationState(candidate, molecule.bonds,
    candidate.formalCharge, molecule.atoms.map(a => a.id === atomId ? candidate : a));
  const valid = (candidate: MoleculeAtom) => candidateState(candidate).valid;
  // A charge fix settles the atom's valence; a stated hydrogen count it leaves disagreeing is a
  // separate problem with its own fix, offered once the charge is right.
  const settled = (candidate: MoleculeAtom) => {
    const result = candidateState(candidate);
    return result.valid || result.statedHydrogens !== undefined;
  };
  const fixes: AtomProblemFix[] = [];
  const bonded = molecule.bonds.some(b => b.fromAtomId === atomId || b.toAtomId === atomId);
  const reading = nativeAtomLabelReading(atom.element, { bonded,
    typed: atom.labelLiteral === true, labelAsGroup: atom.labelAsGroup === true, schemeAbbreviation: atom.schemeAbbreviation });
  const composite = reading.kind === "group" && reading.group.kind === "composite" ? reading.group : undefined;
  const element = reading.kind === "element" || reading.kind === "spelled" ? reading.element
    : composite ? nativeElementFromAtomLabel(composite.head) : undefined;
  if (rawState.valid) {
    // Only the label's stated charge disagrees: nothing to change, since the suffix is never a fix.
  } else if (rawState.statedHydrogens) {
    // A stated count that disagrees with the derived one (a CDXML NumHydrogens kept on import): the
    // fix is to drop it, so the atom counts what its bonds, charge and radicals give. Never a typed
    // label, which would replace the element the file named.
    const { hydrogenCount: _stated, ...derived } = atom;
    if (valid(derived)) {
      fixes.push({ action: "hydrogens", label: `Use the derived hydrogen count (${rawState.statedHydrogens.derived})`, atom: derived });
    }
  } else if (element) {
    const aromatic = molecule.bonds.some(b => b.order === "aromatic" && (b.fromAtomId === atomId || b.toAtomId === atomId));
    const current = reading.kind === "spelled" ? reading.hydrogens : composite?.hydrogens ?? atom.hydrogenCount ?? 0;
    const counts = Array.from({ length: (nativeAtomMaxValence[element] ?? 0) + 1 }, (_, i) => i)
      .sort((a, b) => Math.abs(a - current) - Math.abs(b - current) || a - b);
    for (const count of counts) {
      const candidate = { ...atom, hydrogenCount: count,
        ...(aromatic ? {} : { element: `${element}${count ? `H${count === 1 ? "" : count}` : ""}${composite?.substituents.map(s => s.label).join("") ?? ""}`, labelLiteral: true, labelVisible: true }) };
      if (valid(candidate)) {
        fixes.push({ action: "hydrogens", label: `Set explicit hydrogens to ${count}`, atom: candidate }); break;
      }
    }
  }
  if (rawState.expectedFormalCharge !== undefined && rawState.expectedFormalCharge !== atom.formalCharge) {
    const candidate = { ...atom, formalCharge: rawState.expectedFormalCharge };
    if (bonded && !nativeTypedLabelIsAcylium(candidate.element, candidate.formalCharge - (candidate.markCharge ?? 0))) {
      delete candidate.labelAsGroup;
    }
    if (settled(candidate)) fixes.push({ action: "charge", label: `Set formal charge to ${candidate.formalCharge > 0 ? "+" : ""}${candidate.formalCharge}`, atom: candidate });
  }
  const { warningSuppressed: _suppressed, ...rest } = atom;
  fixes.push(atom.warningSuppressed ? { action: "restore", label: "Restore warning", atom: rest }
    : { action: "ignore", label: "Ignore warning", atom: { ...atom, warningSuppressed: true } });
  return { state, explanation: `${state.element}: ${molecule.bonds.filter(b => b.fromAtomId === atomId || b.toAtomId === atomId).length} bonds, valence ${state.valenceUsed}, formal charge ${state.formalCharge}. ${state.invalidReason ?? "Check this atom's label and bonds."}`, fixes };
}
