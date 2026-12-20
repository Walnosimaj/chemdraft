import { beforeAll, describe, expect, it } from "vitest";
import { applyPatches, serializeDocument, type ChemDraftDocument, type MoleculeAtom, type MoleculeObject } from "@chemdraft/chem-core";
import { atomProblem, nativeSingleBondGraphMetadata, nativeSingleBondGraphSmiles } from "@chemdraft/document-workflow-core";
import { exportDocumentToSvg } from "@chemdraft/export-engine";
import { atomDisplayLabel, nativeAtomLabelReading, nonElementAtomLabelPlacement } from "@chemdraft/layout-engine";
import { testMoleculeFromSmiles } from "@chemdraft/layout-engine/testing";
import { computeStructureIdentifiers } from "@chemdraft/rdkit-adapter/identifiers";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import { abbreviationBondedSpellings, bondedElementLabelMeaning } from "@chemdraft/template-library";
import {
  applyChargeToolAtNativeAtom,
  applyChargeToolAtPoint,
  applyNativeAtomElementTarget,
  applyNativeAtomLabelDraft,
  chargedAtomRelabelRefusal,
  chargedLabelOnChargeMarkRefusal,
  commitNativeAtomLabelTarget,
  committedElectronMarkAssignments,
  convertNativeTextObjectToAtom,
  convertNativeTextObjectToAtomLabel,
  createNativeSavePayload,
  createPhase4Document,
  finishNativeAtomLabelEdit,
  insertNativeSingleBondMolecule,
  insertNativeTemplateMolecule,
  insertNativeTextObject,
  nativeMoleculeInvalidAtomStates,
  nativeTextObjectElementWithCharge,
  openNativeDocument,
  reconcileNativeChargeMarks,
  selectDocumentObjects,
  selectedTextToAtomLabelDisabledReason
} from "./documentWorkflow";
import { cleanUpNativeIdentityRefusal } from "./cleanUpStereoGuard";
import { refreshPluginPatchChemistry } from "./plugins/applyPluginDocumentPatch";
import { assertRetainedAnnotationsKept } from "./plugins/requestWrites/storedChemistry";

// Relabelling an existing atom with typed text: an element symbol or a spelled group with a charge
// ("Zn2+", "N+", "NH3+", "OH-") sets that label and exactly that charge; a spelled group with no
// charge ("OH") is neutral apart from a charge mark's share; any other text keeps today's relabel
// and the charge.

function molecule(document: ChemDraftDocument): MoleculeObject {
  const object = document.pages[0].objects.find((candidate): candidate is MoleculeObject => candidate.type === "molecule");
  if (!object) throw new Error("Expected molecule");
  return object;
}

function withAtom(document: ChemDraftDocument, atomId: string, changes: Partial<MoleculeAtom>): ChemDraftDocument {
  const object = molecule(document);
  const next = { ...object, atoms: object.atoms.map(atom => atom.id === atomId ? { ...atom, ...changes } : atom) };
  return { ...document, pages: document.pages.map(page => ({ ...page,
    objects: page.objects.map(candidate => candidate.id === next.id ? next : candidate) })) };
}

function ethane() {
  const document = insertNativeSingleBondMolecule(createPhase4Document("Relabel charge"), { x: 300, y: 300 });
  const object = molecule(document);
  const atom = object.atoms[0]!;
  return { document, atom, target: { objectId: object.id, kind: "atom" as const, atomId: atom.id, distanceToPointer: 0 } };
}

function atomIn(document: ChemDraftDocument, atomId: string): MoleculeAtom {
  return molecule(document).atoms.find(atom => atom.id === atomId)!;
}

describe("relabelling an atom with an element and its charge", () => {
  it.each([
    ["Zn2+", "Zn", 2], ["Zn+2", "Zn", 2], ["Fe3+", "Fe", 3], ["Cl-", "Cl", -1], ["Na+", "Na", 1],
    ["N+", "N", 1], ["Zn²⁺", "Zn", 2], ["Fe⁺³", "Fe", 3], ["Cl−", "Cl", -1]
  ] as const)("the label editor's commit relabels a carbon typed %s as %s with charge %d", (label, element, charge) => {
    const { document, atom, target } = ethane();
    const result = commitNativeAtomLabelTarget(document, target, label, { literal: true, replaceElement: true });
    expect(result.target).toEqual(target);
    expect(molecule(result.document).atoms).toHaveLength(molecule(document).atoms.length);
    expect(atomIn(result.document, atom.id)).toMatchObject({ element, formalCharge: charge, labelLiteral: true });
  });

  it("never places a charged symbol as a neutral substituent on a ring carbon", () => {
    const document = insertNativeTemplateMolecule(createPhase4Document("Ring"), { x: 300, y: 300 }, "cyclohexane");
    const object = molecule(document);
    const atom = object.atoms[0]!;
    const target = { objectId: object.id, kind: "atom" as const, atomId: atom.id, distanceToPointer: 0 };
    // Uncharged Cl over a ring carbon attaches a chlorine substituent, as before.
    const neutral = commitNativeAtomLabelTarget(document, target, "Cl", { literal: true });
    expect(molecule(neutral.document).atoms).toHaveLength(object.atoms.length + 1);
    const charged = commitNativeAtomLabelTarget(document, target, "Cl-", { literal: true });
    expect(molecule(charged.document).atoms).toHaveLength(object.atoms.length);
    expect(atomIn(charged.document, atom.id)).toMatchObject({ element: "Cl", formalCharge: -1 });
  });

  it("sets the typed charge, replacing the atom's own, and is a no-op when nothing changes", () => {
    const { document, atom, target } = ethane();
    const charged = withAtom(document, atom.id, { formalCharge: 1 });
    expect(atomIn(applyNativeAtomElementTarget(charged, target, "N-", { literal: true }), atom.id))
      .toMatchObject({ element: "N", formalCharge: -1 });
    const once = applyNativeAtomElementTarget(document, target, "Zn2+", { literal: true });
    expect(applyNativeAtomElementTarget(once, target, "Zn2+", { literal: true })).toBe(once);
  });

  it.each(["O", "n", "Xx", "Xx2+", "OMe", "zn2+", "Zn++", "C5+"])(
    "keeps today's relabel for '%s', charge unchanged", label => {
      const { document, atom, target } = ethane();
      const charged = withAtom(document, atom.id, { formalCharge: 1 });
      const relabeled = atomIn(applyNativeAtomElementTarget(charged, target, label, { literal: true }), atom.id);
      expect(relabeled.formalCharge).toBe(1);
      expect(relabeled.element).not.toMatch(/^(Zn|C)$/);
    }
  );

  it("keeps a carbon-13 isotope when the same element is retyped with a charge", () => {
    const { document, atom, target } = ethane();
    const labelled = withAtom(document, atom.id, { isotope: 13 });
    const result = commitNativeAtomLabelTarget(labelled, target, "C+", { literal: true, replaceElement: true });
    expect(result.refusal).toBeUndefined();
    expect(atomIn(result.document, atom.id)).toMatchObject({ element: "C", isotope: 13, formalCharge: 1 });
  });
});

describe("relabeling an atom with a spelled group and its charge (NH3+, NH4+, OH-)", () => {
  beforeAll(() => installNodeRdkitModuleLoader());

  it.each([
    ["NH3+", "NH3", 1], ["NH4+", "NH4", 1], ["OH-", "OH", -1], ["OH\u2212", "OH", -1],
    ["NH3\u207A", "NH3", 1], ["H3N+", "H3N", 1]
  ] as const)("the commit relabels a carbon typed %s as %s with exactly charge %d, whatever it had", (label, element, charge) => {
    for (const start of [0, 1, -2]) {
      const { document: plain, atom, target } = ethane();
      const document = withAtom(plain, atom.id, { formalCharge: start });
      const result = commitNativeAtomLabelTarget(document, target, label, { literal: true, replaceElement: true });
      expect(result.refusal).toBeUndefined();
      expect(result.target).toEqual(target);
      expect(molecule(result.document).atoms).toHaveLength(molecule(document).atoms.length);
      expect(atomIn(result.document, atom.id)).toMatchObject({ element, formalCharge: charge, labelLiteral: true });
    }
  });

  it("relabels a ring carbon typed NH3+ itself, never placing a substituent", () => {
    const document = insertNativeTemplateMolecule(createPhase4Document("Ring"), { x: 300, y: 300 }, "cyclohexane");
    const object = molecule(document);
    const atom = object.atoms[0]!;
    const target = { objectId: object.id, kind: "atom" as const, atomId: atom.id, distanceToPointer: 0 };
    const result = commitNativeAtomLabelTarget(document, target, "NH3+", { literal: true, replaceElement: true });
    expect(result.refusal).toBeUndefined();
    expect(molecule(result.document).atoms).toHaveLength(object.atoms.length);
    expect(molecule(result.document).bonds).toHaveLength(object.bonds.length);
    expect(atomIn(result.document, atom.id)).toMatchObject({ element: "NH3", formalCharge: 1, labelLiteral: true });
  });

  it("makes OH typed over an O- neutral and says the charge was removed", () => {
    const { document: plain, atom, target } = ethane();
    const document = withAtom(plain, atom.id, { element: "O", formalCharge: -1, labelLiteral: true });
    const result = commitNativeAtomLabelTarget(document, target, "OH", { literal: true, replaceElement: true });
    expect(result.refusal).toBeUndefined();
    expect(atomIn(result.document, atom.id)).toMatchObject({ element: "OH", formalCharge: 0 });
    expect(result.message).toBe("Relabeled OH: charge -1 removed");
  });

  it("copies an O- retyped NH3+ as methylammonium and draws H3N+ on a left bond end", async () => {
    const { document: plain, atom, target } = ethane();
    const document = withAtom(plain, atom.id, { element: "O", formalCharge: -1, labelLiteral: true });
    const result = commitNativeAtomLabelTarget(document, target, "NH3+", { literal: true, replaceElement: true });
    const mol = molecule(result.document);
    const neighbor = mol.atoms.find(candidate => candidate.id !== atom.id)!;
    expect(nativeSingleBondGraphMetadata(mol.atoms, mol.bonds)).toMatchObject({ formula: "CH6N", totalCharge: 1 });
    const smiles = (await computeStructureIdentifiers(nativeSingleBondGraphSmiles(mol.atoms, mol.bonds)))?.smiles;
    const methylammonium = (await computeStructureIdentifiers("C[NH3+]"))?.smiles;
    expect(methylammonium).toBeTruthy();
    expect(smiles).toBe(methylammonium);
    // The fixture's own bond: its neighbor lies to the right of the relabeled atom.
    const stored = atomIn(result.document, atom.id);
    expect(neighbor.x).toBeGreaterThan(stored.x);
    expect(nonElementAtomLabelPlacement(stored, [neighbor]))
      .toMatchObject({ label: "H3N+", anchor: { side: "end" } });
    // The same fixture mirrored left to right about the relabeled atom: its neighbor now lies to the left.
    const mirrored = withAtom(document, neighbor.id, { x: 2 * atom.x - neighbor.x });
    const mirroredResult = commitNativeAtomLabelTarget(mirrored, target, "NH3+", { literal: true, replaceElement: true });
    const mirroredStored = atomIn(mirroredResult.document, atom.id);
    const mirroredNeighbor = atomIn(mirroredResult.document, neighbor.id);
    expect(mirroredNeighbor.x).toBeLessThan(mirroredStored.x);
    expect(nonElementAtomLabelPlacement(mirroredStored, [mirroredNeighbor]))
      .toMatchObject({ label: "NH3+", anchor: { side: "start" } });
  });

  it("attaches OH typed over a +1 carbon with two bonds and room for a third as a substituent, keeping the carbon's +1", () => {
    // The existing attach rule (labelOnBondedAtom): the new OH is drawn, so no charge changes silently.
    const ring = insertNativeTemplateMolecule(createPhase4Document("Ring cation"), { x: 300, y: 300 }, "cyclohexane");
    const carbon = molecule(ring).atoms[0]!;
    const document = withAtom(ring, carbon.id, { formalCharge: 1 });
    const before = molecule(document);
    const target = { objectId: before.id, kind: "atom" as const, atomId: carbon.id, distanceToPointer: 0 };
    expect(before.bonds.filter(bond => bond.fromAtomId === carbon.id || bond.toAtomId === carbon.id)).toHaveLength(2);
    const result = commitNativeAtomLabelTarget(document, target, "OH", { literal: true, replaceElement: true });
    expect(result.refusal).toBeUndefined();
    const after = molecule(result.document);
    expect(atomIn(result.document, carbon.id)).toEqual(atomIn(document, carbon.id));
    expect(atomIn(result.document, carbon.id)).toMatchObject({ element: "C", formalCharge: 1 });
    const added = after.atoms.filter(atom => !before.atoms.some(old => old.id === atom.id));
    expect(added).toEqual([expect.objectContaining({ element: "OH", formalCharge: 0 })]);
    expect(after.atoms).toHaveLength(before.atoms.length + 1);
    const newBonds = after.bonds.filter(bond => !before.bonds.some(old => old.id === bond.id));
    expect(newBonds).toEqual([expect.objectContaining({ fromAtomId: carbon.id, toAtomId: added[0]!.id, order: "single" })]);
    expect(after.bonds).toHaveLength(before.bonds.length + 1);
    expect(result.target).toMatchObject({ kind: "atom", atomId: added[0]!.id });
  });
});

describe("an atom an older build stored with its charge in the element string", () => {
  // Opening a document never relabels (no relabel runs on open), and the label editor always starts
  // from a cleared or typed draft, so the stored "Zn2+" changes only when the user types a label.
  it("becomes zinc with charge +2 when the user types Zn2+ over it", () => {
    const { document, atom, target } = ethane();
    const legacy = withAtom(document, atom.id, { element: "Zn2+", labelLiteral: true });
    const start = { element: "Zn2+", literal: true, formalCharge: 0 };
    const typed = applyNativeAtomLabelDraft(applyNativeAtomLabelDraft(legacy, target, "Zn2", start), target, "Zn2+", start);
    expect(atomIn(typed, atom.id)).toMatchObject({ element: "Zn", formalCharge: 2 });
    const committed = commitNativeAtomLabelTarget(legacy, target, "Zn2+", { literal: true, replaceElement: true });
    expect(atomIn(committed.document, atom.id)).toMatchObject({ element: "Zn", formalCharge: 2 });
  });
});

describe("a label draft and its close carry the charge", () => {
  it("a draft that types a charge and deletes it again returns to the starting charge", () => {
    const { document, atom, target } = ethane();
    const start = { element: "C", literal: false, formalCharge: 0 };
    let current = document;
    const seen: Array<[string, number]> = [];
    for (const draft of ["Z", "Zn", "Zn2", "Zn2+", "Zn2", "Zn"]) {
      current = applyNativeAtomLabelDraft(current, target, draft, start);
      const now = atomIn(current, atom.id);
      seen.push([now.element, now.formalCharge]);
    }
    expect(seen).toEqual([["Z", 0], ["Zn", 0], ["Zn2", 0], ["Zn", 2], ["Zn2", 0], ["Zn", 0]]);
  });

  it("an uncharged draft over a charged atom keeps that atom's starting charge", () => {
    const { document, atom, target } = ethane();
    const charged = withAtom(document, atom.id, { element: "N", formalCharge: 1 });
    const start = { element: "N", literal: false, formalCharge: 1 };
    const minus = applyNativeAtomLabelDraft(charged, target, "N-", start);
    expect(atomIn(minus, atom.id)).toMatchObject({ element: "N", formalCharge: -1 });
    expect(atomIn(applyNativeAtomLabelDraft(minus, target, "O", start), atom.id)).toMatchObject({ element: "O", formalCharge: 1 });
  });

  it("closing a side-dependent label back on its starting text restores its starting charge", () => {
    const { document, atom, target } = ethane();
    const start = { element: "SCN", literal: true, formalCharge: 0 };
    // The session's last written state still holds a charge an earlier draft key typed.
    const stale = withAtom(document, atom.id, { element: "SCN", labelLiteral: true, formalCharge: -1 });
    expect(atomIn(finishNativeAtomLabelEdit(stale, target, start), atom.id)).toMatchObject({ element: "SCN", formalCharge: 0 });
  });
});

const acyliumOnBondRefusal =
  "Ac+ is the acylium ion, which takes no bonds; type Ac for an acetyl group, or draw the ion unbonded.";
const acyliumAtom = { element: "Ac", formalCharge: 1, labelLiteral: true, labelAsGroup: true } as const;

describe("a charged label the atom cannot hold is refused and changes nothing", () => {
  beforeAll(() => installNodeRdkitModuleLoader());
  /** Ethane whose first carbon's +2 all comes from charge marks (`markCharge`), as reconciliation records it. */
  function markedEthane() {
    const { document, atom, target } = ethane();
    return { document: withAtom(document, atom.id, { formalCharge: 2, markCharge: 2 }), atom, target };
  }

  /** One unbonded carbon, made the way a finished "C" text box becomes an atom. */
  function loneCarbon() {
    const typed = insertNativeTextObject(createPhase4Document("Lone atom"), { x: 300, y: 300 }, "C");
    const document = convertNativeTextObjectToAtom(typed, typed.selection.objectIds[0]!);
    const object = molecule(document);
    expect(object.atoms).toHaveLength(1);
    expect(object.bonds).toHaveLength(0);
    const atom = object.atoms[0]!;
    return { document, atom, target: { objectId: object.id, kind: "atom" as const, atomId: atom.id, distanceToPointer: 0 } };
  }

  it.each(["N+", "N-", "Zn2+", "C+", "NH3+", "OH-", "NH4+"])("refuses %s over an atom carrying a charge mark", label => {
    const { document, atom, target } = markedEthane();
    expect(chargedAtomRelabelRefusal(atomIn(document, atom.id), molecule(document), label)).toBe(chargedLabelOnChargeMarkRefusal);
    // The label draft writes nothing, and the close refuses with the message, the document untouched.
    expect(applyNativeAtomElementTarget(document, target, label, { literal: true })).toBe(document);
    expect(applyNativeAtomLabelDraft(document, target, label, { element: "C", literal: false, formalCharge: 2 })).toBe(document);
    const result = commitNativeAtomLabelTarget(document, target, label, { literal: true, replaceElement: true });
    expect(result.refusal).toBe("Remove the charge mark before typing a charged label.");
    expect(result.message).toBe(result.refusal);
    expect(result.document).toBe(document);
    expect(atomIn(result.document, atom.id)).toMatchObject({ element: "C", formalCharge: 2, markCharge: 2 });
  });

  it("still relabels a marked atom with an uncharged label, keeping its charge and mark", () => {
    const { document, atom, target } = markedEthane();
    const result = commitNativeAtomLabelTarget(document, target, "O", { literal: true, replaceElement: true });
    expect(result.refusal).toBeUndefined();
    expect(atomIn(result.document, atom.id)).toMatchObject({ element: "O", formalCharge: 2, markCharge: 2 });
  });

  it("relabels a marked atom with an uncharged spelled group, keeping the mark's share and saying nothing", () => {
    const { document, atom, target } = markedEthane();
    const result = commitNativeAtomLabelTarget(document, target, "OH", { literal: true, replaceElement: true });
    expect(result.refusal).toBeUndefined();
    expect(result.message).toBeUndefined();
    expect(atomIn(result.document, atom.id)).toMatchObject({ element: "OH", formalCharge: 2, markCharge: 2 });
  });

  it.each(["NH3+", "NH4+", "OH-"])("the menu reads a %s box on a marked atom as the commit does, and keeps it text", text => {
    const { document, atom } = markedEthane();
    const typed = insertNativeTextObject(document, atomIn(document, atom.id), text);
    expect(selectedTextToAtomLabelDisabledReason(typed)).toBe(chargedLabelOnChargeMarkRefusal);
    const result = convertNativeTextObjectToAtomLabel(typed, typed.selection.objectIds[0]!);
    expect(result.disabledReason).toBe(chargedLabelOnChargeMarkRefusal);
    expect(result.message).toBe("Text kept: Remove the charge mark before typing a charged label.");
    expect(result.document).toBe(typed);
  });

  it("the menu and the commit refuse an NH3+ over a 13C atom with the same text, naming the stored NH3", () => {
    const { document, atom, target } = ethane();
    const labelled = withAtom(document, atom.id, { isotope: 13 });
    const expected = "Cannot relabel 13C as NH3: the label cannot keep isotope 13; use Structure > Clear Isotope first to relabel";
    const typed = insertNativeTextObject(labelled, atomIn(labelled, atom.id), "NH3+");
    expect(selectedTextToAtomLabelDisabledReason(typed)).toBe(expected);
    expect(commitNativeAtomLabelTarget(labelled, target, "NH3+", { literal: true, replaceElement: true }).refusal).toBe(expected);
  });

  /**
   * Ethane whose first carbon owns a +1 and a -1 charge mark. Their shares cancel, so the atom
   * stores no `markCharge`, and only the marks' ownership shows that it carries charge marks.
   */
  function cancellingMarksEthane() {
    const { document: plain, atom, target } = ethane();
    const neighbor = molecule(plain).atoms.find(candidate => candidate.id !== atom.id)!;
    const plus = applyChargeToolAtNativeAtom(plain, 1, target);
    // A -1 dropped half a bond out on the side away from the bond: this carbon is the nearest atom.
    const away = { x: atom.x + (atom.x - neighbor.x) / 2, y: atom.y + (atom.y - neighbor.y) / 2 };
    const marked = reconcileNativeChargeMarks(applyChargeToolAtPoint(plus, -1, away));
    const document = selectDocumentObjects(marked, marked.pages[0].id, []);
    const marks = document.pages[0].objects.filter(object => object.type === "electron-mark");
    expect(marks.map(mark => mark.type === "electron-mark" ? mark.charge : undefined).sort()).toEqual([-1, 1]);
    const owners = committedElectronMarkAssignments(document.pages[0]).anchorByMarkId;
    for (const mark of marks) expect(owners.get(mark.id)).toEqual({ objectId: target.objectId, atomId: atom.id });
    expect(atomIn(document, atom.id).formalCharge).toBe(0);
    expect(atomIn(document, atom.id).markCharge).toBeUndefined();
    return { document, atom, target };
  }

  it.each(["NH3+", "OH-", "N+"])("refuses %s over an atom owning a +1 and a -1 charge mark, in the commit and the menu", label => {
    const { document, atom, target } = cancellingMarksEthane();
    expect(applyNativeAtomElementTarget(document, target, label, { literal: true })).toBe(document);
    const result = commitNativeAtomLabelTarget(document, target, label, { literal: true, replaceElement: true });
    expect(result.refusal).toBe("Remove the charge mark before typing a charged label.");
    expect(result.message).toBe(result.refusal);
    expect(result.document).toBe(document);
    const typed = insertNativeTextObject(document, atomIn(document, atom.id), label);
    expect(selectedTextToAtomLabelDisabledReason(typed)).toBe("Remove the charge mark before typing a charged label.");
    const converted = convertNativeTextObjectToAtomLabel(typed, typed.selection.objectIds[0]!);
    expect(converted.disabledReason).toBe("Remove the charge mark before typing a charged label.");
    expect(converted.message).toBe("Text kept: Remove the charge mark before typing a charged label.");
    expect(converted.document).toBe(typed);
  });

  it("the menu and the commit refuse an NH3+ over an aromatic ring carbon with a stated hydrogen count with the same text", () => {
    const graph = testMoleculeFromSmiles("c1ccccc1");
    const object: MoleculeObject = { id: "m", type: "molecule", x: 0, y: 0, width: 100, height: 100, rotation: 0, style: {},
      structureFormat: "molfile-v2000", structure: "", superatoms: [], rGroups: [],
      atoms: graph.atoms.map((atom, index) => ({ ...atom, x: 200 + atom.x * 3, y: 200 + atom.y * 3,
        ...(index === 0 ? { hydrogenCount: 1 } : {}) })),
      bonds: [...graph.bonds] };
    const base = createPhase4Document("Benzene");
    const document = applyPatches(base, [{ op: "addObject", pageId: base.pages[0]!.id, object }]);
    const carbon = molecule(document).atoms[0]!;
    expect(carbon).toMatchObject({ element: "C", hydrogenCount: 1 });
    const target = { objectId: object.id, kind: "atom" as const, atomId: carbon.id, distanceToPointer: 0 };
    const expected = "Typing NH3 here would leave this ring with no valid structure; edit the ring first.";
    const result = commitNativeAtomLabelTarget(document, target, "NH3+", { literal: true, replaceElement: true });
    expect(result.refusal).toBe(expected);
    expect(result.document).toBe(document);
    const typed = insertNativeTextObject(document, carbon, "NH3+");
    expect(selectedTextToAtomLabelDisabledReason(typed)).toBe(expected);
    const converted = convertNativeTextObjectToAtomLabel(typed, typed.selection.objectIds[0]!);
    expect(converted.disabledReason).toBe(expected);
    expect(converted.message).toBe(`Text kept: ${expected}`);
    expect(converted.document).toBe(typed);
  });

  it("keeps a charged text box on a marked atom as text, with the refusal", () => {
    const { document, atom } = markedEthane();
    const typed = insertNativeTextObject(document, atomIn(document, atom.id), "N+");
    const result = convertNativeTextObjectToAtomLabel(typed, typed.selection.objectIds[0]!);
    expect(result.disabledReason).toBe(chargedLabelOnChargeMarkRefusal);
    expect(result.message).toBe(`Text kept: ${chargedLabelOnChargeMarkRefusal}`);
    expect(result.document).toBe(typed);
    expect(convertNativeTextObjectToAtom(typed, typed.selection.objectIds[0]!)).toBe(typed);
  });

  // Every element symbol a bonded typed label reads as something else, from the table itself.
  const bondedSymbols = [...abbreviationBondedSpellings, "Ar"];
  it("covers the table's bonded spellings", () => {
    expect(abbreviationBondedSpellings).toEqual(expect.arrayContaining(["Ac", "Pr", "Ts"]));
    for (const symbol of bondedSymbols) expect(bondedElementLabelMeaning(symbol)).toBeTruthy();
  });

  it.each(bondedSymbols.flatMap(symbol => [`${symbol}+`, `${symbol}3+`, `${symbol}-`]))(
    "refuses %s on a bonded atom, naming the group it would read as", label => {
      const { document, atom, target } = ethane();
      const symbol = label.replace(/[0-9+-]+$/, "");
      // A typed Ac+ is the acylium ion, which takes no bonds (owner, 2026-12-08); Ac3+ and Ac- read as acetyl there.
      const expected = label === "Ac+" ? acyliumOnBondRefusal
        : `${label} on a bonded atom reads as the ${bondedElementLabelMeaning(symbol)} group; draw the ion unbonded or set the charge separately.`;
      expect(chargedAtomRelabelRefusal(atom, molecule(document), label)).toBe(expected);
      expect(applyNativeAtomElementTarget(document, target, label, { literal: true })).toBe(document);
      const result = commitNativeAtomLabelTarget(document, target, label, { literal: true, replaceElement: true });
      expect(result.refusal).toBe(expected);
      expect(result.document).toBe(document);
      expect(atomIn(result.document, atom.id)).toEqual(atom);
    }
  );

  it("names the acylium ion for Ac+ on a bonded atom", () => {
    const { document, atom } = ethane();
    expect(chargedAtomRelabelRefusal(atom, molecule(document), "Ac+")).toBe(acyliumOnBondRefusal);
  });

  it("keeps a charged Ac text box on a bonded atom as text", () => {
    const { document, atom } = ethane();
    const typed = insertNativeTextObject(document, atom, "Ac+");
    const result = convertNativeTextObjectToAtomLabel(typed, typed.selection.objectIds[0]!);
    expect(result.disabledReason).toMatch(/^Ac\+ is the acylium ion/);
    expect(result.document).toBe(typed);
  });

  it("leaves an uncharged Ac on a bonded atom the acetyl abbreviation", () => {
    const { document, atom, target } = ethane();
    const result = commitNativeAtomLabelTarget(document, target, "Ac", { literal: true, replaceElement: true });
    expect(result.refusal).toBeUndefined();
    const relabeled = atomIn(result.document, atom.id);
    expect(relabeled).toMatchObject({ element: "Ac", formalCharge: 0, labelLiteral: true });
    expect(relabeled.labelAsGroup).toBeUndefined();
    expect(nativeAtomLabelReading(relabeled.element, { bonded: true, typed: true })).toMatchObject({
      kind: "group", group: { kind: "abbreviation", label: "Ac", definition: { name: "acetyl" } }
    });
  });

  it("relabels an unbonded atom typed Ac+ as the acylium ion", () => {
    const { document, atom, target } = loneCarbon();
    expect(chargedAtomRelabelRefusal(atom, molecule(document), "Ac+")).toBeUndefined();
    const result = commitNativeAtomLabelTarget(document, target, "Ac+", { literal: true, replaceElement: true });
    expect(result.refusal).toBeUndefined();
    const stored = atomIn(result.document, atom.id);
    expect(stored).toMatchObject(acyliumAtom);
    expect(stored.labelAsGroup).toBe(true);
    expect(nativeAtomLabelReading(stored.element, { typed: true, labelAsGroup: stored.labelAsGroup }).kind).toBe("group");
  });

  it.each([["Pr3+", "Pr", 3], ["Ar+", "Ar", 1]] as const)(
    "relabels an unbonded atom typed %s as the element %s with charge %d", (label, element, charge) => {
      const { document, atom, target } = loneCarbon();
      expect(chargedAtomRelabelRefusal(atom, molecule(document), label)).toBeUndefined();
      const result = commitNativeAtomLabelTarget(document, target, label, { literal: true, replaceElement: true });
      expect(result.refusal).toBeUndefined();
      expect(atomIn(result.document, atom.id)).toMatchObject({ element, formalCharge: charge });
      expect(atomIn(result.document, atom.id).labelAsGroup).toBeUndefined();
    }
  );

  it("turns a free Ac+ text box into the acylium ion", async () => {
    const typed = insertNativeTextObject(createPhase4Document("Free ion"), { x: 300, y: 300 }, "Ac+");
    const id = typed.selection.objectIds[0]!;
    // The naked-element path leaves it as text: Ac+ is not an element with a charge.
    expect(nativeTextObjectElementWithCharge({ text: "Ac+", spans: [] })).toBeUndefined();
    expect(convertNativeTextObjectToAtom(typed, id, { skipAtomLabel: true })).toBe(typed);
    const labelled = convertNativeTextObjectToAtomLabel(typed, id);
    expect(labelled.message).toBe("Made Ac+ ion; Undo restores the text");
    const acylium = (await computeStructureIdentifiers("C[C+]=O"))?.smiles;
    expect(acylium).toBeTruthy();
    for (const converted of [convertNativeTextObjectToAtom(typed, id), labelled.document]) {
      expect(converted.pages[0].objects.some(object => object.type === "text")).toBe(false);
      expect(converted.pages[0].objects.filter(object => object.type === "molecule")).toHaveLength(1);
      const mol = molecule(converted);
      expect(mol.atoms).toEqual([expect.objectContaining(acyliumAtom)]);
      expect(nativeSingleBondGraphMetadata(mol.atoms, mol.bonds)).toMatchObject({ formula: "C2H3O", totalCharge: 1 });
      expect((await computeStructureIdentifiers(nativeSingleBondGraphSmiles(mol.atoms, mol.bonds)))?.smiles).toBe(acylium);
    }
  });

  it("saves and reopens a typed acylium as the acylium", async () => {
    const { document, atom, target } = loneCarbon();
    const committed = commitNativeAtomLabelTarget(document, target, "Ac+", { literal: true, replaceElement: true }).document;
    const reopened = openNativeDocument(createNativeSavePayload(structuredClone(committed)).contents).document;
    if (!reopened) throw new Error("Expected the saved document to reopen");
    const mol = molecule(reopened);
    expect(atomIn(reopened, atom.id)).toMatchObject(acyliumAtom);
    expect(nativeSingleBondGraphMetadata(mol.atoms, mol.bonds)).toMatchObject({ formula: "C2H3O", totalCharge: 1 });
    const acylium = (await computeStructureIdentifiers("C[C+]=O"))?.smiles;
    expect(acylium).toBeTruthy();
    expect((await computeStructureIdentifiers(nativeSingleBondGraphSmiles(mol.atoms, mol.bonds)))?.smiles).toBe(acylium);
  });

  it("sets the acylium marker from the typed label and the atom's own charge only", () => {
    const { document, atom, target } = loneCarbon();
    const commit = (start: ChemDraftDocument, label: string, on = target) =>
      commitNativeAtomLabelTarget(start, on, label, { literal: true, replaceElement: true });
    const acylium = commit(document, "Ac+").document;
    expect(atomIn(acylium, atom.id)).toMatchObject(acyliumAtom);
    // Ac typed over the acylium keeps its +1 and its marker.
    expect(atomIn(commit(acylium, "Ac").document, atom.id)).toMatchObject(acyliumAtom);
    expect(applyNativeAtomElementTarget(acylium, target, "Ac", { literal: true })).toBe(acylium);
    // Ac typed over an older file's lone actinium(+1) makes it the acylium, dropping the dismissed warning.
    const older = withAtom(document, atom.id, { element: "Ac", formalCharge: 1, labelLiteral: true, warningSuppressed: true });
    const retyped = atomIn(commit(older, "Ac").document, atom.id);
    expect(retyped).toMatchObject(acyliumAtom);
    expect(retyped.warningSuppressed).toBeUndefined();
    // Any other label clears the marker.
    const nitrogen = atomIn(commit(acylium, "N").document, atom.id);
    expect(nitrogen).toMatchObject({ element: "N", formalCharge: 1 });
    expect(nitrogen.labelAsGroup).toBeUndefined();
    // A charge mark's +1 is not the atom's own: no acylium.
    const marked = withAtom(document, atom.id, { formalCharge: 1, markCharge: 1 });
    const overMark = atomIn(commit(marked, "Ac").document, atom.id);
    expect(overMark).toMatchObject({ element: "Ac", formalCharge: 1 });
    expect(overMark.labelAsGroup).toBeUndefined();
    const actinium = atomIn(commit(document, "Ac3+").document, atom.id);
    expect(actinium).toMatchObject({ element: "Ac", formalCharge: 3 });
    expect(actinium.labelAsGroup).toBeUndefined();
    // A bonded Ac stays acetyl at 0, unmarked.
    const bonded = ethane();
    const acetyl = atomIn(commit(bonded.document, "Ac", bonded.target).document, bonded.atom.id);
    expect(acetyl).toMatchObject({ element: "Ac", formalCharge: 0, labelLiteral: true });
    expect(acetyl.labelAsGroup).toBeUndefined();
    // A plain Ac on a bonded atom whose own charge is +1 is acetyl at +1, unmarked: the marker is
    // only ever set on an atom with no bond, so deleting the bond later leaves no hidden acylium.
    const chargedBonded = withAtom(bonded.document, bonded.atom.id, { formalCharge: 1 });
    const acetylCation = atomIn(commit(chargedBonded, "Ac", bonded.target).document, bonded.atom.id);
    expect(acetylCation).toMatchObject({ element: "Ac", formalCharge: 1, labelLiteral: true });
    expect(acetylCation.labelAsGroup).toBeUndefined();
    expect(atomIn(applyNativeAtomElementTarget(chargedBonded, bonded.target, "Ac", { literal: true }), bonded.atom.id).labelAsGroup)
      .toBeUndefined();
  });

  it("the menu and the commit refuse Ac+ over a lone 13C atom with the same text", () => {
    const { document, atom, target } = loneCarbon();
    const expected = "Cannot relabel 13C as Ac: the label cannot keep isotope 13; use Structure > Clear Isotope first to relabel";
    const labelled = withAtom(document, atom.id, { isotope: 13 });
    expect(commitNativeAtomLabelTarget(labelled, target, "Ac+", { literal: true, replaceElement: true }).refusal).toBe(expected);
    const typed = insertNativeTextObject(labelled, atomIn(labelled, atom.id), "Ac+");
    expect(selectedTextToAtomLabelDisabledReason(typed)).toBe(expected);
    const converted = convertNativeTextObjectToAtomLabel(typed, typed.selection.objectIds[0]!);
    expect(converted.disabledReason).toBe(expected);
    expect(converted.document).toBe(typed);
    // A plain Ac over a lone 13C whose own charge is +1 would make the acylium: refused the same way.
    const charged = withAtom(document, atom.id, { isotope: 13, formalCharge: 1 });
    expect(commitNativeAtomLabelTarget(charged, target, "Ac", { literal: true, replaceElement: true }).refusal).toBe(expected);
    expect(applyNativeAtomElementTarget(charged, target, "Ac", { literal: true })).toBe(charged);
  });

  it("carries the acylium marker through the per-field guards", async () => {
    const { document, target } = loneCarbon();
    const committed = commitNativeAtomLabelTarget(document, target, "Ac+", { literal: true, replaceElement: true }).document;
    const mol = molecule(committed);
    expect(mol.atoms).toEqual([expect.objectContaining(acyliumAtom)]);
    const unmarked: MoleculeObject = { ...mol, atoms: mol.atoms.map(({ labelAsGroup: _marker, ...rest }) => rest) };
    const flagOnly: MoleculeObject = { ...mol, atoms: mol.atoms.map(({ labelLiteral: _literal, ...rest }) => rest) };
    const plain: MoleculeObject = { ...mol, atoms: mol.atoms.map(({ labelAsGroup: _marker, labelLiteral: _literal, ...rest }) => rest) };
    expect(cleanUpNativeIdentityRefusal(mol, unmarked)).toBeDefined();
    expect(() => assertRetainedAnnotationsKept(mol, unmarked)).toThrow();
    expect(() => assertRetainedAnnotationsKept(flagOnly, plain)).toThrow();
    const docWithUnmarked: ChemDraftDocument = { ...committed, pages: committed.pages.map(page => ({ ...page,
      objects: page.objects.map(object => object.id === mol.id ? unmarked : object) })) };
    const refreshed = refreshPluginPatchChemistry(committed, docWithUnmarked,
      { patch: { op: "updateObject", objectId: mol.id, changes: { atoms: unmarked.atoms } } } as never);
    expect(refreshed).toBeInstanceOf(Promise);
    await refreshed?.catch(() => undefined);
  });

  it("never refuses a label with no charge of its own", () => {
    const { document, atom } = markedEthane();
    for (const label of ["N", "O", "Ac", "Ts", "NH3", "OH", "OMe", "Zn"]) {
      expect(chargedAtomRelabelRefusal(atomIn(document, atom.id), molecule(document), label)).toBeUndefined();
    }
  });
});

describe("a label that shows a charge other than the one the atom stores", () => {
  beforeAll(() => installNodeRdkitModuleLoader());

  const unknown = (text: string) => `${text} isn't an element or a known group.`;
  const stated = (a: number, b: number) => `The label states formal charge ${a}, but the atom stores formal charge ${b}.`;
  const reasons = (document: ChemDraftDocument, atomId: string) =>
    nativeMoleculeInvalidAtomStates(molecule(document)).filter(state => state.atomId === atomId).map(state => state.invalidReason);
  const commit = (document: ChemDraftDocument, target: ReturnType<typeof ethane>["target"], text: string) =>
    commitNativeAtomLabelTarget(document, target, text, { literal: true, replaceElement: true }).document;

  it.each([
    ["O- then NH3+", ["O-", "NH3+"], "NH3", 1, undefined],
    ["neutral then NH3+", ["NH3+"], "NH3", 1, undefined],
    ["neutral then NH4+", ["NH4+"], "NH4", 1,
      "NH4 puts 5 bonds on N (1 from bonds to other atoms + 4 H); N with charge +1 normally makes 4."],
    ["neutral then O-", ["O-"], "O", -1, undefined],
    ["O- then NH3", ["O-", "NH3"], "NH3", 0,
      "NH3 puts 4 bonds on N (1 from bonds to other atoms + 3 H); neutral N normally makes 3."],
    ["neutral then OMe-", ["OMe-"], "OMe-", 0, `${unknown("OMe-")} ${stated(-1, 0)}`]
  ] as const)("%s keeps the stored text and charge and reports the exact reason", (_name, texts, element, charge, reason) => {
    const { document, atom, target } = ethane();
    const committed = texts.reduce<ChemDraftDocument>((current, text) => commit(current, target, text), document);
    expect(atomIn(committed, atom.id)).toMatchObject({ element, formalCharge: charge });
    expect(reasons(committed, atom.id)).toEqual(reason === undefined ? [] : [reason]);
  });

  it.each([["NH3+", 1], ["Zn2+", -1]] as const)("a stored %s at charge %d adds no sentence", (text, charge) => {
    const { document, atom } = ethane();
    const stored = withAtom(document, atom.id, { element: text, formalCharge: charge, labelLiteral: true });
    expect(atomIn(stored, atom.id)).toMatchObject({ element: text, formalCharge: charge, labelLiteral: true });
    expect(reasons(stored, atom.id)).toEqual([unknown(text)]);
  });

  it("badges the same stored mismatch with or without a typed-label flag", () => {
    const { document, atom } = ethane();
    const stored = withAtom(document, atom.id, { element: "NH3+", formalCharge: -1 });
    expect(atomIn(stored, atom.id).labelLiteral).toBeUndefined();
    expect(reasons(stored, atom.id)).toEqual([`${unknown("NH3+")} ${stated(1, -1)}`]);
  });

  it("computing the badge of a legacy NH3+ stored at -1 (drawn NH3+-) changes no chemistry, bytes or drawing, and no export draws it", async () => {
    // A commit no longer makes this state (a typed NH3+ is NH3 at +1); an older build's document can hold it.
    const { document, atom } = ethane();
    const committed = withAtom(document, atom.id, { element: "NH3+", formalCharge: -1, labelLiteral: true });
    const mol = molecule(committed);
    const atoms = structuredClone(mol.atoms), bonds = structuredClone(mol.bonds);
    const smilesOf = async () => (await computeStructureIdentifiers(nativeSingleBondGraphSmiles(mol.atoms, mol.bonds)))?.smiles;
    const snapshot = () => ({ json: serializeDocument(committed), save: createNativeSavePayload(structuredClone(committed)).contents });
    const metadata = nativeSingleBondGraphMetadata(mol.atoms, mol.bonds);
    expect(metadata).toMatchObject({ formula: "CH3", atomCount: 2, bondCount: 1, totalCharge: -1 });
    const smilesBefore = await smilesOf();
    expect(smilesBefore).toBeTruthy();
    const before = snapshot();
    const label = atomDisplayLabel(mol.atoms.find(a => a.id === atom.id)!, mol.bonds, undefined, mol.atoms);
    expect(label).toBe("NH3+-");
    const states = nativeMoleculeInvalidAtomStates(mol);
    const problem = atomProblem(mol, atom.id);
    expect(states.filter(state => state.atomId === atom.id)).toHaveLength(1);
    expect(problem!.explanation).toContain(stated(1, -1));
    expect(mol.atoms).toEqual(atoms);
    expect(mol.bonds).toEqual(bonds);
    expect(nativeSingleBondGraphMetadata(mol.atoms, mol.bonds)).toEqual(metadata);
    const smilesAfter = await smilesOf();
    expect(smilesAfter).toBe(smilesBefore);
    expect(snapshot()).toEqual(before);
    expect(atomDisplayLabel(mol.atoms.find(a => a.id === atom.id)!, mol.bonds, undefined, mol.atoms)).toBe("NH3+-");
    const svg = exportDocumentToSvg(committed, { includeWarnings: true }).contents;
    expect(svg).toContain(`data-object-id="${mol.id}"`);
    expect(svg).not.toContain("data-invalid-atom-id");
    expect(svg).not.toContain(stated(1, -1));
  });
});
