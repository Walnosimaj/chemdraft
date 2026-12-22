import { Resvg } from "@resvg/resvg-js";
import { rasterFontOptions } from "./rasterFonts";

import {
  applyPatches,
  atomicNumberForElementSymbol,
  createEmptyDocument,
  elementSymbolForAtomicNumber,
  stylePresetToObjectStyle,
  DocumentStylePreset,
  isDativeBond,
  moleculeToMolfileV2000,
  moleculeToMolfileV3000,
  UnknownBondOrderError,
  type ChemDraftDocument,
  type MoleculeBond,
  type MoleculeObject,
  type NativeDrawingStyle
} from "@chemdraft/chem-core";
import { ensureSvgFontsLoaded, documentStyleSvg, exportDocumentToSvg, type ExportWarning } from "@chemdraft/export-engine";
import type { Depiction2D } from "@chemdraft/ocl-adapter";
import type { DepictionEngineAvailability } from "@chemdraft/rdkit-adapter/depiction";
import {
  atomLabelHaloWidthPx,
  DocumentStyleScale,
  documentStylePointBounds,
  type FigureStyle,
  nativeBondOrderResolution,
  planMoleculeAtomLabels,
  planPageSvgRender,
  textVisualBoundsForPageFit,
  type PageSvgAttributeValue,
  type PageSvgFragment
} from "@chemdraft/layout-engine";
import {
  ensureRdkit,
  generateSmiles2DMolfile,
  type DepictionRequestOptions,
  RdkitNotConfiguredError
} from "@chemdraft/rdkit-adapter";
import { computeStructureIdentifiers } from "@chemdraft/rdkit-adapter/identifiers";
import {
  moleculeToInteropMolfile,
  markV2000UnspecifiedDoubleBonds, markV3000UnspecifiedDoubleBonds, sourceBondSemantics,
  type SourceBondSemantics,
  applyMoleculeTargetBondLength,
  applyDocumentStyle,
  applyMoleculeDrawingStyle,
  assertEngineAtomStates,
  assertMolfileHasKnownBondOrders,
  expandNativeMoleculeLabelGroups,
  isRadicalRepresentationRefusal,
  molfileDescribesRadical,
  RadicalRepresentationError,
  type RadicalAtomState,
  nativeSingleHeavyElementLabelValence,
  placeRadicalDotsForMolecule,
  radicalAtomStatesFromEngineGraph,
  refuseUnrepresentableRadicals,
  structureTemplateForSmiles,
  structureTemplateMolecule,
  insertSmilesMolecule,
  pastedStructureDepictionFromMolfile,
  verifyRadicalMarks,
  type PastedStructureDepiction
} from "@chemdraft/document-workflow-core";

import { installNodeEngines } from "./engine";
import { depictSmilesWithDeadline } from "./depictionClient";

// CLI figures retain their established fit-style size independently of canvas defaults.
const CLI_DEFAULT_BOND_LENGTH_PX = 28;

export type RenderBackground = "white" | "transparent";
export type DepictionEngine = "rdkit" | "ocl";

export interface RenderSmilesOptions {
  style?: FigureStyle;
  dpi?: number;
  name?: string;
  width?: number;
  background?: RenderBackground;
  bondLength?: number;
  padding?: number;
}

export interface RenderedSmiles {
  layout?: string;
  name: string;
  smiles: string;
  svg: string;
  png: Uint8Array;
  engine: DepictionEngine;
  stereoCenters: number;
  unspecifiedStereoCenters: number;
  unspecifiedDoubleBonds: number;
  warnings: string[];
  document: ChemDraftDocument;
  molecule: MoleculeObject;
  viewBox: { x: number; y: number; width: number; height: number };
}

export interface SmilesDepictionResult {
  depiction: PastedStructureDepiction;
  molfile: string;
  engine: DepictionEngine;
  stereoCenters: number;
  unspecifiedStereoCenters: number;
  sourceCanonicalSmiles?: string;
  identityVerifiedByRdkit: boolean;
  unspecifiedDoubleBondIndices: number[];
  dativeBondIndices: number[];
  warnings: string[];
}

interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const DEFAULT_WIDTH = 600;
const DEFAULT_PADDING = 24;
export const MIN_RASTER_WIDTH = 16;
export const MAX_RASTER_WIDTH = 4000;
const MAX_SMILES_LENGTH = 5000;
const MAX_HEAVY_ATOMS = 500;
const HIT_TARGET_CLASSES = new Set([
  "native-bond-hit-target",
  "native-bond-hover-decorator",
  "native-atom-hit-target",
  "native-crossing-hit-target",
  "native-molecule-ring-hit-target"
]);

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A caller-controlled input exceeded a documented work or output limit. */
export class InputLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InputLimitError";
  }
}

export function isRdkitNotConfiguredError(error: unknown): boolean {
  return error instanceof RdkitNotConfiguredError ||
    (error instanceof Error && error.name === "RdkitNotConfiguredError");
}

function normalizedSmilesInput(smiles: string): string {
  if (smiles.length > MAX_SMILES_LENGTH) {
    throw new InputLimitError(
      `Unable to render SMILES: input exceeds the ${MAX_SMILES_LENGTH}-character limit.`
    );
  }
  const trimmed = smiles.trim();
  if (!trimmed) {
    throw new Error("Unable to render SMILES: the input is empty.");
  }
  return trimmed;
}

function rejectOversizedDepiction(depiction: PastedStructureDepiction): void {
  const heavyAtoms = depiction.atoms.filter((atom) => atom.element !== "H").length;
  if (heavyAtoms > MAX_HEAVY_ATOMS) {
    throw new InputLimitError(
      `Unable to render SMILES: structure has ${heavyAtoms} heavy atoms; the limit is ${MAX_HEAVY_ATOMS}.`
    );
  }
}

interface RdkitCountMolecule {
  delete(): void;
  get_json?: () => string;
  get_num_atoms?: () => number;
}

interface RdkitCountJson {
  defaults?: { atom?: { z?: number; nRad?: number; isotope?: number; impHs?: number } };
  molecules?: Array<{ atoms?: Array<{ z?: number; nRad?: number; isotope?: number; impHs?: number }> }>;
}

/** Check the input graph before an MDL intermediate can collapse radical labels. */
function rejectUnsupportedInputAtomLabels(parsed: RdkitCountJson): void {
  for (const [index, atom] of (parsed.molecules?.[0]?.atoms ?? []).entries()) {
    const radicals = atom.nRad ?? parsed.defaults?.atom?.nRad ?? 0;
    const isotope = atom.isotope ?? parsed.defaults?.atom?.isotope ?? 0;
    const properties = [
      ...(radicals > 0 ? [`${radicals} radical electron${radicals === 1 ? "" : "s"}`] : []),
      ...(isotope > 0 ? [`isotope ${isotope}`] : [])
    ];
    if (radicals > 0) {
      throw new UnsupportedMolfileLabelError(
        `Atom ${index + 1} carries ${properties.join(" and ")}; ` +
          "this command does not accept radicals."
      );
    }
  }
}

/**
 * Refuse oversized structures after a graph parse but before either engine performs 2D layout.
 * Returns RDKit's per-atom radical counts for the input, or undefined when RDKit could not read it.
 */
async function rejectOversizedSmiles(smiles: string, admitRadicals = false): Promise<RadicalAtomState[] | undefined> {
  installNodeEngines();
  const rdkit = await ensureRdkit();
  const molecule = rdkit.get_mol(smiles) as (RdkitCountMolecule & object) | null;
  // Preserve the existing OCL fallback for inputs RDKit cannot parse. A successful RDKit parse is
  // the common path and gives us a cheap, layout-free count from the engine's own atom graph.
  if (!molecule) return undefined;

  try {
    let heavyAtoms: number | undefined;
    let states: RadicalAtomState[] | undefined;
    if (molecule.get_json) {
      const parsed = JSON.parse(molecule.get_json()) as RdkitCountJson;
      states = radicalAtomStatesFromEngineGraph(parsed);
      if (admitRadicals) refuseUnrepresentableRadicals(states);
      else rejectUnsupportedInputAtomLabels(parsed);
      const defaultAtomicNumber = parsed.defaults?.atom?.z ?? 6;
      const atoms = parsed.molecules?.[0]?.atoms;
      if (atoms) {
        heavyAtoms = atoms.filter((atom) => (atom.z ?? defaultAtomicNumber) !== 1).length;
      }
    } else if (molecule.get_num_atoms) {
      // Older MinimalLib builds expose only this count. Its default SMILES parse removes hydrogens.
      heavyAtoms = molecule.get_num_atoms();
    }
    if (heavyAtoms !== undefined && heavyAtoms > MAX_HEAVY_ATOMS) {
      throw new InputLimitError(
        `Unable to render SMILES: structure has ${heavyAtoms} heavy atoms; the limit is ${MAX_HEAVY_ATOMS}.`
      );
    }
    return states;
  } finally {
    molecule.delete();
  }
}

interface EngineRadicalAtom {
  atomicNumber: number;
  radicals: number;
  /** RDKit's hydrogen count on the atom (implicit and bracket-stated). */
  hydrogens: number;
}

/** RDKit's atomic number and radical electron count for each atom of a SMILES or molfile, or undefined. */
async function engineRadicalAtoms(structure: string): Promise<EngineRadicalAtom[] | undefined> {
  installNodeEngines();
  const rdkit = await ensureRdkit();
  const molecule = rdkit.get_mol(structure) as (RdkitCountMolecule & object) | null;
  if (!molecule) return undefined;
  try {
    if (!molecule.get_json) return undefined;
    const parsed = JSON.parse(molecule.get_json()) as RdkitCountJson;
    const defaults = parsed.defaults?.atom;
    return (parsed.molecules?.[0]?.atoms ?? []).map(atom => ({
      atomicNumber: atom.z ?? defaults?.z ?? 6,
      radicals: atom.nRad ?? defaults?.nRad ?? 0,
      hydrogens: atom.impHs ?? defaults?.impHs ?? 0
    }));
  } finally {
    molecule.delete();
  }
}

/**
 * Carry each radical RDKit reads on the input onto the same depiction atom when the depiction lost it.
 * RDKit's molblock omits the radical of an atom with no default valence ([Cu], [Ga+]) although its
 * SMILES graph counts one; without this the atom would be drawn closed-shell and identity would still
 * compare equal. Lone H, D and T are left to the core's own promotion. A lone one RDKit reads as
 * closed-shell with hydrogens of its own ([HH] is H2 written as one atom) is refused, saying why: the
 * molblock drops those hydrogens, the native model keeps no hydrogen count on a hydrogen atom, and
 * the core reads the bare atom as H•. Atoms are matched by index and element only; any atom that
 * cannot be matched is left for the final comparison to refuse.
 */
function depictionWithInputRadicals(
  smiles: string,
  depiction: PastedStructureDepiction,
  input: readonly EngineRadicalAtom[] | undefined
): PastedStructureDepiction {
  if (!input || input.length !== depiction.atoms.length) return depiction;
  let changed = false;
  const bonded = new Set(depiction.bonds.flatMap(bond => [bond.from, bond.to]));
  const atoms = depiction.atoms.map((atom, index) => {
    const source = input[index]!;
    if (["H", "D", "T"].includes(atom.element)) {
      if (source.atomicNumber !== 1 || source.radicals > 0 || source.hydrogens <= 0 || bonded.has(index) || atom.charge !== 0) return atom;
      throw new UnsupportedMolfileLabelError(
        `SMILES "${smiles}": atom ${index + 1} is a hydrogen atom carrying ${source.hydrogens} hydrogen` +
        `${source.hydrogens === 1 ? "" : "s"} of its own (H2 written as one atom). ChemDraft keeps no hydrogen count on a ` +
        "hydrogen atom and draws a lone hydrogen atom as a radical, so it refuses rather than draw H•; " +
        "write each hydrogen as its own atom, as in [H][H], to draw H2."
      );
    }
    if (source.radicals <= 0 || atomicNumberForElementSymbol(atom.element) !== source.atomicNumber) return atom;
    if ((atom.markRadicals ?? 0) >= source.radicals) return atom;
    changed = true;
    return { ...atom, markRadicals: source.radicals };
  });
  return changed ? { ...depiction, atoms } : depiction;
}

function radicalElectrons(count: number): string {
  return `${count} radical electron${count === 1 ? "" : "s"}`;
}

/**
 * Compare RDKit's per-atom radical counts on the input SMILES with those it reads back from the final
 * molfile, whether or not either side carries a radical. Canonical SMILES cannot be relied on for this:
 * [Cu] canonicalizes to [Cu] with or without its unpaired electron. A difference is refused, naming the atom.
 */
async function assertRadicalCountsPreserved(
  smiles: string,
  input: readonly EngineRadicalAtom[] | undefined,
  outputMolfile: string,
  molecule: MoleculeObject
): Promise<void> {
  // RDKit could not read the input: the depiction came from the OpenChemLib fallback, which is only
  // used for input with no "[" and no "|" anywhere (refuseUnverifiableFallbackRadical).
  if (!input) return;
  compareRadicalAtomCounts(smiles, input, await engineRadicalAtoms(outputMolfile), molecule.atoms.map(atom => atom.element));
}

/**
 * The comparison `assertRadicalCountsPreserved` makes, given RDKit's reading of both sides (`output`
 * undefined when RDKit could not read the drawing back). Radicals are compared atom by atom, so the
 * drawing's atoms must correspond one to one, in order and element, with the input's. When they do
 * not (a different atom count or order), a radical-bearing input is refused, because a radical moved
 * to another atom of the same element would otherwise pass; closed-shell input passes only if the
 * drawing carries no radical either. Exported for its tests.
 */
export function compareRadicalAtomCounts(
  smiles: string,
  input: readonly Pick<EngineRadicalAtom, "atomicNumber" | "radicals">[],
  output: readonly Pick<EngineRadicalAtom, "atomicNumber" | "radicals">[] | undefined,
  drawnElements: readonly string[] = []
): void {
  const inputRadical = input.findIndex(atom => atom.radicals > 0);
  const symbol = (atomicNumber: number) => elementSymbolForAtomicNumber(atomicNumber) ?? String(atomicNumber);
  if (!output) {
    if (inputRadical === -1) return;
    throw new RadicalRepresentationError(
      `SMILES "${smiles}": atom ${inputRadical + 1} carries ${radicalElectrons(input[inputRadical]!.radicals)}, ` +
      "but RDKit could not read the drawn structure back to verify it."
    );
  }
  if (input.length === output.length && input.every((atom, index) => atom.atomicNumber === output[index]!.atomicNumber)) {
    const index = input.findIndex((atom, position) => atom.radicals !== output[position]!.radicals);
    if (index === -1) return;
    throw new RadicalRepresentationError(
      `SMILES "${smiles}": atom ${index + 1} (${drawnElements[index] ?? symbol(output[index]!.atomicNumber)}) carries ` +
      `${radicalElectrons(input[index]!.radicals)}, but the drawing would carry ${output[index]!.radicals}; ` +
      "ChemDraft refuses rather than change the radical."
    );
  }
  if (inputRadical !== -1) {
    throw new RadicalRepresentationError(
      `SMILES "${smiles}": atom ${inputRadical + 1} (${symbol(input[inputRadical]!.atomicNumber)}) carries ` +
      `${radicalElectrons(input[inputRadical]!.radicals)}, but the drawing's atoms (${output.length}) cannot be matched ` +
      `one to one with the input's (${input.length}), so ChemDraft cannot verify that each radical stays on its atom and refuses.`
    );
  }
  const outputRadical = output.findIndex(atom => atom.radicals > 0);
  if (outputRadical === -1) return;
  throw new RadicalRepresentationError(
    `SMILES "${smiles}" carries no radical, but the drawing would carry ${radicalElectrons(output[outputRadical]!.radicals)} ` +
    `on its atom ${outputRadical + 1} (${symbol(output[outputRadical]!.atomicNumber)}); ChemDraft refuses rather than add a radical.`
  );
}

/**
 * What RDKit must read before a SMILES may be drawn without it: the first "[" or "|" anywhere in the
 * raw text, named with its 1-based character position, or undefined when the text has neither. This
 * is a plain character check, not a tokenizer, so nothing (a ring-closure "%", whitespace, a name)
 * can hide a bracket from it. It decides nothing about valence, hydrogens or radicals (AGENTS.md
 * section 8): anything outside the organic subset needs RDKit's reading, so without one it is refused.
 */
function firstFeatureNeedingRdkit(smiles: string): string | undefined {
  const index = smiles.search(/[[|]/);
  if (index === -1) return undefined;
  const position = `at character ${index + 1}`;
  if (smiles[index] === "|") {
    const text = smiles.slice(index).trim();
    const atoms = [...text.matchAll(/\^\d+:([\d,]+)/g)]
      .flatMap(field => field[1]!.split(",").filter(Boolean).map(atom => Number(atom) + 1));
    return `the CXSMILES "|" ${position} ("${text}"` +
      (atoms.length ? `, a radical field on atom${atoms.length === 1 ? "" : "s"} ${atoms.join(", ")})` : ")");
  }
  const end = smiles.indexOf("]", index);
  return `the bracket "${end === -1 ? smiles.slice(index) : smiles.slice(index, end + 1)}" ${position}`;
}

/**
 * The OpenChemLib fallback cannot verify radicals and silently drops many it does not perceive (a
 * CXSMILES radical field, [Cu], [N]). When RDKit read the input, its radical counts decide: any
 * radical is refused, naming the atom. When RDKit did not read the input (it is unavailable, failed
 * to load, or could not parse it), nothing can check a radical, so any input whose raw text holds a
 * "[" or a "|" anywhere is refused, naming the first one and its position; only text with neither
 * (organic-subset atoms, closed-shell by definition) may still be drawn by the fallback.
 */
function refuseUnverifiableFallbackRadical(
  smiles: string,
  states: readonly RadicalAtomState[] | undefined,
  admitRadicals: boolean,
  rdkitFailure: unknown
): void {
  if (states) {
    const index = states.findIndex(atom => atom.radicals > 0);
    if (index === -1) return;
    throw new UnsupportedMolfileLabelError(admitRadicals
      ? `SMILES "${smiles}" contains a radical on atom ${index + 1}, which ChemDraft accepts only from a verified RDKit depiction, and RDKit failed: ${errorMessage(rdkitFailure)}`
      : `SMILES "${smiles}" contains a radical on atom ${index + 1}; this command does not accept radicals, and the OpenChemLib fallback cannot check radicals after RDKit failed: ${errorMessage(rdkitFailure)}`);
  }
  const feature = firstFeatureNeedingRdkit(smiles);
  if (!feature) return;
  throw new UnsupportedMolfileLabelError(
    `SMILES "${smiles}": RDKit did not read it (${errorMessage(rdkitFailure)}), so ChemDraft cannot check ${feature} for radicals ` +
    "and refuses rather than draw it with the OpenChemLib fallback."
  );
}

export async function canonicalSmiles(structure: string, label: string): Promise<string> {
  const identifiers = await computeStructureIdentifiers(structure);
  if (!identifiers?.smiles) {
    throw new Error(`Unable to verify chemical identity: RDKit could not canonicalize the ${label}.`);
  }
  return identifiers.smiles;
}

async function optionalCanonicalSmiles(structure: string): Promise<string | undefined> {
  try {
    return (await computeStructureIdentifiers(structure))?.smiles;
  } catch {
    return undefined;
  }
}

// Stable callback identity lets the shared core cache canonical template identities.
const templateCanonicalize = async (smiles: string): Promise<string | null> => {
  const rdkit = await ensureRdkit();
  const molecule = rdkit.get_mol(smiles);
  if (!molecule) return null;
  try { return molecule.get_smiles?.() || null; }
  finally { molecule.delete(); }
};

/** Fail closed if RDKit's canonical isomeric SMILES says a conversion changed identity. */
export async function assertCanonicalIdentity(
  inputCanonicalSmiles: string,
  outputStructure: string
): Promise<void> {
  // Equal query SMILES do not establish a chemical identity. Refuse even when RDKit would
  // canonicalize both sides to the same any-bond string (for example C~CO).
  if (/\bV(?:2000|3000)\b/.test(outputStructure)) {
    try {
      assertMolfileHasKnownBondOrders(outputStructure);
    } catch (error) {
      if (error instanceof UnknownBondOrderError) throw new Error(`Cannot verify chemical identity: ${error.message}`);
      throw error;
    }
  }
  const outputCanonicalSmiles = await canonicalSmiles(outputStructure, "output");
  if (outputCanonicalSmiles !== inputCanonicalSmiles) {
    throw new Error(`identity changed: ${inputCanonicalSmiles} -> ${outputCanonicalSmiles}`);
  }
}

function structuredOclDepiction(depiction: Depiction2D): PastedStructureDepiction {
  return {
    atoms: depiction.atoms.map((atom) => ({
      element: atom.element,
      x: atom.x,
      y: atom.y,
      charge: atom.charge
    })),
    bonds: depiction.bonds.map((bond) => ({
      from: bond.from,
      to: bond.to,
      // Aromatic/unknown orders and wedge direction cross this boundary unchanged.
      order: bond.order,
      ...(bond.stereo === "either" ? { stereo: "either" as const } : {}),
      wedge: bond.wedge
    }))
  };
}

function withDativeBondStyles(
  molecule: MoleculeObject,
  dativeBondIndices: readonly number[]
): MoleculeObject {
  if (dativeBondIndices.length === 0) return molecule;
  const dative = new Set(dativeBondIndices);
  return {
    ...molecule,
    // The metadata was calculated before the structural insert knew these bonds were dative.
    // Omit that stale derived cache; the native graph and RDKit identity remain authoritative.
    chemistry: undefined,
    bonds: molecule.bonds.map((bond, index): MoleculeBond => dative.has(index)
      ? { ...bond, display: { ...(bond.display ?? {}), bondStyle: "dashed" } }
      : bond)
  };
}

function replaceMolecule(
  document: ChemDraftDocument,
  molecule: MoleculeObject
): ChemDraftDocument {
  return {
    ...document,
    pages: document.pages.map((page) => ({
      ...page,
      objects: page.objects.map((object) => object.id === molecule.id ? molecule : object)
    }))
  };
}

function identityMolfile(
  drawn: MoleculeObject,
  semantics: SourceBondSemantics,
  warnings?: string[],
  externalNominalBondLength?: number
): { contents: string; format: "molfile-v2000" | "molfile-v3000" } {
  const unsupportedRadical = drawn.atoms.find((atom) => (atom.markRadicals ?? 0) > 2);
  if (unsupportedRadical) {
    throw new Error(`Atom ${unsupportedRadical.id} (${unsupportedRadical.element}) has ${unsupportedRadical.markRadicals} radical electrons; MDL radical codes cannot represent this count.`);
  }
  // A valid group label ("Me", "OMe") is written as its atoms, appended after the drawn atoms and
  // bonds, so the identity is the molecule the label means and every drawn bond index still holds.
  // A bonded "Ar" (aryl) is a warned placeholder, never argon.
  const { molecule, placeholderAtoms } = expandNativeMoleculeLabelGroups(drawn);
  const write = (flavor: "v2000" | "v3000", options: Parameters<typeof moleculeToMolfileV2000>[1]) =>
    externalNominalBondLength === undefined
      ? (flavor === "v2000" ? moleculeToMolfileV2000 : moleculeToMolfileV3000)(molecule, options)
      : moleculeToInteropMolfile(molecule, flavor, externalNominalBondLength, options);
  const unspecified = new Set(semantics.unspecifiedDoubleBondIndices);
  const kekuleBondOrders = nativeBondOrderResolution(molecule.atoms, molecule.bonds).kekuleOrders;
  // V3000 is needed for dative bonds; adjacent three-digit V2000 counts are supported.
  if (semantics.dativeBondIndices.length > 0) {
    return {
      contents: markV3000UnspecifiedDoubleBonds(
        write("v3000", {
          fromDocFrame: true, warnings, kekuleBondOrders, placeholderAtoms,
          spellLabel: nativeSingleHeavyElementLabelValence
        }).contents,
        unspecified
      ),
      format: "molfile-v3000"
    };
  }
  return {
    contents: markV2000UnspecifiedDoubleBonds(
      write("v2000", {
        fromDocFrame: true, warnings, kekuleBondOrders, placeholderAtoms,
        spellLabel: nativeSingleHeavyElementLabelValence
      }).contents,
      unspecified
    ),
    format: "molfile-v2000"
  };
}

/** Preserve the verified raw CTAB's E/Z intent, then normalize only external output. */
export function externalIdentityMolfile(built: BuiltSmilesDocument): string {
  const nominal = typeof built.molecule.style.bondLengthPx === "number"
    ? built.molecule.style.bondLengthPx : CLI_DEFAULT_BOND_LENGTH_PX;
  return identityMolfile(built.molecule, sourceBondSemantics(built.identityMolfile), undefined, nominal).contents;
}

/** Regenerate the current graph, preserving legacy stored-only unknown E/Z flags only when the
 * regenerated connection table matches the stored one. Trusting the stored molfile without this
 * comparison would hide agent chemical edits. Native either flags take precedence.
 */
function uncheckedCurrentMoleculeIdentityMolfile(molecule: MoleculeObject, warnings: string[] = []) {
  const currentDativeIndices = molecule.bonds.flatMap((bond, index) => isDativeBond(bond) ? [index] : []);
  const storedSemantics = sourceBondSemantics(molecule.structure);
  const current = { unspecifiedDoubleBondIndices: [], dativeBondIndices: currentDativeIndices };
  // Native stereo intent is authoritative even after coordinates are edited. The legacy
  // stored-only compatibility path below remains for documents predating the native field.
  const eitherDoubleBondCount = molecule.bonds.filter((bond) => bond.order === "double" && bond.stereo === "either").length;
  if (eitherDoubleBondCount > 0) {
    warnings.push(`E/Z unspecified for ${eitherDoubleBondCount} double bond(s); the 2D drawing necessarily shows one geometry`);
    return identityMolfile(molecule, current, warnings);
  }
  if (storedSemantics.unspecifiedDoubleBondIndices.length === 0) return identityMolfile(molecule, current, warnings);
  const candidate = identityMolfile(molecule, {
    unspecifiedDoubleBondIndices: storedSemantics.unspecifiedDoubleBondIndices,
    dativeBondIndices: currentDativeIndices
  });
  // Ignore title/header and line-ending differences, but compare every CTAB field, including
  // coordinates, charge, atom labels, bond order and wedge/hash stereo. Styling does not alter them.
  const connectionTable = (contents: string) => {
    const lines = contents.replace(/\r\n?/g, "\n").trimEnd().split("\n");
    const countsIndex = lines.findIndex((line) => /\bV(?:2000|3000)\b/.test(line));
    return countsIndex < 0 ? undefined : lines.slice(countsIndex).join("\n");
  };
  if (connectionTable(candidate.contents) === connectionTable(molecule.structure)) {
    warnings.push(`E/Z unspecified for ${storedSemantics.unspecifiedDoubleBondIndices.length} double bond(s); the 2D drawing necessarily shows one geometry`);
    // Collect any writer warnings on the final path exactly once.
    return identityMolfile(molecule, {
      unspecifiedDoubleBondIndices: storedSemantics.unspecifiedDoubleBondIndices,
      dativeBondIndices: currentDativeIndices
    }, warnings);
  }
  warnings.push("Stored unknown E/Z flags could not be verified against the edited graph; reported double-bond stereochemistry follows current coordinates.");
  return identityMolfile(molecule, current, warnings);
}

/** Equal canonical strings cannot reveal a loss already present in their common molfile.
 * Compare the drawing against RDKit's reparsed atom states before accepting an identity source.
 */
export async function currentMoleculeIdentityMolfile(
  molecule: MoleculeObject,
  warnings: string[] = [],
  exportWarnings: import("@chemdraft/export-engine").ExportWarning[] = []
) {
  installNodeEngines();
  const result = uncheckedCurrentMoleculeIdentityMolfile(molecule, warnings);
  const atomWarnings = await assertEngineAtomStates(molecule, computeStructureIdentifiers, result.contents);
  // This pass verifies atom states. General serialization notices (such as expanded labels)
  // belong to the writer, not to an extra SMILES export performed only for validation.
  exportWarnings.push(...atomWarnings.filter((warning) =>
    warning.code === "export.smiles_charge_separated" || warning.code === "export.invalid_structure"));
  return result;
}

/** Restyling scales coordinates, so refresh the verified stored CTAB as well. In particular,
 * unknown E/Z flags must survive a scale change rather than being mistaken for a graph edit.
 */
export async function documentWithPhysicalStyle(document: ChemDraftDocument, warnings: ExportWarning[] = []): Promise<ChemDraftDocument> {
  const sources = new Map<string, { canonical: string; semantics: SourceBondSemantics }>();
  for (const page of document.pages) for (const molecule of page.objects) {
    if (molecule.type !== "molecule") continue;
    const verified = await currentMoleculeIdentityMolfile(molecule);
    sources.set(molecule.id, { canonical: await canonicalSmiles(verified.contents, "input"),
      semantics: sourceBondSemantics(verified.contents) });
  }
  const styleWarnings: { code: string; message: string }[] = [];
  let styled = applyDocumentStyle(document, styleWarnings);
  warnings.push(...styleWarnings.map((warning) => ({ ...warning, severity: "warning" as const })));
  for (const page of styled.pages) for (const molecule of page.objects) {
    if (molecule.type !== "molecule") continue;
    const source = sources.get(molecule.id)!;
    const serialized = identityMolfile(molecule, source.semantics);
    await assertCanonicalIdentity(source.canonical, serialized.contents);
    styled = replaceMolecule(styled, { ...molecule, structure: serialized.contents, structureFormat: serialized.format });
  }
  return styled;
}

class UnsupportedMolfileLabelError extends Error {}

export function stereoCenterCounts(
  centers: ReadonlyArray<{ isStereoCenter: boolean; descriptor: "R" | "S" | "unspecified" }>
): { stereoCenters: number; unspecifiedStereoCenters: number } {
  return {
    stereoCenters: centers.filter((center) =>
      center.isStereoCenter && center.descriptor !== "unspecified"
    ).length,
    unspecifiedStereoCenters: centers.filter((center) =>
      center.isStereoCenter && center.descriptor === "unspecified"
    ).length
  };
}

/**
 * Convert a SMILES string to a ChemDraft-ready 2D depiction. RDKit is preferred; OpenChemLib is
 * used only after an explicit RDKit failure, which is preserved in the returned warnings.
 */
export async function depictSmiles(
  smiles: string,
  options?: DepictionRequestOptions
): Promise<SmilesDepictionResult> {
  const normalized = normalizedSmilesInput(smiles);
  // Layout-free input admission remains cheap and preserves the existing typed error contract.
  // The worker applies the same radicals opt-in again, so neither side can admit a radical alone.
  try { await rejectOversizedSmiles(normalized, options?.radicals === "verified"); } catch (error) {
    if (error instanceof InputLimitError || error instanceof UnsupportedMolfileLabelError ||
      isRadicalRepresentationRefusal(error) || isRdkitNotConfiguredError(error)) throw error;
  }
  return depictSmilesWithDeadline(normalized, options);
}

/**
 * Refuse a depiction that carries a radical when the caller did not opt in to radicals. When RDKit read
 * the input graph, its radical counts decide (they were already refused if any), and only a radical the
 * molfile states explicitly is refused: a lone H, D or T in the molfile is H2, D2 or T2 ([HH], [2HH])
 * when the input graph says so. Without the input graph every form a molfile states a radical in counts.
 */
function refuseUnrequestedRadical(molfile: string, smiles: string, inputStates?: readonly RadicalAtomState[]): void {
  const radical = inputStates
    ? inputStates.some(atom => atom.radicals > 0) || molfileDescribesRadical(molfile, { impliedHydrogenRadicals: false })
    : molfileDescribesRadical(molfile);
  if (radical) {
    throw new UnsupportedMolfileLabelError(`SMILES "${smiles}" contains a radical; this command does not accept radicals.`);
  }
}

/** Worker entry only. Publish a complete identity-checked fallback before trying CoordGen. */
export async function depictSmilesInWorker(
  smiles: string,
  onStandard: (result: SmilesDepictionResult) => void,
  options: { standardOnly?: boolean; radicals?: "verified" } & DepictionEngineAvailability = {}
): Promise<SmilesDepictionResult> {
  const normalizedSmiles = normalizedSmilesInput(smiles);
  // Radicals are refused unless the caller opted in; stereo and nmr never do.
  const admitRadicals = options.radicals === "verified";
  let inputStates: RadicalAtomState[] | undefined;
  try {
    if (options.rdkitLoadFailure === undefined) inputStates = await rejectOversizedSmiles(normalizedSmiles, admitRadicals);
  } catch (error) {
    if (error instanceof UnsupportedMolfileLabelError || error instanceof InputLimitError ||
      isRadicalRepresentationRefusal(error) || isRdkitNotConfiguredError(error)) throw error;
    // Preserve the normal depiction path: it reports the RDKit failure and may still use OCL.
  }
  const ocl = options.oclLoadFailure === undefined ? await import("@chemdraft/ocl-adapter") : undefined;
  const warnings = options.oclLoadFailure === undefined ? [] :
    [`OpenChemLib failed to load: ${options.oclLoadFailure}; stereo center counts are unavailable.`];
  const countsFor = (molfile: string) => ocl ? stereoCenterCounts(ocl.perceiveStereoCentersFromMolfile(molfile)) :
    { stereoCenters: 0, unspecifiedStereoCenters: 0 };
  let rdkitFailure: unknown;

  try {
    if (options.rdkitLoadFailure !== undefined) throw new Error(`RDKit failed to load: ${options.rdkitLoadFailure}`);
    installNodeEngines();
    // All validation below is synchronous apart from lazy loading (already installed here). The
    // standard result must be ready before the optional synchronous CoordGen call can start.
    const sourceCanonicalSmiles = await canonicalSmiles(normalizedSmiles, "input");
    const molfile = await generateSmiles2DMolfile(normalizedSmiles, {
      ...options,
      onStandardMolfile: (standard) => {
        assertMolfileHasKnownBondOrders(standard);
        if (!admitRadicals) refuseUnrequestedRadical(standard, normalizedSmiles, inputStates);
        const depiction = pastedStructureDepictionFromMolfile(standard, { radicals: admitRadicals });
        rejectOversizedDepiction(depiction);
        onStandard({ depiction, molfile: standard, engine: "rdkit",
          ...countsFor(standard),
          ...sourceBondSemantics(standard), sourceCanonicalSmiles,
          identityVerifiedByRdkit: true, warnings: [...warnings] });
      }
    });
    if (!admitRadicals) refuseUnrequestedRadical(molfile, normalizedSmiles, inputStates);
    const depiction = pastedStructureDepictionFromMolfile(molfile, { radicals: admitRadicals });
    rejectOversizedDepiction(depiction);
    const counts = countsFor(molfile);
    const semantics = sourceBondSemantics(molfile);
    await assertCanonicalIdentity(sourceCanonicalSmiles, molfile);
    return {
      depiction,
      molfile,
      engine: "rdkit",
      ...counts,
      sourceCanonicalSmiles,
      identityVerifiedByRdkit: true,
      ...semantics,
      warnings: [...warnings]
    };
  } catch (error) {
    if (error instanceof UnsupportedMolfileLabelError || error instanceof InputLimitError ||
      isRadicalRepresentationRefusal(error)) throw error;
    // A missing platform loader is an application configuration error, not a chemistry failure.
    // Falling back here would make a broken CLI report a successful OCL render.
    if (isRdkitNotConfiguredError(error)) {
      throw error;
    }
    rdkitFailure = error;
  }

  if (!ocl) throw rdkitFailure;
  // Decided before OpenChemLib reads the input: it would drop a radical it does not perceive.
  refuseUnverifiableFallbackRadical(normalizedSmiles, inputStates, admitRadicals, rdkitFailure);
  try {
    const fallback = ocl.depictSmiles2D(normalizedSmiles);
    // The fallback is never identity-verified for radicals: refuse any radical it describes, in every
    // form a molfile states one (M  RAD, atom-block code 4, RAD=, a lone zero-valence H/D/T).
    if (!admitRadicals) refuseUnrequestedRadical(fallback.molfile, normalizedSmiles, inputStates);
    else if (molfileDescribesRadical(fallback.molfile)) {
      throw new UnsupportedMolfileLabelError(
        `SMILES "${normalizedSmiles}" contains a radical, which ChemDraft accepts only from a verified RDKit depiction, and RDKit failed: ${errorMessage(rdkitFailure)}`
      );
    }
    let depiction: PastedStructureDepiction;
    try {
      depiction = pastedStructureDepictionFromMolfile(fallback.molfile);
    } catch {
      // V2000 has fixed-width coordinates. Very large OCL layouts can still be carried through
      // losslessly via its structured result, exactly as desktop SMILES paste does.
      depiction = structuredOclDepiction(fallback);
    }
    rejectOversizedDepiction(depiction);
    const counts = stereoCenterCounts(ocl.perceiveStereoCentersFromMolfile(fallback.molfile));
    const semantics = sourceBondSemantics(fallback.molfile);
    const [inputCanonicalSmiles, outputCanonicalSmiles] = await Promise.all([
      options.rdkitLoadFailure === undefined ? optionalCanonicalSmiles(normalizedSmiles) : undefined,
      options.rdkitLoadFailure === undefined ? optionalCanonicalSmiles(fallback.molfile) : undefined
    ]);
    if (
      inputCanonicalSmiles !== undefined &&
      outputCanonicalSmiles !== undefined &&
      inputCanonicalSmiles !== outputCanonicalSmiles
    ) {
      throw new Error(`identity changed: ${inputCanonicalSmiles} -> ${outputCanonicalSmiles}`);
    }
    const sourceCanonicalSmiles = inputCanonicalSmiles ?? outputCanonicalSmiles;
    const identityVerifiedByRdkit = inputCanonicalSmiles !== undefined && outputCanonicalSmiles !== undefined;
    const identityWarnings = !identityVerifiedByRdkit
      ? ["RDKit could not canonicalize the OpenChemLib fallback input/output pair; identity was not RDKit-verified."]
      : [];
    return {
      depiction,
      molfile: fallback.molfile,
      engine: "ocl",
      ...counts,
      sourceCanonicalSmiles,
      identityVerifiedByRdkit,
      ...semantics,
      warnings: [
        `RDKit depiction failed; used OpenChemLib fallback: ${errorMessage(rdkitFailure)}`,
        ...identityWarnings
      ]
    };
  } catch (oclError) {
    if (oclError instanceof UnsupportedMolfileLabelError || oclError instanceof InputLimitError ||
      isRadicalRepresentationRefusal(oclError)) {
      throw oclError;
    }
    throw new Error(
      `Unable to render SMILES "${normalizedSmiles}": RDKit: ${errorMessage(rdkitFailure)}; OpenChemLib: ${errorMessage(oclError)}`
    );
  }
}

export function finitePositive(value: number, label: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${label} must be a finite number greater than zero.`);
  }
  return value;
}

export function finiteNonNegative(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${label} must be a finite, non-negative number.`);
  }
  return value;
}

/** Validate a requested raster width and return the finite value unchanged. */
export function validateRasterWidth(width: number, flag: string): number {
  const rasterWidth = finitePositive(width, flag);
  if (rasterWidth < MIN_RASTER_WIDTH || rasterWidth > MAX_RASTER_WIDTH) {
    throw new Error(
      `${flag} must be between ${MIN_RASTER_WIDTH} and ${MAX_RASTER_WIDTH} pixels; received ${rasterWidth}.`
    );
  }
  return rasterWidth;
}

function moleculeFromDocument(document: ChemDraftDocument): MoleculeObject {
  const molecule = document.pages[0]?.objects.find((object): object is MoleculeObject => object.type === "molecule");
  if (!molecule) {
    throw new Error("The SMILES depiction did not produce a molecule object.");
  }
  return molecule;
}

function includePoint(bounds: Bounds, x: number, y: number, expansion = 0): void {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(expansion)) return;
  bounds.minX = Math.min(bounds.minX, x - expansion);
  bounds.minY = Math.min(bounds.minY, y - expansion);
  bounds.maxX = Math.max(bounds.maxX, x + expansion);
  bounds.maxY = Math.max(bounds.maxY, y + expansion);
}

function numericAttribute(attrs: Record<string, PageSvgAttributeValue>, name: string): number | undefined {
  const value = attrs[name];
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value !== "string" || value.trim().length === 0) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function strokeExpansion(attrs: Record<string, PageSvgAttributeValue>): number {
  return (numericAttribute(attrs, "stroke-width") ?? 0) / 2;
}

/** The classes of an unlabelled carbon's join, drawn as a path of straight-sided pieces (`includePlannedGeometry`). */
const JUNCTION_CLASSES = new Set(["native-carbon-junction", "native-carbon-junction-effect-source"]);

function includePointList(bounds: Bounds, points: string, expansion: number): void {
  for (const point of points.trim().split(/\s+/)) {
    const [x, y] = point.split(",").map(Number);
    if (x !== undefined && y !== undefined) includePoint(bounds, x, y, expansion);
  }
}

/**
 * Read actual line/polygon geometry from the layout engine's page plan. This deliberately consumes
 * the shared plan instead of reproducing wedge, hash, multiple-bond, or junction rendering math.
 */
function includePlannedGeometry(bounds: Bounds, fragment: PageSvgFragment): void {
  if (fragment.kind === "text") return;
  const className = typeof fragment.attrs.class === "string" ? fragment.attrs.class : "";
  if (HIT_TARGET_CLASSES.has(className)) return;

  const expansion = strokeExpansion(fragment.attrs);
  if (fragment.tag === "line") {
    const x1 = numericAttribute(fragment.attrs, "x1");
    const y1 = numericAttribute(fragment.attrs, "y1");
    const x2 = numericAttribute(fragment.attrs, "x2");
    const y2 = numericAttribute(fragment.attrs, "y2");
    if (x1 !== undefined && y1 !== undefined) includePoint(bounds, x1, y1, expansion);
    if (x2 !== undefined && y2 !== undefined) includePoint(bounds, x2, y2, expansion);
  } else if (fragment.tag === "polygon" || fragment.tag === "polyline") {
    const points = fragment.attrs.points;
    if (typeof points === "string") includePointList(bounds, points, expansion);
  } else if (fragment.tag === "path" && JUNCTION_CLASSES.has(className) && typeof fragment.attrs.d === "string") {
    // An unlabelled carbon's join (#655 b r18): straight-sided pieces, "M x y L x y ... Z", whose corners hold its ink.
    const numbers = fragment.attrs.d.replace(/[MLZ]/g, " ").trim().split(/\s+/).map(Number);
    for (let index = 0; index + 1 < numbers.length; index += 2) includePoint(bounds, numbers[index]!, numbers[index + 1]!, expansion);
  } else if (fragment.tag === "circle") {
    const cx = numericAttribute(fragment.attrs, "cx");
    const cy = numericAttribute(fragment.attrs, "cy");
    const radius = numericAttribute(fragment.attrs, "r");
    if (cx !== undefined && cy !== undefined && radius !== undefined) {
      includePoint(bounds, cx, cy, radius + expansion);
    }
  } else if (fragment.tag === "ellipse") {
    const cx = numericAttribute(fragment.attrs, "cx");
    const cy = numericAttribute(fragment.attrs, "cy");
    const rx = numericAttribute(fragment.attrs, "rx");
    const ry = numericAttribute(fragment.attrs, "ry");
    if (cx !== undefined && cy !== undefined && rx !== undefined && ry !== undefined) {
      includePoint(bounds, cx - rx, cy - ry, expansion);
      includePoint(bounds, cx + rx, cy + ry, expansion);
    }
  }

  fragment.children.forEach((child) => includePlannedGeometry(bounds, child));
}

/** Visible bounds for the first page, including every molecule label and native text object. */
export function documentVisualBounds(document: ChemDraftDocument, includeObjectFrames = false): Bounds {
  const bounds: Bounds = {
    minX: Number.POSITIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY
  };

  const page = document.pages[0];
  if (!page) throw new Error("The render document has no page.");

  for (const object of page.objects) {
    // Groups reference children in this same flat array and render no geometry of their own.
    // Their stored frames must not enlarge the crop; each child is measured below.
    if (object.type === "group") continue;
    if (includeObjectFrames && object.type !== "molecule" && object.type !== "text") {
      // Native object frames conservatively include art paths which are not line/polygon fragments.
      const cx = object.x + object.width / 2, cy = object.y + object.height / 2;
      const radius = Math.hypot(object.width, object.height) / 2;
      includePoint(bounds, cx, cy, radius);
    }
    if (object.type === "molecule") {
      object.atoms.forEach((atom) => includePoint(bounds, atom.x, atom.y));
      planMoleculeAtomLabels(object).forEach((plan) => {
        const halo = plan.backgroundVisible ? atomLabelHaloWidthPx(plan.drawingStyle) / 2 : 0;
        includePoint(
          bounds,
          plan.anchor.x + plan.layout.bounds.x,
          plan.anchor.y + plan.layout.bounds.y,
          halo
        );
        includePoint(
          bounds,
          plan.anchor.x + plan.layout.bounds.x + plan.layout.bounds.width,
          plan.anchor.y + plan.layout.bounds.y + plan.layout.bounds.height,
          halo
        );
      });
    } else if (object.type === "text") {
      // The box, and any line painted past it (#766): text is never clipped to its stored frame.
      const drawn = textVisualBoundsForPageFit(object);
      includePoint(bounds, drawn.x, drawn.y);
      includePoint(bounds, drawn.x + drawn.width, drawn.y + drawn.height);
    }
  }

  planPageSvgRender(page).fragments.forEach((fragment) => includePlannedGeometry(bounds, fragment));

  if (![bounds.minX, bounds.minY, bounds.maxX, bounds.maxY].every(Number.isFinite)) {
    throw new Error("The document has no finite visual bounds.");
  }
  return bounds;
}

function svgNumber(value: number): string {
  return Number(value.toFixed(3)).toString();
}

function rewriteSvgRootToViewBox(
  svg: string,
  viewBox: RenderedSmiles["viewBox"],
  background: RenderBackground
): string {
  const rootPattern = /<svg\s+([^>]*?)width="[^"]+"\s+height="[^"]+"\s+viewBox="[^"]+"([^>]*)>/;
  let rewritten = svg.replace(
    rootPattern,
    `<svg $1width="${svgNumber(viewBox.width)}" height="${svgNumber(viewBox.height)}" viewBox="${svgNumber(viewBox.x)} ${svgNumber(viewBox.y)} ${svgNumber(viewBox.width)} ${svgNumber(viewBox.height)}"$2>`
  );
  if (rewritten === svg) {
    throw new Error("Could not crop SVG: the exported root dimensions were not found.");
  }

  if (background === "white") {
    rewritten = rewritten.replace(
      /(<svg[^>]*>\n)\s*<rect\s+[^>]*fill="#ffffff"\s*\/>/,
      `$1  <rect x="${svgNumber(viewBox.x)}" y="${svgNumber(viewBox.y)}" width="${svgNumber(viewBox.width)}" height="${svgNumber(viewBox.height)}" fill="#ffffff" />`
    );
  }
  return rewritten;
}

/** First-page crop in native coordinates, shared by native build reports and SVG export. */
function documentContentViewBox(
  document: ChemDraftDocument,
  padding: number,
  includeObjectFrames = false,
  style: FigureStyle = "fit"
): RenderedSmiles["viewBox"] {
  const bounds = style === "document" && document.pages[0]?.objects.length === 0
    ? { minX: 0, minY: 0, maxX: 0, maxY: 0 } : documentVisualBounds(document, includeObjectFrames);
  const contentPadding = style === "document" ? DocumentStyleScale.marginPt / DocumentStyleScale.pointsPerUnit : finiteNonNegative(padding, "Padding");
  return {
    x: bounds.minX - contentPadding,
    y: bounds.minY - contentPadding,
    width: Math.max(1, bounds.maxX - bounds.minX + contentPadding * 2),
    height: Math.max(1, bounds.maxY - bounds.minY + contentPadding * 2)
  };
}

export function documentPhysicalSize(document: ChemDraftDocument) {
  return documentStylePointBounds(documentContentViewBox(document, 0, false, "document"));
}

/** Crop an exported document SVG to all visible first-page content plus requested padding. */
export function cropDocumentSvgToContent(
  svg: string,
  document: ChemDraftDocument,
  padding: number,
  background: RenderBackground,
  includeObjectFrames = false,
  style: FigureStyle = "fit"
): { svg: string; viewBox: RenderedSmiles["viewBox"] } {
  const viewBox = documentContentViewBox(document, padding, includeObjectFrames, style);
  const cropped = rewriteSvgRootToViewBox(svg, viewBox, background);
  return style === "document" ? documentStyleSvg(cropped, viewBox) : { svg: cropped, viewBox };
}

/** Rasterize an SVG to a PNG whose output width is measured in pixels. */
export function svgToPng(svg: string, width: number, style: FigureStyle = "fit", dpi = DocumentStyleScale.defaultDpi as number): Uint8Array {
  if (style === "document") {
    if (!Number.isFinite(dpi) || dpi < DocumentStyleScale.minDpi || dpi > DocumentStyleScale.maxDpi) throw new Error("DPI must be between 72 and 1200.");
    // resvg resolves pt at its configured DPI; no fitTo transform is applied.
    const font = rasterFontOptions(svg);
    return new Resvg(svg, { dpi, ...(font ? { font } : {}) }).render().asPng();
  }
  const pngWidth = validateRasterWidth(width, "PNG width");
  // A stand-in for Arial where it is missing (rasterFonts.ts); undefined keeps the defaults.
  const font = rasterFontOptions(svg);
  return new Resvg(svg, {
    fitTo: { mode: "width", value: Math.round(pngWidth) },
    ...(font ? { font } : {})
  }).render().asPng();
}

export interface BuildSmilesDocumentOptions {
  style?: FigureStyle;
  name?: string;
  bondLength?: number;
  /** A drawing style read from elsewhere (a CDXML style reference); its bond length wins. */
  drawingStyle?: Partial<NativeDrawingStyle>;
  /**
   * Leave the radical dots to a caller that lays the molecule out again (a reaction component), so
   * they are placed once, where they are drawn, and only that placement is reported. The radicals
   * themselves are still verified here.
   */
  deferRadicalDots?: boolean;
}

export interface BuiltSmilesDocument {
  layout?: string;
  name: string;
  smiles: string;
  document: ChemDraftDocument;
  molecule: MoleculeObject;
  engine: DepictionEngine;
  stereoCenters: number;
  unspecifiedStereoCenters: number;
  unspecifiedDoubleBonds: number;
  dativeBonds: number;
  sourceCanonicalSmiles?: string;
  identityVerifiedByRdkit: boolean;
  identityMolfile: string;
  warnings: string[];
}

/** Build a one-molecule ChemDraft document from SMILES using the desktop insertion workflow. */
export async function buildSmilesDocument(
  smiles: string,
  options: BuildSmilesDocumentOptions = {}
): Promise<BuiltSmilesDocument> {
  const trimmedSmiles = normalizedSmilesInput(smiles);

  const name = options.name ?? "structure";
  const bondLength = options.style === "document" ? DocumentStylePreset.drawing.bondLengthPx
    : finitePositive(options.bondLength ?? CLI_DEFAULT_BOND_LENGTH_PX, "Bond length");
  // Only this coordinate-less SMILES entry point substitutes an authored layout. Native
  // documents and molfile readers retain their supplied coordinates.
  installNodeEngines();
  const template = await structureTemplateForSmiles(trimmedSmiles, templateCanonicalize).catch(() => undefined);
  // An authored template places no radical dots and its atom order is its own, so only input RDKit
  // read as closed-shell takes it; any other input takes the main path, which draws and verifies each
  // radical atom by atom, or refuses it.
  const templateStates = template ? await rejectOversizedSmiles(trimmedSmiles, true) : undefined;
  if (template && templateStates && !templateStates.some(atom => atom.radicals > 0)) {
    let document = createEmptyDocument({ title: name });
    const page = document.pages[0]!;
    let molecule = structureTemplateMolecule(template, {
      document, centre: { x: page.width / 2, y: page.height / 2 },
      style: { ...(options.style === "document" ? stylePresetToObjectStyle(DocumentStylePreset) : {}),
        bondLengthPx: CLI_DEFAULT_BOND_LENGTH_PX }
    });
    document = applyPatches(document, [
      { op: "addObject", pageId: page.id, object: molecule },
      { op: "setSelection", pageId: page.id, objectIds: [molecule.id] }
    ]);
    // Match the ordinary CLI SMILES path's explicit sizing and document-style conversion.
    if (Math.abs(bondLength - CLI_DEFAULT_BOND_LENGTH_PX) > 0.0001) {
      document = applyMoleculeTargetBondLength(document, [molecule.id], bondLength);
      molecule = moleculeFromDocument(document);
    }
    if (options.style === "document") {
      document = applyDocumentStyle(document);
      molecule = moleculeFromDocument(document);
    }
    if (options.drawingStyle !== undefined) {
      document = applyMoleculeDrawingStyle(document, [molecule.id], options.drawingStyle);
      molecule = moleculeFromDocument(document);
    }
    const sourceCanonicalSmiles = await canonicalSmiles(trimmedSmiles, "input");
    await assertCanonicalIdentity(sourceCanonicalSmiles, molecule.structure);
    await assertRadicalCountsPreserved(trimmedSmiles, await engineRadicalAtoms(trimmedSmiles), molecule.structure, molecule);
    const ocl = await import("@chemdraft/ocl-adapter");
    return { name, smiles: trimmedSmiles, document, molecule, layout: `template:${template.id}`,
      engine: "rdkit", ...stereoCenterCounts(ocl.perceiveStereoCentersFromMolfile(molecule.structure)),
      unspecifiedDoubleBonds: 0, dativeBonds: 0, sourceCanonicalSmiles,
      identityVerifiedByRdkit: true, identityMolfile: molecule.structure, warnings: [] };
  }
  const depicted = await depictSmiles(trimmedSmiles, { radicals: "verified" });
  // RDKit's own reading of the input's radicals, compared with the final drawing below in every case.
  // A fallback depiction made because RDKit failed to load has no RDKit reading to compare with.
  const inputRadicals = await engineRadicalAtoms(trimmedSmiles).catch((error: unknown) => {
    if (isRdkitNotConfiguredError(error)) throw error;
    return undefined;
  });
  const depiction = depictionWithInputRadicals(trimmedSmiles, depicted.depiction, inputRadicals);
  let document = createEmptyDocument({ title: name });
  const page = document.pages[0];
  if (!page) throw new Error("The render document has no page.");
  document = insertSmilesMolecule(
    document,
    { x: page.width / 2, y: page.height / 2 },
    {
      ...depiction,
      bonds: depiction.bonds.map((bond, index) =>
        depicted.unspecifiedDoubleBondIndices.includes(index) ? { ...bond, stereo: "either" as const } : bond)
    },
    trimmedSmiles,
    // Radical dots are placed once below, beside the final, resized atoms.
    { openUnspecifiedDoubleBonds: true, bondLengthPx: CLI_DEFAULT_BOND_LENGTH_PX, radicals: true, deferRadicalDots: true,
      ...(options.style === "document" ? { objectStyle: stylePresetToObjectStyle(DocumentStylePreset) } : {}) }
  );
  let molecule = moleculeFromDocument(document);
  molecule = withDativeBondStyles(molecule, depicted.dativeBondIndices);
  document = replaceMolecule(document, molecule);
  // Retain the CLI's established mean-then-median scaling and rounding for identical output.
  if (Math.abs(bondLength - CLI_DEFAULT_BOND_LENGTH_PX) > 0.0001) {
    document = applyMoleculeTargetBondLength(document, [molecule.id], bondLength);
    molecule = moleculeFromDocument(document);
  }
  if (options.style === "document") {
    document = applyDocumentStyle(document);
    molecule = moleculeFromDocument(document);
  }
  if (options.drawingStyle !== undefined) {
    document = applyMoleculeDrawingStyle(document, [molecule.id], options.drawingStyle);
    molecule = moleculeFromDocument(document);
  }

  const writerWarnings: string[] = [];
  const serialized = identityMolfile(molecule, depicted, writerWarnings);
  // Native flags and the stored connection table both retain the input's unspecified E/Z.
  molecule = {
    ...molecule,
    structureFormat: serialized.format,
    structure: serialized.contents
  };
  document = replaceMolecule(document, molecule);
  if (depicted.sourceCanonicalSmiles !== undefined) {
    await assertCanonicalIdentity(depicted.sourceCanonicalSmiles, serialized.contents);
  }

  const warnings = [...depicted.warnings, ...writerWarnings];
  await assertRadicalCountsPreserved(trimmedSmiles, inputRadicals, serialized.contents, molecule);
  if (molecule.atoms.some(atom => (atom.markRadicals ?? 0) > 0)) {
    if (depicted.engine !== "rdkit" || !depicted.identityVerifiedByRdkit || !depicted.sourceCanonicalSmiles) {
      throw new Error("Unable to verify a radical: RDKit did not verify the input's identity.");
    }
    if (!options.deferRadicalDots) {
      // Place the dots once, at their native size beside the final atom coordinates after scaling;
      // any default-placement warning is recorded on the molecule and reported here alike. As in a
      // reaction scheme, no dot is held on the page: each stays beside its own atom, even past the
      // page edge, as its atom does; the output is cropped to the content.
      const placed = placeRadicalDotsForMolecule(document, molecule.id, { unbounded: true });
      document = placed.document;
      molecule = moleculeFromDocument(document);
      warnings.push(...placed.warnings);
      verifyRadicalMarks(molecule, document.pages[0]!.objects);
    }
    await assertEngineAtomStates(molecule, computeStructureIdentifiers, serialized.contents);
  }
  if (depicted.unspecifiedDoubleBondIndices.length > 0) {
    warnings.push(
      `E/Z unspecified for ${depicted.unspecifiedDoubleBondIndices.length} double bond(s); the 2D drawing necessarily shows one geometry`
    );
  }

  return {
    name,
    smiles: trimmedSmiles,
    document,
    molecule,
    engine: depicted.engine,
    stereoCenters: depicted.stereoCenters,
    unspecifiedStereoCenters: depicted.unspecifiedStereoCenters,
    unspecifiedDoubleBonds: depicted.unspecifiedDoubleBondIndices.length,
    dativeBonds: depicted.dativeBondIndices.length,
    sourceCanonicalSmiles: depicted.sourceCanonicalSmiles,
    identityVerifiedByRdkit: depicted.identityVerifiedByRdkit,
    identityMolfile: serialized.contents,
    warnings
  };
}

/** Render a SMILES string to a cropped SVG, PNG, and the reusable ChemDraft document model. */
export async function renderSmilesToAssets(
  smiles: string,
  options: RenderSmilesOptions = {}
): Promise<RenderedSmiles> {
  const name = options.name ?? "structure";
  const width = finitePositive(options.width ?? DEFAULT_WIDTH, "PNG width");
  const bondLength = finitePositive(options.bondLength ?? CLI_DEFAULT_BOND_LENGTH_PX, "Bond length");
  const padding = finiteNonNegative(options.padding ?? DEFAULT_PADDING, "Padding");
  const background = options.background ?? "white";
  if (background !== "white" && background !== "transparent") {
    throw new Error(`Background must be "white" or "transparent", received "${String(background)}".`);
  }

  const built = await buildSmilesDocument(smiles, {
    name, bondLength, style: options.style
  });
  const { document, molecule } = built;

  await ensureSvgFontsLoaded(document);
  const exported = exportDocumentToSvg(document, {
    background: background === "white" ? "#ffffff" : "transparent"
  });
  const cropped = cropDocumentSvgToContent(exported.contents, document, padding, background, false, options.style);
  // Drawn when first read, so SVG-only output never depends on a font for the PNG (rasterFonts.ts).
  let png: Uint8Array | undefined;

  return {
    name,
    smiles: built.smiles,
    svg: cropped.svg,
    get png() {
      return png ??= svgToPng(cropped.svg, width, options.style, options.dpi);
    },
    engine: built.engine,
    layout: built.layout,
    stereoCenters: built.stereoCenters,
    unspecifiedStereoCenters: built.unspecifiedStereoCenters,
    unspecifiedDoubleBonds: built.unspecifiedDoubleBonds,
    warnings: [...built.warnings, ...exported.warnings.map((warning) => warning.message)],
    document,
    molecule,
    viewBox: cropped.viewBox
  };
}

export const renderDefaults = {
  width: DEFAULT_WIDTH,
  padding: DEFAULT_PADDING,
  bondLength: CLI_DEFAULT_BOND_LENGTH_PX,
  background: "white" as const
};
