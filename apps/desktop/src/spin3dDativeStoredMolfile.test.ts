/**
 * A typed NH3, OH2 or BH3 on a dashed (dative) bond, opened and flattened in Spin 3D, with real RDKit.
 *
 * A dashed bond counts zero valence at both ends, and no molfile RDKit reads keeps it with both ends'
 * hydrogens (V2000 has no such bond; a CTfile coordination bond counts at the acceptor). For the one drawing
 * `supportedDativeContact` names, the stereo reference and the stored copy leave that bond out and list the two
 * sides as separate fragments; the reference first proves no stereo and no atom value is lost, or refuses. The
 * drawing keeps the bond, its ends and its direction, and the engine input is the text it always was.
 *
 * Drawn from a structure file (the app's importer), the bond dashed by the bond style command, the label typed
 * through the Text tool's path; embedded as the conformer worker does; flattened and guarded as the window does.
 * Formulas and hydrogen counts are counted by hand.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { admitParsedDocument, moleculeToMolfileV3000, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { compositionFromRdkitJson, ensureRdkit, resetRdkitForTesting, type RdkitJson, type RdkitMinimalModule } from "@chemdraft/rdkit-adapter";
import {
  applyNativeBondDisplayStyleTarget, assertSpin3dDocumentIdentity, attachSpin3dModelFromConformer, createNativeSavePayload, createPhase4Document,
  flattenSpunMolecule, insertNativeMolfileMolecule, normalizeCommittedDocument, openNativeDocument, spin3dModelCoordsForMolecule, validSpin3dModelFor
} from "./documentWorkflow";
import { overfilledSpelledLabelFlattenRefusal, supportedDativeContact } from "./interaction/overfilledSpelledLabels";
import { quatToViewMatrix } from "./interaction/rotation3d";
import { hasSpin3dStereoCandidates, serializeSpin3dMolfile, serializeSpin3dStoredMolfile, Spin3dStereoReference } from "./interaction/spin3dStereo";
import { conformerMolfile, embedAsTheWorker, loadEngines, moleculeOf, openRefusals, spinFlatten, typeLabel, withMolecule } from "./spin3dOpenStereoLabels.testkit";

vi.setConfig({ testTimeout: 120_000 });
beforeAll(loadEngines);
afterAll(() => resetRdkitForTesting());

type AtomSpec = [element: string, x: number, y: number];
type BondSpec = [from: number, to: number, order?: 1 | 2, wedge?: 0 | 1 | 6];
interface Drawing {
  atoms: AtomSpec[];
  /** 0-based; the bonds in `dashed` run as given, donor first. */
  bonds: BondSpec[];
  dashed: number[];
  /** Typed labels by atom, typed after the bonds are dashed. */
  typed: Record<number, string>;
  isotopes?: Record<number, number>;
  /** Other stored atom values, by atom. */
  values?: Record<number, Partial<MoleculeObject["atoms"][number]>>;
}

function draw({ atoms, bonds, dashed, typed, isotopes = {}, values = {} }: Drawing): ChemDraftDocument {
  const f = (value: number) => value.toFixed(4).padStart(10);
  const i3 = (value: number) => String(value).padStart(3);
  const molfile = ["", "  ChemDraft", "", `${i3(atoms.length)}${i3(bonds.length)}  0  0  0  0  0  0  0  0999 V2000`,
    ...atoms.map(([element, x, y]) => `${f(x)}${f(y)}${f(0)} ${element.padEnd(3)} 0  0  0  0  0  0  0  0  0  0  0  0`),
    ...bonds.map(([from, to, order = 1, wedge = 0]) => `${i3(from + 1)}${i3(to + 1)}${i3(order)}${i3(wedge)}`), "M  END"].join("\n");
  let document = insertNativeMolfileMolecule(createPhase4Document("Dative"), { x: 300, y: 300 }, molfile, "molfile-v2000");
  const ids = moleculeOf(document).atoms.map(atom => atom.id);
  for (const index of dashed) {
    const bond = moleculeOf(document).bonds[index]!;
    document = normalizeCommittedDocument(applyNativeBondDisplayStyleTarget(document, { objectId: moleculeOf(document).id, kind: "bond",
      bondId: bond.id, fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, distanceToPointer: 0 }, "dashed"));
  }
  for (const [index, label] of Object.entries(typed)) document = typeLabel(document, ids[Number(index)]!, label);
  const molecule = moleculeOf(document);
  document = normalizeCommittedDocument(withMolecule(document, { ...molecule,
    atoms: molecule.atoms.map((atom, index) => ({ ...atom, ...(isotopes[index] ? { isotope: isotopes[index] } : {}), ...values[index] })) }));
  const drawn = moleculeOf(document);
  dashed.forEach(index => {
    expect(drawn.bonds[index]!.display?.bondStyle).toBe("dashed");
    expect([drawn.bonds[index]!.fromAtomId, drawn.bonds[index]!.toAtomId]).toEqual(bonds[index]!.slice(0, 2).map(at => ids[at as number]));
  });
  return document;
}

/** One end of a bond, either way round. */
const either = (donor: boolean, label: number, partner: number): BondSpec => donor ? [label, partner] : [partner, label];

/** CH3-CH=CH-P with `label` on P by a dashed bond; the last heavy atom before P is `spacer` or P itself. */
function alkene(label: string, partner: string, trans: boolean, donor: boolean, isotopes?: Record<number, number>): Drawing {
  const side = trans ? -0.75 : 0.75;
  // CH3 above the C=C's left end; the right substituent below it (trans) or above it (cis).
  const base: AtomSpec[] = [["C", -1.3, 0.75], ["C", 0, 0], ["C", 1.34, 0], ["C", 2.64, side]];
  if (partner === "C") {
    return { atoms: [...base, ["C", 3.94, side + (trans ? 0.75 : -0.75)]], bonds: [[0, 1], [1, 2, 2], [2, 3], either(donor, 4, 3)],
      dashed: [3], typed: { 4: label }, isotopes };
  }
  return { atoms: [...base, [partner, 3.94, 0], ["C", 5.24, side]], bonds: [[0, 1], [1, 2, 2], [2, 3], [3, 4], either(donor, 5, 4)],
    dashed: [4], typed: { 5: label }, isotopes };
}

/** HO-C*H(Et)-CH2 with NH3 on the CH2: a stereocentre that is one with or without the dashed bond. */
const carbinol = (wedge: 1 | 6, donor = true): Drawing => ({
  atoms: [["C", 0, 0], ["O", 0, 1.5], ["C", -1.3, -0.75], ["C", -2.6, 0], ["C", 1.3, -0.75], ["C", 2.6, 0]],
  bonds: [[0, 1, 1, wedge], [0, 2], [2, 3], [0, 4], either(donor, 5, 4)], dashed: [4], typed: { 5: "NH3" }
});

const hexagon = (x: number, y: number): AtomSpec[] => [0, 1, 2, 3, 4, 5].map(i =>
  ["C", x + 1.4 * Math.cos(i * Math.PI / 3), y + 1.4 * Math.sin(i * Math.PI / 3)]);

/** Kekulé benzyl: C6H5-CH2 with NH3. */
const benzyl: Drawing = {
  atoms: [...hexagon(0, 0), ["C", 2.9, 0], ["C", 3.65, 1.3]],
  bonds: [[0, 1, 2], [1, 2], [2, 3, 2], [3, 4], [4, 5, 2], [5, 0], [0, 6], [7, 6]], dashed: [7], typed: { 7: "NH3" }
};
/** Cyclopent-3-enyl-CH2 with NH3, a wedge on the ring carbon's outer bond: no stereocentre, so it is decorative. */
const cyclopentenyl: Drawing = {
  atoms: [["C", 0, 0], ["C", -0.9, 1.2], ["C", -2.3, 0.75], ["C", -2.3, -0.75], ["C", -0.9, -1.2], ["C", 1.5, 0], ["C", 2.25, 1.3]],
  bonds: [[0, 1], [1, 2], [2, 3, 2], [3, 4], [4, 0], [0, 5, 1, 1], [5, 6]], dashed: [6], typed: { 6: "NH3" }
};

async function readAtoms(structure: string) {
  const mol = (await ensureRdkit()).get_mol(structure, JSON.stringify({ removeHs: false }));
  if (!mol) throw new Error(`RDKit could not read ${structure}`);
  try {
    const json = JSON.parse(mol.get_json!()) as RdkitJson;
    const defaults = json.defaults?.atom ?? {};
    return {
      smiles: mol.get_smiles!(), formula: compositionFromRdkitJson(json).formula,
      atoms: json.molecules[0]!.atoms.map(atom => ({ z: atom.z ?? defaults.z, h: atom.impHs ?? defaults.impHs ?? 0,
        charge: atom.chg ?? defaults.chg ?? 0, isotope: atom.isotope ?? defaults.isotope ?? 0, radicals: atom.nRad ?? defaults.nRad ?? 0 })),
      bonds: json.molecules[0]!.bonds.map(bond => bond.atoms)
    };
  } finally { mol.delete(); }
}

const graphOf = (molecule: MoleculeObject) => ({
  atoms: molecule.atoms.map(({ id, element, formalCharge, isotope, markRadicals, labelLiteral, hydrogenCount }) =>
    ({ id, element, formalCharge, isotope, markRadicals, labelLiteral, hydrogenCount })),
  bonds: molecule.bonds.map(bond => [bond.id, bond.order]),
  dashed: molecule.bonds.filter(bond => bond.display?.bondStyle === "dashed").map(bond => [bond.id, bond.fromAtomId, bond.toAtomId])
});
const reference = async (document: ChemDraftDocument, rdkit?: RdkitMinimalModule) =>
  new Spin3dStereoReference(rdkit ?? await ensureRdkit(), moleculeOf(document));
const SEEDS = [42, 1, 2, 3, 4, 5];

describe("a typed NH3, OH2 or BH3 on a dashed bond opens, flattens and passes the commit guard", () => {
  // [name, drawing, stored SMILES (hand written), formula, H on the partner, H on the label, partner name]
  const cases: [string, Drawing, string, string, number, number, string][] = [
    ["H3N→CH2, trans", alkene("NH3", "C", true, true), "C/C=C/C.N", "C4H11N", 3, 3, "C4"],
    ["CH2→NH3 as the bond tool draws it, trans", alkene("NH3", "C", true, false), "C/C=C/C.N", "C4H11N", 3, 3, "C4"],
    ["H3N→CH2, cis", alkene("NH3", "C", false, true), "C/C=C\\C.N", "C4H11N", 3, 3, "C4"],
    ["CH2→NH3, cis", alkene("NH3", "C", false, false), "C/C=C\\C.N", "C4H11N", 3, 3, "C4"],
    ["H2O→BH2", alkene("OH2", "B", true, true), "BC/C=C/C.O", "C4H11BO", 2, 2, "B5"],
    ["H3B→NH2", alkene("BH3", "N", true, true), "B.C/C=C/CN", "C4H12BN", 2, 3, "N5"],
    ["NH2→BH3", alkene("BH3", "N", true, false), "B.C/C=C/CN", "C4H12BN", 2, 3, "N5"],
    ["H3B→OH", alkene("BH3", "O", true, true), "B.C/C=C/CO", "C4H11BO", 1, 3, "O5"],
    ["H3N→13CH2", alkene("NH3", "C", true, true, { 3: 13 }), "C/C=C/[13CH3].N", "C3[13C]H11N", 3, 3, "C4"],
    // O toward the viewer, H away: O (top), ethyl (lower left), CH3 (lower right) run counter-clockwise, so S.
    ["a stereocentre, wedge", carbinol(1), "CC[C@H](C)O.N", "C4H13NO", 3, 3, "C5"],
    ["a stereocentre, hash, drawn into the NH3", carbinol(6, false), "CC[C@@H](C)O.N", "C4H13NO", 3, 3, "C5"],
    ["Kekulé benzyl", benzyl, "Cc1ccccc1.N", "C7H11N", 3, 3, "C7"],
    ["a ring double bond and a decorative wedge", cyclopentenyl, "CC1CC=CC1.N", "C6H13N", 3, 3, "C6"]
  ];

  it.each(cases)("%s", async (_name, drawing, smiles, formula, partnerH, labelH, partnerName) => {
    const document = draw(drawing);
    const source = moleculeOf(document);
    const before = structuredClone(document);
    const [labelText, labelIndex] = [Object.values(drawing.typed)[0]!, Number(Object.keys(drawing.typed)[0])];
    const partnerIndex = Number(partnerName.slice(1)) - 1;
    const contact = supportedDativeContact(source)!;
    expect(contact).toMatchObject({ label: labelText, labelAtomId: source.atoms[labelIndex]!.id, partnerAtomId: source.atoms[partnerIndex]!.id });
    expect(hasSpin3dStereoCandidates(source)).toBe(true);
    const stereo = await reference(document);
    expect(stereo.omittedContact).toEqual(contact);

    // The engine input: one "*", and RDKit embeds it at every seed within the reference's stereo.
    const molfile = conformerMolfile(source);
    expect(molfile).toContain(" V2000");
    expect(molfile.split("\n").slice(4, 4 + source.atoms.length).filter(line => line.slice(31, 34).trim() === "*")).toHaveLength(1);
    let coords: Float64Array | undefined;
    for (const seed of SEEDS) {
      const conformer = await embedAsTheWorker(molfile, source.atoms.length, seed);
      expect(openRefusals(stereo, conformer), `seed ${seed}`).toEqual([]);
      coords ??= conformer.refined;
    }

    const { outcome, refusals, flattened } = spinFlatten(document, stereo, coords!);
    expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
    expect(refusals).toEqual([]);
    // The full message, for the window's status, and nothing else lost.
    expect(outcome.warnings.filter(warning => warning.code === "stored-structure-lossy")).toEqual([{
      code: "stored-structure-lossy",
      message: `V2000 has no coordination bond type: the dashed bond between "${labelText}" and ${partnerName} is left out of the stored copy, ` +
        "which lists them as separate fragments so both keep their hydrogens. The drawing keeps the bond."
    }]);
    // The drawing: every atom, bond, order and the dashed bond's direction as drawn; the source untouched.
    expect(graphOf(flattened!)).toEqual(graphOf(source));
    expect(document).toEqual(before);

    // The stored copy: V2000, every atom in place, the one bond missing, both ends' hydrogens as counted by hand.
    expect(flattened!.structureFormat).toBe("molfile-v2000");
    expect(flattened!.structure).toContain(" V2000");
    const stored = await readAtoms(flattened!.structure);
    expect(stored.smiles).toBe((await readAtoms(smiles)).smiles);
    expect(stored.formula).toBe(formula);
    expect(stored.atoms).toHaveLength(source.atoms.length);
    expect(stored.bonds).toHaveLength(source.bonds.length - 1);
    expect(stored.bonds.some(pair => pair.includes(labelIndex))).toBe(false);
    const z = { C: 6, N: 7, O: 8, B: 5 } as Record<string, number>;
    expect(stored.atoms[partnerIndex]).toEqual({ z: z[partnerName[0]!], h: partnerH, charge: 0, isotope: drawing.isotopes?.[partnerIndex] ?? 0, radicals: 0 });
    expect(stored.atoms[labelIndex]).toEqual({ z: z[labelText[0]!], h: labelH, charge: 0, isotope: 0, radicals: 0 });

    // The flattened drawing opens again.
    expect((await reference(withMolecule(document, flattened!))).checkIdentity(flattened!)).toBeUndefined();
  });

  it("holds the drawn stereo: an exchanged alkene end and a mirrored centre are refused, the document untouched", async () => {
    const trans = draw(alkene("NH3", "C", true, false));
    const centre = draw(carbinol(1));
    for (const [document, invert, message] of [
      // Mirroring a planar alkene keeps E/Z, so the twin's own conformer stands for the wrong one there.
      [trans, async () => {
        const cis = moleculeOf(draw(alkene("NH3", "C", false, false)));
        return (await embedAsTheWorker(conformerMolfile(cis), cis.atoms.length, 42)).refined;
      }, "the C2=C3 double bond would change its E geometry"],
      [centre, async () => {
        const source = moleculeOf(centre);
        const { refined } = await embedAsTheWorker(conformerMolfile(source), source.atoms.length, 42);
        return refined.map((value, index) => index % 3 === 2 ? -value : value);
      }, "the stereocenter at C1 would invert"]
    ] as const) {
      const before = structuredClone(document);
      const stereo = await reference(document);
      const coords = await invert();
      expect(stereo.checkGeometry(coords)).toBe(message);
      const outcome = flattenSpunMolecule(document, moleculeOf(document).id, coords, quatToViewMatrix({ x: 0, y: 0, z: 0, w: 1 }), { stereoReference: stereo });
      expect(outcome.status).toBe("refused");
      expect(outcome.refusalReasons).toEqual([`${message} from this view. Rotate slightly and try again.`]);
      expect(outcome.document).toBe(document);
      expect(document).toEqual(before);
    }
  });

  it("the twins are different drawings to the reference", async () => {
    const [trans, cis] = [true, false].map(side => draw(alkene("NH3", "C", side, true)));
    const [up, down] = ([1, 6] as const).map(wedge => draw(carbinol(wedge)));
    for (const [one, other] of [[trans!, cis!], [up!, down!]]) {
      const stereo = await reference(one!);
      const drawn = moleculeOf(one!);
      const stored = { ...drawn, structure: serializeSpin3dStoredMolfile(drawn, undefined, { omitBondId: stereo.omittedContact!.bondId }) };
      expect(stereo.checkIdentity(stored)).toBeUndefined();
      const twin = { ...stored, atoms: moleculeOf(one!).atoms.map((atom, i) => ({ ...atom, x: moleculeOf(other!).atoms[i]!.x, y: moleculeOf(other!).atoms[i]!.y })),
        bonds: moleculeOf(one!).bonds.map((bond, i) => ({ ...bond, display: moleculeOf(other!).bonds[i]!.display })) };
      expect(stereo.checkIdentity(twin)).toMatch(/would (change|invert)/);
    }
  });
});

/** The real engine with atom `index` of every molecule reported with `change`. */
const misreading = (rdkit: RdkitMinimalModule, index: number, change: object) => ({
  ...rdkit,
  get_mol: (...args: Parameters<RdkitMinimalModule["get_mol"]>) => {
    const mol = rdkit.get_mol(...args);
    return mol && new Proxy(mol, { get(target, key) {
      const value = Reflect.get(target, key) as unknown;
      if (key === "get_json") return () => {
        const json = JSON.parse(target.get_json!()) as RdkitJson;
        Object.assign(json.molecules[0]!.atoms[index]!, change);
        return JSON.stringify(json);
      };
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    } });
  }
}) as RdkitMinimalModule;

describe("the omitted bond is compared, never taken on trust", () => {
  it("refuses a drawing whose dashed bond was turned round, made solid or removed", async () => {
    const document = draw(alkene("NH3", "C", true, false));
    const source = moleculeOf(document);
    const stereo = await reference(document);
    const change = (edit: (bond: MoleculeObject["bonds"][number]) => MoleculeObject["bonds"]) =>
      ({ ...source, bonds: source.bonds.flatMap(bond => bond.id === stereo.omittedContact!.bondId ? edit(bond) : [bond]) });
    for (const changed of [
      change(bond => [{ ...bond, fromAtomId: bond.toAtomId, toAtomId: bond.fromAtomId }]),
      change(bond => [{ ...bond, display: undefined }]),
      change(() => [])
    ]) {
      expect(stereo.checkIdentity(changed)).toBe('the dashed bond between "NH3" and C4 would change');
      expect(() => stereo.compare(changed)).toThrow('the dashed bond between "NH3" and C4 would change');
    }
  });

  it("leaves out no bond but the verified one", () => {
    const source = moleculeOf(draw(alkene("NH3", "C", true, false)));
    expect(() => serializeSpin3dStoredMolfile(source, undefined, { omitBondId: source.bonds[0]!.id })).toThrow(/can't be left out/);
    const outside = moleculeOf(draw(alkene("NH2", "C", true, false)));
    expect(() => serializeSpin3dStoredMolfile(outside, undefined, { omitBondId: outside.bonds[3]!.id })).toThrow(/can't be left out/);
  });

  it("refuses a stored copy that says something else", async () => {
    const document = draw(alkene("NH3", "C", true, false));
    const stereo = await reference(document);
    const source = moleculeOf(document);
    const bondId = stereo.omittedContact!.bondId;
    const stored = serializeSpin3dStoredMolfile(source, undefined, { omitBondId: bondId });
    expect(stereo.checkIdentity({ ...source, structure: stored })).toBeUndefined();
    // The dashed bond written as a plain single: N with four bonds, which RDKit refuses.
    expect(stereo.checkIdentity({ ...source, structure: serializeSpin3dStoredMolfile(source) })).toBe("the stored structure would not match the drawing");
  });

  it.each([
    [3, { impHs: 2 }, "RDKit would give C4 2 hydrogens where the drawing has 3"],
    [4, { impHs: 1 }, 'RDKit would give "NH3" 1 hydrogen where the drawing has 3'],
    [3, { chg: 1 }, "RDKit would give C4 charge 1 where the drawing has 0"],
    [3, { isotope: 0 }, "RDKit would give C4 no isotope where the drawing has 13"],
    [4, { isotope: 15 }, 'RDKit would give "NH3" isotope 15 where the drawing has none'],
    [3, { nRad: 1 }, "RDKit would give C4 1 radical electron where the drawing has 0"]
  ])("refuses an end RDKit reads differently (atom %i, %j)", async (index, change, message) => {
    const document = draw(alkene("NH3", "C", true, false, { 3: 13 }));
    const before = structuredClone(document);
    await expect(reference(document, misreading(await ensureRdkit(), index, change))).rejects
      .toThrow(`the dashed bond between "NH3" and C4 can't be checked: ${message}`);
    expect(document).toEqual(before);
  });

  it("refuses when RDKit reads the checked label and another label as one dummy", async () => {
    const drawing = alkene("NH3", "C", true, false);
    const document = draw({ ...drawing, atoms: [...drawing.atoms, ["C", -2.6, 0]], bonds: [...drawing.bonds, [0, 5]], typed: { 4: "NH3", 5: "Xyz" } });
    await expect(reference(document)).resolves.toBeDefined();
    // The numbered spelling gives NH3 the first number; read Xyz with it too.
    await expect(reference(document, misreading(await ensureRdkit(), 5, { isotope: 1 }))).rejects
      .toThrow('the dashed bond to "NH3" can\'t be checked: RDKit can\'t tell the labels "NH3" and "Xyz" apart');
  });

  it("a new commit must store the checked copy; the engine's input is accepted only on a source that already had it", async () => {
    const document = draw(alkene("NH3", "C", false, false));
    const source = moleculeOf(document);
    const stereo = await reference(document);
    const { refined } = await embedAsTheWorker(conformerMolfile(source), source.atoms.length, 42);
    const { outcome, refusals, flattened } = spinFlatten(document, stereo, refined);
    expect(outcome.status).toBe("committed");
    expect(refusals).toEqual([]);
    expect((await readAtoms(flattened!.structure)).smiles).toBe("C/C=C\\C.N");
    expect(() => assertSpin3dDocumentIdentity(document, withMolecule(document, flattened!), stereo)).not.toThrow();
    const engineInput = conformerMolfile(flattened!);
    expect(engineInput).toBe(serializeSpin3dMolfile(flattened!));
    expect((await readAtoms(engineInput)).smiles).toBe("*C/C=C\\C");
    expect(() => assertSpin3dDocumentIdentity(document, withMolecule(document, { ...flattened!, structure: engineInput }), stereo))
      .toThrow("the stored structure would not match the drawing");

    // A document an older version saved holds that copy: unchanged, it still checks, and it flattens to the new one.
    const old = withMolecule(document, { ...source, structure: serializeSpin3dMolfile(source) });
    const oldStereo = await reference(old);
    expect(oldStereo.checkIdentity(moleculeOf(old))).toBeUndefined();
    const again = spinFlatten(old, oldStereo, refined);
    expect(again.refusals).toEqual([]);
    expect(again.flattened!.structure).toBe(flattened!.structure);
  });

  it("refuses when RDKit cannot read either side of the check", async () => {
    const rdkit = await ensureRdkit();
    const document = draw(alkene("NH3", "C", true, false));
    for (const failing of [1, 2]) {
      let call = 0;
      const broken = { ...rdkit, get_mol: (...args: Parameters<RdkitMinimalModule["get_mol"]>) => ++call === failing ? null : rdkit.get_mol(...args) } as RdkitMinimalModule;
      await expect(reference(document, broken)).rejects.toThrow("RDKit couldn't verify the drawing's stereochemistry.");
    }
  });
});

/**
 * Two placeholders with one label text and different atom values (a "R" and a charged "R", two isotopes of a typed
 * "Ar") are two ligands. RDKit's numbered reading keeps only a number, so each number stands for the whole atom.
 */
describe("placeholders with the same text and different atom values are different ligands", () => {
  const R = { 5: { formalCharge: 0 }, 7: { formalCharge: 1 } };
  const twins: [string, string, NonNullable<Drawing["values"]>, string][] = [
    ["R and R+", "R", R, '"R" and "R" (charge +1)'],
    // The natural Ar is what the bare reading takes for the NH3's "*".
    ["two isotopes of Ar", "Ar", { 7: { isotope: 40 } }, '"Ar" and "Ar" (isotope 40)'],
    ["R and an R with a stated hydrogen", "R", { 7: { hydrogenCount: 1 } }, '"R" and "R" (stated H 1)']
  ];
  /** C1 with CH2-label twice, atoms 4-5 and 6-7. `dependent`: C1 is a centre only with the dashed bond to the NH3. */
  const twinCentre = (label: string, values: Drawing["values"], dependent: boolean): Drawing => ({
    atoms: [["C", 0, 0], ["C", 1.3, 0.75], ["C", 2.6, 0], ["C", 0, dependent ? 1.5 : 0], ["C", -1.3, 0.75], ["C", -2.6, 0], ["C", 0, -1.5], ["C", 1.3, -2.25]]
      .map((atom, index) => !dependent && index === 3 ? ["C", 3.9, 0.75] : atom) as AtomSpec[],
    bonds: dependent
      // CH3 and CH2-NH3: two methyls without the dashed bond.
      ? [[0, 3, 1, 1], [0, 1], [1, 2], [0, 4], [4, 5], [0, 6], [6, 7]]
      // H and CH2CH2-NH3: H, ethyl and the two labels without it, a centre either way.
      : [[0, 1, 1, 1], [1, 2], [2, 3], [0, 4], [4, 5], [0, 6], [6, 7]],
    dashed: [2], typed: { [dependent ? 2 : 3]: "NH3", 5: label, 7: label }, values
  });

  /** The drawing with each typed label its own numbered R-group and every bond solid, as RDKit reads it. */
  async function numberedSmiles(molecule: MoleculeObject): Promise<string> {
    let n = 0;
    const numbered = { ...molecule,
      atoms: molecule.atoms.map(atom => atom.labelLiteral ? { ...atom, element: `R${++n}`, isotope: undefined } : atom),
      bonds: molecule.bonds.map(bond => bond.display?.bondStyle === "dashed" ? { ...bond, display: undefined } : bond) };
    return (await readAtoms(moleculeToMolfileV3000(numbered, { fromDocFrame: true, abbreviations: "rgroup", kekuleBondOrders: new Map() }).contents)).smiles;
  }
  /** The drawing as a 3D model: its own places, the wedged branch (`front`) toward the viewer and the others behind.
   * Built here because RDKit's embedder fails on these drawings' engine input, which has two or more "*". */
  const modelOf = (molecule: MoleculeObject, front: number[]) => Float64Array.from(molecule.atoms.flatMap((atom, i) =>
    [(atom.x - 300) / 20, (300 - atom.y) / 20, i === 0 ? 0 : front.includes(i) ? 1 : -0.4]));
  const mirrored = (coords: Float64Array) => coords.map((value, index) => index % 3 === 2 ? -value : value);
  /** Saved with `coords` as the molecule's 3D model, and opened again. */
  function persisted(document: ChemDraftDocument, coords: Float64Array): ChemDraftDocument {
    const modeled = attachSpin3dModelFromConformer(document, moleculeOf(document).id, { coords3d: coords, orientation: { x: 0, y: 0, z: 0, w: 1 } });
    return reopened(modeled);
  }
  function reopened(document: ChemDraftDocument): ChemDraftDocument {
    const opened = openNativeDocument(createNativeSavePayload(document).contents);
    expect(opened.conflict).toBeUndefined();
    const next = normalizeCommittedDocument(admitParsedDocument(opened.document!), { preserveElectronMarks: true });
    expect(validSpin3dModelFor(moleculeOf(next))).toBeDefined();
    return next;
  }

  it.each(twins)("%s: a centre that is one only with the dashed bond is refused, a saved mirrored model too", async (_name, label, values) => {
    const document = draw(twinCentre(label, values, true));
    const source = moleculeOf(document);
    expect(supportedDativeContact(source)).toBeDefined();
    expect(await numberedSmiles(source)).toContain("@");
    const model = modelOf(source, [3]);
    const message = 'the stereocenter at C1 depends on the dashed bond to "NH3", which Spin 3D can\'t verify yet';
    await expect(reference(document)).rejects.toThrow(message);
    // Either hand of the conformer, as a file holds it: neither can be flattened, so neither can invert the drawing.
    for (const coords of [model, mirrored(model)]) {
      const file = persisted(document, coords);
      const before = structuredClone(file);
      expect(await numberedSmiles(moleculeOf(file))).toBe(await numberedSmiles(source));
      await expect(reference(file)).rejects.toThrow(message);
      expect(file).toEqual(before);
    }
  });

  it.each(twins)("%s: a centre that stands without the dashed bond is held through flatten, save and reopen", async (_name, label, values) => {
    const document = draw(twinCentre(label, values, false));
    const source = moleculeOf(document);
    const drawn = await numberedSmiles(source);
    expect(drawn).toContain("@");
    const right = modelOf(source, [1, 2, 3]);
    const stereo = await reference(document);
    expect(stereo.checkGeometry(right)).toBeUndefined();
    expect(stereo.checkGeometry(mirrored(right))).toBe("the stereocenter at C1 would invert");

    const inverted = persisted(document, mirrored(right));
    const model = validSpin3dModelFor(moleculeOf(inverted))!;
    const refused = spinFlatten(inverted, await reference(inverted), Float64Array.from(spin3dModelCoordsForMolecule(model, moleculeOf(inverted))!));
    expect(refused.outcome.status).toBe("refused");
    expect(refused.outcome.refusalReasons[0]).toContain("the stereocenter at C1 would invert");
    expect(refused.outcome.document).toBe(inverted);

    const { outcome, refusals, flattened } = spinFlatten(document, stereo, right);
    expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
    expect(refusals).toEqual([]);
    const file = moleculeOf(reopened(withMolecule(document, flattened!)));
    expect(graphOf(file)).toEqual(graphOf(source));
    expect(await numberedSmiles(file)).toBe(drawn);
  });

  it("R and an R radical: refused where the centre needs the dashed bond, held where it does not", async () => {
    // Commit normalization owns `markRadicals` (it follows radical marks on the page), so it is set on the molecule itself.
    const radical = (dependent: boolean) => {
      const document = draw(twinCentre("R", {}, dependent));
      const source = moleculeOf(document);
      return withMolecule(document, { ...source, atoms: source.atoms.map((atom, i) => i === 7 ? { ...atom, markRadicals: 1 } : atom) });
    };
    await expect(reference(radical(true))).rejects.toThrow('the stereocenter at C1 depends on the dashed bond to "NH3"');
    const held = radical(false);
    const stereo = await reference(held);
    expect(stereo.checkGeometry(modelOf(moleculeOf(held), [1, 2, 3]))).toBeUndefined();
    expect(stereo.checkGeometry(mirrored(modelOf(moleculeOf(held), [1, 2, 3])))).toBe("the stereocenter at C1 would invert");
  });

  it.each(twins)("%s: refused when RDKit reads both as one number, and when their values change", async (_name, label, values, pair) => {
    const document = draw(twinCentre(label, values, false));
    const source = moleculeOf(document);
    // The numbers run in atom order: NH3 (atom 4) is 1, the two labels 2 and 3. Read the last as 2.
    await expect(reference(document, misreading(await ensureRdkit(), 7, { isotope: 2 }))).rejects
      .toThrow(`the dashed bond to "NH3" can't be checked: RDKit can't tell the labels ${pair} apart`);
    const stereo = await reference(document);
    const { id: _a, x: _ax, y: _ay, ...first } = source.atoms[5]!;
    const { id: _b, x: _bx, y: _by, ...second } = source.atoms[7]!;
    const place = ({ id, x, y }: MoleculeObject["atoms"][number]) => ({ id, x, y });
    const exchanged = { ...source, atoms: source.atoms.map((atom, i) => i === 5 ? { ...place(atom), ...second } : i === 7 ? { ...place(atom), ...first } : atom) };
    expect(stereo.checkIdentity(exchanged)).toBe(`the atom label ${pair.split(" and ")[0]} would change`);
  });
});

describe("refusals leave the drawing as it was", () => {
  const centre = (extra: AtomSpec[], bonds: BondSpec[], typed: Record<number, string>, dashed: number[]): Drawing => ({
    atoms: [["C", 0, 0], ["C", 0, 1.5], ["C", 1.3, -0.75], ["C", 2.6, 0], ...extra], bonds: [[0, 1], [0, 2], either(false, 3, 2), ...bonds], dashed, typed
  });
  const refused: [string, Drawing, string][] = [
    // C1 carries CH3, OH and CH2←NH3: without the dashed bond, two methyls.
    ["a stereocentre that is one only with the dashed bond", centre([["O", -1.3, -0.75]], [[0, 4, 1, 1]], { 3: "NH3" }, [2]),
      'the stereocenter at C1 depends on the dashed bond to "NH3", which Spin 3D can\'t verify yet'],
    // CH3-C(CH2←NH3)=CH-CH3.
    ["a double bond that has E/Z only with the dashed bond", {
      atoms: [["C", -1.3, 0.75], ["C", 0, 0], ["C", 1.34, 0], ["C", 2.64, 0.75], ["C", -1.3, -0.75], ["C", -2.6, 0]],
      bonds: [[0, 1], [1, 2, 2], [2, 3], [1, 4], [4, 5]], dashed: [4], typed: { 5: "NH3" }
    }, 'the C2=C3 double bond\'s E/Z depends on the dashed bond to "NH3", which Spin 3D can\'t verify yet'],
    // C1 carries CH3, CH2←NH3 and CH2-Ar: read as bare "*", Ar and the checked NH3 would hide the centre.
    ["the same beside a typed Ar, an element symbol that stands for a group", centre([["C", -1.3, -0.75], ["C", -2.6, 0]], [[0, 4, 1, 1], [4, 5]], { 3: "NH3", 5: "Ar" }, [2]),
      'the stereocenter at C1 depends on the dashed bond to "NH3", which Spin 3D can\'t verify yet'],
    ["the same beside an unknown label", centre([["C", -1.3, -0.75], ["C", -2.6, 0]], [[0, 4, 1, 1], [4, 5]], { 3: "NH3", 5: "Xyz" }, [2]),
      'the stereocenter at C1 depends on the dashed bond to "NH3", which Spin 3D can\'t verify yet']
  ];

  it.each(refused)("%s", async (_name, drawing, message) => {
    const document = draw(drawing);
    const before = structuredClone(document);
    expect(supportedDativeContact(moleculeOf(document))).toBeDefined();
    await expect(reference(document)).rejects.toThrow(message);
    expect(document).toEqual(before);
  });

  const dativeText = (label: string, element: string, hydrogens: number, bonds = "1 dative bond", tail = " once its dative bond is written as a single bond") =>
    `atom label "${label}" has ${bonds} and ${hydrogens} hydrogens on ${element}, more than ${element} allows${tail}`;
  const FIX = ". Fix the label or its charge, then flatten.";
  const ring = hexagon(0, 0);
  const outOfScope: [string, Drawing, string][] = [
    ["NH3→B(CH3)3", { atoms: [["B", 0, 0], ["C", 0, 1.5], ["C", -1.3, -0.75], ["C", 1.3, -0.75], ["C", 1.5, 0.5]],
      bonds: [[0, 1], [0, 2], [0, 3], [4, 0]], dashed: [3], typed: { 4: "NH3" } }, dativeText("NH3", "N", 3) + FIX],
    ["two dashed bonds, two labels", { atoms: [["C", 0, 0], ["C", 1.5, 0], ["C", -1.3, 0.75], ["C", 2.8, 0.75]],
      bonds: [[0, 1], [2, 0], [3, 1]], dashed: [1, 2], typed: { 2: "NH3", 3: "NH3" } },
      `${dativeText("NH3", "N", 3)}; ${dativeText("NH3", "N", 3)}. Fix each label or its charge, then flatten.`],
    ["two dashed bonds on one label", { atoms: [["C", 0, 0], ["C", 1.5, 0], ["C", 3, 0], ["C", 4.5, 0], ["C", 6, 0]],
      bonds: [[0, 1], [2, 1], [2, 3], [3, 4]], dashed: [1, 2], typed: { 2: "NH3" } },
      dativeText("NH3", "N", 3, "2 dative bonds", " once its dative bonds are written as single bonds") + FIX],
    ["NH3→BH3, both typed", { atoms: [["C", 0, 0], ["C", 1.5, 0]], bonds: [[0, 1]], dashed: [0], typed: { 0: "NH3", 1: "BH3" } },
      `${dativeText("NH3", "N", 3)}; ${dativeText("BH3", "B", 3)}. Fix each label or its charge, then flatten.`],
    ["pyridine→BH3", { atoms: [["N", ring[0]![1], ring[0]![2]], ...ring.slice(1), ["C", 2.9, 0]],
      bonds: [[0, 1, 2], [1, 2], [2, 3, 2], [3, 4], [4, 5, 2], [5, 0], [0, 6]], dashed: [6], typed: { 6: "BH3" } }, dativeText("BH3", "B", 3) + FIX],
    ["genuine overfill, a solid bond", { atoms: [["C", 0, 0], ["C", 1.5, 0], ["C", 3, 0]], bonds: [[0, 1], [1, 2]], dashed: [], typed: { 2: "OH2" } },
      `atom label "OH2" has a single bond and 2 hydrogens on O, more than O allows${FIX}`]
  ];

  it.each(outOfScope)("out of scope, in the words it always had: %s", async (_name, drawing, message) => {
    const document = draw(drawing);
    const before = structuredClone(document);
    expect(supportedDativeContact(moleculeOf(document))).toBeUndefined();
    expect(overfilledSpelledLabelFlattenRefusal(moleculeOf(document))).toBe(message);
    await expect(reference(document)).rejects.toThrow(message);
    expect(document).toEqual(before);
  });

  it("is only for the plain case: a charge, a radical, a stated count or a second bond keeps the refusal", () => {
    const source = moleculeOf(draw(alkene("NH3", "C", true, false)));
    const label = source.atoms[4]!.id, partner = source.atoms[3]!.id;
    const edit = (id: string, change: object): MoleculeObject => ({ ...source, atoms: source.atoms.map(atom => atom.id === id ? { ...atom, ...change } : atom) });
    expect(supportedDativeContact(source)).toBeDefined();
    for (const changed of [
      edit(label, { hydrogenCount: 3 }), edit(label, { markRadicals: 1 }), edit(label, { labelLiteral: undefined }),
      edit(partner, { formalCharge: 1 }), edit(partner, { markRadicals: 1 }), edit(partner, { labelLiteral: true }), edit(partner, { element: "S" }),
      { ...source, bonds: source.bonds.map((bond, i) => i === 2 ? { ...bond, order: "double" as const } : bond) },
      { ...source, atoms: [...source.atoms, { ...source.atoms[0]!, id: "extra", element: "NH3", labelLiteral: true, formalCharge: 1 }] }
    ]) expect(supportedDativeContact(changed)).toBeUndefined();
  });
});
