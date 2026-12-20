// A file saved by ChemDraft 1.2.4 holds a typed "OH" molecule whose stored molfile (MoleculeObject.structure)
// spells that atom "*". The fixture is that file, read from disk and opened with the app's own File > Open
// reader (`openNativeDocument`, then the install normalization MainWindow applies). It must open with no new
// warning, read CCO, spin and flatten with no refusal and no stored-structure-lossy warning, store the
// atom as O now, and save and reopen still reading CCO.
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { admitParsedDocument, type ChemDraftDocument, type MoleculeObject, type ViewMatrix } from "@chemdraft/chem-core";
import { perceiveDoubleBondStereoFromMolfile, perceiveStereoCentersFromMolfile } from "@chemdraft/ocl-adapter";
import { ensureRdkit } from "@chemdraft/rdkit-adapter";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import {
  analysisFacingStructure, assertSpin3dDocumentIdentity, createNativeSavePayload, flattenSpunMolecule,
  normalizeCommittedDocument, openNativeDocument
} from "./documentWorkflow";
import { quatFromAxisAngle, quatToViewMatrix } from "./interaction/rotation3d";
import { Spin3dStereoReference } from "./interaction/spin3dStereo";

beforeAll(() => installNodeRdkitModuleLoader());

const FIXTURE = new URL("./__fixtures__/typed-oh-flattened-1.2.4.chemdraft", import.meta.url);
const MOLECULE_ID = "ethanol";
const TILTED: ViewMatrix = quatToViewMatrix(quatFromAxisAngle([0, 1, 0], 25 * Math.PI / 180));

/** File > Open: read the contents, open them, install the result as MainWindow's history install does. */
function openFixtureText(contents: string): { document: ChemDraftDocument; warnings: readonly unknown[] } {
  const opened = openNativeDocument(contents);
  expect(opened.conflict).toBeUndefined();
  expect(opened.document).toBeDefined();
  return {
    document: normalizeCommittedDocument(admitParsedDocument(opened.document!), { preserveElectronMarks: true }),
    warnings: opened.warnings
  };
}

function moleculeIn(document: ChemDraftDocument): MoleculeObject {
  return document.pages.flatMap(page => page.objects).find((object): object is MoleculeObject =>
    object.type === "molecule" && object.id === MOLECULE_ID)!;
}

function molfileSymbols(molfile: string): string[] {
  const lines = molfile.split("\n");
  const count = Number(lines[3]!.slice(0, 3));
  return lines.slice(4, 4 + count).map(line => line.slice(31, 34).trim());
}

async function canonical(structure: string): Promise<string> {
  const mol = (await ensureRdkit()).get_mol(structure, JSON.stringify({ removeHs: false }));
  if (!mol) throw new Error("RDKit could not read the structure");
  try { return mol.get_smiles!(); } finally { mol.delete(); }
}

/** The live atoms as the app reads them (what Copy As SMILES copies). */
async function liveCanonical(mol: MoleculeObject): Promise<string> {
  return canonical(analysisFacingStructure(mol).structure);
}

/** The document-px atoms as a math-frame (y-up) conformer, flat. */
function coordsOf(mol: MoleculeObject): number[] {
  return mol.atoms.flatMap(a => [a.x / 20, -a.y / 20, 0]);
}

describe("a typed-OH document saved by 1.2.4, opened from its file", () => {
  it("opens with no warning and the stored copy still spells the typed OH as \"*\"", async () => {
    const { document, warnings } = openFixtureText(readFileSync(FIXTURE, "utf8"));
    expect(warnings).toEqual([]);
    const mol = moleculeIn(document);
    expect(mol.structureFormat).toBe("molfile-v2000");
    expect(mol.atoms.map(a => a.element)).toEqual(["C", "C", "OH"]);
    expect(molfileSymbols(mol.structure)).toEqual(["C", "C", "*"]);
    expect(await liveCanonical(mol)).toBe(await canonical("CCO"));
  });

  it("spins and flattens with no refusal, stores O, and saves and reopens as CCO", async () => {
    const expected = await canonical("CCO");
    const { document } = openFixtureText(readFileSync(FIXTURE, "utf8"));
    const source = moleculeIn(document);

    // Opening Spin 3D on the old copy reads it as unchanged.
    const stereoReference = new Spin3dStereoReference(await ensureRdkit(), source);
    expect(stereoReference.checkIdentity(source)).toBeUndefined();

    const outcome = flattenSpunMolecule(document, MOLECULE_ID, coordsOf(source), TILTED, {
      perceiveStereo: perceiveStereoCentersFromMolfile,
      perceiveDoubleBondStereo: perceiveDoubleBondStereoFromMolfile,
      stereoReference
    });
    expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
    expect(outcome.refusalReasons).toEqual([]);
    expect(outcome.warnings.filter(warning => warning.code === "stored-structure-lossy")).toEqual([]);

    const present = normalizeCommittedDocument(outcome.document);
    expect(() => assertSpin3dDocumentIdentity(document, present, stereoReference)).not.toThrow();
    const flattened = moleculeIn(present);
    expect(flattened.atoms.map(a => a.element)).toEqual(["C", "C", "OH"]);
    expect(molfileSymbols(flattened.structure)).toEqual(["C", "C", "O"]);
    expect(await canonical(flattened.structure)).toBe(expected);
    expect(await liveCanonical(flattened)).toBe(expected);

    // Save with the app's serializer and reopen: still CCO, the record intact.
    const saved = createNativeSavePayload(present);
    const { document: reopened, warnings } = openFixtureText(saved.contents);
    expect(warnings).toEqual([]);
    const again = moleculeIn(reopened);
    expect(again.structure).toBe(flattened.structure);
    expect(again.atoms.map(a => a.element)).toEqual(["C", "C", "OH"]);
    expect(molfileSymbols(again.structure)).toEqual(["C", "C", "O"]);
    expect(await canonical(again.structure)).toBe(expected);
    expect(await liveCanonical(again)).toBe(expected);
  });
});
