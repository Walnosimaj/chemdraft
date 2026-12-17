// @vitest-environment node
// 1.2.5 lane M, stage 2 (Spin 3D): a plain (non-explicit) atom link that an opened file keeps after its
// mark was moved off the atom is carried by Spin 3D with the commit owner, as Rotate Molecule and engine
// clean-up carry it. Before, Spin followed the stored link at any distance: it carried a mark the commit
// gives to benzene (or to no atom) with Boc-glycine's N, so the same selection was admitted by one
// command and refused by another, and Spin refused edits that Rotate commits.
import { applyPatch, applyPatches, type ChemDraftDocument, type ElectronMarkObject, type MoleculeObject } from "@chemdraft/chem-core";
import { transformPointForObject } from "@chemdraft/layout-engine";
import { phase4Timestamp, stereoPerceptionMolfile } from "@chemdraft/document-workflow-core";
import { perceiveStereoCentersFromMolfile, relayoutMolfile2D } from "@chemdraft/ocl-adapter";
import { ensureRdkit, resetRdkitForTesting } from "@chemdraft/rdkit-adapter";
import { installRealRdkitModuleLoader } from "@chemdraft/rdkit-adapter/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  applyNativeMoleculeEngineRelayout, assertSpin3dDocumentIdentity, attachSpin3dModelFromConformer, carriedElectronMarkPlacements,
  carryElectronMarksWithMovedAtoms, committedElectronMarkAssignments, committedElectronMarkAtoms, committedNormalForm,
  flattenSpunMolecule, nativeChargeMarkCenter, nativeMoleculeCenter, normalizeCommittedDocument, rotateDocumentObjectsAroundPoint,
  selectDocumentObjects, singleMoleculeSelection, singleMoleculeTransformSelection, spin3dCarriedElectronMarks,
  type NativeElectronMarkSpec
} from "./documentWorkflow";
import { resolveElectronMarksInSelectionTransform } from "./electronMarkDrop";
import { PRESERVE_CHEMISTRY, policyChemistryRefusals, selectionTransformChemistry } from "./commitChemistryGuard";
import { inspectStructureInWorker } from "./depiction2d/identityInspect";
import { quatFromAxisAngle, quatToViewMatrix } from "./interaction/rotation3d";
import { Spin3dStereoReference } from "./interaction/spin3dStereo";
import { electronMarkDropFixture } from "./testSupport/electronMarkDropFixture";
import { farFromEveryAtom, nearBenzeneAtom, staleAnchorDrawing } from "./testSupport/staleAnchorDrawing";

let rdkit: Awaited<ReturnType<typeof ensureRdkit>>;
beforeAll(async () => {
  installRealRdkitModuleLoader();
  rdkit = await ensureRdkit();
});
afterAll(() => resetRdkitForTesting());

const moleculeById = (document: ChemDraftDocument, id: string) =>
  document.pages[0].objects.find(object => object.type === "molecule" && object.id === id) as MoleculeObject;
const markById = (document: ChemDraftDocument, id: string) =>
  document.pages[0].objects.find(object => object.type === "electron-mark" && object.id === id) as ElectronMarkObject;

type SpinResult =
  | { flatten: "committed"; after: ChemDraftDocument; stereoReference: Spin3dStereoReference }
  | { flatten: string; refused: string | undefined; by?: "identity" | "guard" };

/** Spin 3D of molecule `id` by 180° about the view axis, committed as the app commits a flatten. */
function spin(document: ChemDraftDocument, id: string): SpinResult {
  const molecule = moleculeById(document, id);
  const coords3d = Float64Array.from(molecule.atoms.flatMap(atom => [atom.x / 20, -atom.y / 20, 0]));
  const orientation = quatFromAxisAngle([0, 0, 1], Math.PI);
  const stereoReference = new Spin3dStereoReference(rdkit, molecule);
  const outcome = flattenSpunMolecule(document, id, coords3d, quatToViewMatrix(orientation),
    { stereoReference, perceiveStereo: perceiveStereoCentersFromMolfile });
  if (outcome.status !== "committed") return { flatten: outcome.status, refused: outcome.refusalReasons[0] };
  const next = attachSpin3dModelFromConformer(outcome.document, id, { coords3d: outcome.depictionCoords3d ?? coords3d, orientation });
  const after = normalizeCommittedDocument(carryElectronMarksWithMovedAtoms(document, next, PRESERVE_CHEMISTRY));
  try {
    assertSpin3dDocumentIdentity(document, after, stereoReference);
  } catch (error) {
    return { flatten: "committed", refused: (error as Error).message, by: "identity" };
  }
  const refusals = policyChemistryRefusals(PRESERVE_CHEMISTRY, { before: document, next, after,
    normalize: committedNormalForm, markAtoms: committedElectronMarkAtoms });
  if (refusals.length > 0) return { flatten: "committed", refused: refusals[0], by: "guard" };
  expect(after).not.toBe(document);
  return { flatten: "committed", after, stereoReference };
}

/** The document a Spin committed; a refusal (with its reason) fails the test. */
function committedSpin(result: SpinResult): ChemDraftDocument {
  expect("refused" in result ? result : { flatten: result.flatten }).toEqual({ flatten: "committed" });
  return (result as { after: ChemDraftDocument }).after;
}

/** Rotate Molecule of `id` alone by 31° about its center, committed as the window commits it. */
function rotate(document: ChemDraftDocument, id: string): { after: ChemDraftDocument } {
  const selected = selectDocumentObjects(document, document.pages[0].id, [id]);
  const molecule = moleculeById(selected, id);
  const center = nativeMoleculeCenter(molecule);
  const result = resolveElectronMarksInSelectionTransform(selected,
    rotateDocumentObjectsAroundPoint(selected, [id], center, 31), { motion: "turn" });
  expect(result.refused).not.toBe(true);
  const next = result.document;
  const policy = selectionTransformChemistry("rotate", result.independentlyMovedMarkIds);
  const after = normalizeCommittedDocument(carryElectronMarksWithMovedAtoms(selected, next, policy));
  expect(policyChemistryRefusals(policy, { before: selected, next, after,
    normalize: committedNormalForm, markAtoms: committedElectronMarkAtoms })).toEqual([]);
  return { after };
}

/** Engine clean-up of `id` after bending it, on the preserving-open document (the existing clean-up case). */
function cleanUp(document: ChemDraftDocument, id: string): { before: ChemDraftDocument; after: ChemDraftDocument } {
  const molecule = moleculeById(document, id);
  const before = normalizeCommittedDocument(applyPatch(document, { op: "updateObject", objectId: id,
    changes: { atoms: molecule.atoms.map((atom, index) => ({ ...atom, x: atom.x + (index % 3) * 7, y: atom.y - (index % 2) * 9 })) } },
  { now: phase4Timestamp }), { preserveElectronMarks: true });
  const next = applyNativeMoleculeEngineRelayout(before, id, relayoutMolfile2D, { warnings: [] });
  const after = normalizeCommittedDocument(carryElectronMarksWithMovedAtoms(before, next, PRESERVE_CHEMISTRY));
  expect(policyChemistryRefusals(PRESERVE_CHEMISTRY, { before, next, after,
    normalize: committedNormalForm, markAtoms: committedElectronMarkAtoms })).toEqual([]);
  return { before, after };
}

interface MoleculeIdentity {
  id: string;
  atomCount: number;
  bondCount: number;
  atomIds: string[];
  bondIds: string[];
  atoms: Array<{ formalCharge: number | undefined; markCharge: number; markRadicals: number }>;
  canonicalSmiles?: string;
  formula?: string;
}

/** Each molecule's identity: its graph ids, its atoms' chemistry, and RDKit's reading when it is valid. */
function identity(document: ChemDraftDocument): MoleculeIdentity[] {
  return document.pages[0].objects.flatMap(object => {
    if (object.type !== "molecule") return [];
    const entry: MoleculeIdentity = {
      id: object.id, atomCount: object.atoms.length, bondCount: object.bonds.length,
      atomIds: object.atoms.map(atom => atom.id), bondIds: object.bonds.map(bond => bond.id),
      atoms: object.atoms.map(atom => ({ formalCharge: atom.formalCharge, markCharge: atom.markCharge ?? 0, markRadicals: atom.markRadicals ?? 0 }))
    };
    const inspection = inspectStructureInWorker(rdkit, stereoPerceptionMolfile(object), undefined, "topology");
    if (inspection.valid) Object.assign(entry, { canonicalSmiles: inspection.canonicalSmiles, formula: inspection.formula });
    return [entry];
  });
}

const atomStatesOnly = ({ canonicalSmiles: _smiles, formula: _formula, ...entry }: MoleculeIdentity) => entry;

const specs: Array<[string, NativeElectronMarkSpec]> = [
  ["+1 charge", { kind: "charge", charge: 1 }],
  ["radical dot", { kind: "radical-dot" }]
];
const places: Array<"near" | "far"> = ["near", "far"];

/** The consistent (or older, inconsistent) stale-anchor drawing with its objects bound. */
function drawing(spec: NativeElectronMarkSpec, near: boolean, consistent: boolean) {
  const stale = staleAnchorDrawing(spec, near ? nearBenzeneAtom : farFromEveryAtom, undefined, { consistent });
  const { document } = stale;
  const A = moleculeById(document, stale.moleculeId), B = moleculeById(document, stale.benzeneId);
  const mark = markById(document, stale.markId);
  const N = A.atoms[7];
  return { ...stale, A, B, mark, N };
}

describe("Spin, Rotate and clean-up carry the same plain atom anchor beyond its radius", () => {
  describe.each(specs)("%s", (_name, spec) => {
    it.each(places)("%s", (where) => {
      const near = where === "near";
      const { document, A, B, mark, N } = drawing(spec, near, true);
      const opened = identity(document);
      const radical = spec.kind === "radical-dot";

      // The opened chemistry: A's N carries nothing; near, benzene's first atom carries the mark.
      expect(N.element).toBe("N");
      expect([N.formalCharge, N.markCharge ?? 0, N.markRadicals ?? 0]).toEqual([0, 0, 0]);
      if (near) {
        const first = B.atoms[0];
        expect(radical ? [first.formalCharge, first.markRadicals] : [first.formalCharge, first.markCharge])
          .toEqual(radical ? [0, 1] : [1, 1]);
      } else {
        for (const atom of B.atoms) {
          expect([atom.formalCharge, atom.markCharge, atom.markRadicals]).toEqual([0, undefined, undefined]);
        }
      }
      const [openedA, openedB] = [opened.find(entry => entry.id === A.id)!, opened.find(entry => entry.id === B.id)!];
      expect([openedA.canonicalSmiles, openedA.formula]).toEqual(["CC(C)(C)OC(=O)NCC(=O)O", "C7H13NO4"]);
      if (!near) expect([openedB.canonicalSmiles, openedB.formula]).toEqual(["c1ccccc1", "C6H6"]);
      const view = (entries: MoleculeIdentity[]) => entries.map(entry => near && entry.id === B.id ? atomStatesOnly(entry) : entry);
      const owner = near ? { objectId: B.id, atomId: B.atoms[0].id } : undefined;
      expect(committedElectronMarkAssignments(document.pages[0]).anchorByMarkId.get(mark.id)).toEqual(owner);

      const results: Array<[string, ChemDraftDocument]> = [
        ["spin", committedSpin(spin(document, A.id))],
        ["rotate", rotate(document, A.id).after],
        ["clean-up", cleanUp(document, A.id).after]
      ];
      for (const [command, after] of results) {
        expect(moleculeById(after, A.id).atoms.map(atom => [atom.x, atom.y]), command)
          .not.toEqual(A.atoms.map(atom => [atom.x, atom.y]));
        expect(nativeChargeMarkCenter(markById(after, mark.id)), command).toEqual(nativeChargeMarkCenter(mark));
        expect(view(identity(after)), command).toEqual(view(opened));
        expect(committedElectronMarkAssignments(after.pages[0]).anchorByMarkId.get(mark.id), command).toEqual(owner);
      }
    });
  });
});

describe("positive control: Spin and Rotate of benzene carry the near mark it owns", () => {
  it.each(specs)("%s", (_name, spec) => {
    const { document, A, B, mark, N } = drawing(spec, true, true);
    expect(mark.anchor).toEqual({ kind: "atom", objectId: A.id, atomId: N.id });
    expect(mark.atomAssociation).toBeUndefined();
    const first = B.atoms[0];
    expect(committedElectronMarkAssignments(document.pages[0]).anchorByMarkId.get(mark.id)).toEqual({ objectId: B.id, atomId: first.id });

    const results: Array<[string, ChemDraftDocument]> = [
      ["spin", committedSpin(spin(document, B.id))],
      ["rotate", rotate(document, B.id).after]
    ];
    for (const [command, after] of results) {
      const benzene = moleculeById(after, B.id);
      expect(benzene.atoms.map(atom => [atom.x, atom.y]), command).not.toEqual(B.atoms.map(atom => [atom.x, atom.y]));
      const carried = markById(after, mark.id);
      expect(carried.anchor, command).toMatchObject({ kind: "atom", objectId: B.id, atomId: first.id });
      if (command === "spin") expect(carried.atomAssociation).toBe("explicit");
      const atom = transformPointForObject(benzene, benzene.atoms.find(candidate => candidate.id === first.id)!);
      const center = nativeChargeMarkCenter(carried);
      expect(Math.hypot(center.x - atom.x, center.y - atom.y), command).toBeCloseTo(12, 6);
    }
  });
});

describe("Spin and Rotate fold a selection with the stale-anchored mark the same way", () => {
  describe.each(specs)("%s", (_name, spec) => {
    it.each(places)("%s", (where) => {
      const near = where === "near";
      const { select, A, B, mark } = drawing(spec, near, true);
      const withMark = select([A.id, mark.id]);
      expect(singleMoleculeSelection(withMark)).toEqual({ objectIds: [A.id, mark.id], uncarriedMarkIds: [mark.id] });
      expect(singleMoleculeSelection(withMark)).toEqual(singleMoleculeTransformSelection(withMark));
      const alone = select([A.id]);
      expect(singleMoleculeSelection(alone)).toEqual({ objectIds: [A.id], uncarriedMarkIds: [] });
      expect(singleMoleculeTransformSelection(alone)).toEqual({ objectIds: [A.id], uncarriedMarkIds: [] });
      if (near) {
        const benzene = select([B.id, mark.id]);
        expect(singleMoleculeSelection(benzene)).toEqual({ objectIds: [B.id], uncarriedMarkIds: [] });
        expect(singleMoleculeTransformSelection(benzene)).toEqual({ objectIds: [B.id], uncarriedMarkIds: [] });
      }
    });
  });
});

describe("a plain link to a missing atom keeps today's Spin answer", () => {
  it("is listed with its stored atom, placed nowhere, and folded into its molecule", () => {
    const fixture = electronMarkDropFixture();
    const A = moleculeById(fixture.document, "boc_glycine");
    const source = fixture.document.pages[0].objects.find(object => object.type === "electron-mark") as ElectronMarkObject;
    const N = fixture.nitrogen;
    expect(source.anchor).toMatchObject({ kind: "atom", objectId: A.id, atomId: N.id });
    expect(A.atoms.find(atom => atom.id === N.id)).toMatchObject({ formalCharge: 1, markCharge: 1 });
    const document = applyPatch(fixture.document, { op: "updateObject", objectId: source.id, changes: {
      anchor: { kind: "atom", objectId: A.id, atomId: "ghost" }, atomAssociation: undefined,
      x: N.x - source.width / 2, y: N.y - source.height / 2 } }, { now: phase4Timestamp });
    const page = document.pages[0];
    const mark = markById(document, source.id);
    expect(mark.anchor).toEqual({ kind: "atom", objectId: A.id, atomId: "ghost" });
    expect(mark.atomAssociation).toBeUndefined();
    const select = (ids: string[]) => selectDocumentObjects(document, page.id, ids);

    expect(spin3dCarriedElectronMarks(page, A.id)).toEqual([{ mark, atomId: "ghost" }]);
    const placements = carriedElectronMarkPlacements(page, A, A);
    expect(placements).toBeInstanceOf(Map);
    expect(placements.has(mark.id)).toBe(false);
    expect(singleMoleculeSelection(select([A.id, mark.id]))).toEqual({ objectIds: [A.id], uncarriedMarkIds: [] });
  });
});

describe("an inconsistent older file (N still stores the mark) keeps today's outcome", () => {
  it.each(places)("%s: Spin refuses after a committed flatten; Rotate and clean-up commit", (where) => {
    const { document, A, N } = drawing({ kind: "charge", charge: 1 }, where === "near", false);
    expect(N).toMatchObject({ element: "N", formalCharge: 1, markCharge: 1 });
    const kept = structuredClone(document);
    expect(spin(document, A.id)).toEqual({ flatten: "committed", refused: `the formal charge on atom ${N.id} would change`, by: "identity" });
    expect(document).toEqual(kept);
    // rotate() and cleanUp() assert no refusal and no guard refusal; here the commit must also move A.
    const center = nativeMoleculeCenter(A);
    const turn = (31 * Math.PI) / 180;
    const rotated = moleculeById(rotate(document, A.id).after, A.id);
    expect(rotated.atoms.map(atom => atom.id)).toEqual(A.atoms.map(atom => atom.id));
    A.atoms.forEach((atom, index) => {
      const start = transformPointForObject(A, atom);
      const end = transformPointForObject(rotated, rotated.atoms[index]);
      const dx = start.x - center.x, dy = start.y - center.y;
      expect(end.x).toBeCloseTo(center.x + dx * Math.cos(turn) - dy * Math.sin(turn), 6);
      expect(end.y).toBeCloseTo(center.y + dx * Math.sin(turn) + dy * Math.cos(turn), 6);
    });
    const cleanedRun = cleanUp(document, A.id);
    const bent = moleculeById(cleanedRun.before, A.id);
    const cleaned = moleculeById(cleanedRun.after, A.id);
    expect(cleaned.atoms.map(atom => atom.id)).toEqual(A.atoms.map(atom => atom.id));
    // Compare with the bent atoms the relayout receives, so a relayout that does nothing fails.
    expect(cleaned.atoms.some((atom, index) => Math.hypot(atom.x - bent.atoms[index].x, atom.y - bent.atoms[index].y) > 1e-6)).toBe(true);
  });
});

describe("kept on purpose: a point lone pair and an explicit link to a missing atom", () => {
  it("lists a point lone pair with N for Spin; Rotate leaves it uncarried", () => {
    const fixture = electronMarkDropFixture();
    const A = moleculeById(fixture.document, "boc_glycine");
    const N = fixture.nitrogen;
    const pageId = fixture.document.pages[0].id;
    const document = applyPatches(fixture.document, [{ op: "addObject", pageId, object: {
      id: "pair", type: "electron-mark", markKind: "lone-pair", anchor: { kind: "point" },
      x: N.x - 4, y: N.y + 12 - 4, width: 8, height: 8, rotation: 0, style: {} } }], { now: phase4Timestamp });
    const page = document.pages[0];
    const pair = markById(document, "pair");
    expect(pair.atomAssociation).toBeUndefined();
    const select = (ids: string[]) => selectDocumentObjects(document, page.id, ids);
    const charge = page.objects.find(object => object.type === "electron-mark" && object.id !== pair.id) as ElectronMarkObject;
    expect(charge.anchor).toEqual({ kind: "atom", objectId: A.id, atomId: N.id });
    expect(spin3dCarriedElectronMarks(page, A.id)).toEqual([{ mark: charge, atomId: N.id }, { mark: pair, atomId: N.id }]);
    expect(singleMoleculeTransformSelection(select([A.id, pair.id])))
      .toEqual({ objectIds: [A.id, pair.id], uncarriedMarkIds: [pair.id] });
  });

  it("folds an explicit link to a missing atom into its molecule for Spin; Rotate refuses it", () => {
    const fixture = electronMarkDropFixture();
    const A = moleculeById(fixture.document, "boc_glycine");
    const source = fixture.document.pages[0].objects.find(object => object.type === "electron-mark") as ElectronMarkObject;
    const document = applyPatch(fixture.document, { op: "updateObject", objectId: source.id, changes: {
      anchor: { kind: "atom", objectId: A.id, atomId: "ghost" }, atomAssociation: "explicit" } }, { now: phase4Timestamp });
    const page = document.pages[0];
    const mark = markById(document, source.id);
    const select = (ids: string[]) => selectDocumentObjects(document, page.id, ids);
    expect(singleMoleculeSelection(select([A.id, mark.id]))).toEqual({ objectIds: [A.id], uncarriedMarkIds: [] });
    expect(singleMoleculeTransformSelection(select([A.id, mark.id])))
      .toEqual({ objectIds: [A.id, mark.id], uncarriedMarkIds: [mark.id] });
  });
});
