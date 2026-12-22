// A typed NH3, OH2 or BH3 on a dashed (dative) bond through the whole trip: draw, open in Spin 3D, flatten, save
// the .chemdraft file, reopen it, and flatten again (as spin3dTypedMeRoundTrip.file.test.ts does for a typed Me).
//
// Drawn as the app draws it: bonds by the bond tool, the bond dashed by the bond style command, the label typed
// through the Text tool's path. The conformer is the worker's own embed; the flatten and commit guard are the window's.
//
// What must survive in the file: the drawing's dashed bond with its ends and direction as drawn, every atom, and
// the attached 3D model. What the stored molfile says: both sides with their hydrogens, that one bond left out.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { admitParsedDocument, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { compositionFromRdkitJson, ensureRdkit, resetRdkitForTesting, type RdkitJson } from "@chemdraft/rdkit-adapter";
import {
  applyNativeBondDisplayStyleTarget, createNativeSavePayload, createPhase4Document, insertNativeSingleBondMolecule,
  nativeSingleBondToolAtPoint, normalizeCommittedDocument, openNativeDocument, selectDocumentObject, validSpin3dModelFor
} from "./documentWorkflow";
import { atomAt, canonical, conformerMolfile, embedAsTheWorker, loadEngines, moleculeOf, openRefusals, referenceFor, spinFlatten, typeLabel } from "./spin3dOpenStereoLabels.testkit";

vi.setConfig({ testTimeout: 60_000 });
beforeAll(loadEngines);
afterAll(() => resetRdkitForTesting());

/** A bond-tool click on `atomId`: grows one single bond; returns the new atom's id. */
function growFrom(document: ChemDraftDocument, atomId: string): { document: ChemDraftDocument; atomId: string } {
  const { x, y } = atomAt(document, atomId);
  const known = new Set(moleculeOf(document).atoms.map(atom => atom.id));
  const { document: grown, refusal } = nativeSingleBondToolAtPoint(selectDocumentObject(document, moleculeOf(document).id), { x, y });
  expect(refusal).toBeUndefined();
  const added = moleculeOf(grown).atoms.filter(atom => !known.has(atom.id));
  expect(added).toHaveLength(1);
  return { document: normalizeCommittedDocument(grown), atomId: added[0]!.id };
}

/** CH3-CH=CH-P with `label` on a dashed bond at P, P relabelled `partner`; the bond runs from P, as the tool draws it. */
function drawn(label: string, partner: "C" | "N" | "B"): { document: ChemDraftDocument; partnerId: string; labelId: string } {
  const first = normalizeCommittedDocument(insertNativeSingleBondMolecule(createPhase4Document("Dative round trip"), { x: 300, y: 300 }, { bondOrder: "double" }));
  const partnerAtom = growFrom(first, "atom_001");
  const methyl = growFrom(partnerAtom.document, "atom_002");
  const hook = growFrom(methyl.document, partnerAtom.atomId);
  let document = hook.document;
  const molecule = moleculeOf(document);
  const bond = molecule.bonds.find(candidate => candidate.toAtomId === hook.atomId || candidate.fromAtomId === hook.atomId)!;
  document = normalizeCommittedDocument(applyNativeBondDisplayStyleTarget(document, { objectId: molecule.id, kind: "bond", bondId: bond.id,
    fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, distanceToPointer: 0 }, "dashed"));
  document = { ...document, pages: document.pages.map(page => ({ ...page, objects: page.objects.map(object => object.type !== "molecule" ? object :
    { ...object, atoms: object.atoms.map(atom => atom.id === partnerAtom.atomId ? { ...atom, element: partner } : atom) }) })) } as ChemDraftDocument;
  return { document: typeLabel(normalizeCommittedDocument(document), hook.atomId, label), partnerId: partnerAtom.atomId, labelId: hook.atomId };
}

async function flatten(document: ChemDraftDocument) {
  const source = moleculeOf(document);
  const stereo = await referenceFor(source);
  const conformer = await embedAsTheWorker(conformerMolfile(source), source.atoms.length, 42);
  expect(openRefusals(stereo, conformer)).toEqual([]);
  const { outcome, refusals, flattened } = spinFlatten(document, stereo, conformer.refined);
  expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
  expect(refusals).toEqual([]);
  return { outcome, molecule: flattened!,
    document: { ...document, pages: document.pages.map(page => ({ ...page, objects: page.objects.map(object => object.id === source.id ? flattened! : object) })) } };
}

/** File > Open on saved contents, then the install normalization MainWindow applies. */
function reopen(contents: string) {
  const opened = openNativeDocument(contents);
  expect(opened.conflict).toBeUndefined();
  return { warnings: opened.warnings,
    document: normalizeCommittedDocument(admitParsedDocument(opened.document!), { preserveElectronMarks: true }) };
}

const graphOf = (molecule: MoleculeObject) => ({
  atoms: molecule.atoms.map(({ id, element, formalCharge, labelLiteral, isotope, markRadicals }) => ({ id, element, formalCharge, labelLiteral, isotope, markRadicals })),
  bonds: molecule.bonds.map(bond => [bond.id, bond.order]),
  dashed: molecule.bonds.filter(bond => bond.display?.bondStyle === "dashed").map(bond => [bond.fromAtomId, bond.toAtomId])
});

async function formula(structure: string): Promise<string> {
  const mol = (await ensureRdkit()).get_mol(structure, JSON.stringify({ removeHs: false }))!;
  try { return compositionFromRdkitJson(JSON.parse(mol.get_json!()) as RdkitJson).formula; } finally { mol.delete(); }
}

describe("a dashed bond to a typed label survives flatten, save and reopen", () => {
  // The bond tool draws the (Z) alkene; formulas counted by hand.
  it.each([
    ["NH3", "C", "C/C=C\\C.N", "C4H11N"],
    ["OH2", "B", "B/C=C\\C.O", "C3H9BO"],
    ["BH3", "N", "B.C/C=C\\N", "C3H10BN"]
  ] as const)("%s on %s, drawn by the bond tool", async (label, partner, stored, expectedFormula) => {
    const { document, partnerId, labelId } = drawn(label, partner);
    const before = moleculeOf(document);
    expect(graphOf(before).dashed).toEqual([[partnerId, labelId]]);

    const flat = await flatten(document);
    const partnerName = `${partner}${before.atoms.findIndex(atom => atom.id === partnerId) + 1}`;
    const lossy = flat.outcome.warnings.filter(warning => warning.code === "stored-structure-lossy");
    expect(lossy.map(warning => warning.message)).toEqual([
      `V2000 has no coordination bond type: the dashed bond between "${label}" and ${partnerName} is left out of the stored copy, ` +
      "which lists them as separate fragments so both keep their hydrogens. The drawing keeps the bond."]);

    const reopened = reopen(createNativeSavePayload(flat.document).contents);
    expect(reopened.warnings).toEqual([]);
    const after = moleculeOf(reopened.document);
    expect(graphOf(after)).toEqual(graphOf(before));
    expect(after.structure).toBe(flat.molecule.structure);
    expect(after.structureFormat).toBe("molfile-v2000");
    expect(await canonical(after.structure)).toBe(await canonical(stored));
    expect(await formula(after.structure)).toBe(expectedFormula);
    expect(validSpin3dModelFor(after)).toBeDefined();

    // Reopened, it opens and flattens again: the same graph and the same stored chemistry.
    const again = await flatten(reopened.document);
    expect(graphOf(again.molecule)).toEqual(graphOf(before));
    expect(await canonical(again.molecule.structure)).toBe(await canonical(stored));
  });
});
