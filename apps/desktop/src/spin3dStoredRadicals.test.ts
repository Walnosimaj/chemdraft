// A Spin 3D flatten stores a typed single-element label that carries radical electrons spelled: the
// element, an explicit valence for its hydrogens, the charge, and an M RAD record (2 = one unpaired
// electron, 3 = two). The live atoms (analysisFacingStructure) read the same label the same way.
// These tests run RDKit on both copies and compare the species by canonical SMILES and by the typed
// atom's total hydrogens, radical electrons and formal charge, read from RDKit's molecule, so the
// stored copy can never name a different radical than the drawing.
import { beforeAll, describe, expect, it } from "vitest";
import {
  applyPatches, type ChemDraftDocument, type MoleculeAtom, type MoleculeBond, type MoleculeObject, type ViewMatrix
} from "@chemdraft/chem-core";
import { perceiveDoubleBondStereoFromMolfile, perceiveStereoCentersFromMolfile } from "@chemdraft/ocl-adapter";
import { ensureRdkit } from "@chemdraft/rdkit-adapter";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import {
  analysisFacingStructure, applyChargeToolAtNativeAtom, assertSpin3dDocumentIdentity, createPhase4Document,
  flattenSpunMolecule, normalizeCommittedDocument, type FlattenSpunOutcome
} from "./documentWorkflow";
import { quatFromAxisAngle, quatToViewMatrix } from "./interaction/rotation3d";
import { serializeSpin3dStoredMolfile, Spin3dStereoReference } from "./interaction/spin3dStereo";

beforeAll(() => installNodeRdkitModuleLoader());

const STEREO_OPTIONS = {
  perceiveStereo: perceiveStereoCentersFromMolfile,
  perceiveDoubleBondStereo: perceiveDoubleBondStereoFromMolfile
};
const TILTED: ViewMatrix = quatToViewMatrix(quatFromAxisAngle([0, 1, 0], 25 * Math.PI / 180));

function atom(id: string, element: string, x: number, y: number, typed = false): MoleculeAtom {
  return { id, element, x, y, formalCharge: 0, ...(typed ? { labelLiteral: true } : {}) } as MoleculeAtom;
}

function bond(id: string, fromAtomId: string, toAtomId: string): MoleculeBond {
  return { id, fromAtomId, toAtomId, order: "single" } as MoleculeBond;
}

function molecule(id: string, atoms: MoleculeAtom[], bonds: MoleculeBond[]): MoleculeObject {
  return {
    id, type: "molecule", x: 0, y: 0, width: 200, height: 200, rotation: 0, style: {},
    structureFormat: "molfile-v2000", structure: "", atoms, bonds, superatoms: [], rGroups: []
  } as MoleculeObject;
}

function documentWith(mol: MoleculeObject): ChemDraftDocument {
  const base = createPhase4Document("Stored radicals");
  return normalizeCommittedDocument(applyPatches(base, [{ op: "addObject", pageId: base.pages[0]!.id, object: mol }]));
}

function moleculeIn(document: ChemDraftDocument, id: string): MoleculeObject {
  return document.pages.flatMap(page => page.objects).find((object): object is MoleculeObject =>
    object.type === "molecule" && object.id === id)!;
}

function coordsOf(mol: MoleculeObject): number[] {
  return mol.atoms.flatMap(a => [a.x / 20, -a.y / 20, 0]);
}

function molfileSymbols(molfile: string): string[] {
  const lines = molfile.split("\n");
  const count = Number(lines[3]!.slice(0, 3));
  return lines.slice(4, 4 + count).map(line => line.slice(31, 34).trim());
}

type RdkitAtomFacts = { smiles: string; hydrogens: number; radicals: number; charge: number };

/** What RDKit reads from a structure: the canonical SMILES and, for the atom at `index`, its total
 * hydrogens (implicit plus explicit H neighbours), radical electrons and formal charge. */
async function rdkitFacts(structure: string, index: number): Promise<RdkitAtomFacts> {
  const mol = (await ensureRdkit()).get_mol(structure, JSON.stringify({ removeHs: false }));
  if (!mol) throw new Error("RDKit could not read the structure");
  try {
    const json = JSON.parse(mol.get_json!()) as {
      molecules: { atoms: { z: number; impHs?: number; chg?: number; nRad?: number }[]; bonds: { atoms: [number, number] }[] }[];
    };
    const m = json.molecules[0]!;
    const a = m.atoms[index]!;
    const explicitH = m.bonds.filter(b => b.atoms.includes(index))
      .filter(b => m.atoms[b.atoms[0] === index ? b.atoms[1] : b.atoms[0]]!.z === 1).length;
    return { smiles: mol.get_smiles!(), hydrogens: (a.impHs ?? 0) + explicitH, radicals: a.nRad ?? 0, charge: a.chg ?? 0 };
  } finally { mol.delete(); }
}

/** The CH3-CH2-X chain with X typed (`bonded`), or a lone typed atom. */
function chainWith(id: string, label: string, bonded: boolean): MoleculeObject {
  return bonded
    ? molecule(id, [atom("c1", "C", 100, 100), atom("c2", "C", 126, 85), atom("x", label, 152, 100, true)],
      [bond("b1", "c1", "c2"), bond("b2", "c2", "x")])
    : molecule(id, [atom("x", label, 100, 100, true)], []);
}

type Spec = { radicalDots: number; charge?: 1 };

/** The app's own way of putting radical electrons and a charge on a typed label: the radical-dot and
 * charge tools, each press placing a mark that normalization turns into markRadicals / formalCharge. */
function withMarks(mol: MoleculeObject, spec: Spec): ChemDraftDocument {
  let document = documentWith(mol);
  const target = { objectId: mol.id, kind: "atom", atomId: "x", distanceToPointer: 0 } as const;
  if (spec.charge) document = applyChargeToolAtNativeAtom(document, spec.charge, target);
  for (let i = 0; i < spec.radicalDots; i++) {
    document = applyChargeToolAtNativeAtom(document, { kind: "radical-dot" }, target);
  }
  return normalizeCommittedDocument(document);
}

async function flatten(document: ChemDraftDocument, id: string) {
  const source = moleculeIn(document, id);
  const stereoReference = new Spin3dStereoReference(await ensureRdkit(), source);
  const outcome: FlattenSpunOutcome = flattenSpunMolecule(document, id, coordsOf(source), TILTED, { ...STEREO_OPTIONS, stereoReference });
  if (outcome.status !== "committed") return { outcome };
  const present = normalizeCommittedDocument(outcome.document);
  expect(() => assertSpin3dDocumentIdentity(document, present, stereoReference)).not.toThrow();
  return { outcome, flattened: moleculeIn(present, id) };
}

type Case = {
  name: string; label: string; bonded: boolean; spec: Spec;
  /** The typed atom as drawn: its hydrogens, radical electrons, charge. */
  expected: { hydrogens: number; radicals: number; charge: number };
  /** The stored molfile's RAD code for it. */
  radCode: number;
  smiles: string;
};

const CASES: Case[] = [
  { name: "bonded CH2 with one radical (control)", label: "CH2", bonded: true, spec: { radicalDots: 1 },
    expected: { hydrogens: 2, radicals: 1, charge: 0 }, radCode: 2, smiles: "CC[CH2]" },
  { name: "bonded CH with two radical electrons", label: "CH", bonded: true, spec: { radicalDots: 2 },
    expected: { hydrogens: 1, radicals: 2, charge: 0 }, radCode: 3, smiles: "CC[CH]" },
  { name: "bonded NH with one radical", label: "NH", bonded: true, spec: { radicalDots: 1 },
    expected: { hydrogens: 1, radicals: 1, charge: 0 }, radCode: 2, smiles: "CC[NH]" },
  { name: "lone OH with one radical", label: "OH", bonded: false, spec: { radicalDots: 1 },
    expected: { hydrogens: 1, radicals: 1, charge: 0 }, radCode: 2, smiles: "[OH]" },
  { name: "bonded NH2 with +1 charge and one radical", label: "NH2", bonded: true, spec: { radicalDots: 1, charge: 1 },
    expected: { hydrogens: 2, radicals: 1, charge: 1 }, radCode: 2, smiles: "CC[NH2+]" }
];

describe("Spin 3D flatten: a radical on a typed label survives in the stored copy (checked in RDKit)", () => {
  it.each(CASES)("$name: stored and live atoms read the same species", async ({ label, bonded, spec, expected, radCode }) => {
    const mol = chainWith(`radical-${label}`, label, bonded);
    const document = withMarks(mol, spec);
    const drawn = moleculeIn(document, mol.id);
    const index = drawn.atoms.findIndex(a => a.id === "x");
    // The tools left the radicals and charge on the typed atom, which is what is being stored.
    expect(drawn.atoms[index]).toMatchObject({ element: label, markRadicals: spec.radicalDots });
    // (markCharge is the mark's share of formalCharge, not an addition to it.)
    expect(drawn.atoms[index]!.formalCharge).toBe(spec.charge ?? 0);

    const live = await rdkitFacts(analysisFacingStructure(drawn).structure, index);
    expect(live).toMatchObject(expected);

    const { outcome, flattened } = await flatten(document, mol.id);
    expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
    expect(outcome.refusalReasons).toEqual([]);
    expect(outcome.warnings.filter(warning => warning.code === "stored-structure-lossy")).toEqual([]);
    expect(flattened!.atoms[index]).toMatchObject({ element: label, markRadicals: spec.radicalDots });
    // Spelled: the element symbol, never a dummy atom.
    expect(molfileSymbols(flattened!.structure)[index]).toBe(label.replace(/H\d*$/, ""));
    expect(flattened!.structure.split("\n")).toContain(`M  RAD  1${String(index + 1).padStart(4)}${String(radCode).padStart(4)}`);

    const stored = await rdkitFacts(flattened!.structure, index);
    expect(stored).toMatchObject(expected);
    expect(stored.smiles).toBe(live.smiles);
    // The flattened atoms read as before the flatten.
    expect(await rdkitFacts(analysisFacingStructure(flattened!).structure, index)).toEqual(live);
  });

  it("the smiles each case names are the ones RDKit reads (guards the table above)", async () => {
    for (const c of CASES) {
      const mol = chainWith(`smiles-${c.label}`, c.label, c.bonded);
      const drawn = moleculeIn(withMarks(mol, c.spec), mol.id);
      const live = await rdkitFacts(analysisFacingStructure(drawn).structure, drawn.atoms.findIndex(a => a.id === "x"));
      const reference = (await ensureRdkit()).get_mol(c.smiles)!;
      try { expect(live.smiles).toBe(reference.get_smiles!()); } finally { reference.delete(); }
    }
  });

  // The V3000 writer is called directly: a 1001-atom flatten through the 3D path is too slow.
  it("a molecule past 999 atoms stores V3000 with the radical label spelled (RAD= on the atom line)", async () => {
    const chain = Array.from({ length: 1000 }, (_, i) => atom(`c${i}`, "C", 100 + i * 26, i % 2 ? 85 : 100));
    const end = { ...atom("x", "CH2", 100 + 1000 * 26, 85, true), markRadicals: 1 } as MoleculeAtom;
    const atoms = [...chain, end];
    const bonds = atoms.slice(1).map((a, i) => bond(`b${i}`, atoms[i]!.id, a.id));
    const mol = molecule("long-radical", atoms, bonds);
    const warnings: string[] = [];
    const stored = serializeSpin3dStoredMolfile(mol, warnings);
    expect(warnings).toEqual([]);
    expect(stored.split("\n")[3]).toContain("V3000");
    const endLine = stored.split("\n").find(line => /^M {2}V30 1001 /.test(line))!;
    expect(endLine).toMatch(/^M {2}V30 1001 C /);
    expect(endLine).toMatch(/ RAD=2/);

    const live = await rdkitFacts(analysisFacingStructure(mol).structure, 1000);
    const storedFacts = await rdkitFacts(stored, 1000);
    expect(live).toMatchObject({ hydrogens: 2, radicals: 1, charge: 0 });
    expect(storedFacts).toMatchObject({ hydrogens: 2, radicals: 1, charge: 0 });
    expect(storedFacts.smiles).toBe(live.smiles);
  });

  // MDL radical codes stop at two unpaired electrons. Three has no code, so the writer omits the RAD
  // record and warns. The stored copy still reads as the same species: the explicit valence (one
  // hydrogen on a carbon) leaves RDKit three unpaired electrons to infer, so nothing differs. Pinned
  // here: the warning is raised by the writer, and the species is identical in RDKit.
  it("a lone CH with three radical electrons: RAD omitted with a warning, same species in RDKit", async () => {
    const mol = chainWith("three", "CH", false);
    const document = withMarks(mol, { radicalDots: 3 });
    const drawn = moleculeIn(document, mol.id);
    expect(drawn.atoms[0]!.markRadicals).toBe(3);
    const live = await rdkitFacts(analysisFacingStructure(drawn).structure, 0);
    expect(live).toEqual({ smiles: "[CH]", hydrogens: 1, radicals: 3, charge: 0 });

    const writerWarnings: string[] = [];
    const stored = serializeSpin3dStoredMolfile(drawn, writerWarnings);
    expect(writerWarnings).toEqual([expect.stringMatching(/3 radical electrons.*radical property was omitted/)]);
    expect(stored.split("\n").some(line => line.startsWith("M  RAD"))).toBe(false);
    expect(await rdkitFacts(stored, 0)).toEqual(live);

    // Through the flatten: committed, the same species stored, and the drawing keeps all three electrons.
    const { outcome, flattened } = await flatten(document, mol.id);
    expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
    expect(outcome.warnings.some(warning => /radical/i.test(warning.message)), "the omitted RAD record is reported").toBe(true);
    expect(flattened!.atoms[0]).toMatchObject({ element: "CH", markRadicals: 3 });
    expect(await rdkitFacts(flattened!.structure, 0)).toEqual(live);
  });
});
