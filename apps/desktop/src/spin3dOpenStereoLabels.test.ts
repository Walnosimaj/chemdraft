// R4: Spin 3D refused a typed cis alkene at random. The drawing (saved from the Mac mini as
// __fixtures__/r4-typed-ch3-et-cis-alkene.chemdraft) is a C=C whose left carbon carries a typed "CH3"
// (upper) and a typed "Et" (lower) and whose right carbon carries a typed "CH3"; Copy As SMILES gives
// C/C=C(\C)CC. Opening Spin 3D on it said, for 8 of 20 conformer seeds, "Couldn't open Spin 3D: the
// C1=C2 double bond would change its E geometry in the generated conformer", and Interactive 3D (which
// opens Spin 3D's conformer first) did not open either.
//
// Why: at 5d193436 the conformer molfile wrote every typed label as the dummy "*", so the left alkene
// carbon carried two "*" atoms. RDKit saw two identical ligands there, no E/Z, and ETKDG placed the
// CH3 and the Et either way round; the open-time check reads the drawing with Et written out (it
// outranks CH3), so every embed that happened to swap them was refused. Since a0d10551/a5ff2c88 both
// views send one molfile (`serializeEngine3dMolfile`, the storage spelling a flatten keeps): a typed
// CH3 goes as carbon, a larger group (Et, OMe, Ph) as "*", so the two ligands differ, the drawn E/Z is
// in the molfile, and ETKDG keeps it. Of the 20 seeds below, the 5d193436 molfile was refused for 42 (the
// app's own), 4, 5, 9, 10, 14, 15 and 19.
//
// The second failing file, from Linux (__fixtures__/r4-pasted-et-right-cis-alkene.chemdraft, section (a2)),
// is the same molecule pasted as SMILES and then typed, with Et and CH3 on the RIGHT alkene carbon and its
// first bond running from the left methyl inward. The 5d193436 molfile refused it for 11 of the 20 seeds (42,
// 1–5, 10–14), in Spin 3D and so in Interactive 3D. Section (b2) draws Et and CH3 on either alkene carbon
// with aimed drags (every first bond, every stored direction, three typing orders, cis and trans) and (a3)
// pastes cis and trans R4 in two spellings and types the labels in all six orders: on the 5d193436 molfile
// every one of those 288 drawings was refused for some seeds (2880 of 5760 seed runs), and none is now.
//
// The same class outlived a5ff2c88 wherever two *different* groups both went as "*" (Et beside OMe on an
// alkene carbon, a centre carrying Et, OMe and Ph): the engine molfile now numbers each label's dummy
// apart (`serializeEngine3dMolfile`), section (c2).
//
// Every test here is deterministic: the conformer is the real RDKit ETKDG engine (the vendored
// MinimalLib WASM the worker loads), run as the conformer worker runs it (best of
// SPIN3D_EMBED_CANDIDATES candidates from the seed, OpenChemLib only where RDKit embeds nothing, then
// the Quality refinement), on the exact text the window sends (`spin3dPrefetchMolfile`, which the
// request writes character for character: spin3dOpenStatusLabels.dom.test.tsx), for 20 seeds. Each
// conformer must pass every check the window runs before and while a 3D view is open:
//   - Spin 3D open (`handleEmbedded`): `checkGeometry(embedded)`, else "Couldn't open Spin 3D: …";
//   - Spin 3D refinement (`handleRefined`): `checkGeometry(refined)`, else it keeps the old geometry;
//   - Interactive 3D: Spin 3D's open first, then the session's stereo gate (`checkGeometry(…, true)`,
//     RDKit confirmation forced) on the workspace seed refinement and on the seed the engine embeds.
// One fragment throughout, so `computeSpinFragmentArrangement` leaves the coordinates as embedded.
// Flatten runs what the window's release runs (flattenSpunMolecule with the RDKit reference, the
// persisted model, the commit chemistry guard, assertSpin3dDocumentIdentity) at the overlay's opening
// orientation, and chemistry is compared as RDKit canonical isomeric SMILES of the live atoms.
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import {
  admitParsedDocument, applyPatches, type ChemDraftDocument, type MoleculeAtom, type MoleculeBond, type MoleculeObject, type ViewMatrix
} from "@chemdraft/chem-core";
import {
  ensureOclResources, generate3DConformerProgressive as oclGenerate3DConformerProgressive, perceiveDoubleBondStereoFromMolfile,
  perceiveStereoCentersFromMolfile
} from "@chemdraft/ocl-adapter";
import { elementSymbol, ensureRdkit, generate3DConformerProgressive, hillFormula, type RdkitJson } from "@chemdraft/rdkit-adapter";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import { stereoPerceptionMolfile } from "@chemdraft/document-workflow-core";
import { createAtomLabelDraftRollback, recordAtomLabelDraftRollback } from "./atomLabelDraft";
import { SPIN3D_EMBED_CANDIDATES } from "./chemistry3d/settings";
import { loadCommitStereoEngine, policyChemistryRefusals, PRESERVE_CHEMISTRY } from "./commitChemistryGuard";
import { effectiveRefineForceField } from "./conformerWorkerShared";
import { atomLabelEditWriteStart, finishedAtomLabelDraft, type AtomLabelEditState } from "./documentWindow/atomLabelEditSession";
import {
  aimNativeSingleBondPlacement, analysisFacingStructure, applyNativeAtomLabelDraft, applyNativeMoleculePartDeleteTarget, applyNativeBondDisplayStyleTarget, assertSpin3dDocumentIdentity,
  attachSpin3dModelFromConformer, carryElectronMarksWithMovedAtoms, clearElectronMarksOfNewBondsForCommit,
  committedElectronMarkAtoms, committedNormalForm, createPhase4Document, flattenSpunMolecule, insertNativeSingleBondMolecule,
  insertSmilesMolecule, nativeFreeformSingleBondToolAtPoint, normalizeCommittedDocument, openNativeDocument, selectDocumentObject,
  SMILES_PASTE_RADICAL_OPTIONS
} from "./documentWorkflow";
import { createEngine3dSessionInputFromMolecule, serializeEngine3dMolfile } from "./engine3dSidecar";
import { quatToViewMatrix } from "./interaction/rotation3d";
import { hasSpin3dStereoCandidates, serializeSpin3dStoredMolfile, Spin3dStereoReference } from "./interaction/spin3dStereo";
import { initialViewQuaternion } from "./interaction/spinOverlay";
import { spin3dPrefetchMolfile } from "./MainWindow";
import { conformerOptionsForSpin3d, DEFAULT_SPIN3D_SEED, DEFAULT_SPIN3D_SETTINGS } from "./spin3dSettings";
import { depictSmilesForPaste } from "./smilesListPaste";
import { verifySmilesPaste, verifySmilesPasteInput } from "./smilesPasteIdentity";

const FIXTURE = new URL("./__fixtures__/r4-typed-ch3-et-cis-alkene.chemdraft", import.meta.url);
/** Twenty conformer seeds: the app's own (42) and 1–19. */
const SEEDS = [DEFAULT_SPIN3D_SEED, ...Array.from({ length: 19 }, (_, index) => index + 1)];
const FLATTEN = 'apply "Flatten Spin 3D"';
const RDKIT_ENGINE = { name: "rdkit" };

beforeAll(async () => {
  installNodeRdkitModuleLoader();
  await ensureRdkit();
  await ensureOclResources();
  // MainWindow warms the commit guard's engine at mount; the funnel then reads it synchronously.
  expect(await loadCommitStereoEngine()).toBeDefined();
}, 60_000);

// ---------------------------------------------------------------------------------------------
// Chemistry, compared as canonical SMILES (RDKit)
// ---------------------------------------------------------------------------------------------

async function canonical(structure: string): Promise<string> {
  const mol = (await ensureRdkit()).get_mol(structure, JSON.stringify({ removeHs: false }));
  if (!mol) throw new Error(`RDKit could not read ${structure.slice(0, 40)}`);
  try { return mol.get_smiles!(); } finally { mol.delete(); }
}

/** The live atoms as the app reads them (what Copy As SMILES copies): labels spelled, groups written out. */
async function liveCanonical(molecule: MoleculeObject): Promise<string> {
  return canonical(analysisFacingStructure(molecule).structure);
}

/** Hill formula of the live reading (RDKit's atoms and implicit hydrogens), so no check rests on a SMILES alone. */
async function liveFormula(molecule: MoleculeObject): Promise<string> {
  const mol = (await ensureRdkit()).get_mol(analysisFacingStructure(molecule).structure);
  if (!mol) throw new Error("RDKit could not read the live structure");
  try {
    const json = JSON.parse(mol.get_json!()) as RdkitJson;
    const counts = new Map<string, number>();
    const add = (symbol: string, count: number) => { if (count > 0) counts.set(symbol, (counts.get(symbol) ?? 0) + count); };
    for (const atom of json.molecules.flatMap(entry => entry.atoms)) {
      add(elementSymbol(atom.z ?? json.defaults?.atom?.z ?? 6), 1);
      add("H", atom.impHs ?? json.defaults?.atom?.impHs ?? 0);
    }
    return hillFormula([...counts].map(([symbol, count]) => ({ symbol, count })));
  } finally { mol.delete(); }
}

// ---------------------------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------------------------

function moleculeOf(document: ChemDraftDocument): MoleculeObject {
  return document.pages.flatMap(page => page.objects).find((object): object is MoleculeObject => object.type === "molecule")!;
}

function atomAt(document: ChemDraftDocument, atomId: string) {
  return moleculeOf(document).atoms.find(atom => atom.id === atomId)!;
}

function withMolecule(document: ChemDraftDocument, molecule: MoleculeObject): ChemDraftDocument {
  return { ...document, pages: document.pages.map(page => ({
    ...page, objects: page.objects.map(object => object.id === molecule.id ? molecule : object)
  })) };
}

/** File > Open: the app's reader (`openNativeDocument`), installed as MainWindow's history install does. */
function openFixture(file: URL = FIXTURE): { document: ChemDraftDocument; warnings: readonly unknown[] } {
  const opened = openNativeDocument(readFileSync(file, "utf8"));
  expect(opened.conflict).toBeUndefined();
  expect(opened.document).toBeDefined();
  const document = normalizeCommittedDocument(admitParsedDocument(opened.document!), { preserveElectronMarks: true });
  return { document: selectDocumentObject(document, moleculeOf(document).id), warnings: opened.warnings };
}

/** `document` with the 2D places of atoms `a` and `b` exchanged: the same graph drawn as the other isomer. */
function exchangePlaces(document: ChemDraftDocument, a: string, b: string): ChemDraftDocument {
  const molecule = moleculeOf(document);
  const first = atomAt(document, a), second = atomAt(document, b);
  return applyPatches(document, [{ op: "updateObject", objectId: molecule.id, changes: {
    atoms: molecule.atoms.map(atom => atom.id === a ? { ...atom, x: second.x, y: second.y }
      : atom.id === b ? { ...atom, x: first.x, y: first.y } : atom)
  } }]);
}

// ---------------------------------------------------------------------------------------------
// The conformer engine, as the worker runs it, and the window's open-time checks
// ---------------------------------------------------------------------------------------------

/** The text the window sends the conformer engine for `molecule` (prefetch and request alike). */
function conformerMolfile(molecule: MoleculeObject): string {
  const molfile = spin3dPrefetchMolfile(molecule);
  if (!molfile) throw new Error("the window would not write a conformer molfile for this molecule");
  return molfile;
}

type Conformer = { embedded: Float64Array; refined: Float64Array };
type ConformerEngine = "rdkit-wasm" | "openchemlib";

/**
 * The conformer worker's embed (`embedConformer`: optimize "auto", the request's seed, best of
 * SPIN3D_EMBED_CANDIDATES) on RDKit, and on OpenChemLib when RDKit embeds nothing (the worker's own
 * fallback for a real request), then its default Quality refinement (`effectiveRefineForceField`:
 * MMFF94s on RDKit, MMFF94 on OpenChemLib; the Quality iteration cap), both mapped back to the drawn
 * atoms. `engine` is the engine the worker would have answered with; every caller says which it expects.
 */
async function embedAsTheWorker(molfile: string, atomCount: number, seed: number,
  engine: ConformerEngine = "rdkit-wasm"): Promise<Conformer> {
  const input = { molfile, originalAtomCount: atomCount };
  const options = { optimize: "auto" as const, seed, embedCandidates: SPIN3D_EMBED_CANDIDATES };
  let result = await generate3DConformerProgressive(input, options);
  let answered: ConformerEngine = "rdkit-wasm";
  if (result.embedded.embed.status !== "ok") {
    result = await oclGenerate3DConformerProgressive(input, options);
    answered = "openchemlib";
  }
  const { embedded, refineFromEmbedded } = result;
  expect(embedded.embed.status, `seed ${seed}`).toBe("ok");
  expect(answered, `seed ${seed}`).toBe(engine);
  expect(embedded.engine.name, `seed ${seed}`).toBe(engine);
  expect(refineFromEmbedded, `seed ${seed}`).toBeDefined();
  const quality = conformerOptionsForSpin3d(DEFAULT_SPIN3D_SETTINGS, atomCount);
  expect(quality.optimize).toBe("mmff94s");
  const refined = refineFromEmbedded!(quality.maxMinimiseIterations, { forceField: effectiveRefineForceField(quality, answered) });
  return {
    embedded: Float64Array.from(embedded.mapping.coords3dByOriginalAtom),
    refined: Float64Array.from(refined.mapping.coords3dByOriginalAtom)
  };
}

/** Every check the window runs on a fresh conformer, with the window's own wording; empty when all pass. */
function openRefusals(reference: Spin3dStereoReference, conformer: Conformer): string[] {
  const refusals: string[] = [];
  const spinOpen = reference.checkGeometry(conformer.embedded);
  if (spinOpen) refusals.push(`Couldn't open Spin 3D: ${spinOpen} in the generated conformer.`);
  const spinRefined = reference.checkGeometry(conformer.refined);
  if (spinRefined) refusals.push(`Spin 3D kept the previous geometry because ${spinRefined} during refinement.`);
  // Interactive 3D seeds its session from Spin 3D's conformer; its stereo gate confirms with RDKit.
  const workspaceSeed = reference.checkGeometry(conformer.refined, true);
  if (workspaceSeed) refusals.push(`Interactive 3D: the refined workspace seed was rejected: ${workspaceSeed}`);
  const sessionEmbed = reference.checkGeometry(conformer.embedded, true);
  if (sessionEmbed) refusals.push(`Interactive 3D: the session's first coordinates were rejected: ${sessionEmbed}`);
  return refusals;
}

/** The window's Spin 3D stereo reference for `molecule`, built as `startSpin3d` builds it. */
async function referenceFor(molecule: MoleculeObject): Promise<Spin3dStereoReference> {
  expect(hasSpin3dStereoCandidates(molecule)).toBe(true);
  return new Spin3dStereoReference(await ensureRdkit(), molecule);
}

/** Runs all 20 seeds; returns each refused seed with what the window would say. */
async function refusedSeeds(molecule: MoleculeObject, reference?: Spin3dStereoReference,
  engine: ConformerEngine = "rdkit-wasm"): Promise<string[]> {
  const ref = reference ?? await referenceFor(molecule);
  const molfile = conformerMolfile(molecule);
  const refused: string[] = [];
  for (const seed of SEEDS) {
    const reasons = openRefusals(ref, await embedAsTheWorker(molfile, molecule.atoms.length, seed, engine));
    if (reasons.length) refused.push(`seed ${seed}: ${reasons.join(" | ")}`);
  }
  return refused;
}

// ---------------------------------------------------------------------------------------------
// Flattening, as the window's Spin 3D release does
// ---------------------------------------------------------------------------------------------

/** MainWindow's Spin 3D stereo centres: the perception molfile's centres. */
function mainWindowStereoCentres(molecule: MoleculeObject): Set<string> {
  const perAtom = perceiveStereoCentersFromMolfile(stereoPerceptionMolfile(molecule));
  return new Set(molecule.atoms.flatMap((atom, index) => perAtom[index]?.isStereoCenter ? [atom.id] : []));
}

/** The commit funnel's chemistry check for a document a flatten would install. */
function guard(before: ChemDraftDocument, next: ChemDraftDocument): { after: ChemDraftDocument; refusals: string[] } {
  const after = normalizeCommittedDocument(clearElectronMarksOfNewBondsForCommit(before,
    carryElectronMarksWithMovedAtoms(before, next, PRESERVE_CHEMISTRY), PRESERVE_CHEMISTRY));
  const refusals = policyChemistryRefusals(PRESERVE_CHEMISTRY,
    { before, next, after, normalize: committedNormalForm, markAtoms: committedElectronMarkAtoms }, FLATTEN);
  return { after, refusals };
}

/** A click outside the overlay at its opening orientation (`initialViewQuaternion`). */
function spinFlatten(document: ChemDraftDocument, reference: Spin3dStereoReference, coords: Float64Array, view?: ViewMatrix) {
  const source = moleculeOf(document);
  const quat = initialViewQuaternion(coords);
  const outcome = flattenSpunMolecule(document, source.id, coords, view ?? quatToViewMatrix(quat) as ViewMatrix, {
    stereoCenterAtomIds: mainWindowStereoCentres(source),
    perceiveStereo: perceiveStereoCentersFromMolfile,
    perceiveDoubleBondStereo: perceiveDoubleBondStereoFromMolfile,
    stereoReference: reference
  });
  if (outcome.status !== "committed") return { outcome, refusals: [] as string[] };
  const next = attachSpin3dModelFromConformer(outcome.document, source.id,
    { coords3d: outcome.depictionCoords3d ?? coords, orientation: quat, engine: RDKIT_ENGINE });
  const { after, refusals } = guard(document, next);
  if (refusals.length === 0) expect(() => assertSpin3dDocumentIdentity(document, after, reference)).not.toThrow();
  return { outcome, refusals, flattened: moleculeOf(after) };
}

/** `coords` with the 3D places of atoms `a` and `b` exchanged: the double bond's groups swapped. */
function swapped(molecule: MoleculeObject, coords: Float64Array, a: string, b: string): Float64Array {
  const next = Float64Array.from(coords);
  const i = molecule.atoms.findIndex(atom => atom.id === a), j = molecule.atoms.findIndex(atom => atom.id === b);
  for (let k = 0; k < 3; k++) [next[3 * i + k], next[3 * j + k]] = [coords[3 * j + k]!, coords[3 * i + k]!];
  return next;
}

// ---------------------------------------------------------------------------------------------
// (a) the Mac mini's drawing, opened from its file
// ---------------------------------------------------------------------------------------------

/** The fixture's atoms (`r4-typed-ch3-et-cis-alkene.chemdraft`): the alkene carbons and the three typed labels. */
const R4 = { left: "atom_001", right: "atom_002", rightCh3: "atom_003", leftCh3: "atom_004", et: "atom_005" } as const;
const R4_SMILES = String.raw`C/C=C(\C)CC`;

describe("(a) the R4 drawing opened from its file", () => {
  it("reads C/C=C(\\C)CC, with CH3 upper left, Et lower left and CH3 on the right, as the Mac mini drew it", async () => {
    const { document, warnings } = openFixture();
    expect(warnings).toEqual([]);
    const molecule = moleculeOf(document);
    expect(molecule.atoms.map(atom => [atom.id, atom.element])).toEqual([
      [R4.left, "C"], [R4.right, "C"], [R4.rightCh3, "CH3"], [R4.leftCh3, "CH3"], [R4.et, "Et"]
    ]);
    // Every bond starts at an alkene carbon (drawn outward).
    expect(molecule.bonds.map(bond => [bond.fromAtomId, bond.toAtomId, bond.order])).toEqual([
      [R4.left, R4.right, "double"], [R4.right, R4.rightCh3, "single"], [R4.left, R4.leftCh3, "single"], [R4.left, R4.et, "single"]
    ]);
    expect(atomAt(document, R4.leftCh3).y).toBeLessThan(atomAt(document, R4.et).y);
    expect(await liveCanonical(molecule)).toBe(await canonical(R4_SMILES));
    expect(await liveFormula(molecule)).toBe("C6H12");
  });

  it("the conformer molfile names the two left ligands apart (CH3 as carbon, Et as the dummy), the same text Interactive 3D sends", () => {
    const molecule = moleculeOf(openFixture().document);
    const molfile = conformerMolfile(molecule);
    const lines = molfile.split("\n");
    const symbols = lines.slice(4, 4 + molecule.atoms.length).map(line => line.slice(31, 34).trim());
    expect(symbols).toEqual(["C", "C", "C", "C", "*"]);
    expect(createEngine3dSessionInputFromMolecule(molecule).molfile).toBe(molfile);
  });

  it("Spin 3D and Interactive 3D open on it for all 20 seeds", async () => {
    const molecule = moleculeOf(openFixture().document);
    expect(await refusedSeeds(molecule)).toEqual([]);
  }, 60_000);

  it("a flatten of every seed's conformer (embedded and refined) commits C/C=C(\\C)CC", async () => {
    const { document } = openFixture();
    const source = moleculeOf(document);
    const reference = await referenceFor(source);
    const expected = await canonical(R4_SMILES);
    const molfile = conformerMolfile(source);
    for (const seed of SEEDS) {
      const conformer = await embedAsTheWorker(molfile, source.atoms.length, seed);
      for (const [stage, coords] of [["embedded", conformer.embedded], ["refined", conformer.refined]] as const) {
        const label = `seed ${seed}, ${stage}`;
        const { outcome, refusals, flattened } = spinFlatten(document, reference, coords);
        expect(outcome.status, `${label}: ${outcome.refusalReasons.join("; ")}`).toBe("committed");
        expect(refusals, label).toEqual([]);
        expect(await liveCanonical(flattened!), label).toBe(expected);
        expect(flattened!.atoms.map(atom => [atom.id, atom.element]), label).toEqual(source.atoms.map(atom => [atom.id, atom.element]));
        expect(flattened!.bonds.map(bond => [bond.id, bond.order]), label).toEqual(source.bonds.map(bond => [bond.id, bond.order]));
      }
    }
  }, 120_000);
});

// ---------------------------------------------------------------------------------------------
// Drawing, as the app draws (the bond tool's click and drag, then the Text tool's label path)
// ---------------------------------------------------------------------------------------------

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

type Point = { x: number; y: number };
const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const norm = (v: Point): Point => { const l = Math.hypot(v.x, v.y); return { x: v.x / l, y: v.y / l }; };
const rotate = (v: Point, degrees: number): Point => {
  const r = degrees * Math.PI / 180;
  return { x: v.x * Math.cos(r) - v.y * Math.sin(r), y: v.x * Math.sin(r) + v.y * Math.cos(r) };
};
/** Which side of the directed line a→b point p lies on (page y down): 1 above it, -1 below it. */
const sideOf = (a: Point, b: Point, p: Point): 1 | -1 => {
  const d = sub(b, a), q = sub(p, a);
  return d.x * q.y - d.y * q.x < 0 ? 1 : -1;
};

/** The drawing's bond length (every bond the tool draws has it). */
function bondLength(document: ChemDraftDocument): number {
  const bond = moleculeOf(document).bonds[0]!;
  const d = sub(atomAt(document, bond.fromAtomId), atomAt(document, bond.toAtomId));
  return Math.hypot(d.x, d.y);
}

/** One bond length off `fromAtomId`, `degrees` counter-clockwise on screen from `along` (the page frame is y down). */
function aimFrom(document: ChemDraftDocument, fromAtomId: string, along: Point, degrees: number): Point {
  const from = atomAt(document, fromAtomId);
  const direction = rotate(norm(along), -degrees);
  const length = bondLength(document);
  return { x: from.x + direction.x * length, y: from.y + direction.y * length };
}

/**
 * A bond-tool drag off `fromAtomId` released `degrees` (page frame, counter-clockwise on screen) from
 * the direction `along`, one bond length away: `nativeFreeformSingleBondToolAtPoint`, the release
 * MainWindow's bond drag runs. Returns the new atom.
 */
function dragFrom(document: ChemDraftDocument, fromAtomId: string, along: Point, degrees: number, bondOrder?: "double") {
  const molecule = moleculeOf(document);
  const point = aimFrom(document, fromAtomId, along, degrees);
  const known = new Set(molecule.atoms.map(atom => atom.id));
  const { document: grown, refusal } = nativeFreeformSingleBondToolAtPoint(selectDocumentObject(document, molecule.id), molecule.id,
    fromAtomId, point, { forceCustomLength: false, ...(bondOrder ? { bondOrder } : {}) });
  expect(refusal).toBeUndefined();
  const added = moleculeOf(grown).atoms.filter(atom => !known.has(atom.id));
  expect(added).toHaveLength(1);
  return { document: normalizeCommittedDocument(grown), atomId: added[0]!.id };
}

/** A bond-tool drag off `fromAtomId` released at `point`, as `dragFrom`. Returns the new atom. */
function dragTo(document: ChemDraftDocument, fromAtomId: string, point: Point, bondOrder?: "double") {
  const molecule = moleculeOf(document);
  const known = new Set(molecule.atoms.map(atom => atom.id));
  const { document: grown, refusal } = nativeFreeformSingleBondToolAtPoint(selectDocumentObject(document, molecule.id), molecule.id,
    fromAtomId, point, { forceCustomLength: false, ...(bondOrder ? { bondOrder } : {}) });
  expect(refusal).toBeUndefined();
  const added = moleculeOf(grown).atoms.filter(atom => !known.has(atom.id));
  expect(added).toHaveLength(1);
  return { document: normalizeCommittedDocument(grown), atomId: added[0]!.id };
}

/** The typed labels the variants use, and what each stands for (the live reading writes them out so). */
const LABEL_SMILES = { CH3: "C", Et: "CC", OMe: "OC", Ph: "c1ccccc1", Pr: "CCC" } as const;
type Label = keyof typeof LABEL_SMILES;
/**
 * Which bond the drawing starts from: the C=C itself, or one single bond drawn from its outer end toward its
 * alkene carbon (inward): the partner beside the group, the group, or the lone CH3 on the other alkene carbon.
 */
type Root = "double" | "partner" | "group" | "loneCh3";
/**
 * The order the three labels are typed in: the partner, the group, the lone CH3 ("CH3 first"); the group, the
 * partner, the lone CH3 ("group first"); or the group, the lone CH3, the partner (the Linux R4 file's order).
 */
type Typing = "CH3 first" | "group first" | "group, lone CH3, partner";
type Role = "partner" | "group" | "lone";
interface Variant {
  /** The label whose side decides cis or trans, typed beside `partner` on one alkene carbon. */
  group: Label;
  /** The other label on the group's carbon (CH3 unless given); the other alkene carbon carries a lone typed CH3. */
  partner?: Label;
  /**
   * Which alkene carbon, on screen, carries the group and its partner. Unset: the left one, drawn with the
   * bond tool's click (`drawVariant`). Set: that carbon, drawn with the bond tool's aimed drags (`drawAimedVariant`).
   */
  groupCarbon?: "left" | "right";
  /** The first bond: the C=C itself, or one single bond drawn inward, the rest grown outward off it. */
  root: Root;
  /** Which side of the C=C the group sits on, and the lone CH3 (read from the group's carbon, or left to right when aimed). */
  groupSide: "up" | "down";
  loneSide: "up" | "down";
  typing: Typing;
  /** Stored single bonds reversed afterwards (bit 0 partner, 1 group, 2 lone CH3): see `drawVariant`. */
  reverse?: number;
}

const TYPING_ORDER: Record<Typing, Role[]> = {
  "CH3 first": ["partner", "group", "lone"],
  "group first": ["group", "partner", "lone"],
  "group, lone CH3, partner": ["group", "lone", "partner"]
};

/** Whether the single bond `bit` (0 partner, 1 group, 2 lone CH3) is stored from its typed end to its alkene carbon. */
const inwardBond = (root: Root, reverse: number, bit: number) =>
  (root === (["partner", "group", "loneCh3"] as const)[bit]) !== Boolean(reverse & (1 << bit));

/** The structure a variant draws: written from the lone CH3, the partner on its side (\) or across (/). */
function expectedSmiles({ group, partner = "CH3", groupSide, loneSide }: Variant): string {
  const partnerWithLone = groupSide !== loneSide;
  return `C/C=C(${partnerWithLone ? "\\" : "/"}${LABEL_SMILES[partner]})${LABEL_SMILES[group]}`;
}

function describeVariant(variant: Variant): string {
  const { group, partner = "CH3", groupCarbon, root, groupSide, loneSide, typing, reverse = 0 } = variant;
  const isomer = partner === "CH3" ? (groupSide !== loneSide ? "cis" : "trans")
    : `${partner} ${groupSide !== loneSide ? "with" : "across from"} the lone CH3`;
  const name = (role: Role) => role === "partner" ? `partner ${partner}` : role === "group" ? group : "lone CH3";
  const directions = (["partner", "group", "lone"] as const)
    .map((role, bit) => `${name(role)} ${inwardBond(root, reverse, bit) ? "inward" : "outward"}`).join(", ");
  const firstBond = root === "double" ? "the C=C" : `the ${name(root === "loneCh3" ? "lone" : root)}`;
  const carbon = groupCarbon ? `${group} and ${partner} on the ${groupCarbon} carbon (aimed); ` : "";
  return `${isomer}: ${carbon}${group} ${groupSide}, lone CH3 ${loneSide}; first bond ${firstBond}; ` +
    `${directions}; typed ${TYPING_ORDER[typing].map(name).join(", ")}`;
}

/** The alkene carbons and typed atoms of a drawn variant: the group's carbon, the other carbon, and the three labels. */
interface VariantAtoms { carbon: string; other: string; partner: string; group: string; lone: string }

/**
 * The variant drawn with the bond tool's click and drags, typed with the Text tool. The bond tool's first click
 * on an empty page places atom_001→atom_002; every later bond is a drag off an existing atom, stored from
 * that atom to the new one. So a bond is "inward" (stored from the typed end to the alkene carbon)
 * exactly when the drawing starts from it: `root` names that bond, and the C=C is then dragged off its
 * alkene end. `reverse` additionally stores the named single bonds the other way round, as they would
 * be had each been dragged off its typed end; the tool cannot draw two of them inward in one tree
 * without a lone atom to start from, so this patch stands in for it, and changes no atom or coordinate.
 * Up and down are read along the C=C from the group's carbon.
 */
function drawVariant(variant: Variant) {
  const { root, groupSide, loneSide } = variant;
  const up = (side: "up" | "down") => side === "up" ? 1 : -1;
  // Left-end angles from the C=C direction (L→R): up-left is +120°, down-left −120° (screen, counter-clockwise).
  const leftAngle = (side: "up" | "down") => 120 * up(side);
  const rightAngle = (side: "up" | "down") => 60 * up(side);
  const leftCh3Side = groupSide === "up" ? "down" : "up";
  let document = normalizeCommittedDocument(insertNativeSingleBondMolecule(createPhase4Document("R4 variants"),
    { x: 300, y: 300 }, root === "double" ? { bondOrder: "double" } : {}));
  const first = moleculeOf(document).atoms.map(atom => atom.id) as [string, string];
  let left: string, right: string, leftCh3: string, groupAtom: string, rightCh3: string;
  const grow = (from: string, along: Point, degrees: number, bondOrder?: "double") => {
    const grown = dragFrom(document, from, along, degrees, bondOrder);
    document = grown.document;
    return grown.atomId;
  };
  const point = (atomId: string): Point => atomAt(document, atomId);
  if (root === "double") {
    // atom_001 and atom_002 are the alkene carbons; the left one has the smaller x.
    [left, right] = point(first[0]).x <= point(first[1]).x ? first : [first[1], first[0]];
    const axis = sub(point(right), point(left));
    // Grown in the order the R4 drawing was: the lone CH3, then the two left bonds.
    rightCh3 = grow(right, axis, rightAngle(loneSide));
    leftCh3 = grow(left, axis, leftAngle(leftCh3Side));
    groupAtom = grow(left, axis, leftAngle(groupSide));
  } else if (root === "loneCh3") {
    // atom_001 is the lone CH3, atom_002 the right alkene carbon; the C=C is dragged off it.
    [rightCh3, right] = first;
    const outward = sub(point(rightCh3), point(right));
    // The left carbon goes 120° round from the lone CH3, the way that puts the CH3 on `loneSide` of L→R.
    const turn = [120, -120].find(degrees => sideOf(aimFrom(document, right, outward, degrees), point(right), point(rightCh3)) === up(loneSide))!;
    left = grow(right, outward, turn, "double");
    const axis = sub(point(right), point(left));
    leftCh3 = grow(left, axis, leftAngle(leftCh3Side));
    groupAtom = grow(left, axis, leftAngle(groupSide));
  } else {
    // atom_001 is the partner or the group, atom_002 the left alkene carbon; the C=C is dragged off it.
    const startSide = root === "partner" ? leftCh3Side : groupSide;
    const otherSide = root === "partner" ? groupSide : leftCh3Side;
    const [start, leftCarbon] = first;
    left = leftCarbon;
    const outward = sub(point(start), point(left));
    // The right carbon goes 120° round from the first atom, the way that puts that atom on `startSide` of L→R.
    const turn = [120, -120].find(degrees => sideOf(point(left), aimFrom(document, left, outward, degrees), point(start)) === up(startSide))!;
    right = grow(left, outward, turn, "double");
    const axis = sub(point(right), point(left));
    const other = grow(left, axis, leftAngle(otherSide));
    rightCh3 = grow(right, axis, rightAngle(loneSide));
    [leftCh3, groupAtom] = root === "partner" ? [start, other] : [other, start];
  }
  return finishVariant(document, variant, { carbon: left, other: right, partner: leftCh3, group: groupAtom, lone: rightCh3 }, [left, right]);
}

/**
 * The variant drawn with the bond tool's aimed drags, its group and partner on the left or the right alkene
 * carbon (`groupCarbon`), typed with the Text tool. The first bond is a drag on an empty page: pressed at
 * its first atom (`insertNativeSingleBondMolecule`) and released toward its second
 * (`aimNativeSingleBondPlacement`, MainWindow's placement drag), stored from the press to the release.
 * Every later bond is a bond-tool drag off an existing atom released at its place. A C=C that starts the
 * drawing is dragged from the left carbon to the right one, so the group's carbon is atom_001 when it is on
 * the left and atom_002 when it is on the right (the Linux R4 file's order). Up and down are read along the
 * C=C from left to right on screen.
 */
function drawAimedVariant(variant: Variant) {
  const { root, groupSide, loneSide, groupCarbon = "left" } = variant;
  const length = bondLength(normalizeCommittedDocument(insertNativeSingleBondMolecule(createPhase4Document("R4 variants"), { x: 300, y: 300 })));
  const left = { x: 300, y: 300 }, right = { x: 300 + length, y: 300 };
  const [carbonAt, otherAt] = groupCarbon === "left" ? [left, right] : [right, left];
  const up = (side: "up" | "down") => side === "up" ? 1 : -1;
  // One bond length off the carbon at `at`, 120° from its C=C, on `side` of the C=C read left to right.
  const placeOff = (at: Point, across: Point, side: "up" | "down"): Point => {
    const outward = norm(sub(at, across));
    return [60, -60].map(degrees => rotate(outward, degrees)).map(d => ({ x: at.x + d.x * length, y: at.y + d.y * length }))
      .find(spot => sideOf(left, right, spot) === up(side))!;
  };
  const place = {
    partner: placeOff(carbonAt, otherAt, groupSide === "up" ? "down" : "up"),
    group: placeOff(carbonAt, otherAt, groupSide),
    lone: placeOff(otherAt, carbonAt, loneSide)
  };
  const [pressAt, releaseAt] = root === "double" ? [left, right]
    : root === "loneCh3" ? [place.lone, otherAt] : [place[root], carbonAt];
  let document = insertNativeSingleBondMolecule(createPhase4Document("R4 variants"), pressAt, root === "double" ? { bondOrder: "double" } : {});
  document = normalizeCommittedDocument(aimNativeSingleBondPlacement(document, moleculeOf(document).id, pressAt, releaseAt, false));
  const [pressed, released] = moleculeOf(document).atoms.map(atom => atom.id) as [string, string];
  const at = (atomId: string, spot: Point) => {
    const atom = atomAt(document, atomId);
    expect(Math.hypot(atom.x - spot.x, atom.y - spot.y), `${atomId} lands where it was aimed`).toBeLessThan(1e-6);
    return atomId;
  };
  at(pressed, pressAt);
  at(released, releaseAt);
  const growTo = (from: string, spot: Point, bondOrder?: "double") => {
    const grown = dragTo(document, from, spot, bondOrder);
    document = grown.document;
    return at(grown.atomId, spot);
  };
  let atoms: VariantAtoms;
  if (root === "double") {
    const [carbon, other] = groupCarbon === "left" ? [pressed, released] : [released, pressed];
    // As `drawVariant`: the lone CH3 first, then the partner and the group.
    const lone = growTo(other, place.lone);
    atoms = { carbon, other, lone, partner: growTo(carbon, place.partner), group: growTo(carbon, place.group) };
  } else if (root === "loneCh3") {
    const carbon = growTo(released, carbonAt, "double");
    atoms = { carbon, other: released, lone: pressed, partner: growTo(carbon, place.partner), group: growTo(carbon, place.group) };
  } else {
    const other = growTo(released, otherAt, "double");
    const second = growTo(released, root === "partner" ? place.group : place.partner);
    atoms = { carbon: released, other, lone: growTo(other, place.lone),
      partner: root === "partner" ? pressed : second, group: root === "partner" ? second : pressed };
  }
  // The group's carbon is on the side of the screen the variant asked for.
  expect(atomAt(document, atoms.carbon).x < atomAt(document, atoms.other).x, describeVariant(variant)).toBe(groupCarbon === "left");
  return finishVariant(document, variant, atoms, groupCarbon === "left" ? [atoms.carbon, atoms.other] : [atoms.other, atoms.carbon]);
}

/** Checks the geometry along `line`, types the labels in the variant's order, reverses the named bonds, and checks every stored direction. */
function finishVariant(drawn: ChemDraftDocument, variant: Variant, atoms: VariantAtoms, line: [string, string]) {
  const { group, partner = "CH3", root, groupSide, loneSide, typing, reverse = 0 } = variant;
  let document = drawn;
  const up = (side: "up" | "down") => side === "up" ? 1 : -1;
  const point = (atomId: string): Point => atomAt(document, atomId);
  const side = (atomId: string) => sideOf(point(line[0]), point(line[1]), point(atomId));
  // The geometry is the variant asked for.
  expect(side(atoms.group), describeVariant(variant)).toBe(up(groupSide));
  expect(side(atoms.partner), describeVariant(variant)).toBe(-up(groupSide));
  expect(side(atoms.lone), describeVariant(variant)).toBe(up(loneSide));
  const text: Record<Role, string> = { partner, group, lone: "CH3" };
  for (const role of TYPING_ORDER[typing]) document = typeLabel(document, atoms[role], text[role]);
  const singles = [atoms.partner, atoms.group, atoms.lone];
  if (reverse) {
    const flip = singles.filter((_, bit) => reverse & (1 << bit));
    const molecule = moleculeOf(document);
    document = normalizeCommittedDocument(applyPatches(document, [{ op: "updateObject", objectId: molecule.id, changes: {
      bonds: molecule.bonds.map(bond => bond.order === "single" && (flip.includes(bond.fromAtomId) || flip.includes(bond.toAtomId))
        ? { ...bond, fromAtomId: bond.toAtomId, toAtomId: bond.fromAtomId } : bond)
    } }]));
  }
  document = selectDocumentObject(document, moleculeOf(document).id);
  // Every single bond is stored in the direction the variant says.
  const molecule = moleculeOf(document);
  for (const [bit, end] of singles.entries()) {
    const carbon = bit === 2 ? atoms.other : atoms.carbon;
    const bond = molecule.bonds.find(b => (b.fromAtomId === end && b.toAtomId === carbon) || (b.fromAtomId === carbon && b.toAtomId === end))!;
    expect(bond.fromAtomId, describeVariant(variant)).toBe(inwardBond(root, reverse, bit) ? end : carbon);
  }
  return { document, ...atoms };
}

function variants(groups: Label[], roots: Root[], reverses: number[], partner: Label = "CH3",
  { groupCarbons = [undefined], typings = ["CH3 first", "group first"] }:
    { groupCarbons?: (Variant["groupCarbon"])[]; typings?: Typing[] } = {}): Variant[] {
  const out: Variant[] = [];
  for (const groupCarbon of groupCarbons) for (const group of groups) for (const root of roots) for (const reverse of reverses) {
    if (root !== "double" && reverse !== 0) continue;
    for (const groupSide of ["up", "down"] as const) for (const loneSide of ["up", "down"] as const) {
      for (const typing of typings) {
        out.push({ group, ...(partner === "CH3" ? {} : { partner }), ...(groupCarbon ? { groupCarbon } : {}),
          root, groupSide, loneSide, typing, reverse });
      }
    }
  }
  return out;
}

/** Both views open on `document` for every seed and the app's own seed flattens to `smiles`, the same atoms kept. */
async function expectDrawingOpensForEverySeed(document: ChemDraftDocument, smiles: string, label: string) {
  const molecule = moleculeOf(document);
  const expected = await canonical(smiles);
  expect(await liveCanonical(molecule), label).toBe(expected);
  const reference = await referenceFor(molecule);
  expect([...reference.specifiedDoubleBondIds], label).toHaveLength(1);
  expect(await refusedSeeds(molecule, reference), label).toEqual([]);
  // The app's own seed, flattened: the drawn isomer, the same atoms and bonds.
  const conformer = await embedAsTheWorker(conformerMolfile(molecule), molecule.atoms.length, DEFAULT_SPIN3D_SEED);
  const { outcome, refusals, flattened } = spinFlatten(document, reference, conformer.refined);
  expect(outcome.status, `${label}: ${outcome.refusalReasons.join("; ")}`).toBe("committed");
  expect(refusals, label).toEqual([]);
  expect(await liveCanonical(flattened!), label).toBe(expected);
  expect(flattened!.atoms.map(atom => [atom.id, atom.element]), label).toEqual(molecule.atoms.map(atom => [atom.id, atom.element]));
  expect(flattened!.bonds.map(bond => [bond.id, bond.order]), label).toEqual(molecule.bonds.map(bond => [bond.id, bond.order]));
}

async function expectOpensForEverySeed(variant: Variant) {
  const drawing = variant.groupCarbon ? drawAimedVariant(variant) : drawVariant(variant);
  await expectDrawingOpensForEverySeed(drawing.document, expectedSmiles(variant), describeVariant(variant));
}

// ---------------------------------------------------------------------------------------------
// (b) the same molecule drawn every way round
// ---------------------------------------------------------------------------------------------

describe("(b) CH3 and Et on one alkene carbon, CH3 on the other, drawn every way: both views open for all 20 seeds", () => {
  it.each(variants(["Et"], ["double", "partner", "group", "loneCh3"], [0]).map(variant => [describeVariant(variant), variant] as const))(
    "%s", async (_name, variant) => expectOpensForEverySeed(variant), 60_000);

  it.each(variants(["Et"], ["double"], [1, 2, 3, 4, 5, 6, 7]).map(variant => [describeVariant(variant), variant] as const))(
    "%s", async (_name, variant) => expectOpensForEverySeed(variant), 60_000);
});

// The Linux R4 file put Et and a CH3 on the RIGHT alkene carbon, the lone CH3 on the left. The click-drawn
// table above always has them on the left; these draw them on either carbon with aimed drags, every first
// bond and stored direction, all three typing orders, cis and trans.
describe("(b2) CH3 and Et on the left or the right alkene carbon, drawn with aimed drags: both views open for all 20 seeds", () => {
  const either = { groupCarbons: ["left", "right"] as const, typings: Object.keys(TYPING_ORDER) as Typing[] };
  it.each(variants(["Et"], ["double", "partner", "group", "loneCh3"], [0], "CH3", { ...either, groupCarbons: [...either.groupCarbons] })
    .map(variant => [describeVariant(variant), variant] as const))("%s", async (_name, variant) => expectOpensForEverySeed(variant), 60_000);

  it.each(variants(["Et"], ["double"], [1, 2, 3, 4, 5, 6, 7], "CH3", { ...either, groupCarbons: [...either.groupCarbons] })
    .map(variant => [describeVariant(variant), variant] as const))("%s", async (_name, variant) => expectOpensForEverySeed(variant), 60_000);
});

// ---------------------------------------------------------------------------------------------
// (a2) the Linux R4 file: pasted, then typed, Et and CH3 on the RIGHT alkene carbon
// ---------------------------------------------------------------------------------------------

// The second failing file (__fixtures__/r4-pasted-et-right-cis-alkene.chemdraft, from Linux): C/C=C(\C)CC
// pasted as SMILES, then Et typed on the right alkene carbon's CH2 (upper), CH3 on the left methyl and CH3
// on the right methyl (lower). Its bond b0 runs from the left methyl to its alkene carbon (inward), and the
// carbon carrying Et is the second alkene atom: the mirror of the Mac mini's file in both respects.

const LINUX_FIXTURE = new URL("./__fixtures__/r4-pasted-et-right-cis-alkene.chemdraft", import.meta.url);
/** The Linux file's atoms: the lone CH3 and its alkene carbon on the left, the alkene carbon carrying CH3 and Et on the right. */
const LINUX = { lone: "a0", other: "a1", carbon: "a2", partner: "a3", et: "a4" } as const;

/** Every seed's conformer, embedded and refined, flattened as the window's release does: `smiles`, the same atoms and bonds. */
async function expectEverySeedFlattens(document: ChemDraftDocument, smiles: string) {
  const source = moleculeOf(document);
  const reference = await referenceFor(source);
  const expected = await canonical(smiles);
  const molfile = conformerMolfile(source);
  for (const seed of SEEDS) {
    const conformer = await embedAsTheWorker(molfile, source.atoms.length, seed);
    for (const [stage, coords] of [["embedded", conformer.embedded], ["refined", conformer.refined]] as const) {
      const label = `seed ${seed}, ${stage}`;
      const { outcome, refusals, flattened } = spinFlatten(document, reference, coords);
      expect(outcome.status, `${label}: ${outcome.refusalReasons.join("; ")}`).toBe("committed");
      expect(refusals, label).toEqual([]);
      expect(await liveCanonical(flattened!), label).toBe(expected);
      expect(await liveFormula(flattened!), label).toBe(await liveFormula(source));
      expect(flattened!.atoms.map(atom => [atom.id, atom.element]), label).toEqual(source.atoms.map(atom => [atom.id, atom.element]));
      expect(flattened!.bonds.map(bond => [bond.id, bond.fromAtomId, bond.toAtomId, bond.order]), label)
        .toEqual(source.bonds.map(bond => [bond.id, bond.fromAtomId, bond.toAtomId, bond.order]));
    }
  }
}

describe("(a2) the Linux R4 drawing opened from its file", () => {
  it("reads C/C=C(\\C)CC: the lone CH3 lower left, Et upper right, CH3 lower right; b0 runs from the lone CH3 to its carbon", async () => {
    const { document, warnings } = openFixture(LINUX_FIXTURE);
    expect(warnings).toEqual([]);
    const molecule = moleculeOf(document);
    expect(molecule.atoms.map(atom => [atom.id, atom.element])).toEqual([
      [LINUX.lone, "CH3"], [LINUX.other, "C"], [LINUX.carbon, "C"], [LINUX.partner, "CH3"], [LINUX.et, "Et"]
    ]);
    expect(molecule.bonds.map(bond => [bond.id, bond.fromAtomId, bond.toAtomId, bond.order])).toEqual([
      ["b0", LINUX.lone, LINUX.other, "single"], ["b1", LINUX.other, LINUX.carbon, "double"],
      ["b2", LINUX.carbon, LINUX.partner, "single"], ["b3", LINUX.carbon, LINUX.et, "single"]
    ]);
    const at = (atomId: string) => atomAt(document, atomId);
    expect(at(LINUX.other).x).toBeLessThan(at(LINUX.carbon).x);
    expect(sideOf(at(LINUX.other), at(LINUX.carbon), at(LINUX.et))).toBe(1);
    expect(sideOf(at(LINUX.other), at(LINUX.carbon), at(LINUX.partner))).toBe(-1);
    expect(sideOf(at(LINUX.other), at(LINUX.carbon), at(LINUX.lone))).toBe(-1);
    expect(await liveCanonical(molecule)).toBe(await canonical(R4_SMILES));
    expect(await liveFormula(molecule)).toBe("C6H12");
    // The paste's record, pinned as the Mac mini file's is in (e): the bond tool's record carries no E/Z either.
    expect(molecule.structure).toBe("[CH3]C=C([CH3])CC");
    expect(molecule.compatibility?.unknown).toEqual({ smiles: R4_SMILES });
  });

  it("the conformer molfile names the right carbon's ligands apart (CH3 as carbon, Et as the dummy), the same text Interactive 3D sends", () => {
    const molecule = moleculeOf(openFixture(LINUX_FIXTURE).document);
    const molfile = conformerMolfile(molecule);
    const symbols = molfile.split("\n").slice(4, 4 + molecule.atoms.length).map(line => line.slice(31, 34).trim());
    expect(symbols).toEqual(["C", "C", "C", "C", "*"]);
    expect(createEngine3dSessionInputFromMolecule(molecule).molfile).toBe(molfile);
  });

  it("Spin 3D and Interactive 3D open on it for all 20 seeds", async () => {
    expect(await refusedSeeds(moleculeOf(openFixture(LINUX_FIXTURE).document))).toEqual([]);
  }, 60_000);

  it("a flatten of every seed's conformer (embedded and refined) commits C/C=C(\\C)CC", async () => {
    await expectEverySeedFlattens(openFixture(LINUX_FIXTURE).document, R4_SMILES);
  }, 120_000);

  it("the same conformers with the right carbon's CH3 and Et swapped are refused by both views, every seed", async () => {
    const source = moleculeOf(openFixture(LINUX_FIXTURE).document);
    const reference = await referenceFor(source);
    const molfile = conformerMolfile(source);
    for (const seed of SEEDS) {
      const conformer = await embedAsTheWorker(molfile, source.atoms.length, seed);
      const change = /^the C2=C3 double bond would change its [EZ] geometry$/;
      expect(reference.checkGeometry(swapped(source, conformer.embedded, LINUX.partner, LINUX.et)), `seed ${seed}`).toMatch(change);
      expect(reference.checkGeometry(swapped(source, conformer.refined, LINUX.partner, LINUX.et)), `seed ${seed}`).toMatch(change);
      expect(reference.checkGeometry(swapped(source, conformer.embedded, LINUX.partner, LINUX.et), true), `seed ${seed}`).toMatch(change);
    }
  }, 60_000);

  it("is the aimed drawing of the same variant: the lone CH3 drawn first, Et and CH3 on the right carbon, typed Et, lone CH3, CH3", () => {
    const file = moleculeOf(openFixture(LINUX_FIXTURE).document);
    const drawn = drawAimedVariant({ group: "Et", groupCarbon: "right", root: "loneCh3", groupSide: "up", loneSide: "down",
      typing: "group, lone CH3, partner" });
    const molecule = moleculeOf(drawn.document);
    const order = [drawn.lone, drawn.other, drawn.carbon, drawn.partner, drawn.group];
    expect(molecule.atoms.map(atom => atom.id)).toEqual(order);
    const fileIds = new Map(file.atoms.map((atom, index) => [atom.id, order[index]!]));
    expect(molecule.atoms.map(atom => atom.element)).toEqual(file.atoms.map(atom => atom.element));
    expect(molecule.bonds.map(bond => [bond.fromAtomId, bond.toAtomId, bond.order]))
      .toEqual(file.bonds.map(bond => [fileIds.get(bond.fromAtomId), fileIds.get(bond.toAtomId), bond.order]));
    // The same shape, wherever on the page it was drawn (the paste's layout is within 0.001 px of the tool's 22 px bonds).
    const offset = (atoms: readonly MoleculeAtom[]) => atoms.map(atom => [atom.x - atoms[0]!.x, atom.y - atoms[0]!.y]);
    offset(molecule.atoms).forEach(([x, y], index) => {
      expect(x).toBeCloseTo(offset(file.atoms)[index]![0]!, 2);
      expect(y).toBeCloseTo(offset(file.atoms)[index]![1]!, 2);
    });
  });
});

// ---------------------------------------------------------------------------------------------
// (a3) paste, then type: the path both R4 files were made by on Linux
// ---------------------------------------------------------------------------------------------

/**
 * Edit > Paste of SMILES text, as MainWindow's single paste draws it (`renderPastedSmiles`): the input checked
 * (`verifySmilesPasteInput`), depicted (`depictSmilesForPaste`), the depiction verified against the SMILES
 * (`verifySmilesPaste`), then inserted with the desktop paste options, and normalized as the commit is.
 */
async function pasteSmiles(smiles: string): Promise<ChemDraftDocument> {
  const document = createPhase4Document("Paste");
  const centre = { x: 300, y: 300 };
  await verifySmilesPasteInput(smiles);
  const parsed = await depictSmilesForPaste(smiles, { radicals: "verified" }, { document, centre, reservedObjectIds: new Set<string>() });
  expect(parsed, smiles).toBeDefined();
  await verifySmilesPaste(parsed!.depiction, smiles);
  const page = document.pages[0]!.id;
  const pasted = parsed!.molecule
    ? applyPatches(document, [{ op: "addObject", pageId: page, object: parsed!.molecule },
      { op: "setSelection", pageId: page, objectIds: [parsed!.molecule.id] }])
    : insertSmilesMolecule(document, centre, parsed!.depiction, smiles, SMILES_PASTE_RADICAL_OPTIONS);
  const result = normalizeCommittedDocument(pasted);
  expect(await liveCanonical(moleculeOf(result)), smiles).toBe(await canonical(smiles));
  return result;
}

/**
 * The pasted 3-methylpent-2-ene with its labels typed: the ethyl's end carbon deleted (the Delete key on that
 * atom), then, in `order`, Et typed over the ethyl's CH2, CH3 over the methyl beside it ("partner") and CH3
 * over the methyl on the other alkene carbon ("lone"). The atoms are found from the pasted graph, whatever
 * order the SMILES writes them in.
 */
async function pasteAndType(smiles: string, order: readonly Role[]) {
  let document = await pasteSmiles(smiles);
  const pasted = moleculeOf(document);
  const neighbours = (atomId: string) => pasted.bonds.flatMap(bond =>
    bond.fromAtomId === atomId ? [bond.toAtomId] : bond.toAtomId === atomId ? [bond.fromAtomId] : []);
  const alkene = pasted.bonds.find(bond => bond.order === "double")!;
  const [carbon, other] = neighbours(alkene.fromAtomId).length === 3
    ? [alkene.fromAtomId, alkene.toAtomId] : [alkene.toAtomId, alkene.fromAtomId];
  const branches = neighbours(carbon).filter(id => id !== other);
  const ch2 = branches.find(id => neighbours(id).length === 2)!;
  const partner = branches.find(id => id !== ch2)!;
  const end = neighbours(ch2).find(id => id !== carbon)!;
  const lone = neighbours(other).find(id => id !== carbon)!;
  expect([carbon, other, ch2, partner, end, lone].every(Boolean), smiles).toBe(true);
  document = normalizeCommittedDocument(applyNativeMoleculePartDeleteTarget(document, { objectId: pasted.id, kind: "atom", atomId: end }));
  expect(moleculeOf(document).atoms.map(atom => atom.id)).toEqual(pasted.atoms.filter(atom => atom.id !== end).map(atom => atom.id));
  const roles: Record<Role, [string, string]> = { group: [ch2, "Et"], partner: [partner, "CH3"], lone: [lone, "CH3"] };
  for (const role of order) document = typeLabel(document, ...roles[role]);
  document = selectDocumentObject(document, moleculeOf(document).id);
  const at = (atomId: string) => atomAt(document, atomId);
  return { document, carbon, other, ch2, partner, lone, groupCarbon: at(carbon).x > at(other).x ? "right" as const : "left" as const };
}

/** Every order the three labels can be typed in. */
const ALL_TYPING_ORDERS: Role[][] = [
  ["group", "lone", "partner"], ["group", "partner", "lone"], ["partner", "group", "lone"],
  ["partner", "lone", "group"], ["lone", "group", "partner"], ["lone", "partner", "group"]
];

describe("(a3) R4 pasted as SMILES, then Et and CH3 typed over its atoms: both views open for all 20 seeds", () => {
  it("C/C=C(\\C)CC pasted, the ethyl's end deleted, Et, CH3, CH3 typed: the Linux file's atoms, bonds and shape", async () => {
    const file = moleculeOf(openFixture(LINUX_FIXTURE).document);
    const { document } = await pasteAndType(R4_SMILES, ["group", "lone", "partner"]);
    const molecule = moleculeOf(document);
    expect(molecule.atoms.map(atom => [atom.id, atom.element])).toEqual(file.atoms.map(atom => [atom.id, atom.element]));
    expect(molecule.bonds.map(bond => [bond.id, bond.fromAtomId, bond.toAtomId, bond.order]))
      .toEqual(file.bonds.map(bond => [bond.id, bond.fromAtomId, bond.toAtomId, bond.order]));
    const offset = (atoms: readonly MoleculeAtom[]) => atoms.map(atom => [atom.x - atoms[0]!.x, atom.y - atoms[0]!.y]);
    offset(molecule.atoms).forEach(([x, y], index) => {
      expect(x).toBeCloseTo(offset(file.atoms)[index]![0]!, 3);
      expect(y).toBeCloseTo(offset(file.atoms)[index]![1]!, 3);
    });
    expect(await liveCanonical(molecule)).toBe(await liveCanonical(file));
    expect(molecule.compatibility?.unknown).toEqual({ smiles: R4_SMILES });
  });

  // Each isomer pasted in two spellings: the Et's carbon written second (it lands on the right) or first (on the left).
  const pastes = [
    { isomer: "cis", smiles: R4_SMILES, groupCarbon: "right" },
    { isomer: "cis", smiles: String.raw`CC/C(C)=C/C`, groupCarbon: "left" },
    { isomer: "trans", smiles: String.raw`C/C=C(/C)CC`, groupCarbon: "right" },
    { isomer: "trans", smiles: String.raw`CC/C(C)=C\C`, groupCarbon: "left" }
  ] as const;
  const cases = pastes.flatMap(paste => ALL_TYPING_ORDERS.map(order => ({ ...paste, order })));
  it.each(cases.map(c => [`${c.isomer}: ${c.smiles} pasted (Et on the ${c.groupCarbon} carbon), typed ${c.order.map(role =>
    role === "group" ? "Et" : role === "partner" ? "partner CH3" : "lone CH3").join(", ")}`, c] as const))(
    "%s", async (name, { isomer, smiles, groupCarbon, order }) => {
      const typed = await pasteAndType(smiles, order);
      expect(typed.groupCarbon, name).toBe(groupCarbon);
      // Both spellings of an isomer are one molecule: the methyls cis or trans.
      expect(await canonical(smiles), name).toBe(await canonical(isomer === "cis" ? R4_SMILES : String.raw`C/C=C(/C)CC`));
      await expectDrawingOpensForEverySeed(typed.document, smiles, name);
    }, 60_000);
});

// ---------------------------------------------------------------------------------------------
// (c) OMe and Ph in place of Et
// ---------------------------------------------------------------------------------------------

describe("(c) OMe or Ph in place of Et, cis and trans: both views open for all 20 seeds", () => {
  it.each(variants(["OMe", "Ph"], ["double"], [0]).map(variant => [describeVariant(variant), variant] as const))(
    "%s", async (_name, variant) => expectOpensForEverySeed(variant), 60_000);
});

// ---------------------------------------------------------------------------------------------
// (c2) two different typed groups side by side: the dummies the engine gets are numbered apart
// ---------------------------------------------------------------------------------------------

// Found while proving R4: at a5ff2c88 a typed Et beside a typed OMe (or Ph, or Pr) on one alkene carbon still
// went to the engine as two identical "*", so 8 or 9 of these 20 seeds were refused exactly as R4 was. The
// engine molfile now numbers each label's dummy (`serializeEngine3dMolfile`, [1*], [2*] to RDKit).

describe("(c2) two different typed groups on one alkene carbon: both views open for all 20 seeds", () => {
  const pairs: [Label, Label[]][] = [["Et", ["OMe", "Ph", "Pr"]], ["OMe", ["Ph"]]];
  it.each(pairs.flatMap(([partner, groups]) => variants(groups, ["double"], [0], partner))
    .map(variant => [describeVariant(variant), variant] as const))("%s", async (_name, variant) => expectOpensForEverySeed(variant), 60_000);

  // A known limit, pinned. RDKit's ETKDG embeds nothing for a stereocentre whose three heavy ligands are all
  // dummies, so the worker's OpenChemLib fallback answers: its embed keeps the drawn hand on every seed (both
  // views open), but its MMFF94 refinement, which has no parameters for a dummy atom, flattens the centre, so
  // the window keeps the embedded geometry and says so. At a5ff2c88 (unnumbered dummies, RDKit) the open was
  // refused for 9 of these 20 seeds and clean for 11.
  it("a centre with typed Et (wedged), OMe and Ph: every seed opens on the OpenChemLib fallback with the drawn hand; its refinement is refused, visibly", async () => {
    const drawing = typedCentre(["Et", "OMe", "Ph"]);
    const source = moleculeOf(drawing.document);
    const drawn = await liveCanonical(source);
    expect([await canonical("CC[C@@H](OC)c1ccccc1"), await canonical("CC[C@H](OC)c1ccccc1")]).toContain(drawn);
    const reference = await referenceFor(source);
    const molfile = conformerMolfile(source);
    const collapsed = "the stereocenter at C1 would lose its stereo assignment";
    for (const seed of SEEDS) {
      const conformer = await embedAsTheWorker(molfile, source.atoms.length, seed, "openchemlib");
      // Spin 3D opens, and Interactive 3D's session accepts the seed it is given.
      expect(reference.checkGeometry(conformer.embedded), `seed ${seed}`).toBeUndefined();
      expect(reference.checkGeometry(conformer.embedded, true), `seed ${seed}`).toBeUndefined();
      // The refinement is refused: "Spin 3D kept the previous geometry because … during refinement."
      expect(reference.checkGeometry(conformer.refined), `seed ${seed}`).toBe(collapsed);
      const inverted = swapped(source, conformer.embedded, drawing.second, drawing.third);
      expect(reference.checkGeometry(inverted, true), `seed ${seed}`).toMatch(/^the stereocenter at C1 would (invert|lose its stereo assignment)$/);
    }
    const conformer = await embedAsTheWorker(molfile, source.atoms.length, DEFAULT_SPIN3D_SEED, "openchemlib");
    const kept = spinFlatten(drawing.document, reference, conformer.embedded);
    expect(kept.outcome.status, kept.outcome.refusalReasons.join("; ")).toBe("committed");
    expect(kept.refusals).toEqual([]);
    expect(await liveCanonical(kept.flattened!)).toBe(drawn);
  }, 60_000);

  it("two typed Et on one alkene carbon are one kind of dummy, left unnumbered: no E/Z is invented, every seed opens and flattens unchanged", async () => {
    const drawing = drawVariant({ group: "Et", partner: "Et", root: "double", groupSide: "up", loneSide: "up", typing: "group first" });
    const molecule = moleculeOf(drawing.document);
    const expected = await canonical("CC=C(CC)CC");
    expect(await liveCanonical(molecule)).toBe(expected);
    expect(hasSpin3dStereoCandidates(molecule)).toBe(true);
    const reference = new Spin3dStereoReference(await ensureRdkit(), molecule);
    expect([...reference.specifiedDoubleBondIds]).toEqual([]);
    const molfile = conformerMolfile(molecule);
    // One kind of dummy reads alike with or without a number, so the text is the storage spelling as written.
    expect(isotopeEntries(molfile)).toEqual(new Map());
    expect(molfile).toBe(serializeSpin3dStoredMolfile(molecule));
    for (const seed of SEEDS) {
      const conformer = await embedAsTheWorker(molfile, molecule.atoms.length, seed);
      expect(openRefusals(reference, conformer), `seed ${seed}`).toEqual([]);
      if (seed !== DEFAULT_SPIN3D_SEED) continue;
      const { outcome, refusals, flattened } = spinFlatten(drawing.document, reference, conformer.refined);
      expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
      expect(refusals).toEqual([]);
      expect(await liveCanonical(flattened!)).toBe(expected);
    }
  }, 60_000);
});

/** A V2000 molfile's `M  ISO` entries: molfile atom number (from 1) to mass. */
function isotopeEntries(molfile: string): Map<number, number> {
  const entries = new Map<number, number>();
  for (const line of molfile.split("\n").filter(line => line.startsWith("M  ISO"))) {
    const count = Number(line.slice(6, 9));
    for (let pair = 0; pair < count; pair++) entries.set(Number(line.slice(9 + pair * 8, 13 + pair * 8)), Number(line.slice(13 + pair * 8, 17 + pair * 8)));
  }
  return entries;
}

describe("the engine molfile numbers the dummies typed labels are sent as", () => {
  const atom = (id: string, element: string, x: number, y: number, extra: Partial<MoleculeAtom> = {}): MoleculeAtom =>
    ({ id, element, x, y, formalCharge: 0, ...(element === "C" || element === "*" ? {} : { labelLiteral: true }), ...extra }) as MoleculeAtom;
  const bond = (id: string, fromAtomId: string, toAtomId: string, order: MoleculeBond["order"] = "single"): MoleculeBond =>
    ({ id, fromAtomId, toAtomId, order }) as MoleculeBond;
  const molecule = (atoms: MoleculeAtom[], bonds: MoleculeBond[]): MoleculeObject => ({
    id: "m1", type: "molecule", atoms, bonds, x: 0, y: 0, width: 200, height: 200,
    structureFormat: "molfile-v2000", structure: "", style: {}
  }) as unknown as MoleculeObject;
  const symbols = (molfile: string, count: number) => molfile.split("\n").slice(4, 4 + count).map(line => line.slice(31, 34).trim());

  it("one number per label, skipping a drawn dummy's mass; symbols, warnings and a real isotope unchanged; RDKit reads them apart", async () => {
    // [13C]-C(Et)(OMe)-C(Et)-*, the drawn "*" carrying mass 1.
    const drawn = molecule([
      atom("c1", "C", 0, 0, { isotope: 13 }), atom("c2", "C", 40, 0), atom("et1", "Et", 40, 40), atom("ome", "OMe", 40, -40),
      atom("c3", "C", 80, 0), atom("et2", "Et", 80, 40), atom("star", "*", 120, 0, { isotope: 1 })
    ], [
      bond("b1", "c1", "c2"), bond("b2", "c2", "et1"), bond("b3", "c2", "ome"), bond("b4", "c2", "c3"),
      bond("b5", "c3", "et2"), bond("b6", "c3", "star")
    ]);
    const warnings: string[] = [];
    const molfile = serializeEngine3dMolfile(drawn, warnings);
    expect(symbols(molfile, 7)).toEqual(["C", "C", "*", "*", "C", "*", "*"]);
    // Et is 2 (the drawn "*" has 1), OMe 3, the second Et 2 again; the 13C and the drawn dummy's 1 as written.
    expect(isotopeEntries(molfile)).toEqual(new Map([[1, 13], [3, 2], [4, 3], [6, 2], [7, 1]]));
    // Everything else is the storage spelling, line for line: the numbers are the only addition.
    const storageWarnings: string[] = [];
    const storage = serializeSpin3dStoredMolfile(drawn, storageWarnings);
    const withoutIsotopes = (text: string) => text.split("\n").filter(line => !line.startsWith("M  ISO"));
    expect(withoutIsotopes(molfile)).toEqual(withoutIsotopes(storage));
    expect(warnings).toEqual(storageWarnings);
    expect(warnings.join(" ")).toContain('Atom label "Et"');
    expect(warnings.join(" ")).toContain('Atom label "OMe"');
    // The same molecule always gives the same text (the conformer worker caches by it).
    expect(serializeEngine3dMolfile(drawn)).toBe(molfile);
    expect(await canonical(molfile)).toBe(await canonical("[13CH3]C([2*])([3*])C([2*])[1*]"));
    // The Interactive 3D session sends the same text.
    expect(createEngine3dSessionInputFromMolecule(drawn).molfile).toBe(molfile);
  });

  it("numbers nothing when every dummy is one kind: one label, however many times, and no drawn \"*\"", () => {
    for (const labels of [["Ph"], ["Et", "Et"], ["OMe", "OMe", "OMe"]]) {
      const drawn = molecule([atom("c1", "C", 0, 0), ...labels.map((label, i) => atom(`x${i}`, label, 40, i * 40))],
        labels.map((_, i) => bond(`b${i}`, "c1", `x${i}`)));
      expect(serializeEngine3dMolfile(drawn), labels.join(",")).toBe(serializeSpin3dStoredMolfile(drawn));
    }
    // A label beside a drawn "*" is two kinds: the label is numbered, the drawn dummy is not.
    const beside = molecule([atom("c1", "C", 0, 0), atom("x", "Et", 40, 0), atom("star", "*", 0, 40)],
      [bond("b1", "c1", "x"), bond("b2", "c1", "star")]);
    expect(isotopeEntries(serializeEngine3dMolfile(beside))).toEqual(new Map([[2, 1]]));
  });

  it("never writes a V3000 engine molfile (RDKit's V3000 reader drops a mass on \"*\"): past 999 atoms it refuses, and both views decline first", async () => {
    // A 1000-carbon chain with Et and OMe on its second carbon. Written as V3000 its dummies could not be
    // numbered apart, so the conformer engine could swap Et and OMe at random again; the engine molfile
    // refuses it with the V2000 limit, the wording both views show when they decline it up front.
    const chain = Array.from({ length: 1000 }, (_, i) => atom(`c${i}`, "C", i * 40, 0));
    const drawn = molecule([...chain, atom("et", "Et", 40, 40), atom("ome", "OMe", 40, -40)], [
      ...chain.slice(1).map((a, i) => bond(`b${i}`, `c${i}`, a.id)), bond("be", "c1", "et"), bond("bo", "c1", "ome")
    ]);
    const limit = "V2000 supports at most 999 atoms and 999 bonds (got 1002 atoms, 1001 bonds).";
    expect(() => serializeEngine3dMolfile(drawn)).toThrow(limit);
    expect(() => createEngine3dSessionInputFromMolecule(drawn)).toThrow(limit);
    // What a flatten stores is unaffected: the storage spelling still writes V3000 past 999.
    expect(serializeSpin3dStoredMolfile(drawn).split("\n")[3]).toContain("V3000");
  });
});

// ---------------------------------------------------------------------------------------------
// (d) real stereo changes stay refused
// ---------------------------------------------------------------------------------------------

/**
 * A centre drawn with three typed ligands and its H implicit: the first bond from the centre (atom_001)
 * wedged and typed `wedged`, two bonds dragged off the centre typed `second` and `third`. With CH3, Et and
 * OH it is butan-2-ol, one hand or the other.
 */
function typedCentre(labels: [string, string, string] = ["CH3", "Et", "OH"]) {
  let document = normalizeCommittedDocument(insertNativeSingleBondMolecule(createPhase4Document("Typed centre"), { x: 300, y: 300 }));
  const [centre, wedged] = moleculeOf(document).atoms.map(atom => atom.id) as [string, string];
  const along = sub(atomAt(document, wedged), atomAt(document, centre));
  const grow = (degrees: number) => {
    const grown = dragFrom(document, centre, along, degrees);
    document = grown.document;
    return grown.atomId;
  };
  const second = grow(120);
  const third = grow(-120);
  document = typeLabel(document, wedged, labels[0]);
  document = typeLabel(document, second, labels[1]);
  document = typeLabel(document, third, labels[2]);
  const bond = moleculeOf(document).bonds.find(b => b.fromAtomId === centre && b.toAtomId === wedged)!;
  document = normalizeCommittedDocument(applyNativeBondDisplayStyleTarget(document, { objectId: moleculeOf(document).id, kind: "bond",
    bondId: bond.id, fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, distanceToPointer: 0 }, "wedge", perceiveStereoCentersFromMolfile));
  expect(moleculeOf(document).bonds.find(b => b.id === bond.id)!.display?.bondStyle).toBe("wedge");
  return { document: selectDocumentObject(document, moleculeOf(document).id), centre, wedged, second, third };
}

describe("(d) a real flip is still refused", () => {
  it("R4: every seed's conformer opens, and the same conformer with CH3 and Et swapped is refused by both views", async () => {
    const source = moleculeOf(openFixture().document);
    const reference = await referenceFor(source);
    const molfile = conformerMolfile(source);
    const refused: string[] = [];
    for (const seed of SEEDS) {
      const conformer = await embedAsTheWorker(molfile, source.atoms.length, seed);
      const kept = openRefusals(reference, conformer);
      if (kept.length) refused.push(`seed ${seed}: ${kept.join(" | ")}`);
      const flipped = { embedded: swapped(source, conformer.embedded, R4.leftCh3, R4.et), refined: swapped(source, conformer.refined, R4.leftCh3, R4.et) };
      const change = "the C1=C2 double bond would change its E geometry";
      expect(reference.checkGeometry(flipped.embedded), `seed ${seed}`).toBe(change);
      expect(reference.checkGeometry(flipped.refined), `seed ${seed}`).toBe(change);
      expect(reference.checkGeometry(flipped.embedded, true), `seed ${seed}`).toBe(change);
    }
    expect(refused).toEqual([]);
  }, 60_000);

  it("R4: the engine's conformer of the other isomer (trans methyls) is refused for every seed", async () => {
    const { document } = openFixture();
    const source = moleculeOf(document);
    const reference = await referenceFor(source);
    const trans = moleculeOf(exchangePlaces(document, R4.leftCh3, R4.et));
    expect(await liveCanonical(trans)).toBe(await canonical("C/C=C(/C)CC"));
    const molfile = conformerMolfile(trans);
    for (const seed of SEEDS) {
      const conformer = await embedAsTheWorker(molfile, trans.atoms.length, seed);
      expect(reference.checkGeometry(conformer.embedded), `seed ${seed}`).toMatch(/^the C1=C2 double bond would (change|lose) its E geometry$/);
      expect(reference.checkGeometry(conformer.refined, true), `seed ${seed}`).toMatch(/^the C1=C2 double bond would (change|lose) its E geometry$/);
    }
  }, 60_000);

  it("R4: a flatten of the swapped conformer is refused, and a flattened drawing with the methyls trans is refused at the commit guard", async () => {
    const { document } = openFixture();
    const source = moleculeOf(document);
    const reference = await referenceFor(source);
    const conformer = await embedAsTheWorker(conformerMolfile(source), source.atoms.length, DEFAULT_SPIN3D_SEED);
    const forced = spinFlatten(document, reference, swapped(source, conformer.refined, R4.leftCh3, R4.et),
      quatToViewMatrix(initialViewQuaternion(conformer.refined)) as ViewMatrix);
    expect(forced.outcome.status).toBe("refused");
    expect(forced.outcome.refusalReasons.join("; ")).toMatch(/C1=C2 double bond would (change|lose) its E geometry/);

    const kept = spinFlatten(document, reference, conformer.refined);
    expect(kept.outcome.status, kept.outcome.refusalReasons.join("; ")).toBe("committed");
    const flipped = exchangePlaces(withMolecule(document, kept.flattened!), R4.leftCh3, R4.et);
    expect(await liveCanonical(moleculeOf(flipped))).toBe(await canonical("C/C=C(/C)CC"));
    const { refusals } = guard(document, flipped);
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toBe(`Cannot ${FLATTEN} without changing the chemistry of molecule "${source.id}": ` +
      `its double bond between atoms "${R4.left}" and "${R4.right}" would read Z instead of E.`);
  }, 60_000);

  it("a typed CH3/Et/OH stereocentre: every seed opens; OH and Et swapped is refused at open, at flatten and at the commit guard", async () => {
    const { document, centre, second: et, third: oh } = typedCentre(["CH3", "Et", "OH"]);
    const drawing = { document, centre, et, oh };
    const source = moleculeOf(drawing.document);
    const drawn = await liveCanonical(source);
    expect([await canonical("C[C@@H](O)CC"), await canonical("C[C@H](O)CC")]).toContain(drawn);
    const reference = await referenceFor(source);
    expect(await refusedSeeds(source, reference)).toEqual([]);
    const molfile = conformerMolfile(source);
    for (const seed of SEEDS) {
      const conformer = await embedAsTheWorker(molfile, source.atoms.length, seed);
      const inverted = swapped(source, conformer.embedded, drawing.oh, drawing.et);
      expect(reference.checkGeometry(inverted), `seed ${seed}`).toMatch(/^the stereocenter at C1 would (invert|lose its stereo assignment)$/);
      expect(reference.checkGeometry(inverted, true), `seed ${seed}`).toMatch(/^the stereocenter at C1 would (invert|lose its stereo assignment)$/);
    }
    const conformer = await embedAsTheWorker(molfile, source.atoms.length, DEFAULT_SPIN3D_SEED);
    const forced = spinFlatten(drawing.document, reference, swapped(source, conformer.refined, drawing.oh, drawing.et));
    expect(forced.outcome.status).toBe("refused");
    expect(forced.outcome.refusalReasons.join("; ")).toMatch(/stereocent(er|re)/);
    const kept = spinFlatten(drawing.document, reference, conformer.refined);
    expect(kept.outcome.status, kept.outcome.refusalReasons.join("; ")).toBe("committed");
    expect(kept.refusals).toEqual([]);
    expect(await liveCanonical(kept.flattened!)).toBe(drawn);
    const inverted = exchangePlaces(withMolecule(drawing.document, kept.flattened!), drawing.oh, drawing.et);
    expect(await liveCanonical(moleculeOf(inverted))).not.toBe(drawn);
    const { refusals } = guard(drawing.document, inverted);
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toMatch(new RegExp(`^Cannot apply "Flatten Spin 3D" without changing the chemistry of molecule "${source.id}": ` +
      `its atom "${drawing.centre}" would read as stereocentre ([RS]) instead of stereocentre (?!\\1)[RS]\\.$`));
  }, 60_000);
});

// ---------------------------------------------------------------------------------------------
// (e) the fixture's stored record
// ---------------------------------------------------------------------------------------------

describe("(e) the R4 file's stored record", () => {
  it("holds [CH3]C=C([CH3])CC with no stereochemistry; the drawing's E/Z is read from its atoms regardless", async () => {
    const { document } = openFixture();
    const molecule = moleculeOf(document);
    // What the record says today. Its missing E/Z mark (the bond tool's SMILES record carries no
    // stereo, and `chemistry.stereochemistry` stays empty) is a known, separate ledger item: no Spin
    // 3D check, flatten or Copy As SMILES reads it. It is pinned here so that a change to it is seen.
    expect(molecule.structureFormat).toBe("smiles");
    expect(molecule.structure).toBe("[CH3]C=C([CH3])CC");
    expect(molecule.chemistry?.stereochemistry).toEqual([]);
    expect(molecule.chemistry?.formula).toBe("C6H12");
    expect(await canonical(molecule.structure)).toBe(await canonical("CC=C(C)CC"));
    // The drawing's chemistry is unaffected: the live atoms read the drawn E isomer, and the Spin 3D
    // reference (written from the atoms, never the record) holds its one double bond.
    expect(await liveCanonical(molecule)).toBe(await canonical(R4_SMILES));
    expect(await liveFormula(molecule)).toBe("C6H12");
    const reference = await referenceFor(molecule);
    expect([...reference.specifiedDoubleBondIds]).toEqual([molecule.bonds.find(bond => bond.order === "double")!.id]);
    // The record never stands in for the drawing: a stale record does not make the reference read Z.
    const recordless = { ...molecule, structure: "CC=C(C)CC" };
    expect([...new Spin3dStereoReference(await ensureRdkit(), recordless).specifiedDoubleBondIds]).toEqual([...reference.specifiedDoubleBondIds]);
  });
});
