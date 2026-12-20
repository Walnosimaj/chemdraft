// R4 drawn with the bond tool's aimed drags, Et and CH3 on the RIGHT alkene carbon: both 3D views open for all
// 20 conformer seeds. (b2) is split by alkene carbon across spin3dOpenStereoLabels.variants-left.test.ts and
// spin3dOpenStereoLabels.variants-right.test.ts, which together are the whole table; the story, the engine as
// the worker runs it and every check the window makes are in spin3dOpenStereoLabels.testkit.ts.
import { beforeAll, describe, it } from "vitest";
import {
  describeVariant, expectOpensForEverySeed, loadEngines, TYPING_ORDER, type Typing, type Variant, variants
} from "./spin3dOpenStereoLabels.testkit";

beforeAll(loadEngines, 60_000);

// The Linux R4 file put Et and a CH3 on the RIGHT alkene carbon, the lone CH3 on the left. The click-drawn
// table (spin3dOpenStereoLabels.variants.test.ts) always has them on the left; these draw them on either carbon
// with aimed drags, every first bond and stored direction, all three typing orders, cis and trans.
describe("(b2) CH3 and Et on the right alkene carbon, drawn with aimed drags: both views open for all 20 seeds", () => {
  const either = { groupCarbons: ["right"] as Variant["groupCarbon"][], typings: Object.keys(TYPING_ORDER) as Typing[] };
  it.each(variants(["Et"], ["double", "partner", "group", "loneCh3"], [0], "CH3", either)
    .map(variant => [describeVariant(variant), variant] as const))("%s", async (_name, variant) => expectOpensForEverySeed(variant), 60_000);

  it.each(variants(["Et"], ["double"], [1, 2, 3, 4, 5, 6, 7], "CH3", either)
    .map(variant => [describeVariant(variant), variant] as const))("%s", async (_name, variant) => expectOpensForEverySeed(variant), 60_000);
});
