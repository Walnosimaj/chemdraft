// Typed groups other than Et on the R4 alkene: (c) OMe or Ph in place of Et, cis and trans, and (c2) two
// different typed groups on one alkene carbon, whose dummies the engine molfile numbers apart. Both 3D views
// open for all 20 conformer seeds. The story, the engine as the worker runs it and every check the window
// makes are in spin3dOpenStereoLabels.testkit.ts; the other cases are in its sibling test files.
import { beforeAll, describe, expect, it } from "vitest";
import { ensureRdkit } from "@chemdraft/rdkit-adapter";
import { hasSpin3dStereoCandidates, serializeSpin3dStoredMolfile, Spin3dStereoReference } from "./interaction/spin3dStereo";
import { DEFAULT_SPIN3D_SEED } from "./spin3dSettings";
import {
  canonical, conformerMolfile, describeVariant, drawVariant, embedAsTheWorker, expectOpensForEverySeed, isotopeEntries, type Label,
  liveCanonical, loadEngines, moleculeOf, openRefusals, referenceFor, SEEDS, spinFlatten, swapped, typedCentre, variants, yieldToEventLoop
} from "./spin3dOpenStereoLabels.testkit";

beforeAll(loadEngines, 60_000);

// ---------------------------------------------------------------------------------------------
// (c) OMe and Ph in place of Et
// ---------------------------------------------------------------------------------------------

describe("(c) OMe or Ph in place of Et, cis and trans: both views open for all 20 seeds", () => {
  it.each(variants(["OMe", "Ph"], ["double"], [0]).map(variant => [describeVariant(variant), variant] as const))(
    "%s", async (_name, variant) => expectOpensForEverySeed(variant), 60_000);
});

// ---------------------------------------------------------------------------------------------
// (c2) two different typed groups side by side: the dummies the engine gets are numbered apart
// ---------------------------------------------------------------------------------------------

// Found while proving R4: at a5ff2c88 a typed Et beside a typed OMe (or Ph, or Pr) on one alkene carbon still
// went to the engine as two identical "*", so 8 or 9 of these 20 seeds were refused exactly as R4 was. The
// engine molfile now numbers each label's dummy (`serializeEngine3dMolfile`, [1*], [2*] to RDKit).

describe("(c2) two different typed groups on one alkene carbon: both views open for all 20 seeds", () => {
  const pairs: [Label, Label[]][] = [["Et", ["OMe", "Ph", "Pr"]], ["OMe", ["Ph"]]];
  it.each(pairs.flatMap(([partner, groups]) => variants(groups, ["double"], [0], partner))
    .map(variant => [describeVariant(variant), variant] as const))("%s", async (_name, variant) => expectOpensForEverySeed(variant), 60_000);

  // A known limit, pinned. RDKit's ETKDG embeds nothing for a stereocentre whose three heavy ligands are all
  // dummies, so the worker's OpenChemLib fallback answers: its embed keeps the drawn hand on every seed (both
  // views open), but its MMFF94 refinement, which has no parameters for a dummy atom, flattens the centre, so
  // the window keeps the embedded geometry and says so. At a5ff2c88 (unnumbered dummies, RDKit) the open was
  // refused for 9 of these 20 seeds and clean for 11.
  it("a centre with typed Et (wedged), OMe and Ph: every seed opens on the OpenChemLib fallback with the drawn hand; its refinement is refused, visibly", async () => {
    const drawing = typedCentre(["Et", "OMe", "Ph"]);
    const source = moleculeOf(drawing.document);
    const drawn = await liveCanonical(source);
    expect([await canonical("CC[C@@H](OC)c1ccccc1"), await canonical("CC[C@H](OC)c1ccccc1")]).toContain(drawn);
    const reference = await referenceFor(source);
    const molfile = conformerMolfile(source);
    const collapsed = "the stereocenter at C1 would lose its stereo assignment";
    for (const seed of SEEDS) {
      await yieldToEventLoop();
      const conformer = await embedAsTheWorker(molfile, source.atoms.length, seed, "openchemlib");
      // Spin 3D opens, and Interactive 3D's session accepts the seed it is given.
      expect(reference.checkGeometry(conformer.embedded), `seed ${seed}`).toBeUndefined();
      expect(reference.checkGeometry(conformer.embedded, true), `seed ${seed}`).toBeUndefined();
      // The refinement is refused: "Spin 3D kept the previous geometry because … during refinement."
      expect(reference.checkGeometry(conformer.refined), `seed ${seed}`).toBe(collapsed);
      const inverted = swapped(source, conformer.embedded, drawing.second, drawing.third);
      expect(reference.checkGeometry(inverted, true), `seed ${seed}`).toMatch(/^the stereocenter at C1 would (invert|lose its stereo assignment)$/);
    }
    const conformer = await embedAsTheWorker(molfile, source.atoms.length, DEFAULT_SPIN3D_SEED, "openchemlib");
    const kept = spinFlatten(drawing.document, reference, conformer.embedded);
    expect(kept.outcome.status, kept.outcome.refusalReasons.join("; ")).toBe("committed");
    expect(kept.refusals).toEqual([]);
    expect(await liveCanonical(kept.flattened!)).toBe(drawn);
  }, 60_000);

  it("two typed Et on one alkene carbon are one kind of dummy, left unnumbered: no E/Z is invented, every seed opens and flattens unchanged", async () => {
    const drawing = drawVariant({ group: "Et", partner: "Et", root: "double", groupSide: "up", loneSide: "up", typing: "group first" });
    const molecule = moleculeOf(drawing.document);
    const expected = await canonical("CC=C(CC)CC");
    expect(await liveCanonical(molecule)).toBe(expected);
    expect(hasSpin3dStereoCandidates(molecule)).toBe(true);
    const reference = new Spin3dStereoReference(await ensureRdkit(), molecule);
    expect([...reference.specifiedDoubleBondIds]).toEqual([]);
    const molfile = conformerMolfile(molecule);
    // One kind of dummy reads alike with or without a number, so the text is the storage spelling as written.
    expect(isotopeEntries(molfile)).toEqual(new Map());
    expect(molfile).toBe(serializeSpin3dStoredMolfile(molecule));
    for (const seed of SEEDS) {
      await yieldToEventLoop();
      const conformer = await embedAsTheWorker(molfile, molecule.atoms.length, seed);
      expect(openRefusals(reference, conformer), `seed ${seed}`).toEqual([]);
      if (seed !== DEFAULT_SPIN3D_SEED) continue;
      const { outcome, refusals, flattened } = spinFlatten(drawing.document, reference, conformer.refined);
      expect(outcome.status, outcome.refusalReasons.join("; ")).toBe("committed");
      expect(refusals).toEqual([]);
      expect(await liveCanonical(flattened!)).toBe(expected);
    }
  }, 60_000);
});
