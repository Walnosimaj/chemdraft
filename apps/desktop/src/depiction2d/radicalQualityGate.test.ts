import { afterAll, beforeAll, expect, it } from "vitest";
import { evaluateLayoutContacts } from "@chemdraft/layout-engine";
import { ensureRdkit, resetRdkitForTesting } from "../../../../packages/rdkit-adapter/src/conformer";
import { installRealRdkitModuleLoader } from "../../../../packages/rdkit-adapter/src/testing";
import { gatePasteDepiction } from "./qualityGate";

beforeAll(async () => {
  installRealRdkitModuleLoader();
  await ensureRdkit();
}, 30_000);
afterAll(() => resetRdkitForTesting());

it("keeps each radical on its atom when the paste quality gate repairs an overlapping layout", async () => {
  // Propyl radical CC[CH2] with its first and last carbons drawn on the same spot.
  const depiction = {
    atoms: [
      { element: "C", x: 0, y: 0, charge: 0 },
      { element: "C", x: 1.5, y: 0, charge: 0 },
      { element: "C", x: 0, y: 0, charge: 0, markRadicals: 1 }
    ],
    bonds: [{ from: 0, to: 1, order: "single" as const, wedge: null }, { from: 1, to: 2, order: "single" as const, wedge: null }]
  };
  expect(evaluateLayoutContacts(depiction.atoms, depiction.bonds).overlappingAtoms.length).toBeGreaterThan(0);
  const gated = await gatePasteDepiction({ depiction, stereoCount: 0 }, "CC[CH2]");
  expect(gated.warnings ?? []).toEqual([]);
  expect(gated.depiction).not.toBe(depiction);
  expect(gated.depiction.atoms.map(atom => atom.markRadicals ?? 0)).toEqual([0, 0, 1]);
  expect(evaluateLayoutContacts(gated.depiction.atoms, gated.depiction.bonds).overlappingAtoms).toEqual([]);
}, 30_000);
