// Shared helpers for the benzene fusion tests (job pk-b-02): build fixtures, fuse by the ring tool
// or the A-key hotkey, and read the product. Not a test file itself.
import type { ChemDraftDocument, MoleculeAtom, MoleculeBond, MoleculeObject } from "@chemdraft/chem-core";
import { moleculeSmiles } from "@chemdraft/document-workflow-core";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { computeStructureIdentifiers } from "@chemdraft/rdkit-adapter/identifiers";
import {
  applyNativeTemplatePlacementPlan,
  copyAsMolfile,
  createPhase4Document,
  getSelectedMolecule,
  insertNativeMolfileMolecule,
  insertNativeTemplateMolecule,
  insertSmilesMolecule,
  nativeBenzeneFusionInspection,
  nativeRingHotkeyFuseAtBondTarget,
  nativeRingHotkeyOrientationPoint,
  nativeTemplatePlacementResult,
  type NativeMoleculeDeleteTarget
} from "../documentWorkflow";

export const canonical = (graph: MoleculeObject) => moleculeSmiles(graph, 0, [], computeStructureIdentifiers);

export function moleculeById(document: ChemDraftDocument, id: string): MoleculeObject {
  const molecule = document.pages[0]?.objects.find((object): object is MoleculeObject =>
    object.id === id && object.type === "molecule"
  );
  if (!molecule) throw new Error(`molecule ${id} missing`);
  return molecule;
}

export type Fixture = { document: ChemDraftDocument; molecule: MoleculeObject };

export function fromSmiles(smiles: string): Fixture {
  const document = insertSmilesMolecule(
    createPhase4Document(`Benzene fusion ${smiles}`),
    { x: 400, y: 400 },
    depictSmiles2D(smiles),
    smiles
  );
  const molecule = document.pages[0]?.objects.find((object): object is MoleculeObject => object.type === "molecule");
  if (!molecule) throw new Error(`no molecule for ${smiles}`);
  return { document, molecule };
}

export async function canonicalOfSmiles(smiles: string): Promise<{ smiles: string; formula: string | undefined }> {
  const { molecule } = fromSmiles(smiles);
  return { smiles: await canonical(molecule), formula: molecule.chemistry?.formula };
}

/** The fixture with one bond replaced (a style, a stereo marker, an order). */
export function withBond(fixture: Fixture, bondId: string, change: (bond: MoleculeBond) => MoleculeBond): Fixture {
  const molecule = { ...fixture.molecule, bonds: fixture.molecule.bonds.map((bond) => bond.id === bondId ? change(bond) : bond) };
  return { document: replaceMolecule(fixture.document, molecule), molecule };
}

/** The fixture with one atom replaced. */
export function withAtom(fixture: Fixture, atomId: string, change: (atom: MoleculeAtom) => MoleculeAtom): Fixture {
  const molecule = { ...fixture.molecule, atoms: fixture.molecule.atoms.map((atom) => atom.id === atomId ? change(atom) : atom) };
  return { document: replaceMolecule(fixture.document, molecule), molecule };
}

function replaceMolecule(document: ChemDraftDocument, molecule: MoleculeObject): ChemDraftDocument {
  return {
    ...document,
    pages: document.pages.map((page) => ({
      ...page,
      objects: page.objects.map((object) => object.id === molecule.id ? molecule : object)
    }))
  };
}

/** A molecule with a radical carbon (markRadicals) read back through the native MOL importer. */
export function fromSmilesWithMolRadical(smiles: string, atomNumber: number): Fixture {
  const { document } = fromSmiles(smiles);
  const molfile = copyAsMolfile(document, "v2000");
  if (!molfile) throw new Error("no molfile");
  const withRadical = molfile.replace(/M {2}END/, `M  RAD  1 ${String(atomNumber).padStart(3)}   2\nM  END`);
  const next = insertNativeMolfileMolecule(createPhase4Document("Radical"), { x: 400, y: 400 }, withRadical, "molfile-v2000");
  const molecule = next.pages[0]?.objects.find((object): object is MoleculeObject => object.type === "molecule");
  if (!molecule) throw new Error("no radical molecule");
  return { document: next, molecule };
}

/** A template benzene, then benzene fused by the ring tool onto each listed bond in turn. */
export function templateSequence(bondIds: readonly string[]): Fixture[] {
  let document = insertNativeTemplateMolecule(createPhase4Document("Benzene sequence"), { x: 400, y: 360 }, "benzene");
  const steps: Fixture[] = [];
  for (const bondId of bondIds) {
    const molecule = getSelectedMolecule(document)!;
    steps.push({ document, molecule });
    const result = fuse("tool", document, molecule, molecule.bonds.find((bond) => bond.id === bondId)!);
    document = result.document;
  }
  steps.push({ document, molecule: getSelectedMolecule(document)! });
  return steps;
}

export function bondTarget(molecule: MoleculeObject, bond: MoleculeBond): NativeMoleculeDeleteTarget {
  return {
    objectId: molecule.id,
    kind: "bond",
    bondId: bond.id,
    fromAtomId: bond.fromAtomId,
    toAtomId: bond.toAtomId,
    distanceToPointer: 0
  } as NativeMoleculeDeleteTarget;
}

/** A page point on the side of the bond facing away from the molecule, as a user would click. */
export function outsidePoint(molecule: MoleculeObject, bond: MoleculeBond) {
  const from = molecule.atoms.find((atom) => atom.id === bond.fromAtomId)!;
  const to = molecule.atoms.find((atom) => atom.id === bond.toAtomId)!;
  const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const centre = molecule.atoms.reduce(
    (sum, atom) => ({ x: sum.x + atom.x / molecule.atoms.length, y: sum.y + atom.y / molecule.atoms.length }),
    { x: 0, y: 0 }
  );
  let away = { x: mid.x - centre.x, y: mid.y - centre.y };
  if (Math.hypot(away.x, away.y) < 1e-3) away = { x: -(to.y - from.y), y: to.x - from.x };
  const length = Math.hypot(away.x, away.y);
  return { x: mid.x + (away.x / length) * 6, y: mid.y + (away.y / length) * 6 };
}

export type Route = "tool" | "hotkey";
export const routes: Route[] = ["tool", "hotkey"];

export type Fusion = {
  fused?: MoleculeObject;
  refused: boolean;
  refusal?: string;
  document: ChemDraftDocument;
  fusionWarning?: string;
  /** Added atoms, when the fusion committed onto the molecule. */
  addedAtomIds: string[];
};

export function fuse(route: Route, document: ChemDraftDocument, molecule: MoleculeObject, bond: MoleculeBond): Fusion {
  const target = bondTarget(molecule, bond);
  const added = (fused: MoleculeObject) => fused.atoms.filter((atom) => !molecule.atoms.some((old) => old.id === atom.id)).map((atom) => atom.id);
  if (route === "hotkey") {
    const result = nativeRingHotkeyFuseAtBondTarget(document, target, "benzene");
    if (result.refusal) return { refused: true, refusal: result.refusal, document: result.document, addedAtomIds: [] };
    const fused = moleculeById(result.document, molecule.id);
    return { refused: false, document: result.document, fused, fusionWarning: result.fusionWarning, addedAtomIds: added(fused) };
  }
  const point = outsidePoint(molecule, bond);
  const { plan, refusal } = nativeTemplatePlacementResult(document, { point, target }, "benzene");
  const next = plan ? applyNativeTemplatePlacementPlan(document, plan) : document;
  if (plan?.kind !== "fuse-bond" && plan?.kind !== "fused-closure") {
    return { refused: true, refusal: refusal ?? plan?.fallbackReason, document: next, addedAtomIds: [] };
  }
  const fused = moleculeById(next, molecule.id);
  return { refused: false, document: next, fused, fusionWarning: plan.fusionWarning, addedAtomIds: added(fused) };
}

/** The pure inspection of the same fusion the route performs (same click point). */
export function inspect(route: Route, molecule: MoleculeObject, bond: MoleculeBond) {
  const from = molecule.atoms.find((atom) => atom.id === bond.fromAtomId)!;
  const to = molecule.atoms.find((atom) => atom.id === bond.toAtomId)!;
  const point = route === "tool" ? outsidePoint(molecule, bond) : nativeRingHotkeyOrientationPoint(molecule, from, to);
  return nativeBenzeneFusionInspection(molecule, bond.id, point);
}

export const statusTexts = {
  overfilled: "Fused ring is not benzene: a ring carbon has too many bonds. Check the structure.",
  dashed: "Fused ring is not benzene: it closes through a dashed (coordination) bond. Check the structure.",
  heteroatom: "Fused ring is not benzene: it passes through an atom that is not carbon. Check the structure.",
  exocyclic: "Fused ring is not benzene: a ring carbon's double bond points out of the ring. Check the structure.",
  charged: "Fused ring is not benzene: a charged or radical ring carbon has no double bond. Check the structure.",
  sp3: "Fused ring is not benzene: a ring carbon has no double bond (sp3). Check the structure.",
  generic: "Fused ring is not benzene. Check the structure."
} as const;
