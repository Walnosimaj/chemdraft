// @vitest-environment node
// 1.2.5 lane M, stage 2 (Spin 3D identity): the identity check of Spin 3D and of a numeric X/Y rotation
// requires the rewritten atom anchor only for the marks the operation carries. An older bond-anchored
// mark that its stored charge proves, on a turned molecule the operation never touches, no longer
// refuses the Spin; a missing mark or a real owner change still does.
import { applyPatch, applyPatches, type ChemDraftDocument, type ElectronMarkObject, type MoleculeObject } from "@chemdraft/chem-core";
import { testMoleculeFromSmiles } from "@chemdraft/layout-engine/testing";
import { nativeSingleBondGraphMetadata, nativeSingleBondGraphSmiles, phase4Timestamp } from "@chemdraft/document-workflow-core";
import { perceiveStereoCentersFromMolfile } from "@chemdraft/ocl-adapter";
import { ensureRdkit, resetRdkitForTesting } from "@chemdraft/rdkit-adapter";
import { installRealRdkitModuleLoader } from "@chemdraft/rdkit-adapter/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assertSpin3dDocumentIdentity, attachSpin3dModelFromConformer, carryElectronMarksWithMovedAtoms, committedElectronMarkAtoms,
  committedNormalForm, flattenSpunMolecule, normalizeCommittedDocument
} from "./documentWorkflow";
import { PRESERVE_CHEMISTRY, policyChemistryRefusals } from "./commitChemistryGuard";
import { quatFromAxisAngle, quatToViewMatrix } from "./interaction/rotation3d";
import { Spin3dStereoReference } from "./interaction/spin3dStereo";
import { electronMarkDropFixture } from "./testSupport/electronMarkDropFixture";

let rdkit: Awaited<ReturnType<typeof ensureRdkit>>;
beforeAll(async () => {
  installRealRdkitModuleLoader();
  rdkit = await ensureRdkit();
});
afterAll(() => resetRdkitForTesting());

const objectById = <T extends ChemDraftDocument["pages"][number]["objects"][number]>(document: ChemDraftDocument, id: string) =>
  document.pages.flatMap(page => page.objects).find(object => object.id === id) as T;
const moleculeById = (document: ChemDraftDocument, id: string) => objectById<MoleculeObject>(document, id);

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

/**
 * Methanolate T, turned 90° on the page (stored O at (380, 500), drawn at (340, 540)), with an older
 * −1 mark anchored to its bond and centered at (380, 490): 10 px from the stored O and 64 px from the
 * drawn one, proven by O's stored −1, so its raw and commit owner is T's O.
 */
function turnedMoleculeWithLegacyMark(): { T: MoleculeObject; legacy: ElectronMarkObject } {
  const graph = testMoleculeFromSmiles("CO");
  const points = [[300, 500], [380, 500]];
  const atoms = graph.atoms.map((atom, index) => ({ ...atom, x: points[index][0], y: points[index][1],
    ...(atom.element === "O" ? { markCharge: -1, formalCharge: -1 } : {}) }));
  expect(atoms.map(atom => atom.element)).toEqual(["C", "O"]);
  const T: MoleculeObject = { id: "T", type: "molecule", x: 300, y: 500, width: 80, height: 0,
    rotation: 90, style: {}, atoms, bonds: graph.bonds, structureFormat: "smiles",
    structure: nativeSingleBondGraphSmiles(atoms, graph.bonds), chemistry: nativeSingleBondGraphMetadata(atoms, graph.bonds),
    superatoms: [], rGroups: [] };
  const legacy: ElectronMarkObject = { id: "legacy", type: "electron-mark", x: 374, y: 484, width: 12, height: 12,
    rotation: 0, style: {}, markKind: "charge", charge: -1,
    anchor: { kind: "bond", objectId: "T", bondId: graph.bonds[0].id } };
  return { T, legacy };
}

function drawing(where: "same page" | "second page"): ChemDraftDocument {
  const { document } = electronMarkDropFixture();
  const { T, legacy } = turnedMoleculeWithLegacyMark();
  const pageId = document.pages[0].id;
  const combined: ChemDraftDocument = where === "same page"
    ? applyPatches(document, [
      { op: "addObject", pageId, object: T },
      { op: "addObject", pageId, object: legacy }
    ], { now: phase4Timestamp })
    : { ...document, pages: [...document.pages, { ...document.pages[0], id: "page-2", objects: [T, legacy] }] };
  return normalizeCommittedDocument(combined, { preserveElectronMarks: true });
}

const placements = ["same page", "second page"] as const;

describe("Spin 3D requires the rewritten anchor only for the marks it carries", () => {
  it.each(placements)("an older proven bond-anchored mark on an untouched turned molecule (%s) does not refuse the Spin", (where) => {
    const opened = drawing(where);
    const legacy = objectById<ElectronMarkObject>(opened, "legacy");
    expect(legacy.anchor.kind).toBe("bond");
    const result = spin(opened, "boc_glycine");
    expect("refused" in result ? result : { flatten: result.flatten }).toEqual({ flatten: "committed" });
    const { after, stereoReference } = result as Extract<SpinResult, { after: ChemDraftDocument }>;

    const before = moleculeById(opened, "boc_glycine"), spun = moleculeById(after, "boc_glycine");
    expect(Math.max(...before.atoms.map((atom, index) =>
      Math.hypot(spun.atoms[index].x - atom.x, spun.atoms[index].y - atom.y)))).toBeGreaterThan(1);
    expect(moleculeById(after, "T")).toEqual(moleculeById(opened, "T"));
    expect(objectById(after, "legacy")).toEqual(legacy);
    expect(objectById<ElectronMarkObject>(after, "legacy").anchor.kind).toBe("bond");
    expect(spun.atoms[7]).toMatchObject({ element: "N", formalCharge: 1 });

    // A missing mark, or one moved out of every atom's radius, still changes its atom association.
    const removed = applyPatch(after, { op: "removeObject", objectId: "legacy" }, { now: phase4Timestamp });
    expect(() => assertSpin3dDocumentIdentity(opened, removed, stereoReference))
      .toThrow("the atom association of the charge mark legacy would change");
    const moved = applyPatch(after, { op: "updateObject", objectId: "legacy", changes: { x: 694, y: 94 } }, { now: phase4Timestamp });
    expect(() => assertSpin3dDocumentIdentity(opened, moved, stereoReference))
      .toThrow("the atom association of the charge mark legacy would change");
  });
});
