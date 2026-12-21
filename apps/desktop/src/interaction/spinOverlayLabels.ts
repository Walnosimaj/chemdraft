import type { MoleculeAtom, MoleculeObject, NativeDrawingStyle } from "@chemdraft/chem-core";
import {
  type AtomLabelAnchor, type AtomLabelBondDirection, type AtomLabelBondIndex, type AtomLabelLayout,
  atomLabelAnchorOffset, atomLabelBondDirections, atomLabelBondIndex, atomLabelLayout, atomLabelLayoutsClearOfNeighbourLabels,
  atomLabelReadsBondDirections, nativeElementFromAtomLabel, nonElementAtomLabelPlacement, recordedLabelBondSide
} from "@chemdraft/layout-engine";
import type { SpinAtom, SpinProjection } from "./spinOverlay";

/** What the Spin 3D overlay's labels read of its session (`Spin3dState`). */
export interface SpinOverlayLabelSource {
  sourceMolecule: MoleculeObject;
  bondPairs: readonly (readonly [number, number])[];
  /** Per atom: the exact label the 2D drawing shows (undefined = unlabeled carbon). */
  atomLabels: readonly (string | undefined)[];
  /** Per atom: resolved label drawing style. */
  atomLabelStyles: readonly (NativeDrawingStyle | undefined)[];
  /** The source 2D atoms, in projection order. */
  atoms: readonly MoleculeAtom[];
}

/** One label as the overlay paints it for a frame. */
export interface SpinOverlayLabel {
  atom: SpinAtom;
  label: string;
  labelStyle: NativeDrawingStyle;
  labelAnchor?: AtomLabelAnchor;
  /** The bonds its charge sign keeps clear of; only a charged label reads them (`atomLabelReadsBondDirections`). */
  bondDirections?: readonly AtomLabelBondDirection[];
  anchorOffset: { x: number; y: number };
  /** Its layout, a charge sign kept clear of its bonds and of the other labels' ink. */
  layout: AtomLabelLayout;
}

/**
 * The overlay's labels for one frame, in projection order. A group label ("OMe") is drawn the way round its
 * bond reads, with the atom it bonds to on the atom, as the flat drawing does (`nonElementAtomLabelPlacement`):
 * its bonds turn as the molecule spins, so it is placed from the projected heavy neighbours each frame.
 *
 * A charged element's sign keeps clear of the projected bonds (`atomLabelBondDirections`) and of the other
 * labels' ink (`atomLabelLayoutsClearOfNeighbourLabels`), as the page plan (`planMoleculeAtomLabels`) places it
 * in the drawing the overlay flattens to. Its bonds are read through one bond index built for the frame from the
 * projected atoms (`atomLabelBondIndex`), the way the page plan reads them through the molecule's, so each label
 * reads only the bonds near it. Every other label lays out the same without bonds, so reads none, and the
 * neighbour pass runs only when a label has a sign to place.
 */
export function spinOverlayLabelLayouts(
  state: SpinOverlayLabelSource,
  projection: Pick<SpinProjection, "atoms">,
  drawingStyle: NativeDrawingStyle
): SpinOverlayLabel[] {
  const projectedByIndex = new Map(projection.atoms.map((atom) => [atom.index, atom]));
  const heavyNeighbourIndices: number[][] = state.atoms.map(() => []);
  state.bondPairs.forEach(([from, to]) => {
    if (nativeElementFromAtomLabel(state.atoms[to]?.element ?? "") !== "H") heavyNeighbourIndices[from]?.push(to);
    if (nativeElementFromAtomLabel(state.atoms[from]?.element ?? "") !== "H") heavyNeighbourIndices[to]?.push(from);
  });
  // Where each atom is drawn, by id, and where the bonds lie there: built on the first charged label.
  let projectedAtomById: Map<string, { x: number; y: number }> | undefined;
  let bondIndex: AtomLabelBondIndex | undefined;
  const bondReads = () => {
    projectedAtomById ??= new Map(state.atoms.flatMap((source, index) => {
      const projected = projectedByIndex.get(index);
      return projected ? [[source.id, { x: projected.sx, y: projected.sy }] as const] : [];
    }));
    bondIndex ??= atomLabelBondIndex(state.sourceMolecule.bonds, projectedAtomById, drawingStyle);
    return { atomById: projectedAtomById, bondIndex };
  };
  let signs = false;
  const labels = projection.atoms.flatMap((atom): SpinOverlayLabel[] => {
    const drawnLabel = state.atomLabels[atom.index];
    if (!drawnLabel) return [];
    const labelStyle = state.atomLabelStyles[atom.index] ?? drawingStyle;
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
    // Read as the page reads them: from the atom, which a label drawn off it (`labelOffset`) is not on, each
    // bond at its own style, and every bond passing near the label as well as the atom's own.
    let bondDirections: AtomLabelBondDirection[] | undefined;
    if (groupAtom && atomLabelReadsBondDirections(label)) {
      const { atomById, bondIndex: index } = bondReads();
      bondDirections = atomLabelBondDirections({ id: groupAtom.id, x: atom.sx, y: atom.sy, labelOffset: groupAtom.labelOffset },
        state.sourceMolecule.bonds, atomById, labelStyle, { molecule: state.sourceMolecule, bondIndex: index });
      signs = true;
    }
    const layout = atomLabelLayout(label, labelStyle, placement?.anchor, bondDirections);
    const anchorOffset = groupAtom ? atomLabelAnchorOffset(groupAtom, label, labelStyle, layout) : { x: 0, y: 0 };
    return [{
      atom, label, labelStyle, ...(placement?.anchor ? { labelAnchor: placement.anchor } : {}),
      ...(bondDirections ? { bondDirections } : {}), anchorOffset, layout
    }];
  });
  if (!signs) return labels;
  const clearLayouts = atomLabelLayoutsClearOfNeighbourLabels(labels.map((entry) => ({
    anchor: { x: entry.atom.sx + entry.anchorOffset.x, y: entry.atom.sy + entry.anchorOffset.y },
    label: entry.label,
    drawingStyle: entry.labelStyle,
    labelAnchor: entry.labelAnchor,
    bondDirections: entry.bondDirections,
    layout: entry.layout
  })));
  return labels.map((entry, index) => clearLayouts[index] === entry.layout ? entry : { ...entry, layout: clearLayouts[index]! });
}
