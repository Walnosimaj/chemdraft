// J4 tester questions, answered through the functions the app runs (tip 83810932):
// 1. Ac+ : the label editor's per-key draft (`applyNativeAtomLabelDraft`) and close (`finishedAtomLabelDraft`, which
//    MainWindow's `finalizeAtomLabelDraft` calls and whose `message` it puts on the status line), then the +/- key's
//    route (`activeNativeTargetShortcutCommand`) and `applyChargeToolAtNativeAtom` with the status the app shows on a
//    refused press (`nativeOwnChargePressRefusal`, `nativeChargeStackRefusal`), each commit through
//    `normalizeCommittedDocument`.
// 2. Isotopes: typed labels never set one; the SMILES paste kernel and the CDXML importer do.
// 3. A typed right-end "NH3+": the text tool's commit on the upper-right atom of a fresh bond.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createEmptyDocument, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { openChemDraftPayload } from "@chemdraft/cdx-compat";
import { ensureOclResources } from "@chemdraft/ocl-adapter";
import {
  atomLabelGlyphBounds, nativeAtomHitRadiusPx, nativeAtomLabelReading, planMoleculeAtomLabels, transformPointForObject
} from "@chemdraft/layout-engine";
import { ensureRdkit, generateSmiles2DMolfile, resetRdkitForTesting } from "../../../packages/rdkit-adapter/src/conformer";
import { installRealRdkitModuleLoader } from "../../../packages/rdkit-adapter/src/testing";
import { depictInWorker } from "./depiction2d/depict";
import { createAtomLabelDraftRollback, recordAtomLabelDraftRollback } from "./atomLabelDraft";
import {
  atomLabelEditWriteStart, documentHasAtomLabelDraft, finishedAtomLabelDraft, type AtomLabelEditState
} from "./documentWindow/atomLabelEditSession";
import { activeNativeTargetShortcutCommand } from "./documentWindow/selection/objectActivation";
import {
  applyChargeToolAtNativeAtom, applyNativeAtomLabelDraft, clearSelectedAtomIsotopesDisabledReason, createPhase4Document,
  findNativeMoleculeDeleteHit, insertNativeSingleBondMolecule, insertSmilesMolecule, nativeChargeStackRefusal,
  nativeMoleculeInvalidAtomStates, nativeOwnChargePressRefusal, normalizeCommittedDocument, selectDocumentObject,
  SMILES_PASTE_RADICAL_OPTIONS, typedAcyliumOnBondRefusal
} from "./documentWorkflow";
import { depictSmilesForPaste } from "./smilesListPaste";

vi.mock("./depiction2d/client", () => ({ depictSmilesOffThread: (smiles: string) =>
  depictInWorker(smiles, generateSmiles2DMolfile, () => {}) }));

beforeAll(async () => { installRealRdkitModuleLoader(); await ensureOclResources(); await ensureRdkit(); });
afterAll(() => resetRdkitForTesting());

function molecule(document: ChemDraftDocument): MoleculeObject {
  return document.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
}
function atomOf(document: ChemDraftDocument, atomId: string) {
  return molecule(document).atoms.find(atom => atom.id === atomId)!;
}
function marks(document: ChemDraftDocument) {
  return document.pages[0]!.objects.filter(object => object.type === "electron-mark");
}

/** The default first bond: atom 0 is the lower-left end, atom 1 the upper-right end. */
function bond(): ChemDraftDocument {
  return insertNativeSingleBondMolecule(createPhase4Document("J4 probe"), { x: 300, y: 300 });
}
/** One unbonded carbon (the bond's lower-left atom, its bond removed). */
function loneCarbon(): ChemDraftDocument {
  const document = bond();
  const m = molecule(document);
  return { ...document, pages: [{ ...document.pages[0]!, objects: [{ ...m, atoms: [m.atoms[0]!], bonds: [] }] }] };
}

/** MainWindow's label editor: open on the atom, write each key as `updateAtomLabelDraft` does, close as Enter does. */
function typeLabel(document: ChemDraftDocument, atomIndex: number, text: string) {
  const before = molecule(document);
  const atom = before.atoms[atomIndex]!;
  const state: AtomLabelEditState = {
    objectId: before.id, atomId: atom.id, draftBeforeAtom: atom, draftBeforeMolecule: before,
    draftRollback: createAtomLabelDraftRollback(before),
    beforeAtom: atom, beforeMolecule: before, continuesHotkey: false, cancellation: {}, saveRevision: 0,
    initialElement: atom.element, initialLiteral: atom.labelLiteral === true, initialFormalCharge: atom.formalCharge,
    documentIdentity: 0, historyNavigation: 0, draft: "", selectionBefore: { objectIds: [], nativeParts: [] }
  };
  const drafts: ChemDraftDocument[] = [];
  const present = [...text].reduce((current, _character, index) => {
    state.draft = text.slice(0, index + 1);
    const next = applyNativeAtomLabelDraft(current, { objectId: state.objectId, kind: "atom", atomId: state.atomId, distanceToPointer: 0 },
      state.draft, atomLabelEditWriteStart(current, state));
    recordAtomLabelDraftRollback(state, molecule(current), molecule(next));
    drafts.push(next);
    return next;
  }, document);
  // `finalizeAtomLabelDraft` returns early (no status at all) unless the document still holds this draft.
  const ownsDraft = documentHasAtomLabelDraft(present, state);
  const result = finishedAtomLabelDraft(present, state) as ReturnType<typeof finishedAtomLabelDraft> & { message?: string; refusal?: string };
  return { atomId: atom.id, drafts, ownsDraft, result, document: normalizeCommittedDocument(result.document) };
}

function target(document: ChemDraftDocument, atomId: string) {
  return { objectId: molecule(document).id, kind: "atom" as const, atomId, distanceToPointer: 0 };
}

/** A + or - press as `addChargeToHoveredNativeAtom` runs it: the apply, and the status it shows when the press is refused. */
function press(document: ChemDraftDocument, atomId: string, charge: 1 | -1) {
  const at = target(document, atomId);
  const next = applyChargeToolAtNativeAtom(document, charge, at);
  return {
    refused: next === document,
    ownRefusal: nativeOwnChargePressRefusal(document, charge, at),
    stackRefusal: nativeChargeStackRefusal(document, charge, at),
    document: next === document ? document : normalizeCommittedDocument(next)
  };
}

describe("Q1a: typing Ac+ with the Text tool on a bonded carbon", () => {
  it("is refused at the close with a message the close returns; the atom stays C", () => {
    const typed = typeLabel(bond(), 1, "Ac+");
    // While editing, the key "+" is refused by the per-key draft: the canvas keeps the previous key's draft "Ac" (acetyl).
    expect(atomOf(typed.drafts[1]!, typed.atomId)).toMatchObject({ element: "Ac", formalCharge: 0, labelLiteral: true });
    expect(typed.drafts[2]).toBe(typed.drafts[1]);
    expect(typed.ownsDraft).toBe(true);
    // The close produces the refusal and its message: finalizeAtomLabelDraft sets the status to it (unchanged + refusal).
    expect(typed.result.refusal).toBe(typedAcyliumOnBondRefusal);
    expect(typed.result.message).toBe(typedAcyliumOnBondRefusal);
    expect(atomOf(typed.document, typed.atomId)).toMatchObject({ element: "C", formalCharge: 0 });
    expect(atomOf(typed.document, typed.atomId).labelLiteral).toBeUndefined();
  });
});

describe("Q1b: Ac, a + press, then a - press", () => {
  it("a typed Ac is acetyl on a bonded atom and actinium on a lone one", () => {
    expect(nativeAtomLabelReading("Ac", { bonded: true, typed: true }).kind).toBe("group");
    expect(nativeAtomLabelReading("Ac", { bonded: false, typed: true })).toMatchObject({ kind: "element", element: "Ac" });
    const bonded = typeLabel(bond(), 1, "Ac");
    expect(bonded.result.message).toBeUndefined(); // the app's status is then "Labeled atom Ac"
    expect(atomOf(bonded.document, bonded.atomId)).toMatchObject({ element: "Ac", formalCharge: 0, labelLiteral: true });
    expect(atomOf(bonded.document, bonded.atomId).labelAsGroup).toBeUndefined();
  });

  it("bonded acetyl: + places a mark and the validator badges acetyl+ as acylium; - on the atom removes the mark", () => {
    const ac = typeLabel(bond(), 1, "Ac");
    const plus = press(ac.document, ac.atomId, 1);
    expect(plus.refused).toBe(false);
    expect(marks(plus.document)).toHaveLength(1);
    expect(atomOf(plus.document, ac.atomId)).toMatchObject({ element: "Ac", formalCharge: 1, markCharge: 1 });
    // The red badge: a +1 acetyl is the acylium ion, which takes no bonds (document-workflow-core atoms.ts,
    // nativeLabelGroupValidationState). Not J4's rule: J4 did not touch atoms.ts.
    const badge = nativeMoleculeInvalidAtomStates(molecule(plus.document)).find(state => state.atomId === ac.atomId);
    expect(badge?.invalidReason).toBe("Ac takes no bonds; this atom has 1.");

    // The press reaches the stack path (nativeChargeStackPlan): +1 + -1 = 0 removes the mark. Nothing refuses it.
    const minus = press(plus.document, ac.atomId, -1);
    expect(minus.ownRefusal).toBeUndefined();
    expect(minus.stackRefusal).toBeUndefined();
    expect(minus.refused).toBe(false);
    expect(marks(minus.document)).toHaveLength(0);
    expect(atomOf(minus.document, ac.atomId)).toMatchObject({ element: "Ac", formalCharge: 0 });
    expect(nativeMoleculeInvalidAtomStates(molecule(minus.document))).toEqual([]);
  });

  it("the - key reaches the charge command only with an atom hovered or selected; otherwise it does nothing and says nothing", () => {
    const ac = typeLabel(bond(), 1, "Ac");
    const plus = press(ac.document, ac.atomId, 1);
    const hovered = target(plus.document, ac.atomId);
    expect(activeNativeTargetShortcutCommand(plus.document, undefined, hovered, "-")).toBe("atom.addNegativeChargeToHoveredAtom");
    expect(activeNativeTargetShortcutCommand(plus.document, { objectId: hovered.objectId, kind: "atom", atomId: ac.atomId }, undefined, "-"))
      .toBe("atom.addNegativeChargeToHoveredAtom");
    // Pointer off the atom (on the mark, say) and only the mark selected: no hover route; the registry has no plain "-".
    expect(activeNativeTargetShortcutCommand(plus.document, undefined, undefined, "-")).toBeUndefined();
  });

  it("the acylium J4 refuses: Ac+ typed on a lone atom; + and - are both refused with the acylium status", () => {
    const acylium = typeLabel(loneCarbon(), 0, "Ac+");
    expect(acylium.result.refusal).toBeUndefined();
    expect(atomOf(acylium.document, acylium.atomId)).toMatchObject({ element: "Ac", formalCharge: 1, labelLiteral: true, labelAsGroup: true });
    const status = "Cannot change the charge of Ac+: it is the acylium ion, and any other charge would read as actinium; retype the label instead";
    for (const charge of [1, -1] as const) {
      const pressed = press(acylium.document, acylium.atomId, charge);
      expect(pressed.refused).toBe(true);
      expect(pressed.ownRefusal).toBe(status);
      expect(pressed.stackRefusal).toBeUndefined();
      expect(marks(pressed.document)).toHaveLength(0);
    }
  });

  it("lone Ac is actinium: + places a mark and - removes it, no badge", () => {
    const ac = typeLabel(loneCarbon(), 0, "Ac");
    const plus = press(ac.document, ac.atomId, 1);
    expect(marks(plus.document)).toHaveLength(1);
    expect(nativeMoleculeInvalidAtomStates(molecule(plus.document))).toEqual([]);
    const minus = press(plus.document, ac.atomId, -1);
    expect(marks(minus.document)).toHaveLength(0);
    expect(atomOf(minus.document, ac.atomId).formalCharge).toBe(0);
  });
});

describe("Q2: making an isotope atom", () => {
  it("typed 141Pr or [141Pr] is not an isotope: the label is unrecognized text and no isotope is stored", () => {
    for (const text of ["141Pr", "[141Pr]"]) {
      const typed = typeLabel(loneCarbon(), 0, text);
      const atom = atomOf(typed.document, typed.atomId);
      expect(atom.isotope).toBeUndefined();
      expect(atom.element).not.toBe("Pr");
    }
    const typed = typeLabel(loneCarbon(), 0, "141Pr");
    const state = nativeMoleculeInvalidAtomStates(molecule(typed.document)).find(s => s.atomId === typed.atomId);
    expect(state?.invalidReason).toBe("141Pr isn't an element or a known group.");
  });

  it("pasting the SMILES [141Pr] makes Pr with isotope 141, and Clear Isotope is then enabled on it", async () => {
    const pasted = await depictSmilesForPaste("[141Pr]");
    expect(pasted).toBeDefined();
    const document = insertSmilesMolecule(createEmptyDocument(), { x: 400, y: 400 }, pasted!.depiction, "[141Pr]", SMILES_PASTE_RADICAL_OPTIONS);
    const m = molecule(document);
    expect(m.atoms).toHaveLength(1);
    expect(m.atoms[0]).toMatchObject({ element: "Pr", isotope: 141 });
    expect(clearSelectedAtomIsotopesDisabledReason(selectDocumentObject(document, m.id))).toBeUndefined();
  }, 60_000);

  it("a CDXML node with Isotope opens as an isotope atom", () => {
    const cdxml = `<CDXML><page id="1"><fragment id="2"><n id="n1" p="100 100" Element="59" Isotope="141"/></fragment></page></CDXML>`;
    const m = openChemDraftPayload(cdxml).document!.pages[0]!.objects[0] as MoleculeObject;
    expect(m.atoms[0]).toMatchObject({ element: "Pr", isotope: 141 });
  });
});

describe("Q3: a typed right-end NH3+", () => {
  function plusPoint(m: MoleculeObject, atomId: string) {
    const plan = planMoleculeAtomLabels(m).find(candidate => candidate.atom.id === atomId)!;
    const run = plan.layout.runs[plan.layout.runs.length - 1]!;
    expect(run.text).toBe("+");
    const ink = atomLabelGlyphBounds({ ...plan, layout: { ...plan.layout, runs: [run] } });
    return { label: plan.label, plus: transformPointForObject(m, { x: plan.anchor.x + ink.x + ink.width / 2, y: plan.anchor.y + ink.y + ink.height / 2 }) };
  }

  it("Text tool on the upper-right atom of a fresh bond, type NH3+, Enter: drawn NH3+ and its + picks the N", () => {
    const document = bond();
    const [left, right] = molecule(document).atoms;
    expect(right!.x).toBeGreaterThan(left!.x);
    const typed = typeLabel(document, 1, "NH3+");
    expect(typed.result.refusal).toBeUndefined();
    const m = molecule(typed.document);
    expect(atomOf(typed.document, typed.atomId)).toMatchObject({ element: "NH3", formalCharge: 1, labelLiteral: true });
    const { label, plus } = plusPoint(m, typed.atomId);
    expect(label).toBe("NH3+");
    const nitrogen = transformPointForObject(m, atomOf(typed.document, typed.atomId));
    expect(Math.hypot(plus.x - nitrogen.x, plus.y - nitrogen.y)).toBeGreaterThan(nativeAtomHitRadiusPx);
    const hit = findNativeMoleculeDeleteHit(m, plus);
    expect(hit && hit.kind === "atom" ? hit.atomId : undefined).toBe(typed.atomId);
  });

  it("the same typing on the lower-left atom draws H3N+ (the left-end layout)", () => {
    const typed = typeLabel(bond(), 0, "NH3+");
    expect(plusPoint(molecule(typed.document), typed.atomId).label).toBe("H3N+");
  });
});
