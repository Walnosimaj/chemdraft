import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { nativeDrawingStyleFromObjectStyle, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import * as ocl from "@chemdraft/ocl-adapter";
import { resetRdkitForTesting } from "@chemdraft/rdkit-adapter";
import { installRealRdkitModuleLoader } from "@chemdraft/rdkit-adapter/testing";
import { loadCleanUpStereoReader, type CleanUpStereoReader } from "./cleanUpStereoGuard";
import { loadCommitStereoEngine } from "./commitChemistryGuard";
import * as w from "./documentWorkflow";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
let reader: CleanUpStereoReader;
beforeAll(async () => {
  installRealRdkitModuleLoader();
  expect(await loadCommitStereoEngine()).toBeDefined();
  reader = (await loadCleanUpStereoReader())!;
  expect(reader).toBeDefined();
});
afterAll(() => resetRdkitForTesting());

const style = "dashed-second-line";
const moleculeOf = (document: ChemDraftDocument) => w.getSelectedMolecule(document)!;
const doubleBondOf = (molecule: MoleculeObject) => molecule.bonds.find(bond => bond.order === "double")!;

describe("Clean Up of a fused-ring molecule with a double bond with one dashed line", () => {
  it("keeps the style and does not report it lost", async () => {
    const drawn = w.insertNativeMolfileMolecule(w.createPhase4Document("Fused"), { x: 300, y: 300 },
      ocl.depictSmiles2D("C1=CCC2CCCCC2C1").molfile, "molfile-v2000");
    const molecule = moleculeOf(drawn);
    const bond = doubleBondOf(molecule);
    const document = w.applyNativeMoleculeBondOrderValueTarget(drawn, { objectId: molecule.id, kind: "bond", bondId: bond.id,
      fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, distanceToPointer: 0 }, "double", undefined, style);
    expect(w.moleculeHasFusedRingSystem(moleculeOf(document))).toBe(true);
    const warnings: string[] = [];
    const next = await w.prepareGuardedCleanUpEngineRelayout(document, molecule.id, ocl.relayoutMolfile2D, async () => [], {
      targetBondLengthPx: nativeDrawingStyleFromObjectStyle(molecule.style).bondLengthPx, warnings,
      perceiveStereo: ocl.perceiveStereoCentersFromMolfile
    }, { stereoReader: reader, skipped: [] });
    expect(next).not.toBe(document);
    expect(doubleBondOf(moleculeOf(next)).display?.bondStyle).toBe(style);
    expect(w.cleanUpStructureStatus(next, [molecule.id], true, warnings)).not.toContain("dashed style not preserved");
  });
});
