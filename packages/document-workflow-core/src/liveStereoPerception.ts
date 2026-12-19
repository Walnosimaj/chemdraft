// The stereo-perception molfile of a molecule as its live atoms mean it: the spelling the commit
// chemistry guard and the flatten's E/Z guard read stereo from, so two labels that name the same
// group ("CH3" and "Me" on one alkene end) rank alike.

import { type MoleculeObject, moleculeToMolfileV2000 } from "@chemdraft/chem-core";
import { nativeBondOrderResolution } from "@chemdraft/layout-engine";
import { expandNativeMoleculeLabelGroups, nativeSingleHeavyElementLabelValence } from "./atoms";

/** `liveStereoPerceptionMolfile`'s result. */
export interface LiveStereoPerception {
  /** The V2000 molfile the CIP perceiver reads. */
  molfile: string;
  /**
   * The molecule the molfile spells, atom for atom and bond for bond: the drawn atoms and bonds
   * first, in their own order and with their own ids, then the atoms and bonds each expanded group
   * adds (`expandNativeMoleculeLabelGroups`). A perceiver index below `drawnAtomCount` (or, for a
   * bond, `drawnBondCount`) is the drawn atom (bond) at that index; one at or above it lies inside a
   * group label, which `groupOwnerByAtomId` names.
   */
  written: MoleculeObject;
  drawnAtomCount: number;
  drawnBondCount: number;
  /** Each atom a group adds, mapped to the id of the drawn atom whose label it was expanded from. */
  groupOwnerByAtomId: ReadonlyMap<string, string>;
}

/**
 * The molfile the app hands its OWN CIP perceiver (OpenChemLib) when stereo must be judged on what
 * the drawing means, as the analysis, the plugins and Spin 3D's RDKit check read it
 * (`analysisFacingStructure`, `spin3dExportGraph`): a group label whose bonds fit it ("Me", "Et",
 * "Ph", "OMe") is written out as its atoms; a label naming one heavy element and its hydrogens
 * ("CH3", "OH", "NH2") is written as that element with an explicit valence
 * (`nativeSingleHeavyElementLabelValence`); and only a label that can be neither (a placeholder, a
 * bonded "Ar", unknown text, a flagged group, or a spelled label whose hydrogens no valence can
 * carry) stays an R-group pseudo-atom, as in `stereoPerceptionMolfile`. So a typed "CH3", a typed
 * "Me" and a drawn methyl carbon on one alkene end are the same ligand and the bond has no E/Z,
 * where the R-group spelling (CH3 as R1, Me as R2) read two different ligands and a stereogenic bond.
 *
 * Throws what the V2000 writer throws: an unknown-order bond (refused, as in
 * `stereoPerceptionMolfile`), or over 999 atoms or bonds once the groups are written out. Callers
 * that must still judge such a molecule fall back to `stereoPerceptionMolfile` for every drawing
 * they compare, never to "unchanged".
 */
export function liveStereoPerceptionMolfile(molecule: MoleculeObject, warnings?: string[]): LiveStereoPerception {
  const { molecule: written, expansions, placeholderAtoms } = expandNativeMoleculeLabelGroups(molecule);
  // The expansion keeps every drawn atom and bond at its index and appends the rest; the stereo
  // read-back maps perceiver indices back to the drawing by that order, so it is checked, not assumed.
  if (written.atoms.length < molecule.atoms.length || written.bonds.length < molecule.bonds.length ||
      molecule.atoms.some((atom, index) => written.atoms[index]?.id !== atom.id) ||
      molecule.bonds.some((bond, index) => written.bonds[index]?.id !== bond.id)) {
    throw new Error("the label expansion did not keep the drawn atoms and bonds in their order");
  }
  const groupOwnerByAtomId = new Map<string, string>();
  for (const { atomId, atomIds } of expansions) {
    for (const id of atomIds) if (id !== atomId) groupOwnerByAtomId.set(id, atomId);
  }
  const molfile = moleculeToMolfileV2000(written, {
    // OCL loses a distant tetrahedral descriptor when it reads a type-8 query bond.
    unknownBondOrders: "refuse",
    fromDocFrame: true,
    abbreviations: "rgroup",
    warnings,
    spellLabel: nativeSingleHeavyElementLabelValence,
    placeholderAtoms,
    kekuleBondOrders: nativeBondOrderResolution(written.atoms, written.bonds).kekuleOrders
  }).contents;
  return {
    molfile, written, drawnAtomCount: molecule.atoms.length, drawnBondCount: molecule.bonds.length, groupOwnerByAtomId
  };
}
