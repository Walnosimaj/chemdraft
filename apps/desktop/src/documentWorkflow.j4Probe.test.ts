// J4 tester questions, answered through the functions the app runs (tip 83810932):
// 1. Ac+ : the label editor's per-key draft (`applyNativeAtomLabelDraft`) and close (`finishedAtomLabelDraft`, which
//    MainWindow's `finalizeAtomLabelDraft` calls and whose `message` it puts on the status line), then the +/- key's
//    route (`activeNativeTargetShortcutCommand`) and `applyChargeToolAtNativeAtom` with the status the app shows on a
//    refused press (`nativeOwnChargePressRefusal`, `nativeChargeStackRefusal`), each commit through
//    `normalizeCommittedDocument`.
// 2. Isotopes: typed labels never set one; the SMILES paste kernel and the CDXML importer do.
// 3. A typed right-end "NH3+": the text tool's commit on the upper-right atom of a fresh bond.
// 4. Routes to a lone atom (no bonds), each through the functions MainWindow's tool handlers call
//    (`handlePagePointerDown`, `handleObjectPointerDown`, `convertCommittedText`), then Ac+ on it.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createEmptyDocument, DefaultNativeTextStyle, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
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
import { hitToleranceForScale, nativeMoleculeCanvasHoverTarget, nativeMoleculeHitFromPointerTarget } from "./interaction/hitTest";
import {
  applyChargeToolAtNativeAtom, applyNativeMoleculeDeleteTarget, convertNativeTextObjectToAtomLabel,
  convertNativeTextObjectToAtomResult, getSelectedTextObject, insertNativeTextObject, updateNativeTextObjectText, applyNativeAtomLabelDraft, clearSelectedAtomIsotopesDisabledReason, createPhase4Document,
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


describe("Q4: routes to a lone atom, then Ac+ on it", () => {
  const acyliumStatus =
    "Cannot change the charge of Ac+: it is the acylium ion, and any other charge would read as actinium; retype the label instead";
  const tolerance = hitToleranceForScale(1);
  const origin = { x: 300, y: 300 };

  /**
   * Text Tool click on empty canvas (`applyTextDocumentAtPoint`: `insertNativeTextObject` with the "Text" placeholder),
   * typing (`updateNativeTextObjectText`), then the finish (`convertCommittedText`): the atom-label conversion first, and
   * with no atom in reach and no refusal, the open-space conversion with `skipAtomLabel`.
   */
  function textToolTyped(text: string) {
    const placed = insertNativeTextObject(createPhase4Document("J4 probe"), origin, "Text", DefaultNativeTextStyle);
    const box = getSelectedTextObject(placed)!;
    expect(box.type).toBe("text");
    const typed = updateNativeTextObjectText(placed, box.id, text);
    const label = convertNativeTextObjectToAtomLabel(typed, box.id, undefined, origin);
    const finished = label.target || label.message
      ? label
      : convertNativeTextObjectToAtomResult(typed, box.id, { skipAtomLabel: true, baselineStyle: DefaultNativeTextStyle });
    return { placed, boxId: box.id, message: finished.message, document: normalizeCommittedDocument(finished.document) };
  }

  /** The pointer at an atom's page position. */
  function atomPoint(document: ChemDraftDocument, atomId: string) {
    return transformPointForObject(molecule(document), atomOf(document, atomId));
  }

  /** Eraser Tool click (`handleObjectPointerDown` → `eraseDocumentObjectTarget` → `applyNativeMoleculeDeleteTarget`). */
  function eraserClick(document: ChemDraftDocument, point: { x: number; y: number }) {
    const m = molecule(document);
    const hit = nativeMoleculeHitFromPointerTarget(m, point, undefined, tolerance);
    expect(hit).toBeDefined();
    return { hit: hit!, document: normalizeCommittedDocument(applyNativeMoleculeDeleteTarget(document, { objectId: m.id, ...hit! })) };
  }

  /** Text Tool click on an atom (`handlePagePointerDown`'s hover target → `startAtomLabelEdit`), then type and Enter. */
  function textToolOnAtom(document: ChemDraftDocument, atomId: string, text: string) {
    const hovered = nativeMoleculeCanvasHoverTarget(document, atomPoint(document, atomId), undefined, tolerance);
    expect(hovered).toMatchObject({ kind: "atom", atomId });
    return typeLabel(document, molecule(document).atoms.findIndex(atom => atom.id === atomId), text);
  }

  function expectLoneAcylium(document: ChemDraftDocument) {
    const m = molecule(document);
    expect(m.atoms).toHaveLength(1);
    expect(m.bonds).toHaveLength(0);
    const atom = m.atoms[0]!;
    expect(atom).toMatchObject({ element: "Ac", formalCharge: 1, labelAsGroup: true });
    for (const charge of [1, -1] as const) {
      expect(activeNativeTargetShortcutCommand(document, undefined, target(document, atom.id), charge === 1 ? "+" : "-"))
        .toBe(charge === 1 ? "atom.addPositiveChargeToHoveredAtom" : "atom.addNegativeChargeToHoveredAtom");
      const pressed = press(document, atom.id, charge);
      expect(pressed.refused).toBe(true);
      expect(pressed.ownRefusal).toBe(acyliumStatus);
      expect(marks(pressed.document)).toHaveLength(0);
    }
  }

  it("Text Tool, click empty canvas, type Ac+, finish: one lone Ac+ (acylium) atom; + and - are refused", () => {
    const route = textToolTyped("Ac+");
    expect(route.message).toBe("Made Ac+ ion; Undo restores the text");
    expect(route.document.pages[0]!.objects.map(object => object.type)).toEqual(["molecule"]);
    expect(atomOf(route.document, molecule(route.document).atoms[0]!.id).labelLiteral).toBe(true);
    expectLoneAcylium(route.document);
  });

  it("Text Tool click on empty canvas makes a text box, not an atom; typing C and finishing makes a lone C", () => {
    const route = textToolTyped("C");
    expect(route.placed.pages[0]!.objects.map(object => object.type)).toEqual(["text"]);
    expect(route.message).toBeUndefined(); // the app's status is then "Placed naked C atom"
    const m = molecule(route.document);
    expect(m.atoms).toHaveLength(1);
    expect(m.bonds).toHaveLength(0);
    expect(m.atoms[0]).toMatchObject({ element: "C", formalCharge: 0 });
    // Text Tool on that atom, type Ac+, Enter.
    const typed = textToolOnAtom(route.document, m.atoms[0]!.id, "Ac+");
    expect(typed.result.refusal).toBeUndefined();
    expectLoneAcylium(typed.document);
  });

  it("Atom Label Tool click on empty canvas makes nothing (status only)", () => {
    // `handlePagePointerDown`'s tool.atom branch opens the label editor only on a hovered atom.
    const empty = createPhase4Document("J4 probe");
    expect(nativeMoleculeCanvasHoverTarget(empty, origin, undefined, tolerance)).toBeUndefined();
    expect(empty.pages[0]!.objects.filter(object => object.type === "molecule")).toHaveLength(0);
  });

  for (const end of [0, 1] as const) {
    it(`Single Bond click, then Eraser Tool on the ${end === 0 ? "lower-left" : "upper-right"} atom: the other atom stays, lone`, () => {
      const drawn = bond();
      const [left, right] = molecule(drawn).atoms;
      const erased = eraserClick(drawn, atomPoint(drawn, (end === 0 ? left : right)!.id));
      expect(erased.hit.kind).toBe("atom");
      const kept = end === 0 ? right! : left!;
      expect(molecule(erased.document).atoms.map(atom => atom.id)).toEqual([kept.id]);
      expect(molecule(erased.document).bonds).toHaveLength(0);
      const typed = textToolOnAtom(erased.document, kept.id, "Ac+");
      expect(typed.result.refusal).toBeUndefined();
      expectLoneAcylium(typed.document);
    });
  }

  it("Single Bond click, then Eraser Tool on the bond's middle: the bond and one end (the terminal) go, one atom stays", () => {
    const drawn = bond();
    const [left, right] = molecule(drawn).atoms;
    const middle = transformPointForObject(molecule(drawn), { x: (left!.x + right!.x) / 2, y: (left!.y + right!.y) / 2 });
    const erased = eraserClick(drawn, middle);
    expect(erased.hit).toMatchObject({ kind: "bond", terminalAtomId: left!.id });
    expect(molecule(erased.document).atoms.map(atom => atom.id)).toEqual([right!.id]);
    expect(molecule(erased.document).bonds).toHaveLength(0);
    const typed = textToolOnAtom(erased.document, right!.id, "Ac+");
    expectLoneAcylium(typed.document);
  });
});
