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

  /** A molecule pasted from SMILES through the real kernel. */
  async function pasteSmiles(smiles: string): Promise<MoleculeObject> {
    const pasted = await depictSmilesForPaste(smiles);
    expect(pasted).toBeDefined();
    const document = insertSmilesMolecule(createEmptyDocument(), { x: 400, y: 400 }, pasted!.depiction, smiles,
      SMILES_PASTE_RADICAL_OPTIONS);
    return document.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
  }

  /** A point on the ink of the `sign` run of `atomId`'s label, on the page: across it at `across` (0 its left, 1 its
   * right; its centre by default), half way down. */
  function paintedSign(molecule: MoleculeObject, atomId: string, sign: string, across = 0.5): Point {
    const plan = planMoleculeAtomLabels(molecule).find((candidate) => candidate.atom.id === atomId)!;
    const run = plan.layout.runs.find((candidate) => candidate.text === sign)!;
    expect(run).toBeDefined();
    const ink = atomLabelGlyphBounds({ ...plan, layout: { ...plan.layout, runs: [run] } });
    return transformPointForObject(molecule, {
      x: plan.anchor.x + ink.x + ink.width * across, y: plan.anchor.y + ink.y + ink.height / 2
    });
  }

  function expectAtomHit(molecule: MoleculeObject, point: Point, atomId: string): void {
    const hit = findNativeMoleculeDeleteHit(molecule, point);
    expect(hit?.kind).toBe("atom");
    expect(hit && hit.kind === "atom" ? hit.atomId : undefined).toBe(atomId);
  }

  it("pasted carboxylate C(=O)[O-]: a point on the drawn - picks that oxygen", async () => {
    const molecule = await pasteSmiles("C(=O)[O-]");
    const oxide = molecule.atoms.find((atom) => atom.element === "O" && atom.formalCharge === -1)!;
    expect(oxide).toBeDefined();
    // Near the minus's far end: since #655 b r14 the sign starts 0.069 em past the O's ink, so its centre falls just
    // inside the oxygen's own hit circle, where any click picks the oxygen anyway.
    const minus = paintedSign(molecule, oxide.id, "-", 0.9);
    const centre = transformPointForObject(molecule, oxide);
    expect(Math.hypot(minus.x - centre.x, minus.y - centre.y)).toBeGreaterThan(nativeAtomHitRadiusPx);
    for (const atom of molecule.atoms) {
      expect(Math.hypot(minus.x - atom.x, minus.y - atom.y)).toBeGreaterThan(nativeAtomHitRadiusPx);
    }
    expectAtomHit(molecule, minus, oxide.id);
  }, 60_000);

  it("pasted pyridinium: a point on the ring N+'s sign picks the N, and a ring bond's middle still picks the bond", async () => {
    const molecule = await pasteSmiles("c1cc[nH+]cc1");
    const nitrogen = molecule.atoms.find((atom) => atom.element === "N")!;
    expect(nitrogen.formalCharge).toBe(1);
    const plus = paintedSign(molecule, nitrogen.id, "+");
    const centre = transformPointForObject(molecule, nitrogen);
    expect(Math.hypot(plus.x - centre.x, plus.y - centre.y)).toBeGreaterThan(nativeAtomHitRadiusPx);
    for (const atom of molecule.atoms) {
      expect(Math.hypot(plus.x - atom.x, plus.y - atom.y)).toBeGreaterThan(nativeAtomHitRadiusPx);
    }
    expectAtomHit(molecule, plus, nitrogen.id);
    const atomById = new Map(molecule.atoms.map((atom) => [atom.id, atom]));
    const neighbours = molecule.bonds.filter((bond) => bond.fromAtomId === nitrogen.id || bond.toAtomId === nitrogen.id);
    expect(neighbours.length).toBe(2);
    // Every bond of the ring, the two on the nitrogen included: its middle picks that bond.
    for (const bond of molecule.bonds) {
      const from = atomById.get(bond.fromAtomId)!;
      const to = atomById.get(bond.toAtomId)!;
      const middle = transformPointForObject(molecule, { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 });
      const hit = findNativeMoleculeDeleteHit(molecule, middle);
      expect(hit?.kind, `bond ${bond.id}`).toBe("bond");
      expect(hit && hit.kind === "bond" ? hit.bondId : undefined).toBe(bond.id);
    }
  }, 60_000);

  it("misses a point beside the sign, and a molecule with no charged label has no sign target", () => {
    const molecule = typed({ x: -22, y: 0 });
    const { plus } = paintedPlus(molecule);
    expect(findNativeMoleculeDeleteHit(molecule, { x: plus.x + 40, y: plus.y - 40 })).toBeUndefined();
    const neutral = { ...molecule, atoms: molecule.atoms.map((atom, index) => index === 0 ? { ...atom, element: "NH3", formalCharge: 0 } : atom) };
    expect(findNativeMoleculeDeleteHit(neutral, plus)).toBeUndefined();
  });
});
