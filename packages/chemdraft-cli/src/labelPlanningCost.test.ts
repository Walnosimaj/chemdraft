// What keeping charge signs clear of bonds and of other labels costs label planning, on a large, heavily
// charged molecule: the whole drawing's plan, the subsets the layout search re-plans for each trial
// reflection and the label boxes it reads for them, each measured against the same code with sign
// relocation off (as the labels were planned before it). And what clipping bonds at the labels' round
// glyphs as ovals (`bandReachIntoEllipse`) costs the page render, measured against the same render with
// oval clipping off (every run clipped at its ink box). Interleaved in one run so both see the same machine.

import { beforeAll, describe, expect, it } from "vitest";
import {
  layoutReflectableBranches,
  moleculeLayoutLabelBoxes,
  nativeBondOrderResolution,
  planMoleculeAtomLabels,
  planPageSvgRender
} from "@chemdraft/layout-engine";
import { setAtomLabelOvalClippingForTesting, setAtomLabelSignRelocationForTesting } from "@chemdraft/layout-engine/testing";
import type { MoleculeObject } from "@chemdraft/chem-core";
import { buildSmilesDocument, depictSmiles } from "./document";

beforeAll(async () => { await depictSmiles("CCO"); });

/** A nitroarene sulfonate with a quaternary ammonium on its benzylic carbon: N+, O-, O- and N+ per unit. */
const unit = "c1cc([N+](=O)[O-])c(S(=O)(=O)[O-])cc1C[N+](C)(C)C";
const smiles = `C${unit.repeat(9)}`;

/**
 * Sign relocation's design goal: at most 1.5x the cost of planning without it. That target is reported
 * (`console.info`, as each workload's median ratio against it), not asserted: on a loaded CI machine the
 * ratio of two short batches is noisy, so the assertion is a 2.0x guard on the median of `runs` comparisons,
 * which catches a real regression without failing on noise.
 */
const relocationTargetRatio = 1.5;
const relocationGuardRatio = 2.0;
/** Oval clipping's render cost is checked against its 1.5x target directly; the render batch is long enough. */
const ovalAllowedRatio = 1.5;
/** What a batch may add on top of the ratio, in ms. */
const floorMs = 0.25;
/** Independent comparisons per workload; each is judged on the median of them. */
const runs = 7;

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1]!;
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
  it("reports sign relocation against 1.5x (guards it at 2.0x) whole, by subset and through the layout search's boxes; ovals at most 1.5x in the render", async () => {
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

    const relocation: FeatureSwitch = setAtomLabelSignRelocationForTesting;
    const ovalClipping: FeatureSwitch = setAtomLabelOvalClippingForTesting;
    const workloads = {
      wholeMolecule: { toggle: relocation, batch: 40, work: () => { planMoleculeAtomLabels(molecule, resolution); } },
      searchSubsets: { toggle: relocation, batch: 20, work: () => { for (const subset of subsets) planMoleculeAtomLabels(molecule, resolution, subset); } },
      // One search pass: every label once, then each trial's subset (`cleanupComponentLabelBoxes`).
      searchLabelBoxes: { toggle: relocation, batch: 10, work: () => {
        moleculeLayoutLabelBoxes(molecule, { resolution, atomIds: everyAtom });
        for (const subset of subsets) moleculeLayoutLabelBoxes(molecule, { resolution, atomIds: subset });
      } },
      // The whole page plan: every label planned, and every bond to a label clipped against its ink, the
      // round glyphs (O, C, S) as ovals or, off, at their boxes. A fresh copy of the molecule each time, as
      // after an edit, since the render keeps a molecule's plan for as long as the object is unchanged.
      renderPage: { toggle: ovalClipping, batch: 4, work: () => { planPageSvgRender({ ...page, objects: [{ ...molecule }] }); } }
    };
    const allowedRatio: Record<keyof typeof workloads, number> = {
      wholeMolecule: relocationGuardRatio, searchSubsets: relocationGuardRatio, searchLabelBoxes: relocationGuardRatio,
      renderPage: ovalAllowedRatio
    };
    // Other test files running alongside can starve one batch or a run of them, so each workload is compared
    // `runs` times and judged on the median ratio: one starved run can neither fail it nor pass it.
    const results: Record<string, { off: number; on: number; ratio: number }[]> = {};
    for (const [name, { toggle, batch, work }] of Object.entries(workloads)) {
      results[name] = Array.from({ length: runs }, (_, run) => compare(toggle, work, batch, run === 0 ? 20 : 2));
    }
    const medians = Object.fromEntries(Object.entries(results).map(([name, list]) =>
      [name, { off: median(list.map(({ off }) => off)), on: median(list.map(({ on }) => on)), ratio: median(list.map(({ ratio }) => ratio)) }]));
    console.info(JSON.stringify({
      molecule: { heavyAtoms: heavy.length, labels: plans.length, chargeSigns: signs.length, searchSubsets: subsets.length },
      medianBatchMs: Object.fromEntries(Object.entries(medians).map(([name, { off, on }]) => [name, { off, on }])),
      ratios: Object.fromEntries(Object.entries(results).map(([name, list]) => [name, list.map(({ ratio }) => Number(ratio.toFixed(3)))])),
      // Each workload's median ratio, against its target (sign relocation's 1.5x design goal; the ovals' 1.5x).
      medianRatios: Object.fromEntries(Object.entries(medians).map(([name, { ratio }]) => [name, {
        ratio: Number(ratio.toFixed(3)),
        target: name === "renderPage" ? ovalAllowedRatio : relocationTargetRatio,
        withinTarget: ratio <= (name === "renderPage" ? ovalAllowedRatio : relocationTargetRatio)
      }]))
    }));
    // The oval switch changes the drawing (bonds into O and S end elsewhere), so the render timing measures
    // the ovals. Checked after the timings, so these renders do not load the first batches.
    const renderWithOvals = (enabled: boolean) => {
      const restore = ovalClipping(enabled);
      try { return planPageSvgRender({ ...page, objects: [{ ...molecule }] }); } finally { restore(); }
    };
    expect(renderWithOvals(false)).not.toEqual(renderWithOvals(true));
    // Sign relocation: the 2.0x CI guard (its 1.5x target is reported above). Ovals: 1.5x.
    for (const [name, { off, ratio }] of Object.entries(medians)) {
      expect(ratio, name).toBeLessThanOrEqual(allowedRatio[name as keyof typeof workloads] + floorMs / off);
    }
  }, 60_000);
});
