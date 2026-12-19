import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyPatches, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { exportDocumentToCdxml, openChemDraftPayload } from "@chemdraft/cdx-compat";
import { nativeSingleBondGraphSmiles } from "@chemdraft/document-workflow-core";
import { resetRdkitForTesting } from "../../../packages/rdkit-adapter/src/conformer";
import { computeStructureIdentifiers } from "../../../packages/rdkit-adapter/src/identifiers";
import { installRealRdkitModuleLoader } from "../../../packages/rdkit-adapter/src/testing";
import { copyAsScopedDocument, createPhase4Document, insertNativeTemplateMolecule } from "./documentWorkflow";

beforeAll(() => installRealRdkitModuleLoader());
afterAll(() => resetRdkitForTesting());

function molecules(document: ChemDraftDocument): MoleculeObject[] {
  return document.pages[0]!.objects.filter((object): object is MoleculeObject => object.type === "molecule");
}

async function canonicalSmiles(document: ChemDraftDocument): Promise<string[]> {
  return Promise.all(molecules(document).map(async molecule => {
    const input = nativeSingleBondGraphSmiles(molecule.atoms, molecule.bonds);
    const identifiers = await computeStructureIdentifiers(input);
    if (!identifiers?.smiles) throw new Error(`RDKit could not canonicalize ${input}`);
    return identifiers.smiles;
  })).then(smiles => smiles.sort());
}

function ringDocument(ringCount: number): ChemDraftDocument {
  let document = createPhase4Document(ringCount === 1 ? "Copy benzene" : "Copy two rings");
  for (let index = 0; index < ringCount; index++) {
    document = insertNativeTemplateMolecule(document, { x: 120 + index * 240, y: 180 }, "benzene");
  }
  return applyPatches(document, [{
    op: "setSelection",
    pageId: document.pages[0]!.id,
    objectIds: molecules(document).map(molecule => molecule.id)
  }]);
}

describe("Copy As CDXML page fitting", () => {
  it.each([1, 2])("copies %s benzene ring(s) on one page without a false page warning", async ringCount => {
    const scoped = copyAsScopedDocument(ringDocument(ringCount));
    const exported = exportDocumentToCdxml(scoped, { embedNativePayload: false });
    expect(exported.warnings.map(warning => warning.code)).not.toContain("cdxml.page_fit_unrepresentable");
    expect(exported.warnings.map(warning => warning.code)).not.toContain("cdxml.page_margins_exceed_page");

    const page = exported.contents.match(/<page\b[^>]*>/)![0];
    const attribute = (name: string) => page.match(new RegExp(`${name}="([^"]*)"`))?.[1];
    expect(Number(attribute("WidthPages") ?? 1)).toBe(1);
    expect(Number(attribute("HeightPages") ?? 1)).toBe(1);
    expect(attribute("BoundingBox")!.split(" ").map(Number).every(Number.isFinite)).toBe(true);

    const reopened = openChemDraftPayload(exported.contents);
    expect(reopened.document).toBeDefined();
    expect(molecules(reopened.document!)).toHaveLength(ringCount);
    expect(molecules(reopened.document!).reduce((count, molecule) => count + molecule.atoms.length, 0)).toBe(ringCount * 6);
    expect(await canonicalSmiles(reopened.document!)).toEqual(await canonicalSmiles(scoped));
  });
});
