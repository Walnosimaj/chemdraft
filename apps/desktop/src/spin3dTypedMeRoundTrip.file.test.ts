// A typed one-atom group label "Me" is now stored in the molecule's stored molfile (MoleculeObject.structure,
// the copy a .chemdraft file saves) as its carbon, not as "*" with a stored-structure-lossy warning. That
// changes what a Spin 3D flatten saves, so this proves the whole trip: draw, flatten, save, reopen.
//
// Every molecule is drawn as the app draws it: bonds through the bond tool's functions, labels typed
// through the Text tool's label path (`atomLabelDraft.ts`, `atomLabelEditSession.ts`), wedges through the
// wedge tool's function, each step committed through `normalizeCommittedDocument`. The flatten runs what
// MainWindow's Spin 3D release runs (see spin3dEquivalentLabels.test.ts), including the commit chemistry
// guard. The result is saved with `createNativeSavePayload` and reopened with `openNativeDocument` plus
// the install normalization MainWindow applies (as spin3dOldStoredCopy.file.test.ts does).
//
// Asserted for each case: the live atoms' canonical SMILES before the flatten, after it and after reopen;
// the reopened stored molfile read through RDKit; the typed label text on the canvas after reopen; no
// stored-structure-lossy warning for Me; and the Hill formula of the reopened stored molfile (RDKit) against the live atoms'. The alkene's double bond is made by
// the bond tool (`insertNativeSingleBondMolecule` with a double bond order). The save adds no warning for Me.
import { beforeAll, describe, expect, it } from "vitest";
import { admitParsedDocument, type ChemDraftDocument, type MoleculeObject, type ViewMatrix } from "@chemdraft/chem-core";
import { perceiveDoubleBondStereoFromMolfile, perceiveStereoCentersFromMolfile } from "@chemdraft/ocl-adapter";
import { compositionFromRdkitJson, ensureRdkit, type RdkitJson } from "@chemdraft/rdkit-adapter";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import { stereoPerceptionMolfile } from "@chemdraft/document-workflow-core";
import { createAtomLabelDraftRollback, recordAtomLabelDraftRollback } from "./atomLabelDraft";
import { loadCommitStereoEngine, policyChemistryRefusals, PRESERVE_CHEMISTRY } from "./commitChemistryGuard";
import { atomLabelEditWriteStart, finishedAtomLabelDraft, type AtomLabelEditState } from "./documentWindow/atomLabelEditSession";
import {
  analysisFacingStructure, applyNativeAtomLabelDraft, applyNativeBondDisplayStyleTarget, assertSpin3dDocumentIdentity,
  attachSpin3dModelFromConformer, carryElectronMarksWithMovedAtoms, clearElectronMarksOfNewBondsForCommit,
  committedElectronMarkAtoms, committedNormalForm, createNativeSavePayload, createPhase4Document, flattenSpunMolecule,
  insertNativeSingleBondMolecule, nativeSingleBondToolAtPoint, normalizeCommittedDocument, openNativeDocument,
  selectDocumentObject
} from "./documentWorkflow";
import { quatFromAxisAngle, quatToViewMatrix } from "./interaction/rotation3d";
import { Spin3dStereoReference } from "./interaction/spin3dStereo";

const FLATTEN = 'apply "Flatten Spin 3D"';
const RDKIT_ENGINE = { name: "rdkit" };
const QUAT = quatFromAxisAngle([0, 1, 0], 30 * Math.PI / 180);

beforeAll(async () => {
  installNodeRdkitModuleLoader();
  await ensureRdkit();
  // MainWindow warms the guard's engine at mount; the funnel then reads it synchronously.
  expect(await loadCommitStereoEngine()).toBeDefined();
});

// ---------------------------------------------------------------------------------------------
// Drawing, as the app draws
// ---------------------------------------------------------------------------------------------

function moleculeOf(document: ChemDraftDocument): MoleculeObject {
  return document.pages.flatMap(page => page.objects).find((object): object is MoleculeObject => object.type === "molecule")!;
}

function atomAt(document: ChemDraftDocument, atomId: string) {
  return moleculeOf(document).atoms.find(atom => atom.id === atomId)!;
}

/** The first bond: the bond tool's click on an empty page (atom_001 lower left, atom_002 upper right); `double` is the bond tool set to a double bond. */
function firstBond(order: "single" | "double" = "single"): ChemDraftDocument {
  return normalizeCommittedDocument(insertNativeSingleBondMolecule(createPhase4Document("Typed Me round trip"), { x: 300, y: 300 },
    order === "double" ? { bondOrder: "double" } : {}));
}

/** A bond-tool click on `atomId`: grows one single bond; returns the new atom's id. */
function growFrom(document: ChemDraftDocument, atomId: string): { document: ChemDraftDocument; atomId: string } {
  const selected = selectDocumentObject(document, moleculeOf(document).id);
  const atom = atomAt(selected, atomId);
  const { document: grown, refusal } = nativeSingleBondToolAtPoint(selected, { x: atom.x, y: atom.y });
  expect(refusal).toBeUndefined();
  const known = new Set(moleculeOf(document).atoms.map(a => a.id));
  const added = moleculeOf(grown).atoms.filter(a => !known.has(a.id));
  expect(added).toHaveLength(1);
  return { document: normalizeCommittedDocument(grown), atomId: added[0]!.id };
}

/** MainWindow's label editor (the Text tool on an atom): each key as `updateAtomLabelDraft` writes it, closed as Enter does. */
function typeLabel(document: ChemDraftDocument, atomId: string, text: string): ChemDraftDocument {
  const before = moleculeOf(document);
  const atom = before.atoms.find(a => a.id === atomId)!;
  const state: AtomLabelEditState = {
    objectId: before.id, atomId: atom.id, draftBeforeAtom: atom, draftBeforeMolecule: before,
    draftRollback: createAtomLabelDraftRollback(before),
    beforeAtom: atom, beforeMolecule: before, continuesHotkey: false, cancellation: {}, saveRevision: 0,
    initialElement: atom.element, initialLiteral: atom.labelLiteral === true, initialFormalCharge: atom.formalCharge,
    documentIdentity: 0, historyNavigation: 0, draft: "", selectionBefore: { objectIds: [], nativeParts: [] }
  };
  const present = [...text].reduce((current, _character, index) => {
    state.draft = text.slice(0, index + 1);
    const next = applyNativeAtomLabelDraft(current, { objectId: state.objectId, kind: "atom", atomId: state.atomId, distanceToPointer: 0 },
      state.draft, atomLabelEditWriteStart(current, state));
    recordAtomLabelDraftRollback(state, moleculeOf(current), moleculeOf(next));
    return next;
  }, document);
  const result = finishedAtomLabelDraft(present, state) as ReturnType<typeof finishedAtomLabelDraft> & { refusal?: string };
  expect(result.refusal).toBeUndefined();
  const typed = normalizeCommittedDocument(result.document);
  expect(atomAt(typed, atomId)).toMatchObject({ element: text, formalCharge: 0, labelLiteral: true });
  return typed;
}

/** The wedge tool on a bond (from its stored `fromAtomId`, the narrow end). */
function wedge(document: ChemDraftDocument, bondId: string): ChemDraftDocument {
  const bond = moleculeOf(document).bonds.find(candidate => candidate.id === bondId)!;
  const next = applyNativeBondDisplayStyleTarget(document, { objectId: moleculeOf(document).id, kind: "bond", bondId,
    fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, distanceToPointer: 0 }, "wedge", perceiveStereoCentersFromMolfile);
  expect(next).not.toBe(document);
  return normalizeCommittedDocument(next);
}

function bondBetween(document: ChemDraftDocument, a: string, b: string) {
  return moleculeOf(document).bonds.find(bond =>
    (bond.fromAtomId === a && bond.toAtomId === b) || (bond.fromAtomId === b && bond.toAtomId === a))!;
}

/** Grows a chain of single bonds from `atomId`, one per call. */
function chain(document: ChemDraftDocument, from: string, length: number): { document: ChemDraftDocument; ids: string[] } {
  const ids: string[] = [];
  let current = from;
  for (let i = 0; i < length; i++) {
    const grown = growFrom(document, current);
    document = grown.document;
    current = grown.atomId;
    ids.push(current);
  }
  return { document, ids };
}

// ---------------------------------------------------------------------------------------------
// Flattening, as MainWindow's Spin 3D release does
// ---------------------------------------------------------------------------------------------

/** Document px → a math-frame (y-up) conformer, with depth per atom. */
function conformer(molecule: MoleculeObject, depth: Record<string, number> = {}): number[] {
  return molecule.atoms.flatMap(atom => [atom.x / 20, -atom.y / 20, depth[atom.id] ?? 0]);
}

/** MainWindow's Spin 3D stereo centres: the perception molfile's centres. */
function mainWindowStereoCentres(molecule: MoleculeObject): Set<string> {
  const perAtom = perceiveStereoCentersFromMolfile(stereoPerceptionMolfile(molecule));
  return new Set(molecule.atoms.flatMap((atom, index) => perAtom[index]?.isStereoCenter ? [atom.id] : []));
}

/** The commit funnel's chemistry check for a document a flatten would install (MainWindow `commitChemistryRefusal`). */
function guard(before: ChemDraftDocument, next: ChemDraftDocument): { after: ChemDraftDocument; refusals: string[] } {
  const after = normalizeCommittedDocument(clearElectronMarksOfNewBondsForCommit(before,
    carryElectronMarksWithMovedAtoms(before, next, PRESERVE_CHEMISTRY), PRESERVE_CHEMISTRY));
  const refusals = policyChemistryRefusals(PRESERVE_CHEMISTRY,
    { before, next, after, normalize: committedNormalForm, markAtoms: committedElectronMarkAtoms }, FLATTEN);
  return { after, refusals };
}

async function flatten(document: ChemDraftDocument, depth: Record<string, number> = {}) {
  const source = moleculeOf(document);
  const coords = conformer(source, depth);
  const stereoReference = new Spin3dStereoReference(await ensureRdkit(), source);
  const outcome = flattenSpunMolecule(document, source.id, coords, quatToViewMatrix(QUAT) as ViewMatrix, {
    stereoCenterAtomIds: mainWindowStereoCentres(source),
    perceiveStereo: perceiveStereoCentersFromMolfile,
    perceiveDoubleBondStereo: perceiveDoubleBondStereoFromMolfile,
    stereoReference
  });
  expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
  const next = attachSpin3dModelFromConformer(outcome.document, source.id,
    { coords3d: outcome.depictionCoords3d ?? coords, orientation: QUAT, engine: RDKIT_ENGINE });
  const { after, refusals } = guard(document, next);
  expect(refusals).toEqual([]);
  expect(() => assertSpin3dDocumentIdentity(document, after, stereoReference)).not.toThrow();
  return { outcome, document: after, molecule: moleculeOf(after) };
}

/** File > Open on saved contents, then the install normalization MainWindow applies. */
function reopen(contents: string): { document: ChemDraftDocument; warnings: readonly unknown[] } {
  const opened = openNativeDocument(contents);
  expect(opened.conflict).toBeUndefined();
  expect(opened.document).toBeDefined();
  return {
    document: normalizeCommittedDocument(admitParsedDocument(opened.document!), { preserveElectronMarks: true }),
    warnings: opened.warnings
  };
}

// ---------------------------------------------------------------------------------------------
// Chemistry, compared as canonical SMILES (RDKit)
// ---------------------------------------------------------------------------------------------

async function canonical(structure: string): Promise<string> {
  const mol = (await ensureRdkit()).get_mol(structure, JSON.stringify({ removeHs: false }));
  if (!mol) throw new Error(`RDKit could not read ${structure.slice(0, 40)}`);
  try { return mol.get_smiles!(); } finally { mol.delete(); }
}

/** The live atoms as the app reads them (labels spelled, groups written out). */
async function liveCanonical(molecule: MoleculeObject): Promise<string> {
  return canonical(analysisFacingStructure(molecule).structure);
}

/** The Hill formula RDKit reads from a structure (a molfile or SMILES), through the same composition the analysis reads. */
async function rdkitFormula(structure: string): Promise<string> {
  const mol = (await ensureRdkit()).get_mol(structure, JSON.stringify({ removeHs: false }));
  if (!mol) throw new Error(`RDKit could not read ${structure.slice(0, 40)}`);
  try { return compositionFromRdkitJson(JSON.parse(mol.get_json!()) as RdkitJson).formula; } finally { mol.delete(); }
}

/**
 * The formula of the reopened STORED molfile (the copy the file kept) must equal the formula of the live atoms
 * (their canonical SMILES, read by RDKit), and equal the expected one. Neither flatten nor open recomputes
 * `chemistry`, so comparing that record with itself would prove nothing.
 */
async function expectStoredFormulaMatchesLive(after: MoleculeObject, expectedFormula: string) {
  const live = await rdkitFormula(await liveCanonical(after));
  expect(live).toBe(expectedFormula);
  expect(await rdkitFormula(after.structure)).toBe(live);
}

function molfileSymbols(molfile: string): string[] {
  const lines = molfile.split("\n");
  const count = Number(lines[3]!.slice(0, 3));
  return lines.slice(4, 4 + count).map(line => line.slice(31, 34).trim());
}

function labels(molecule: MoleculeObject): string[] {
  return molecule.atoms.map(atom => atom.element).sort();
}

/**
 * The save's own warnings (`createNativeSavePayload`) for a typed-label molecule. The CDXML codec notes every typed
 * label ("Me", "OH", "CH3") as `cdxml.atom_element_symbol_exported`: an informational note that the label is written
 * as a CDXML label, not a chemistry loss (the .chemdraft file keeps the native document). Anything else, above all a
 * stored-structure-lossy or any other code, is unexpected and fails here.
 */
function expectSaveAddsNoLossWarning(warnings: readonly { code: string; message: string }[]) {
  expect(warnings.filter(warning => warning.code !== "cdxml.atom_element_symbol_exported"), JSON.stringify(warnings)).toEqual([]);
  expect(warnings.filter(warning => warning.code === "stored-structure-lossy")).toEqual([]);
}

/** Flatten, save, reopen; returns what each stage read. */
async function roundTrip(drawn: ChemDraftDocument, depth: Record<string, number> = {}) {
  const before = moleculeOf(drawn);
  const flat = await flatten(drawn, depth);
  const saved = createNativeSavePayload(flat.document);
  const reopened = reopen(saved.contents);
  return {
    before, flat, reopened,
    saveWarnings: saved.warnings,
    after: moleculeOf(reopened.document),
    lossy: flat.outcome.warnings.filter(warning => warning.code === "stored-structure-lossy")
  };
}

// ---------------------------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------------------------

describe("a typed Me survives flatten, save and reopen", () => {
  it("ethane drawn C-C with a typed Me on one end: CC throughout, Me still typed, stored as C", async () => {
    const drawn = typeLabel(firstBond(), "atom_002", "Me");
    const expected = await canonical("CC");
    expect(await liveCanonical(moleculeOf(drawn))).toBe(expected);

    const { before, flat, after, reopened, lossy, saveWarnings } = await roundTrip(drawn);
    expect(lossy).toEqual([]);
    expectSaveAddsNoLossWarning(saveWarnings);
    expect(await liveCanonical(flat.molecule)).toBe(expected);
    expect(molfileSymbols(flat.molecule.structure)).toEqual(["C", "C"]);

    expect(reopened.warnings).toEqual([]);
    expect(await liveCanonical(after)).toBe(expected);
    expect(await canonical(after.structure)).toBe(await liveCanonical(after));
    expect(molfileSymbols(after.structure)).toEqual(["C", "C"]);
    expect(labels(after)).toEqual(["C", "Me"]);
    expect(after.atoms.find(atom => atom.element === "Me")).toMatchObject({ labelLiteral: true });
    expect(before.chemistry?.formula).toBe("C2H6");
    await expectStoredFormulaMatchesLive(after, "C2H6");
  });

  it("the alkene with typed CH3 and Me on one carbon and typed CH3 on the other: CC=C(C)C throughout", async () => {
    // The first bond is the bond tool set to a double bond: the app's own path, with its order check and double-bond display.
    let document = firstBond("double");
    const left = "atom_001", right = "atom_002";
    let grown = growFrom(document, right);
    document = grown.document;
    const rightEnd = grown.atomId;
    const leftEnds: string[] = [];
    for (let i = 0; i < 2; i++) {
      grown = growFrom(document, left);
      document = grown.document;
      leftEnds.push(grown.atomId);
    }
    expect(bondBetween(document, left, right).order).toBe("double");
    document = typeLabel(document, rightEnd, "CH3");
    document = typeLabel(document, leftEnds[0]!, "CH3");
    document = typeLabel(document, leftEnds[1]!, "Me");

    const expected = await canonical("CC=C(C)C");
    expect(await liveCanonical(moleculeOf(document))).toBe(expected);

    const { before, flat, after, reopened, lossy, saveWarnings } = await roundTrip(document, { [rightEnd]: 0.4 });
    expect(lossy).toEqual([]);
    expectSaveAddsNoLossWarning(saveWarnings);
    expect(await liveCanonical(flat.molecule)).toBe(expected);
    expect(await canonical(flat.molecule.structure)).toBe(expected);

    expect(reopened.warnings).toEqual([]);
    expect(await liveCanonical(after)).toBe(expected);
    expect(await canonical(after.structure)).toBe(await liveCanonical(after));
    expect(labels(after)).toEqual(["C", "C", "CH3", "CH3", "Me"]);
    expect(after.atoms.find(atom => atom.element === "Me")).toMatchObject({ labelLiteral: true });
    expect(before.chemistry?.formula).toBe("C5H10");
    await expectStoredFormulaMatchesLive(after, "C5H10");
  });

  it("control: a typed Et on a chain is still stored as \"*\" with the warning, and the live SMILES is unchanged after reopen", async () => {
    const grownChain = chain(firstBond(), "atom_002", 1);
    const drawn = typeLabel(grownChain.document, grownChain.ids[0]!, "Et");
    const expected = await canonical("CCCC"); // C-C plus a typed ethyl: butane
    expect(await liveCanonical(moleculeOf(drawn))).toBe(expected);

    const { before, flat, after, reopened, lossy, saveWarnings } = await roundTrip(drawn);
    // The save adds nothing the flatten did not already say (the Et control's own warning is the flatten's).
    expect(saveWarnings.filter(warning => warning.code === "stored-structure-lossy")).toEqual([]);
    expect(lossy).toHaveLength(1);
    expect(lossy[0]!.message).toMatch(/Et/);
    expect(molfileSymbols(flat.molecule.structure)).toEqual(["C", "C", "*"]);
    expect(await liveCanonical(flat.molecule)).toBe(expected);

    expect(reopened.warnings).toEqual([]);
    expect(molfileSymbols(after.structure)).toEqual(["C", "C", "*"]);
    expect(labels(after)).toEqual(["C", "C", "Et"]);
    expect(await liveCanonical(after)).toBe(expected);
    expect(before.chemistry?.formula).toBe("C4H10");
    // The stored copy writes Et as "*", so its formula differs from the live atoms' by design; the live one is checked.
    expect(await rdkitFormula(await liveCanonical(after))).toBe("C4H10");
  });

  for (const wedged of ["hydroxyl", "me"] as const) {
    it(`typed Me beside a stereocentre (wedge to the ${wedged}): the isomeric SMILES is identical before, after and reopened`, async () => {
      // Butan-2-ol: centre atom_001 carrying a typed Me, a typed OH and the drawn ethyl (atom_002, then C4).
      let document = firstBond();
      const centre = "atom_001";
      const ethyl = chain(document, "atom_002", 1);
      document = ethyl.document;
      const meGrown = growFrom(document, centre);
      const hydroxylGrown = growFrom(meGrown.document, centre);
      document = typeLabel(hydroxylGrown.document, meGrown.atomId, "Me");
      document = typeLabel(document, hydroxylGrown.atomId, "OH");
      const wedgeTarget = wedged === "me" ? meGrown.atomId : hydroxylGrown.atomId;
      const wedgeBond = bondBetween(document, centre, wedgeTarget);
      expect(wedgeBond.fromAtomId).toBe(centre);
      document = wedge(document, wedgeBond.id);
      expect(atomAt(document, meGrown.atomId).element).toBe("Me");

      const drawn = await liveCanonical(moleculeOf(document));
      // A real stereocentre: one hand of butan-2-ol, not the flat SMILES.
      expect([await canonical("C[C@@H](O)CC"), await canonical("C[C@H](O)CC")]).toContain(drawn);

      const { before, flat, after, reopened, lossy, saveWarnings } = await roundTrip(document, { [wedgeTarget]: 0.9 });
      expect(lossy).toEqual([]);
      expectSaveAddsNoLossWarning(saveWarnings);
      expect(await liveCanonical(flat.molecule)).toBe(drawn);

      expect(reopened.warnings).toEqual([]);
      expect(await liveCanonical(after)).toBe(drawn);
      expect(await canonical(after.structure)).toBe(drawn);
      expect(labels(after)).toEqual(["C", "C", "C", "Me", "OH"]);
      expect(before.chemistry?.formula).toBe("C4H10O");
      await expectStoredFormulaMatchesLive(after, "C4H10O");
    });
  }
});
