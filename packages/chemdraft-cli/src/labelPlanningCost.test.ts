// What keeping charge signs clear of bonds and of other labels costs label planning, on a large, heavily
// charged molecule: the whole drawing's plan, the subsets the layout search re-plans for each trial
// reflection and the label boxes it reads for them. Guarded by counting the work (#655 b r16): how many signs
// are placed, how many bonds each looks at, how many bond bands it keeps clear of and reads against its places,
// how many label clip shapes bonds are measured into, and how many far labels are laid out. The counts are the
// same on every machine and every run, so a bound on them fails only when the work itself grows. The time it
// takes, against the same code with sign relocation off (as the labels were planned before it), is reported
// beside its 1.5x design goal, not asserted: on a shared CI machine a ratio of two short batches is noise.
// And what clipping bonds at the labels' round glyphs as ovals (`bandReachIntoEllipse`) costs the page render,
// against the same render with oval clipping off (every run clipped at its ink box): the same number of clip
// shapes is measured either way, so that is timed, interleaved in one run so both see the same machine.

import { beforeAll, describe, expect, it } from "vitest";
import {
  layoutReflectableBranches,
  moleculeLayoutLabelBoxes,
  nativeBondOrderResolution,
  planMoleculeAtomLabels,
  planPageSvgRender
} from "@chemdraft/layout-engine";
import {
  atomLabelPlanningWorkForTesting,
  setAtomLabelOvalClippingForTesting,
  setAtomLabelSignRelocationForTesting
} from "@chemdraft/layout-engine/testing";
import type { MoleculeObject } from "@chemdraft/chem-core";
import { buildSmilesDocument, depictSmiles } from "./document";

beforeAll(async () => { await depictSmiles("CCO"); });

/** A nitroarene sulfonate with a quaternary ammonium on its benzylic carbon: N+, O-, O- and N+ per unit. */
const unit = "c1cc([N+](=O)[O-])c(S(=O)(=O)[O-])cc1C[N+](C)(C)C";
const smiles = `C${unit.repeat(9)}`;

/**
 * Sign relocation's design goal: at most 1.5x the cost of planning without it. Reported (`console.info`, as each
 * workload's median ratio against it), not asserted; the work counts below are.
 */
const relocationTargetRatio = 1.5;
/** Oval clipping's render cost is checked against its 1.5x target directly; the render batch is long enough, and it
 * runs near 1.0x. */
const ovalAllowedRatio = 1.5;

/**
 * Bounds on sign relocation's work, each about twice what this molecule takes (in brackets, for its whole plan) and
 * far below what the regressions they stand for would take:
 * - `bondsPerSign`: bonds looked at per charged label as its sign's bonds are first read [6.7]; reading every bond
 *   in the molecule instead of those its bond index finds near would be about 180.
 * - `bandsPerPlacement`: bond bands kept clear of per sign placed [6.5]; every bond within reach of any label, not
 *   of this one's places, would be several times more.
 * - `readsPerBand`: a band read against a place and move, per band [3.3]; trying every place and move against every
 *   band, not stopping at the first that clears, would be over 100.
 * - `clipReachesPerPlacement`: label clip shapes measured per sign placed, beyond planning without relocation [2.8];
 *   reading the far label for every bond, or every letter at every place, would be tens.
 * - `placementsPerSign`: signs placed per charged label in a plan [1.0]: placing each again for its neighbours'
 *   ink only where it is blocked; every label again would be 2.
 */
const workBounds = {
  bondsPerSign: 14,
  bandsPerPlacement: 13,
  readsPerBand: 7,
  clipReachesPerPlacement: 6,
  placementsPerSign: 1.25
};
/** What a batch may add on top of the ratio, in ms. */
const floorMs = 0.25;
/** Independent comparisons per workload; each is judged on the median of them. */
const runs = 7;

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1]!;
}

type PlanningWork = ReturnType<typeof atomLabelPlanningWorkForTesting>;

/** The planning work (`atomLabelPlanningWorkForTesting`) one call of `work` does, with sign relocation on or off. */
function countWork(work: () => void, relocation: boolean): PlanningWork {
  const restore = setAtomLabelSignRelocationForTesting(relocation);
  try {
    const before = atomLabelPlanningWorkForTesting();
    work();
    const after = atomLabelPlanningWorkForTesting();
    return Object.fromEntries(Object.entries(after).map(([key, value]) => [key, value - before[key as keyof PlanningWork]])) as PlanningWork;
  } finally {
    restore();
  }
}

/** A test-only switch: sets the feature on or off and returns a function that restores the previous setting. */
type FeatureSwitch = (enabled: boolean) => () => void;

/**
 * Batches of `work` with the feature (`toggle`) off and on, timed by CPU time in adjacent pairs (alternating
 * which goes first), so each pair sees the same load on a shared machine: the median batch of each, and the
 * median of the pairs' ratios. Warmed first (`warmBatches` of each) until both have run long enough for the
 * optimizing compiler, which other test files running alongside can starve.
 */
function compare(toggle: FeatureSwitch, work: () => void, batch: number, warmBatches: number, rounds = 15): { off: number; on: number; ratio: number } {
  const timeBatch = (enabled: boolean) => {
    const restore = toggle(enabled);
    try {
      // This process's own CPU time, in ms: time spent waiting for a core while other files run is not
      // the planner's.
      const start = process.cpuUsage();
      for (let repeat = 0; repeat < batch; repeat++) work();
      const { user, system } = process.cpuUsage(start);
      return (user + system) / 1000;
    } finally {
      restore();
    }
  };
  for (let warm = 0; warm < warmBatches; warm++) {
    timeBatch(false);
    timeBatch(true);
  }
  const off: number[] = [];
  const on: number[] = [];
  for (let round = 0; round < rounds; round++) {
    if (round % 2 === 0) {
      off.push(timeBatch(false));
      on.push(timeBatch(true));
    } else {
      on.push(timeBatch(true));
      off.push(timeBatch(false));
    }
  }
  return { off: median(off), on: median(on), ratio: median(on.map((time, round) => time / off[round]!)) };
}

/** The atom sets the layout search re-plans: each reflectable branch's atoms and their neighbours. */
function searchSubsets(molecule: MoleculeObject): ReadonlySet<string>[] {
  const index = new Map(molecule.atoms.map((atom, position) => [atom.id, position]));
  const bonds = molecule.bonds.map((bond) => ({ from: index.get(bond.fromAtomId)!, to: index.get(bond.toAtomId)! }));
  const neighbours = molecule.atoms.map(() => [] as number[]);
  bonds.forEach(({ from, to }) => { neighbours[from]!.push(to); neighbours[to]!.push(from); });
  return layoutReflectableBranches(molecule.atoms.length, bonds).map((branch) =>
    new Set(branch.atoms.flatMap((atom) => [atom, ...neighbours[atom]!]).map((atom) => molecule.atoms[atom]!.id)));
}

describe("label planning cost with charge signs kept clear, and render cost with oval clipping", () => {
  it("bounds sign relocation's work whole, by subset and through the layout search's boxes, reports its time against 1.5x, and keeps ovals at most 1.5x in the render", async () => {
    const { molecule, document } = await buildSmilesDocument(smiles);
    const page = document.pages[0]!;
    expect(page.objects).toEqual([molecule]);
    const resolution = nativeBondOrderResolution(molecule.atoms, molecule.bonds);
    const heavy = molecule.atoms.filter((atom) => atom.element !== "H");
    const plans = planMoleculeAtomLabels(molecule, resolution);
    const signs = plans.filter((plan) => !plan.labelAnchor && /^[A-Z][a-z]?[+-]$/.test(plan.label));
    expect(heavy.length).toBeGreaterThanOrEqual(150);
    expect(signs.length).toBeGreaterThanOrEqual(20);
    const subsets = searchSubsets(molecule);
    expect(subsets.length).toBeGreaterThanOrEqual(10);
    expect(subsets.some((subset) => signs.some((plan) => subset.has(plan.atom.id)))).toBe(true);
    const everyAtom = new Set(molecule.atoms.map((atom) => atom.id));
    const signsIn = (subset: ReadonlySet<string>) => signs.filter((plan) => subset.has(plan.atom.id)).length;

    const relocation: FeatureSwitch = setAtomLabelSignRelocationForTesting;
    const ovalClipping: FeatureSwitch = setAtomLabelOvalClippingForTesting;
    const workloads = {
      wholeMolecule: { toggle: relocation, batch: 40, signs: signs.length, work: () => { planMoleculeAtomLabels(molecule, resolution); } },
      searchSubsets: { toggle: relocation, batch: 20, signs: subsets.reduce((sum, subset) => sum + signsIn(subset), 0),
        work: () => { for (const subset of subsets) planMoleculeAtomLabels(molecule, resolution, subset); } },
      // One search pass: every label once, then each trial's subset (`cleanupComponentLabelBoxes`).
      searchLabelBoxes: { toggle: relocation, batch: 10, signs: signs.length + subsets.reduce((sum, subset) => sum + signsIn(subset), 0), work: () => {
        moleculeLayoutLabelBoxes(molecule, { resolution, atomIds: everyAtom });
        for (const subset of subsets) moleculeLayoutLabelBoxes(molecule, { resolution, atomIds: subset });
      } },
      // The whole page plan: every label planned, and every bond to a label clipped against its ink, the
      // round glyphs (O, C, S) as ovals or, off, at their boxes. A fresh copy of the molecule each time, as
      // after an edit, since the render keeps a molecule's plan for as long as the object is unchanged.
      renderPage: { toggle: ovalClipping, batch: 4, signs: signs.length, work: () => { planPageSvgRender({ ...page, objects: [{ ...molecule }] }); } }
    };

    // The work, counted. A fresh copy of the molecule's bonds reads every sign's bonds anew, as after an edit; after
    // that each plan reads them from the molecule's index, and a second plan does exactly what the first did.
    const fresh: MoleculeObject = { ...molecule, bonds: molecule.bonds.map((bond) => ({ ...bond })) };
    const freshResolution = nativeBondOrderResolution(fresh.atoms, fresh.bonds);
    const firstPlan = countWork(() => { planMoleculeAtomLabels(fresh, freshResolution); }, true);
    const work = Object.fromEntries(Object.entries(workloads).map(([name, { work: run }]) => {
      const off = countWork(run, false);
      const on = countWork(run, true);
      expect(countWork(run, true), `${name}: the same work again`).toEqual(on);
      return [name, { off, on }];
    })) as Record<keyof typeof workloads, { off: PlanningWork; on: PlanningWork }>;

    // Other test files running alongside can starve one batch or a run of them, so each workload is compared
    // `runs` times and judged on the median ratio: one starved run can neither fail it nor pass it.
    const results: Record<string, { off: number; on: number; ratio: number }[]> = {};
    for (const [name, { toggle, batch, work: run }] of Object.entries(workloads)) {
      results[name] = Array.from({ length: runs }, (_, index) => compare(toggle, run, batch, index === 0 ? 20 : 2));
    }
    const medians = Object.fromEntries(Object.entries(results).map(([name, list]) =>
      [name, { off: median(list.map(({ off }) => off)), on: median(list.map(({ on }) => on)), ratio: median(list.map(({ ratio }) => ratio)) }]));
    console.info(JSON.stringify({
      molecule: { heavyAtoms: heavy.length, labels: plans.length, chargeSigns: signs.length, searchSubsets: subsets.length },
      // The work each workload does in one call, with sign relocation off and on, and a plan of a fresh molecule.
      work: { ...work, firstPlan },
      medianBatchMs: Object.fromEntries(Object.entries(medians).map(([name, { off, on }]) => [name, { off, on }])),
      ratios: Object.fromEntries(Object.entries(results).map(([name, list]) => [name, list.map(({ ratio }) => Number(ratio.toFixed(3)))])),
      // Each workload's median ratio, against its target (sign relocation's 1.5x design goal; the ovals' 1.5x).
      medianRatios: Object.fromEntries(Object.entries(medians).map(([name, { ratio }]) => [name, {
        ratio: Number(ratio.toFixed(3)),
        target: name === "renderPage" ? ovalAllowedRatio : relocationTargetRatio,
        withinTarget: ratio <= (name === "renderPage" ? ovalAllowedRatio : relocationTargetRatio)
      }]))
    }));

    // A fresh molecule's plan reads each charged label's bonds once, through the bond index, and lays out each far
    // label a kept sign reads at most once.
    expect(firstPlan.signBondsExamined).toBeGreaterThan(0);
    expect(firstPlan.signBondsExamined).toBeLessThanOrEqual(workBounds.bondsPerSign * signs.length);
    expect(firstPlan.farLabelLayouts).toBeLessThanOrEqual(signs.length);
    for (const [name, { off, on }] of Object.entries(work)) {
      // Without relocation no sign is placed; with it, none is read anew once the molecule is indexed.
      expect({ signPlacements: off.signPlacements, signBands: off.signBands, signBandReads: off.signBandReads }, name)
        .toEqual({ signPlacements: 0, signBands: 0, signBandReads: 0 });
      expect({ signBondsExamined: on.signBondsExamined, farLabelLayouts: on.farLabelLayouts }, name)
        .toEqual({ signBondsExamined: 0, farLabelLayouts: 0 });
      if (name === "renderPage") continue;
      const { signs: signCount } = workloads[name as keyof typeof workloads];
      expect(on.signPlacements, `${name}: placements`).toBeGreaterThan(0);
      expect(on.signPlacements, `${name}: placements`).toBeLessThanOrEqual(workBounds.placementsPerSign * signCount);
      expect(on.signBands, `${name}: bands`).toBeLessThanOrEqual(workBounds.bandsPerPlacement * on.signPlacements);
      expect(on.signBandReads, `${name}: band reads`).toBeLessThanOrEqual(workBounds.readsPerBand * on.signBands);
      expect(on.clipReaches - off.clipReaches, `${name}: clip reaches`).toBeLessThanOrEqual(workBounds.clipReachesPerPlacement * on.signPlacements);
    }
    // The oval switch changes the drawing (bonds into O and S end elsewhere), so the render timing measures
    // the ovals. Checked after the timings, so these renders do not load the first batches.
    const renderWithOvals = (enabled: boolean) => {
      const restore = ovalClipping(enabled);
      try { return planPageSvgRender({ ...page, objects: [{ ...molecule }] }); } finally { restore(); }
    };
    expect(renderWithOvals(false)).not.toEqual(renderWithOvals(true));
    // Ovals: 1.5x, on the median of the render's comparisons.
    const { off, ratio } = medians.renderPage!;
    expect(ratio, "renderPage").toBeLessThanOrEqual(ovalAllowedRatio + floorMs / off);
  }, 60_000);
});
