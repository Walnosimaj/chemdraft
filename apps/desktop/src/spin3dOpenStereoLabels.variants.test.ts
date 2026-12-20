// R4 (C/C=C(\C)CC with typed CH3, Et and CH3) drawn every way round with the bond tool's click: both 3D views
// open for all 20 conformer seeds. The story, the engine as the worker runs it and every check the window
// makes are in spin3dOpenStereoLabels.testkit.ts; the other cases are in its sibling test files.
import { beforeAll, describe, it } from "vitest";
import { describeVariant, expectOpensForEverySeed, loadEngines, variants } from "./spin3dOpenStereoLabels.testkit";

beforeAll(loadEngines, 60_000);

// ---------------------------------------------------------------------------------------------
// (b) the same molecule drawn every way round
// ---------------------------------------------------------------------------------------------

describe("(b) CH3 and Et on one alkene carbon, CH3 on the other, drawn every way: both views open for all 20 seeds", () => {
  it.each(variants(["Et"], ["double", "partner", "group", "loneCh3"], [0]).map(variant => [describeVariant(variant), variant] as const))(
    "%s", async (_name, variant) => expectOpensForEverySeed(variant), 60_000);

  it.each(variants(["Et"], ["double"], [1, 2, 3, 4, 5, 6, 7]).map(variant => [describeVariant(variant), variant] as const))(
    "%s", async (_name, variant) => expectOpensForEverySeed(variant), 60_000);
});
