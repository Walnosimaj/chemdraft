import { beforeAll, describe, expect, it } from "vitest";
import type { ChemDraftDocument, ElectronMarkObject, MoleculeAtom, MoleculeObject } from "@chemdraft/chem-core";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import {
  applyChargeToolAtNativeAtom,
  committedElectronMarkAssignments,
  createPhase4Document,
  exportPhase4Cdxml,
  insertNativeSingleBondMolecule,
  normalizeCommittedDocument,
  openNativeDocument
} from "./documentWorkflow";

// The hovered `-` / `+` keys call applyChargeToolAtNativeAtom(document, ±1, hoveredAtom) in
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

  it.each(importedLabels)("imported %s: - then + keeps marks and charge in agreement", (_name, node) => {
    const opened = openNativeDocument(cdxml(node));
    expect(opened.document).toBeDefined();
    const document = normalizeCommittedDocument(opened.document!, { preserveElectronMarks: true } as never);
    const atom = molecule(document).atoms.find(candidate => candidate.formalCharge === 1)!;
    expect(atom).toBeDefined();
    const target: Target = { objectId: molecule(document).id, kind: "atom", atomId: atom.id, distanceToPointer: 0 };
    const afterMinus = press(document, -1, target);
    const minus = expectDrawnAgreesWithStored(afterMinus, target);
    console.log(`[imported ${_name}] after "-": stored=${minus.storedCharge} marks=${JSON.stringify(minus.markCharges)}`);
    // `-` decrements the stored charge: +1 becomes 0, and nothing is drawn on the neutral atom.
    expect(minus.storedCharge).toBe(0);
    expect(minus.markCharges).toEqual([]);
    const afterPlus = press(afterMinus, 1, target);
    const plus = expectDrawnAgreesWithStored(afterPlus, target);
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
    console.log(`[drawn ${_name}] stored=${result.storedCharge} marks=${JSON.stringify(result.markCharges)}`);
    expect(result.storedCharge).toBe(expected);
  });

  it.each([["N+ then +", "N", 1, 1], ["O- then -", "O", -1, -1]] as const)(
    "drawn %s: the same sign adds a mark of its own share to the label's charge", (_name, element, charge, key) => {
    const { document, target } = drawnEthane(element, charge);
    const result = report(press(document, key, target), target);
    expect(result.storedCharge).toBe(charge + key);
    expect(result.markCharges).toEqual([key]);
    expect(atomOf(press(document, key, target), target).markCharge).toBe(key);
    expect(result.warnings.filter(text => /kept only in/i.test(text))).toEqual([]);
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
