// What keeping charge signs clear of bonds and of other labels costs label planning, on a large, heavily
// charged molecule: the whole drawing's plan, the subsets the layout search re-plans for each trial
// reflection, the label boxes it reads for them, and the page render, which clips every bond against its
// labels' round glyphs as ovals (`bandReachIntoEllipse`). Measured against the same code with sign
// relocation off (as the labels were planned before it), interleaved in one run so both see the same machine.

import { beforeAll, describe, expect, it } from "vitest";
import {
  layoutReflectableBranches,
  moleculeLayoutLabelBoxes,
  nativeBondOrderResolution,
  planMoleculeAtomLabels,
  planPageSvgRender
} from "@chemdraft/layout-engine";
import { setAtomLabelSignRelocationForTesting } from "@chemdraft/layout-engine/testing";
import type { MoleculeObject } from "@chemdraft/chem-core";
import { buildSmilesDocument, depictSmiles } from "./document";

beforeAll(async () => { await depictSmiles("CCO"); });

/** A nitroarene sulfonate with a quaternary ammonium on its benzylic carbon: N+, O-, O- and N+ per unit. */
const unit = "c1cc([N+](=O)[O-])c(S(=O)(=O)[O-])cc1C[N+](C)(C)C";
const smiles = `C${unit.repeat(9)}`;

/** The ratio the new code may cost over the baseline, and what a batch may add on top of it, in ms. */
const allowedRatio = 1.5;
const floorMs = 0.25;
/** Independent comparisons per workload; each passes on the median of them. */
const runs = 5;

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1]!;
}

/**
 * Batches of `work` with relocation off and on, timed by CPU time in adjacent pairs (alternating which goes
 * first), so each pair sees the same load on a shared machine: the median batch of each, and the median of the pairs'
 * ratios. Warmed first (`warmBatches` of each) until both have run long enough for the optimizing compiler,
 * which other test files running alongside can starve.
 */
function compare(work: () => void, batch: number, warmBatches: number, rounds = 15): { off: number; on: number; ratio: number } {
  const timeBatch = (relocation: boolean) => {
    const restore = setAtomLabelSignRelocationForTesting(relocation);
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

describe("label planning cost with charge signs kept clear", () => {
  it("costs at most 1.5x the planning without them, whole, by subset, through the layout search's boxes and in the render", async () => {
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

    const workloads = {
      wholeMolecule: { batch: 40, work: () => { planMoleculeAtomLabels(molecule, resolution); } },
      searchSubsets: { batch: 20, work: () => { for (const subset of subsets) planMoleculeAtomLabels(molecule, resolution, subset); } },
      // One search pass: every label once, then each trial's subset (`cleanupComponentLabelBoxes`).
      searchLabelBoxes: { batch: 10, work: () => {
        moleculeLayoutLabelBoxes(molecule, { resolution, atomIds: everyAtom });
        for (const subset of subsets) moleculeLayoutLabelBoxes(molecule, { resolution, atomIds: subset });
      } },
      // The whole page plan: every label planned, and every bond to a label clipped against its ink, the
      // round glyphs (O, C, S) as ovals. A fresh copy of the molecule each time, as after an edit, since the
      // render keeps a molecule's plan for as long as the object is unchanged.
      renderPage: { batch: 4, work: () => { planPageSvgRender({ ...page, objects: [{ ...molecule }] }); } }
    };
    // Other test files running alongside can starve one batch or a run of them, so each workload is compared
    // `runs` times and judged on the median ratio: one starved run can neither fail it nor pass it.
    const results: Record<string, { off: number; on: number; ratio: number }[]> = {};
    for (const [name, { batch, work }] of Object.entries(workloads)) {
      results[name] = Array.from({ length: runs }, (_, run) => compare(work, batch, run === 0 ? 20 : 2));
    }
    const medians = Object.fromEntries(Object.entries(results).map(([name, list]) =>
      [name, { off: median(list.map(({ off }) => off)), on: median(list.map(({ on }) => on)), ratio: median(list.map(({ ratio }) => ratio)) }]));
    console.info(JSON.stringify({
      molecule: { heavyAtoms: heavy.length, labels: plans.length, chargeSigns: signs.length, searchSubsets: subsets.length },
      medianBatchMs: Object.fromEntries(Object.entries(medians).map(([name, { off, on }]) => [name, { off, on }])),
      ratios: Object.fromEntries(Object.entries(results).map(([name, list]) => [name, list.map(({ ratio }) => Number(ratio.toFixed(3)))]))
    }));
    for (const { off, ratio } of Object.values(medians)) {
      expect(ratio).toBeLessThanOrEqual(allowedRatio + floorMs / off);
    }
  }, 60_000);
});
