// A click on the "+" of an ammonium label picks its nitrogen, wherever the label draws the sign (the Select and
// Eraser tools both read `findNativeMoleculeDeleteHit`, which reaches `nativeAtomLabelChargeHit`). #544 made that
// true for a typed left-end "H3N+" only. These go through the real paths that make each ammonium: the text tool's
// literal label, the CDXML importer, and the SMILES paste kernel, and click where the canvas paints the sign.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createEmptyDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { openChemDraftPayload } from "@chemdraft/cdx-compat";
import { ensureOclResources } from "@chemdraft/ocl-adapter";
import {
  atomLabelGlyphBounds, nativeAtomHitRadiusPx, planMoleculeAtomLabels, transformPointForObject, type AtomLabelPlan
} from "@chemdraft/layout-engine";
import { ensureRdkit, generateSmiles2DMolfile, resetRdkitForTesting } from "../../../packages/rdkit-adapter/src/conformer";
import { installRealRdkitModuleLoader } from "../../../packages/rdkit-adapter/src/testing";
import { depictInWorker } from "./depiction2d/depict";
import {
  createNativeSingleBondMolecule, createPhase4Document, findNativeMoleculeDeleteHit, insertSmilesMolecule,
  SMILES_PASTE_RADICAL_OPTIONS
} from "./documentWorkflow";
import { depictSmilesForPaste } from "./smilesListPaste";

// The paste kernel with the real engines, without a worker.
vi.mock("./depiction2d/client", () => ({ depictSmilesOffThread: (smiles: string) =>
  depictInWorker(smiles, generateSmiles2DMolfile, () => {}) }));

beforeAll(async () => { installRealRdkitModuleLoader(); await ensureOclResources(); await ensureRdkit(); });
afterAll(() => resetRdkitForTesting());

type Point = { x: number; y: number };

/** The nitrogen's plan, and where its "+" is painted on the page (the centre of the charge run's ink). */
function paintedPlus(molecule: MoleculeObject): { nitrogenId: string; plan: AtomLabelPlan; plus: Point; nitrogen: Point } {
  const nitrogen = molecule.atoms.find((atom) => atom.element === "N" || atom.element === "NH3+" || atom.element === "NH3")!;
  const plan = planMoleculeAtomLabels(molecule).find((candidate) => candidate.atom.id === nitrogen.id)!;
  const run = plan.layout.runs[plan.layout.runs.length - 1]!;
  expect(run.text).toBe("+");
  const ink = atomLabelGlyphBounds({ ...plan, layout: { ...plan.layout, runs: [run] } });
  const plus = transformPointForObject(molecule, {
    x: plan.anchor.x + ink.x + ink.width / 2, y: plan.anchor.y + ink.y + ink.height / 2
  });
  return { nitrogenId: nitrogen.id, plan, plus, nitrogen: transformPointForObject(molecule, nitrogen) };
}

function expectPlusPicksNitrogen(molecule: MoleculeObject, label: string): void {
  const { nitrogenId, plan, plus, nitrogen } = paintedPlus(molecule);
  expect(plan.label).toBe(label);
  // Out of the nitrogen's own circle and off every other atom's: only the sign's own box can pick it.
  expect(Math.hypot(plus.x - nitrogen.x, plus.y - nitrogen.y)).toBeGreaterThan(nativeAtomHitRadiusPx);
  for (const atom of molecule.atoms) {
    expect(Math.hypot(plus.x - atom.x, plus.y - atom.y)).toBeGreaterThan(nativeAtomHitRadiusPx);
  }
  const hit = findNativeMoleculeDeleteHit(molecule, plus);
  expect(hit?.kind).toBe("atom");
  expect(hit && hit.kind === "atom" ? hit.atomId : undefined).toBe(nitrogenId);
}

describe("a click on an ammonium's + picks its nitrogen", () => {
  /** A typed "NH3+" (the text tool's literal label) on a single bond whose carbon lies `carbon` from it. */
  function typed(carbon: Point): MoleculeObject {
    const bond = createNativeSingleBondMolecule(createPhase4Document("Typed ammonium"), { x: 300, y: 300 });
    const [first, second] = bond.atoms;
    return {
      ...bond,
      atoms: [
        { ...first!, element: "NH3+", formalCharge: 0, labelLiteral: true },
        { ...second!, x: first!.x + carbon.x, y: first!.y + carbon.y }
      ]
    };
  }

  it("typed on the left end of its bond (H3N+, the #544 case)", () => {
    expectPlusPicksNitrogen(typed({ x: 22, y: 0 }), "H3N+");
  });

  it("typed on the right end of its bond (NH3+)", () => {
    expectPlusPicksNitrogen(typed({ x: -22, y: 0 }), "NH3+");
  });

  it("typed above and to the right of its bond (NH3+)", () => {
    expectPlusPicksNitrogen(typed({ x: -19, y: 11 }), "NH3+");
  });

  // An ammonium that is not typed text: element N with its charge, and the stated hydrogen count the importer keeps.
  describe("imported from CDXML", () => {
    const cdxml = (nitrogen: string, carbon: string) => `<CDXML><page id="1"><fragment id="2">
      <n id="n1" p="${nitrogen}" Element="7" Charge="1" NumHydrogens="3"/><n id="c1" p="${carbon}"/>
      <b id="b1" B="n1" E="c1"/>
    </fragment></page></CDXML>`;
    const imported = (nitrogen: string, carbon: string): MoleculeObject =>
      openChemDraftPayload(cdxml(nitrogen, carbon)).document!.pages[0]!.objects[0] as MoleculeObject;

    it("on the left end of its bond", () => {
      const molecule = imported("100 100", "114 100");
      expect(molecule.atoms.find((atom) => atom.element === "N")!.formalCharge).toBe(1);
      expectPlusPicksNitrogen(molecule, "H3N+");
    });

    it("on the right end of its bond", () => {
      const molecule = imported("114 100", "100 100");
      expect(molecule.atoms.find((atom) => atom.element === "N")!.formalCharge).toBe(1);
      expectPlusPicksNitrogen(molecule, "NH3+");
    });

    it("with its bond running down and to the left", () => {
      expectPlusPicksNitrogen(imported("112 94", "100 100"), "NH3+");
    });
  });

  it("pasted as the SMILES C[NH3+]", async () => {
    const pasted = await depictSmilesForPaste("C[NH3+]");
    expect(pasted).toBeDefined();
    const document = insertSmilesMolecule(createEmptyDocument(), { x: 400, y: 400 }, pasted!.depiction, "C[NH3+]",
      SMILES_PASTE_RADICAL_OPTIONS);
    const molecule = document.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
    expect(molecule.atoms.map((atom) => atom.element).sort()).toEqual(["C", "N"]);
    expect(molecule.atoms.find((atom) => atom.element === "N")!.formalCharge).toBe(1);
    const { plan } = paintedPlus(molecule);
    expectPlusPicksNitrogen(molecule, plan.label);
    expect(["NH3+", "H3N+"]).toContain(plan.label);
  }, 60_000);

  it("misses a point beside the sign, and a molecule with no charged label has no sign target", () => {
    const molecule = typed({ x: -22, y: 0 });
    const { plus } = paintedPlus(molecule);
    expect(findNativeMoleculeDeleteHit(molecule, { x: plus.x + 40, y: plus.y - 40 })).toBeUndefined();
    const neutral = { ...molecule, atoms: molecule.atoms.map((atom, index) => index === 0 ? { ...atom, element: "NH3", formalCharge: 0 } : atom) };
    expect(findNativeMoleculeDeleteHit(neutral, plus)).toBeUndefined();
  });
});
