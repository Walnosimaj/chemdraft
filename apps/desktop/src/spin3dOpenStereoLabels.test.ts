// The R4 drawings themselves: the Mac mini's file (a), the Linux file (a2), R4 pasted as SMILES and then typed
// (a3), the engine molfile's numbered dummies, real stereo flips still refused (d), and the Mac mini file's
// stored record (e). The story, the engine as the worker runs it and every check the window makes are in
// spin3dOpenStereoLabels.testkit.ts. The rest of the cases are split across sibling files so that no one
// Vitest worker runs real RDKit for minutes: .variants (b), .variants-left and .variants-right (b2), and
// .groups (c, c2).
import { beforeAll, describe, expect, it } from "vitest";
import type { MoleculeAtom, MoleculeBond, MoleculeObject, ViewMatrix } from "@chemdraft/chem-core";
import { ensureRdkit } from "@chemdraft/rdkit-adapter";
import { createEngine3dSessionInputFromMolecule, serializeEngine3dMolfile } from "./engine3dSidecar";
import { quatToViewMatrix } from "./interaction/rotation3d";
import { serializeSpin3dStoredMolfile, Spin3dStereoReference } from "./interaction/spin3dStereo";
import { initialViewQuaternion } from "./interaction/spinOverlay";
import { DEFAULT_SPIN3D_SEED } from "./spin3dSettings";
import {
  ALL_TYPING_ORDERS, atomAt, canonical, conformerMolfile, drawAimedVariant, embedAsTheWorker, exchangePlaces, expectDrawingOpensForEverySeed,
  expectEverySeedFlattens, FLATTEN, guard, isotopeEntries, LINUX, LINUX_FIXTURE, liveCanonical, liveFormula, loadEngines, moleculeOf,
  openFixture, openRefusals, pasteAndType, R4, R4_SMILES, referenceFor, refusedSeeds, SEEDS, sideOf, spinFlatten, swapped, typedCentre,
  withMolecule, yieldToEventLoop
} from "./spin3dOpenStereoLabels.testkit";

beforeAll(loadEngines, 60_000);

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
      await yieldToEventLoop();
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
      await yieldToEventLoop();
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

describe("(d) a real flip is still refused", () => {
  it("R4: every seed's conformer opens, and the same conformer with CH3 and Et swapped is refused by both views", async () => {
    const source = moleculeOf(openFixture().document);
    const reference = await referenceFor(source);
    const molfile = conformerMolfile(source);
    const refused: string[] = [];
    for (const seed of SEEDS) {
      await yieldToEventLoop();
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
      await yieldToEventLoop();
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
      await yieldToEventLoop();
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
