import {
  applyPatches,
  atomicNumberForElementSymbol,
  atomImpliedRadicalCount,
  elementSymbolForAtomicNumber,
  type ChemDraftDocument,
  type DocumentObject,
  type DocumentPage,
  type ElectronMarkObject,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { parseMolfileGraph } from "@chemdraft/clipboard-adapter";
import type { ExportWarning } from "@chemdraft/export-engine";
import { planNativeRadicalDots, radicalDotOverlapsAtomText } from "@chemdraft/layout-engine";
import { moleculeSmiles, type ComputeStructureIdentifiers } from "./moleculeSmiles";
import { drawnRadicalCount, elementDrawsRadicals, isRadicalDrawingElement } from "./radicalRepresentationRule";
import { phase4Timestamp } from "./shared";

export { drawnRadicalCount, elementDrawsRadicals, isRadicalDrawingElement };

export interface RadicalAtomState {
  radicals: number;
}

type EngineAtom = Partial<Record<"nRad" | "z", number>>;
type EngineGraph = { defaults?: { atom?: EngineAtom }; molecules?: { atoms?: EngineAtom[] }[] };

/** Read RDKit's per-atom radical electron counts in input order, including hydrogen atoms kept in the graph. */
export function radicalAtomStatesFromEngineJson(json: string): RadicalAtomState[] {
  return radicalAtomStatesFromEngineGraph(JSON.parse(json) as EngineGraph);
}

/** The same reading as `radicalAtomStatesFromEngineJson`, from an already parsed engine graph. */
export function radicalAtomStatesFromEngineGraph(graph: EngineGraph): RadicalAtomState[] {
  const fallback = graph.defaults?.atom?.nRad ?? 0;
  return (graph.molecules?.[0]?.atoms ?? []).map(atom => ({ radicals: atom.nRad ?? fallback }));
}

/**
 * Each atom's atomic number and drawn radical count (`drawnRadicalCount`: every metal closed-shell),
 * as RDKit reads the graph. Desktop single SMILES paste only (depicted with radicals: "verified").
 */
export function radicalAtomCountsFromEngineGraph(graph: EngineGraph): RadicalAtomCount[] {
  const defaults = graph.defaults?.atom;
  return (graph.molecules?.[0]?.atoms ?? []).map(atom => {
    const atomicNumber = atom.z ?? defaults?.z ?? 6;
    return { atomicNumber, radicals: drawnRadicalCount(atomicNumber, atom.nRad ?? defaults?.nRad ?? 0) };
  });
}

export class RadicalRepresentationError extends Error {
  override readonly name = "RadicalRepresentationError";
  readonly radicalRepresentationRefusal = true;
}

export function isRadicalRepresentationRefusal(error: unknown): error is RadicalRepresentationError {
  return error instanceof Error && (error as Partial<RadicalRepresentationError>).radicalRepresentationRefusal === true;
}

export function refuseUnrepresentableRadicals(states: readonly RadicalAtomState[]): void {
  const index = states.findIndex(atom => atom.radicals > 2);
  if (index !== -1) {
    throw new RadicalRepresentationError(
      `Atom ${index + 1} carries ${states[index]!.radicals} radical electrons; ChemDraft can draw at most two unpaired electrons on one atom.`
    );
  }
}

function radicalElectrons(count: number): string {
  return `${count} radical electron${count === 1 ? "" : "s"}`;
}

/** One atom's atomic number and radical electron count, as RDKit reads it (or as a drawing carries it). */
export interface RadicalAtomCount {
  atomicNumber: number;
  radicals: number;
}

/**
 * Compare RDKit's per-atom radical counts on the input SMILES with the drawing's (`output` undefined
 * when RDKit could not read the drawing back), whether or not either side carries a radical. Canonical
 * SMILES cannot be relied on for this: [Cu] canonicalizes to [Cu] with or without its unpaired
 * electron, and RDKit's molblock omits the radical of an atom with no default valence ([Cu], [Ga+]).
 * Desktop single SMILES paste only (the CLI keeps its own copy, without the metal rule). Radicals are compared atom by atom, so the
 * drawing's atoms must correspond one to one, in order and element, with the input's. When they do
 * not (a different atom count or order), a radical-bearing input is refused, because a radical moved
 * to another atom of the same element would otherwise pass; closed-shell input passes only if the
 * drawing carries no radical either. A difference is refused, naming the atom.
 */
export function compareRadicalAtomCounts(
  smiles: string,
  input: readonly RadicalAtomCount[],
  output: readonly RadicalAtomCount[] | undefined,
  drawnElements: readonly string[] = []
): void {
  // Callers may pass RDKit's raw counts: a metal is closed-shell on both sides (`drawnRadicalCount`).
  const ruled = (atoms: readonly RadicalAtomCount[]) => atoms.map(atom => ({ ...atom, radicals: drawnRadicalCount(atom.atomicNumber, atom.radicals) }));
  input = ruled(input);
  output = output && ruled(output);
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
 * What in a SMILES text only RDKit's reading can check for radicals, named with its atom number and
 * 1-based character position, or undefined when nothing does. Atoms outside brackets are organic-subset
 * atoms, closed-shell by definition; a bracket atom may be a radical ([CH3], [Cl], [Na]) and a CXSMILES
 * "|" field may state one. A bracket metal never needs the reading: it is never drawn as a radical
 * (`isRadicalDrawingElement`). A plain character scan, not a parser, so nothing (a ring-closure "%",
 * whitespace) hides a bracket from it; it decides nothing about valence or hydrogens (AGENTS.md section 8).
 */
export function smilesTextNeedingRadicalReading(smiles: string): string | undefined {
  let atomNumber = 0;
  for (const match of smiles.matchAll(/\[[^\]]*\]?|\||Cl|Br|[BCNOPSFI*bcnops]/g)) {
    const token = match[0];
    const position = `at character ${match.index + 1}`;
    if (token === "|") return `the CXSMILES "|" ${position} ("${smiles.slice(match.index).trim()}")`;
    atomNumber += 1;
    if (!token.startsWith("[")) continue;
    const symbol = /^\[\d*(se|as|te|[A-Z][a-z]?|[bcnops])/.exec(token)?.[1];
    const element = symbol && symbol[0]!.toUpperCase() + symbol.slice(1);
    const atomicNumber = element ? atomicNumberForElementSymbol(element) : undefined;
    if (atomicNumber !== undefined && !isRadicalDrawingElement(atomicNumber)) continue;
    return `atom ${atomNumber}${element ? ` (${element})` : ""}, the bracket "${token}" ${position}`;
  }
  return undefined;
}

/**
 * Whether a molfile describes a radical anywhere ChemDraft reads one: an `M  RAD` entry, a V2000
 * atom-block radical charge code (4), a V3000 `RAD=` field, a singlet radical code, or a lone,
 * neutral H, D or T with no stated hydrogens, which carries one unpaired electron
 * (`atomImpliedRadicalCount`). A molfile the parser cannot read is judged on its radical fields alone.
 * `impliedHydrogenRadicals: false` leaves out the lone H, D or T, for a caller that knows from the
 * input graph that it is H2, D2 or T2 ([HH], [2HH], [3HH]), which a molfile writes as a lone atom.
 * `closedShellMetals` (desktop single SMILES paste only) ignores a radical stated on a metal, which is
 * never drawn (`elementDrawsRadicals`).
 */
export function molfileDescribesRadical(
  molfile: string,
  options: { impliedHydrogenRadicals?: boolean; closedShellMetals?: boolean } = {}
): boolean {
  let graph: ReturnType<typeof parseMolfileGraph>;
  try {
    graph = parseMolfileGraph(molfile);
  } catch {
    return /^M {2}RAD\b|\bRAD=[1-9]/m.test(molfile);
  }
  if (graph.warnings.some(warning => warning.code === "clipboard.radical_singlet_unsupported")) return true;
  const bonds = graph.bonds as unknown as readonly MoleculeBond[];
  const implied = options.impliedHydrogenRadicals !== false;
  // With `closedShellMetals`, a radical stated on a metal ([Sn] in Cl[Sn]Cl: RDKit writes `M  RAD`) is never drawn.
  return graph.atoms.some(atom => ((atom.markRadicals ?? 0) > 0 && (options.closedShellMetals !== true || elementDrawsRadicals(atom.element))) ||
    (implied && atomImpliedRadicalCount(atom as unknown as MoleculeAtom, bonds) > 0));
}

/**
 * Carry a lone, neutral H, D or T's implied unpaired electron (zero valence, `atomImpliedRadicalCount`)
 * as an explicit radical mark, as every other radical the depiction carries; its stated zero hydrogen
 * count keeps the zero valence in the writers. Atoms without one are returned unchanged.
 */
export function promoteImpliedHydrogenRadicals(atoms: readonly MoleculeAtom[], bonds: readonly MoleculeBond[]): MoleculeAtom[] {
  return atoms.map(atom => {
    const implied = atomImpliedRadicalCount(atom, bonds);
    return implied > 0 ? { ...atom, markRadicals: implied, hydrogenCount: 0 } : atom;
  });
}

/**
 * Supply editable marks for the part of each atom's radical count the page does not carry yet. Each
 * dot sits at its default spot beside its own atom and is never moved to avoid text. With
 * `unbounded`, nothing keeps a dot on the page: an atom at or past the page edge keeps its dot beside
 * it, off the page. On a page, a dot that would leave it is held at the page edge instead. After
 * placement, every dot is checked once against every atom of every molecule on the page (this
 * molecule at its current coordinates included; `radicalDotOverlapsAtomText`); a dot that covers an
 * atom, or lies nearer another atom or another atom's label than its own atom, stays where it is and
 * gets a warning naming its atom. Crowding never refuses a valid structure. `besideLabels` (desktop
 * single SMILES paste only) puts a labelled atom's dot just outside its label (`planNativeRadicalDots`).
 */
export interface RadicalDotPlacementOptions {
  unbounded?: boolean;
  besideLabels?: boolean;
}

export function radicalDotMarksForMolecule(
  page: DocumentPage,
  molecule: MoleculeObject,
  options?: RadicalDotPlacementOptions
): { marks: ElectronMarkObject[]; warnings: string[] } {
  const marks: ElectronMarkObject[] = [];
  const warnings: string[] = [];
  const plans = planNativeRadicalDots(molecule, page.objects, options?.unbounded === true ? "unbounded" : page,
    options?.besideLabels === true ? { besideLabels: true } : undefined);
  if (plans.length === 0) return { marks, warnings };
  const ids = new Set(page.objects.map(object => object.id));
  ids.add(molecule.id);
  // Every molecule on the page, with this one at the coordinates its dots were planned for.
  const pageMolecules = [molecule, ...page.objects.filter((object): object is MoleculeObject =>
    object.type === "molecule" && object.id !== molecule.id)];
  for (const plan of plans) {
    const atom = molecule.atoms[plan.atomIndex]!;
    if (plan.crowded) {
      warnings.push(`No spot on the page clears the other marks for radical dot ${plan.ordinal} of atom ${plan.atomIndex + 1} (${atom.element}), ` +
        "so the dot overlaps another mark near the atom; the radical is kept and the dot stays anchored to that atom.");
    } else if (plan.clamped) {
      warnings.push(`Radical dot ${plan.ordinal} of atom ${plan.atomIndex + 1} (${atom.element}) is held at the page edge ` +
        `(the atom is at or near the page edge), ${Math.round(plan.distancePx)} px from the atom; ` +
        "the radical is kept and the dot stays anchored to that atom.");
    } else if (plan.distant) {
      warnings.push(`Radical dot ${plan.ordinal} of atom ${plan.atomIndex + 1} (${atom.element}) could not be placed beside its atom ` +
        `(the atom is at or past the page edge, or other marks are in the way), so it sits ${Math.round(plan.distancePx)} px from the atom; ` +
        "the radical is kept and the dot stays anchored to that atom.");
    } else if (plan.defaulted) {
      warnings.push(`No free spot was found beside atom ${plan.atomIndex + 1} (${atom.element}) for its radical dot, ` +
        "so the dot was placed at a default position next to the atom and may overlap its label or bonds; the radical is kept.");
    }
    if (radicalDotOverlapsAtomText(plan, pageMolecules, { moleculeId: molecule.id, atomId: atom.id })) {
      warnings.push(radicalDotOverlapWarning(atom.element, plan.atomIndex, plan.ordinal));
    }
    let id = `${molecule.id}_${atom.id}_radical_${plan.ordinal}`;
    while (ids.has(id)) id += "_";
    ids.add(id);
    marks.push({
      id, type: "electron-mark", markKind: "radical-dot",
      x: plan.x, y: plan.y, width: plan.width, height: plan.height, rotation: 0,
      style: { source: "chemdraft-native-charge" },
      anchor: { kind: "atom", objectId: molecule.id, atomId: atom.id },
      atomAssociation: "explicit"
    });
  }
  return { marks, warnings };
}

/** The warning for a radical dot that may be read with an atom or atom label on the page, naming its atom (S1). */
export function radicalDotOverlapWarning(element: string, atomIndex: number, ordinal: number): string {
  return `Radical dot on ${element}${atomIndex + 1} may overlap nearby text (dot ${ordinal} of that atom covers an atom, or lies ` +
    "nearer another atom or another atom's label than its own atom); the dot was not moved, the radical is kept and the dot " +
    "stays anchored to that atom.";
}

/** Every overlap warning `molecule`'s radical dots could carry, one per radical electron. */
export function possibleRadicalDotOverlapWarnings(molecule: MoleculeObject): string[] {
  return molecule.atoms.flatMap((atom, index) => Array.from({ length: Math.max(0, atom.markRadicals ?? 0) },
    (_, ordinal) => radicalDotOverlapWarning(atom.element, index, ordinal + 1)));
}

/**
 * Check the radical dots anchored to `molecule` against every molecule among `objects`, where they
 * stand now (`radicalDotOverlapsAtomText`), and return an overlap warning for each dot that needs
 * one. Each atom's dots are numbered in page order. For a caller that moves placed dots, such as a
 * grid that lays out molecules after their dots were placed.
 */
export function radicalDotOverlapWarnings(objects: readonly DocumentObject[], molecule: MoleculeObject): string[] {
  const molecules = [molecule, ...objects.filter((object): object is MoleculeObject => object.type === "molecule" && object.id !== molecule.id)];
  const counts = new Map<string, number>();
  const warnings: string[] = [];
  for (const object of objects) {
    if (object.type !== "electron-mark" || object.markKind !== "radical-dot") continue;
    const { anchor } = object;
    if (anchor.kind !== "atom" || anchor.objectId !== molecule.id || anchor.atomId === undefined) continue;
    const atomIndex = molecule.atoms.findIndex(atom => atom.id === anchor.atomId);
    if (atomIndex === -1) continue;
    const ordinal = (counts.get(anchor.atomId) ?? 0) + 1;
    counts.set(anchor.atomId, ordinal);
    if (radicalDotOverlapsAtomText(object, molecules, { moleculeId: molecule.id, atomId: anchor.atomId })) {
      warnings.push(radicalDotOverlapWarning(molecule.atoms[atomIndex]!.element, atomIndex, ordinal));
    }
  }
  return warnings;
}

/** The compatibility code a radical dot placed at its default position records on its molecule. */
export const RADICAL_MARK_DEFAULT_PLACEMENT_CODE = "smiles.radical_mark_default_placement";

/** Record radical-dot placement warnings on the molecule's compatibility record, as reported. */
export function recordRadicalPlacementWarnings(molecule: MoleculeObject, warnings: readonly string[]): MoleculeObject {
  if (warnings.length === 0) return molecule;
  return {
    ...molecule,
    compatibility: {
      ...molecule.compatibility,
      unknown: molecule.compatibility?.unknown ?? {},
      warnings: [...molecule.compatibility?.warnings ?? [],
        ...warnings.map(message => ({ code: RADICAL_MARK_DEFAULT_PLACEMENT_CODE, message }))]
    }
  };
}

/**
 * Add the radical dots a molecule on the document's page still needs, at the molecule's current
 * coordinates (`unbounded`: not held on the page; see `radicalDotMarksForMolecule`), and record
 * each default-placement warning on the molecule's compatibility record. The same warnings are returned, so a caller reporting them states exactly what the document records.
 */
export function placeRadicalDotsForMolecule(
  document: ChemDraftDocument,
  moleculeId: string,
  options?: RadicalDotPlacementOptions
): { document: ChemDraftDocument; warnings: string[] } {
  const pageIndex = document.pages.findIndex(page => page.objects.some(object => object.id === moleculeId));
  const page = document.pages[pageIndex];
  const molecule = page?.objects.find((object): object is MoleculeObject => object.id === moleculeId && object.type === "molecule");
  if (!page || !molecule) throw new Error(`Molecule "${moleculeId}" is not on any page.`);
  const { marks, warnings } = radicalDotMarksForMolecule(page, molecule, options);
  if (marks.length === 0) return { document, warnings };
  const recorded = recordRadicalPlacementWarnings(molecule, warnings);
  const pages = document.pages.map((candidate, index) => index !== pageIndex ? candidate : {
    ...candidate, objects: candidate.objects.map(object => object === molecule ? recorded : object)
  });
  return {
    document: applyPatches({ ...document, pages }, marks.map(object => ({ op: "addObject" as const, pageId: page.id, object })),
      { now: phase4Timestamp }),
    warnings
  };
}

/**
 * After pasted objects are moved into place (`before` is the document as inserted, `after` the same
 * objects moved): re-place, beside its atoms where they now stand, each inserted molecule's radical
 * dots that were placed automatically before the move, and record the placement warnings of the final
 * spot instead of those of the first. A repeat paste is inserted over the previous one and then
 * offset, so dots placed there would dodge the previous paste's dots and warn about its atoms. Dots
 * are re-placed only when they sit exactly where `radicalDotMarksForMolecule` put them before the
 * move, so a dot a user placed (a copied molecule's, say) is moved with its molecule and kept.
 * Desktop single SMILES paste only: its dots were placed with `besideLabels`, and are re-placed so.
 */
export function replaceMovedRadicalDots(
  before: ChemDraftDocument,
  after: ChemDraftDocument,
  insertedIds: readonly string[]
): ChemDraftDocument {
  const inserted = new Set(insertedIds);
  const patches: Parameters<typeof applyPatches>[1] = [];
  for (const page of after.pages) {
    const pageBefore = before.pages.find(candidate => candidate.id === page.id);
    if (!pageBefore) continue;
    for (const molecule of page.objects) {
      if (molecule.type !== "molecule" || !inserted.has(molecule.id) || !molecule.atoms.some(atom => (atom.markRadicals ?? 0) > 0)) continue;
      const moleculeBefore = pageBefore.objects.find((object): object is MoleculeObject => object.id === molecule.id && object.type === "molecule");
      const dotIds = new Set(pageBefore.objects.filter(object => inserted.has(object.id) && object.type === "electron-mark" &&
        object.markKind === "radical-dot" && object.anchor.kind === "atom" && object.anchor.objectId === molecule.id).map(object => object.id));
      if (!moleculeBefore || dotIds.size === 0) continue;
      const planned = radicalDotMarksForMolecule({ ...pageBefore, objects: pageBefore.objects.filter(object => !dotIds.has(object.id)) },
        moleculeBefore, { besideLabels: true }).marks;
      const placedAutomatically = planned.length === dotIds.size && planned.every(mark => pageBefore.objects.some(object =>
        dotIds.has(object.id) && object.type === "electron-mark" && object.anchor.kind === "atom" && object.anchor.atomId === mark.anchor.atomId &&
        object.x === mark.x && object.y === mark.y && object.width === mark.width && object.height === mark.height));
      if (!placedAutomatically) continue;
      const { marks, warnings } = radicalDotMarksForMolecule({ ...page, objects: page.objects.filter(object => !dotIds.has(object.id)) }, molecule,
        { besideLabels: true });
      // The warnings recorded for the first spot give way to those of the final one.
      const previous = molecule.compatibility?.warnings ?? [];
      const kept = previous.filter(warning => warning.code !== RADICAL_MARK_DEFAULT_PLACEMENT_CODE);
      const recorded = recordRadicalPlacementWarnings(molecule.compatibility && kept.length !== previous.length
        ? { ...molecule, compatibility: { ...molecule.compatibility, warnings: kept } } : molecule, warnings);
      patches.push(...[...dotIds].map(objectId => ({ op: "removeObject" as const, objectId })),
        ...(recorded === molecule ? []
          : [{ op: "updateObject" as const, objectId: molecule.id, changes: { compatibility: recorded.compatibility } }]),
        ...marks.map(object => ({ op: "addObject" as const, pageId: page.id, object })));
    }
  }
  return patches.length ? applyPatches(after, patches, { now: phase4Timestamp }) : after;
}

function carriesRadical(mark: ElectronMarkObject): boolean {
  return mark.markKind === "radical-dot" || (mark.markKind === "charge" && mark.radical === true);
}

export function verifyRadicalMarks(molecule: MoleculeObject, objects: readonly DocumentObject[]): void {
  const counts = new Map(molecule.atoms.map(atom => [atom.id, 0]));
  for (const object of objects) {
    if (object.type !== "electron-mark" || !carriesRadical(object)) continue;
    const { anchor } = object;
    if (anchor.kind !== "atom" || anchor.objectId !== molecule.id) continue;
    const count = anchor.atomId === undefined ? undefined : counts.get(anchor.atomId);
    if (count === undefined) {
      throw new RadicalRepresentationError(
        `Radical dot "${object.id}" is anchored to atom "${anchor.atomId}", which molecule "${molecule.id}" does not have.`
      );
    }
    counts.set(anchor.atomId!, count + 1);
  }
  for (const [index, atom] of molecule.atoms.entries()) {
    const radicals = atom.markRadicals ?? 0;
    const dots = counts.get(atom.id)!;
    if (radicals !== dots) {
      throw new RadicalRepresentationError(
        `Atom ${index + 1} (${atom.element}) has ${radicals} radical electron${radicals === 1 ? "" : "s"} ` +
        `but ${dots} radical dot${dots === 1 ? "" : "s"}.`
      );
    }
  }
}

const IDENTITY_LOSS_CODES = [
  "export.smiles_radical_loss", "export.smiles_hydrogen_loss", "export.smiles_charge_loss",
  "export.smiles_isotope_loss", "export.smiles_element_loss", "export.smiles_atom_state_unverified"
];

/**
 * Require the engine to read back every drawn atom state. A lost radical, or atom states that could
 * not be verified on a molecule that draws radicals, is a radical refusal; any other loss (hydrogens,
 * charge, isotope, element) is an ordinary identity failure.
 */
export async function assertEngineAtomStates(
  molecule: MoleculeObject,
  computeStructureIdentifiers: ComputeStructureIdentifiers,
  molfile?: string
): Promise<ExportWarning[]> {
  const warnings: ExportWarning[] = [];
  await moleculeSmiles(molecule, 0, warnings, computeStructureIdentifiers, molfile, { requireEngineAtomStates: true });
  const loss = warnings.find(warning => IDENTITY_LOSS_CODES.includes(warning.code));
  if (loss) {
    const message = `Cannot verify chemical identity: ${loss.message}`;
    const radical = loss.code === "export.smiles_radical_loss" || (loss.code === "export.smiles_atom_state_unverified" &&
      molecule.atoms.some(atom => (atom.markRadicals ?? 0) > 0));
    throw radical ? new RadicalRepresentationError(message) : new Error(message);
  }
  return warnings;
}
