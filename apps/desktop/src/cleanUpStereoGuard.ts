import { molfileWritableBonds, type MoleculeObject } from "@chemdraft/chem-core";
import {
  expandNativeMoleculeLabelGroups, moleculeSmiles, nativeMoleculeUnspellableLabels, nativeSingleBondGraphMetadata,
  type ComputeStructureIdentifiers
} from "@chemdraft/document-workflow-core";
import { errorStatusText, isTransientEngineFailure, withoutRawEngineWording } from "./engineFailureStatus";

/**
 * Clean Up's stereo guard (AGENTS.md section 7: Clean Up moves coordinates only).
 *
 * Every structure Clean Up would change is read twice, as drawn and as laid out, with the reading
 * the user gets from Copy As SMILES: RDKit's isomeric SMILES of the molfile the SMILES export
 * writes (`moleculeSmiles`, the export itself, run through a recorder). The RDKit graph behind
 * those SMILES is read too, atom by atom and bond by bond in the export's own atom order (the drawn
 * atoms first, in document order, then the atoms of any abbreviation): each atom's chiral tag and
 * each double bond's cis/trans. If the SMILES, any atom's tag or any bond's cis/trans differ, the
 * structure keeps its drawing and the status names what would have changed: "it would reverse the
 * E/Z geometry of its N2=C3 double bond", "it would invert the stereocenter at C2". Comparing atom
 * by atom catches what the canonical SMILES cannot: a meso compound whose two centers both invert
 * reads the same SMILES. If RDKit cannot read a drawing, only structures with no drawn stereo
 * evidence may use a layout verified directly against the native atoms and bonds. If RDKit does
 * not load, the status says why. Atoms are named as "Show atom numbers" names them.
 */

/** Why Clean Up kept a molecule as drawn: its stereo would change, its stereo could not be read,
 *  or its layout would be worse than the drawing. */
export type CleanUpRefusal = "changed" | "unchecked" | "layout";

/** One molecule Clean Up kept as drawn. */
export interface CleanUpSkip {
  objectId: string;
  reason: CleanUpRefusal;
  /** What tidying it would have done, or why it could not be checked: the end of the status
   *  sentence that names the structure ("it would invert the stereocenter at C2"). */
  detail: string;
}

/** A structure's stereo as Copy As SMILES exports it. */
export interface CleanUpStereoReading {
  /** The isomeric SMILES Copy As SMILES writes. */
  smiles: string;
  /** Tetrahedral centers RDKit reads, by export atom index: RDKit's chiral tag, relative to the
   *  order of the atom's bonds in the export molfile (the same before and after a layout). */
  centers: ReadonlyMap<number, string>;
  /** Double bonds RDKit reads stereo for, keyed "i-j" by export atom indices (i < j): "cis" or
   *  "trans" between the lowest-indexed other neighbor at each end, or RDKit's own word ("either"
   *  for a double bond drawn with a substituent in line). */
  doubleBonds: ReadonlyMap<string, string>;
  /** Export atom index to the drawn atom's name ("C2"); an abbreviation's atoms are named by the
   *  drawn atom that carries the label. */
  atomNames: readonly string[];
  /** The molblock the export handed RDKit for this reading. */
  molblock: string;
}

export type CleanUpStereoReadResult = { ok: true; reading: CleanUpStereoReading } |
  { ok: false; detail: string; /** The engine failed during the read; the reading says nothing about the structure. */
    engineFailure?: true };
/** Reads one structure's stereo as Copy As SMILES exports it. Never throws. */
export type CleanUpStereoReader = (molecule: MoleculeObject) => Promise<CleanUpStereoReadResult>;

/** The status detail for a structure whose reading failed because the chemistry engine failed. */
export const CLEAN_UP_STEREO_ENGINE_FAILED =
  "the chemistry engine stopped while checking it and was restarted; run Clean Up again";

/** The status detail for a structure whose stereo reader could not be loaded at all. */
export const CLEAN_UP_STEREO_READER_UNAVAILABLE =
  "the structure checker couldn't load (RDKit did not initialize)";

// Match the 2D depiction worker's startup deadline.
export const CLEAN_UP_STEREO_LOAD_TIMEOUT_MS = 10_000;

export class CleanUpStereoEngineTimeoutError extends Error {}

/** Give each Clean Up attempt its own deadline while the shared engine load continues. */
export async function waitForCleanUpStereoEngine<T>(
  load: Promise<T>, engine: "RDKit" | "OpenChemLib", timeoutMs = CLEAN_UP_STEREO_LOAD_TIMEOUT_MS
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([load, new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new CleanUpStereoEngineTimeoutError(`Clean Up could not check stereochemistry: ${engine} did not finish loading`));
      }, timeoutMs);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

interface RdkitStereoJson {
  molecules?: { atoms?: { stereo?: string }[]; bonds?: { atoms?: number[]; stereo?: string; stereoAtoms?: number[] }[] }[];
}

/**
 * The reader for `compute` (RDKit's `computeStructureIdentifiers`, what Copy As SMILES uses) and
 * `parse` (RDKit's JSON for the very molblock the export handed it, parsed the same way: explicit
 * hydrogens kept). Results are cached per molecule object, except a reading that failed because the
 * engine failed: the engine replaces itself, so the next Clean Up reads the molecule again.
 */
export function createCleanUpStereoReader(
  compute: ComputeStructureIdentifiers, parse: (molblock: string) => string | undefined
): CleanUpStereoReader {
  const cache = new WeakMap<MoleculeObject, Promise<CleanUpStereoReadResult>>();
  return molecule => {
    let result = cache.get(molecule);
    if (!result) {
      const reading = readCleanUpStereo(molecule, compute, parse);
      result = reading;
      cache.set(molecule, reading);
      void reading.then(read => {
        if (!read.ok && read.engineFailure && cache.get(molecule) === reading) cache.delete(molecule);
      });
    }
    return result;
  };
}

async function readCleanUpStereo(
  molecule: MoleculeObject, compute: ComputeStructureIdentifiers, parse: (molblock: string) => string | undefined
): Promise<CleanUpStereoReadResult> {
  const warnings: Parameters<typeof moleculeSmiles>[2] = [];
  let readError: string | undefined;
  // An engine failure anywhere in the read, even one the export caught and fell back from.
  let engineFailed = false;
  const noteEngineFailure = (error: unknown) => { if (isTransientEngineFailure(error)) engineFailed = true; };
  const engineFailure: CleanUpStereoReadResult = { ok: false, detail: CLEAN_UP_STEREO_ENGINE_FAILED, engineFailure: true };
  const unreadable = (reason = readError ?? warnings.find(warning => warning.code === "export.invalid_structure")?.message
    ?? "RDKit returned no usable structure", overflow?: string): CleanUpStereoReadResult => {
    const bond = molecule.bonds.find(bond => bond.order === "unknown");
    if (bond) {
      const name = (id: string) => {
        const index = molecule.atoms.findIndex(atom => atom.id === id);
        return index < 0 ? id : `${molecule.atoms[index]!.element}${index + 1}`;
      };
      reason = `unknown-order bond ${name(bond.fromAtomId)}-${name(bond.toAtomId)}`;
    }
    if (engineFailed) return engineFailure;
    if (overflow && !bond) return { ok: false, detail: overflow };
    return { ok: false, detail: `the structure checker couldn't read this molecule (${withoutRawEngineWording(reason).replace(/\.$/, "")})` };
  };
  try {
    // The export records the molblock it handed RDKit and the SMILES RDKit wrote for it. Only that
    // route writes stereo; the native fallback writes none, so it cannot stand for the export.
    let molblock: string | undefined, engineSmiles: string | undefined;
    const recorded: ComputeStructureIdentifiers = async (input, options) => {
      const identifiers = await compute(input, options).catch(error => {
        noteEngineFailure(error);
        readError = errorStatusText(error);
        throw error;
      });
      molblock = input;
      engineSmiles = identifiers?.smiles;
      return identifiers;
    };
    const smiles = await moleculeSmiles(molecule, 0, warnings, recorded);
    if (!molblock?.includes("M  END") || !engineSmiles || smiles !== engineSmiles) {
      // The SMILES fallback may hide a V2000 writer failure before RDKit receives a molblock.
      if (!molblock && !readError) {
        const expanded = expandNativeMoleculeLabelGroups(molecule).molecule;
        // The bonds the V2000 writer counts: the writer's own rule, shared through chem-core.
        const writableBonds = (m: MoleculeObject) => molfileWritableBonds(m).length;
        const over = (what: "atoms" | "bonds", count: number, drawnCount: number) =>
          `the structure checker reads at most 999 ${what}, and this molecule has ${count.toLocaleString("en-US")}` +
          (count !== drawnCount ? " with its abbreviations expanded" : "");
        const bondCount = writableBonds(expanded);
        if (expanded.atoms.length > 999) return unreadable(undefined, over("atoms", expanded.atoms.length, molecule.atoms.length));
        if (bondCount > 999) return unreadable(undefined, over("bonds", bondCount, writableBonds(molecule)));
      }
      return unreadable();
    }
    const json = parse(molblock);
    const graph = json ? (JSON.parse(json) as RdkitStereoJson).molecules?.[0] : undefined;
    if (!graph?.atoms) return unreadable();
    const centers = new Map<number, string>();
    graph.atoms.forEach((atom, index) => { if (atom.stereo) centers.set(index, atom.stereo); });
    const neighbors = graph.atoms.map(() => [] as number[]);
    for (const bond of graph.bonds ?? []) {
      const [a, b] = bond.atoms ?? [];
      if (a === undefined || b === undefined) continue;
      neighbors[a]?.push(b);
      neighbors[b]?.push(a);
    }
    const doubleBonds = new Map<string, string>();
    for (const bond of graph.bonds ?? []) {
      const [a, b] = bond.atoms ?? [];
      if (a === undefined || b === undefined || !bond.stereo) continue;
      doubleBonds.set(`${Math.min(a, b)}-${Math.max(a, b)}`, normalizedBondStereo(a, b, bond.stereo, bond.stereoAtoms, neighbors));
    }
    return { ok: true, reading: { smiles, centers, doubleBonds, atomNames: exportAtomNames(molecule, graph.atoms.length), molblock } };
  } catch (error) {
    noteEngineFailure(error);
    return unreadable(errorStatusText(error));
  }
}

/** "cis" or "trans" between the lowest-indexed other neighbor at each end of the bond a=b, so two
 *  readings that chose different reference atoms still compare. */
function normalizedBondStereo(
  a: number, b: number, stereo: string, stereoAtoms: readonly number[] | undefined, neighbors: readonly (readonly number[])[]
): string {
  if ((stereo !== "cis" && stereo !== "trans") || stereoAtoms?.length !== 2) return stereo;
  let parity = stereo === "cis" ? 0 : 1;
  for (const [end, other] of [[a, b], [b, a]] as const) {
    const others = (neighbors[end] ?? []).filter(atom => atom !== other);
    const reference = Math.min(...others);
    const chosen = stereoAtoms.find(atom => others.includes(atom));
    if (chosen === undefined) return stereo;
    if (chosen !== reference) parity ^= 1;
  }
  return parity === 0 ? "cis" : "trans";
}

/** Export atom index to the name the status uses. */
function exportAtomNames(molecule: MoleculeObject, count: number): string[] {
  const drawn = molecule.atoms.map((atom, index) => `${atom.element}${index + 1}`);
  if (count <= drawn.length) return drawn.slice(0, count);
  const { molecule: expanded, expansions } = expandNativeMoleculeLabelGroups(molecule);
  const drawnIndex = new Map(molecule.atoms.map((atom, index) => [atom.id, index]));
  const host = new Map(expansions.flatMap(expansion => expansion.atomIds.map(id => [id, expansion.atomId] as const)));
  return Array.from({ length: count }, (_, index) => {
    if (index < drawn.length) return drawn[index]!;
    const hostIndex = drawnIndex.get(host.get(expanded.atoms[index]?.id ?? "") ?? "");
    return hostIndex === undefined ? `atom ${index + 1}` : drawn[hostIndex]!;
  });
}

/** A guard refusal with a detail explaining the failed check or naming the stereo change. */
export interface CleanUpStereoVerdict {
  reason: "changed" | "unchecked";
  detail: string;
}

/** Stereo evidence in the drawn model, including annotations retained from imports. */
export function cleanUpDrawingMayCarryStereo(molecule: MoleculeObject): boolean {
  if (molecule.chemistry?.stereochemistry.length) return true;
  const metadata = molecule.compatibility?.unknown;
  if (["cdxmlAtomStereochemistryByAtomId", "atomStereochemistryByAtomId", "stereochemistryByAtomId",
    "enhancedStereoByAtomId", "atomEnhancedStereoByAtomId", "cdxmlEnhancedStereoByAtomId"]
    .some(key => {
      const entries = metadata?.[key];
      return entries && typeof entries === "object" && Object.keys(entries).length > 0;
    })) return true;

  // Imported molfiles can retain atom parity or enhanced stereo in their stored source.
  if (molecule.structureFormat === "molfile-v2000") {
    const lines = molecule.structure.split(/\r?\n/);
    const count = Number(lines[3]?.slice(0, 3));
    if (lines.slice(4, 4 + count).some(line => /[1-9]/.test(line.slice(39, 42)))) return true;
  }
  if (molecule.structureFormat === "molfile-v3000" && (
    /\bMDLV30\/STE(?:ABS|REL\d*|RAC\d*)\b/i.test(molecule.structure) ||
    /\bCFG=[1-9]/.test(molecule.structure.split(/BEGIN ATOM|END ATOM/)[1] ?? "")
  )) return true;

  if (molecule.bonds.some(bond => {
    const style = bond.display?.bondStyle;
    return style === "wedge" || style === "hashed" || style === "wavy";
  })) return true;
  const geometryBonds = molecule.bonds.filter(bond => bond.order === "double" && bond.stereo !== "either");
  if (geometryBonds.length === 0) return false;
  const neighbors = new Map(molecule.atoms.map(atom => [atom.id, new Set<string>()]));
  for (const { fromAtomId, toAtomId } of molecule.bonds) {
    neighbors.get(fromAtomId)?.add(toAtomId);
    neighbors.get(toAtomId)?.add(fromAtomId);
  }
  return geometryBonds.some(bond =>
    (neighbors.get(bond.fromAtomId)?.size ?? 0) > 1 && (neighbors.get(bond.toAtomId)?.size ?? 0) > 1);
}

/** Verify the native chemistry of an unreadable drawing without inferring bond orders or valence. */
export function cleanUpNativeIdentityRefusal(before: MoleculeObject, after: MoleculeObject | undefined): string | undefined {
  if (!after || before.atoms.length !== after.atoms.length || before.bonds.length !== after.bonds.length) {
    return "it would change the number of atoms or bonds in the unreadable drawing";
  }
  for (const [i, atom] of before.atoms.entries()) {
    const next = after.atoms[i]!;
    if (atom.id !== next.id || atom.element !== next.element || atom.formalCharge !== next.formalCharge ||
      atom.isotope !== next.isotope || (atom.markRadicals ?? 0) !== (next.markRadicals ?? 0) ||
      atom.hydrogenCount !== next.hydrogenCount || atom.labelLiteral !== next.labelLiteral ||
      (atom.labelAsGroup ?? false) !== (next.labelAsGroup ?? false) || atom.schemeAbbreviation !== next.schemeAbbreviation || atom.labelBondSide?.side !== next.labelBondSide?.side ||
      atom.labelBondSide?.atomId !== next.labelBondSide?.atomId) {
      return `it would change atom ${atom.element}${i + 1} (${atom.id}) in the unreadable drawing`;
    }
  }
  for (const [i, bond] of before.bonds.entries()) {
    const next = after.bonds[i]!;
    if (bond.id !== next.id || bond.fromAtomId !== next.fromAtomId || bond.toAtomId !== next.toAtomId ||
      bond.order !== next.order || bond.stereo !== next.stereo || bond.display?.bondStyle !== next.display?.bondStyle) {
      return `it would change bond ${bond.id} in the unreadable drawing`;
    }
  }
  if (cleanUpDrawingMayCarryStereo(after)) return "it would introduce stereo into the unreadable drawing";
}

/**
 * Whether `after` (Clean Up's layout) may replace `before` (the drawing). Undefined when Copy As
 * SMILES writes the same isomeric SMILES for both and RDKit reads the same chiral tag at every atom
 * and the same cis/trans at every double bond. Otherwise "changed" with a detail naming each stereo
 * element that would change. An unreadable layout needs identical native chemistry and no drawn
 * stereo. With no reader the caller keeps the drawing.
 */
export async function cleanUpStereoVerdict(
  before: MoleculeObject, after: MoleculeObject, reader: CleanUpStereoReader | undefined,
  verifiedByNativeGraph?: Set<string>
): Promise<CleanUpStereoVerdict | undefined> {
  if (!reader) return { reason: "unchecked", detail: CLEAN_UP_STEREO_READER_UNAVAILABLE };
  const drawn = await reader(before);
  if (!drawn.ok) {
    if (cleanUpDrawingMayCarryStereo(before)) return { reason: "unchecked", detail: drawn.detail };
    const detail = cleanUpNativeIdentityRefusal(before, after);
    if (detail) return { reason: "changed", detail };
    verifiedByNativeGraph?.add(before.id);
    return undefined;
  }
  const laidOut = await reader(after);
  if (!laidOut.ok) return { reason: "unchecked", detail: laidOut.detail };
  const was = drawn.reading, now = laidOut.reading;
  if (was.smiles === now.smiles && sameEntries(was.centers, now.centers) && sameEntries(was.doubleBonds, now.doubleBonds)) return undefined;
  return { reason: "changed", detail: stereoChangeDetail(was, now) };
}

function sameEntries<K>(a: ReadonlyMap<K, string>, b: ReadonlyMap<K, string>): boolean {
  return a.size === b.size && [...a].every(([key, value]) => b.get(key) === value);
}

/** Each stereo element the two readings disagree on, as the end of a status sentence. */
function stereoChangeDetail(was: CleanUpStereoReading, now: CleanUpStereoReading): string {
  const name = (index: number) => was.atomNames[index] ?? `atom ${index + 1}`;
  const changes: string[] = [];
  const bondKeys = [...new Set([...was.doubleBonds.keys(), ...now.doubleBonds.keys()])]
    .sort((p, q) => { const [a, b] = p.split("-").map(Number), [c, d] = q.split("-").map(Number); return a! - c! || b! - d!; });
  // Only cis/trans and cw/ccw are a defined geometry; RDKit's other words ("either" for a bond
  // drawn in line, an unknown center) define none.
  const defined = (value: string | undefined, kinds: readonly string[]) => value !== undefined && kinds.includes(value);
  for (const key of bondKeys) {
    const before = was.doubleBonds.get(key), after = now.doubleBonds.get(key);
    if (before === after) continue;
    const [a, b] = key.split("-").map(Number);
    const bond = `its ${name(a!)}=${name(b!)} double bond`;
    const wasDefined = defined(before, ["cis", "trans"]), nowDefined = defined(after, ["cis", "trans"]);
    if (wasDefined && nowDefined) changes.push(`reverse the E/Z geometry of ${bond}`);
    else if (nowDefined) changes.push(`give ${bond} an E/Z geometry it is not drawn with`);
    else if (wasDefined) changes.push(`lose the E/Z geometry of ${bond}`);
    else changes.push(`change how the E/Z geometry of ${bond} is read`);
  }
  const centerKeys = [...new Set([...was.centers.keys(), ...now.centers.keys()])].sort((a, b) => a - b);
  for (const index of centerKeys) {
    const before = was.centers.get(index), after = now.centers.get(index);
    if (before === after) continue;
    const wasDefined = defined(before, ["cw", "ccw"]), nowDefined = defined(after, ["cw", "ccw"]);
    if (wasDefined && nowDefined) changes.push(`invert the stereocenter at ${name(index)}`);
    else if (nowDefined) changes.push(`make ${name(index)} a stereocenter it is not drawn as`);
    else if (wasDefined) changes.push(`lose the stereocenter at ${name(index)}`);
    else changes.push(`change how the stereocenter at ${name(index)} is read`);
  }
  if (changes.length === 0) return "tidying it would have changed the stereochemistry Copy As SMILES writes for it";
  const shown = changes.length > 4 ? [...changes.slice(0, 3), `change ${changes.length - 3} more stereo elements`] : changes;
  return `it would ${shown.length === 1 ? shown[0] : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`}`;
}

/**
 * How the status names each structure in `molecules` (a Clean Up's targets): its molecular formula,
 * with any R group, placeholder or abbreviation it is drawn with ("C13H19 with R1"), and, when
 * another target reads the same, where it is among them ("the leftmost C14H22").
 */
export function cleanUpStructureNames(molecules: readonly MoleculeObject[]): Map<string, string> {
  const base = new Map(molecules.map(molecule => [molecule.id, cleanUpStructureBaseName(molecule)]));
  const names = new Map<string, string>();
  const groups = new Map<string, MoleculeObject[]>();
  for (const molecule of molecules) {
    const key = base.get(molecule.id)!;
    groups.set(key, [...(groups.get(key) ?? []), molecule]);
  }
  for (const [label, group] of groups) {
    if (group.length === 1) { names.set(group[0]!.id, label); continue; }
    const centers = group.map(molecule => {
      const n = Math.max(1, molecule.atoms.length);
      return { id: molecule.id, x: molecule.atoms.reduce((sum, atom) => sum + atom.x, 0) / n,
        y: molecule.atoms.reduce((sum, atom) => sum + atom.y, 0) / n };
    });
    const spread = (axis: "x" | "y") => Math.max(...centers.map(c => c[axis])) - Math.min(...centers.map(c => c[axis]));
    const horizontal = spread("x") >= spread("y");
    const axis = horizontal ? "x" : "y";
    const ordered = [...centers].sort((p, q) => p[axis] - q[axis]);
    const [first, last, from] = horizontal ? ["leftmost", "rightmost", "left"] : ["topmost", "bottommost", "top"];
    ordered.forEach((center, rank) => {
      names.set(center.id, rank === 0 ? `the ${first} ${label}` : rank === ordered.length - 1 ? `the ${last} ${label}`
        : `the ${ORDINALS[rank] ?? `${rank + 1}th`} ${label} from the ${from}`);
    });
  }
  return names;
}

const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];

/** A structure's formula and the drawn labels the formula does not show. */
function cleanUpStructureBaseName(molecule: MoleculeObject): string {
  let formula: string | undefined;
  let labels: string[] = [];
  try {
    formula = nativeSingleBondGraphMetadata(molecule.atoms, molecule.bonds).formula || undefined;
    labels = [...new Set([...nativeMoleculeUnspellableLabels(molecule),
      ...expandNativeMoleculeLabelGroups(molecule).expansions.map(expansion => expansion.label)])];
  } catch {
    // A structure the formula writer cannot read is still named, by its size.
  }
  const head = formula ?? `the ${molecule.atoms.length}-atom structure`;
  return labels.length ? `${head} with ${labels.join(", ")}` : head;
}

/** Most structures one status names, sentence by sentence. */
const CLEAN_UP_SKIPS_NAMED = 3;

/**
 * The status for the structures Clean Up kept as drawn, one sentence each, naming the structure
 * among `molecules` (the Clean Up's targets as drawn); undefined when none were kept.
 */
export function cleanUpSkipStatus(skipped: readonly CleanUpSkip[], molecules: readonly MoleculeObject[], loadError?: string): string | undefined {
  const unique = skipped.filter((entry, index) => skipped.findIndex(other => other.objectId === entry.objectId) === index);
  if (unique.length === 0) return undefined;
  const loadFailure = loadError ? `the structure checker couldn't load (${loadError})` : CLEAN_UP_STEREO_READER_UNAVAILABLE;
  if (unique.every(entry => entry.detail === CLEAN_UP_STEREO_READER_UNAVAILABLE)) {
    return unique.length === 1
      ? `Clean Up skipped this structure: ${loadFailure}.`
      : `Clean Up skipped ${unique.length} structures: ${loadFailure}.`;
  }
  const names = cleanUpStructureNames(molecules);
  const sentences = unique.slice(0, CLEAN_UP_SKIPS_NAMED)
    .map(entry => {
      const name = names.get(entry.objectId) ?? "a structure";
      const detail = entry.detail === CLEAN_UP_STEREO_READER_UNAVAILABLE ? loadFailure : entry.detail;
      return entry.reason === "unchecked"
        ? `Clean Up skipped ${name}: ${detail}.`
        : `Clean Up left ${name} unchanged: ${detail}.`;
    });
  const more = unique.length - CLEAN_UP_SKIPS_NAMED;
  if (more > 0) sentences.push(`It also left ${more} more ${more === 1 ? "structure" : "structures"} unchanged.`);
  return sentences.join(" ");
}

/**
 * The reader Clean Up uses in the app: RDKit, loaded on first use (never at startup, AGENTS.md
 * section 13), through the same loader and identifier route as Copy As SMILES. Undefined when
 * RDKit cannot be loaded; the caller then keeps every proposed layout from replacing its drawing.
 */
export async function loadCleanUpStereoReader(onLoadError?: (message: string) => void): Promise<CleanUpStereoReader | undefined> {
  try {
    const { registerRdkitWasmLoader } = await import("./rdkitWasmLoader");
    registerRdkitWasmLoader();
    const [{ computeStructureIdentifiers }, { ensureRdkit }] = await Promise.all([
      import("@chemdraft/rdkit-adapter/identifiers"), import("@chemdraft/rdkit-adapter")
    ]);
    const rdkit = await ensureRdkit();
    return createCleanUpStereoReader(computeStructureIdentifiers, molblock => {
      const mol = rdkit.get_mol(molblock, JSON.stringify({ removeHs: false }));
      if (!mol) return undefined;
      try {
        return mol.get_json?.();
      } finally {
        mol.delete();
      }
    });
  } catch (error) {
    onLoadError?.(errorStatusText(error));
    return undefined;
  }
}
