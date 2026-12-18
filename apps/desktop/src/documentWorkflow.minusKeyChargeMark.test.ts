import { beforeAll, describe, expect, it } from "vitest";
import type { ChemDraftDocument, ElectronMarkObject, MoleculeAtom, MoleculeObject } from "@chemdraft/chem-core";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import { nativeSingleBondGraphMetadata, nativeSingleBondGraphSmiles } from "@chemdraft/document-workflow-core";
import { createDocumentHistory, undo } from "@chemdraft/chem-core";
import {
  applyChargeToolAtNativeAtom,
  committedElectronMarkAssignments,
  createPhase4Document,
  exportPhase4Cdxml,
  insertNativeSingleBondMolecule,
  nativeOwnChargePressRefusal,
  normalizeCommittedDocument,
  openNativeDocument
} from "./documentWorkflow";

// The hovered `-` / `+` keys (and a charge-tool click) call applyChargeToolAtNativeAtom(document, ±1, hoveredAtom) in
// MainWindow.addChargeToHoveredNativeAtom and commit the result through commit normalization
// (normalizeCommittedDocument). Whatever the press does, the stored charge and the charge marks
// drawn on the atom must agree, and the CDXML written for it must report that same charge.

type Target = { objectId: string; kind: "atom"; atomId: string; distanceToPointer: number };

const cdxml = (node: string) =>
  `<?xml version="1.0" encoding="UTF-8" ?><CDXML BondLength="30"><page id="1" BoundingBox="0 0 400 300" Width="400" Height="300">` +
  `<fragment id="2"><n id="3" p="100 100" Element="6"/><n id="4" p="130 100" Element="6"/><b id="5" B="3" E="4" Order="1"/>${node}` +
  `</fragment></page></CDXML>`;

function molecule(document: ChemDraftDocument): MoleculeObject {
  const object = document.pages[0].objects.find((candidate): candidate is MoleculeObject => candidate.type === "molecule");
  if (!object) throw new Error("Expected molecule");
  return object;
}

function marksOnAtom(document: ChemDraftDocument, target: Target): ElectronMarkObject[] {
  const page = document.pages[0];
  const owners = committedElectronMarkAssignments(page).anchorByMarkId;
  return page.objects.filter((object): object is ElectronMarkObject =>
    object.type === "electron-mark" && object.markKind === "charge" &&
    ((object.anchor.kind === "atom" && object.anchor.objectId === target.objectId && object.anchor.atomId === target.atomId) ||
      (owners.get(object.id)?.objectId === target.objectId && owners.get(object.id)?.atomId === target.atomId)));
}

function press(document: ChemDraftDocument, charge: 1 | -1, target: Target): ChemDraftDocument {
  return normalizeCommittedDocument(applyChargeToolAtNativeAtom(document, charge, target));
}

function pressSpec(document: ChemDraftDocument, spec: Parameters<typeof applyChargeToolAtNativeAtom>[1], target: Target) {
  return normalizeCommittedDocument(applyChargeToolAtNativeAtom(document, spec, target));
}

function importedAtom(node: string, charge: number) {
  const opened = openNativeDocument(cdxml(node));
  expect(opened.document).toBeDefined();
  const document = normalizeCommittedDocument(opened.document!, { preserveElectronMarks: true });
  const atom = molecule(document).atoms.find(candidate => candidate.formalCharge === charge)!;
  expect(atom).toBeDefined();
  const target: Target = { objectId: molecule(document).id, kind: "atom", atomId: atom.id, distanceToPointer: 0 };
  return { document, target };
}

function atomOf(document: ChemDraftDocument, target: Target): MoleculeAtom {
  return molecule(document).atoms.find(atom => atom.id === target.atomId)!;
}

function report(document: ChemDraftDocument, target: Target) {
  const marks = marksOnAtom(document, target);
  const exported = exportPhase4Cdxml(document);
  return {
    storedCharge: atomOf(document, target).formalCharge,
    markCharges: marks.map(mark => mark.charge),
    netMarkCharge: marks.reduce((sum, mark) => sum + (typeof mark.charge === "number" ? mark.charge : 0), 0),
    warnings: exported.warnings.map(warning => typeof warning === "string" ? warning : warning.message),
    text: exported.contents
  };
}

/**
 * What is drawn must equal what is stored: the label draws the atom's own charge (formalCharge -
 * markCharge), the marks draw the rest, so (a) the net charge of the marks on the atom is its stored
 * markCharge, (b) an atom is never drawn with BOTH its own label charge and a mark (a minus on a
 * +1 label stored 0 yet drew both signs), (c) zero stored charge means no mark, and (d) the CDXML
 * written reports the stored charge with no "kept only in" warning.
 */
function expectDrawnAgreesWithStored(document: ChemDraftDocument, target: Target) {
  const result = report(document, target);
  const atom = atomOf(document, target);
  const ownCharge = atom.formalCharge - (atom.markCharge ?? 0);
  expect(result.netMarkCharge).toBe(atom.markCharge ?? 0);
  if (result.markCharges.length > 0) expect(ownCharge).toBe(0);
  if (atom.formalCharge === 0) expect(result.markCharges).toEqual([]);
  expect(result.warnings.filter(text => /kept only in/i.test(text))).toEqual([]);
  const written = /Charge="(-?\d+)"/.exec(result.text.slice(result.text.indexOf("<n ")))?.[1];
  // Only the pressed atom is charged in these fixtures, so the file's one Charge is its charge.
  expect(Number(written ?? 0)).toBe(atom.formalCharge);
  return result;
}

function drawnEthane(element: string, charge: number) {
  const base = insertNativeSingleBondMolecule(createPhase4Document("Minus key"), { x: 300, y: 300 });
  const object = molecule(base);
  const atom = object.atoms[0]!;
  const next = { ...object, atoms: object.atoms.map(candidate =>
    candidate.id === atom.id ? { ...candidate, element, formalCharge: charge } : candidate) };
  const document = normalizeCommittedDocument({ ...base, pages: base.pages.map(page => ({ ...page,
    objects: page.objects.map(candidate => candidate.id === next.id ? next : candidate) })) });
  return { document, target: { objectId: object.id, kind: "atom" as const, atomId: atom.id, distanceToPointer: 0 } };
}

describe("the hovered - and + keys keep the drawn charge mark equal to the stored charge", () => {
  beforeAll(() => installNodeRdkitModuleLoader());

  const importedLabels = [
    ["Unspecified Ar label, +1", '<n id="6" NodeType="Unspecified" Charge="1" p="160 100"><t id="7"><s>Ar</s></t></n><b id="8" B="4" E="6" Order="1"/>'],
    ["Nickname Ar group, +1", '<n id="6" NodeType="Nickname" Element="6" Charge="1" p="160 100"><fragment id="9"><n id="10" Element="6" p="160 100"/></fragment><t id="7"><s>Ar</s></t></n><b id="8" B="4" E="6" Order="1"/>']
  ] as const;

  it.each(importedLabels)("imported %s: - then + keeps marks and charge in agreement and then + restores the charge", (_name, node) => {
    const { document, target } = importedAtom(node, 1);
    const afterMinus = press(document, -1, target);
    const minus = expectDrawnAgreesWithStored(afterMinus, target);
    // `-` decrements the stored charge: +1 becomes 0, and nothing is drawn on the neutral atom.
    expect(minus.storedCharge).toBe(0);
    expect(minus.markCharges).toEqual([]);
    const afterPlus = press(afterMinus, 1, target);
    const plus = expectDrawnAgreesWithStored(afterPlus, target);
    // A neutral atom with no marks keeps its old + press: it places a mark, so +1 is back but
    // held by a mark (the own-charge round trip is the +2 case below).
    expect(plus.storedCharge).toBe(1);
  });

  it.each([
    ["C+ then -", "C", 1, -1, 0],
    ["O- then +", "O", -1, 1, 0],
    ["N+ then -", "N", 1, -1, 0],
    ["N2+ then -", "N", 2, -1, 1]
  ] as const)("drawn %s (charge stored on the atom, no mark)", (_name, element, charge, key, expected) => {
    const { document, target } = drawnEthane(element, charge);
    expect(atomOf(document, target).formalCharge).toBe(charge);
    const result = expectDrawnAgreesWithStored(press(document, key, target), target);
    expect(result.storedCharge).toBe(expected);
  });

  it.each([["N+ then +", "N", 1, 1], ["O- then -", "O", -1, -1]] as const)(
    "drawn %s: the same sign also edits the own charge and adds no mark", (_name, element, charge, key) => {
    const { document, target } = drawnEthane(element, charge);
    const pressed = press(document, key, target);
    const result = expectDrawnAgreesWithStored(pressed, target);
    expect(result.storedCharge).toBe(charge + key);
    expect(result.markCharges).toEqual([]);
    expect(atomOf(pressed, target).markCharge ?? 0).toBe(0);
  });

  it("a drawn N2+ pressed - then + comes back to N2+", () => {
    const { document, target } = drawnEthane("N", 2);
    const down = press(document, -1, target);
    expect(atomOf(down, target).formalCharge).toBe(1);
    const up = press(down, 1, target);
    expect(atomOf(up, target)).toEqual(atomOf(document, target));
    expectDrawnAgreesWithStored(up, target);
    expect(marksOnAtom(up, target)).toEqual([]);
  });

  it("an imported Ar2+ group label pressed - then + comes back exactly", () => {
    const { document, target } = importedAtom(importedLabels[1][1].replace('Charge="1"', 'Charge="2"'), 2);
    const before = atomOf(document, target);
    const down = press(document, -1, target);
    expect(atomOf(down, target).formalCharge).toBe(1);
    expect(atomOf(down, target).element).toBe(before.element);
    expect(atomOf(press(down, 1, target), target)).toEqual(before);
  });

  it("the own charge stops at the ±9 limit, and the refusal says so", () => {
    const { document, target } = drawnEthane("N", 9);
    expect(press(document, 1, target)).toEqual(document);
    expect(nativeOwnChargePressRefusal(document, 1, target)).toBe("Cannot change the charge of N: it would go beyond ±9");
    expect(nativeOwnChargePressRefusal(document, -1, target)).toBeUndefined();
    expect(atomOf(press(document, -1, target), target).formalCharge).toBe(8);
    const negative = drawnEthane("O", -9);
    expect(press(negative.document, -1, negative.target)).toEqual(negative.document);
    expect(nativeOwnChargePressRefusal(negative.document, -1, negative.target)).toBe(
      "Cannot change the charge of O: it would go beyond ±9");
  });

  it("an imported own charge already beyond ±9 may move toward zero but not further out", () => {
    for (const [charge, towardZero, away] of [[12, -1, 1], [-12, 1, -1]] as const) {
      const { document, target } = drawnEthane("N", charge);
      expect(nativeOwnChargePressRefusal(document, away, target)).toBe("Cannot change the charge of N: it would go beyond ±9");
      expect(press(document, away, target)).toEqual(document);
      expect(nativeOwnChargePressRefusal(document, towardZero, target)).toBeUndefined();
      const pressed = press(document, towardZero, target);
      expect(atomOf(pressed, target).formalCharge).toBe(charge + towardZero);
      expect(marksOnAtom(pressed, target)).toEqual([]);
    }
  });

  it("a radical-ion press still adds a mark over an own charge, by design", () => {
    const { document, target } = drawnEthane("N", 1);
    const pressed = pressSpec(document, { kind: "charge", charge: -1, radical: true }, target);
    const marks = marksOnAtom(pressed, target);
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ markKind: "charge", charge: -1, radical: true });
    expect(nativeOwnChargePressRefusal(document, { kind: "charge", charge: -1, radical: true }, target)).toBeUndefined();
  });

  it("a ring N+ with a hydrogen pressed - becomes the neutral ring N with one fewer hydrogen", () => {
    const base = insertNativeSingleBondMolecule(createPhase4Document("Pyridinium"), { x: 300, y: 300 });
    const target0 = molecule(base);
    const atoms = ["N", "C", "C", "C", "C", "C"].map((element, index) => ({
      id: `ring_${index}`, element, x: 300 + 30 * Math.cos(index * Math.PI / 3), y: 300 + 30 * Math.sin(index * Math.PI / 3),
      formalCharge: index === 0 ? 1 : 0
    }));
    const bonds = Array.from({ length: 6 }, (_, index) => ({
      id: `bond_${index}`, fromAtomId: `ring_${index}`, toAtomId: `ring_${(index + 1) % 6}`,
      order: index % 2 === 0 ? "double" as const : "single" as const
    }));
    const ring = {
      ...target0, atoms, bonds,
      structure: nativeSingleBondGraphSmiles(atoms, bonds),
      chemistry: nativeSingleBondGraphMetadata(atoms, bonds)
    };
    const document = normalizeCommittedDocument({ ...base, pages: base.pages.map(page => ({ ...page,
      objects: page.objects.map(candidate => candidate.id === ring.id ? ring : candidate) })) });
    const target: Target = { objectId: ring.id, kind: "atom", atomId: "ring_0", distanceToPointer: 0 };
    // Pyridinium: the N+ carries the hydrogen that makes it C5H6N+.
    expect(molecule(document).chemistry).toMatchObject({ formula: "C5H6N", totalCharge: 1 });
    const pressed = press(document, -1, target);
    expect(atomOf(pressed, target).formalCharge).toBe(0);
    expect(marksOnAtom(pressed, target)).toEqual([]);
    // Neutral pyridine N has no hydrogen: the hydrogen left with the charge.
    expect(molecule(pressed).chemistry).toMatchObject({ formula: "C5H5N", totalCharge: 0 });
    expect(molecule(pressed).structure).toBe("N1=CC=CC=C1");
  });

  it("a typed Ac+ (acylium) pressed - is refused with a specific message and changes nothing", () => {
    const base = insertNativeSingleBondMolecule(createPhase4Document("Acylium"), { x: 300, y: 300 });
    const object = molecule(base);
    const keep = object.atoms[0]!;
    const atoms = [{ ...keep, element: "Ac", formalCharge: 1, labelLiteral: true, labelAsGroup: true }];
    const lone = { ...object, atoms, bonds: [] };
    const document = normalizeCommittedDocument({ ...base, pages: base.pages.map(page => ({ ...page,
      objects: page.objects.map(candidate => candidate.id === lone.id ? lone : candidate) })) });
    const target: Target = { objectId: lone.id, kind: "atom", atomId: keep.id, distanceToPointer: 0 };
    expect(atomOf(document, target)).toMatchObject({ element: "Ac", formalCharge: 1, labelAsGroup: true });
    for (const key of [-1, 1] as const) {
      expect(press(document, key, target)).toEqual(document);
      expect(nativeOwnChargePressRefusal(document, key, target)).toMatch(/Cannot change the charge of Ac\+.*acylium/);
    }
  });

  it("each press is one document change: one history entry, and one undo restores the atom", () => {
    const { document, target } = drawnEthane("N", 2);
    const down = applyChargeToolAtNativeAtom(document, -1, target);
    expect(down).not.toBe(document);
    // Only the molecule object changed: no mark was added or removed.
    expect(down.pages[0].objects.map(object => object.id)).toEqual(document.pages[0].objects.map(object => object.id));
    let history = { ...createDocumentHistory(document), past: [document], present: down };
    expect(history.past).toHaveLength(1);
    history = undo(history);
    expect(history.present).toBe(document);
    expect(history.past).toHaveLength(0);
  });

  it.each([
    ["C", 0, 1, -1], ["C", 0, -1, 1], ["N", 0, 1, -1], ["O", 0, -1, 1]
  ] as const)("a mark-only %s%+d: %s then the cancelling key leaves no mark", (element, _start, first, second) => {
    const { document, target } = drawnEthane(element, 0);
    const charged = press(document, first, target);
    expect(report(charged, target).markCharges).toEqual([first]);
    const cancelled = press(charged, second, target);
    const result = report(cancelled, target);
    expect(result.storedCharge).toBe(0);
    expect(result.markCharges).toEqual([]);
  });
});
