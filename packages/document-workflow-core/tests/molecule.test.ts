import { describe, expect, it } from "vitest";
import { createEmptyDocument, moleculeToMolfileV2000, type ElectronMarkObject, type MoleculeObject } from "@chemdraft/chem-core";
import { testMoleculeFromSmiles } from "@chemdraft/layout-engine/testing";
import { transformPointForObject } from "@chemdraft/layout-engine";
import {
  applyMoleculeTargetBondLength,
  assertEngineAtomStates,
  createSmilesMolecule,
  insertSmilesMolecule,
  isRadicalRepresentationRefusal,
  molfileDescribesRadical,
  pastedStructureDepictionFromMolfile,
  placeRadicalDotsForMolecule,
  radicalAtomStatesFromEngineJson,
  radicalDotMarksForMolecule,
  refuseUnrepresentableRadicals,
  verifyRadicalMarks,
  type PastedStructureDepiction
} from "../src/index";

describe("molecule sizing uses the nominal length only for projections", () => {
  it.each([undefined, "perspective"])("resizes a molecule with projection %s", projection => {
    const document = createEmptyDocument();
    const object = createSmilesMolecule(document, { x: 200, y: 200 }, {
      atoms: [0, 1, 2].map(x => ({ element: "C", x, y: 0, charge: 0 })),
      bonds: [{ from: 0, to: 1, order: "single", wedge: null }, { from: 1, to: 2, order: "single", wedge: null }]
    }, "CCC", undefined, { bondLengthPx: 12 });
    // Real measured bonds disagree with the nominal style. Imports must continue
    // using their measured median; projections alone retain foreshortening.
    object.style = { ...object.style, bondLengthPx: 24, ...(projection ? { projection } : {}) };
    document.pages[0]!.objects = [object];
    const resized = applyMoleculeTargetBondLength(document, [object.id], 36).pages[0]!.objects[0] as MoleculeObject;
    const first = resized.atoms[0]!, second = resized.atoms[1]!;
    expect(Math.hypot(first.x - second.x, first.y - second.y)).toBeCloseTo(projection ? 18 : 36, 9);
    expect(resized.style.bondLengthPx).toBe(36);
    expect(resized.style.projection).toBe(projection);
    expect(object.style.bondLengthPx).toBe(24);
  });
});

function depiction(smiles: string): PastedStructureDepiction {
  const graph = testMoleculeFromSmiles(smiles);
  return {
    atoms: graph.atoms.map((atom, index) => ({
      element: atom.element, charge: atom.formalCharge,
      x: Math.cos(index * 1.1), y: Math.sin(index * 1.1)
    })),
    bonds: graph.bonds.map((bond) => ({
      from: graph.atoms.findIndex((atom) => atom.id === bond.fromAtomId),
      to: graph.atoms.findIndex((atom) => atom.id === bond.toAtomId),
      order: bond.order, wedge: null
    }))
  };
}

describe("shared molecule construction double-bond defaults", () => {
  it.each([
    "CC=O", "CC(=O)C", "CC=NC", "CC(=S)C", "CS(=O)C", "CS(=O)(=O)C",
    "O=P(c1ccccc1)(c1ccccc1)c1ccccc1", "CN=O"
  ])("leaves C=X and terminal heteroatom doubles automatic in every builder: %s", (smiles) => {
    const document = createEmptyDocument();
    const input = depiction(smiles);
    const before = structuredClone(input);
    const point = { x: 200, y: 200 };
    const source = { objectIdPrefix: "name", styleSource: "name", warningCode: "name.generated", warningMessage: "Generated from name." };
    const objects = [
      createSmilesMolecule(document, point, input, smiles),
      createSmilesMolecule(document, point, input, smiles, source),
      insertSmilesMolecule(document, point, input, smiles).pages[0].objects[0]
    ];
    for (const object of objects) {
      expect(object.type).toBe("molecule");
      const molecule = object as MoleculeObject;
      const doubles = molecule.bonds.filter((bond) => bond.order === "double");
      expect(doubles.length).toBeGreaterThan(0);
      for (const bond of doubles) expect(bond.display).toBeUndefined();
      expect(molecule.atoms.map((atom) => [atom.element, atom.formalCharge]))
        .toEqual(input.atoms.map((atom) => [atom.element, atom.charge]));
      expect(molecule.bonds.map((bond) => [bond.fromAtomId, bond.toAtomId, bond.order]))
        .toEqual(input.bonds.map((bond) => [`a${bond.from}`, `a${bond.to}`, bond.order]));
    }
    expect(input).toEqual(before);
    expect(document.pages[0].objects).toEqual([]);
  });

  it.each(["CC=CC", "CN=NC", "N1=CC=CC=C1", "C1=CCCCC1"])("retains explicit side defaults for %s", (smiles) => {
    const object = createSmilesMolecule(createEmptyDocument(), { x: 200, y: 200 }, depiction(smiles), smiles) as MoleculeObject;
    const doubles = object.bonds.filter((bond) => bond.order === "double");
    expect(doubles.length).toBeGreaterThan(0);
    for (const bond of doubles) expect(["left", "right"]).toContain(bond.display?.doubleBondSide);
  });

  it("preserves wedge displays on automatic bonds and explicit sides on existing molecules", () => {
    const document = createEmptyDocument();
    const input = depiction("CC=O");
    input.bonds = input.bonds.map((bond) => bond.order === "double" ? { ...bond, wedge: "hashed" } : bond);
    const molecule = createSmilesMolecule(document, { x: 200, y: 200 }, input, "CC=O") as MoleculeObject;
    expect(molecule.bonds[1].display).toEqual({ bondStyle: "hashed" });
    const existing: MoleculeObject = { ...molecule, bonds: molecule.bonds.map((bond) => bond.order === "double"
      ? { ...bond, display: { doubleBondSide: "right" } } : bond) };
    document.pages[0].objects = [existing];
    const next = insertSmilesMolecule(document, { x: 400, y: 200 }, depiction("CS(=O)C"), "CS(=O)C");
    expect(next.pages[0].objects[0]).toEqual(existing);
    const inserted = next.pages[0].objects[1] as MoleculeObject;
    expect(inserted.bonds.find((bond) => bond.order === "double")?.display).toBeUndefined();
  });
});

describe("radical representation", () => {
  const methoxyl: MoleculeObject = {
    id: "methoxyl", type: "molecule", x: 0, y: 0, width: 44, height: 16, rotation: 0, style: {},
    structureFormat: "molfile-v2000", structure: "", superatoms: [], rGroups: [],
    atoms: [
      { id: "c", element: "C", x: 0, y: 0, formalCharge: 0 },
      { id: "o", element: "O", x: 28, y: 0, formalCharge: 0, markRadicals: 1 }
    ],
    bonds: [{ id: "b0", fromAtomId: "c", toAtomId: "o", order: "single" }]
  };
  const carbene: MoleculeObject = {
    ...methoxyl, id: "carbene", width: 72, height: 36,
    atoms: [
      { id: "a0", element: "C", x: 0, y: 0, formalCharge: 0 },
      { id: "a1", element: "C", x: 28, y: 20, formalCharge: 0, markRadicals: 2 },
      { id: "a2", element: "C", x: 56, y: 0, formalCharge: 0 }
    ],
    bonds: [
      { id: "b0", fromAtomId: "a0", toAtomId: "a1", order: "single" },
      { id: "b1", fromAtomId: "a1", toAtomId: "a2", order: "single" }
    ]
  };
  const methoxylMolfile = moleculeToMolfileV2000(methoxyl, { kekuleBondOrders: new Map() }).contents;
  const carbeneMolfile = moleculeToMolfileV2000(carbene, { kekuleBondOrders: new Map() }).contents;
  const insert = (molfile: string, smiles: string, radicals: boolean) => insertSmilesMolecule(
    createEmptyDocument(), { x: 200, y: 200 }, pastedStructureDepictionFromMolfile(molfile, { radicals }), smiles
  );
  const refusal = (message: string | RegExp) => ({
    name: "RadicalRepresentationError", radicalRepresentationRefusal: true,
    message: typeof message === "string" ? message : expect.stringMatching(message)
  });

  it("carries doublet and triplet counts only by opt-in and omits stated hydrogen counts", () => {
    const plain = pastedStructureDepictionFromMolfile(methoxylMolfile);
    expect(plain.atoms.every(atom => !("markRadicals" in atom))).toBe(true);
    for (const [molfile, count] of [[methoxylMolfile, 1], [carbeneMolfile, 2]] as const) {
      const depiction = pastedStructureDepictionFromMolfile(molfile, { radicals: true });
      expect(depiction.atoms[1]).toHaveProperty("markRadicals", count);
      expect(depiction.atoms.filter(atom => "markRadicals" in atom)).toEqual([depiction.atoms[1]]);
      expect(depiction.atoms.every(atom => !("hydrogenCount" in atom))).toBe(true);
    }
  });

  it("refuses an opted-in singlet and keeps the legacy parser behavior", () => {
    const singlet = methoxylMolfile.replace(/^M  RAD.*$/m, "M  RAD  1   2   1");
    expect(() => pastedStructureDepictionFromMolfile(singlet)).not.toThrow();
    expect(() => pastedStructureDepictionFromMolfile(singlet, { radicals: true })).toThrow(
      expect.objectContaining(refusal(/^Cannot carry the radicals of this structure: Atom 2 \(O\) is marked as a singlet radical/))
    );
  });

  it("inserts one editable dot per unpaired electron and selects the molecule", () => {
    const inserted = insert(methoxylMolfile, "C[O]", true);
    const page = inserted.pages[0]!;
    const [molecule, dot] = page.objects as [MoleculeObject, ElectronMarkObject];
    expect(page.objects).toHaveLength(2);
    expect(inserted.selection.objectIds).toEqual([molecule.id]);
    expect(molecule.atoms[1]).toMatchObject({ id: "a1", markRadicals: 1 });
    expect(dot).toMatchObject({
      id: `${molecule.id}_a1_radical_1`, type: "electron-mark", markKind: "radical-dot",
      width: 18, height: 18, rotation: 0, style: { source: "chemdraft-native-charge" },
      anchor: { kind: "atom", objectId: molecule.id, atomId: "a1" }, atomAssociation: "explicit"
    });

    const [carbeneObject, ...dots] = insert(carbeneMolfile, "C[C]C", true).pages[0]!.objects as
      [MoleculeObject, ...ElectronMarkObject[]];
    expect(carbeneObject.atoms[1]).toHaveProperty("markRadicals", 2);
    expect(dots.map(mark => mark.id)).toEqual([1, 2].map(i => `${carbeneObject.id}_a1_radical_${i}`));
    for (const mark of dots) expect(mark.anchor).toEqual({ kind: "atom", objectId: carbeneObject.id, atomId: "a1" });
    expect([dots[0]!.x, dots[0]!.y]).not.toEqual([dots[1]!.x, dots[1]!.y]);
  });

  it("inserts the same molecule alone without the opt-in", () => {
    const plain = pastedStructureDepictionFromMolfile(methoxylMolfile);
    const document = createEmptyDocument();
    const point = { x: 200, y: 200 };
    const molecule = createSmilesMolecule(document, point, plain, "C[O]");
    const inserted = insertSmilesMolecule(document, point, plain, "C[O]");
    expect(inserted.pages[0]!.objects).toEqual([molecule]);
    expect(inserted.selection.objectIds).toEqual([molecule.id]);
    expect(molecule.atoms.every(atom => !("markRadicals" in atom))).toBe(true);
  });

  it("fills the deficit left by existing radical marks, numbering on from them", () => {
    const page = createEmptyDocument().pages[0]!;
    const { marks: [first] } = radicalDotMarksForMolecule(page, carbene);
    const charge = { ...first!, markKind: "charge" as const, charge: -1, radical: true };
    const { marks, warnings } = radicalDotMarksForMolecule({ ...page, objects: [charge] }, carbene);
    expect(marks.map(mark => mark.id)).toEqual(["carbene_a1_radical_2"]);
    expect([marks[0]!.x, marks[0]!.y]).not.toEqual([charge.x, charge.y]);
    expect(warnings).toEqual([]);
    expect(() => verifyRadicalMarks(carbene, [charge, ...marks])).not.toThrow();
  });

  it("keeps unbounded dot placement local to an off-page molecule", () => {
    const page = createEmptyDocument().pages[0]!;
    const offPage = {
      ...carbene, x: carbene.x - 100, y: carbene.y - 100,
      atoms: carbene.atoms.map(atom => ({ ...atom, x: atom.x - 100, y: atom.y - 100 }))
    };
    const { marks, warnings } = radicalDotMarksForMolecule(page, offPage, { unbounded: true });
    expect(marks).toHaveLength(2);
    for (const mark of marks) {
      expect(mark.x).toBeLessThan(0);
      expect(mark.y).toBeLessThan(0);
      expect(Math.hypot(mark.x + 9 - offPage.atoms[1]!.x, mark.y + 9 - offPage.atoms[1]!.y)).toBeLessThan(40);
    }
    expect(warnings).toEqual([]);
  });

  it("keeps a dot and records that it overlaps another when no frame on the page clears existing marks", () => {
    const document = createEmptyDocument();
    const page = document.pages[0]!;
    document.pages[0] = { ...page, width: 18, height: 18,
      layout: { ...page.layout, presetId: "custom", widthPx: 18, heightPx: 18 } };
    const input = pastedStructureDepictionFromMolfile(carbeneMolfile, { radicals: true });
    const [molecule, ...marks] = insertSmilesMolecule(document, { x: 9, y: 9 }, input, "C[C]C",
      { constrainToPage: false }).pages[0]!.objects as [MoleculeObject, ...ElectronMarkObject[]];
    expect(marks).toHaveLength(2);
    for (const mark of marks) expect(mark).toMatchObject({ x: 0, y: 0, width: 18, height: 18 });
    // The page holds only one dot frame, so the second dot cannot clear the first; it is kept and warned about.
    expect(molecule.compatibility?.warnings).toContainEqual({
      code: "smiles.radical_mark_default_placement",
      message: "No spot on the page clears the other marks for radical dot 2 of atom 2 (C), so the dot overlaps another " +
        "mark near the atom; the radical is kept and the dot stays anchored to that atom."
    });
  });

  it("reads each engine atom's radical count, including atoms that take the defaults and hydrogen atoms", () => {
    const graph = {
      defaults: { atom: { z: 6, impHs: 0, chg: 0, nRad: 0, isotope: 0 } },
      molecules: [{ atoms: [{ impHs: 3 }, { z: 8, nRad: 1 }, { z: 1 }], bonds: [{ atoms: [0, 1] }, { atoms: [0, 2] }] }]
    };
    expect(radicalAtomStatesFromEngineJson(JSON.stringify(graph))).toEqual([{ radicals: 0 }, { radicals: 1 }, { radicals: 0 }]);
    expect(radicalAtomStatesFromEngineJson('{"defaults":{"atom":{"nRad":2}},"molecules":[{"atoms":[{}]}]}'))
      .toEqual([{ radicals: 2 }]);
    expect(radicalAtomStatesFromEngineJson('{"molecules":[]}')).toEqual([]);
    expect(radicalAtomStatesFromEngineJson('{"molecules":[{"atoms":[{"chg":1,"isotope":15}]}]}')).toEqual([{ radicals: 0 }]);
  });

  it("refuses counts beyond two and identifies the refusal by its flag", () => {
    const states = (counts: number[]) => counts.map(radicals => ({ radicals }));
    expect(() => refuseUnrepresentableRadicals(states([0, 1, 2]))).not.toThrow();
    expect(() => refuseUnrepresentableRadicals(states([0, 0, 3]))).toThrow(expect.objectContaining(refusal(
      "Atom 3 carries 3 radical electrons; ChemDraft can draw at most two unpaired electrons on one atom."
    )));
    expect(isRadicalRepresentationRefusal(Object.assign(new Error(), { radicalRepresentationRefusal: true }))).toBe(true);
    expect(isRadicalRepresentationRefusal(new Error())).toBe(false);
  });

  it("verifies mark counts, including radical charge marks, on the named molecule", () => {
    const objects = insert(methoxylMolfile, "C[O]", true).pages[0]!.objects;
    const [molecule, dot] = objects as [MoleculeObject, ElectronMarkObject];
    expect(() => verifyRadicalMarks(molecule, objects)).not.toThrow();
    const other = { ...dot, id: "other_dot", anchor: { ...dot.anchor, objectId: "other" } };
    const charge = { ...dot, markKind: "charge" as const, charge: -1, radical: true };
    expect(() => verifyRadicalMarks(molecule, [molecule, charge, other])).not.toThrow();
    expect(() => verifyRadicalMarks(molecule, [molecule, other])).toThrow(expect.objectContaining(refusal(
      "Atom 2 (O) has 1 radical electron but 0 radical dots."
    )));
    expect(() => verifyRadicalMarks(molecule, [...objects, { ...dot, id: "extra" }])).toThrow(
      expect.objectContaining(refusal("Atom 2 (O) has 1 radical electron but 2 radical dots."))
    );
    const unknownAtomDot = { ...dot, anchor: { ...dot.anchor, atomId: "zz" } };
    expect(() => verifyRadicalMarks(molecule, [molecule, unknownAtomDot])).toThrow(expect.objectContaining(refusal(
      `Radical dot "${dot.id}" is anchored to atom "zz", which molecule "${molecule.id}" does not have.`
    )));
  });

  it("requires the injected engine to verify the drawn atom states", async () => {
    await expect(assertEngineAtomStates(methoxyl, async () => undefined)).rejects.toMatchObject(
      refusal(/^Cannot verify chemical identity: /)
    );
    const carbon = { element: "C", nRad: 0, hydrogenCount: 3, formalCharge: 0, isotope: 0 };
    const oxygen = { element: "O", nRad: 1, hydrogenCount: 0, formalCharge: 0, isotope: 0 };
    const correct = { smiles: "C[O]", smilesAtomOrder: [0, 1], smilesAtomStates: [carbon, oxygen] };
    await expect(assertEngineAtomStates(methoxyl, async () => correct)).resolves.toEqual([]);
    await expect(assertEngineAtomStates(methoxyl, async () => ({
      ...correct, smilesAtomStates: [carbon, { ...oxygen, nRad: 0, hydrogenCount: 1 }]
    }))).rejects.toMatchObject(refusal(
      "Cannot verify chemical identity: Atom o (O) is drawn with 1 radical electron; SMILES reparses with 0 radical electrons."
    ));
  });

  it("reports a non-radical identity loss as an ordinary identity failure, not a radical refusal", async () => {
    const carbon = { element: "C", nRad: 0, hydrogenCount: 3, formalCharge: 0, isotope: 0 };
    const oxygen = { element: "O", nRad: 1, hydrogenCount: 0, formalCharge: 0, isotope: 0 };
    const chargeLoss = assertEngineAtomStates(methoxyl, async () => ({
      smiles: "C[O]", smilesAtomOrder: [0, 1], smilesAtomStates: [carbon, { ...oxygen, formalCharge: 1 }]
    }));
    await expect(chargeLoss).rejects.toThrow(/^Cannot verify chemical identity: /);
    expect(isRadicalRepresentationRefusal(await chargeLoss.catch(error => error))).toBe(false);
    const ethane: MoleculeObject = { ...methoxyl, atoms: [methoxyl.atoms[0]!, { ...methoxyl.atoms[1]!, element: "C", markRadicals: undefined }] };
    const unverified = await assertEngineAtomStates(ethane, async () => undefined).catch(error => error);
    expect(unverified).toBeInstanceOf(Error);
    expect(unverified.message).toMatch(/^Cannot verify chemical identity: /);
    expect(isRadicalRepresentationRefusal(unverified)).toBe(false);
  });

  it("promotes a lone neutral hydrogen's implied radical only by opt-in, with chemistry read afterwards", () => {
    const lone = (element: string, charge = 0): PastedStructureDepiction =>
      ({ atoms: [{ element, x: 0, y: 0, charge }], bonds: [] });
    for (const element of ["H", "D", "T"]) {
      const document = createEmptyDocument();
      const promoted = createSmilesMolecule(document, { x: 200, y: 200 }, lone(element), `[${element}]`, undefined, { radicals: true });
      expect(promoted.atoms[0]).toMatchObject({ element, markRadicals: 1, hydrogenCount: 0 });
      expect(promoted.chemistry?.radicalCount).toBe(1);
      const plain = createSmilesMolecule(document, { x: 200, y: 200 }, lone(element), `[${element}]`);
      expect(plain.atoms[0]).not.toHaveProperty("markRadicals");
      expect(plain.atoms[0]).not.toHaveProperty("hydrogenCount");
    }
    const proton = createSmilesMolecule(createEmptyDocument(), { x: 200, y: 200 }, lone("H", 1), "[H+]", undefined, { radicals: true });
    expect(proton.atoms[0]).not.toHaveProperty("markRadicals");
    const inserted = insertSmilesMolecule(createEmptyDocument(), { x: 200, y: 200 }, lone("H"), "[H]", { radicals: true });
    const [molecule, ...dots] = inserted.pages[0]!.objects as [MoleculeObject, ...ElectronMarkObject[]];
    expect(dots).toMatchObject([{ id: `${molecule.id}_a0_radical_1`, markKind: "radical-dot" }]);
    expect(() => verifyRadicalMarks(molecule, inserted.pages[0]!.objects)).not.toThrow();
  });

  it("defers the dots for a caller that resizes first, then places them once and records any warning once", () => {
    const document = createEmptyDocument();
    const page = document.pages[0]!;
    const input = pastedStructureDepictionFromMolfile(carbeneMolfile, { radicals: true });
    const deferred = insertSmilesMolecule(document, { x: 200, y: 200 }, input, "C[C]C", { deferRadicalDots: true });
    const molecule = deferred.pages[0]!.objects[0] as MoleculeObject;
    expect(deferred.pages[0]!.objects).toEqual([molecule]);
    expect(molecule.compatibility?.warnings.map(warning => warning.code)).not.toContain("smiles.radical_mark_default_placement");
    const resized = applyMoleculeTargetBondLength(deferred, [molecule.id], 60);
    const placed = placeRadicalDotsForMolecule(resized, molecule.id);
    expect(placed.warnings).toEqual([]);
    const [resizedMolecule, ...dots] = placed.document.pages[0]!.objects as [MoleculeObject, ...ElectronMarkObject[]];
    expect(dots.map(dot => dot.id)).toEqual([1, 2].map(i => `${molecule.id}_a1_radical_${i}`));
    expect(() => verifyRadicalMarks(resizedMolecule, placed.document.pages[0]!.objects)).not.toThrow();
    // Beside the resized atom, no farther than its open bond-growth slot one 60 px bond away.
    const centre = transformPointForObject(resizedMolecule, resizedMolecule.atoms[1]!);
    for (const dot of dots) expect(Math.hypot(dot.x + 9 - centre.x, dot.y + 9 - centre.y)).toBeLessThanOrEqual(60 + 1e-6);
    // Placing again adds nothing: every electron is carried.
    expect(placeRadicalDotsForMolecule(placed.document, molecule.id).document).toBe(placed.document);

    // A page too small for a free spot: each default placement is recorded on the molecule and returned, once.
    const tiny = { ...page, width: 18, height: 18, layout: { ...page.layout, presetId: "custom" as const, widthPx: 18, heightPx: 18 } };
    const small = insertSmilesMolecule({ ...document, pages: [tiny] }, { x: 9, y: 9 }, input, "C[C]C",
      { constrainToPage: false, deferRadicalDots: true });
    const smallPlaced = placeRadicalDotsForMolecule(small, molecule.id);
    const recorded = (smallPlaced.document.pages[0]!.objects[0] as MoleculeObject).compatibility!.warnings
      .filter(warning => warning.code === "smiles.radical_mark_default_placement").map(warning => warning.message);
    expect(smallPlaced.warnings.length).toBeGreaterThan(0);
    expect(recorded).toEqual(smallPlaced.warnings);
  });

  it("finds a radical in every form a molfile can state one", () => {
    expect(molfileDescribesRadical(methoxylMolfile)).toBe(true);
    expect(molfileDescribesRadical(carbeneMolfile)).toBe(true);
    const closed = moleculeToMolfileV2000({ ...methoxyl, atoms: methoxyl.atoms.map(atom => ({ ...atom, markRadicals: undefined })) },
      { kekuleBondOrders: new Map() }).contents;
    expect(molfileDescribesRadical(closed)).toBe(false);
    // V2000 atom-block charge code 4 is a doublet radical, with no M  RAD line.
    const atomBlock = closed.replace(/^(\s+[-\d.]+\s+[-\d.]+\s+[-\d.]+ O   0)  0/m, "$1  4");
    expect(atomBlock).not.toBe(closed);
    expect(molfileDescribesRadical(atomBlock)).toBe(true);
    expect(molfileDescribesRadical(methoxylMolfile.replace(/^M  RAD.*$/m, "M  RAD  1   2   1"))).toBe(true);
    const lone = (element: string, charge = 0) => moleculeToMolfileV2000({ ...methoxyl, bonds: [],
      atoms: [{ id: "h", element, x: 0, y: 0, formalCharge: charge }] }, { kekuleBondOrders: new Map() }).contents;
    for (const element of ["H", "D", "T"]) expect(molfileDescribesRadical(lone(element)), element).toBe(true);
    expect(molfileDescribesRadical(lone("H", 1))).toBe(false);
    expect(molfileDescribesRadical(lone("C"))).toBe(false);
    // A caller whose input graph says H2, D2 or T2 ([HH], [2HH], [3HH]) leaves the lone atom out; stated radicals still count.
    for (const element of ["H", "D", "T"]) {
      expect(molfileDescribesRadical(lone(element), { impliedHydrogenRadicals: false }), element).toBe(false);
    }
    expect(molfileDescribesRadical(methoxylMolfile, { impliedHydrogenRadicals: false })).toBe(true);
    expect(molfileDescribesRadical(atomBlock, { impliedHydrogenRadicals: false })).toBe(true);
  });
});
