import { beforeAll, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createEmptyDocument, deserializeDocument, serializeDocument, moleculeToMolfileV3000, type ElectronMarkObject, type MoleculeObject } from "@chemdraft/chem-core";
import { cleanUpMoleculeSelection2d, cleanUpMoleculeSelections2d, cleanupSelectionAtomIds, committedElectronMarkAssignments,
  createSmilesMolecule, nativeElectronMarkAssignments, type CleanupMoleculeSelection } from "@chemdraft/document-workflow-core";
import { exportDocumentToSvg } from "@chemdraft/export-engine";
import { assertConstrainedLayoutIdentity, depictSmiles2D, relayoutMolfile2D } from "@chemdraft/ocl-adapter";
import { nativeBondOrderResolution, reconcileRingDoubleBondSides, ringInteriorDoubleBondSides, transformPointForObject } from "@chemdraft/layout-engine";
import { compositionFromRdkitJson, ensureRdkit, type RdkitJson } from "@chemdraft/rdkit-adapter";
import { MainWindow } from "./MainWindow";
import { applyChargeToolAtNativeAtom, cleanUpNativeMolecules2d, normalizeCommittedDocument } from "./documentWorkflow";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";

const engines = { relayout: relayoutMolfile2D, assertIdentity: assertConstrainedLayoutIdentity };
let rdkit: Awaited<ReturnType<typeof ensureRdkit>>;
beforeAll(async () => { installDomRdkitLoader(); rdkit = await ensureRdkit(); }, 60_000);

function fixture(smiles = "c1ccccc1CCCC", bondLengthPx = 22) {
  const document = createEmptyDocument();
  const molecule = createSmilesMolecule(document, { x: 300, y: 250 }, depictSmiles2D(smiles), smiles,
    undefined, { bondLengthPx });
  document.pages[0]!.objects = [molecule];
  return { document, molecule };
}
function distorted(molecule: MoleculeObject, indices: readonly number[]) {
  return { ...molecule, atoms: molecule.atoms.map((atom, i) => indices.includes(i)
    ? { ...atom, x: atom.x + 14 * (indices.indexOf(i) + 1), y: atom.y + 11 * (indices.indexOf(i) + 1) } : atom) };
}
function selected(molecule: MoleculeObject, indices: readonly number[]): CleanupMoleculeSelection {
  return { atomIds: indices.map(i => molecule.atoms[i]!.id), bondIds: [] };
}
function identity(molecule: MoleculeObject) {
  const molfile = moleculeToMolfileV3000(molecule, { fromDocFrame: true,
    kekuleBondOrders: nativeBondOrderResolution(molecule.atoms, molecule.bonds).kekuleOrders }).contents;
  const parsed = rdkit.get_mol(molfile)!;
  expect(parsed).toBeTruthy();
  try {
    const tags = (parsed as typeof parsed & { get_stereo_tags(): string }).get_stereo_tags();
    return { smiles: parsed.get_smiles!(), ...compositionFromRdkitJson(JSON.parse(parsed.get_json!()) as RdkitJson),
      stereo: JSON.parse(tags), atoms: molecule.atoms.length, bonds: molecule.bonds.length };
  } finally { parsed.delete(); }
}
function expectContract(before: MoleculeObject, after: MoleculeObject, selection: CleanupMoleculeSelection, target = 22) {
  const ids = cleanupSelectionAtomIds(before, selection);
  expect(after).not.toBe(before);
  for (const [i, atom] of before.atoms.entries()) {
    if (!ids.has(atom.id)) {
      expect({ x: after.atoms[i]!.x, y: after.atoms[i]!.y }).toEqual({ x: atom.x, y: atom.y });
      expect(after.atoms[i]).toBe(atom);
    }
    const { x: _x, y: _y, ...metadata } = atom;
    const { x: _nx, y: _ny, ...nextMetadata } = after.atoms[i]!;
    expect(nextMetadata).toEqual(metadata);
  }
  expect(after.bonds).toBe(before.bonds);
  expect(after.superatoms).toBe(before.superatoms);
  expect(after.rGroups).toBe(before.rGroups);
  expect(identity(after)).toEqual(identity(before));
  const byId = new Map(after.atoms.map(atom => [atom.id, atom]));
  for (const bond of after.bonds) {
    if (!ids.has(bond.fromAtomId) && !ids.has(bond.toAtomId)) continue;
    const a = byId.get(bond.fromAtomId)!, b = byId.get(bond.toAtomId)!;
    expect(Math.abs(Math.hypot(a.x - b.x, a.y - b.y) / target - 1)).toBeLessThan(0.01);
  }
}

describe("constrained 2D cleanup", () => {
  it.each([22, 30])("tidies a side chain on a fixed ring at %i px with standard lengths and angles", target => {
    const { molecule } = fixture("c1ccccc1CCCC", target);
    const before = distorted(molecule, [6, 7, 8, 9]);
    const selection = selected(before, [6, 7, 8, 9]);
    const after = cleanUpMoleculeSelection2d(before, selection, engines);
    expectContract(before, after, selection, target);
    for (const i of [7, 8]) {
      const a = after.atoms[i - 1]!, b = after.atoms[i]!, c = after.atoms[i + 1]!;
      const cosine = ((a.x - b.x) * (c.x - b.x) + (a.y - b.y) * (c.y - b.y)) /
        (Math.hypot(a.x - b.x, a.y - b.y) * Math.hypot(c.x - b.x, c.y - b.y));
      expect(cosine).toBeCloseTo(-0.5, 3);
    }
  });

  it("a bond selects both endpoints, without moving the rest of the chain", () => {
    const { molecule } = fixture();
    const before = distorted(molecule, [8, 9]);
    const bond = before.bonds.find(bond => [bond.fromAtomId, bond.toAtomId].every(id =>
      [before.atoms[8]!.id, before.atoms[9]!.id].includes(id)))!;
    const selection = { atomIds: [], bondIds: [bond.id] };
    expectContract(before, cleanUpMoleculeSelection2d(before, selection, engines), selection);
  });

  it.each([false, true])("tidies one ligand while the six-coordinate metal and other ligands stay fixed (dative: %s)", dative => {
    const { molecule } = fixture("[Zn+2](NCC)(NCC)(NCC)(NCC)(NCC)NCC");
    expect(molecule.atoms[0]!.element).toBe("Zn");
    expect(molecule.bonds.filter(bond => [bond.fromAtomId, bond.toAtomId].includes(molecule.atoms[0]!.id))).toHaveLength(6);
    if (dative) molecule.bonds = molecule.bonds.map(bond =>
      [bond.fromAtomId, bond.toAtomId].includes(molecule.atoms[0]!.id)
        ? { ...bond, display: { ...bond.display, bondStyle: "dashed" } } : bond);
    const before = distorted(molecule, [1, 2, 3]);
    const selection = selected(before, [1, 2, 3]);
    expectContract(before, cleanUpMoleculeSelection2d(before, selection, engines), selection);
  });

  it("can move a metal when it is explicitly selected along with a bonded neighbour", () => {
    const { molecule } = fixture("[Zn+2]NCC");
    const before = distorted(molecule, [0, 1, 2]), selection = selected(before, [0, 1, 2]);
    const after = cleanUpMoleculeSelection2d(before, selection, engines);
    expectContract(before, after, selection);
    expect(after.atoms[0]).not.toEqual(before.atoms[0]);
  });

  it("fits a selected ring segment onto two fixed attachments", () => {
    const { molecule } = fixture("C1CCCCC1");
    const before = distorted(molecule, [0, 1, 2]), selection = selected(before, [0, 1, 2]);
    expectContract(before, cleanUpMoleculeSelection2d(before, selection, engines), selection);
  });

  it.each([
    { smiles: "CC1=CC=CC=C1", fused: false },
    { smiles: "CC1=CC=CC2=CC=CC=C12", fused: true }
  ])("preserves the ring-relative double strokes after reflecting $smiles", ({ smiles, fused }) => {
    const { document, molecule } = fixture(smiles);
    const beforeSides = ringInteriorDoubleBondSides(molecule);
    expect(beforeSides.size).toBe(fused ? 5 : 3);
    const [centerId, outsideId, automaticId] = fused ? [...beforeSides.keys()] : [];
    if (fused) molecule.bonds = molecule.bonds.map(bond => {
      const inside = beforeSides.get(bond.id);
      if (!inside) return bond;
      const doubleBondSide = bond.id === centerId ? "center" : bond.id === automaticId ? "automatic" :
        bond.id === outsideId ? (inside === "left" ? "right" : "left") : inside;
      return { ...bond, display: { ...bond.display, doubleBondSide,
        ...(bond.id === outsideId ? { doubleBondSideSource: "user" } : {}) } };
    });
    const before = structuredClone(molecule);
    const depiction = depictSmiles2D(smiles);
    const afterDocument = cleanUpMoleculeSelections2d(document,
      [{ objectId: molecule.id, atomIds: molecule.atoms.slice(1).map(atom => atom.id), bondIds: [] }], {
        ...engines, relayout: () => ({ ...depiction, atoms: depiction.atoms.map(atom => ({ ...atom, y: -atom.y })) })
      });
    const after = afterDocument.pages[0]!.objects[0] as MoleculeObject;
    expect(molecule).toEqual(before);
    expect(after.atoms[0]).toEqual(before.atoms[0]);
    expect(identity(after)).toEqual(identity(before));
    const afterSides = ringInteriorDoubleBondSides(after);
    const canvas = renderToStaticMarkup(createElement(MainWindow, { initialDocument: afterDocument, initialPaletteMode: "hidden" }));
    const svg = exportDocumentToSvg(afterDocument).contents;
    for (const bond of after.bonds) {
      const previousInside = beforeSides.get(bond.id);
      if (!previousInside) continue;
      const inside = afterSides.get(bond.id);
      expect(inside).toBe(previousInside === "left" ? "right" : "left");
      const renderedSide = bond.id === centerId ? "center" : bond.id === outsideId ? previousInside : inside;
      expect(bond.display?.doubleBondSide).toBe(bond.id === automaticId ? "automatic" : renderedSide);
      for (const markup of [canvas, svg]) {
        const stroke = (markup.match(/<line\b[^>]*>/g) ?? []).filter(line =>
          line.includes('data-bond-order="double"') && line.includes(`data-bond-id="${bond.id}"`) &&
          line.includes('data-bond-segment="secondary"'));
        expect(stroke).toHaveLength(1);
        expect(stroke[0]).toContain(`data-double-bond-side="${renderedSide}"`);
      }
    }
  });

  it.each([311, 333])("checks the fitted OCL coordinates against a fixed atom at x=%i", fixedX => {
    const { document, molecule } = fixture("CC.[He]");
    molecule.atoms = molecule.atoms.map((atom, i) => ({ ...atom, x: [267, 333, fixedX][i]!, y: 250 }));
    const selection = selected(molecule, [0, 1]);
    if (fixedX === 311) {
      const before = structuredClone(document);
      expect(() => cleanUpMoleculeSelections2d(document, [{ objectId: molecule.id, ...selection }], engines))
        .toThrow(/would create overlapping atoms/);
      expect(document).toEqual(before);
    } else {
      expect(molecule.atoms[1]!.x).toBe(molecule.atoms[2]!.x);
      const after = cleanUpMoleculeSelection2d(molecule, selection, engines);
      expectContract(molecule, after, selection);
      expect(after.atoms[1]!.x).toBeCloseTo(311, 8);
      expect(after.atoms[1]!.y).toBeCloseTo(250, 8);
    }
  });

  it.each([311, 333])("checks the fitted coordinates against a separate molecule at x=%i", fixedX => {
    const { document, molecule } = fixture("CC.[He]");
    molecule.atoms = molecule.atoms.map((atom, i) => ({ ...atom, x: [267, 333, 350][i]!, y: 250 }));
    const fixed = createSmilesMolecule(document, { x: fixedX, y: 250 }, depictSmiles2D("C"), "C");
    document.pages[0]!.objects.push(fixed);
    expect(fixed.atoms[0]).toMatchObject({ x: fixedX, y: 250 });
    const before = structuredClone(document);
    const clean = () => cleanUpMoleculeSelections2d(document, [{ objectId: molecule.id, ...selected(molecule, [0, 1]) }], engines);
    if (fixedX === 311) {
      expect(clean).toThrow(/would create overlapping atoms/);
    } else {
      const after = clean().pages[0]!.objects;
      expect((after[0] as MoleculeObject).atoms[1]!.x).toBeCloseTo(311, 8);
      expect(after[1]).toEqual(fixed);
    }
    expect(document).toEqual(before);
  });

  it("keeps a standard angle at the fixed middle carbon between selected pentane fragments", () => {
    const { molecule } = fixture("CCCCC");
    molecule.atoms = molecule.atoms.map((atom, i) => ({ ...atom, x: 250 + i * 22, y: 250 }));
    const before = structuredClone(molecule), selection = selected(molecule, [0, 1, 3, 4]);
    const after = cleanUpMoleculeSelection2d(molecule, selection, engines);
    expectContract(molecule, after, selection);
    const [a, centre, b] = [after.atoms[1]!, after.atoms[2]!, after.atoms[3]!];
    const angle = Math.atan2(Math.abs((a.x - centre.x) * (b.y - centre.y) -
      (a.y - centre.y) * (b.x - centre.x)),
    (a.x - centre.x) * (b.x - centre.x) + (a.y - centre.y) * (b.y - centre.y)) * 180 / Math.PI;
    expect(Math.abs(angle - 120)).toBeLessThan(1);
    expect(molecule).toEqual(before);
  });

  it.each([45, -73, 180])("keeps every unselected atom at its exact rendered position at %i degrees without marks", rotation => {
    const { molecule } = fixture();
    const before = { ...distorted(molecule, [8, 9]), rotation };
    const selection = selected(before, [8, 9]);
    const after = cleanUpMoleculeSelection2d(before, selection, engines);
    expectContract(before, after, selection);
    for (let i = 0; i < 8; i++) {
      expect(transformPointForObject(after, after.atoms[i]!)).toEqual(transformPointForObject(before, before.atoms[i]!));
    }
    expect(transformPointForObject(after, after.atoms[9]!)).not.toEqual(transformPointForObject(before, before.atoms[9]!));
  });

  it.each([22, 30].flatMap(bondLengthPx =>
    (["charge", "lone-pair", "radical-dot"] as const).map(kind => ({ bondLengthPx, kind }))
  ))("keeps the unrotated $kind offset at $bondLengthPx px through normalization and a saved-document round trip", ({ bondLengthPx, kind }) => {
    const { document, molecule } = fixture("c1ccccc1CCCO", bondLengthPx);
    document.pages[0]!.objects = [distorted(molecule, [8, 9])];
    const marked = normalizeCommittedDocument(applyChargeToolAtNativeAtom(document,
      kind === "charge" ? { kind, charge: -1 } : { kind },
      { kind: "atom", objectId: molecule.id, atomId: molecule.atoms[9]!.id, distanceToPointer: 0 }));
    const before = marked;
    const beforeMolecule = before.pages[0]!.objects.find(object => object.id === molecule.id) as MoleculeObject;
    const beforeMark = before.pages[0]!.objects.find(object => object.type === "electron-mark") as ElectronMarkObject;
    expect(beforeMark.anchor).toEqual({ kind: "atom", objectId: molecule.id, atomId: molecule.atoms[9]!.id });
    if (kind === "charge") expect(beforeMolecule.atoms[9]!.formalCharge).toBe(-1);
    if (kind === "radical-dot") expect(beforeMolecule.atoms[9]!.markRadicals).toBe(1);

    const cleaned = cleanUpMoleculeSelections2d(before,
      [{ objectId: molecule.id, ...selected(beforeMolecule, [8, 9]) }], engines);
    const after = normalizeCommittedDocument(cleaned);
    const afterMolecule = after.pages[0]!.objects.find(object => object.id === molecule.id) as MoleculeObject;
    const afterMark = after.pages[0]!.objects.find(object => object.id === beforeMark.id) as ElectronMarkObject;
    const beforeAtom = transformPointForObject(beforeMolecule, beforeMolecule.atoms[9]!);
    const afterAtom = transformPointForObject(afterMolecule, afterMolecule.atoms[9]!);
    expect(Math.hypot(afterAtom.x - beforeAtom.x, afterAtom.y - beforeAtom.y)).toBeGreaterThan(1);
    const beforeRenderedMark = transformPointForObject(beforeMark, beforeMark);
    const afterRenderedMark = transformPointForObject(afterMark, afterMark);
    expect(Math.hypot(
      (afterRenderedMark.x - afterAtom.x) - (beforeRenderedMark.x - beforeAtom.x),
      (afterRenderedMark.y - afterAtom.y) - (beforeRenderedMark.y - beforeAtom.y)
    )).toBeLessThan(1e-6);
    expect(afterMark.anchor).toEqual(beforeMark.anchor);
    expect(afterMolecule.atoms.slice(0, 8)).toEqual(beforeMolecule.atoms.slice(0, 8));
    expect(afterMolecule.atoms.map(({ x: _x, y: _y, ...metadata }) => metadata))
      .toEqual(beforeMolecule.atoms.map(({ x: _x, y: _y, ...metadata }) => metadata));
    expect(afterMolecule.bonds).toEqual(beforeMolecule.bonds);
    expect(identity(afterMolecule)).toEqual(identity(beforeMolecule));
    const reopened = normalizeCommittedDocument(deserializeDocument(serializeDocument(after)));
    const reopenedMolecule = reopened.pages[0]!.objects.find(object => object.id === molecule.id) as MoleculeObject;
    expect(reopenedMolecule.atoms[9]!.formalCharge).toBe(beforeMolecule.atoms[9]!.formalCharge);
    expect(reopenedMolecule.atoms[9]!.markRadicals).toBe(beforeMolecule.atoms[9]!.markRadicals);
    expect(identity(reopenedMolecule)).toEqual(identity(beforeMolecule));
  });

  it.each([45, -73, 180].flatMap(rotation =>
    (["charge", "lone-pair", "radical-dot"] as const).map(kind => ({ rotation, kind }))
  ))("refuses moving atoms with $kind marks at $rotation degrees without changing the document", ({ rotation, kind }) => {
    const { document, molecule } = fixture("c1ccccc1CCCO");
    document.pages[0]!.objects = [distorted(molecule, [8, 9])];
    const marked = structuredClone(normalizeCommittedDocument(applyChargeToolAtNativeAtom(document,
      kind === "charge" ? { kind, charge: -1 } : { kind },
      { kind: "atom", objectId: molecule.id, atomId: molecule.atoms[9]!.id, distanceToPointer: 0 })));
    const beforeMolecule = marked.pages[0]!.objects.find(object => object.id === molecule.id) as MoleculeObject;
    beforeMolecule.rotation = rotation;
    const before = structuredClone(marked);
    expect(() => cleanUpMoleculeSelections2d(marked,
      [{ objectId: molecule.id, ...selected(beforeMolecule, [8, 9]) }], engines))
      .toThrow(/Clean Up Selection: can't move atoms with electron marks in a rotated or transformed structure/);
    expect(marked).toEqual(before);
  });

  it.each([
    { scaleX: 2, scaleY: 1, rotationDegrees: 0 },
    { scaleX: 1, scaleY: 0.75, rotationDegrees: 0 },
    { scaleX: 1, scaleY: 1, rotationDegrees: 25 },
    { scaleX: 1, scaleY: 1, rotationDegrees: 0, tiltXDegrees: 20 },
    { scaleX: 1, scaleY: 1, rotationDegrees: 0, tiltYDegrees: -20 }
  ])("refuses moving marked atoms with non-identity transform %j", transform => {
    const { document, molecule } = fixture("c1ccccc1CCCO");
    document.pages[0]!.objects = [distorted(molecule, [8, 9])];
    const marked = structuredClone(normalizeCommittedDocument(applyChargeToolAtNativeAtom(document, { kind: "charge", charge: -1 },
      { kind: "atom", objectId: molecule.id, atomId: molecule.atoms[9]!.id, distanceToPointer: 0 })));
    const beforeMolecule = marked.pages[0]!.objects.find(object => object.id === molecule.id) as MoleculeObject;
    beforeMolecule.transform = transform;
    const before = structuredClone(marked);
    expect(() => cleanUpMoleculeSelections2d(marked,
      [{ objectId: molecule.id, ...selected(beforeMolecule, [8, 9]) }], engines)).toThrow(/Clean Up Selection: can't move atoms/);
    expect(marked).toEqual(before);
  });

  it("allows rotated cleanup when marks are only on fixed atoms", () => {
    const { document, molecule } = fixture("Oc1ccccc1CCC");
    document.pages[0]!.objects = [distorted(molecule, [8, 9])];
    const marked = structuredClone(normalizeCommittedDocument(applyChargeToolAtNativeAtom(document, { kind: "charge", charge: -1 },
      { kind: "atom", objectId: molecule.id, atomId: molecule.atoms[0]!.id, distanceToPointer: 0 })));
    const beforeMolecule = marked.pages[0]!.objects.find(object => object.id === molecule.id) as MoleculeObject;
    beforeMolecule.rotation = 45;
    const after = cleanUpMoleculeSelections2d(marked,
      [{ objectId: molecule.id, ...selected(beforeMolecule, [8, 9]) }], engines);
    expect(after).not.toBe(marked);
    const afterMolecule = after.pages[0]!.objects.find(object => object.id === molecule.id) as MoleculeObject;
    const expected = cleanUpMoleculeSelection2d(beforeMolecule, selected(beforeMolecule, [8, 9]), engines);
    expectContract(beforeMolecule, expected, selected(beforeMolecule, [8, 9]));
    expect(afterMolecule.atoms).toEqual(expected.atoms);
    expect(after.pages[0]!.objects.find(object => object.type === "electron-mark"))
      .toEqual(marked.pages[0]!.objects.find(object => object.type === "electron-mark"));
  });

  describe("partial clean-up of a turned molecule keeps its literal atom-link rule", () => {
    function turnedWithMark(id: string, anchorFor: (molecule: MoleculeObject) => ElectronMarkObject["anchor"], d: number) {
      const { document, molecule } = fixture("c1ccccc1CCCO");
      const turned = { ...distorted(molecule, [8, 9]), rotation: 37 };
      const from = turned.atoms[8]!, to = turned.atoms[9]!;
      const length = Math.hypot(to.x - from.x, to.y - from.y);
      const center = { x: to.x + d * (to.x - from.x) / length, y: to.y + d * (to.y - from.y) / length };
      const mark: ElectronMarkObject = { id, type: "electron-mark", markKind: "charge", charge: 1, anchor: anchorFor(turned),
        x: center.x - 6, y: center.y - 6, width: 12, height: 12, rotation: 0, style: {} };
      document.pages[0]!.objects = [turned, mark];
      return { document, turned, mark };
    }
    const cleanUp = (document: ReturnType<typeof fixture>["document"], turned: MoleculeObject) =>
      cleanUpMoleculeSelections2d(document, [{ objectId: turned.id, ...selected(turned, [8, 9]) }], engines);

    it("refuses a plain link on a moved atom that the commit keeps on its stored atom at any distance", () => {
      const { document, turned } = turnedWithMark("far",
        molecule => ({ kind: "atom", objectId: molecule.id, atomId: molecule.atoms[9]!.id }), 60);
      // rot-pin: stored link wins on turned molecules
      expect(committedElectronMarkAssignments(document.pages[0]!).anchorByMarkId.get("far"))
        .toEqual({ objectId: turned.id, atomId: turned.atoms[9]!.id });
      const before = structuredClone(document);
      expect(() => cleanUp(document, turned)).toThrow("Clean Up Selection: can't move atoms with electron marks in a " +
        "rotated or transformed structure yet. Clean up the whole structure, or remove the transform first.");
      expect(document).toEqual(before);
    });

    it.each([
      { id: "pointMark", kind: "point", anchorFor: (): ElectronMarkObject["anchor"] => ({ kind: "point" }) },
      { id: "bondMark", kind: "bond", anchorFor: (molecule: MoleculeObject): ElectronMarkObject["anchor"] => {
        const [a, b] = [molecule.atoms[8]!.id, molecule.atoms[9]!.id];
        const bond = molecule.bonds.find(candidate =>
          (candidate.fromAtomId === a && candidate.toAtomId === b) || (candidate.fromAtomId === b && candidate.toAtomId === a))!;
        return { kind: "bond", objectId: molecule.id, bondId: bond.id };
      } }
    ])("neither refuses nor moves a $kind mark whose raw owner is the moved atom", ({ id, kind, anchorFor }) => {
      const { document, turned, mark } = turnedWithMark(id, anchorFor, 10);
      expect(mark.anchor.kind).toBe(kind);
      expect(mark.atomAssociation).toBeUndefined();
      expect(nativeElectronMarkAssignments(document.pages[0]!).anchorByMarkId.get(id))
        .toEqual({ objectId: turned.id, atomId: turned.atoms[9]!.id });
      const after = cleanUp(document, turned);
      const cleaned = after.pages[0]!.objects.find(object => object.id === turned.id) as MoleculeObject;
      const moved = cleaned.atoms[9]!;
      expect(moved.x !== turned.atoms[9]!.x || moved.y !== turned.atoms[9]!.y).toBe(true);
      const carried = after.pages[0]!.objects.find(object => object.id === id) as ElectronMarkObject;
      expect({ x: carried.x, y: carried.y }).toEqual({ x: mark.x, y: mark.y });
    });
  });

  it("refuses incompatible fixed neighbours at a boundary carbon instead of distorting its angles", () => {
    const { molecule } = fixture("CC(CC)C");
    molecule.atoms = molecule.atoms.map((atom, i) => ({ ...atom,
      x: [278, 300, 330, 355, 322][i]!, y: [250, 250, 270, 285, 250][i]! }));
    const before = structuredClone(molecule);
    expect(() => cleanUpMoleculeSelection2d(molecule, selected(molecule, [2, 3]), engines)).toThrow(/standard bond angles/);
    expect(molecule).toEqual(before);
  });

  it("refuses impossible fixed attachments instead of moving them or stretching bonds", () => {
    const { molecule } = fixture("CCCC");
    molecule.atoms[0] = { ...molecule.atoms[0]!, x: 0, y: 0 };
    molecule.atoms[3] = { ...molecule.atoms[3]!, x: 1000, y: 0 };
    const before = structuredClone(molecule);
    expect(() => cleanUpMoleculeSelection2d(molecule, selected(molecule, [1, 2]), engines)).toThrow(/keeping the unselected atoms fixed/);
    expect(molecule).toEqual(before);
  });

  it("refuses to straighten standard chain angles merely to span fixed endpoints", () => {
    const { molecule } = fixture("CCCC");
    molecule.atoms[0] = { ...molecule.atoms[0]!, x: 0, y: 0 };
    molecule.atoms[3] = { ...molecule.atoms[3]!, x: 66, y: 0 };
    expect(() => cleanUpMoleculeSelection2d(molecule, selected(molecule, [1, 2]), engines)).toThrow(/standard bond angles/);
  });

  it("deliberately leaves a single selected atom with no selected neighbours unchanged", () => {
    const { molecule } = fixture();
    const before = distorted(molecule, [9]);
    const relayout = vi.fn(engines.relayout);
    expect(cleanUpMoleculeSelection2d(before, selected(before, [9]), { ...engines, relayout })).toBe(before);
    expect(relayout).not.toHaveBeenCalled();
  });

  it("keeps isotope, charge and radical atom metadata and canonical chemistry", () => {
    const { molecule } = fixture("c1ccccc1CC[13CH2][O-]");
    // Exercise the native isotope field directly; the low-level depiction is geometry only.
    molecule.atoms[8] = { ...molecule.atoms[8]!, isotope: 13 };
    const before = distorted(molecule, [6, 7, 8, 9]);
    // Explicit radical metadata stays on its native atom; it is never rebuilt from the engine.
    before.atoms[6] = { ...before.atoms[6]!, markRadicals: 1 };
    const selection = selected(before, [6, 7, 8, 9]);
    expect(identity(before).radicalElectronCount).toBeGreaterThan(0);
    expect(identity(before).formalCharge).toBe(-1);
    expect(before.atoms.some(atom => atom.isotope === 13)).toBe(true);
    expectContract(before, cleanUpMoleculeSelection2d(before, selection, engines), selection);
  });

  it.each(["N[C@@H](F)CCCO", "F/C=C/CCCO"])("preserves the drawn R/S or E/Z in %s", smiles => {
    const { molecule } = fixture(smiles);
    const indices = [molecule.atoms.length - 3, molecule.atoms.length - 2, molecule.atoms.length - 1];
    const before = distorted(molecule, indices), selection = selected(before, indices);
    expectContract(before, cleanUpMoleculeSelection2d(before, selection, engines), selection);
  });

  it("refuses a final geometry that inverts a stereocentre, leaving the document untouched", () => {
    const { molecule, document } = fixture("N[C@@H](F)CCCO");
    const selection = selected(molecule, [0, 1, 2, 3]);
    const before = structuredClone(document);
    // A hostile engine reflects only the selected part; wedges remain native and must fail read-back.
    // Clean Up then tries the reflection of that layout, which restores the drawn centre: accepted.
    const relayout = (molfile: string) => {
      const depiction = relayoutMolfile2D(molfile);
      return { ...depiction, atoms: depiction.atoms.map(atom => ({ ...atom, x: -atom.x })) };
    };
    const after = cleanUpMoleculeSelection2d(molecule, selection, { ...engines, relayout });
    expectContract(molecule, after, selection);
    expect(document).toEqual(before);
    // With two stereocentres, a swap of two ligands at one inverts it in the engine's image and
    // the other in the reflection: every image is refused and the drawing stays unchanged.
    const two = fixture("N[C@@H](F)C[C@H](Cl)CCO");
    const twoBefore = structuredClone(two.document);
    const swapping: typeof engines.relayout = (molfile, options) => {
      const depiction = relayoutMolfile2D(molfile, options);
      return { ...depiction, atoms: depiction.atoms.map((atom, i) =>
        i === 0 ? { ...atom, x: depiction.atoms[2]!.x, y: depiction.atoms[2]!.y }
          : i === 2 ? { ...atom, x: depiction.atoms[0]!.x, y: depiction.atoms[0]!.y } : atom) };
    };
    expect(() => cleanUpMoleculeSelections2d(two.document,
      [{ ...selected(two.molecule, [0, 1, 2, 3, 4, 5, 6]), objectId: two.molecule.id }],
      { ...engines, relayout: swapping })).toThrow(/stereochemistry/);
    expect(two.document).toEqual(twoBefore);
  });


  it("refuses a layout that flips one selected alkene ligand across its fixed double-bond axis", () => {
    const { molecule } = fixture("F/C=C/CCCO");
    const before = structuredClone(molecule);
    const relayout: typeof engines.relayout = (molfile, options) => {
      const depiction = relayoutMolfile2D(molfile, options);
      const a = depiction.atoms[1]!, b = depiction.atoms[2]!, ligand = depiction.atoms[0]!;
      const ux = b.x - a.x, uy = b.y - a.y, vx = ligand.x - a.x, vy = ligand.y - a.y;
      const projection = (ux * vx + uy * vy) / (ux * ux + uy * uy);
      return { ...depiction, atoms: depiction.atoms.map((atom, i) => i === 0
        ? { ...atom, x: a.x + 2 * ux * projection - vx, y: a.y + 2 * uy * projection - vy } : atom) };
    };
    expect(() => cleanUpMoleculeSelection2d(molecule, selected(molecule, [0, 1]),
      { ...engines, relayout })).toThrow(/stereochemistry/);
    expect(molecule).toEqual(before);
  });

  it("no selection and whole-molecule selection leave the established whole cleanup path unchanged", () => {
    const { molecule, document } = fixture();
    const before = distorted(molecule, [6, 7, 8, 9]);
    document.pages[0]!.objects = [before];
    const relayout = vi.fn(engines.relayout);
    expect(cleanUpMoleculeSelection2d(before, { atomIds: [], bondIds: [] }, { ...engines, relayout })).toBe(before);
    expect(cleanUpMoleculeSelection2d(before, selected(before, before.atoms.map((_, i) => i)),
      { ...engines, relayout })).toBe(before);
    expect(relayout).not.toHaveBeenCalled();
    expect(cleanUpMoleculeSelections2d(document, [], engines)).toBe(document);
    const legacy = cleanUpNativeMolecules2d(document, [before.id]);
    expect(cleanUpMoleculeSelections2d(legacy, [{ objectId: before.id, ...selected(before, before.atoms.map((_, i) => i)) }], engines)).toBe(legacy);
    expect(identity(legacy.pages[0]!.objects[0] as MoleculeObject)).toEqual(identity(before));
  });
});

describe("constrained 2D cleanup chooses the layout's handedness", () => {
  const mirroredEngines: typeof engines = { ...engines, relayout: (molfile, options) => {
    const depiction = relayoutMolfile2D(molfile, options);
    return { ...depiction, atoms: depiction.atoms.map(atom => ({ ...atom, x: -atom.x })) };
  } };
  const orientations = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330]
    .flatMap(degrees => [false, true].map(flip => ({ degrees, flip })));

  function neighbours(molecule: MoleculeObject) {
    const index = new Map(molecule.atoms.map((atom, i) => [atom.id, i]));
    const adjacency = molecule.atoms.map(() => [] as number[]);
    for (const bond of molecule.bonds) {
      const a = index.get(bond.fromAtomId)!, b = index.get(bond.toAtomId)!;
      adjacency[a]!.push(b); adjacency[b]!.push(a);
    }
    return adjacency;
  }
  /** The first ring of `size` atoms, in cycle order. */
  function ring(molecule: MoleculeObject, size: number) {
    const adjacency = neighbours(molecule);
    const search = (path: number[]): number[] | undefined => {
      const last = path[path.length - 1]!;
      for (const next of adjacency[last]!) {
        if (next === path[0] && path.length === size) return path;
        if (next > path[0]! && !path.includes(next) && path.length < size) {
          const found = search([...path, next]);
          if (found) return found;
        }
      }
      return undefined;
    };
    for (let start = 0; start < molecule.atoms.length; start++) {
      const found = search([start]);
      if (found) return found;
    }
    throw new Error(`no ${size}-membered ring`);
  }
  const signedArea = (molecule: MoleculeObject, cycle: readonly number[]) => cycle.reduce((sum, i, k) => {
    const a = molecule.atoms[i]!, b = molecule.atoms[cycle[(k + 1) % cycle.length]!]!;
    return sum + a.x * b.y - b.x * a.y;
  }, 0);
  /** Turn (and optionally flip) the drawing about its centre, then push one selected atom off its place. */
  function drawn(smiles: string, degrees: number, flip: boolean, pushed?: number) {
    const { document, molecule } = fixture(smiles);
    const original = structuredClone(molecule);
    const cx = molecule.atoms.reduce((sum, atom) => sum + atom.x, 0) / molecule.atoms.length;
    const cy = molecule.atoms.reduce((sum, atom) => sum + atom.y, 0) / molecule.atoms.length;
    const t = degrees * Math.PI / 180;
    molecule.atoms = molecule.atoms.map((atom, i) => {
      const x = atom.x - cx, y = (flip ? -1 : 1) * (atom.y - cy);
      return { ...atom, x: cx + x * Math.cos(t) - y * Math.sin(t) + (i === pushed ? 9 : 0),
        y: cy + x * Math.sin(t) + y * Math.cos(t) + (i === pushed ? 7 : 0) };
    });
    // A flipped drawing keeps its double strokes on the ring side, as a real reflection does.
    if (flip) molecule.bonds = reconcileRingDoubleBondSides(original, molecule);
    document.pages[0]!.objects = [molecule];
    return { document, molecule };
  }
  function expectSameResult(a: MoleculeObject, b: MoleculeObject) {
    for (const [i, atom] of a.atoms.entries()) {
      expect(b.atoms[i]!.x).toBeCloseTo(atom.x, 6);
      expect(b.atoms[i]!.y).toBeCloseTo(atom.y, 6);
    }
  }

  describe.each([
    { smiles: "C1CCc2ccccc2CC1", size: 7 },
    { smiles: "c1ccc2ccccc2c1", size: 6 }
  ])("re-laying one ring of fused $smiles", ({ smiles, size }) => {
    it.each(orientations)("cleans up at $degrees degrees (flipped: $flip), whatever the engine's handedness", ({ degrees, flip }) => {
      const probe = fixture(smiles).molecule, cycle = ring(probe, size);
      const pushed = cycle.find(i => neighbours(probe)[i]!.length === 2)!;
      const { molecule } = drawn(smiles, degrees, flip, pushed);
      const selection = selected(molecule, cycle);
      const before = structuredClone(molecule);
      const after = cleanUpMoleculeSelection2d(molecule, selection, engines);
      expectContract(molecule, after, selection);
      expect(molecule).toEqual(before);
      // The new ring stays on the side it was drawn on: its cycle keeps the drawn winding.
      expect(Math.sign(signedArea(after, cycle))).toBe(Math.sign(signedArea(molecule, cycle)));
      expectSameResult(after, cleanUpMoleculeSelection2d(molecule, selection, mirroredEngines));
    });
  });

  // 2-methyl, 2-ethyl and 2-propyl benzocycloheptene: the bicycle is selected, the chain is not.
  describe.each([
    { label: "one fixed atom", smiles: "CC1CCc2ccccc2CC1", fixed: 1, collinear: false },
    { label: "two fixed atoms", smiles: "CCC1CCc2ccccc2CC1", fixed: 2, collinear: false },
    { label: "three collinear fixed atoms", smiles: "CCCC1CCc2ccccc2CC1", fixed: 3, collinear: true }
  ])("with $label", ({ smiles, fixed, collinear }) => {
    function arrange(degrees: number, flip: boolean) {
      const { document, molecule } = drawn(smiles, degrees, flip, fixed + 2);
      if (collinear) {
        // Straighten the chain: the fixed atoms lie on one line, so they cannot tell the images apart.
        const root = molecule.atoms[2]!, next = molecule.atoms[1]!;
        const dx = next.x - root.x, dy = next.y - root.y;
        molecule.atoms[1] = { ...next, x: root.x + dx, y: root.y + dy };
        molecule.atoms[0] = { ...molecule.atoms[0]!, x: root.x + 2 * dx, y: root.y + 2 * dy };
      }
      return { document, molecule };
    }
    it.each(orientations)("cleans up at $degrees degrees (flipped: $flip) in either image the engine returns", ({ degrees, flip }) => {
      const { molecule } = arrange(degrees, flip);
      const selection = selected(molecule, molecule.atoms.slice(fixed).map((_, i) => i + fixed));
      const withoutSides = (bonds: MoleculeObject["bonds"]) =>
        bonds.map(({ display, ...bond }) => ({ ...bond, display: { ...display, doubleBondSide: undefined } }));
      for (const relayoutEngines of [engines, mirroredEngines]) {
        // These fixed atoms cannot tell the two images apart, so the engine's own image is kept
        // whenever it passes. Turning the bicycle over may move its double strokes to the
        // reconciled ring side; nothing else about the bonds changes.
        const after = cleanUpMoleculeSelection2d(molecule, selection, relayoutEngines);
        expectContract(molecule, { ...after, bonds: molecule.bonds }, selection);
        expect(withoutSides(after.bonds)).toEqual(withoutSides(molecule.bonds));
      }
    });
  });

  describe.each([
    // A methyl-bearing stereocentre inside the re-laid seven-membered ring.
    { label: "inside the selection", smiles: "C[C@H]1CCCc2ccccc2C1", inside: true },
    // 1-(benzocycloheptenyl)ethanol: the stereocentre stays fixed beside the re-laid ring.
    { label: "outside the selection", smiles: "O[C@@H](C)c1ccc2c(c1)CCCCC2", inside: false }
  ])("with a wedged stereocentre $label", ({ smiles, inside }) => {
    it.each(orientations)("keeps R/S at $degrees degrees (flipped: $flip)", ({ degrees, flip }) => {
      const probe = fixture(smiles).molecule, cycle = ring(probe, 7);
      expect(cycle.includes(1)).toBe(inside);
      expect(probe.bonds.filter(bond => bond.display?.bondStyle === "wedge" || bond.display?.bondStyle === "hashed"))
        .not.toHaveLength(0);
      expect(identity(probe).stereo).not.toEqual(identity({ ...probe, atoms: probe.atoms.map(atom => ({ ...atom, x: -atom.x })) }).stereo);
      const pushed = cycle.find(i => i !== 1 && neighbours(probe)[i]!.length === 2)!;
      const { molecule } = drawn(smiles, degrees, flip, pushed);
      const selection = selected(molecule, cycle);
      // expectContract compares canonical SMILES and stereo tags of the final coordinates.
      const after = cleanUpMoleculeSelection2d(molecule, selection, engines);
      expectContract(molecule, after, selection);
      const mirroredAfter = cleanUpMoleculeSelection2d(molecule, selection, mirroredEngines);
      expectContract(molecule, mirroredAfter, selection);
      expectSameResult(after, mirroredAfter);
    });
  });

  it("uses a mirrored layout from a stubbed engine, refitting it onto the fixed ring", () => {
    const { molecule } = drawn("C1CCc2ccccc2CC1", 0, false, 1);
    const cycle = ring(molecule, 7), selection = selected(molecule, cycle);
    const relayout = vi.fn(mirroredEngines.relayout);
    const after = cleanUpMoleculeSelection2d(molecule, selection, { ...engines, relayout });
    expect(relayout).toHaveBeenCalled();
    expectContract(molecule, after, selection);
    expect(Math.sign(signedArea(after, cycle))).toBe(Math.sign(signedArea(molecule, cycle)));
  });

  it.each([false, true])("still refuses a ring that cannot fit its stretched fixed ring (mirrored engine: %s)", mirror => {
    const { document, molecule } = drawn("c1ccc2ccccc2c1", 30, false);
    const cycle = ring(molecule, 6);
    const fixedAtoms = molecule.atoms.flatMap((_, i) => cycle.includes(i) ? [] : [i]);
    const cx = fixedAtoms.reduce((sum, i) => sum + molecule.atoms[i]!.x, 0) / fixedAtoms.length;
    const cy = fixedAtoms.reduce((sum, i) => sum + molecule.atoms[i]!.y, 0) / fixedAtoms.length;
    molecule.atoms = molecule.atoms.map((atom, i) => cycle.includes(i) ? atom
      : { ...atom, x: cx + 1.6 * (atom.x - cx), y: cy + 1.6 * (atom.y - cy) });
    document.pages[0]!.objects = [molecule];
    const before = structuredClone(document);
    expect(() => cleanUpMoleculeSelections2d(document, [{ objectId: molecule.id, ...selected(molecule, cycle) }],
      mirror ? mirroredEngines : engines)).toThrow(/Clean Up Selection refused: .*keeping the unselected atoms fixed/);
    expect(document).toEqual(before);
  });
});

describe("constrained 2D cleanup tries the engine's own image first", () => {
  /** Turn the drawing about its centre, then drag one atom by (dx, dy). */
  function dragged(smiles: string, degrees: number, atom: number, dx: number, dy: number) {
    const { document, molecule } = fixture(smiles);
    const cx = molecule.atoms.reduce((sum, a) => sum + a.x, 0) / molecule.atoms.length;
    const cy = molecule.atoms.reduce((sum, a) => sum + a.y, 0) / molecule.atoms.length;
    const t = degrees * Math.PI / 180;
    molecule.atoms = molecule.atoms.map((a, i) => {
      const x = a.x - cx, y = a.y - cy;
      return { ...a, x: cx + x * Math.cos(t) - y * Math.sin(t) + (i === atom ? dx : 0),
        y: cy + x * Math.sin(t) + y * Math.cos(t) + (i === atom ? dy : 0) };
    });
    document.pages[0]!.objects = [molecule];
    return { document, molecule };
  }
  const round = (molecule: MoleculeObject) => molecule.atoms.map(atom => [+atom.x.toFixed(3), +atom.y.toFixed(3)]);

  it.each([
    // Two enantiomeric centres in two components: no single image choice keeps both unless each
    // component keeps the engine's image.
    { label: "two enantiomeric components", smiles: "F[C@H](Cl)C.F[C@@H](Cl)C.[He]", degrees: 0, atom: 0, dx: 55, dy: 44, selection: [0, 1, 2, 3, 4, 5, 6, 7],
      // Coordinates from 83e86cc9, before mirrored images were tried.
      base: [[316.576, 224.229], [296.15, 232.4], [278.861, 218.795], [293.013, 254.175], [282.4, 300.6],
        [282.4, 278.6], [301.453, 267.6], [263.347, 267.6], [336.653, 250]] },
    // A turned meso diol: a reflection keeps the canonical identity but inverts both centres by atom.
    { label: "a turned meso diol", smiles: "C[C@H](O)[C@H](O)C.[He]", degrees: 60, atom: 0, dx: 70, dy: -55, selection: [0, 1, 2, 3, 4, 5],
      base: [[310.194, 260.52], [294.91, 244.695], [273.564, 250.019], [300.973, 223.547], [322.319, 218.224],
        [285.69, 207.723], [313.401, 290.272]] }
  ])("keeps the result accepted before mirrored images were tried, with $label", ({ smiles, degrees, atom, dx, dy, selection, base }) => {
    const { document, molecule } = dragged(smiles, degrees, atom, dx, dy);
    const before = structuredClone(document);
    const after = cleanUpMoleculeSelections2d(document, [{ objectId: molecule.id, ...selected(molecule, selection) }], engines);
    expect(document).toEqual(before);
    const cleaned = cleanUpMoleculeSelection2d(molecule, selected(molecule, selection), engines);
    expect((after.pages[0]!.objects[0] as MoleculeObject).atoms).toEqual(cleaned.atoms);
    // expectContract compares stereo tags by atom, so an inverted meso pair is caught too.
    expectContract(molecule, cleaned, selected(molecule, selection));
    expect(round(cleaned)).toEqual(base);
  });

  it("reports the first refusal when every image is refused", () => {
    const { document, molecule } = dragged("F[C@H](Cl)C.F[C@@H](Cl)C.[He]", 0, 0, 55, 44);
    const before = structuredClone(document);
    let calls = 0;
    const assertIdentity = vi.fn(() => { throw new Error(`Clean Up Selection refused: check ${++calls}.`); });
    expect(() => cleanUpMoleculeSelections2d(document, [{ objectId: molecule.id, ...selected(molecule, [0, 1, 2, 3, 4, 5, 6, 7]) }],
      { ...engines, assertIdentity })).toThrow("Clean Up Selection refused: check 1.");
    // The engine's image was refused first; reflections were tried after it (some of the
    // three other combinations of the two components' images stop at a geometry check).
    expect(assertIdentity.mock.calls.length).toBeGreaterThan(1);
    expect(document).toEqual(before);
  });

  it("refuses incomplete engine coordinates at once, without trying a reflection", () => {
    const { document, molecule } = dragged("F[C@H](Cl)C.F[C@@H](Cl)C.[He]", 0, 0, 55, 44);
    const relayout = vi.fn((molfile: string, options: { fixedAtomIndices: readonly number[] }) => {
      const depiction = relayoutMolfile2D(molfile, options);
      return { ...depiction, atoms: depiction.atoms.slice(1) };
    });
    const assertIdentity = vi.fn(assertConstrainedLayoutIdentity);
    expect(() => cleanUpMoleculeSelections2d(document, [{ objectId: molecule.id, ...selected(molecule, [0, 1, 2, 3]) }],
      { relayout, assertIdentity })).toThrow(/incomplete coordinates/);
    expect(relayout).toHaveBeenCalledTimes(1);
    expect(assertIdentity).not.toHaveBeenCalled();
  });
});
