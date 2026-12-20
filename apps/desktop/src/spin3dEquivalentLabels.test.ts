// A Spin 3D flatten of a molecule whose typed labels name the same group ("Me" and "CH3" on one
// alkene end) was refused: 'Cannot apply "Flatten Spin 3D" without changing the chemistry of
// molecule …: its double bond … would read E instead of Z.' The commit chemistry guard read stereo
// from the R-group spelling (CH3 as R1, Me as R2), so the two methyls looked like different ligands
// and a bond with no E/Z looked stereogenic; the conformer (written with every label "*") could
// place the two methyls either way, and the read-back flipped. The guard and the flatten's own E/Z
// snapshot now read the live meaning (groups written out, one-element labels spelled).
//
// Every molecule here is drawn as the app draws it: bonds through the bond tool's functions, labels
// typed through the Text tool's label path (`atomLabelDraft.ts`, `atomLabelEditSession.ts`), each
// step committed through `normalizeCommittedDocument`. Each flatten then runs what MainWindow's
// Spin 3D release runs: the stereo centres read as MainWindow reads them, the RDKit stereo
// reference, `flattenSpunMolecule`, the persisted conformer, the commit's mark carry and
// normalization, `assertSpin3dDocumentIdentity`, and the commit chemistry guard
// (`policyChemistryRefusals` under PRESERVE_CHEMISTRY, operation 'apply "Flatten Spin 3D"', with the
// guard's own lazily loaded OpenChemLib engine), never stopping at the identity check.
import { beforeAll, describe, expect, it } from "vitest";
import { applyPatches, type ChemDraftDocument, type MoleculeObject, type ViewMatrix } from "@chemdraft/chem-core";
import { perceiveDoubleBondStereoFromMolfile, perceiveStereoCentersFromMolfile } from "@chemdraft/ocl-adapter";
import { ensureRdkit } from "@chemdraft/rdkit-adapter";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import { stereoPerceptionMolfile } from "@chemdraft/document-workflow-core";
import { createAtomLabelDraftRollback, recordAtomLabelDraftRollback } from "./atomLabelDraft";
import { loadCommitStereoEngine, policyChemistryRefusals, PRESERVE_CHEMISTRY } from "./commitChemistryGuard";
import { atomLabelEditWriteStart, finishedAtomLabelDraft, type AtomLabelEditState } from "./documentWindow/atomLabelEditSession";
import {
  analysisFacingStructure, applyNativeAtomLabelDraft, applyNativeBondDisplayStyleTarget, assertSpin3dDocumentIdentity,
  attachSpin3dModelFromConformer, carryElectronMarksWithMovedAtoms, clearElectronMarksOfNewBondsForCommit,
  committedElectronMarkAtoms, committedNormalForm, createPhase4Document, flattenSpunMolecule, insertNativeSingleBondMolecule,
  nativeSingleBondToolAtPoint, normalizeCommittedDocument, selectDocumentObject, specifiedDoubleBondIdsForFlatten
} from "./documentWorkflow";
import { quatFromAxisAngle, quatToViewMatrix, type Quaternion as Quat } from "./interaction/rotation3d";
import { Spin3dStereoReference } from "./interaction/spin3dStereo";

const FLATTEN = 'apply "Flatten Spin 3D"';
const RDKIT_ENGINE = { name: "rdkit" };
// "rotate ~30 degrees": about the vertical axis, and about the horizontal one.
const VIEWS: { name: string; quat: Quat }[] = [
  { name: "30° about y", quat: quatFromAxisAngle([0, 1, 0], 30 * Math.PI / 180) },
  { name: "30° about x", quat: quatFromAxisAngle([1, 0, 0], -30 * Math.PI / 180) }
];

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
  return document.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
}

function atomAt(document: ChemDraftDocument, atomId: string) {
  return moleculeOf(document).atoms.find(atom => atom.id === atomId)!;
}

/** The first bond: the bond tool's click on an empty page (atom_001 lower left, atom_002 upper right). */
function firstBond(order: "single" | "double"): ChemDraftDocument {
  return normalizeCommittedDocument(insertNativeSingleBondMolecule(createPhase4Document("Equivalent labels"),
    { x: 300, y: 300 }, order === "double" ? { bondOrder: "double" } : {}));
}

/** A bond-tool click on `atomId` of the molecule: grows one single bond; returns the new atom's id. */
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
function wedge(document: ChemDraftDocument, bondId: string, style: "wedge" | "hashed" = "wedge"): ChemDraftDocument {
  const bond = moleculeOf(document).bonds.find(candidate => candidate.id === bondId)!;
  const next = applyNativeBondDisplayStyleTarget(document, { objectId: moleculeOf(document).id, kind: "bond", bondId,
    fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, distanceToPointer: 0 }, style, perceiveStereoCentersFromMolfile);
  expect(next).not.toBe(document);
  return normalizeCommittedDocument(next);
}

function bondBetween(document: ChemDraftDocument, a: string, b: string) {
  return moleculeOf(document).bonds.find(bond =>
    (bond.fromAtomId === a && bond.toAtomId === b) || (bond.fromAtomId === b && bond.toAtomId === a))!;
}

/** The two neighbours of `atomId` other than `exclude`, upper (smaller y) first. */
function sideNeighbours(document: ChemDraftDocument, atomId: string, exclude: string): [string, string] {
  const molecule = moleculeOf(document);
  const ids = molecule.bonds.flatMap(bond => bond.fromAtomId === atomId ? [bond.toAtomId]
    : bond.toAtomId === atomId ? [bond.fromAtomId] : []).filter(id => id !== exclude);
  expect(ids).toHaveLength(2);
  const sorted = ids.sort((p, q) => atomAt(document, p).y - atomAt(document, q).y);
  return [sorted[0]!, sorted[1]!];
}

/**
 * The reported drawing: a C=C; on the LEFT alkene carbon two single bonds whose ends are typed "Me"
 * (upper left) and "CH3" (lower left); on the RIGHT one single bond typed "CH3". `rightFirst`: the
 * order that reproduced the refusal (double bond, right bond, then the two left ones); otherwise both
 * left bonds come before the right one. Labels are typed as each bond's end appears.
 */
function reportedDrawing(rightFirst: boolean, leftLabels: { upper: string; lower: string } = { upper: "Me", lower: "CH3" },
  rightLabel = "CH3") {
  let document = firstBond("double");
  const left = "atom_001", right = "atom_002";
  const grow = (from: string) => {
    const grown = growFrom(document, from);
    document = grown.document;
    return grown.atomId;
  };
  let rightEnd: string;
  if (rightFirst) {
    rightEnd = grow(right);
    grow(left);
    grow(left);
  } else {
    grow(left);
    grow(left);
    rightEnd = grow(right);
  }
  const [upper, lower] = sideNeighbours(document, left, right);
  // Typed in the order the bonds were drawn.
  const typing: [string, string][] = [[rightEnd, rightLabel], [upper, leftLabels.upper], [lower, leftLabels.lower]];
  const index = (atomId: string) => moleculeOf(document).atoms.findIndex(atom => atom.id === atomId);
  typing.sort((p, q) => index(p[0]) - index(q[0]));
  for (const [atomId, text] of typing) if (text !== "C") document = typeLabel(document, atomId, text);
  return { document, left, right, upper, lower, rightEnd };
}

// ---------------------------------------------------------------------------------------------
// Flattening, as MainWindow's Spin 3D release does
// ---------------------------------------------------------------------------------------------

/** Document px → a math-frame (y-up) conformer, with depth per atom and the 3D places of `swap`'s two atoms exchanged. */
function conformer(molecule: MoleculeObject, depth: Record<string, number> = {}, swap?: [string, string]): number[] {
  const position = new Map(molecule.atoms.map(atom => [atom.id, atom]));
  if (swap) {
    const [first, second] = swap;
    position.set(first, molecule.atoms.find(atom => atom.id === second)!);
    position.set(second, molecule.atoms.find(atom => atom.id === first)!);
  }
  return molecule.atoms.flatMap(atom => {
    const point = position.get(atom.id)!;
    return [point.x / 20, -point.y / 20, (depth[atom.id] ?? 0) + (swap?.includes(atom.id) ? 0.15 : 0)];
  });
}

/** MainWindow's Spin 3D stereo centres: the perception molfile's centres (`stereoCenterAtomIds`). */
function mainWindowStereoCentres(molecule: MoleculeObject): Set<string> {
  const perAtom = perceiveStereoCentersFromMolfile(stereoPerceptionMolfile(molecule));
  return new Set(molecule.atoms.flatMap((atom, index) => perAtom[index]?.isStereoCenter ? [atom.id] : []));
}

/** The commit funnel's chemistry check for a document a flatten would install (MainWindow `commitChemistryRefusal`). */
function guard(before: ChemDraftDocument, next: ChemDraftDocument): { after: ChemDraftDocument; refusals: string[] } {
  // `prepareDocumentCommit`: the marks carried with the moved atoms, cleared of new bonds, then normalized.
  const after = normalizeCommittedDocument(clearElectronMarksOfNewBondsForCommit(before,
    carryElectronMarksWithMovedAtoms(before, next, PRESERVE_CHEMISTRY), PRESERVE_CHEMISTRY));
  const refusals = policyChemistryRefusals(PRESERVE_CHEMISTRY,
    { before, next, after, normalize: committedNormalForm, markAtoms: committedElectronMarkAtoms }, FLATTEN);
  return { after, refusals };
}

async function spinFlatten(document: ChemDraftDocument, coords: number[], quat: Quat) {
  const source = moleculeOf(document);
  const stereoReference = new Spin3dStereoReference(await ensureRdkit(), source);
  const outcome = flattenSpunMolecule(document, source.id, coords, quatToViewMatrix(quat) as ViewMatrix, {
    stereoCenterAtomIds: mainWindowStereoCentres(source),
    perceiveStereo: perceiveStereoCentersFromMolfile,
    perceiveDoubleBondStereo: perceiveDoubleBondStereoFromMolfile,
    stereoReference
  });
  if (outcome.status !== "committed") return { outcome, refusals: [] as string[] };
  const next = attachSpin3dModelFromConformer(outcome.document, source.id,
    { coords3d: outcome.depictionCoords3d ?? coords, orientation: quat, engine: RDKIT_ENGINE });
  const { after, refusals } = guard(document, next);
  // The commit's final-document assertion, run after the guard in the funnel's order of reporting.
  if (refusals.length === 0) expect(() => assertSpin3dDocumentIdentity(document, after, stereoReference)).not.toThrow();
  return { outcome, refusals, flattened: moleculeOf(after) };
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

// ---------------------------------------------------------------------------------------------
// (a) the reported drawing
// ---------------------------------------------------------------------------------------------

describe("(a) the reported drawing: Me and CH3 on one alkene end, CH3 on the other", () => {
  for (const rightFirst of [true, false]) {
    const order = rightFirst ? "double, right, upper-left, lower-left" : "double, upper-left, lower-left, right";
    it(`drawn ${order}: the bond has no E/Z and the flatten commits whichever way the conformer places the methyls`, async () => {
      const drawing = reportedDrawing(rightFirst);
      const source = moleculeOf(drawing.document);
      expect(source.atoms.map(atom => atom.element).sort()).toEqual(["C", "C", "CH3", "CH3", "Me"]);
      expect(atomAt(drawing.document, drawing.upper).element).toBe("Me");
      expect(atomAt(drawing.document, drawing.lower).element).toBe("CH3");
      const expected = await canonical("CC=C(C)C");
      expect(await liveCanonical(source)).toBe(expected);
      // No E/Z for the flatten's own guard to hold.
      expect([...specifiedDoubleBondIdsForFlatten(source, perceiveDoubleBondStereoFromMolfile)!]).toEqual([]);

      for (const { name, quat } of VIEWS) {
        // The conformer places the methyls as drawn, and the other way round (swapped).
        for (const swap of [undefined, [drawing.upper, drawing.lower] as [string, string]]) {
          const label = `${name}${swap ? ", methyls swapped" : ""}`;
          const { outcome, refusals, flattened } = await spinFlatten(drawing.document,
            conformer(source, { [drawing.rightEnd]: 0.4 }, swap), quat);
          expect(outcome.status, `${label}: ${outcome.refusalReasons.join("; ")}`).toBe("committed");
          expect(refusals, label).toEqual([]);
          expect(await liveCanonical(flattened!), label).toBe(expected);
          // The stored molfile names the molecule the live atoms do.
          expect(await canonical(flattened!.structure), label).toBe(await liveCanonical(flattened!));
          if (swap) {
            // The flatten did put Me below and CH3 above: the case the guard refused.
            const [upperNow] = sideNeighbours({ ...drawing.document, pages: [{ ...drawing.document.pages[0]!, objects: [flattened!] }] },
              drawing.left, drawing.right);
            expect(upperNow).toBe(drawing.lower);
          }
        }
      }
    });
  }

  it("without the RDKit reference (the OpenChemLib reader only), the flatten and the guard commit it too", () => {
    for (const rightFirst of [true, false]) {
      const drawing = reportedDrawing(rightFirst);
      const source = moleculeOf(drawing.document);
      for (const { name, quat } of VIEWS) {
        const coords = conformer(source, { [drawing.rightEnd]: 0.4 }, [drawing.upper, drawing.lower]);
        const outcome = flattenSpunMolecule(drawing.document, source.id, coords, quatToViewMatrix(quat) as ViewMatrix, {
          perceiveStereo: perceiveStereoCentersFromMolfile, perceiveDoubleBondStereo: perceiveDoubleBondStereoFromMolfile
        });
        expect(outcome.status, `${name}: ${outcome.refusalReasons.join("; ")}`).toBe("committed");
        expect(guard(drawing.document, attachSpin3dModelFromConformer(outcome.document, source.id,
          { coords3d: coords, orientation: quat, engine: RDKIT_ENGINE })).refusals, name).toEqual([]);
      }
    }
  });

  it("the guard alone: the drawing with Me and CH3 exchanged in place is no stereo change", () => {
    const drawing = reportedDrawing(true);
    const molecule = moleculeOf(drawing.document);
    const upper = atomAt(drawing.document, drawing.upper), lower = atomAt(drawing.document, drawing.lower);
    const exchanged = applyPatches(drawing.document, [{ op: "updateObject", objectId: molecule.id, changes: {
      atoms: molecule.atoms.map(atom => atom.id === upper.id ? { ...atom, x: lower.x, y: lower.y }
        : atom.id === lower.id ? { ...atom, x: upper.x, y: upper.y } : atom)
    } }]);
    expect(guard(drawing.document, exchanged).refusals).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// (b) a typed CH3 beside a plain methyl carbon
// ---------------------------------------------------------------------------------------------

describe("(b) a typed CH3 beside a plain methyl carbon on the alkene end", () => {
  for (const upperLabel of ["CH3", "Me"]) {
    it(`typed ${upperLabel} above, the bond tool's carbon below: no refusal`, async () => {
      const drawing = reportedDrawing(true, { upper: upperLabel, lower: "C" });
      const source = moleculeOf(drawing.document);
      expect(atomAt(drawing.document, drawing.lower)).toMatchObject({ element: "C" });
      expect(atomAt(drawing.document, drawing.lower).labelLiteral).toBeUndefined();
      const expected = await canonical("CC=C(C)C");
      expect(await liveCanonical(source)).toBe(expected);
      for (const { name, quat } of VIEWS) {
        const swap: [string, string] = [drawing.upper, drawing.lower];
        const { outcome, refusals, flattened } = await spinFlatten(drawing.document, conformer(source, {}, swap), quat);
        expect(outcome.status, `${name}: ${outcome.refusalReasons.join("; ")}`).toBe("committed");
        expect(refusals, name).toEqual([]);
        expect(await liveCanonical(flattened!), name).toBe(expected);
        expect(await canonical(flattened!.structure), name).toBe(expected);
      }
    });
  }
});

// ---------------------------------------------------------------------------------------------
// (c) a "stereocentre" carrying typed CH3 and Me
// ---------------------------------------------------------------------------------------------

/** A centre with a wedge to typed "CH3", typed "Me" beside it, a drawn ethyl, and a typed OH. */
function centreWithTwoMethyls() {
  let document = firstBond("single");
  const centre = "atom_001";
  const grow = (from: string) => {
    const grown = growFrom(document, from);
    document = grown.document;
    return grown.atomId;
  };
  const ethylC1 = "atom_002";
  const ethylC2 = grow(ethylC1);
  const methyl = grow(centre);
  const me = grow(centre);
  const hydroxyl = grow(centre);
  document = typeLabel(document, methyl, "CH3");
  document = typeLabel(document, me, "Me");
  document = typeLabel(document, hydroxyl, "OH");
  document = wedge(document, bondBetween(document, centre, methyl).id);
  return { document, centre, ethylC2, methyl, me, hydroxyl };
}

describe("(c) a centre carrying typed CH3 and Me plus two different groups", () => {
  it("is no stereocentre, so no flatten of it is refused as an R/S change", async () => {
    const drawing = centreWithTwoMethyls();
    const source = moleculeOf(drawing.document);
    // 2-methylbutan-2-ol: achiral, whatever the wedge says.
    const expected = await canonical("CCC(C)(C)O");
    expect(await liveCanonical(source)).toBe(expected);
    for (const { name, quat } of VIEWS) {
      for (const swap of [undefined, [drawing.methyl, drawing.me] as [string, string]]) {
        const label = `${name}${swap ? ", methyls swapped" : ""}`;
        const { outcome, refusals, flattened } = await spinFlatten(drawing.document,
          conformer(source, { [drawing.methyl]: 0.9 }, swap), quat);
        expect(outcome.status, `${label}: ${outcome.refusalReasons.join("; ")}`).toBe("committed");
        expect(refusals, label).toEqual([]);
        expect(await liveCanonical(flattened!), label).toBe(expected);
        expect(await canonical(flattened!.structure), label).toBe(expected);
      }
    }
  });

  it("the guard alone: the drawing with CH3 and Me exchanged in place is no stereo change", () => {
    const drawing = centreWithTwoMethyls();
    const molecule = moleculeOf(drawing.document);
    const methyl = atomAt(drawing.document, drawing.methyl), me = atomAt(drawing.document, drawing.me);
    const exchanged = applyPatches(drawing.document, [{ op: "updateObject", objectId: molecule.id, changes: {
      atoms: molecule.atoms.map(atom => atom.id === methyl.id ? { ...atom, x: me.x, y: me.y }
        : atom.id === me.id ? { ...atom, x: methyl.x, y: methyl.y } : atom)
    } }]);
    expect(guard(drawing.document, exchanged).refusals).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// (d), (e): real stereo stays guarded
// ---------------------------------------------------------------------------------------------

/** `document` with the 2D places of atoms `a` and `b` exchanged: what a flatten that lost the stereo would install. */
function exchangePlaces(document: ChemDraftDocument, a: string, b: string): ChemDraftDocument {
  const molecule = moleculeOf(document);
  const first = atomAt(document, a), second = atomAt(document, b);
  return applyPatches(document, [{ op: "updateObject", objectId: molecule.id, changes: {
    atoms: molecule.atoms.map(atom => atom.id === a ? { ...atom, x: second.x, y: second.y }
      : atom.id === b ? { ...atom, x: first.x, y: first.y } : atom)
  } }]);
}

describe("(d) CH3 against Et on the left carbon, drawn E", () => {
  it("is a real E/Z: a flatten forced to Z is refused, and so is the Z drawing at the commit guard", async () => {
    // CH3 above, Et below on the left carbon; typed CH3 on the right carbon, which is drawn upward:
    // Et (the higher-ranked left ligand) and the right CH3 sit on opposite sides, so E.
    const drawing = reportedDrawing(true, { upper: "CH3", lower: "Et" });
    const source = moleculeOf(drawing.document);
    const drawnE = await canonical("CC/C(C)=C/C");
    expect(await liveCanonical(source)).toBe(drawnE);
    expect(await liveCanonical(moleculeOf(exchangePlaces(drawing.document, drawing.upper, drawing.lower))))
      .toBe(await canonical("CC/C(C)=C\\C"));
    expect([...specifiedDoubleBondIdsForFlatten(source, perceiveDoubleBondStereoFromMolfile)!])
      .toEqual([bondBetween(drawing.document, drawing.left, drawing.right).id]);

    // The conformer forced to Z: the flatten refuses it.
    for (const { name, quat } of VIEWS) {
      const { outcome } = await spinFlatten(drawing.document, conformer(source, {}, [drawing.upper, drawing.lower]), quat);
      expect(outcome.status, name).toBe("refused");
      expect(outcome.refusalReasons.join("; "), name).toMatch(/double bond would (change|lose) its E\b|E\/Z/);
    }
    // And a flattened drawing that reached the commit with Z instead is refused by the guard.
    const { outcome, flattened } = await spinFlatten(drawing.document, conformer(source), VIEWS[0]!.quat);
    expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
    const flattenedDocument = { ...drawing.document, pages: [{ ...drawing.document.pages[0]!,
      objects: drawing.document.pages[0]!.objects.map(object => object.id === flattened!.id ? flattened! : object) }] };
    const forcedZ = exchangePlaces(flattenedDocument, drawing.upper, drawing.lower);
    expect(await liveCanonical(moleculeOf(forcedZ))).toBe(await canonical("CC/C(C)=C\\C"));
    const { refusals } = guard(drawing.document, forcedZ);
    expect(refusals).toHaveLength(1);
    const bond = bondBetween(drawing.document, drawing.left, drawing.right);
    const [from, to] = [bond.fromAtomId, bond.toAtomId].sort();
    expect(refusals[0]).toBe(`Cannot ${FLATTEN} without changing the chemistry of molecule "${source.id}": ` +
      `its double bond between atoms "${from}" and "${to}" would read Z instead of E.`);
  });
});

/** (R)-butan-2-ol: C1–C2(OH)–C3–C4, the OH typed, a wedge from C2 to C1. */
function typedButanol() {
  let document = firstBond("single");
  const grow = (from: string) => {
    const grown = growFrom(document, from);
    document = grown.document;
    return grown.atomId;
  };
  const c1 = "atom_001", c2 = "atom_002";
  const c3 = grow(c2);
  const c4 = grow(c3);
  const o = grow(c2);
  document = typeLabel(document, o, "OH");
  // The wedge's narrow end is the centre.
  const b = bondBetween(document, c1, c2);
  if (b.fromAtomId !== c2) {
    const molecule = moleculeOf(document);
    document = applyPatches(document, [{ op: "updateObject", objectId: molecule.id, changes: {
      bonds: molecule.bonds.map(bond => bond.id === b.id ? { ...bond, fromAtomId: c2, toAtomId: c1 } : bond)
    } }]);
  }
  document = wedge(document, b.id);
  return { document, c1, c2, c3, c4, o };
}

describe("(e) a real stereocentre carrying a typed OH", () => {
  it("is still refused when the flatten would invert it, by the flatten and by the commit guard", async () => {
    const drawing = typedButanol();
    const source = moleculeOf(drawing.document);
    const drawn = await liveCanonical(source);
    expect([await canonical("C[C@@H](O)CC"), await canonical("C[C@H](O)CC")]).toContain(drawn);
    // The conformer with the OH and the ethyl exchanged: the other hand.
    for (const { name, quat } of VIEWS) {
      const { outcome } = await spinFlatten(drawing.document, conformer(source, { [drawing.c1]: 0.9 }, [drawing.o, drawing.c3]), quat);
      expect(outcome.status, name).toBe("refused");
      expect(outcome.refusalReasons.join("; "), name).toMatch(/stereocent(er|re)/);
    }
    // A flattened drawing that reached the commit inverted is refused by the guard.
    const { outcome, flattened, refusals: clean } = await spinFlatten(drawing.document, conformer(source, { [drawing.c1]: 0.9 }), VIEWS[0]!.quat);
    expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
    expect(clean).toEqual([]);
    expect(await liveCanonical(flattened!)).toBe(drawn);
    const flattenedDocument = { ...drawing.document, pages: [{ ...drawing.document.pages[0]!,
      objects: drawing.document.pages[0]!.objects.map(object => object.id === flattened!.id ? flattened! : object) }] };
    const inverted = exchangePlaces(flattenedDocument, drawing.o, drawing.c3);
    expect(await liveCanonical(moleculeOf(inverted))).not.toBe(drawn);
    const { refusals } = guard(drawing.document, inverted);
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toMatch(new RegExp(`^Cannot apply "Flatten Spin 3D" without changing the chemistry of molecule "${source.id}": ` +
      `its atom "${drawing.c2}" would read as stereocentre ([RS]) instead of stereocentre (?!\\1)[RS]\\.$`));
  });
});

/** (R/S)-butan-2-ol drawn with four typed ligands on the centre: Et, Me, H and OH, the H wedged. */
function typedLigandButanol() {
  let document = firstBond("single");
  const centre = "atom_001";
  const grow = (from: string) => {
    const grown = growFrom(document, from);
    document = grown.document;
    return grown.atomId;
  };
  const et = "atom_002";
  const me = grow(centre);
  const oh = grow(centre);
  const h = grow(centre);
  document = typeLabel(document, et, "Et");
  document = typeLabel(document, me, "Me");
  document = typeLabel(document, oh, "OH");
  document = typeLabel(document, h, "H");
  document = wedge(document, bondBetween(document, centre, h).id);
  return { document, centre, et, me, oh, h };
}

describe("(e2) a real stereocentre whose four ligands are all typed: Et, Me, H, OH", () => {
  it("never commits an inversion: a flatten keeps the hand or is refused, and an inverted drawing is refused at the commit guard", async () => {
    const drawing = typedLigandButanol();
    const source = moleculeOf(drawing.document);
    const drawn = await liveCanonical(source);
    // The typed H is an atom of its own: butan-2-ol with that hydrogen explicit, one hand or the other.
    expect([await canonical("[H][C@](C)(O)CC"), await canonical("[H][C@@](C)(O)CC")]).toContain(drawn);
    const depth = { [drawing.h]: 0.9 };
    for (const { name, quat } of VIEWS) {
      const kept = await spinFlatten(drawing.document, conformer(source, depth), quat);
      expect(kept.outcome.status, `${name}: ${kept.outcome.refusalReasons.join("; ")}`).toBe("committed");
      expect(kept.refusals, name).toEqual([]);
      expect(await liveCanonical(kept.flattened!), name).toBe(drawn);
      // A conformer with Me and OH exchanged: the flatten either re-places the wedge so the drawing
      // keeps its hand (what it does here, before and after this change) or refuses; never inverts.
      const swapped = await spinFlatten(drawing.document, conformer(source, depth, [drawing.me, drawing.oh]), quat);
      if (swapped.outcome.status === "committed") {
        expect(swapped.refusals, name).toEqual([]);
        expect(await liveCanonical(swapped.flattened!), name).toBe(drawn);
      } else {
        expect(swapped.outcome.refusalReasons.join("; "), name).toMatch(/stereocent(er|re)/);
      }
    }
    const inverted = exchangePlaces(drawing.document, drawing.me, drawing.oh);
    expect(await liveCanonical(moleculeOf(inverted))).not.toBe(drawn);
    const { refusals } = guard(drawing.document, inverted);
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toMatch(new RegExp(`^Cannot apply "Flatten Spin 3D" without changing the chemistry of molecule "${source.id}": ` +
      `its atom "${drawing.centre}" would read as stereocentre ([RS]) instead of stereocentre (?!\\1)[RS]\\.$`));
  });
});
