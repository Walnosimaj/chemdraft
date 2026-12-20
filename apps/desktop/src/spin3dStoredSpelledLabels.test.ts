// A Spin 3D / Interactive 3D flatten stores the molecule's molfile (MoleculeObject.structure, saved in
// the .chemdraft file) in the storage spelling: a typed "OH" or "NH2" is written as O or N with its
// hydrogens, exactly as the hotkey atom is, so the stored copy and the live atoms name the same
// molecule; so is a group the live atoms write out as one atom ("Me", a methyl carbon). The stereo
// checks read the live atoms (groups written out, labels spelled) on both sides, never the storage
// spelling, so it can never refuse an unchanged molecule. Other group and unknown
// labels still store "*" and say so, and so does an element-symbol label the live atoms read as a
// group (a bonded typed "Ac" is acetyl, never actinium), while a lone one read as the element stores
// it; isotopes, a spelled radical and a V3000 copy store what the live atoms read; the CIP
// perception's R-group spelling is never reported as a stored-structure loss; and a file saved by
// 1.2.4 (a "*" molfile for a typed label) still spins and flattens.
import { beforeAll, describe, expect, it } from "vitest";
import {
  applyPatches, parseDocument, serializeDocument, type ChemDraftDocument, type MoleculeAtom, type MoleculeBond,
  type MoleculeObject, type ViewMatrix
} from "@chemdraft/chem-core";
import { perceiveDoubleBondStereoFromMolfile, perceiveStereoCentersFromMolfile } from "@chemdraft/ocl-adapter";
import { ensureRdkit } from "@chemdraft/rdkit-adapter";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import {
  analysisFacingStructure, applyChargeToolAtNativeAtom, assertSpin3dDocumentIdentity, createPhase4Document,
  flattenSpunMolecule, normalizeCommittedDocument, type FlattenSpunOutcome
} from "./documentWorkflow";
import { quatFromAxisAngle, quatIdentity, quatToViewMatrix } from "./interaction/rotation3d";
import { serializeSpin3dMolfile, serializeSpin3dStoredMolfile, Spin3dStereoReference } from "./interaction/spin3dStereo";

beforeAll(() => installNodeRdkitModuleLoader());

const STEREO_OPTIONS = {
  perceiveStereo: perceiveStereoCentersFromMolfile,
  perceiveDoubleBondStereo: perceiveDoubleBondStereoFromMolfile
};
const TILTED: ViewMatrix = quatToViewMatrix(quatFromAxisAngle([0, 1, 0], 25 * Math.PI / 180));

function atom(id: string, element: string, x: number, y: number, typed = false): MoleculeAtom {
  return { id, element, x, y, formalCharge: 0, ...(typed ? { labelLiteral: true } : {}) } as MoleculeAtom;
}

function bond(id: string, fromAtomId: string, toAtomId: string, extra: Partial<MoleculeBond> = {}): MoleculeBond {
  return { id, fromAtomId, toAtomId, order: "single", ...extra } as MoleculeBond;
}

function molecule(id: string, atoms: MoleculeAtom[], bonds: MoleculeBond[], structure = ""): MoleculeObject {
  return {
    id, type: "molecule", x: 0, y: 0, width: 200, height: 200, rotation: 0, style: {},
    structureFormat: "molfile-v2000", structure, atoms, bonds, superatoms: [], rGroups: []
  } as MoleculeObject;
}

function documentWith(mol: MoleculeObject): ChemDraftDocument {
  const base = createPhase4Document("Stored spelled labels");
  return normalizeCommittedDocument(applyPatches(base, [{ op: "addObject", pageId: base.pages[0]!.id, object: mol }]));
}

function moleculeIn(document: ChemDraftDocument, id: string): MoleculeObject {
  return document.pages.flatMap(page => page.objects).find((object): object is MoleculeObject =>
    object.type === "molecule" && object.id === id)!;
}

/** Document px → a math-frame (y-up) conformer, with an optional depth per atom. */
function coordsOf(mol: MoleculeObject, depth: Record<string, number> = {}, swap?: [string, string]): number[] {
  const position = new Map(mol.atoms.map(a => [a.id, a]));
  if (swap) {
    const [first, second] = swap;
    position.set(first, mol.atoms.find(a => a.id === second)!);
    position.set(second, mol.atoms.find(a => a.id === first)!);
  }
  return mol.atoms.flatMap(a => {
    const p = position.get(a.id)!;
    return [p.x / 20, -p.y / 20, depth[a.id] ?? 0];
  });
}

/** The V2000 atom symbols, one per molfile atom, in order. */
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

/** The live atoms as the app reads them (labels spelled, groups expanded). */
async function liveCanonical(mol: MoleculeObject): Promise<string> {
  return canonical(analysisFacingStructure(mol).structure);
}

/** Spin 3D's commit path: the RDKit stereo reference, the flatten, then the identity check the
 * commit runs on the normalized document it installs. */
async function spinFlatten(document: ChemDraftDocument, id: string, coords: number[], view = TILTED) {
  const source = moleculeIn(document, id);
  const stereoReference = new Spin3dStereoReference(await ensureRdkit(), source);
  const outcome: FlattenSpunOutcome = flattenSpunMolecule(document, id, coords, view, { ...STEREO_OPTIONS, stereoReference });
  const lossy = outcome.warnings.filter(warning => warning.code === "stored-structure-lossy");
  if (outcome.status !== "committed") return { outcome, lossy, stereoReference };
  const present = normalizeCommittedDocument(outcome.document);
  expect(() => assertSpin3dDocumentIdentity(document, present, stereoReference)).not.toThrow();
  return { outcome, lossy, stereoReference, flattened: moleculeIn(present, id) };
}

/** CH3-CH2-X with X typed, or the hotkey element. */
function ethylWith(id: string, end: string, typed: boolean) {
  return molecule(id, [atom("c1", "C", 100, 100), atom("c2", "C", 126, 85), atom("x", end, 152, 100, typed)],
    [bond("b1", "c1", "c2"), bond("b2", "c2", "x")]);
}

describe("Spin 3D flatten stores typed single-element labels spelled", () => {
  it.each([["OH", "O", "CCO"], ["NH2", "N", "CCN"]])(
    "typed %s: stored as %s, no stored-structure-lossy, stored and live copies both read %s", async (label, element, smiles) => {
      const typed = ethylWith(`typed-${label}`, label, true);
      const { outcome, lossy, flattened } = await spinFlatten(documentWith(typed), typed.id, coordsOf(typed));
      expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
      expect(lossy).toEqual([]);
      // The CIP perception's R-group spelling is never reported as a loss.
      expect(outcome.warnings.filter(warning => /R-group/.test(warning.message))).toEqual([]);
      // The label stays drawn as typed; the stored copy spells it.
      expect(flattened!.atoms.map(a => a.element)).toEqual(["C", "C", label]);
      expect(molfileSymbols(flattened!.structure)).toEqual(["C", "C", element]);
      const expected = await canonical(smiles);
      expect(await canonical(flattened!.structure)).toBe(expected);
      expect(await liveCanonical(flattened!)).toBe(expected);

      // The hotkey atom stores the same molecule.
      const hotkey = ethylWith(`hotkey-${element}`, element, false);
      const plain = await spinFlatten(documentWith(hotkey), hotkey.id, coordsOf(hotkey));
      expect(plain.outcome.status).toBe("committed");
      expect(plain.lossy).toEqual([]);
      expect(await canonical(plain.flattened!.structure)).toBe(expected);
    });

  it.each([["Ph"], ["OMe"], ["Xyz"]])("an unspellable %s label still stores \"*\" and warns stored-structure-lossy", async label => {
    const mol = ethylWith(`group-${label}`, label, true);
    const { outcome, lossy, flattened } = await spinFlatten(documentWith(mol), mol.id, coordsOf(mol));
    expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
    expect(molfileSymbols(flattened!.structure)).toEqual(["C", "C", "*"]);
    expect(lossy).toHaveLength(1);
    expect(lossy[0]!.message).toMatch(new RegExp(`^Atom label "${label}" is not an element symbol; written as a dummy atom \\(\\*\\)`));
    // One loss, from the storage write: no perception R-group note beside it.
    expect(outcome.warnings.filter(warning => /R-group/.test(warning.message))).toEqual([]);
  });
});

// (R)-butan-2-ol drawn with a typed "OH": C1-C2(OH)-C3-C4, a wedge from C2 to C1.
function butanol(id: string, structure?: (mol: MoleculeObject) => string): MoleculeObject {
  const mol = molecule(id, [
    atom("c1", "C", 100, 120), atom("c2", "C", 126, 105), atom("o", "OH", 126, 75, true),
    atom("c3", "C", 152, 120), atom("c4", "C", 178, 105)
  ], [
    bond("b1", "c2", "c1", { display: { bondStyle: "wedge" } }), bond("b2", "c2", "o"),
    bond("b3", "c2", "c3"), bond("b4", "c3", "c4")
  ]);
  return structure ? { ...mol, structure: structure(mol) } : mol;
}
// The wedged methyl sits toward the viewer in the conformer.
const BUTANOL_DEPTH = { c1: 0.9 };

describe("a typed label on a stereocenter", () => {
  it("flattens with its stereo kept and its stored copy spelled, with no perception note reported", async () => {
    const mol = butanol("butanol");
    const before = await liveCanonical(mol);
    expect(before).toBe(await canonical("C[C@@H](O)CC"));
    const { outcome, lossy, flattened } = await spinFlatten(documentWith(mol), mol.id, coordsOf(mol, BUTANOL_DEPTH));
    expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
    expect(lossy).toEqual([]);
    expect(outcome.warnings.filter(warning => /R-group/.test(warning.message))).toEqual([]);
    expect(molfileSymbols(flattened!.structure)).toEqual(["C", "C", "O", "C", "C"]);
    expect(await liveCanonical(flattened!)).toBe(before);
    expect(await canonical(flattened!.structure)).toBe(before);
  });
});

describe("a document saved by 1.2.4 (a \"*\" stored molfile for a typed label)", () => {
  it("opens, spins and flattens with no refusal, and the flatten stores the spelled copy", async () => {
    // 1.2.4 stored the stereo-check spelling: the typed OH as a dummy "*".
    const legacy = butanol("legacy", mol => serializeSpin3dMolfile(mol));
    expect(molfileSymbols(legacy.structure)).toEqual(["C", "C", "*", "C", "C"]);
    // Save and reopen it as a file, as the open path does.
    const saved = serializeDocument(documentWith(legacy));
    const opened = normalizeCommittedDocument(parseDocument(JSON.parse(saved)), { preserveElectronMarks: true });
    const source = moleculeIn(opened, legacy.id);
    expect(source.structure).toBe(legacy.structure);

    // Opening Spin 3D on it, before any flatten, reads it as unchanged.
    const reference = new Spin3dStereoReference(await ensureRdkit(), source);
    expect(reference.checkIdentity(source)).toBeUndefined();
    expect(reference.compare(source)).toEqual([]);
    expect(reference.checkGeometry(coordsOf(source, BUTANOL_DEPTH), true)).toBeUndefined();

    for (const view of [TILTED, quatToViewMatrix(quatFromAxisAngle([1, 0, 0], -30 * Math.PI / 180))]) {
      const { outcome, lossy, flattened } = await spinFlatten(opened, legacy.id, coordsOf(source, BUTANOL_DEPTH), view);
      expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
      expect(lossy).toEqual([]);
      expect(molfileSymbols(flattened!.structure)).toEqual(["C", "C", "O", "C", "C"]);
      const expected = await canonical("C[C@@H](O)CC");
      expect(await canonical(flattened!.structure)).toBe(expected);
      expect(await liveCanonical(flattened!)).toBe(expected);
    }
  });

  it("a stored copy that disagrees with the drawing is still caught", async () => {
    const mol = butanol("tampered");
    const reference = new Spin3dStereoReference(await ensureRdkit(), mol);
    const stored = serializeSpin3dStoredMolfile(mol);
    expect(reference.checkIdentity({ ...mol, structure: stored })).toBeUndefined();
    // The same atoms, but a stored molfile naming a different molecule (the O written as N).
    const wrong = serializeSpin3dStoredMolfile({ ...mol, atoms: mol.atoms.map(a => a.id === "o" ? { ...a, element: "NH2" } : a) });
    expect(reference.checkIdentity({ ...mol, structure: wrong })).toBe("the stored structure would not match the drawing");
  });
});

describe("equivalent CH3 and Me ligands", () => {
  // CH3 and Me on one alkene carbon, F on the other. CH3 and Me are both methyl, so this C=C has no
  // E/Z. A conformer may place the two methyls either way round: here they are swapped.
  const alkene = () => molecule("alkene", [
    atom("c1", "C", 100, 100), atom("c2", "C", 130, 100), atom("ch3", "CH3", 85, 74, true),
    atom("me", "Me", 85, 126, true), atom("f", "F", 145, 74)
  ], [
    bond("b1", "c1", "c2", { order: "double" }), bond("b2", "c1", "ch3"), bond("b3", "c1", "me"), bond("b4", "c2", "f")
  ]);

  it("the storage spelling writes Me as the methyl carbon the live atoms read, so it reads no E/Z either", async () => {
    const mol = alkene();
    const { flattened } = await spinFlatten(documentWith(mol), mol.id, coordsOf(mol, {}, ["ch3", "me"]), quatToViewMatrix(quatIdentity()));
    expect(flattened).toBeDefined();
    const expected = await canonical("CC(C)=CF");
    expect(await canonical(serializeSpin3dStoredMolfile(mol))).toBe(expected);
    expect(await canonical(serializeSpin3dStoredMolfile(flattened!))).toBe(expected);
    // The real molecule, with Me read as the methyl it is, is the same and has no E/Z.
    expect(await liveCanonical(flattened!)).toBe(await liveCanonical(mol));
    expect(await liveCanonical(mol)).toBe(expected);
  });

  it("a multi-atom group still stores \"*\", which can read an E/Z the live atoms do not: never the stereo comparison", async () => {
    // A typed "Et" beside a drawn ethyl on one alkene carbon: no E/Z, but the storage spelling keeps
    // Et a "*" (one molfile atom per drawn atom), which ranks apart from the drawn CH2CH3.
    const mol = molecule("ethyls", [
      atom("c1", "C", 100, 100), atom("c2", "C", 130, 100), atom("et", "Et", 85, 74, true),
      atom("ch2", "C", 85, 126), atom("ch3", "C", 59, 141), atom("f", "F", 145, 74)
    ], [
      bond("b1", "c1", "c2", { order: "double" }), bond("b2", "c1", "et"), bond("b3", "c1", "ch2"),
      bond("b4", "ch2", "ch3"), bond("b5", "c2", "f")
    ]);
    const expected = await canonical("CCC(CC)=CF");
    expect(await liveCanonical(mol)).toBe(expected);
    const before = await canonical(serializeSpin3dStoredMolfile(mol));
    expect(before).toMatch(/[/\\]/);
    for (const view of [quatToViewMatrix(quatIdentity()), TILTED]) {
      const { outcome, lossy, flattened } = await spinFlatten(documentWith(mol), mol.id, coordsOf(mol, {}, ["et", "ch2"]), view);
      expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
      expect(await canonical(serializeSpin3dStoredMolfile(flattened!))).not.toBe(before);
      expect(lossy.map(warning => warning.message)).toEqual([expect.stringMatching(/^Atom label "Et" is not an element symbol/)]);
      expect(await liveCanonical(flattened!)).toBe(expected);
    }
  });

  it.each([["front", quatToViewMatrix(quatIdentity())], ["tilted", TILTED]] as const)(
    "flattens with no stereo refusal (%s view)", async (_name, view) => {
      const mol = alkene();
      const { outcome, lossy, flattened } = await spinFlatten(documentWith(mol), mol.id, coordsOf(mol, {}, ["ch3", "me"]), view);
      expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
      // CH3 is spelled and Me is the methyl carbon it stands for: nothing is lost from the stored copy.
      expect(molfileSymbols(flattened!.structure)).toEqual(["C", "C", "C", "C", "F"]);
      expect(lossy).toEqual([]);
      const expected = await canonical("CC(C)=CF");
      expect(await liveCanonical(flattened!)).toBe(expected);
      expect(await canonical(flattened!.structure)).toBe(expected);
    });

  it("a CH3/Me center with a drawn wedge flattens with no stereo refusal", async () => {
    // C(CH3)(Me)(F)Cl: not a stereocenter (two methyls), though the storage spelling reads one.
    const mol = molecule("center", [
      atom("c", "C", 120, 100), atom("ch3", "CH3", 94, 85, true), atom("me", "Me", 146, 85, true),
      atom("f", "F", 120, 130), atom("cl", "Cl", 140, 120)
    ], [
      bond("b1", "c", "ch3"), bond("b2", "c", "me"), bond("b3", "c", "f", { display: { bondStyle: "wedge" } }), bond("b4", "c", "cl")
    ]);
    for (const swap of [undefined, ["ch3", "me"] as [string, string]]) {
      const { outcome, flattened } = await spinFlatten(documentWith(mol), mol.id, coordsOf(mol, { f: 0.9 }, swap));
      expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
      expect(await liveCanonical(flattened!)).toBe(await canonical("CC(C)(F)Cl"));
    }
  });
});

describe("an element-symbol label the live structure reads as a group", () => {
  // Bonded and typed, "Ac", "Pr" and "Ts" are acetyl, n-propyl and tosyl: the live atoms expand them
  // (`expandNativeMoleculeLabelGroups`). Stored as the element they would name actinium,
  // praseodymium and tennessine, so the stored copy keeps "*" and says so.
  it.each([
    ["Ac", "CCC(C)=O"], ["Pr", "CCCCC"], ["Ts", "CCS(=O)(=O)c1ccc(C)cc1"]
  ])("bonded typed %s stores \"*\" with stored-structure-lossy; the live reading is unchanged", async (label, smiles) => {
    const mol = ethylWith(`bonded-${label}`, label, true);
    const expected = await canonical(smiles);
    expect(await liveCanonical(mol)).toBe(expected);
    const { outcome, lossy, flattened } = await spinFlatten(documentWith(mol), mol.id, coordsOf(mol));
    expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
    expect(flattened!.atoms.map(a => a.element)).toEqual(["C", "C", label]);
    expect(molfileSymbols(flattened!.structure)).toEqual(["C", "C", "*"]);
    expect(await canonical(flattened!.structure)).toBe(await canonical("CC*"));
    expect(lossy).toHaveLength(1);
    expect(lossy[0]!.message).toMatch(new RegExp(
      `^Atom label "${label}" stands for a group here \\(the live structure reads it as the .+ group, not the element ${label}\\); written as a dummy atom \\(\\*\\)`
    ));
    expect(await liveCanonical(flattened!)).toBe(expected);
  });

  it.each([["Pr"], ["Ac"]])("a lone typed %s, read as the element, stores the element with no warning", async label => {
    const mol = molecule(`lone-${label}`, [atom("x", label, 100, 100, true)], []);
    const expected = await canonical(`[${label}]`);
    expect(await liveCanonical(mol)).toBe(expected);
    const warnings: string[] = [];
    const stored = serializeSpin3dStoredMolfile(mol, warnings);
    expect(molfileSymbols(stored)).toEqual([label]);
    expect(warnings).toEqual([]);
    expect(await canonical(stored)).toBe(expected);
  });
});

describe("isotopes, radicals and V3000 in the stored copy", () => {
  // A carbon-13 methyl is a "C" atom carrying the isotope field (as "[13CH3]" pastes, and as the
  // isotope command leaves it); the schema allows an isotope only on an element symbol, never on a
  // "CH3" label, and a typed literal "C" states no hydrogens.
  it.each([["implicit", {}], ["stated", { hydrogenCount: 3 }]] as const)(
    "a carbon-13 methyl (%s hydrogens) stores the isotope; stored and live canonical SMILES agree", async (_name, extra) => {
      const base = ethylWith(`c13-${_name}`, "C", false);
      const mol = { ...base, atoms: base.atoms.map(a => a.id === "x" ? { ...a, ...extra, isotope: 13 } : a) };
      const expected = await canonical("CC[13CH3]");
      expect(await liveCanonical(mol)).toBe(expected);
      const { outcome, lossy, flattened } = await spinFlatten(documentWith(mol), mol.id, coordsOf(mol));
      expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
      expect(lossy).toEqual([]);
      expect(flattened!.atoms[2]).toMatchObject({ element: "C", isotope: 13 });
      expect(molfileSymbols(flattened!.structure)).toEqual(["C", "C", "C"]);
      expect(flattened!.structure.split("\n")).toContain("M  ISO  1   3  13");
      expect(await canonical(flattened!.structure)).toBe(expected);
      expect(await liveCanonical(flattened!)).toBe(expected);
    });

  it("raw \"13CH3\" text, which the label grammar does not read, stores \"*\" with a warning", async () => {
    const mol = ethylWith("raw13", "13CH3", true);
    const { outcome, lossy, flattened } = await spinFlatten(documentWith(mol), mol.id, coordsOf(mol));
    expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
    expect(molfileSymbols(flattened!.structure)).toEqual(["C", "C", "*"]);
    expect(lossy.map(warning => warning.message)).toEqual([expect.stringMatching(/^Atom label "13CH3" is not an element symbol/)]);
    // The live reading numbers its dummy ("[1*]"); both copies leave the label unrepresented.
    expect(await canonical(flattened!.structure)).toBe(await canonical("CC*"));
    expect(await liveCanonical(flattened!)).toMatch(/^\[\d+\*\]CC$/);
  });

  // The molfile carries the radical on the spelled atom (an explicit valence for its hydrogens, an
  // M RAD record), and RDKit reads it with the same hydrogens and radical as the live atoms, so it is
  // stored spelled with no warning rather than as a placeholder.
  it("a typed radical CH2 stores spelled with its radical and no warning", async () => {
    const base = ethylWith("radical", "CH2", true);
    const document = normalizeCommittedDocument(applyChargeToolAtNativeAtom(documentWith(base), { kind: "radical-dot" }, {
      objectId: base.id, kind: "atom", atomId: "x", distanceToPointer: 0
    }));
    const mol = moleculeIn(document, base.id);
    expect(mol.atoms[2]).toMatchObject({ element: "CH2", markRadicals: 1 });
    const expected = await canonical("CC[CH2]");
    expect(await canonical(serializeSpin3dMolfile(mol))).not.toBe(expected);
    expect(await liveCanonical(mol)).toBe(expected);
    const { outcome, lossy, flattened } = await spinFlatten(document, mol.id, coordsOf(mol));
    expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
    expect(lossy).toEqual([]);
    expect(flattened!.atoms[2]).toMatchObject({ element: "CH2", markRadicals: 1 });
    expect(molfileSymbols(flattened!.structure)).toEqual(["C", "C", "C"]);
    expect(flattened!.structure.split("\n")).toContain("M  RAD  1   3   2");
    expect(await canonical(flattened!.structure)).toBe(expected);
    expect(await liveCanonical(flattened!)).toBe(expected);
  });

  // Calls the storage writer directly: a 1001-atom flatten through the 3D path is too slow for a unit test.
  it("a molecule past 999 atoms stores V3000 with the typed label spelled", async () => {
    const atoms = Array.from({ length: 1000 }, (_, i) => atom(`c${i}`, "C", 100 + i * 26, i % 2 ? 85 : 100));
    atoms.push(atom("o", "OH", 100 + 1000 * 26, 85, true));
    const bonds = atoms.slice(1).map((a, i) => bond(`b${i}`, atoms[i]!.id, a.id));
    const mol = molecule("long", atoms, bonds);
    const warnings: string[] = [];
    const stored = serializeSpin3dStoredMolfile(mol, warnings);
    expect(warnings).toEqual([]);
    expect(stored.split("\n")[3]).toContain("V3000");
    const atomLines = stored.split("\n").filter(line => /^M {2}V30 \d+ \S+ /.test(line) && !/BEGIN|END|COUNTS/.test(line));
    expect(atomLines).toHaveLength(1001 + 1000);
    expect(atomLines[1000]).toMatch(/^M {2}V30 1001 O /);
    const expected = await canonical(`${"C".repeat(1000)}O`);
    expect(await canonical(stored)).toBe(expected);
    expect(await liveCanonical(mol)).toBe(expected);
  });
});
