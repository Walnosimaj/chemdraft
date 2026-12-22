import {
  atomicNumberForElementSymbol, atomIgnoresStatedHydrogenCount, ignoredHydrogenCountAtomKind, type ChemDraftDocument,
  type MoleculeAtom, type MoleculeObject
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
  StructureRecognitionAtom, StructureRecognitionEngineWarning, StructureRecognitionOutcome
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
 * stereo lost, changed or gained between them is named (see `recognitionStereoLossWarnings`). The
 * check always runs: whichever of the two a caller does not inject is RDKit, started once, on first
 * use, for both (an RDKit loader the caller installed, else the app's; see `appRecognitionChemistry`). */
export async function preparePluginStructureRecognition(
  outcome: Extract<StructureRecognitionOutcome, { status: "recognized" }>,
  image: PluginProvidedImage,
  document: ChemDraftDocument | undefined,
  validate?: RecognitionStructureValidator,
  inspectStereo?: RecognitionStereoInspector
): Promise<HostRecognitionOutcome> {
  // An injected validator never turns the stereo check off (AGENTS.md section 7).
  const appChemistry = validate && inspectStereo ? undefined : appRecognitionChemistry();
  validate ??= appChemistry!.validate;
  inspectStereo ??= appChemistry!.inspectStereo;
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
  // Then any stereo the reading had that the structure to insert lost, changed or gained, whatever
  // the reason (an E/Z mark away from an abbreviation, a stereocentre carrying two of them): the
  // comparison only reads both sides and never changes what is inserted. A kind the engine also named
  // is merged into the engine's warning below, never dropped.
  const stereoWarnings = await recognitionStereoLossWarnings(outcome, object, inspectStereo);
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
  // The review keeps one warning per code (`mergeRecognitionWarnings` in plugin-host), so warnings
  // that share a code are merged here, every message kept, rather than losing the later ones there.
  const validationWarnings: RecognitionWarning[] = mergeWarningsByCode([
    ...agreementWarnings,
    ...engineWarnings,
    ...stereoWarnings,
    ...confidenceWarnings,
    ...validation.warnings.map((warning) => ({
      code: `validation.${warning.code}`,
      message: warning.message
    })),
    ...importWarnings
  ]);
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

/** One warning per code, at the code's first place, its distinct messages joined in order. */
function mergeWarningsByCode(warnings: readonly RecognitionWarning[]): RecognitionWarning[] {
  const messages = new Map<string, string[]>();
  for (const { code, message } of warnings) {
    const seen = messages.get(code);
    if (!seen) messages.set(code, [message]);
    else if (!seen.includes(message)) seen.push(message);
  }
  return [...messages].map(([code, texts]) => ({ code, message: texts.join(" ") }));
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

/** Defined stereo as the chemistry engine reads one SMILES or molfile, by the input's own atom order. */
export interface RecognitionStereoReading {
  /** The atomic number of each atom (0 for a dummy or R-group atom). */
  atomicNumbers: readonly number[];
  /** Tetrahedral centres with a defined configuration: atom index → CIP label ("R", "S", "r", "s"),
   * or "defined" when the engine assigns none. */
  centres: ReadonlyMap<number, string>;
  /** Atoms that could be stereocentres but have no configuration. */
  unspecifiedCentres: ReadonlySet<number>;
  /** Double bonds with a defined E/Z: "i-j" (i < j) → "E" or "Z", or "defined" when the engine
   * assigns no label. */
  doubleBonds: ReadonlyMap<string, string>;
  /** Canonical SMILES of the whole structure (dummy atoms written as a plain `*`): isomeric, without
   * its E/Z, without its tetrahedral stereo, and without either. */
  canonical: { isomeric: string; withoutEz: string; withoutCentres: string; withoutStereo: string };
}

/** Reads the defined stereo of each SMILES or molfile, in order; rejects when the engine cannot read
 * one of them. */
export type RecognitionStereoInspector = (structures: readonly string[]) => Promise<RecognitionStereoReading[]>;

/** MolScribe's raw bond labels for the two stereo bonds (see `StructureRecognitionBond.bondType`). */
const WEDGE_BOND_TYPES = new Set(["solid wedge", "dashed wedge"]);

type StereoKind = "atom" | "ez";

/** What one kind of stereo the structure to insert does not keep as the recognizer reported it. */
interface StereoFindings {
  lost: string[];
  /** Losses the image shows that cannot be put on an atom. */
  unnamedLost: number;
  changed: string[];
  /** Configurations that differ from the one the image's wedges and hashes define. */
  imageChanged: string[];
  gained: string[];
  /** Whole-structure differences no atom or bond above accounts for. */
  overall: string[];
}

/**
 * The stereo the recognizer reported that the structure to insert does not keep exactly, as review
 * warnings under the codes the engine's own dropped-mark warnings use (`recognition.stereo_dropped.ez`,
 * `recognition.stereo_dropped.atom`): every configuration lost, changed (inverted, or E for Z) or
 * gained, named by atom or bond where it can be. Nothing is changed and nothing is invented: the
 * check reads both sides with the chemistry engine and only reports (AGENTS.md section 7).
 *
 * Configurations are compared, never counts:
 * - the returned molfile against the structure to insert, atom by atom and double bond by double bond
 *   (CIP labels; the structure is built from the molfile in the same atom order);
 * - the E/Z the molfile's 2D geometry shows once its "either" double-bond marks are set aside, on
 *   double bonds between two atoms MolScribe drew in the image (never one an abbreviation expansion
 *   added and placed). MolScribe has no "either" bond, so such a mark on a drawn E or Z bond is an
 *   E/Z the conversion lost;
 * - each wedge or hash MolScribe read, at the stereocentre it defines (its narrow end, `begin`):
 *   lost when that centre has no configuration in the structure to insert, changed when RDKit,
 *   reading the molfile restated with only the image's wedges at MolScribe's coordinates
 *   (`rawWedgeMolfile`), gives it another configuration. A configuration kept at the other end says
 *   nothing about it. Only when the narrow end cannot be a stereocentre is the other end judged, for
 *   loss alone; a wedge at atoms that cannot be stereocentres says nothing;
 * - the returned SMILES against the structure to insert, as RDKit canonical isomeric SMILES, split
 *   into tetrahedral and E/Z stereo. Its atom order is not the molfile's, so a difference no atom or
 *   bond above accounts for is said as a whole.
 * When the engine cannot read a side, or the sides cannot be matched, a `recognition.stereo_unchecked`
 * warning says so.
 */
export async function recognitionStereoLossWarnings(
  outcome: Pick<Extract<StructureRecognitionOutcome, { status: "recognized" }>, "smiles" | "molfile" | "atoms" | "bonds">,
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
    geometry.atomicNumbers.length === molfile.atomicNumbers.length &&
    geometry.atomicNumbers.every((z, index) => molfile.atomicNumbers[index] === z);
  const named = (index: number) => {
    const atom = inserted.atoms[index];
    return atom ? `atom ${index + 1} (${atom.element})` : `atom ${index + 1}`;
  };
  const between = (key: string) => {
    const [a, b] = key.split("-").map(Number) as [number, number];
    return `between ${named(a)} and ${named(b)}`;
  };
  const image = imageDrawnAtoms(outcome.atoms, molfile.atomicNumbers);
  // Without a match to MolScribe's atoms every molfile atom is taken as drawn: a false alarm is
  // possible then, a silent loss is not.
  const drawnInImage = (index: number) => image ? index < image.drawnCount : index < molfile.atomicNumbers.length;
  const drawnBond = (key: string) => key.split("-").every((end) => drawnInImage(Number(end)));
  const differ = (a: string | undefined, b: string | undefined) =>
    a !== undefined && b !== undefined && a !== "defined" && b !== "defined" && a !== b;

  const findings: Record<StereoKind, StereoFindings> = {
    atom: { lost: [], unnamedLost: 0, changed: [], imageChanged: [], gained: [], overall: [] },
    ez: { lost: [], unnamedLost: 0, changed: [], imageChanged: [], gained: [], overall: [] }
  };
  const wedges = outcome.bonds.filter((bond) =>
    WEDGE_BOND_TYPES.has(bond.bondType.trim().toLowerCase()) &&
    Number.isInteger(bond.begin) && Number.isInteger(bond.end) && bond.begin !== bond.end);
  const warnings: RecognitionWarning[] = [];

  if (aligned) {
    // E/Z, double bond by double bond: what the molfile states, else what a drawn bond's geometry shows.
    const bondKeys = new Set([
      ...molfile.doubleBonds.keys(), ...drawn.doubleBonds.keys(), ...[...geometry.doubleBonds.keys()].filter(drawnBond)
    ]);
    for (const key of [...bondKeys].sort(byAtoms)) {
      const reported = molfile.doubleBonds.get(key) ?? (drawnBond(key) ? geometry.doubleBonds.get(key) : undefined);
      const kept = drawn.doubleBonds.get(key);
      if (reported !== undefined && kept === undefined) findings.ez.lost.push(between(key));
      else if (reported === undefined && kept !== undefined) findings.ez.gained.push(between(key));
      else if (differ(reported, kept)) findings.ez.changed.push(between(key));
    }
    // Tetrahedral centres, atom by atom.
    const lostCentres = new Set<number>();
    for (const index of [...new Set([...molfile.centres.keys(), ...drawn.centres.keys()])].sort((a, b) => a - b)) {
      const reported = molfile.centres.get(index);
      const kept = drawn.centres.get(index);
      if (reported !== undefined && kept === undefined) lostCentres.add(index);
      else if (reported === undefined && kept !== undefined) findings.atom.gained.push(named(index));
      else if (differ(reported, kept)) findings.atom.changed.push(named(index));
    }
    // The wedges and hashes MolScribe read in the image. Each defines the stereocentre at its narrow
    // end, and is judged there alone: a configuration kept at its other end (a neighbouring centre
    // with its own wedge) says nothing about it. The configuration the image's wedges define, read by
    // RDKit from MolScribe's coordinates, is compared with the one the structure to insert has.
    if (image && wedges.length > 0) {
      const restated = rawWedgeMolfile(outcome.molfile, outcome.atoms, outcome.bonds, wedges, image);
      let fromImage: RecognitionStereoReading | undefined;
      if (restated) {
        try {
          const [reading] = await inspect([restated.molfile]);
          if (!reading || reading.atomicNumbers.length !== molfile.atomicNumbers.length ||
            reading.atomicNumbers.some((z, index) => molfile.atomicNumbers[index] !== z)) {
            throw new Error("the wedges read in the image could not be put on the recognized molfile's atoms");
          }
          fromImage = reading;
        } catch (error) {
          warnings.push({
            code: "recognition.stereo_unchecked",
            message: `ChemDraft could not compare the configurations the wedges and hashes read in the image define with the structure to insert (${
              messageOf(error).replace(/\.$/, "")}); check the stereochemistry.`
          });
        }
      }
      const possible = (index: number) => drawn.centres.has(index) || drawn.unspecifiedCentres.has(index);
      const imageChanged = new Set<number>();
      for (const wedge of wedges) {
        const narrow = image.rawToMolfile.get(wedge.begin);
        if (narrow !== undefined && possible(narrow)) {
          const kept = drawn.centres.get(narrow);
          if (kept === undefined) lostCentres.add(narrow);
          else if (restated?.centres.has(narrow) && differ(fromImage?.centres.get(narrow), kept)) imageChanged.add(narrow);
          continue;
        }
        // The narrow end cannot be a stereocentre (a wedge drawn the wrong way round, or one that begins
        // at a label): the other end is the only centre the mark can mean.
        const wide = image.rawToMolfile.get(wedge.end);
        if (wide !== undefined && !drawn.centres.has(wide) && drawn.unspecifiedCentres.has(wide)) lostCentres.add(wide);
      }
      // The wedges could not be restated on the molfile (a stereocentre whose wedge ends at one of
      // several expanded labels, say), so no configuration was compared. That is said, unless the loss
      // warning already names every centre the image's wedges define.
      if (!restated && wedges.some((wedge) => {
        const narrow = image.rawToMolfile.get(wedge.begin);
        return narrow !== undefined && possible(narrow) && !lostCentres.has(narrow);
      })) {
        warnings.push({
          code: "recognition.stereo_unchecked",
          message: "ChemDraft could not compare the configurations the wedges and hashes read in the image define with the " +
            "structure to insert (the wedges read in the image could not be put on the recognized molfile's atoms); " +
            "check the stereochemistry."
        });
      }
      findings.atom.imageChanged.push(...[...imageChanged].sort((a, b) => a - b).map(named));
    }
    findings.atom.lost.push(...[...lostCentres].sort((a, b) => a - b).map(named));
  } else if (molfile.centres.size + molfile.doubleBonds.size + geometry.doubleBonds.size + wedges.length > 0) {
    warnings.push({
      code: "recognition.stereo_unchecked",
      message: "ChemDraft could not match the recognized molfile's atoms to the structure to insert, so its " +
        "stereochemistry was compared only as a whole; check the stereochemistry."
    });
  }
  if (!aligned || !image) {
    // Wedges that cannot be put on atoms: each distinct narrow end marks a stereocentre, counted lost
    // only while the structure to insert leaves that many possible stereocentres unspecified.
    const marked = new Set(wedges.map((wedge) => wedge.begin)).size;
    const missing = Math.min(marked - drawn.centres.size, drawn.unspecifiedCentres.size) - findings.atom.lost.length;
    findings.atom.unnamedLost = Math.max(0, missing);
  }

  // The whole structure, as canonical isomeric SMILES: the returned SMILES first, then the molfile
  // when it was not compared atom by atom.
  const nameless = (kind: StereoKind) => {
    const found = findings[kind];
    return found.lost.length + found.unnamedLost + found.changed.length + found.imageChanged.length + found.gained.length === 0;
  };
  let incomparable = false;
  for (const kind of ["atom", "ez"] as const) {
    const count = (reading: RecognitionStereoReading) => kind === "atom" ? reading.centres.size : reading.doubleBonds.size;
    const overall = (source: string, reading: RecognitionStereoReading) => {
      const [n, m] = [count(reading), count(drawn)];
      return kind === "atom"
        ? `the recognized ${source} defines ${n} stereocentre${n === 1 ? "" : "s"} and the structure to insert ${m}${
            n === m ? ", defined differently" : ""}`
        : `the recognized ${source} defines ${n} E/Z (cis/trans) double bond${n === 1 ? "" : "s"} and the structure to insert ${m}${
            n === m ? ", with different geometry" : ""}`;
    };
    const smilesRelation = smiles ? stereoRelation(smiles, drawn, kind) : "same";
    if (smilesRelation === "incomparable" && count(smiles!) > 0) incomparable = true;
    if (smilesRelation === "differs" && (nameless(kind) || !aligned || stereoRelation(smiles!, molfile, kind) !== "same")) {
      findings[kind].overall.push(overall("SMILES", smiles!));
    } else if (nameless(kind) && stereoRelation(molfile, drawn, kind) === "differs") {
      findings[kind].overall.push(overall("molfile", molfile));
    }
  }
  if (incomparable) {
    warnings.push({
      code: "recognition.stereo_unchecked",
      message: "The recognized SMILES and the structure to insert differ in more than stereochemistry, so ChemDraft " +
        "could not compare the SMILES's stereochemistry with it; check the stereochemistry."
    });
  }

  const ez = findings.ez;
  const ezParts = [
    ...(ez.lost.length === 1
      ? [`an E/Z (cis/trans) mark on a double bond (${ez.lost[0]}) could not be kept`]
      : ez.lost.length > 1 ? [`${ez.lost.length} E/Z (cis/trans) marks on double bonds (${ez.lost.join("; ")}) could not be kept`] : []),
    ...ez.changed.map((bond) => `the E/Z (cis/trans) geometry of the double bond ${bond} differs from the recognized one`),
    ...ez.gained.map((bond) => `the double bond ${bond} gains an E/Z (cis/trans) geometry the recognition did not report`),
    ...ez.overall
  ];
  const atom = findings.atom;
  const marks = (n: number) => (n === 1 ? "a stereo mark" : `${n} stereo marks`);
  const atomParts = [
    ...(atom.lost.length > 0 ? [`${marks(atom.lost.length)} (wedge, hash or chirality) at ${atom.lost.join(", ")} could not be kept`] : []),
    ...(atom.unnamedLost > 0
      ? [atom.lost.length > 0
          ? `${atom.unnamedLost} more stereo mark${atom.unnamedLost === 1 ? "" : "s"} could not be kept`
          : `${marks(atom.unnamedLost)} (wedge, hash or chirality) could not be kept`]
      : []),
    ...(atom.changed.length > 0 ? [`the configuration at ${atom.changed.join(", ")} differs from the recognized one`] : []),
    ...(atom.imageChanged.length === 1
      ? [`the configuration at ${atom.imageChanged[0]} differs from the one the wedge or hash read in the image defines`]
      : atom.imageChanged.length > 1
        ? [`the configurations at ${atom.imageChanged.join(", ")} differ from the ones the wedges and hashes read in the image define`]
        : []),
    ...atom.gained.map((where) => `${where} gains a configuration the recognition did not report`),
    ...atom.overall
  ];
  if (ezParts.length > 0) {
    warnings.unshift({ code: "recognition.stereo_dropped.ez", message: `${sentence(ezParts)}; check the double-bond geometry.` });
  }
  if (atomParts.length > 0) {
    warnings.splice(ezParts.length > 0 ? 1 : 0, 0, {
      code: "recognition.stereo_dropped.atom", message: `${sentence(atomParts)}; check the stereochemistry.`
    });
  }
  return warnings;
}

function sentence(parts: readonly string[]): string {
  const text = parts.join("; ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function byAtoms(a: string, b: string): number {
  const [a1, a2] = a.split("-").map(Number) as [number, number];
  const [b1, b2] = b.split("-").map(Number) as [number, number];
  return a1 - b1 || a2 - b2;
}

/** How two readings' stereo of one kind compare as whole structures: "incomparable" when they are not
 * the same constitution. A difference that only shows with both kinds together counts as tetrahedral. */
function stereoRelation(a: RecognitionStereoReading, b: RecognitionStereoReading, kind: StereoKind): "same" | "differs" | "incomparable" {
  if (a.canonical.withoutStereo !== b.canonical.withoutStereo) return "incomparable";
  const centres = a.canonical.withoutEz !== b.canonical.withoutEz;
  const ez = a.canonical.withoutCentres !== b.canonical.withoutCentres;
  if (kind === "ez") return ez ? "differs" : "same";
  return centres || (!ez && a.canonical.isomeric !== b.canonical.isomeric) ? "differs" : "same";
}

/** Which of the molfile's atoms MolScribe drew in the image. The returned molfile lists MolScribe's
 * atoms in order, without each abbreviation the expansion replaced, and then the atoms the expansions
 * added (see docs/architecture/ocsr-engine.md, "The expanded molfile"): so the first `drawnCount`
 * molfile atoms are drawn, and `rawToMolfile` maps a MolScribe atom index to its molfile atom.
 * Undefined when MolScribe's atoms are absent or do not line up with the molfile. */
function imageDrawnAtoms(
  atoms: readonly StructureRecognitionAtom[],
  molfileAtomicNumbers: readonly number[]
): { drawnCount: number; rawToMolfile: ReadonlyMap<number, number> } | undefined {
  if (atoms.length === 0) return undefined;
  const rawToMolfile = new Map<number, number>();
  let next = 0;
  let expanded = 0;
  for (const atom of atoms) {
    const element = recognitionSymbolElement(atom.symbol);
    if (element !== undefined && molfileAtomicNumbers[next] === element) {
      rawToMolfile.set(atom.index, next++);
      continue;
    }
    // An element atom of the organic subset is never an abbreviation: it should have lined up.
    if (element !== undefined && ORGANIC_ATOMIC_NUMBERS.has(element)) return undefined;
    if (molfileAtomicNumbers[next] === 0) {
      rawToMolfile.set(atom.index, next++); // a label kept as a dummy (an R group)
    } else {
      expanded += 1; // a label the expansion replaced: its atoms come after the drawn ones
    }
  }
  if (expanded === 0 ? next !== molfileAtomicNumbers.length : next >= molfileAtomicNumbers.length) return undefined;
  return { drawnCount: next, rawToMolfile };
}

const ORGANIC_ATOMIC_NUMBERS = new Set([1, 5, 6, 7, 8, 9, 15, 16, 17, 35, 53]);

/** The atomic number a MolScribe atom symbol names when it is one atom ("C", "Cl", "[NH]", "[O-]",
 * "c"), or undefined for an abbreviation or label ("[OMe]", "CH=CHCH3"). */
function recognitionSymbolElement(symbol: string): number | undefined {
  const text = symbol.trim().replace(/^\[(.*)\]$/, "$1");
  const match = /^\d*([A-Z][a-z]?|[bcnops]|se|as)(?:@@|@(?:TH|AL|SP|TB|OH)?\d*)?(?:H\d*)?(?:[+-]\d*|[+-]{2,})?(?::\d+)?$/
    .exec(text);
  if (!match) return undefined;
  const element = match[1]!;
  return atomicNumberForElementSymbol(element.charAt(0).toUpperCase() + element.slice(1));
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
  // V3000 fields are separated by any run of blanks, and a record may go on over continuation lines.
  let inBonds = false;
  return molfileRecords(molfile).map((line) => {
    if (/^M\s+V30\s+BEGIN\s+BOND\b/.test(line)) inBonds = true;
    else if (/^M\s+V30\s+END\s+BOND\b/.test(line)) inBonds = false;
    else if (inBonds && /^M\s+V30\s+\d+\s+2\s/.test(line)) return line.replace(/\s+CFG\s*=\s*2(?=\s|$)/, "");
    return line;
  }).join("\n");
}

type ImageDrawnAtoms = { drawnCount: number; rawToMolfile: ReadonlyMap<number, number> };
type RawWedge = Extract<StructureRecognitionOutcome, { status: "recognized" }>["bonds"][number];

/** One atom or bond record of a molfile, by line number in `molfileRecords`. */
interface MolfileTable {
  version: "V2000" | "V3000";
  lines: string[];
  atoms: { line: number; x: number; y: number }[];
  bonds: { line: number; a: number; b: number; order: number }[];
}

/** The atom coordinates and bonds of a V2000 or V3000 molfile (0-based atoms), or undefined when its
 * tables cannot be read. */
function molfileTable(molfile: string): MolfileTable | undefined {
  const lines = molfileRecords(molfile);
  const counts = lines[3] ?? "";
  if (/V2000\s*$/.test(counts)) {
    const atomCount = Number.parseInt(counts.slice(0, 3), 10);
    const bondCount = Number.parseInt(counts.slice(3, 6), 10);
    if (!Number.isInteger(atomCount) || !Number.isInteger(bondCount) || lines.length < 4 + atomCount + bondCount) return undefined;
    const atoms = Array.from({ length: atomCount }, (_, index) => {
      const line = lines[4 + index]!;
      return { line: 4 + index, x: Number(line.slice(0, 10)), y: Number(line.slice(10, 20)) };
    });
    const bonds = Array.from({ length: bondCount }, (_, index) => {
      const line = lines[4 + atomCount + index]!;
      return {
        line: 4 + atomCount + index,
        a: Number.parseInt(line.slice(0, 3), 10) - 1,
        b: Number.parseInt(line.slice(3, 6), 10) - 1,
        order: Number.parseInt(line.slice(6, 9), 10)
      };
    });
    return { version: "V2000", lines, atoms, bonds };
  }
  if (!/V3000\s*$/.test(counts)) return undefined;
  const atoms: MolfileTable["atoms"] = [];
  const bonds: MolfileTable["bonds"] = [];
  let block: "atom" | "bond" | undefined;
  lines.forEach((line, index) => {
    const begin = /^M\s+V30\s+(BEGIN|END)\s+(ATOM|BOND)\b/.exec(line);
    if (begin) {
      block = begin[1] === "BEGIN" ? (begin[2] === "ATOM" ? "atom" : "bond") : undefined;
      return;
    }
    const fields = line.replace(/^M\s+V30\s+/, "").trim().split(/\s+/);
    if (block === "atom") atoms.push({ line: index, x: Number(fields[2]), y: Number(fields[3]) });
    else if (block === "bond") {
      bonds.push({ line: index, a: Number(fields[2]) - 1, b: Number(fields[3]) - 1, order: Number(fields[1]) });
    }
  });
  return { version: "V3000", lines, atoms, bonds };
}

/** Least-squares `to ≈ scale · from + offset` over the pairs; undefined when `from` does not vary. */
function axisFit(pairs: readonly (readonly [number, number])[]): { scale: number; offset: number } | undefined {
  if (pairs.length < 2) return undefined;
  const meanFrom = pairs.reduce((sum, [from]) => sum + from, 0) / pairs.length;
  const meanTo = pairs.reduce((sum, [, to]) => sum + to, 0) / pairs.length;
  let spread = 0;
  let covariance = 0;
  for (const [from, to] of pairs) {
    spread += (from - meanFrom) ** 2;
    covariance += (from - meanFrom) * (to - meanTo);
  }
  if (!(spread > 1e-12)) return undefined;
  const scale = covariance / spread;
  return { scale, offset: meanTo - scale * meanFrom };
}

/**
 * The returned molfile restated with only the wedges and hashes MolScribe read in the image, so RDKit
 * can say which configuration each one defines. The drawn atoms stand where MolScribe saw them: its
 * image coordinates (y down) are put into the molfile's frame (y up) by one scale and offset per
 * axis, fitted over the drawn atoms, keeping the image's handedness; atoms an expansion added keep the
 * molfile's coordinates. When the image coordinates do not span both axes the molfile's own (which
 * are MolScribe's, scaled) are used throughout. Every other single-bond stereo mark is cleared, and
 * each raw wedge is written from its narrow end (`begin`, as MolScribe builds its molecule) to the
 * other atom: an expanded label's end goes to the group's first atom when the narrow end has exactly
 * one such bond. `centres` holds the molfile atoms a wedge was written from.
 */
function rawWedgeMolfile(
  molfile: string,
  rawAtoms: readonly StructureRecognitionAtom[],
  rawBonds: readonly RawWedge[],
  wedges: readonly RawWedge[],
  image: ImageDrawnAtoms
): { molfile: string; centres: ReadonlySet<number> } | undefined {
  const table = molfileTable(molfile);
  if (!table || table.atoms.some((atom) => !Number.isFinite(atom.x) || !Number.isFinite(atom.y))) return undefined;
  const lines = [...table.lines];
  const atomCount = table.atoms.length;

  const located = rawAtoms.flatMap((atom) => {
    const index = image.rawToMolfile.get(atom.index);
    return index !== undefined && typeof atom.x === "number" && typeof atom.y === "number" &&
      Number.isFinite(atom.x) && Number.isFinite(atom.y) ? [{ index, x: atom.x, y: atom.y }] : [];
  });
  const fitX = axisFit(located.map(({ index, x }) => [x, table.atoms[index]!.x]));
  const fitY = axisFit(located.map(({ index, y }) => [y, table.atoms[index]!.y]));
  if (fitX && fitY) {
    // The image's handedness is kept whatever the fit says: x to the right, y down in the image.
    const sx = Math.abs(fitX.scale);
    const sy = -Math.abs(fitY.scale);
    const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
    const ox = mean(located.map(({ index }) => table.atoms[index]!.x)) - sx * mean(located.map(({ x }) => x));
    const oy = mean(located.map(({ index }) => table.atoms[index]!.y)) - sy * mean(located.map(({ y }) => y));
    for (const { index, x, y } of located) {
      const atom = table.atoms[index]!;
      const [nx, ny] = [sx * x + ox, sy * y + oy];
      const line = lines[atom.line]!;
      if (table.version === "V2000") {
        lines[atom.line] = `${nx.toFixed(4).padStart(10)}${ny.toFixed(4).padStart(10)}${line.slice(20)}`;
      } else {
        const [head, fields] = v3000Fields(line);
        fields[2] = nx.toFixed(4);
        fields[3] = ny.toFixed(4);
        lines[atom.line] = head + fields.join(" ");
      }
    }
  }

  // Clear every single-bond stereo mark, then write the raw wedges.
  const writeBond = (bond: MolfileTable["bonds"][number], from: number, to: number, mark: "wedge" | "hash" | "none") => {
    const line = lines[bond.line]!;
    if (table.version === "V2000") {
      const stereo = mark === "wedge" ? 1 : mark === "hash" ? 6 : 0;
      const field = (value: number) => String(value).padStart(3);
      lines[bond.line] = `${field(from + 1)}${field(to + 1)}${line.slice(6, 9)}${field(stereo)}${line.slice(12)}`;
    } else {
      const [head, fields] = v3000Fields(line);
      const rest = fields.slice(4).filter((field) => !/^CFG=/i.test(field));
      const cfg = mark === "wedge" ? ["CFG=1"] : mark === "hash" ? ["CFG=3"] : [];
      lines[bond.line] = head + [fields[0], fields[1], String(from + 1), String(to + 1), ...cfg, ...rest].join(" ");
    }
  };
  for (const bond of table.bonds) {
    if (bond.order === 1) writeBond(bond, bond.a, bond.b, "none");
  }
  const bondBetween = (a: number, b: number) =>
    table.bonds.find((bond) => bond.order === 1 && ((bond.a === a && bond.b === b) || (bond.a === b && bond.b === a)));
  const centres = new Set<number>();
  for (const wedge of wedges) {
    const narrow = image.rawToMolfile.get(wedge.begin);
    if (narrow === undefined) continue;
    let wide = image.rawToMolfile.get(wedge.end);
    if (wide === undefined) {
      // The wide end is a label the expansion replaced: its group's first atom is the narrow end's one
      // neighbour among the added atoms, when the narrow end has one such label and one such atom.
      const labels = rawBonds.filter((bond) =>
        (bond.begin === wedge.begin && !image.rawToMolfile.has(bond.end)) ||
        (bond.end === wedge.begin && !image.rawToMolfile.has(bond.begin)));
      const added = table.bonds.flatMap((bond) =>
        bond.a === narrow && bond.b >= image.drawnCount ? [bond.b] : bond.b === narrow && bond.a >= image.drawnCount ? [bond.a] : []);
      if (labels.length === 1 && added.length === 1) wide = added[0];
    }
    const bond = wide === undefined || wide >= atomCount ? undefined : bondBetween(narrow, wide);
    if (!bond) continue;
    writeBond(bond, narrow, wide!, wedge.bondType.trim().toLowerCase() === "solid wedge" ? "wedge" : "hash");
    centres.add(narrow);
  }
  return centres.size > 0 ? { molfile: lines.join("\n"), centres } : undefined;
}

/** A V3000 record split into its `M  V30 ` head and its fields. */
function v3000Fields(line: string): [string, string[]] {
  const head = /^M\s+V30\s+/.exec(line)?.[0] ?? "M  V30 ";
  return [head, line.slice(head.length).trim().split(/\s+/)];
}

/** The molfile's lines (LF or CRLF), each V3000 record whole: a `M  V30` line ending in `-` goes on
 * in the next `M  V30` line, and the two are joined as one. Other lines are left as they are. */
function molfileRecords(molfile: string): string[] {
  const records: string[] = [];
  let pending: string | undefined;
  for (const line of molfile.split(/\r?\n/)) {
    if (pending !== undefined) {
      const rest = /^M {2}V30 ?(.*)$/.exec(line);
      if (rest) {
        const joined = pending + rest[1]!;
        if (joined.endsWith("-")) pending = joined.slice(0, -1);
        else {
          records.push(joined);
          pending = undefined;
        }
        continue;
      }
      // A continuation with nothing to continue it: keep the line as written.
      records.push(`${pending}-`);
      pending = undefined;
    }
    if (/^M {2}V30 /.test(line) && line.endsWith("-")) pending = line.slice(0, -1);
    else records.push(line);
  }
  if (pending !== undefined) records.push(`${pending}-`);
  return records;
}

interface RdkitStereoJson {
  defaults?: { atom?: { z?: number; stereo?: string }; bond?: { stereo?: string } };
  molecules?: { atoms?: { z?: number; stereo?: string }[]; bonds?: { atoms?: number[]; stereo?: string }[] }[];
}

/** The RDKit MinimalLib calls the stereo reading uses. */
interface RdkitStereoModule {
  get_mol(structure: string, detailsJson?: string): RdkitStereoMolecule | null;
}
interface RdkitStereoMolecule {
  get_json?(): string;
  get_smiles?(): string;
  get_stereo_tags?(): string;
  delete(): void;
}

/** The app's RDKit for one recognition: validation and the stereo check share one engine, started on
 * first use (never at startup, AGENTS.md section 13). An RDKit loader a caller has already installed
 * (a Node test or tool, with the Node build) is used as it is; only when none is installed is the
 * app's own WASM loader registered, which can start only where the app's bundled engine can be read.
 * When no engine can start, validation fails and the stereo check reports itself unchecked. */
function appRecognitionChemistry(): { validate: RecognitionStructureValidator; inspectStereo: RecognitionStereoInspector } {
  let engine: Promise<unknown> | undefined;
  const start = () => (engine ??= (async () => {
    const rdkit = await import("@chemdraft/rdkit-adapter");
    try {
      return await rdkit.ensureRdkit();
    } catch (error) {
      if (!(error instanceof rdkit.RdkitNotConfiguredError)) throw error;
    }
    await loadRdkitWithAppLoader(async () => undefined);
    return rdkit.ensureRdkit();
  })());
  return {
    validate: async (input) => {
      await start();
      return (await import("@chemdraft/rdkit-adapter/adapter")).createRdkitAdapter().validateStructure(input);
    },
    inspectStereo: async (structures) => {
      const module = (await start()) as RdkitStereoModule;
      return structures.map((structure) => readRecognitionStereo(module, structure));
    }
  };
}

/** Reads `structure` (SMILES or molfile) with an RDKit module: atoms kept in input order, explicit
 * hydrogens kept, stereo as RDKit perceives it on reading (from wedges, tags and 2D geometry), with
 * CIP labels so that configurations, not marks, are compared. */
export function readRecognitionStereo(module: RdkitStereoModule, structure: string): RecognitionStereoReading {
  const molecule = module.get_mol(structure, JSON.stringify({ removeHs: false }));
  if (!molecule) throw new Error("RDKit could not read the structure");
  let atomicNumbers: number[];
  const centres = new Map<number, string>();
  const unspecifiedCentres = new Set<number>();
  const doubleBonds = new Map<string, string>();
  try {
    const json = molecule.get_json?.();
    const tagsJson = molecule.get_stereo_tags?.();
    if (!json || !tagsJson) throw new Error("RDKit could not report the structure's stereo");
    const graph = JSON.parse(json) as RdkitStereoJson;
    const tags = JSON.parse(tagsJson) as { CIP_atoms?: unknown; CIP_bonds?: unknown };
    if (!Array.isArray(tags.CIP_atoms) || !Array.isArray(tags.CIP_bonds)) throw new Error("RDKit did not label the structure's stereo");
    const label = (value: unknown) => (typeof value === "string" ? value.replace(/^\((.*)\)$/, "$1") : "");
    const atomLabels = new Map<number, string>();
    for (const entry of tags.CIP_atoms as unknown[]) {
      if (Array.isArray(entry) && typeof entry[0] === "number") atomLabels.set(entry[0], label(entry[1]));
    }
    const bondLabels = new Map<string, string>();
    for (const entry of tags.CIP_bonds as unknown[]) {
      if (Array.isArray(entry) && typeof entry[0] === "number" && typeof entry[1] === "number") {
        bondLabels.set(`${Math.min(entry[0], entry[1])}-${Math.max(entry[0], entry[1])}`, label(entry[2]));
      }
    }
    atomicNumbers = [];
    for (const part of graph.molecules ?? []) {
      const offset = atomicNumbers.length;
      for (const atom of part.atoms ?? []) {
        const index = atomicNumbers.length;
        const stereo = atom.stereo ?? graph.defaults?.atom?.stereo;
        const cip = atomLabels.get(index);
        if (stereo === "cw" || stereo === "ccw") centres.set(index, cip && /^[RSrs]$/.test(cip) ? cip : "defined");
        else if (cip !== undefined) unspecifiedCentres.add(index);
        atomicNumbers.push(atom.z ?? graph.defaults?.atom?.z ?? 6);
      }
      for (const bond of part.bonds ?? []) {
        const stereo = bond.stereo ?? graph.defaults?.bond?.stereo;
        const [a, b] = bond.atoms ?? [];
        if ((stereo === "cis" || stereo === "trans") && a !== undefined && b !== undefined) {
          const key = `${offset + Math.min(a, b)}-${offset + Math.max(a, b)}`;
          const cip = bondLabels.get(key);
          doubleBonds.set(key, cip === "E" || cip === "Z" ? cip : "defined");
        }
      }
    }
  } finally {
    molecule.delete();
  }
  return { atomicNumbers, centres, unspecifiedCentres, doubleBonds, canonical: canonicalStereoForms(module, structure) };
}

/** RDKit canonical SMILES of `structure` with every dummy atom written as a plain `*` (an R group's
 * number or map is not chemistry the comparison judges), then the same without E/Z, without
 * tetrahedral marks, and without either. */
function canonicalStereoForms(module: RdkitStereoModule, structure: string): RecognitionStereoReading["canonical"] {
  const canonical = (text: string) => {
    const molecule = module.get_mol(text);
    if (!molecule) throw new Error("RDKit could not write the structure's canonical SMILES");
    try {
      const written = molecule.get_smiles?.();
      if (written === undefined) throw new Error("RDKit could not write the structure's canonical SMILES");
      return written;
    } finally {
      molecule.delete();
    }
  };
  const isomeric = canonical(canonical(structure).replace(/\[\d*\*(?::\d+)?\]/g, "*"));
  const withoutEz = isomeric.replace(/[\\/]/g, "");
  const withoutCentres = isomeric.replace(/@(?:@|(?:TH|AL|SP|TB|OH)\d+)?/g, "");
  return {
    isomeric,
    withoutEz: canonical(withoutEz),
    withoutCentres: canonical(withoutCentres),
    withoutStereo: canonical(withoutEz.replace(/@(?:@|(?:TH|AL|SP|TB|OH)\d+)?/g, ""))
  };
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
