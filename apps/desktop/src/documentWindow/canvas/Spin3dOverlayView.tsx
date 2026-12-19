import { carriedElectronMarkSvgTransform } from "@chemdraft/layout-engine";
import { useCanvasHandwritingFont } from "../../canvasHandwritingFont";
import { type PointerEvent, useMemo } from "react";
import type { MoleculeAtom, MoleculeObject, NativeDrawingStyle } from "@chemdraft/chem-core";
import {
  type PageSvgElementFragment, atomLabelAnchorOffset, atomLabelBondDirections, atomLabelHaloWidthPx, atomLabelLayout,
  atomLabelLayoutsClearOfNeighbourLabels, atomLabelRunFontSize,
  averageDefinedDepthWeights, depthCuedLabelColor, depthCuedLabelScale, nativeElementFromAtomLabel, nonElementAtomLabelPlacement,
  recordedLabelBondSide
} from "@chemdraft/layout-engine";
import type { CarriedElectronMarkPlacement, Spin3dEngineProvenance } from "../../documentWorkflow";
import { type Quaternion, quatToViewMatrix } from "../../interaction/rotation3d";
import { type ScreenPlacement, bondDepthWeights, projectSpin, spinJoinedBondFragments } from "../../interaction/spinOverlay";
import type { SpinFragmentArrangement } from "../../interaction/spinFragmentPlacement";
import type { Spin3dStereoReference } from "../../interaction/spin3dStereo";
import { renderStaticPageSvgFragment } from "./pageSvgFragments";

// A non-interactive ghost of the ring a template click will place, drawn from the SAME plan the
// click commits (so what you see is exactly what lands). Only the parts NEW to this placement are
// drawn — a full hexagon for a standalone insert, the open arc that shares the targeted edge for a
// fusion, the arc hanging off the shared atom for a spiro, and just the missing edges for a
// closure. The ghost only turns red (data-ghost-invalid) when the placement would actually make
// one of the atoms it touches invalid — the same predicate that paints the red "!" — so valid
// spiro rings (cyclohexane/cyclopentane, degree-4 sp3) stay neutral and only genuinely bad
// products (e.g. a spiro carbon shared by two aromatic rings) warn.
export interface Spin3dState {
  sourceMolecule: MoleculeObject;
  stereoReference?: Spin3dStereoReference;
  objectId: string;
  quat: Quaternion;
  coords3d: Float64Array;
  /** A validated cursor pin for painting only. Flatten uses the last solver geometry. */
  previewCoords3d?: Float64Array;
  bondPairs: [number, number][];
  /** Per atom: the exact label the 2D drawing shows (undefined = unlabeled carbon). */
  atomLabels: (string | undefined)[];
  /** Per atom: resolved label drawing style, including sparse atom-specific overrides. */
  atomLabelStyles: (NativeDrawingStyle | undefined)[];
  /** The source 2D atoms (same order as atomLabels/projection) — used for label-offset
   *  aware bond-end trimming, matching the committed 2D drawing. */
  atoms: readonly MoleculeAtom[];
  placement: ScreenPlacement;
  fragmentArrangement?: SpinFragmentArrangement;
  /** The molecule's selection box (page coords): drag inside to rotate, click outside to flatten. */
  selectionBox: { x: number; y: number; width: number; height: number };
  dragging: boolean;
  lastClient?: { x: number; y: number };
  /** Engine provenance recorded into the persisted 3D model on flatten (best-effort). */
  engine?: Spin3dEngineProvenance;
}

/**
 * Transient 3D spin overlay (Phase 4). A full-page SVG that dims the canvas, paints
 * the spun conformer in painter's order (far → near), and owns its own pointer
 * drag — so it needs no changes to the existing page/object pointer handlers. It
 * never mutates the document; the flatten-on-release commit is Phase 5.
 */
export interface SpinCarriedMark {
  markId: string;
  /** The mark's page paint, drawn where it stands now; the overlay moves it to its placement. */
  fragments: readonly PageSvgElementFragment[];
  /** The mark is selected: the overlay draws its selection box around it where it is painted. */
  selected: boolean;
}

export function SpinOverlay({
  state,
  carriedMarks = [],
  placeCarriedMarks,
  pageWidth,
  pageHeight,
  drawingStyle,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel
}: {
  state: Spin3dState;
  /** Charge/radical marks that follow their atoms through the spin. */
  carriedMarks?: readonly SpinCarriedMark[];
  /** Where the carried marks go for the projected atoms: `spinOverlayCarriedMarkPlacements`, as flatten commits them. */
  placeCarriedMarks?: (atoms: MoleculeAtom[]) => ReadonlyMap<string, CarriedElectronMarkPlacement>;
  pageWidth: number;
  pageHeight: number;
  /** The molecule's own 2D drawing style — the overlay renders with the SAME colors,
   *  stroke widths, label fonts and multi-bond geometry as the drawing it replaces,
   *  so spinning never reads as a different engine taking over. */
  drawingStyle: NativeDrawingStyle;
  onPointerDown: (event: PointerEvent<SVGSVGElement>) => void;
  onPointerMove: (event: PointerEvent<SVGSVGElement>) => void;
  onPointerUp: (event: PointerEvent<SVGSVGElement>) => void;
  onPointerCancel: (event: PointerEvent<SVGSVGElement>) => void;
}) {
  const fonts = useCanvasHandwritingFont(useMemo(() => ({
    drawingStyle, atomLabelStyles: state.atomLabelStyles, sourceMolecule: state.sourceMolecule
  }), [drawingStyle, state.atomLabelStyles, state.sourceMolecule]));
  drawingStyle = fonts.drawingStyle;
  state = { ...state, atomLabelStyles: fonts.atomLabelStyles, sourceMolecule: fonts.sourceMolecule };
  const paintedCoords = state.previewCoords3d ?? state.coords3d;
  const projection = projectSpin(paintedCoords, state.bondPairs, state.quat, state.placement);
  // Depth-cue weights computed with the EXACT recipe flattenSpunMolecule commits, so the
  // live overlay's stroke weighting is identical to the flattened result (no snap on
  // release). `undefined` = near-planar view ⇒ no depth cue, same as the commit.
  const depthWeights = bondDepthWeights(paintedCoords, state.bondPairs, quatToViewMatrix(state.quat));
  // Per-labeled-atom depth weight, derived from the incident bonds' weights exactly as the
  // committed 2D render does (packages/layout-engine averageDefinedDepthWeights over the SAME
  // per-bond weights), so label depth-cueing matches on flatten — no re-shade on release.
  const atomIncidentWeights: (number | undefined)[][] = projection.atoms.map(() => []);
  state.bondPairs.forEach(([from, to], bondIndex) => {
    const weight = depthWeights[bondIndex];
    atomIncidentWeights[from]?.push(weight);
    atomIncidentWeights[to]?.push(weight);
  });
  // Labeled atoms painted far → near so a nearer heteroatom's glyph sits over a farther one where
  // the projection stacks them; a set background's halo shares this order. Each label resolves its
  // per-atom Inspector style (font, color, set background and its halo width, anchor placement)
  // exactly as the committed 2D render does, so styled labels look identical live and on flatten.
  // A group label ("OMe") is drawn the way round its bond reads, with the atom it bonds to on the
  // atom, as the flat drawing does (layout-engine's nonElementAtomLabelPlacement). Its bonds turn as
  // the molecule spins, so it is placed from the projected heavy neighbours each frame.
  const projectedByIndex = new Map(projection.atoms.map((atom) => [atom.index, atom]));
  const carriedMarkPlacements = carriedMarks.length > 0 ? placeCarriedMarks?.(state.atoms.map((atom, index) => {
    const projected = projectedByIndex.get(index);
    return projected ? { ...atom, x: projected.sx, y: projected.sy } : atom;
  })) : undefined;
  // Where each atom is drawn, by id: a charged element's sign keeps clear of the projected bonds
  // (`atomLabelBondDirections`), as the drawing the overlay flattens to places it.
  const projectedAtomById = new Map(state.atoms.flatMap((source, index) => {
    const projected = projectedByIndex.get(index);
    return projected ? [[source.id, { x: projected.sx, y: projected.sy }] as const] : [];
  }));
  const heavyNeighbourIndices: number[][] = state.atoms.map(() => []);
  state.bondPairs.forEach(([from, to]) => {
    if (nativeElementFromAtomLabel(state.atoms[to]?.element ?? "") !== "H") heavyNeighbourIndices[from]?.push(to);
    if (nativeElementFromAtomLabel(state.atoms[from]?.element ?? "") !== "H") heavyNeighbourIndices[to]?.push(from);
  });
  const laidOutLabels = projection.atoms
    .flatMap((atom) => {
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
      const bondDirections = groupAtom
        ? atomLabelBondDirections({ id: groupAtom.id, x: atom.sx, y: atom.sy, labelOffset: groupAtom.labelOffset },
          state.sourceMolecule.bonds, projectedAtomById, labelStyle, { molecule: state.sourceMolecule })
        : undefined;
      const layout = atomLabelLayout(label, labelStyle, placement?.anchor, bondDirections);
      const sourceAtom = state.atoms[atom.index];
      const anchorOffset = sourceAtom
        ? atomLabelAnchorOffset(sourceAtom, label, labelStyle, layout)
        : { x: 0, y: 0 };
      return [{ atom, label, labelStyle, labelAnchor: placement?.anchor, bondDirections, layout, anchorOffset }];
    });
  // A charged element's sign also keeps clear of the other labels' ink, as on the page
  // (`planMoleculeAtomLabels`), so the flatten commit places it where the overlay showed it.
  const clearLayouts = atomLabelLayoutsClearOfNeighbourLabels(laidOutLabels.map((entry) => ({
    anchor: { x: entry.atom.sx + entry.anchorOffset.x, y: entry.atom.sy + entry.anchorOffset.y },
    label: entry.label,
    drawingStyle: entry.labelStyle,
    labelAnchor: entry.labelAnchor,
    bondDirections: entry.bondDirections,
    layout: entry.layout
  })));
  const spinLabels = laidOutLabels
    .map(({ atom, label, labelStyle, anchorOffset }, index) => {
      const weight = averageDefinedDepthWeights(atomIncidentWeights[atom.index] ?? []);
      return {
        atom,
        label,
        labelStyle,
        anchorOffset,
        weight,
        scale: depthCuedLabelScale(weight),
        runs: clearLayouts[index]!.runs,
        haloColor: labelStyle.atomLabelBackgroundColor !== "transparent" ? labelStyle.atomLabelBackgroundColor : undefined,
        haloWidth: atomLabelHaloWidthPx(labelStyle)
      };
    })
    .sort((a, b) => (a.weight ?? 0.5) - (b.weight ?? 0.5));
  return (
    <svg
      aria-hidden="true"
      data-spin3d-overlay="true"
      viewBox={`0 0 ${pageWidth} ${pageHeight}`}
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", zIndex: 50, pointerEvents: "auto", cursor: "grab", touchAction: "none" }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      {/* Full-page transparent hit-catcher. An SVG root only hit-tests where it is PAINTED,
          so without this a pointer-down on empty page area (away from a bond/atom) misses the
          overlay entirely and falls through to the tool underneath — e.g. the active benzene
          tool drops a new ring instead of the click flattening. A transparent-filled rect
          counts as painted (fill is rgba 0, not `none`), so every in-page click reaches
          handleSpinOverlayPointerDown, which routes inside-box → rotate, outside → flatten. */}
      <rect x={0} y={0} width={pageWidth} height={pageHeight} fill="transparent" />
      {spinJoinedBondFragments(state.sourceMolecule, projection, depthWeights).map(renderStaticPageSvgFragment)}
      {/* Labels, painted far → near, depth-cued to match the bonds: far labels fade lighter and
          shrink slightly, near labels stay dark and full-size. Bonds already end a margin short of
          each label's ink (the layout engine's clipping), so a label draws no knockout unless the
          user set a background: then that colour is a glyph-hugging halo (paint-order stroke,
          painted UNDER the fill), as on the page. The anchor honors per-atom placement/offsets so
          the live overlay matches the flatten commit exactly. */}
      {spinLabels.map(({ atom, label, labelStyle, anchorOffset, weight, scale, runs, haloColor, haloWidth }) => (
        <g
          key={`label-${atom.index}`}
          data-atom-label={label}
          transform={`translate(${atom.sx + anchorOffset.x} ${atom.sy + anchorOffset.y})${scale === 1 ? "" : ` scale(${scale})`}`}
          fill={depthCuedLabelColor(labelStyle.atomLabelColor, weight)}
          stroke={haloColor}
          strokeWidth={haloColor === undefined ? undefined : haloWidth}
          strokeLinejoin="round"
          strokeLinecap="round"
          paintOrder="stroke"
          fontFamily={labelStyle.atomLabelFontFamily}
          fontSize={labelStyle.atomLabelFontSizePx}
          fontWeight={labelStyle.atomLabelFontWeight}
          fontStyle={labelStyle.atomLabelFontStyle}
          style={{ pointerEvents: "none", userSelect: "none" }}
        >
          {runs.map((run, runIndex) => (
            <text
              key={runIndex}
              x={run.x}
              y={run.y}
              textAnchor={run.textAnchor}
              dominantBaseline="central"
              fontSize={atomLabelRunFontSize(run.script, labelStyle) ?? labelStyle.atomLabelFontSizePx}
            >
              {run.text}
            </text>
          ))}
        </g>
      ))}
      {/* Each mark goes where flatten commits it (the ScreenPlacement contract): its offset from
          its projected atom kept, or turned about the atom to a free side when that spot lands on
          another atom, a bond or a label (its own molecule's or another's). A lone pair turns with
          it. A molecule turned on the page is drawn unturned here, its marks with it, beside the
          atoms this overlay draws; release turns the molecule, and each mark goes with its atom. */}
      {carriedMarks.map(({ markId, fragments, selected }) => {
        const placement = carriedMarkPlacements?.get(markId);
        if (!placement) return null;
        const { mark } = placement;
        return (
          <g key={`mark-${markId}`} data-spin3d-electron-mark={markId}
            data-spin3d-mark-offset={`${placement.x - mark.x} ${placement.y - mark.y}`}
            data-spin3d-mark-turn={placement.turnDegrees}
            transform={carriedElectronMarkSvgTransform(mark, placement)}
            style={{ pointerEvents: "none" }}>
            {fragments.map(renderStaticPageSvgFragment)}
            {/* The page hides the mark's own selection box during the spin (it would stay at the
                old spot); this one travels with the mark. */}
            {selected ? (
              <rect data-spin3d-mark-selection={markId} x={mark.x - 3} y={mark.y - 3}
                width={mark.width + 6} height={mark.height + 6} fill="none"
                stroke="var(--cd-accent)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
            ) : null}
          </g>
        );
      })}
      <text
        x={pageWidth / 2}
        y={24}
        textAnchor="middle"
        fontSize={13}
        fill="var(--cd-text-secondary, #555)"
        style={{ pointerEvents: "none", userSelect: "none" }}
      >
        Drag the molecule to rotate · click outside to flatten · Esc to cancel
      </text>
    </svg>
  );
}
