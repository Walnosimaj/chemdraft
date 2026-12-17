import { atomImpliedRadicalCount, atomicNumberForElementSymbol, type MoleculeAtom, type MoleculeBond } from "@chemdraft/chem-core";
import {
  compareRadicalAtomCounts, pastedStructureDepictionFromMolfile, radicalAtomCountsFromEngineGraph, refuseUnrepresentableRadicals,
  smilesTextNeedingRadicalReading, type PastedStructureDepiction, type RadicalAtomCount
} from "@chemdraft/document-workflow-core";
import type { Smiles2DOptions } from "@chemdraft/rdkit-adapter";
import type { DepictionEngineAvailability } from "@chemdraft/rdkit-adapter/depiction";
import { gatePasteDepiction, standardPasteDepiction } from "./qualityGate";

export interface PasteDepiction {
  depiction: PastedStructureDepiction;
  stereoCount: number;
  warnings?: string[];
}

type GenerateMolfile = (smiles: string, options: Smiles2DOptions) => Promise<string>;

export type DepictInWorkerOptions = Pick<Smiles2DOptions, "standardOnly"> & DepictionEngineAvailability & {
  /**
   * Desktop single SMILES paste only: when RDKit draws the structure and every radical it reads on a
   * radical-drawing element (H, B, C, N, O, F, Si, P, S, Cl, As, Se, Br, Te, I, the noble gases) is
   * verified atom by atom, the depiction carries those radicals. Otherwise, and always for a metal,
   * the depiction is exactly the one release 1.2.5 draws, and the paste's identity check decides as
   * it does there. List and grid paste never pass this.
   */
  radicals?: "verified";
};

const isHydrogenLabel = (element: string) => element === "H" || element === "D" || element === "T";

/**
 * RDKit's per-atom atomic number and drawn radical count for a SMILES (a metal is never a radical:
 * `radicalAtomCountsFromEngineGraph`), or undefined when it cannot say (no parse, or a module without
 * get_mol/get_json).
 */
async function inputRadicalAtoms(input: string): Promise<RadicalAtomCount[] | undefined> {
  try {
    const { ensureRdkit } = await import("@chemdraft/rdkit-adapter");
    // The layout parses with removeHs:false (open E/Z perception), so read the same atom graph here.
    const molecule = (await ensureRdkit())?.get_mol?.(input, JSON.stringify({ removeHs: false }));
    if (!molecule) return undefined;
    try {
      const json = molecule.get_json?.();
      if (!json) return undefined;
      return radicalAtomCountsFromEngineGraph(JSON.parse(json) as Parameters<typeof radicalAtomCountsFromEngineGraph>[0]);
    } finally { molecule.delete(); }
  } catch {
    return undefined;
  }
}

/**
 * The radicals the pasted molecule will carry, atom by atom: each radical mark, plus the unpaired
 * electron of a lone, neutral H, D or T (`atomImpliedRadicalCount`, the one rule the document uses).
 */
function depictionRadicalAtoms(depiction: PastedStructureDepiction): RadicalAtomCount[] {
  const atoms: MoleculeAtom[] = depiction.atoms.map((atom, index) => ({
    id: `a${index}`, element: atom.element, x: atom.x, y: atom.y, formalCharge: atom.charge,
    ...((atom.markRadicals ?? 0) > 0 ? { markRadicals: atom.markRadicals } : {})
  }));
  const bonds = depiction.bonds.map((bond, index): MoleculeBond => ({
    id: `b${index}`, fromAtomId: `a${bond.from}`, toAtomId: `a${bond.to}`, order: bond.order
  }));
  return atoms.map(atom => ({
    atomicNumber: isHydrogenLabel(atom.element) ? 1 : atomicNumberForElementSymbol(atom.element) ?? 0,
    radicals: (atom.markRadicals ?? 0) + atomImpliedRadicalCount(atom, bonds)
  }));
}

/**
 * Carry each radical RDKit reads on the input onto the same depiction atom when the molfile lost it:
 * RDKit's molblock writes no radical for an atom with no bonds and no default valence left ([Cl],
 * [O]). Atoms are matched only when the depiction has the input's atoms in order and element;
 * otherwise nothing is carried and the comparison that follows rejects the radical depiction.
 */
function depictionWithInputRadicals(depiction: PastedStructureDepiction, input: readonly RadicalAtomCount[]): PastedStructureDepiction {
  const atomicNumber = (element: string) => isHydrogenLabel(element) ? 1 : atomicNumberForElementSymbol(element);
  if (input.length !== depiction.atoms.length || depiction.atoms.some((atom, index) => atomicNumber(atom.element) !== input[index]!.atomicNumber)) {
    return depiction;
  }
  // A lone H, D or T is left to `depictionRadicalAtoms`, which reads its implied electron from the graph.
  return { ...depiction, atoms: depiction.atoms.map((atom, index) => input[index]!.radicals > (atom.markRadicals ?? 0) &&
    atomicNumber(atom.element) !== 1 ? { ...atom, markRadicals: input[index]!.radicals } : atom) };
}

/**
 * The single-paste radical depiction of an RDKit molfile, or undefined to draw release's depiction:
 * when nothing radical is drawn, or when any check fails (RDKit's reading of the input is missing,
 * an atom has more than two unpaired electrons, a singlet, or the drawing's radicals differ from the
 * input's atom by atom). A metal never carries a radical here (`closedShellMetals`).
 */
function verifiedRadicalDepiction(molfile: string, input: string, inputAtoms: readonly RadicalAtomCount[] | undefined): PastedStructureDepiction | undefined {
  if (!inputAtoms) return undefined;
  try {
    refuseUnrepresentableRadicals(inputAtoms);
    const depiction = depictionWithInputRadicals(pastedStructureDepictionFromMolfile(molfile, { radicals: true, closedShellMetals: true }), inputAtoms);
    const drawn = depictionRadicalAtoms(depiction);
    compareRadicalAtomCounts(input, inputAtoms, drawn, depiction.atoms.map(atom => atom.element));
    if (!drawn.some(atom => atom.radicals > 0)) return undefined;
    // State a lone H, D or T's verified unpaired electron as an explicit mark, so every radical the
    // paste commits is in the depiction itself and the identity check reads exactly the committed graph.
    return { ...depiction, atoms: depiction.atoms.map((atom, index) =>
      drawn[index]!.radicals > (atom.markRadicals ?? 0) ? { ...atom, markRadicals: drawn[index]!.radicals } : atom) };
  } catch {
    return undefined;
  }
}

/** Worker-only engine chain. OCL layout and stereo perception also stay off the UI thread. */
export async function depictInWorker(
  smiles: string,
  generateMolfile: GenerateMolfile,
  onStandard: (result: PasteDepiction) => void,
  { radicals, ...options }: DepictInWorkerOptions = {}
): Promise<PasteDepiction> {
  // RDKit's reading of the SMILES actually laid out, for the single-paste radical depiction only. Text
  // with no bracket atom of a radical-drawing element and no CXSMILES "|" cannot carry a drawn radical.
  let inputAtoms: RadicalAtomCount[] | undefined;
  let input = smiles;
  const ocl = options.oclLoadFailure === undefined ? await import("@chemdraft/ocl-adapter") : undefined;
  const warnings = options.oclLoadFailure === undefined ? [] :
    [`OpenChemLib failed to load: ${options.oclLoadFailure}; stereo center counts are unavailable.`];
  const fromMolfile = (molfile: string, rdkit = false): PasteDepiction => ({
    depiction: (rdkit ? verifiedRadicalDepiction(molfile, input, inputAtoms) : undefined) ?? pastedStructureDepictionFromMolfile(molfile),
    stereoCount: ocl?.perceiveStereoCentersFromMolfile(molfile)
      .filter((center) => center.isStereoCenter).length ?? 0,
    ...(warnings.length ? { warnings: [...warnings] } : {})
  });
  try {
    if (options.rdkitLoadFailure !== undefined) throw new Error(`RDKit failed to load: ${options.rdkitLoadFailure}`);
    // Open-E/Z perception parses with removeHs:false to keep its atom/bond correspondence.
    // Fold ordinary explicit H first, as the default SMILES depiction does. RDKit decides
    // which H can be folded and retains isotope-labelled H and specified stereochemistry.
    if (/\[H\b/.test(smiles)) {
      const { ensureRdkit } = await import("@chemdraft/rdkit-adapter");
      const molecule = (await ensureRdkit()).get_mol(smiles, JSON.stringify({ removeHs: true }));
      try {
        const normalized = molecule?.get_smiles?.(JSON.stringify({ canonical: false }));
        if (!normalized) throw new Error("RDKit could not normalize explicit hydrogens for SMILES paste.");
        input = normalized;
      } finally { molecule?.delete(); }
    }
    if (radicals === "verified" && smilesTextNeedingRadicalReading(smiles) !== undefined) inputAtoms = await inputRadicalAtoms(input);
    return gatePasteDepiction(fromMolfile(await generateMolfile(input, {
      ...options,
      openUnspecifiedDoubleBonds: true,
      onStandardMolfile: (molfile) => {
        onStandard(standardPasteDepiction(fromMolfile(molfile, true)));
      }
    }), true), smiles, options);
  } catch (error) {
    if (!ocl) throw error;
    if (options.rdkitLoadFailure !== undefined) warnings.push(`RDKit failed to load: ${options.rdkitLoadFailure}; used OpenChemLib fallback.`);
    // Preserve the existing complete local fallback, including its chemistry refusal errors.
    let fallback: ReturnType<NonNullable<typeof ocl>["depictSmiles2D"]>;
    try { fallback = ocl.depictSmiles2D(smiles, { openUnspecifiedDoubleBonds: true }); }
    catch (error) {
      // Only an explicit parser failure is ordinary text. Layout and transport failures must surface.
      if (error instanceof Error && /SmilesParser:/.test(error.message)) {
        Object.assign(error, { notSmiles: true });
      }
      throw error;
    }
    try {
      return gatePasteDepiction(fromMolfile(fallback.molfile), smiles, options);
    } catch {
      // Large OCL coordinates can overflow V2000. Keep the existing structured fallback.
      const depiction: PastedStructureDepiction = {
        atoms: fallback.atoms.map(({ element, x, y, charge }) => ({ element, x, y, charge })),
        bonds: fallback.bonds.map(({ from, to, order, wedge, stereo }) => ({ from, to, order, wedge, ...(stereo ? { stereo } : {}) }))
      };
      let stereoCount: number;
      try {
        stereoCount = ocl.perceiveStereoCentersFromMolfile(fallback.molfile)
          .filter((center) => center.isStereoCenter).length;
      } catch {
        stereoCount = fallback.bonds.filter((bond) => bond.wedge !== null).length;
      }
      return gatePasteDepiction({ depiction, stereoCount, ...(warnings.length ? { warnings: [...warnings] } : {}) }, smiles, options);
    }
  }
}
