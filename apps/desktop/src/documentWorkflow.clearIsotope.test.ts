import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as chemCore from "@chemdraft/chem-core";
import {
  applyPatches, createEmptyDocument, type ChemDraftDocument, type MoleculeAtom, type MoleculeObject
} from "@chemdraft/chem-core";
import {
  createSmilesMolecule, nativeSingleBondGraphSmiles, refreshNativeSingleBondGraph
} from "@chemdraft/document-workflow-core";
// Keep the oracle and its Node loader on this worktree's single RDKit instance.
import { resetRdkitForTesting } from "../../../packages/rdkit-adapter/src/conformer";
import { computeStructureIdentifiers } from "../../../packages/rdkit-adapter/src/identifiers";
import { installRealRdkitModuleLoader } from "../../../packages/rdkit-adapter/src/testing";
import {
  clearIsotopeCommandId, clearSelectedAtomIsotopes,
  clearSelectedAtomIsotopesDisabledReason, clearSelectedAtomIsotopesStatus, commitNativeAtomLabelTarget,
  createPhase4Document, insertNativeSingleBondMolecule, insertNativeTemplateMolecule, selectDocumentObject, selectDocumentObjects
} from "./documentWorkflow";

// Count the patch sets the command writes: one call to applyPatches is one undo entry.
vi.mock("@chemdraft/chem-core", async importOriginal => {
  const actual = await importOriginal<typeof import("@chemdraft/chem-core")>();
  return { ...actual, applyPatches: vi.fn(actual.applyPatches) };
});

beforeAll(() => installRealRdkitModuleLoader());
afterAll(() => resetRdkitForTesting());

const point = { x: 200, y: 200 };

function molecules(document: ChemDraftDocument): MoleculeObject[] {
  return document.pages.flatMap(page => page.objects).filter((object): object is MoleculeObject => object.type === "molecule");
}

/** A lone atom with an isotope, its label shown. */
function loneIsotopeAtom(element: string, isotope: number, smiles: string, at = point) {
  const document = createEmptyDocument();
  const molecule = createSmilesMolecule(document, at, {
    atoms: [{ element, isotope, x: 0, y: 0, charge: 0 }], bonds: []
  }, smiles);
  molecule.atoms[0]!.labelVisible = true;
  return { document: applyPatches(document, [{ op: "addObject", pageId: document.pages[0]!.id, object: molecule }]), molecule };
}

/** A bonded 141Pr: "Pr" there reads as the propyl group, which is why relabeling it is refused. */
function bondedIsotopePr() {
  const seed = insertNativeSingleBondMolecule(createPhase4Document(), { x: 300, y: 300 });
  const original = molecules(seed)[0]!;
  const atoms = original.atoms.map((atom, index) => index === 0 ? { ...atom, element: "Pr", isotope: 141, labelVisible: true } : atom);
  const document = applyPatches(seed, [{
    op: "updateObject", objectId: original.id, changes: refreshNativeSingleBondGraph(original, atoms, original.bonds)
  }]);
  const molecule = molecules(document)[0]!;
  return { document, molecule, target: { objectId: molecule.id, kind: "atom" as const, atomId: molecule.atoms[0]!.id, distanceToPointer: 0 } };
}

/** Benzene with one carbon marked 13C, through the graph refresh every edit takes. */
function carbon13Benzene() {
  const plain = insertNativeTemplateMolecule(createPhase4Document(), { x: 300, y: 300 }, "benzene");
  const benzene = molecules(plain)[0]!;
  const atoms = benzene.atoms.map((atom, index) => index === 0 ? { ...atom, isotope: 13 } : atom);
  const document = applyPatches(plain, [{
    op: "updateObject", objectId: benzene.id, changes: refreshNativeSingleBondGraph(benzene, atoms, benzene.bonds)
  }]);
  return { plain, benzene, document, molecule: molecules(document)[0]! };
}

async function canonical(input: string): Promise<string> {
  const result = await computeStructureIdentifiers(input);
  if (!result?.smiles) throw new Error(`RDKit could not canonicalize ${input}`);
  return result.smiles;
}

const withoutIsotope = (atom: MoleculeAtom): MoleculeAtom => {
  const { isotope: _isotope, ...rest } = atom;
  return rest;
};

describe("Clear Isotope", () => {
  it("is the atom.clearIsotope command", () => {
    expect(clearIsotopeCommandId).toBe("atom.clearIsotope");
  });

  it("turns 141Pr into Pr and changes nothing else about the atom or the molecule", () => {
    const { document, molecule } = loneIsotopeAtom("Pr", 141, "[141Pr]");
    expect(molecule.atoms[0]).toMatchObject({ element: "Pr", isotope: 141 });
    const selected = selectDocumentObject(document, molecule.id);
    const cleared = clearSelectedAtomIsotopes(selected);
    const after = molecules(cleared)[0]!;
    expect(after.atoms[0]).not.toHaveProperty("isotope");
    expect(after.atoms).toEqual(molecule.atoms.map(withoutIsotope));
    expect(after.bonds).toEqual(molecule.bonds);
    expect(after.chemistry?.isotopeLabels).toEqual([]);
    expect(after.chemistry?.totalCharge ?? 0).toBe(molecule.chemistry?.totalCharge ?? 0);
    expect({ ...after, atoms: [], chemistry: undefined, structure: "", structureFormat: "" })
      .toEqual({ ...molecule, atoms: [], chemistry: undefined, structure: "", structureFormat: "" });
    // What changed stays selected.
    expect(cleared.selection).toEqual(selected.selection);
  });

  it("no longer refuses the relabel that told the user to clear the isotope", () => {
    const { document, molecule, target } = bondedIsotopePr();
    const before = commitNativeAtomLabelTarget(document, target, "Pr", { literal: true });
    expect(before.refusal).toBe(
      "Cannot relabel 141Pr as Pr: the label cannot keep isotope 141; use Structure > Clear Isotope first to relabel");
    const cleared = clearSelectedAtomIsotopes(selectDocumentObject(document, molecule.id));
    expect(molecules(cleared)[0]!.atoms[0]).not.toHaveProperty("isotope");
    const after = commitNativeAtomLabelTarget(cleared, target, "Pr", { literal: true });
    expect(after.refusal).toBeUndefined();
    // What relabeling the plain Pr atom to "Pr" does is existing behavior and is not decided here.
    expect(molecules(after.document)[0]!.atoms).toHaveLength(molecule.atoms.length);
    expect(molecules(after.document)[0]!.atoms[0]).not.toHaveProperty("isotope");
  });

  it("turns 13C in benzene into plain benzene and nothing else changes", async () => {
    const { benzene, document, molecule } = carbon13Benzene();
    expect(molecule.atoms[0]!.isotope).toBe(13);
    const isotopic = await canonical(nativeSingleBondGraphSmiles(molecule.atoms, molecule.bonds));
    const cleared = clearSelectedAtomIsotopes(selectDocumentObject(document, molecule.id));
    const after = molecules(cleared)[0]!;
    const plain = await canonical(nativeSingleBondGraphSmiles(after.atoms, after.bonds));
    expect(isotopic).not.toBe(plain);
    expect(plain).toBe(await canonical("c1ccccc1"));
    expect(await canonical(isotopic)).toBe(await canonical("[13cH]1ccccc1"));
    expect(after.atoms).toHaveLength(benzene.atoms.length);
    expect(after.bonds).toEqual(benzene.bonds);
    // Coordinates, charges and every other atom field equal the unmarked drawing.
    expect(after.atoms).toEqual(benzene.atoms);
    expect(after.atoms.map(atom => [atom.x, atom.y, atom.formalCharge]))
      .toEqual(molecule.atoms.map(atom => [atom.x, atom.y, atom.formalCharge]));
    expect(after.chemistry?.isotopeLabels).toEqual([]);
    expect(after.chemistry?.formula).toBe(benzene.chemistry?.formula);
  });

  it("clears only the selected atoms of a molecule when atoms are selected in it", () => {
    const { document, molecule } = carbon13Benzene();
    const second = molecule.atoms[1]!;
    const marked = applyPatches(document, [{
      op: "updateObject", objectId: molecule.id, changes: refreshNativeSingleBondGraph(molecule,
        molecule.atoms.map(atom => atom.id === second.id ? { ...atom, isotope: 13 } : atom), molecule.bonds)
    }]);
    const selected = selectDocumentObject(marked, molecule.id);
    const cleared = clearSelectedAtomIsotopes(selected, [{ objectId: molecule.id, atomIds: [second.id], bondIds: [] } as never]);
    const after = molecules(cleared)[0]!;
    expect(after.atoms[0]!.isotope).toBe(13);
    expect(after.atoms[1]).not.toHaveProperty("isotope");
  });

  it("returns the same document when nothing selected has an isotope", () => {
    const { plain } = carbon13Benzene();
    const benzene = molecules(plain)[0]!;
    const selected = selectDocumentObject(plain, benzene.id);
    expect(clearSelectedAtomIsotopes(selected)).toBe(selected);
    expect(clearSelectedAtomIsotopesDisabledReason(selected)).toBe("Select an atom with an isotope");
    // An isotope atom that is not selected is left alone too.
    const { document: marked } = carbon13Benzene();
    const unselectedBenzene = selectDocumentObjects(marked, marked.pages[0]!.id, []);
    expect(clearSelectedAtomIsotopes(unselectedBenzene)).toBe(unselectedBenzene);
    const other = loneIsotopeAtom("C", 13, "[13C]").document;
    const unselected = selectDocumentObjects(other, other.pages[0]!.id, []);
    expect(clearSelectedAtomIsotopes(unselected)).toBe(unselected);
  });

  it("clears two selected isotope atoms in one call, as one patch set", () => {
    const first = loneIsotopeAtom("Pr", 141, "[141Pr]");
    const second = createSmilesMolecule(first.document, { x: 400, y: 200 }, {
      atoms: [{ element: "C", isotope: 13, x: 0, y: 0, charge: 0 }], bonds: []
    }, "[13C]");
    const both = applyPatches(first.document, [{ op: "addObject", pageId: first.document.pages[0]!.id, object: second }]);
    const selected = selectDocumentObjects(both, both.pages[0]!.id, [first.molecule.id, second.id]);
    const applyPatchesSpy = vi.mocked(chemCore.applyPatches);
    applyPatchesSpy.mockClear();
    const cleared = clearSelectedAtomIsotopes(selected);
    expect(applyPatchesSpy).toHaveBeenCalledTimes(1);
    expect(applyPatchesSpy.mock.calls[0]![1]).toHaveLength(2);
    expect(molecules(cleared).map(molecule => molecule.atoms[0])).toEqual([
      withoutIsotope(first.molecule.atoms[0]!), withoutIsotope(second.atoms[0]!)
    ]);
    expect(clearSelectedAtomIsotopesStatus(selected)).toBe("Cleared isotopes from 2 atoms");
    // Undo is the one prior document: the original is untouched and still carries both isotopes.
    expect(molecules(selected).map(molecule => molecule.atoms[0]!.isotope)).toEqual([141, 13]);
  });

  it("names what it cleared", () => {
    const { document, molecule } = loneIsotopeAtom("Pr", 141, "[141Pr]");
    expect(clearSelectedAtomIsotopesStatus(selectDocumentObject(document, molecule.id))).toBe("Cleared isotope 141 from Pr");
  });
});
