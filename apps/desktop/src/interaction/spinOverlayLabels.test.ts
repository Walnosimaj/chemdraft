// The Spin 3D overlay's labels for a frame (`spinOverlayLabelLayouts`, #655 b): each charged label reads the
// bonds near it through one bond index built for the frame, uncharged labels read none, and the result is
// exactly what round 9's overlay computed, which read every bond for every label and ran the neighbour pass
// over every label. The benchmark times the three paths on a ~440-atom peptide; it runs only with
// CHEMDRAFT_SPIN_LABEL_BENCH=1, since its assertion is a timing.

import { describe, expect, it } from "vitest";
import { createEmptyDocument, type MoleculeObject, type NativeDrawingStyle, nativeDrawingStyleFromObjectStyle } from "@chemdraft/chem-core";
import { createSmilesMolecule, pastedStructureDepictionFromMolfile } from "@chemdraft/document-workflow-core";
import {
  atomLabelAnchorOffset, atomLabelBondDirections, atomLabelLayout, atomLabelLayoutsClearOfNeighbourLabels,
  nativeElementFromAtomLabel, nonElementAtomLabelPlacement, planMoleculeAtomLabels,
  recordedLabelBondSide
} from "@chemdraft/layout-engine";
import { depictSmiles2D } from "@chemdraft/ocl-adapter";
import { type Quaternion, quatFromAxisAngle, quatMultiply, quatNormalize } from "./rotation3d";
import { overlayScale, projectSpin, type SpinProjection } from "./spinOverlay";
import { type SpinOverlayLabelSource, spinOverlayLabelLayouts } from "./spinOverlayLabels";

const triad = "N[C@@H](CO)C(=O)N[C@@H](CCCCN)C(=O)N[C@@H](CC(=O)O)C(=O)";
const peptideSmiles = `${triad.repeat(19)}O`;
// The same peptide with charged side chains and termini: every lysine an ammonium, every aspartate a carboxylate.
const chargedTriad = "N[C@@H](CO)C(=O)N[C@@H](CCCC[NH3+])C(=O)N[C@@H](CC(=O)[O-])C(=O)";
const chargedPeptideSmiles = `[NH3+]${chargedTriad.slice(1)}${chargedTriad.repeat(18)}[O-]`;
const nitrobenzeneSmiles = "c1ccc(cc1)[N+](=O)[O-]";

interface Session extends SpinOverlayLabelSource {
  coords3d: Float64Array;
  placement: { centerX: number; centerY: number; scale: number };
  drawingStyle: NativeDrawingStyle;
}

/** The molecule pasted from SMILES, and a spin session over it as `spinPlacementFor` opens one. Its 3D coordinates
 * are the drawing's lifted off the page by a deterministic ripple: enough depth for turns to change the picture. */
function session(smiles: string): Session {
  const molecule: MoleculeObject = createSmilesMolecule(createEmptyDocument(), { x: 300, y: 300 },
    pastedStructureDepictionFromMolfile(depictSmiles2D(smiles).molfile), smiles);
  const atomIndex = new Map(molecule.atoms.map((atom, index) => [atom.id, index] as const));
  const bondPairs: [number, number][] = molecule.bonds.flatMap((bond) => {
    const from = atomIndex.get(bond.fromAtomId);
    const to = atomIndex.get(bond.toAtomId);
    return from === undefined || to === undefined ? [] : [[from, to] as [number, number]];
  });
  const plans = new Map(planMoleculeAtomLabels(molecule).map((plan) => [plan.atom.id, plan]));
  const coords3d = new Float64Array(molecule.atoms.length * 3);
  molecule.atoms.forEach((atom, index) => {
    coords3d[index * 3] = atom.x / 20;
    coords3d[index * 3 + 1] = -atom.y / 20;
    coords3d[index * 3 + 2] = Math.sin(index * 0.7) * 0.8;
  });
  const points = molecule.atoms.map((atom) => ({ x: atom.x, y: atom.y }));
  const centerX = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const centerY = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  return {
    sourceMolecule: molecule,
    bondPairs,
    atomLabels: molecule.atoms.map((atom) => plans.get(atom.id)?.label),
    atomLabelStyles: molecule.atoms.map((atom) => plans.get(atom.id)?.drawingStyle),
    atoms: molecule.atoms,
    coords3d,
    placement: { centerX, centerY, scale: overlayScale(points, coords3d, bondPairs) },
    drawingStyle: nativeDrawingStyleFromObjectStyle(molecule.style)
  };
}

/** A paced drag: `count` frames, each turned a little further about a tilted axis. */
function frames(count: number): Quaternion[] {
  const step = quatFromAxisAngle([0.3, 1, 0.2], 0.09);
  const quats: Quaternion[] = [quatNormalize(quatFromAxisAngle([1, 0, 0], 0.25))];
  while (quats.length < count) quats.push(quatNormalize(quatMultiply(step, quats[quats.length - 1]!)));
  return quats;
}

/** Round 9's overlay labels, as `Spin3dOverlayView` computed them: every bond read for every label, then the
 * neighbour pass over every label. */
function round9Labels(state: Session, projection: SpinProjection) {
  const projectedByIndex = new Map(projection.atoms.map((atom) => [atom.index, atom]));
  const projectedAtomById = new Map(state.atoms.flatMap((source, index) => {
    const projected = projectedByIndex.get(index);
    return projected ? [[source.id, { x: projected.sx, y: projected.sy }] as const] : [];
  }));
  const heavyNeighbourIndices: number[][] = state.atoms.map(() => []);
  state.bondPairs.forEach(([from, to]) => {
    if (nativeElementFromAtomLabel(state.atoms[to]?.element ?? "") !== "H") heavyNeighbourIndices[from]?.push(to);
    if (nativeElementFromAtomLabel(state.atoms[from]?.element ?? "") !== "H") heavyNeighbourIndices[to]?.push(from);
  });
  const laidOut = projection.atoms.flatMap((atom) => {
    const drawnLabel = state.atomLabels[atom.index];
    if (!drawnLabel) return [];
    const labelStyle = state.atomLabelStyles[atom.index] ?? state.drawingStyle;
    const groupAtom = state.atoms[atom.index];
    const placement = groupAtom
      ? nonElementAtomLabelPlacement(
          { ...groupAtom, x: atom.sx, y: atom.sy },
          (heavyNeighbourIndices[atom.index] ?? []).flatMap((index) => {
            const neighbour = projectedByIndex.get(index);
            return neighbour ? [{ x: neighbour.sx, y: neighbour.sy }] : [];
          }),
          labelStyle,
          recordedLabelBondSide(groupAtom, heavyNeighbourIndices[atom.index]?.map((index) => state.atoms[index]?.id).filter((id): id is string => id !== undefined) ?? [])
        )
      : undefined;
    const label = placement?.label ?? drawnLabel;
    const bondDirections = groupAtom
      ? atomLabelBondDirections({ id: groupAtom.id, x: atom.sx, y: atom.sy, labelOffset: groupAtom.labelOffset },
        state.sourceMolecule.bonds, projectedAtomById, labelStyle, { molecule: state.sourceMolecule })
      : undefined;
    const layout = atomLabelLayout(label, labelStyle, placement?.anchor, bondDirections);
    const anchorOffset = groupAtom ? atomLabelAnchorOffset(groupAtom, label, labelStyle, layout) : { x: 0, y: 0 };
    return [{ atom, label, labelStyle, labelAnchor: placement?.anchor, bondDirections, layout, anchorOffset }];
  });
  const clear = atomLabelLayoutsClearOfNeighbourLabels(laidOut.map((entry) => ({
    anchor: { x: entry.atom.sx + entry.anchorOffset.x, y: entry.atom.sy + entry.anchorOffset.y },
    label: entry.label,
    drawingStyle: entry.labelStyle,
    labelAnchor: entry.labelAnchor,
    bondDirections: entry.bondDirections,
    layout: entry.layout
  })));
  return laidOut.map((entry, index) => ({ ...entry, layout: clear[index]! }));
}

/** Before J2b: each label laid out with no bonds read and no neighbour pass. */
function oldStyleLabels(state: Session, projection: SpinProjection) {
  const projectedByIndex = new Map(projection.atoms.map((atom) => [atom.index, atom]));
  const heavyNeighbourIndices: number[][] = state.atoms.map(() => []);
  state.bondPairs.forEach(([from, to]) => {
    if (nativeElementFromAtomLabel(state.atoms[to]?.element ?? "") !== "H") heavyNeighbourIndices[from]?.push(to);
    if (nativeElementFromAtomLabel(state.atoms[from]?.element ?? "") !== "H") heavyNeighbourIndices[to]?.push(from);
  });
  return projection.atoms.flatMap((atom) => {
    const drawnLabel = state.atomLabels[atom.index];
    if (!drawnLabel) return [];
    const labelStyle = state.atomLabelStyles[atom.index] ?? state.drawingStyle;
    const groupAtom = state.atoms[atom.index];
    const placement = groupAtom
      ? nonElementAtomLabelPlacement(
          { ...groupAtom, x: atom.sx, y: atom.sy },
          (heavyNeighbourIndices[atom.index] ?? []).flatMap((index) => {
            const neighbour = projectedByIndex.get(index);
            return neighbour ? [{ x: neighbour.sx, y: neighbour.sy }] : [];
          }),
          labelStyle,
          recordedLabelBondSide(groupAtom, heavyNeighbourIndices[atom.index]?.map((index) => state.atoms[index]?.id).filter((id): id is string => id !== undefined) ?? [])
        )
      : undefined;
    const label = placement?.label ?? drawnLabel;
    const layout = atomLabelLayout(label, labelStyle, placement?.anchor);
    const anchorOffset = groupAtom ? atomLabelAnchorOffset(groupAtom, label, labelStyle, layout) : { x: 0, y: 0 };
    return [{ atom, label, layout, anchorOffset }];
  });
}

/** What a frame paints of each label: where it is, its text, and its layout (runs, sign place, boxes). */
const painted = (labels: readonly { atom: { index: number; sx: number; sy: number }; label: string; anchorOffset: unknown; layout: unknown }[]) =>
  labels.map(({ atom, label, anchorOffset, layout }) => ({ index: atom.index, sx: atom.sx, sy: atom.sy, label, anchorOffset, layout }));

describe("Spin 3D overlay labels", () => {
  it.each([
    { name: "charged nitrobenzene", smiles: nitrobenzeneSmiles },
    { name: "the benchmark peptide", smiles: peptideSmiles },
    { name: "the charged peptide", smiles: chargedPeptideSmiles }
  ])("lay out every frame exactly as round 9's overlay did: $name", ({ smiles }) => {
    const state = session(smiles);
    let signLabels = 0;
    for (const quat of frames(24)) {
      const projection = projectSpin(state.coords3d, state.bondPairs, quat, state.placement);
      const labels = spinOverlayLabelLayouts(state, projection, state.drawingStyle);
      expect(painted(labels)).toEqual(painted(round9Labels(state, projection)));
      // Only a charged label reads bonds, and it reads the same ones round 9 found by reading every bond.
      const round9 = round9Labels(state, projection);
      labels.forEach((entry, index) => {
        if (entry.bondDirections) {
          signLabels++;
          expect(entry.bondDirections).toEqual(round9[index]!.bondDirections);
        } else {
          expect(entry.label).not.toMatch(/[+\-−]$/u);
        }
      });
    }
    if (smiles !== peptideSmiles) expect(signLabels).toBeGreaterThan(0);
  });

  it("moves a nitro group's signs off its bonds in some frame, so the equality above compares moved signs", () => {
    const state = session(nitrobenzeneSmiles);
    const moved = frames(24).some((quat) => {
      const projection = projectSpin(state.coords3d, state.bondPairs, quat, state.placement);
      return spinOverlayLabelLayouts(state, projection, state.drawingStyle).some((entry) => {
        const ordinary = atomLabelLayout(entry.label, entry.labelStyle, entry.labelAnchor);
        return JSON.stringify(ordinary.runs) !== JSON.stringify(entry.layout.runs);
      });
    });
    expect(moved).toBe(true);
  });
});

const bench = process.env.CHEMDRAFT_SPIN_LABEL_BENCH === "1";

describe.skipIf(!bench)("Spin 3D overlay label cost per frame (CHEMDRAFT_SPIN_LABEL_BENCH=1)", () => {
  const median = (values: number[]) => {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = sorted.length >> 1;
    return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  };
  /** Median ms per frame over `count` frames, after warming up on the same frames. */
  const time = (state: Session, run: (projection: SpinProjection) => unknown, count = 31) => {
    const projections = frames(count).map((quat) => projectSpin(state.coords3d, state.bondPairs, quat, state.placement));
    for (let pass = 0; pass < 3; pass++) for (const projection of projections) run(projection);
    const samples: number[] = [];
    for (let pass = 0; pass < 3; pass++) {
      for (const projection of projections) {
        const start = performance.now();
        run(projection);
        samples.push(performance.now() - start);
      }
    }
    return median(samples);
  };

  it.each([
    { name: "peptide", smiles: peptideSmiles },
    { name: "charged peptide", smiles: chargedPeptideSmiles }
  ])("cuts J2b's added cost over the old-style path by at least 60 percent: $name", ({ name, smiles }) => {
    const state = session(smiles);
    const labelled = state.atomLabels.filter(Boolean).length;
    const old = time(state, (projection) => oldStyleLabels(state, projection));
    const round9 = time(state, (projection) => round9Labels(state, projection));
    const current = time(state, (projection) => spinOverlayLabelLayouts(state, projection, state.drawingStyle));
    const cut = 1 - (current - old) / (round9 - old);
    console.log(`[spin-label-bench] ${name}: ${state.atoms.length} atoms, ${labelled} labels; ms/frame (median of 93): `
      + `old-style ${old.toFixed(3)}, round 9 ${round9.toFixed(3)}, new ${current.toFixed(3)}; `
      + `J2b added cost cut ${(cut * 100).toFixed(1)}%`);
    expect(cut).toBeGreaterThanOrEqual(0.6);
  }, 120_000);
});
