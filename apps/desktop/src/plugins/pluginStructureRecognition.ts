import {
  atomIgnoresStatedHydrogenCount, ignoredHydrogenCountAtomKind, type ChemDraftDocument, type MoleculeAtom,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { parseMolfileGraph } from "@chemdraft/clipboard-adapter";
import { chemicalIdentityMolfile } from "@chemdraft/document-workflow-core";
import { atomDerivedHydrogenCount, nativeBondOrderResolution } from "@chemdraft/layout-engine";
import type { PluginProvidedImage, RecognitionWarning } from "@chemdraft/plugin-api";
import type { HostRecognitionOutcome } from "@chemdraft/plugin-host";

import { createNativeMolfileMolecule } from "../documentWorkflow";
import { hostRecognitionConfidenceTier, recognitionAgreementWarning } from "./recognitionAgreement";
import { loadRdkitWithAppLoader } from "./rdkitAppLoader";
import type {
  StructureRecognitionBond, StructureRecognitionEngineWarning, StructureRecognitionOutcome
} from "./structureRecognitionEngine";

export type RecognitionStructureValidator = (input: {
  format: "molfile-v2000" | "molfile-v3000";
  value: string;
}) => Promise<{ valid: boolean; errors: readonly { code: string; message: string }[]; warnings: readonly { code: string; message: string }[] }>;

const RESERVED_RECOGNITION_OBJECT_IDS = new Set<string>();

/** Validate and turn native MolScribe output into the SDK result a plugin may propose. Molfile parsing
 * and document geometry deliberately reuse the same import path as MOL paste; no recognition-specific
 * chemistry parser exists here. A recognized result also carries `hostReview` — the agreement-capped
 * confidence tier — which the plugin host keeps with the recognition and strips before the plugin sees
 * the result.
 *
 * `inspectStereo` reads the defined stereo of the reading and of the structure to insert, so that any
 * stereo lost between them is named (see `recognitionStereoLossWarnings`). Without an injected
 * validator both are the app's RDKit, loaded once for the two. A caller that injects its own validator
 * owns the chemistry engine and passes its own inspector, or none (unit tests of unrelated behaviour). */
export async function preparePluginStructureRecognition(
  outcome: Extract<StructureRecognitionOutcome, { status: "recognized" }>,
  image: PluginProvidedImage,
  document: ChemDraftDocument | undefined,
  validate?: RecognitionStructureValidator,
  inspectStereo?: RecognitionStereoInspector
): Promise<HostRecognitionOutcome> {
  const appChemistry = validate ? undefined : appRecognitionChemistry();
  validate ??= appChemistry!.validate;
  inspectStereo ??= appChemistry?.inspectStereo;
  if (!document?.pages[0]) {
    return { status: "failed", code: "invalidResult", message: "There is no open page for the recognized structure." };
  }
  const format = outcome.molfile.includes("V3000") ? "molfile-v3000" : "molfile-v2000";
  let validation: Awaited<ReturnType<RecognitionStructureValidator>>;
  try {
    validation = await validate({ format, value: outcome.molfile });
  } catch (error) {
    return {
      status: "failed",
      code: "invalidResult",
      message: `The recognized structure could not be validated: ${messageOf(error)}`
    };
  }
  if (!validation.valid) {
    return {
      status: "failed",
      code: "invalidResult",
      message:
        validation.errors[0]?.message ??
        "The recognized SMILES/MOL is invalid or could not be sanitized, so it was not proposed."
    };
  }

  let object: MoleculeObject;
  // What the shared MOL import would keep beyond element, position and charge, and this path
  // deliberately does not: radicals and stated hydrogen counts. The proposal is one addObject patch,
  // which cannot carry the radical-dot marks a radical needs to survive commit normalization, and
  // a recognition result's chemistry stays what it was before the importer read them (AGENTS.md
  // section 7); both stay in the stored molfile and the reviewer is told.
  let radicalAtoms: string[] = [];
  let hydrogenCountAtoms: string[] = [];
  try {
    const page = document.pages[0];
    const at = { x: page.width / 2, y: page.height / 2 };
    const graph = parseMolfileGraph(outcome.molfile);
    const named = (atom: { id: string; element: string }) =>
      `atom ${Number(/(\d+)$/.exec(atom.id)?.[1] ?? Number.NaN) || atom.id} (${atom.element})`;
    radicalAtoms = graph.atoms.filter((atom) => atom.markRadicals).map(named);
    const stripped = {
      ...graph,
      atoms: graph.atoms.map(({ markRadicals: _radicals, hydrogenCount: _hydrogens, ...atom }) => atom)
    };
    // The import keeps a stated count only where it differs from the one the atom derives; a
    // trial import tells which of this molfile's counts that is. The proposal draws no radicals,
    // so the trial has none either: a count is judged against the atom as drawn.
    const radicalFree = { ...graph, atoms: graph.atoms.map(({ markRadicals: _radicals, ...atom }) => atom) };
    const trial = createNativeMolfileMolecule(document, at, outcome.molfile, format, radicalFree);
    const unstored = trial.atoms.map(({ hydrogenCount: _stated, ...rest }) => rest as MoleculeAtom);
    const resolution = nativeBondOrderResolution(unstored, trial.bonds);
    hydrogenCountAtoms = trial.atoms.flatMap((atom, index) => {
      if (atom.hydrogenCount === undefined) return [];
      const hydrogens = `${atom.hydrogenCount} hydrogen${atom.hydrogenCount === 1 ? "" : "s"}`;
      // The wording paste uses: what ChemDraft derives for an element atom, and why a label that
      // carries no count cannot take the stated one.
      if (atomIgnoresStatedHydrogenCount(atom, trial.bonds)) {
        return [`${named(atom)} states ${hydrogens}, which ${ignoredHydrogenCountAtomKind(atom, trial.bonds)} cannot carry: only 0 counts`];
      }
      const derived = atomDerivedHydrogenCount(unstored[index]!, trial.bonds, unstored, resolution);
      return [`${named(atom)} states ${hydrogens}${derived === undefined ? "" : `, ChemDraft derives ${derived}`}`];
    });
    object = createNativeMolfileMolecule(document, at, outcome.molfile, format, stripped);
  } catch (error) {
    return {
      status: "failed",
      code: "invalidResult",
      message: `The recognized SMILES/MOL is invalid or unsanitized: ${messageOf(error)}`
    };
  }

  // What the shared MOL import could not carry into native geometry (radicals, isotopes, unsupported
  // fields) must reach the reviewer rather than vanish into object metadata (AGENTS.md §5.7).
  const importWarnings: RecognitionWarning[] = (object.compatibility?.warnings ?? [])
    .filter((warning) => warning.code !== "clipboard.molfile_imported")
    .map((warning) => ({ code: `import.${warning.code}`, message: warning.message }));
  // The proposal draws atoms with element, position, and charge (and isotope) only. Radicals stay
  // in the stored molfile but are not drawn, so say so before the user accepts. The molfile's text
  // is checked as well as the reader's result: an M  RAD line the reader refuses never gets here.
  if (radicalAtoms.length > 0 || /^M {2}RAD\b/m.test(outcome.molfile) || /\bRAD=[1-9]/.test(outcome.molfile)) {
    importWarnings.push({
      code: "import.radicals_not_drawn",
      message: "The recognized structure has radicals" +
        `${radicalAtoms.length > 0 ? ` (${radicalAtoms.join(", ")})` : ""}; they are kept in the structure data but not drawn.`
    });
  }
  if (hydrogenCountAtoms.length > 0) {
    importWarnings.push({
      code: "import.hydrogen_counts_not_drawn",
      message: `The recognized structure states hydrogen counts ChemDraft does not apply (${hydrogenCountAtoms.join("; ")}); ` +
        "they are kept in the structure data but not applied to the drawing."
    });
  }
  if (/^M {2}ISO\b/m.test(outcome.molfile) || /\bMASS=\d/.test(outcome.molfile)) {
    importWarnings.push({
      code: "import.isotopes_not_drawn",
      message: "The recognized structure has isotope labels; they are kept in the structure data but not drawn."
    });
  }
  object = recognitionObject(document, object);
  // The engine recognized the image at several sizes. When they disagreed — or the image was too small
  // to read at more than one — say so first: MolScribe's confidence alone was measured to be as high
  // on wrong answers as on right ones.
  const agreementWarning = recognitionAgreementWarning(outcome.agreement);
  const agreementWarnings: RecognitionWarning[] = agreementWarning ? [agreementWarning] : [];
  // What the engine itself could not keep in the returned reading (a stereo mark dropped while an
  // abbreviation was expanded) comes next: chemistry is never changed quietly (AGENTS.md §7, §4.5).
  const engineWarnings = recognitionEngineWarnings(outcome.warnings);
  // Then any stereo the reading had that the structure to insert lost elsewhere, whatever the reason
  // (an E/Z mark away from an abbreviation, a stereocentre carrying two of them): the comparison only
  // reads both sides and never changes what is inserted. A kind the engine already named is not
  // repeated, since the review keeps one warning per code.
  const stereoWarnings = inspectStereo
    ? (await recognitionStereoLossWarnings(outcome, object, inspectStereo))
        .filter((warning) => !engineWarnings.some((seen) => seen.code === warning.code))
    : [];
  // MolScribe may omit a per-atom or per-bond score. A missing score is not a low one, and the SDK
  // schema accepts only real scores, so the points are left out and the reviewer is told (AGENTS.md §8).
  const atomConfidence = confidencePoints(outcome.atoms.map((atom) => [String(atom.index), atom.confidence]));
  const bondConfidence = confidencePoints(
    outcome.bonds.map((bond, index) => [`${bond.begin}-${bond.end}-${index}`, bond.confidence])
  );
  const missingConfidence = atomConfidence.missing + bondConfidence.missing;
  const confidenceWarnings: RecognitionWarning[] =
    missingConfidence > 0
      ? [
          {
            code: "recognition.missing_confidence",
            message: `The recognition engine gave no confidence score for ${missingConfidence} of ${
              outcome.atoms.length + outcome.bonds.length
            } atoms and bonds; check those parts of the structure yourself.`
          }
        ]
      : [];
  const validationWarnings: RecognitionWarning[] = [
    ...agreementWarnings,
    ...engineWarnings,
    ...stereoWarnings,
    ...confidenceWarnings,
    ...validation.warnings.map((warning) => ({
      code: `validation.${warning.code}`,
      message: warning.message
    })),
    ...importWarnings
  ];
  const sourceImageRef = imageDataUri(image);
  return {
    status: "recognized",
    result: {
      sourceImageRef,
      proposedSmiles: outcome.smiles,
      proposedMolfile: outcome.molfile,
      confidence: outcome.confidence,
      atomConfidence: atomConfidence.points,
      bondConfidence: bondConfidence.points,
      warnings: validationWarnings,
      proposedPatch: {
        patch: { op: "addObject", pageId: document.pages[0].id, object },
        reason: "Insert the locally recognized structure after review.",
        warnings: validationWarnings,
        requiresUserApproval: true
      },
      engine: outcome.engine,
      elapsedMs: outcome.elapsedMs
    },
    hostReview: { confidenceTier: hostRecognitionConfidenceTier(outcome.confidence, outcome.agreement) }
  };
}

/** The engine code each warning is shown under; any other code is kept under `recognition.`. Each kind
 * of dropped stereo mark keeps its own code: the plugin host shows one warning per code, so a shared
 * code would hide the second kind when both were dropped. */
const ENGINE_WARNING_CODES: Readonly<Record<string, string>> = {
  ez_dropped_at_abbreviation: "recognition.stereo_dropped.ez",
  atom_stereo_dropped_at_abbreviation: "recognition.stereo_dropped.atom"
};

const UNREADABLE_ENGINE_WARNING: RecognitionWarning = {
  code: "recognition.unreadable_warning",
  message: "The recognition engine sent a warning that could not be read; check the structure."
};

/** The engine's warnings as review warnings, in the engine's order, without repeats. The native host
 * has already validated them; an entry that still lacks a code or message is shown as unreadable
 * rather than dropped, since it may be the only sign that a stereo mark was lost. */
export function recognitionEngineWarnings(
  warnings: readonly StructureRecognitionEngineWarning[] | undefined
): RecognitionWarning[] {
  const mapped: RecognitionWarning[] = [];
  for (const warning of warnings ?? []) {
    const code = typeof warning?.code === "string" ? warning.code.trim() : "";
    const message = typeof warning?.message === "string" ? warning.message.trim() : "";
    const entry: RecognitionWarning =
      code && message ? { code: ENGINE_WARNING_CODES[code] ?? `recognition.${code}`, message } : UNREADABLE_ENGINE_WARNING;
    if (!mapped.some((seen) => seen.code === entry.code && seen.message === entry.message)) mapped.push(entry);
  }
  return mapped;
}

/** Defined stereo as the chemistry engine reads one SMILES or molfile, by the input's own atom order:
 * the atomic number of each atom, the tetrahedral centres with a defined configuration, the double
 * bonds with a defined E/Z (cis/trans), keyed "i-j" with i < j, and how many possible stereocentres
 * were left unspecified. */
export interface RecognitionStereoReading {
  atomicNumbers: readonly number[];
  centres: ReadonlySet<number>;
  doubleBonds: ReadonlySet<string>;
  unspecifiedCentres: number;
}

/** Reads the defined stereo of each SMILES or molfile, in order; rejects when the engine cannot read
 * one of them. */
export type RecognitionStereoInspector = (structures: readonly string[]) => Promise<RecognitionStereoReading[]>;

/** MolScribe's raw bond labels for the two stereo bonds (see `StructureRecognitionBond.bondType`). */
const WEDGE_BOND_TYPES = new Set(["solid wedge", "dashed wedge"]);

/**
 * What stereo the recognizer reported that the structure to insert does not keep, as review warnings
 * under the codes the engine's own dropped-mark warnings use (`recognition.stereo_dropped.ez`,
 * `recognition.stereo_dropped.atom`). Nothing is changed and nothing is invented: the check reads
 * both sides with the chemistry engine and only reports (AGENTS.md section 7).
 *
 * What the recognizer reported is read four ways, and the largest loss any of them shows is said:
 * - the returned SMILES (counts only: its atom order is not the molfile's);
 * - the returned molfile, atom by atom (the structure to insert is built from it in the same order);
 * - the molfile's 2D geometry with its "either" double-bond marks set aside. MolScribe has no
 *   "either" bond, so such a mark on a double bond whose drawn geometry is E or Z is an E/Z the
 *   conversion lost (for example upstream's `_verify_chirality` leaving an E/Z label without stereo
 *   atoms, which RDKit then writes as "either");
 * - the wedge and hash bonds MolScribe read in the image. Wedges that share no atom need one
 *   stereocentre each, a lower bound on the centres the image marks. That is counted as lost only
 *   while the structure to insert has as many possible stereocentres left unspecified, so a wedge
 *   drawn at an atom that cannot be a stereocentre is not reported. This is how a stereocentre that
 *   carries two abbreviations, whose stereo the model's own conversion drops before the SMILES is
 *   written, is caught.
 * When the engine cannot read one of them, one warning says the stereo could not be checked.
 */
export async function recognitionStereoLossWarnings(
  outcome: Pick<Extract<StructureRecognitionOutcome, { status: "recognized" }>, "smiles" | "molfile" | "bonds">,
  inserted: MoleculeObject,
  inspect: RecognitionStereoInspector
): Promise<RecognitionWarning[]> {
  let smiles: RecognitionStereoReading | undefined;
  let molfile: RecognitionStereoReading;
  let geometry: RecognitionStereoReading;
  let drawn: RecognitionStereoReading;
  try {
    // The molfile export and analysis read. Its warnings name labels written as R-group placeholders
    // (an R group the reading kept as `*`), which read as the same dummy atom on both sides; a bond it
    // cannot write throws, and the stereo is then reported unchecked.
    const insertedMolfile = chemicalIdentityMolfile(inserted);
    const reported = outcome.smiles.trim();
    const readings = await inspect([
      outcome.molfile, molfileWithoutEitherDoubleBonds(outcome.molfile), insertedMolfile, ...(reported ? [reported] : [])
    ]);
    if (readings.length !== (reported ? 4 : 3)) throw new Error("the stereo reader returned the wrong number of readings");
    [molfile, geometry, drawn, smiles] = readings as [
      RecognitionStereoReading, RecognitionStereoReading, RecognitionStereoReading, RecognitionStereoReading | undefined
    ];
  } catch (error) {
    return [{
      code: "recognition.stereo_unchecked",
      message: `ChemDraft could not compare the recognized stereochemistry with the structure to insert (${
        messageOf(error).replace(/\.$/, "")}); check the stereochemistry.`
    }];
  }

  // The molfile and the structure to insert share atom order when every molfile atom is still there,
  // as the same element; any atoms added after them (an expanded label) do not move them.
  const aligned = molfile.atomicNumbers.length <= drawn.atomicNumbers.length &&
    molfile.atomicNumbers.every((z, index) => drawn.atomicNumbers[index] === z) &&
    geometry.atomicNumbers.length === molfile.atomicNumbers.length;
  const named = (index: number) => {
    const atom = inserted.atoms[index];
    return atom ? `atom ${index + 1} (${atom.element})` : `atom ${index + 1}`;
  };

  const reportedBonds = new Set([...molfile.doubleBonds, ...geometry.doubleBonds]);
  const lostBonds = aligned ? [...reportedBonds].filter((key) => !drawn.doubleBonds.has(key)) : [];
  const lostEz = Math.max(
    lostBonds.length,
    Math.max(smiles?.doubleBonds.size ?? 0, molfile.doubleBonds.size, geometry.doubleBonds.size) - drawn.doubleBonds.size
  );
  const lostCentres = aligned ? [...molfile.centres].filter((index) => !drawn.centres.has(index)) : [];
  const wedgeCentres = disjointWedgeBonds(outcome.bonds);
  const lostAtom = Math.max(
    lostCentres.length,
    Math.max(smiles?.centres.size ?? 0, molfile.centres.size) - drawn.centres.size,
    Math.min(wedgeCentres - drawn.centres.size, drawn.unspecifiedCentres)
  );

  const warnings: RecognitionWarning[] = [];
  if (lostEz > 0) {
    const where = lostBonds.length === lostEz
      ? ` (${lostBonds.map((key) => {
          const [a, b] = key.split("-").map(Number) as [number, number];
          return `between ${named(a)} and ${named(b)}`;
        }).join("; ")})`
      : "";
    warnings.push({
      code: "recognition.stereo_dropped.ez",
      message: lostEz === 1
        ? `An E/Z (cis/trans) mark on a double bond${where} could not be kept; check the double-bond geometry.`
        : `${lostEz} E/Z (cis/trans) marks on double bonds${where} could not be kept; check the double-bond geometry.`
    });
  }
  if (lostAtom > 0) {
    const where = lostCentres.length === lostAtom ? ` at ${lostCentres.map(named).join(", ")}` : "";
    warnings.push({
      code: "recognition.stereo_dropped.atom",
      message: lostAtom === 1
        ? `A stereo mark (wedge, hash or chirality)${where} could not be kept; check the stereochemistry.`
        : `${lostAtom} stereo marks (wedge, hash or chirality)${where} could not be kept; check the stereochemistry.`
    });
  }
  return warnings;
}

/** How many of MolScribe's wedge and hash bonds share no atom with each other: each needs its own
 * stereocentre, so this is a lower bound on the stereocentres the image marks (two wedges at one
 * centre count once). */
function disjointWedgeBonds(bonds: readonly StructureRecognitionBond[]): number {
  const used = new Set<number>();
  let count = 0;
  for (const bond of bonds) {
    if (!WEDGE_BOND_TYPES.has(bond.bondType.trim().toLowerCase())) continue;
    if (!Number.isInteger(bond.begin) || !Number.isInteger(bond.end) || bond.begin === bond.end) continue;
    if (used.has(bond.begin) || used.has(bond.end)) continue;
    used.add(bond.begin);
    used.add(bond.end);
    count += 1;
  }
  return count;
}

/** The molfile with every double bond's "either" mark (V2000 bond stereo 3, V3000 CFG=2) cleared, so
 * the engine reads the E/Z its 2D geometry shows. Only those marks change; anything it cannot read
 * as a bond line is left as it is. */
export function molfileWithoutEitherDoubleBonds(molfile: string): string {
  const lines = molfile.split(/\r?\n/);
  const counts = lines[3];
  if (counts !== undefined && /V2000\s*$/.test(counts)) {
    const atoms = Number.parseInt(counts.slice(0, 3), 10);
    const bonds = Number.parseInt(counts.slice(3, 6), 10);
    if (Number.isInteger(atoms) && Number.isInteger(bonds)) {
      for (let index = 4 + atoms; index < 4 + atoms + bonds && index < lines.length; index += 1) {
        const line = lines[index]!;
        if (line.slice(6, 9).trim() === "2" && line.slice(9, 12).trim() === "3") {
          lines[index] = `${line.slice(0, 9)}  0${line.slice(12)}`;
        }
      }
    }
    return lines.join("\n");
  }
  let inBonds = false;
  return lines.map((line) => {
    if (/^M {2}V30 BEGIN BOND\b/.test(line)) inBonds = true;
    else if (/^M {2}V30 END BOND\b/.test(line)) inBonds = false;
    else if (inBonds && /^M {2}V30 \d+ 2 /.test(line)) return line.replace(/ CFG=2\b/, "");
    return line;
  }).join("\n");
}

interface RdkitStereoJson {
  defaults?: { atom?: { z?: number; stereo?: string }; bond?: { stereo?: string } };
  molecules?: { atoms?: { z?: number; stereo?: string }[]; bonds?: { atoms?: number[]; stereo?: string }[] }[];
}

/** The app's RDKit for one recognition: validation and the stereo check share one load through the
 * app loader, made on first use (never at startup, AGENTS.md section 13). */
function appRecognitionChemistry(): { validate: RecognitionStructureValidator; inspectStereo: RecognitionStereoInspector } {
  let adapter: Promise<typeof import("@chemdraft/rdkit-adapter/adapter")> | undefined;
  const load = () => (adapter ??= loadRdkitWithAppLoader(() => import("@chemdraft/rdkit-adapter/adapter")));
  return {
    validate: async (input) => (await load()).createRdkitAdapter().validateStructure(input),
    inspectStereo: async (structures) => {
      await load();
      const { ensureRdkit } = await import("@chemdraft/rdkit-adapter");
      const module = await ensureRdkit();
      return structures.map((structure) => readRecognitionStereo(module, structure));
    }
  };
}

/** Reads `structure` (SMILES or molfile) with an RDKit module: atoms kept in input order, explicit
 * hydrogens kept, stereo as RDKit perceives it on reading (from wedges, tags and 2D geometry). */
export function readRecognitionStereo(
  module: { get_mol(structure: string, detailsJson?: string): { get_json?(): string; delete(): void } | null },
  structure: string
): RecognitionStereoReading {
  const molecule = module.get_mol(structure, JSON.stringify({ removeHs: false })) as
    | ({ get_json?(): string; get_descriptors?(): string; delete(): void })
    | null;
  if (!molecule) throw new Error("RDKit could not read the structure");
  try {
    const json = molecule.get_json?.();
    const descriptors = molecule.get_descriptors?.();
    if (!json || !descriptors) throw new Error("RDKit could not report the structure's stereo");
    const graph = JSON.parse(json) as RdkitStereoJson;
    const unspecified = (JSON.parse(descriptors) as { NumUnspecifiedAtomStereoCenters?: unknown })
      .NumUnspecifiedAtomStereoCenters;
    if (typeof unspecified !== "number") throw new Error("RDKit did not count unspecified stereocentres");
    const atomicNumbers: number[] = [];
    const centres = new Set<number>();
    const doubleBonds = new Set<string>();
    for (const part of graph.molecules ?? []) {
      const offset = atomicNumbers.length;
      for (const atom of part.atoms ?? []) {
        const stereo = atom.stereo ?? graph.defaults?.atom?.stereo;
        if (stereo === "cw" || stereo === "ccw") centres.add(atomicNumbers.length);
        atomicNumbers.push(atom.z ?? graph.defaults?.atom?.z ?? 6);
      }
      for (const bond of part.bonds ?? []) {
        const stereo = bond.stereo ?? graph.defaults?.bond?.stereo;
        const [a, b] = bond.atoms ?? [];
        if ((stereo === "cis" || stereo === "trans") && a !== undefined && b !== undefined) {
          doubleBonds.add(`${offset + Math.min(a, b)}-${offset + Math.max(a, b)}`);
        }
      }
    }
    return { atomicNumbers, centres, doubleBonds, unspecifiedCentres: unspecified };
  } finally {
    molecule.delete();
  }
}

function confidencePoints(entries: readonly (readonly [string, number | null])[]): {
  points: { id: string; confidence: number }[];
  missing: number;
} {
  const points: { id: string; confidence: number }[] = [];
  let missing = 0;
  for (const [id, confidence] of entries) {
    if (typeof confidence === "number" && Number.isFinite(confidence)) points.push({ id, confidence });
    else missing += 1;
  }
  return { points, missing };
}

function recognitionObject(document: ChemDraftDocument, source: MoleculeObject): MoleculeObject {
  const existing = new Set(document.pages.flatMap((page) => page.objects.map((object) => object.id)));
  let sequence = existing.size + 1;
  let id = `mol_ocsr_${String(sequence).padStart(3, "0")}`;
  while (existing.has(id) || RESERVED_RECOGNITION_OBJECT_IDS.has(id)) {
    sequence += 1;
    id = `mol_ocsr_${String(sequence).padStart(3, "0")}`;
  }
  RESERVED_RECOGNITION_OBJECT_IDS.add(id);
  return {
    ...source,
    id,
    style: { ...source.style, source: "molscribe-ocsr" },
    compatibility: {
      ...source.compatibility,
      unknown: source.compatibility?.unknown ?? {},
      warnings: [
        {
          code: "recognition.molscribe_imported",
          message: "Generated by local MolScribe recognition; review the proposed chemistry before insertion."
        },
        ...(source.compatibility?.warnings ?? []).filter((warning) => warning.code !== "clipboard.molfile_imported")
      ]
    }
  };
}

function imageDataUri(image: PluginProvidedImage): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < image.bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...image.bytes.subarray(offset, offset + chunkSize));
  }
  return `data:${image.mediaType};base64,${btoa(binary)}`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
