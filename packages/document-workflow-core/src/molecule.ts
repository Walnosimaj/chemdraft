// Native molecule construction from molfiles and SMILES depictions, bond-length scaling, and double-bond side placement.
// Moved verbatim from apps/desktop/src/documentWorkflow.ts; see this package's README.

import {
  applyPatches,
  type ChemDraftDocument,
  ChemDraftSyntheticStylePreset,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject,
  moleculeToMolfileV2000,
  normalizeAtomIsotope,
  nativeDrawingStyleFromObjectStyle,
  UnknownBondOrderError,
  type MoleculeTransformState
} from "@chemdraft/chem-core";
import { type ParsedMolfileGraph, parseMolfileGraph } from "@chemdraft/clipboard-adapter";
import { molfileCoordinateScale, isDefaultCenteredDoubleBond, nativeBondOrderResolution, objectRotationCenter,
  ringInteriorDoubleBondSides } from "@chemdraft/layout-engine";
import { nativeElementFromAtomLabel, nativeSingleBondGraphMetadata } from "./atoms";
import {
  distance,
  firstPage,
  nextObjectId,
  type PagePoint,
  phase4Timestamp
} from "./shared";

import { documentDrawingDefaults, type DocumentDrawingDefaults } from "./drawingDefaults";
import { pageConstrainedShift } from "./pageConstraint";
import { placeRadicalDotsForMolecule, promoteImpliedHydrogenRadicals, RadicalRepresentationError } from "./radicalRepresentation";
import { elementDrawsRadicals } from "./radicalRepresentationRule";

export type NativeDoubleBondSide = NonNullable<MoleculeBond["display"]>["doubleBondSide"];

export const defaultNativeMoleculeTransform: MoleculeTransformState = {
  scaleX: 1,
  scaleY: 1,
  rotationDegrees: 0
};

export const nativeSingleBondDimensions = {
  width: 48,
  height: 32
} as const;

export const nativeBondLengthPx = ChemDraftSyntheticStylePreset.drawing.bondLengthPx;

export const perspectiveTemplateBoldWidthRatio = 0.136;

const nativeMoleculePadding = 8;

/** A 2D depiction (atoms + wedge-aware bonds) produced from a SMILES by the OCL
 *  adapter's `depictSmiles2D`. Kept structural so this module never imports the
 *  engine (which stays behind a dynamic import to keep it out of the static graph). */
export interface PastedStructureDepiction {
  atoms: ReadonlyArray<{ element: string; isotope?: number; x: number; y: number; charge: number; markRadicals?: number }>;
  bonds: ReadonlyArray<{ from: number; to: number; order: MoleculeBond["order"]; stereo?: "either"; wedge: "wedge" | "hashed" | "wavy" | null }>;
}

/**
 * Read a generated 2D molfile into the structural depiction consumed by SMILES paste. Keeping
 * this conversion beside `insertSmilesMolecule` means RDKit and the OpenChemLib fallback share
 * the app's existing molfile parser, including its fixed-column and wedge-direction handling.
 * `closedShellMetals` (desktop single SMILES paste only) keeps no radical on a metal, whatever the
 * molfile states (`elementDrawsRadicals`).
 */
export function pastedStructureDepictionFromMolfile(
  molfile: string,
  options: { radicals?: boolean; closedShellMetals?: boolean } = {}
): PastedStructureDepiction {
  const graph = parseMolfileGraph(molfile);
  if (options.radicals) {
    const singlet = graph.warnings.find(warning => warning.code === "clipboard.radical_singlet_unsupported");
    if (singlet) throw new RadicalRepresentationError(`Cannot carry the radicals of this structure: ${singlet.message}`);
  }
  const atomIndexById = new Map(graph.atoms.map((atom, index) => [atom.id, index]));
  return {
    atoms: graph.atoms.map((atom) => ({
      element: atom.element,
      ...(atom.isotope === undefined ? {} : { isotope: atom.isotope }),
      ...(options.radicals && atom.markRadicals !== undefined &&
        (options.closedShellMetals !== true || elementDrawsRadicals(atom.element)) ? { markRadicals: atom.markRadicals } : {}),
      x: atom.x,
      y: atom.y,
      charge: atom.formalCharge
    })),
    bonds: graph.bonds.flatMap((bond) => {
      const from = atomIndexById.get(bond.fromAtomId);
      const to = atomIndexById.get(bond.toAtomId);
      if (from === undefined || to === undefined) return [];
      return [{
        from,
        to,
        // Carried through, not collapsed. `MoleculeBond["order"]` — which this interface already
        // declares — accepts both, the insert path stores whatever arrives, and the OCL adapter
        // explicitly refuses this same collapse citing AGENTS.md section 5.7. Flattening an
        // un-kekulized aromatic ring to all-single bonds is a silent chemistry change.
        order: bond.order,
        ...(bond.stereo === "either" ? { stereo: "either" as const } : {}),
        // This directed display contract includes explicitly unknown single-bond stereo.
        wedge: bond.bondStyle === "wedge" || bond.bondStyle === "hashed" || bond.bondStyle === "wavy" ? bond.bondStyle : null
      }];
    })
  };
}

/** Query bonds can round-trip as data, but do not establish a chemical identity for an engine. */
export function assertMolfileHasKnownBondOrders(molfile: string): void {
  const ids = parseMolfileGraph(molfile).bonds.filter((bond) => bond.order === "unknown").map((bond) => bond.id);
  if (ids.length > 0) throw new UnknownBondOrderError(ids);
}

/**
 * Place a SMILES-derived 2D depiction as an editable native molecule, preserving
 * stereochemistry. The depiction is engine-frame y-UP with wedge/hash bonds; the
 * molfile scaler negates y (→ document y-down) and KEEPS the wedges unchanged —
 * which preserves chirality per the coordinate-frame contract (negate y, never swap
 * wedges; proven by the Phase 6 oracle round-trip). Double-bond sides are recomputed
 * from the placed geometry so ring double bonds draw toward the ring interior.
 */
/** Where a SMILES-derived molecule came from, so the object records it honestly. */
export interface SmilesMoleculeSource {
  objectIdPrefix: string;
  styleSource: string;
  warningCode: string;
  warningMessage: string;
  /**
   * Ids already handed out but not yet in the document, so the next one skips them.
   *
   * Paste does not need this: it inserts immediately, so the document always reflects every id
   * already issued. A plugin's structure does — it is BUILT and then waits in the review queue, so
   * two structures built before either is accepted both saw an unchanged document and both minted
   * `mol_plugin_001`. Accepting the second threw `object "mol_plugin_001" already exists`.
   *
   * The caller owns the set and adds to it, because only the caller knows when an id has been issued.
   */
  reservedObjectIds?: Set<string>;
}

export const SMILES_PASTE_SOURCE: SmilesMoleculeSource = {
  objectIdPrefix: "mol_clipboard",
  styleSource: "clipboard-smiles",
  warningCode: "clipboard.smiles_imported",
  warningMessage: "Generated an editable 2D structure from pasted SMILES."
};

export interface SmilesMoleculeOptions {
  bondLengthPx?: number;
  objectStyle?: DocumentDrawingDefaults["objectStyle"];
  /** Defaults to true for paste; authored templates keep their requested centre. */
  constrainToPage?: boolean;
  /** Retain perceived, unassigned E/Z from the depiction. Desktop SMILES input enables this. */
  openUnspecifiedDoubleBonds?: boolean;
  /**
   * The depiction carries its radicals (`pastedStructureDepictionFromMolfile(..., { radicals: true })`).
   * A lone, neutral H, D or T then carries its implied unpaired electron as an explicit radical mark
   * too (`promoteImpliedHydrogenRadicals`), so every radical becomes an editable dot.
   */
  radicals?: boolean;
  /**
   * `insertSmilesMolecule` only: leave the radical dots out, for a caller that resizes the molecule
   * first and then places them once with `placeRadicalDotsForMolecule`.
   */
  deferRadicalDots?: boolean;
  /**
   * `insertSmilesMolecule` only, desktop single SMILES paste: place a labelled atom's radical dot just
   * outside its label (`radicalDotMarksForMolecule`'s `besideLabels`).
   */
  radicalDotsBesideLabels?: boolean;
}

/**
 * Build the molecule object a SMILES depiction becomes, without touching the document.
 *
 * Split out of {@link insertSmilesMolecule} so the plugin boundary can reach it: a plugin proposes a
 * patch carrying an object, and has no business applying one. Both callers therefore produce the same
 * object — same scaling, same double-bond side recomputation, same compatibility record — which is
 * what stops "insert from name" and "paste a SMILES" drifting into two different structures for the
 * same input.
 *
 * `source` distinguishes them where it matters: the style and the compatibility warning record where
 * the structure came from, and "pasted" would be a false provenance claim for a converted name.
 */
export function createSmilesMolecule(
  document: ChemDraftDocument,
  point: PagePoint,
  depiction: PastedStructureDepiction,
  smilesText: string,
  source: SmilesMoleculeSource = SMILES_PASTE_SOURCE,
  options: SmilesMoleculeOptions = {}
): MoleculeObject {
  if (depiction.atoms.length === 0) {
    throw new Error("Cannot build a molecule: no atoms were generated.");
  }
  const page = firstPage(document);
  const defaults = documentDrawingDefaults(document);
  const bondLengthPx = options.bondLengthPx ?? defaults.bondLengthPx;
  if (!Number.isFinite(bondLengthPx) || bondLengthPx <= 0) {
    throw new Error("Cannot build a molecule: target bond length must be positive and finite.");
  }
  const pseudoGraph: ParsedMolfileGraph = {
    format: "molfile-v2000",
    atoms: depiction.atoms.map((atom, index) => normalizeAtomIsotope({
      id: `a${index}`,
      element: atom.element,
      ...(atom.isotope === undefined ? {} : { isotope: atom.isotope }),
      ...((atom.markRadicals ?? 0) > 0 ? { markRadicals: atom.markRadicals } : {}),
      x: atom.x,
      y: atom.y,
      formalCharge: atom.charge
    })),
    bonds: depiction.bonds.map((bond, index) => ({
      id: `b${index}`,
      fromAtomId: `a${bond.from}`,
      toAtomId: `a${bond.to}`,
      order: bond.order,
      ...(options.openUnspecifiedDoubleBonds && bond.stereo === "either" ? { stereo: "either" as const } : {})
    })),
    warnings: []
  };

  const scaledAtoms: MoleculeAtom[] = scaleParsedMolfileAtoms(
    pseudoGraph,
    point,
    page,
    bondLengthPx,
    options.constrainToPage
  ).map((atom) => ({
    id: atom.id,
    element: atom.element,
    ...(atom.isotope === undefined ? {} : { isotope: atom.isotope }),
    ...((atom.markRadicals ?? 0) > 0 ? { markRadicals: atom.markRadicals } : {}),
    x: atom.x,
    y: atom.y,
    formalCharge: atom.formalCharge
  }));
  const atomIds = new Set(scaledAtoms.map((atom) => atom.id));
  const baseBonds: MoleculeBond[] = depiction.bonds
    .map((bond, index): MoleculeBond => {
      const base: MoleculeBond = {
        id: `b${index}`,
        fromAtomId: `a${bond.from}`,
        toAtomId: `a${bond.to}`,
        order: bond.order,
        ...(options.openUnspecifiedDoubleBonds && bond.stereo === "either" ? { stereo: "either" as const } : {})
      };
      return bond.wedge ? { ...base, display: { bondStyle: bond.wedge } } : base;
    })
    .filter((bond) => atomIds.has(bond.fromAtomId) && atomIds.has(bond.toAtomId));
  // Before anything reads the atoms (stored structure, cached chemistry), so both see the final marks.
  const atoms = options.radicals ? promoteImpliedHydrogenRadicals(scaledAtoms, baseBonds) : scaledAtoms;

  // Recompute each double bond's drawn side from the placed 2D geometry.
  const geometry = moleculeGeometryFromAtoms(atoms);
  const sideMolecule: MoleculeObject = {
    id: "smiles-side",
    type: "molecule",
    rotation: 0,
    style: {},
    structureFormat: "molfile-v2000",
    structure: "",
    atoms,
    bonds: baseBonds,
    superatoms: [],
    rGroups: [],
    ...geometry
  };
  const bonds: MoleculeBond[] = baseBonds.map((bond) => {
    if (bond.order !== "double") return bond;
    const doubleBondSide = defaultDoubleBondSide(sideMolecule, bond);
    return doubleBondSide === undefined ? bond
      : { ...bond, display: { ...bond.display, doubleBondSide } };
  });

  // Stored-structure spelling: normally a standard molfile of the graph as built (a pasted
  // structure has element atoms only). Atom maps have no native atom field, so retain mapped
  // SMILES verbatim instead: rebuilding a molfile would silently erase them and hide them from
  // guards on source-only properties. Neither the native depiction nor its stereo flags change.
  // This is a record of the source/depiction, not what the app
  // analyses or exports: Copy As, SMILES export, Validate and the Molecular Inspector all write the
  // live graph afresh, with group labels expanded (expandNativeMoleculeLabelGroups). CIP perception
  // never reads this field either — it spells its own molfile (stereoPerceptionMolfile, R-groups).
  const structureWarnings: string[] = [];
  const structure = moleculeToMolfileV2000({ ...sideMolecule, bonds }, {
    fromDocFrame: true,
    warnings: structureWarnings,
    kekuleBondOrders: nativeBondOrderResolution(atoms, bonds).kekuleOrders
  }).contents;
  const hasAtomMapping = /\[[^\]]*:\d+\]/.test(smilesText);

  return normalizeNativeMoleculeGeometry({
    id: nextObjectId(document, source.objectIdPrefix, source.reservedObjectIds),
    type: "molecule",
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    rotation: 0,
    transform: defaultNativeMoleculeTransform,
    style: {
      ...(options.objectStyle ?? defaults.objectStyle),
      bondLengthPx,
      source: source.styleSource
    },
    compatibility: {
      sourceFormat: "smiles",
      warnings: [
        { code: source.warningCode, message: source.warningMessage },
        // What the stored molfile could not carry is recorded, not dropped.
        ...structureWarnings.map((message) => ({ code: "molfile.stored_structure_lossy", message }))
      ],
      unknown: { smiles: smilesText }
    },
    structureFormat: hasAtomMapping ? "smiles" : "molfile-v2000",
    structure: hasAtomMapping ? smilesText : structure,
    chemistry: nativeSingleBondGraphMetadata(atoms, bonds),
    atoms,
    bonds,
    superatoms: [],
    rGroups: []
  });
}

export function insertSmilesMolecule(
  document: ChemDraftDocument,
  point: PagePoint,
  depiction: PastedStructureDepiction,
  smilesText: string,
  options: SmilesMoleculeOptions = {}
): ChemDraftDocument {
  const object = createSmilesMolecule(document, point, depiction, smilesText, SMILES_PASTE_SOURCE, options);
  const page = firstPage(document);

  const inserted = applyPatches(
    document,
    [
      { op: "addObject", pageId: page.id, object },
      { op: "setSelection", pageId: page.id, objectIds: [object.id] }
    ],
    { now: phase4Timestamp }
  );
  return options.deferRadicalDots ? inserted : placeRadicalDotsForMolecule(inserted, object.id,
    options.radicalDotsBesideLabels === true ? { besideLabels: true } : undefined).document;
}

export function applyMoleculeTargetBondLength(
  document: ChemDraftDocument,
  moleculeObjectIds: readonly string[],
  targetBondLengthPx: number
): ChemDraftDocument {
  if (!Number.isFinite(targetBondLengthPx) || targetBondLengthPx <= 0) {
    return document;
  }

  const targetIds = new Set(moleculeObjectIds);
  if (targetIds.size === 0) {
    return document;
  }

  const patches = document.pages.flatMap((page) =>
    page.objects.flatMap((object) => {
      if (object.type !== "molecule" || !targetIds.has(object.id)) {
        return [];
      }

      const changes = moleculeTargetBondLengthChanges(object, targetBondLengthPx);
      return Object.keys(changes).length === 0
        ? []
        : [{ op: "updateObject" as const, objectId: object.id, changes }];
    })
  );

  return patches.length > 0 ? applyPatches(document, patches, { now: phase4Timestamp }) : document;
}

/** Plan the existing centre-preserving resize without applying a document patch. */
export function moleculeTargetBondLengthChanges(
  object: MoleculeObject, targetBondLengthPx: number, options: { preserveFrameCenter?: boolean } = {}
): Partial<MoleculeObject> {
  if (!Number.isFinite(targetBondLengthPx) || targetBondLengthPx <= 0) return {};
  const representative = representativeNativeMoleculeBondLength(object);
  const nextStyle = {
    ...object.style,
    bondLengthPx: targetBondLengthPx,
    // The CLI builds templates at its default length before applying --bond-length.
    // Follow that final length only for the automatic template width; retain custom widths.
    ...(object.style.projection === "perspective"
      && typeof object.style.source === "string" && object.style.source.startsWith("structure-template:")
      && representative && object.style.bondBoldWidthPx === perspectiveTemplateBoldWidthRatio * representative
      && object.bonds.some(bond => bond.display?.bondStyle === "bold")
      ? { bondBoldWidthPx: perspectiveTemplateBoldWidthRatio * targetBondLengthPx } : {})
  };
  // Avoid round-off drift and preserve coordinates exactly when the target already matches.
  if (representative && Math.abs(representative - targetBondLengthPx) <= targetBondLengthPx * 1e-12) {
    return moleculeObjectChanges(object, { ...object, style: nextStyle });
  }
  const scaled = representative
    ? scaledMoleculeToTargetBondLength(object, targetBondLengthPx, representative, nextStyle)
    : normalizeNativeMoleculeGeometry({ ...object, style: nextStyle });
  if (options.preserveFrameCenter && representative) {
    // The minimum storage frame can be asymmetric around short bonds. Keep its old pivot
    // while enclosing the resized graph, so rotating about that pivot cannot shift the drawing.
    return moleculeObjectChanges(object, encloseMoleculeAround(scaled, objectRotationCenter(object)));
  }
  return moleculeObjectChanges(object, scaled);
}

export function representativeNativeMoleculeBondLength(molecule: MoleculeObject): number | undefined {
  // Projected distances are foreshortened; their stored length is the nominal scale.
  if (molecule.style.projection === "perspective") {
    return nativeDrawingStyleFromObjectStyle(molecule.style).bondLengthPx;
  }
  const atomById = new Map(molecule.atoms.map((atom) => [atom.id, atom]));
  const heavyDistances: number[] = [];
  const allDistances: number[] = [];
  for (const bond of molecule.bonds) {
    const from = atomById.get(bond.fromAtomId);
    const to = atomById.get(bond.toAtomId);
    if (!from || !to) {
      continue;
    }
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    if (!Number.isFinite(distance) || distance <= 0) {
      continue;
    }
    allDistances.push(distance);
    if (nativeElementFromAtomLabel(from.element) !== "H" && nativeElementFromAtomLabel(to.element) !== "H") {
      heavyDistances.push(distance);
    }
  }
  return medianNumber(heavyDistances.length > 0 ? heavyDistances : allDistances);
}

function scaledMoleculeToTargetBondLength(
  molecule: MoleculeObject,
  targetBondLengthPx: number,
  representativeBondLengthPx: number,
  nextStyle: Record<string, unknown>
): MoleculeObject {
  const scale = targetBondLengthPx / representativeBondLengthPx;
  if (!Number.isFinite(scale) || scale <= 0) {
    return normalizeNativeMoleculeGeometry({ ...molecule, style: nextStyle });
  }

  const center = moleculeAtomBoundsCenter(molecule.atoms);
  if (!center) {
    return normalizeNativeMoleculeGeometry({ ...molecule, style: nextStyle });
  }

  const atoms = molecule.atoms.map((atom) => ({
    ...atom,
    x: center.x + (atom.x - center.x) * scale,
    y: center.y + (atom.y - center.y) * scale,
    ...(atom.labelOffset ? {
      labelOffset: {
        x: atom.labelOffset.x * scale,
        y: atom.labelOffset.y * scale
      }
    } : {})
  }));

  return normalizeNativeMoleculeGeometry({
    ...molecule,
    style: nextStyle,
    atoms
  });
}

function moleculeAtomBoundsCenter(atoms: readonly MoleculeAtom[]): PagePoint | undefined {
  if (atoms.length === 0) {
    return undefined;
  }
  const minX = Math.min(...atoms.map((atom) => atom.x));
  const maxX = Math.max(...atoms.map((atom) => atom.x));
  const minY = Math.min(...atoms.map((atom) => atom.y));
  const maxY = Math.max(...atoms.map((atom) => atom.y));
  return {
    x: (minX + maxX) / 2,
    y: (minY + maxY) / 2
  };
}

export function moleculeObjectChanges(previous: MoleculeObject, next: MoleculeObject): Partial<MoleculeObject> {
  const changes: Partial<MoleculeObject> = {};
  if (JSON.stringify(previous.style) !== JSON.stringify(next.style)) {
    changes.style = next.style;
  }
  if (JSON.stringify(previous.atoms) !== JSON.stringify(next.atoms)) {
    changes.atoms = next.atoms;
  }
  if (previous.x !== next.x) {
    changes.x = next.x;
  }
  if (previous.y !== next.y) {
    changes.y = next.y;
  }
  if (previous.width !== next.width) {
    changes.width = next.width;
  }
  if (previous.height !== next.height) {
    changes.height = next.height;
  }
  return changes;
}

function medianNumber(values: readonly number[]): number | undefined {
  if (values.length === 0) {
    return undefined;
  }
  const sorted = [...values].sort((first, second) => first - second);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
    : sorted[middle];
}

/**
 * The molfile the app hands its OWN CIP perceiver (OpenChemLib). Abbreviated labels ("Ph", a typed
 * "CH3") go in as R-group pseudo-atoms, never as the export dummy "*": OpenChemLib reads "*" as a
 * carbon, so a center bearing "Ph" and a methyl looked like two identical substituents — no
 * stereocenter, nothing in the reference map for the flatten read-back guard to check, and a
 * flatten that inverted that center committed silently. Each distinct label ranks apart from every
 * element and from every other label, which is all the guard needs: it compares the drawing's
 * reading before and after, and both reads use this same spelling.
 */
export function stereoPerceptionMolfile(molecule: MoleculeObject, warnings?: string[]): string {
  return moleculeToMolfileV2000(molecule, {
    // OCL loses a distant tetrahedral descriptor when it reads a type-8 query bond.
    unknownBondOrders: "refuse",
    fromDocFrame: true,
    abbreviations: "rgroup",
    warnings,
    kekuleBondOrders: nativeBondOrderResolution(molecule.atoms, molecule.bonds).kekuleOrders
  }).contents;
}

/** Allow one V2000 coordinate unit, with slack only for rounding in the subtraction. */
export function molfileHasDepth(atoms: readonly { z?: number }[]): boolean {
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const { z } of atoms) {
    if (z === undefined || !Number.isFinite(z)) continue;
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  if (minZ === Infinity) return false;
  const spread = maxZ - minZ;
  const rounding = Number.EPSILON * Math.max(Math.abs(minZ), Math.abs(maxZ), 0.0001);
  return spread > 0.0001 + rounding;
}

export function scaleParsedMolfileAtoms(
  graph: ParsedMolfileGraph,
  point: PagePoint,
  page: ChemDraftDocument["pages"][number],
  targetBondLengthPx: number = nativeBondLengthPx,
  constrainToPage = true,
  bondStatistic: "mean" | "median" = "mean"
): ParsedMolfileGraph["atoms"] {
  // Generated depictions and authored templates retain their established mean sizing.
  // External MOL/RXN and recognition input explicitly opt into the shared median scaler.
  const averageBondLength = bondStatistic === "mean" ? averageParsedMolfileBondLength(graph) : 0;
  const scale = bondStatistic === "median"
    ? molfileCoordinateScale(graph.atoms, graph.bonds, targetBondLengthPx, 1.5).scale
    : targetBondLengthPx / (averageBondLength > 0 ? averageBondLength : 1.5);
  const scaledAtoms = graph.atoms.map((atom) => ({
    ...atom,
    x: atom.x * scale,
    y: -atom.y * scale
  }));
  const xs = scaledAtoms.map((atom) => atom.x);
  const ys = scaledAtoms.map((atom) => atom.y);
  const center = {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2
  };
  let atoms = scaledAtoms.map((atom) => ({
    ...atom,
    x: atom.x + point.x - center.x,
    y: atom.y + point.y - center.y
  }));
  if (!constrainToPage) return atoms;
  const shift = pageConstrainedShift(page, moleculeGeometryFromAtoms(atoms));

  if (shift.x !== 0 || shift.y !== 0) {
    atoms = atoms.map((atom) => ({
      ...atom,
      x: atom.x + shift.x,
      y: atom.y + shift.y
    }));
  }

  return atoms;
}

function averageParsedMolfileBondLength(graph: ParsedMolfileGraph): number {
  const atomById = new Map(graph.atoms.map((atom) => [atom.id, atom]));
  const lengths = graph.bonds
    .map((bond) => {
      const fromAtom = atomById.get(bond.fromAtomId);
      const toAtom = atomById.get(bond.toAtomId);
      return fromAtom && toAtom ? Math.hypot(fromAtom.x - toAtom.x, fromAtom.y - toAtom.y) : 0;
    })
    .filter((length) => length > 0.0001);

  if (lengths.length === 0) {
    return 0;
  }

  return lengths.reduce((sum, length) => sum + length, 0) / lengths.length;
}

// Per-molecule cache of the ring-interior side map (molecule objects are immutable, so a new
// object is produced on every edit). Avoids recomputing ring perception for each bond when
// defaultDoubleBondSide is called inside a bond .map.
const ringInteriorSideCache = new WeakMap<MoleculeObject, Map<string, NativeDoubleBondSide>>();

function ringInteriorSideForBond(molecule: MoleculeObject, bondId: string): NativeDoubleBondSide | undefined {
  let sides = ringInteriorSideCache.get(molecule);
  if (!sides) {
    sides = ringInteriorDoubleBondSides(molecule);
    ringInteriorSideCache.set(molecule, sides);
  }
  return sides.get(bondId);
}

export function defaultDoubleBondSide(molecule: MoleculeObject, bond: MoleculeBond): NativeDoubleBondSide {
  // Leave these bonds automatic so the app, CLI and MCP all use the renderer's joined Center
  // geometry. Explicit user display choices are preserved by callers, not defaulted here.
  if (isDefaultCenteredDoubleBond(molecule, bond)) return undefined;

  // A ring double bond's inner line belongs inside the ring — the authoritative default,
  // matching what layout-engine renders. Only fall back to the substituent heuristic for
  // non-ring (chain) double bonds.
  const ringSide = ringInteriorSideForBond(molecule, bond.id);
  if (ringSide) {
    return ringSide;
  }

  const geometry = bondGeometry(molecule, bond);
  if (!geometry) {
    return "left";
  }

  const { fromAtom, toAtom, normal } = geometry;
  const score = molecule.bonds.reduce((sum, candidate) => {
    const neighborId =
      candidate.id === bond.id
        ? undefined
        : candidate.fromAtomId === fromAtom.id
          ? candidate.toAtomId
          : candidate.toAtomId === fromAtom.id
            ? candidate.fromAtomId
            : candidate.fromAtomId === toAtom.id
              ? candidate.toAtomId
              : candidate.toAtomId === toAtom.id
                ? candidate.fromAtomId
                : undefined;
    const sourceAtom =
      candidate.fromAtomId === fromAtom.id || candidate.toAtomId === fromAtom.id
        ? fromAtom
        : candidate.fromAtomId === toAtom.id || candidate.toAtomId === toAtom.id
          ? toAtom
          : undefined;
    const neighborAtom = neighborId
      ? molecule.atoms.find((atom) => atom.id === neighborId)
      : undefined;
    if (!sourceAtom || !neighborAtom) {
      return sum;
    }

    return sum + (neighborAtom.x - sourceAtom.x) * normal.x + (neighborAtom.y - sourceAtom.y) * normal.y;
  }, 0);

  return score >= 0 ? "left" : "right";
}

export function bondGeometry(
  molecule: MoleculeObject,
  bond: MoleculeBond
): {
  fromAtom: MoleculeAtom;
  toAtom: MoleculeAtom;
  normal: PagePoint;
} | undefined {
  const fromAtom = molecule.atoms.find((atom) => atom.id === bond.fromAtomId);
  const toAtom = molecule.atoms.find((atom) => atom.id === bond.toAtomId);
  if (!fromAtom || !toAtom) {
    return undefined;
  }

  const dx = toAtom.x - fromAtom.x;
  const dy = toAtom.y - fromAtom.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) {
    return undefined;
  }

  return {
    fromAtom,
    toAtom,
    normal: {
      x: -dy / length,
      y: dx / length
    }
  };
}

export function normalizeNativeMoleculeGeometry(molecule: MoleculeObject, preserveFrameCenter = false): MoleculeObject {
  if (molecule.atoms.length === 0) {
    return {
      ...molecule,
      width: 0,
      height: 0
    };
  }

  const geometry = moleculeGeometryFromAtoms(molecule.atoms);
  const normalized = {
    ...molecule,
    x: geometry.x,
    y: geometry.y,
    width: geometry.width,
    height: geometry.height
  };
  return preserveFrameCenter ? encloseMoleculeAround(normalized, objectRotationCenter(molecule)) : normalized;
}

function encloseMoleculeAround(molecule: MoleculeObject, center: { x: number; y: number }): MoleculeObject {
  const { x, y, width, height } = molecule;
  const halfWidth = Math.max(center.x - x, x + width - center.x);
  const halfHeight = Math.max(center.y - y, y + height - center.y);
  return { ...molecule, x: center.x - halfWidth, y: center.y - halfHeight, width: 2 * halfWidth, height: 2 * halfHeight };
}

export function moleculeGeometryFromAtoms(atoms: readonly MoleculeAtom[]): Pick<MoleculeObject, "x" | "y" | "width" | "height"> {
  const xs = atoms.map((atom) => atom.x);
  const ys = atoms.map((atom) => atom.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const x = minX - nativeMoleculePadding;
  const y = minY - nativeSingleBondDimensions.height / 2;

  return {
    x,
    y,
    width: Math.max(nativeSingleBondDimensions.width, maxX - minX + nativeMoleculePadding * 2),
    height: Math.max(nativeSingleBondDimensions.height, maxY - minY + nativeSingleBondDimensions.height)
  };
}
