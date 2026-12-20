import { beforeAll, describe, expect, it } from "vitest";
import {
  admitParsedDocument,
  applyPatch,
  createEmptyDocument,
  type ChemDraftDocument,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject
} from "@chemdraft/chem-core";
import type { StructureAnalysisResult } from "@chemdraft/chemistry-adapter";
import { moleculeSmiles, nativeSingleBondGraphMetadata } from "@chemdraft/document-workflow-core";
import { createRdkitAdapter } from "@chemdraft/rdkit-adapter/adapter";
import { computeStructureIdentifiers } from "@chemdraft/rdkit-adapter/identifiers";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import {
  IMPLIED_RADICAL_CACHE_NOT_REFRESHED_CODE,
  applyAnalysisToSelectedMolecule,
  applyChargeToolAtNativeAtom,
  chemistryMetadataFromAnalysis,
  createNativeSavePayload,
  createPhase4Document,
  getSelectedMolecule,
  insertNativeSingleBondMolecule,
  normalizeCommittedDocument,
  openNativeDocument,
  reconcileNativeChargeMarks,
  refreshNativeSingleBondGraph,
  validationFacingStructure
} from "./documentWorkflow";
import { computeObjectFingerprint } from "./plugins/selectionSnapshot";

// Validate (Structure > Validate Selected Structure) stores the engine's record on the selected
// molecule through `applyAnalysisToSelectedMolecule`. Its radicals and isotope labels are the drawn
// atoms' (the engine reports neither), so the saved record agrees with the atoms through save and
// reopen; and a record that already states what Validate computes is left exactly as it was.

const L = 30;
const atom = (id: string, element: string, x: number, y: number, extra: Partial<MoleculeAtom> = {}): MoleculeAtom =>
  ({ id, element, x, y, formalCharge: 0, ...extra });
const bond = (id: string, fromAtomId: string, toAtomId: string): MoleculeBond =>
  ({ id, fromAtomId, toAtomId, order: "single" });

/**
 * A drawn molecule, its structure and record derived as every graph edit derives them, added and
 * selected through patches as the app commits it (so it has the patch engine's normal form).
 */
function drawnDocument(atoms: MoleculeAtom[], bonds: MoleculeBond[]): ChemDraftDocument {
  const base: MoleculeObject = {
    id: "mol", type: "molecule", x: 0, y: 0, width: 1, height: 1, rotation: 0, style: {},
    structureFormat: "smiles", structure: "", superatoms: [], rGroups: [], atoms: [], bonds: []
  };
  const molecule = refreshNativeSingleBondGraph(base, atoms, bonds);
  const empty = createEmptyDocument();
  const pageId = empty.pages[0]!.id;
  return applyPatch(empty, { op: "batch", patches: [
    { op: "addObject", pageId, object: molecule },
    { op: "setSelection", pageId, objectIds: [molecule.id] }
  ] });
}

let adapter: ReturnType<typeof createRdkitAdapter>;
beforeAll(async () => {
  await installNodeRdkitModuleLoader();
  adapter = createRdkitAdapter();
});

/** What the Validate command runs: the engine on the live graph, applied when the structure is valid. */
async function validate(document: ChemDraftDocument): Promise<{ analysis: StructureAnalysisResult; validated: ChemDraftDocument }> {
  const analysis = await adapter.analyzeStructure(validationFacingStructure(getSelectedMolecule(document)!));
  expect(analysis.validation.valid).toBe(true);
  return { analysis, validated: applyAnalysisToSelectedMolecule(document, analysis) };
}

/** Save as the app saves (the native payload), then open and commit as File > Open does. */
function saveAndReopen(document: ChemDraftDocument) {
  const opened = openNativeDocument(createNativeSavePayload(document).contents);
  expect(opened.document).toBeDefined();
  const committed = normalizeCommittedDocument(admitParsedDocument(opened.document!), { preserveElectronMarks: true });
  return { warnings: opened.warnings, document: committed };
}

const canonical = (molecule: MoleculeObject) => moleculeSmiles(molecule, 0, [], computeStructureIdentifiers);
const moleculeOf = (document: ChemDraftDocument) =>
  document.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;

/** CD3OD: methanol-d4, each hydrogen a drawn D atom. */
function cd3od(): ChemDraftDocument {
  return drawnDocument([
    atom("c", "C", 0, 0), atom("o", "O", L, 0),
    atom("d1", "D", -L, 0), atom("d2", "D", 0, -L), atom("d3", "D", 0, L), atom("d4", "D", 2 * L, 0)
  ], [bond("b1", "c", "o"), bond("b2", "c", "d1"), bond("b3", "c", "d2"), bond("b4", "c", "d3"), bond("b5", "o", "d4")]);
}

/** CD3OD drawn with isotope labels: hydrogen atoms carrying mass number 2. */
function cd3odAsIsotopeLabels(): ChemDraftDocument {
  return drawnDocument([
    atom("c", "C", 0, 0), atom("o", "O", L, 0),
    atom("d1", "H", -L, 0, { isotope: 2 }), atom("d2", "H", 0, -L, { isotope: 2 }),
    atom("d3", "H", 0, L, { isotope: 2 }), atom("d4", "H", 2 * L, 0, { isotope: 2 })
  ], [bond("b1", "c", "o"), bond("b2", "c", "d1"), bond("b3", "c", "d2"), bond("b4", "c", "d3"), bond("b5", "o", "d4")]);
}

function carbon13Ethane(): ChemDraftDocument {
  return drawnDocument([atom("c1", "C", 0, 0, { isotope: 13 }), atom("c2", "C", L, 0)], [bond("b", "c1", "c2")]);
}

/** The ethyl radical as the app draws it: ethane, then a radical dot placed on one carbon. */
function ethylRadical(): ChemDraftDocument {
  const ethane = insertNativeSingleBondMolecule(createPhase4Document("Ethyl Radical"), { x: 300, y: 300 });
  const id = getSelectedMolecule(ethane)!.id;
  const withRadical = reconcileNativeChargeMarks(applyChargeToolAtNativeAtom(ethane, { kind: "radical-dot" }, {
    objectId: id, kind: "atom", atomId: "atom_002", distanceToPointer: 0
  }));
  // The radical mark is an object of its own; Validate needs the molecule selected.
  return applyPatch(withRadical, { op: "setSelection", pageId: withRadical.pages[0]!.id, objectIds: [id] });
}

/** A lone hydrogen atom: H•, one atom carrying one radical electron (owner decision 2026-11-23). */
function loneHydrogen(): ChemDraftDocument {
  return drawnDocument([atom("h", "H", 0, 0)], []);
}

const cases: Array<{ name: string; draw: () => ChemDraftDocument; smiles: string; formula: string;
  atomCount: number; radicalCount: number; isotopeLabels: string[] }> = [
  { name: "CD3OD (D atoms)", draw: cd3od, smiles: "[2H]OC([2H])([2H])[2H]", formula: "CD4O",
    atomCount: 6, radicalCount: 0, isotopeLabels: ["2H"] },
  { name: "CD3OD (H atoms labelled 2)", draw: cd3odAsIsotopeLabels, smiles: "[2H]OC([2H])([2H])[2H]", formula: "CD4O",
    atomCount: 6, radicalCount: 0, isotopeLabels: ["2H"] },
  { name: "13C-ethane", draw: carbon13Ethane, smiles: "C[13CH3]", formula: "C[13C]H6",
    atomCount: 2, radicalCount: 0, isotopeLabels: ["13C"] },
  { name: "the ethyl radical", draw: ethylRadical, smiles: "[CH2]C", formula: "C2H5",
    atomCount: 2, radicalCount: 1, isotopeLabels: [] },
  { name: "a lone H radical", draw: loneHydrogen, smiles: "[H]", formula: "H",
    atomCount: 1, radicalCount: 1, isotopeLabels: [] }
];

describe("Validate's stored chemistry record", () => {
  for (const testCase of cases) {
    it(`keeps the drawn radicals and isotope labels of ${testCase.name} through save and reopen`, async () => {
      const drawn = testCase.draw();
      const before = getSelectedMolecule(drawn)!;
      expect(await canonical(before)).toBe(testCase.smiles);

      const { analysis, validated } = await validate(drawn);
      // The engine read the same molecule the drawing means.
      expect(analysis.properties.formula).toBe(testCase.formula);
      const record = getSelectedMolecule(validated)!.chemistry!;
      // Radicals and isotope labels are the drawn atoms' (one implementation of those counts).
      const fromAtoms = nativeSingleBondGraphMetadata(before.atoms, before.bonds);
      expect(record.radicalCount).toBe(testCase.radicalCount);
      expect(record.radicalCount).toBe(fromAtoms.radicalCount);
      expect(record.isotopeLabels).toEqual(testCase.isotopeLabels);
      expect(record.isotopeLabels).toEqual(fromAtoms.isotopeLabels);
      // The rest is the engine's.
      expect(record).toMatchObject({ formula: testCase.formula, atomCount: testCase.atomCount,
        totalCharge: analysis.properties.totalCharge, stereochemistry: analysis.properties.stereochemistry });
      expect(record.exactMass).toBeCloseTo(analysis.properties.exactMass!, 5);
      expect(record.averageMass).toBeCloseTo(analysis.properties.averageMass!, 3);
      // The engine's notes about what it did not compute are not stored as facts about the molecule.
      expect(record.warnings.map((warning) => warning.code)).not.toContain("envelope.declined");

      const { warnings, document: reopened } = saveAndReopen(validated);
      const after = moleculeOf(reopened);
      expect(after.chemistry?.radicalCount).toBe(testCase.radicalCount);
      expect(after.chemistry?.isotopeLabels).toEqual(testCase.isotopeLabels);
      expect(after.chemistry?.formula).toBe(testCase.formula);
      // The atoms still carry those isotopes and radicals (a hydrogen labelled 2 reopens spelled D).
      const reopenedAtoms = nativeSingleBondGraphMetadata(after.atoms, after.bonds);
      expect(reopenedAtoms.isotopeLabels).toEqual(testCase.isotopeLabels);
      expect(reopenedAtoms.radicalCount).toBe(testCase.radicalCount);
      expect(after.atoms).toHaveLength(before.atoms.length);
      expect(await canonical(after)).toBe(testCase.smiles);
      expect(warnings.filter((warning) => warning.code === IMPLIED_RADICAL_CACHE_NOT_REFRESHED_CODE)).toEqual([]);
    });
  }

  it("reopens a validated lone H radical with today's record and no not-refreshed warning", async () => {
    const { validated } = await validate(loneHydrogen());
    const record = getSelectedMolecule(validated)!.chemistry;
    const { warnings, document: reopened } = saveAndReopen(validated);
    expect(warnings.map((warning) => warning.code)).not.toContain(IMPLIED_RADICAL_CACHE_NOT_REFRESHED_CODE);
    // The open refresh had nothing to change: the record is as Validate stored it.
    expect(moleculeOf(reopened).chemistry).toEqual(record);
    expect(record).toMatchObject({ formula: "H", radicalCount: 1, atomCount: 1, bondCount: 0, isotopeLabels: [] });
  });

  it("leaves an open plugin report current when the record already states what Validate computes", async () => {
    for (const draw of [carbon13Ethane, cd3od, ethylRadical, loneHydrogen]) {
      const drawn = draw();
      const id = getSelectedMolecule(drawn)!.id;
      const { validated } = await validate(drawn);
      // The report was computed against the molecule as drawn, whose record the engine confirms.
      expect(computeObjectFingerprint(validated, id)).toBe(computeObjectFingerprint(drawn, id));
      expect(getSelectedMolecule(validated)!.chemistry).toEqual(getSelectedMolecule(drawn)!.chemistry);
      // And validating again changes nothing.
      const again = await validate(validated);
      expect(computeObjectFingerprint(again.validated, id)).toBe(computeObjectFingerprint(validated, id));
    }
  });

  it("still goes stale when Validate corrects a record the drawing contradicts", async () => {
    const drawn = carbon13Ethane();
    const molecule = getSelectedMolecule(drawn)!;
    // A record that lost its isotope label (as an earlier Validate stored it).
    const stale = admitParsedDocument({ ...drawn, pages: [{ ...drawn.pages[0]!, objects: [{ ...molecule,
      chemistry: { ...molecule.chemistry!, isotopeLabels: [] } }] }] });
    const { validated } = await validate(stale);
    expect(getSelectedMolecule(validated)!.chemistry?.isotopeLabels).toEqual(["13C"]);
    expect(computeObjectFingerprint(validated, molecule.id)).not.toBe(computeObjectFingerprint(stale, molecule.id));
  });

  it("returns the identical document when the record already states what Validate computes", async () => {
    for (const draw of [carbon13Ethane, cd3od, cd3odAsIsotopeLabels, ethylRadical, loneHydrogen]) {
      const drawn = draw();
      const { validated } = await validate(drawn);
      // No write: the commit records no Undo entry and the document stays saved.
      expect(validated).toBe(drawn);
    }
  });

  it("returns a new document, with the corrected record and the same chemistry, when the record differs", async () => {
    const drawn = carbon13Ethane();
    const molecule = getSelectedMolecule(drawn)!;
    // A record as an earlier Validate stored it: no isotope label, the exact mass at full precision.
    const stale = admitParsedDocument({ ...drawn, pages: [{ ...drawn.pages[0]!, objects: [{ ...molecule,
      chemistry: { ...molecule.chemistry!, isotopeLabels: [], exactMass: molecule.chemistry!.exactMass! + 0.0000004 } }] }] });
    const { validated } = await validate(stale);
    expect(validated).not.toBe(stale);
    const record = getSelectedMolecule(validated)!.chemistry!;
    expect(record).toEqual(molecule.chemistry);
    expect(record.isotopeLabels).toEqual(["13C"]);
    const after = getSelectedMolecule(validated)!;
    expect(after.atoms).toEqual(molecule.atoms);
    expect(await canonical(after)).toBe("C[13CH3]");
    // Validating the corrected record again changes nothing.
    expect((await validate(validated)).validated).toBe(validated);
  });

  it("states no radical count for a molecule with no drawn atoms, and stores no engine notes", () => {
    const analysis: StructureAnalysisResult = {
      input: { format: "smiles", value: "CCO" },
      validation: { valid: true, errors: [], warnings: [] },
      properties: { formula: "C2H6O", averageMass: 46.06900000001, exactMass: 46.041864811, totalCharge: 0,
        atomCount: 3, bondCount: 2, stereochemistry: [] },
      warnings: [{ code: "envelope.declined", severity: "info",
        message: "The IsoSpec engine is not available in this environment, so no isotope envelope was computed." }]
    };
    const record = chemistryMetadataFromAnalysis(analysis);
    expect(record.radicalCount).toBeUndefined();
    expect(record.isotopeLabels).toEqual([]);
    expect(record.warnings).toEqual([]);
    expect(record).toMatchObject({ formula: "C2H6O", averageMass: 46.069, exactMass: 46.04186, atomCount: 3, bondCount: 2 });
  });
});
