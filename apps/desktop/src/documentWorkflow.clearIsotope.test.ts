import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as chemCore from "@chemdraft/chem-core";
import { openChemDraftPayload } from "@chemdraft/cdx-compat";
import {
  applyPatches, createEmptyDocument, type ChemDraftDocument, type MoleculeAtom, type MoleculeObject
} from "@chemdraft/chem-core";
import {
  createSmilesMolecule, moleculeSmiles, nativeSingleBondGraphMetadata, nativeSingleBondGraphSmiles, refreshNativeSingleBondGraph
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

/** A CDXML fragment opened as an import does, so its NumHydrogens become stated hydrogen counts. */
function importedCdxml(fragment: string): MoleculeObject {
  const opened = openChemDraftPayload(`<CDXML><page id="1"><fragment id="2">${fragment}</fragment></page></CDXML>`).document!;
  return opened.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
}

const isotopeNode = (id: string, attributes: string) => `<n id="${id}" ${attributes}/>`;
/** The five-ring of pyrrole (N first) or imidazole (N, C, N, C, C); bonds are aromatic. */
const ring = (nodes: readonly string[]) => nodes.join("") + ["n1", "n2", "n3", "n4", "n5"].map((from, index, all) =>
  `<b id="b${index + 1}" B="${from}" E="${all[(index + 1) % all.length]}" Order="1.5"/>`).join("");

/** Clears the isotope of the atom at `index` and returns the molecule before and after. */
function clearIsotopeAt(molecule: MoleculeObject, index: number) {
  const document = createEmptyDocument();
  const added = applyPatches(document, [{ op: "addObject", pageId: document.pages[0]!.id, object: molecule }]);
  const cleared = clearSelectedAtomIsotopes(selectDocumentObject(added, molecule.id), [
    { objectId: molecule.id, atomIds: [molecule.atoms[index]!.id], bondIds: [] } as never
  ]);
  return { before: molecule, after: molecules(cleared)[0]! };
}

/** The cleared molecule's chemistry is what the same atoms, minus the isotope, derive: nothing else moved. */
function expectChemistryOfStrippedMolecule(before: MoleculeObject, after: MoleculeObject) {
  const expected = nativeSingleBondGraphMetadata(before.atoms.map(withoutIsotope), before.bonds);
  expect(after.chemistry?.formula).toBe(expected.formula);
  expect(after.chemistry?.exactMass).toBe(expected.exactMass);
  expect(after.chemistry?.isotopeLabels ?? []).toEqual([]);
  expect(after.chemistry?.warnings ?? []).toEqual(expected.warnings ?? []);
}

const smilesOf = async (molecule: MoleculeObject) =>
  canonical(await moleculeSmiles(molecule, 0, [], computeStructureIdentifiers));

describe("Clear Isotope keeps an imported hydrogen count", () => {
  it("keeps the stated count of 13CH (no aromatic bond), so hydrogens, formula and SMILES only lose the isotope", async () => {
    // C-[13CH]-O: the file states one hydrogen on the middle carbon, which derives two.
    const molecule = importedCdxml(`${isotopeNode("n1", 'p="0 0"')}${isotopeNode("n2", 'p="14 8" Isotope="13" NumHydrogens="1"')}` +
      `${isotopeNode("n3", 'p="28 0" Element="8"')}<b id="b1" B="n1" E="n2"/><b id="b2" B="n2" E="n3"/>`);
    expect(molecule.atoms[1]).toMatchObject({ isotope: 13, hydrogenCount: 1 });
    expect(molecule.bonds.some(bond => bond.order === "aromatic")).toBe(false);
    const { before, after } = clearIsotopeAt(molecule, 1);
    expect(after.atoms[1]).not.toHaveProperty("isotope");
    expect(after.atoms[1]!.hydrogenCount).toBe(1);
    expect(after.atoms.map(atom => atom.hydrogenCount)).toEqual(before.atoms.map(atom => atom.hydrogenCount));
    expect(after.atoms).toEqual(before.atoms.map(withoutIsotope));
    expect(after.chemistry?.formula).toBe("C2H5O");
    expectChemistryOfStrippedMolecule(before, after);
    expect(await smilesOf(before)).toBe(await canonical("C[13CH]O"));
    expect(await smilesOf(after)).toBe(await canonical("C[CH]O"));
  });

  it("keeps the ring N-H of [15nH] in pyrrole, so formula, tautomer and SMILES only lose the isotope", async () => {
    const molecule = importedCdxml(ring([
      isotopeNode("n1", 'p="100 100" Element="7" Isotope="15" NumHydrogens="1"'), isotopeNode("n2", 'p="120 100"'),
      isotopeNode("n3", 'p="125 120"'), isotopeNode("n4", 'p="110 130"'), isotopeNode("n5", 'p="95 120"')]));
    expect(molecule.atoms[0]).toMatchObject({ element: "N", isotope: 15, hydrogenCount: 1 });
    expect(molecule.bonds.every(bond => bond.order === "aromatic")).toBe(true);
    const { before, after } = clearIsotopeAt(molecule, 0);
    expect(after.atoms[0]).not.toHaveProperty("isotope");
    expect(after.atoms[0]!.hydrogenCount).toBe(1);
    expect(after.atoms.map(atom => atom.hydrogenCount)).toEqual(before.atoms.map(atom => atom.hydrogenCount));
    expect(after.atoms).toEqual(before.atoms.map(withoutIsotope));
    expect(after.chemistry?.formula).toBe("C4H5N");
    expectChemistryOfStrippedMolecule(before, after);
    expect(await smilesOf(before)).toBe(await canonical("c1cc[15nH]c1"));
    expect(await smilesOf(after)).toBe(await canonical("c1cc[nH]c1"));
  });

  it("keeps the [15nH] position in imidazole, so the tautomer does not move", async () => {
    // The file puts the H, and the 15N, on the first ring nitrogen; the other ring N states nothing.
    const molecule = importedCdxml(ring([
      isotopeNode("n1", 'p="100 100" Element="7" Isotope="15" NumHydrogens="1"'), isotopeNode("n2", 'p="120 100"'),
      isotopeNode("n3", 'p="125 120" Element="7"'), isotopeNode("n4", 'p="110 130"'), isotopeNode("n5", 'p="95 120"')]));
    expect(molecule.atoms[0]).toMatchObject({ isotope: 15, hydrogenCount: 1 });
    const { before, after } = clearIsotopeAt(molecule, 0);
    expect(after.atoms.map(atom => atom.hydrogenCount)).toEqual(before.atoms.map(atom => atom.hydrogenCount));
    expect(after.atoms).toEqual(before.atoms.map(withoutIsotope));
    expect(after.chemistry?.formula).toBe("C3H4N2");
    expectChemistryOfStrippedMolecule(before, after);
    expect(await smilesOf(before)).toBe(await canonical("c1c[15nH]cn1"));
    expect(await smilesOf(after)).toBe(await canonical("c1c[nH]cn1"));
  });
});
