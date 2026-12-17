import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";

import { type ArrowObject, type ChemDraftDocument } from "@chemdraft/chem-core";
import { ensureSvgFontsLoaded, exportDocumentToSvg } from "@chemdraft/export-engine";
import { type FigureStyle } from "@chemdraft/layout-engine";
import { analyzeStructureDetailed, createReactionProductAligner } from "@chemdraft/rdkit-adapter";
import { layoutReactionSchemeAsync, verifyRadicalMarks, type ReactionAlignmentWarning } from "@chemdraft/document-workflow-core";

import { numericOption, parseOptions, repeatedOption, stringOption } from "../args";
import { figureStyleHelp, figureStyleOptions, figureStyleResult, parseFigureStyle, validateFigureDpi, type FigureStyleOptions } from "../figureStyle";
import {
  buildSmilesDocument,
  cropDocumentSvgToContent,
  renderDefaults,
  svgToPng,
  validateRasterWidth,
  type BuiltSmilesDocument,
  type RenderBackground
} from "../document";
import { installNodeEngines } from "../engine";
import {
  CliUsageError,
  cliExitCode,
  defaultCliIo,
  handleCliError,
  readBatchFile,
  resultExitCode,
  writeJsonLine,
  writeProgress,
  type CliExitCode,
  type CliIo
} from "../output";

export type ReactionArrowKind = ArrowObject["arrowKind"];
type ReactionOutputFormat = "png" | "svg";

export interface ParsedReactionSmiles {
  reactants: string[];
  agents: string[];
  products: string[];
}

interface ReactionJob extends FigureStyleOptions {
  name: string;
  input: ParsedReactionSmiles;
  rxn?: string;
  out: string;
  conditions: string;
  above: readonly string[];
  below: readonly string[];
  caption?: string;
  arrow: ReactionArrowKind;
  width: number;
  background: RenderBackground;
}

interface BatchReactionJob {
  name: string;
  rxn?: string;
  reactants?: string[];
  agents?: string[];
  products?: string[];
  out?: string;
  format?: ReactionOutputFormat;
  conditions?: string;
  above?: readonly string[];
  below?: readonly string[];
  caption?: string;
  arrow?: ReactionArrowKind;
  width?: number;
  background?: RenderBackground;
}

interface ParsedArguments extends FigureStyleOptions {
  mode: "single" | "batch";
  jobsFile?: string;
  outDir?: string;
  format?: ReactionOutputFormat;
  job?: ReactionJob;
  conditions: string;
  above: readonly string[];
  below: readonly string[];
  caption?: string;
  arrow: ReactionArrowKind;
  width: number;
  background: RenderBackground;
}

export interface RenderedReactionScheme extends ParsedReactionSmiles {
  layouts: { smiles: string; layout?: string }[];
  document: ChemDraftDocument;
  svg: string;
  viewBox: { x: number; y: number; width: number; height: number };
  arrow: ReactionArrowKind;
  conditions: string;
  agentTexts: ReactionAgentText[];
  warnings: string[];
  alignmentWarnings: ReactionAlignmentWarning[];
}

export interface ReactionAgentText {
  smiles: string;
  text: string;
  source: "formula" | "smiles";
  hillFormula?: string;
}

const REACTION_GUTTER = renderDefaults.padding;
const ARROW_KINDS = new Set<ReactionArrowKind>([
  "forward",
  "equilibrium",
  "resonance",
  "retrosynthesis"
]);
const DEFAULT_REACTION_WIDTH = 1000;

export const reactionHelp = `ChemDraft headless reaction-scheme renderer

Usage:
  pnpm -s chemdraft reaction --rxn <reactants>\u003e<agents>\u003e<products> --out <file.png|file.svg>
  pnpm -s chemdraft reaction --reactant <SMILES> [--agent <SMILES>] --product <SMILES> --out <file>
  pnpm -s chemdraft reaction --batch <jobs.json> [--out-dir <dir>] [--format png|svg]

Reaction SMILES must contain exactly two \u003e separators. Each side is split on '.', so a
'.'-joined salt is drawn as two species. Repeated --reactant/--agent/--product flags preserve each
value as one molecule object, including any '.'-joined salt. Agents are validated and shown above
the arrow as composition formulas; an agent whose composition cannot be computed fails the job,
and so does a radical agent: give a radical as a reactant or product, or name it in --conditions.
--conditions appends additional text there. Agent formulas carry their net ionic charge as a
superscript (HSO4⁻, SO4²⁻, Na⁺, NH4⁺); hydroxide is written OH⁻. Carbon-free formulas use the
conventional written order rather than strict Hill order (H2SO4, HCl, NH3); each agent's exact
Hill formula is kept in the result's agentTexts[].hillFormula.
With --arrow retrosynthesis, products (the target) are placed on the left and reactants (the
precursors) on the right; the arrow therefore reads target ⇒ precursors.
Species, plus signs, and the arrow use equal ink gaps of 1.25 bond lengths.

Batch input is a JSON array of named jobs containing either "rxn" or the arrays "reactants",
"agents", and "products". Array entries preserve '.' as one molecule object. Each job may supply
"out"; otherwise --out-dir is required and files are named from the job name (PNG by default).

Options:
${figureStyleHelp}
  --conditions <text>             Additional conditions shown above the arrow
  --above <text>                  Label above the arrow (repeatable)
  --below <text>                  Label below the arrow (repeatable)
  --caption <text>                Note beneath the scheme
  --arrow <kind>                  forward|equilibrium|resonance|retrosynthesis (default: forward)
  --width <px>                    PNG width (default: ${DEFAULT_REACTION_WIDTH})
  --background <kind>             white|transparent (default: white)
  --out-dir <dir>                 Batch output directory
  --format <kind>                 Batch output format when jobs omit "out" (default: png)
  --help                          Print this help

Output:
  One JSON line per reaction is written to stdout. Progress is written to stderr.
  Exit 0 when every reaction succeeds, 1 when any render fails, and 2 for bad arguments.`;

const reactionOptions = {
  ...figureStyleOptions,
  "--bond-length": { kind: "value" },
  "--padding": { kind: "value" },
  "--rxn": { kind: "value" },
  "--reactant": { kind: "value", repeated: true },
  "--agent": { kind: "value", repeated: true },
  "--product": { kind: "value", repeated: true },
  "--out": { kind: "value" },
  "--batch": { kind: "value" },
  "--out-dir": { kind: "value" },
  "--format": { kind: "value" },
  "--conditions": { kind: "value" },
  "--above": { kind: "value", repeated: true },
  "--below": { kind: "value", repeated: true },
  "--caption": { kind: "value" },
  "--arrow": { kind: "value" },
  "--width": { kind: "value" },
  "--background": { kind: "value" },
  "--help": { kind: "boolean" }
} as const;

function reactionArrow(value: unknown, label = "--arrow"): ReactionArrowKind {
  if (typeof value === "string" && ARROW_KINDS.has(value as ReactionArrowKind)) {
    return value as ReactionArrowKind;
  }
  throw new CliUsageError(
    `${label} must be forward, equilibrium, resonance, or retrosynthesis; received "${String(value)}".`
  );
}

function reactionBackground(value: unknown, label = "--background"): RenderBackground {
  if (value === "white" || value === "transparent") return value;
  throw new CliUsageError(`${label} must be white or transparent; received "${String(value)}".`);
}

function reactionFormat(value: unknown, label = "--format"): ReactionOutputFormat {
  if (value === "png" || value === "svg") return value;
  throw new CliUsageError(`${label} must be png or svg; received "${String(value)}".`);
}

function positiveWidth(value: unknown, label = "--width"): number {
  const width = typeof value === "number"
    ? numericOption(String(value), label)
    : numericOption(typeof value === "string" ? value : undefined, label);
  try {
    return validateRasterWidth(width, label);
  } catch (error) {
    throw new CliUsageError(error instanceof Error ? error.message : String(error));
  }
}

function outputFormat(path: string): ReactionOutputFormat {
  const extension = extname(path).toLowerCase();
  if (extension === ".png") return "png";
  if (extension === ".svg") return "svg";
  throw new CliUsageError(`Reaction output must end in .png or .svg; received "${path}".`);
}

function reactionPart(part: string, role: "reactant" | "agent" | "product", allowEmpty: boolean): string[] {
  if (part.trim().length === 0) {
    if (allowEmpty) return [];
    throw new CliUsageError(`Reaction SMILES must contain at least one ${role}.`);
  }
  const components = part.split(".").map((component) => component.trim());
  if (components.some((component) => component.length === 0)) {
    throw new CliUsageError(`Reaction SMILES contains an empty ${role} component around '.'.`);
  }
  return components;
}

/** Parse the three reaction roles without changing any component SMILES. */
export function parseReactionSmiles(rxn: string): ParsedReactionSmiles {
  const parts = rxn.split(">");
  if (parts.length !== 3) {
    throw new CliUsageError(
      `Reaction SMILES must contain exactly two ">" separators (reactants>agents>products); received "${rxn}".`
    );
  }
  return {
    reactants: reactionPart(parts[0]!, "reactant", false),
    agents: reactionPart(parts[1]!, "agent", true),
    products: reactionPart(parts[2]!, "product", false)
  };
}

function repeatedReactionComponents(
  reactants: readonly string[],
  agents: readonly string[],
  products: readonly string[],
  label = "Repeated reaction flags"
): ParsedReactionSmiles {
  if (reactants.length === 0 || products.length === 0) {
    throw new CliUsageError(`${label} require at least one reactant and one product.`);
  }
  const trim = (values: readonly string[], role: string): string[] => values.map((value) => {
    const component = value.trim();
    if (!component) throw new CliUsageError(`${label} contain an empty ${role}.`);
    return component;
  });
  return {
    reactants: trim(reactants, "reactant"),
    agents: trim(agents, "agent"),
    products: trim(products, "product")
  };
}

function validateReactionLabels(
  labels: { above?: readonly string[]; below?: readonly string[]; caption?: string; conditions?: string },
  fieldName: (field: string) => string = (field) => `--${field}`
): void {
  for (const field of ["above", "below"] as const) {
    if ((labels[field]?.length ?? 0) > 6) {
      throw new CliUsageError(`${fieldName(field)} exceeds the 6 entry limit.`);
    }
  }
  if (labels.caption !== undefined) {
    if (!labels.caption.trim()) throw new CliUsageError(`${fieldName("caption")} must be non-empty (1–300 characters).`);
    if (labels.caption.length > 300) throw new CliUsageError(`${fieldName("caption")} exceeds the 300 character limit.`);
  }
  const text = [...labels.above ?? [], ...labels.below ?? [], labels.caption ?? "", labels.conditions ?? ""];
  if (text.reduce((total, value) => total + value.length, 0) > 2000) {
    throw new CliUsageError(`${["above", "below", "caption", "conditions"].map(fieldName).join(" + ")} exceeds the 2000 character combined limit.`);
  }
}

function parseArguments(argv: readonly string[]): ParsedArguments | { help: true } {
  if (argv.includes("--help")) return { help: true };
  const parsed = parseOptions(argv, reactionOptions);
  const figure = parseFigureStyle(parsed);
  for (const flag of ["--bond-length", "--padding"]) {
    if (parsed.options[flag] !== undefined) throw new CliUsageError(`${flag} is not supported by reaction.`);
  }
  if (parsed.positionals.length > 0) {
    throw new CliUsageError(`Unknown argument "${parsed.positionals[0]}".`);
  }

  const rxn = stringOption(parsed, "--rxn");
  const reactants = repeatedOption(parsed, "--reactant");
  const agents = repeatedOption(parsed, "--agent");
  const products = repeatedOption(parsed, "--product");
  const hasComponentFlags = reactants.length + agents.length + products.length > 0;
  const out = stringOption(parsed, "--out");
  const jobsFile = stringOption(parsed, "--batch");
  const outDir = stringOption(parsed, "--out-dir");
  const requestedFormat = stringOption(parsed, "--format");
  const conditions = stringOption(parsed, "--conditions") ?? "";
  const above = repeatedOption(parsed, "--above");
  const below = repeatedOption(parsed, "--below");
  const caption = stringOption(parsed, "--caption");
  validateReactionLabels({ above, below, caption, conditions });
  const requestedArrow = stringOption(parsed, "--arrow");
  const arrow = requestedArrow === undefined ? "forward" : reactionArrow(requestedArrow);
  const requestedWidth = stringOption(parsed, "--width");
  const width = requestedWidth === undefined ? DEFAULT_REACTION_WIDTH : positiveWidth(requestedWidth);
  const requestedBackground = stringOption(parsed, "--background");
  const background = requestedBackground === undefined
    ? renderDefaults.background
    : reactionBackground(requestedBackground);

  if (jobsFile !== undefined) {
    if (rxn !== undefined || hasComponentFlags || out !== undefined) {
      throw new CliUsageError(
        "--rxn, repeated reaction component flags, and --out are only valid in single-reaction mode."
      );
    }
    const format = requestedFormat === undefined ? undefined : reactionFormat(requestedFormat);
    return { mode: "batch", ...figure, jobsFile, outDir, format, conditions, above, below, caption, arrow, width, background };
  }

  if (!out) throw new CliUsageError("Single-reaction mode requires --out.");
  if ((rxn === undefined) === !hasComponentFlags) {
    throw new CliUsageError(
      "Provide exactly one reaction input: --rxn or repeated --reactant/--agent/--product flags."
    );
  }
  if (outDir !== undefined || requestedFormat !== undefined) {
    throw new CliUsageError("--out-dir and --format are only valid with --batch.");
  }
  const input = rxn !== undefined
    ? parseReactionSmiles(rxn)
    : repeatedReactionComponents(reactants, agents, products);
  outputFormat(out);
  const extension = extname(out);
  return {
    mode: "single",
    ...figure,
    conditions,
    above, below, caption,
    arrow,
    width,
    background,
    job: {
      ...figure,
      name: basename(out, extension) || "reaction",
      input,
      ...(rxn !== undefined ? { rxn } : {}),
      out,
      conditions,
      above, below, caption,
      arrow,
      width,
      background
    }
  };
}

function parseBatchJob(candidate: unknown, index: number): BatchReactionJob {
  if (
    !candidate || typeof candidate !== "object" ||
    typeof (candidate as { name?: unknown }).name !== "string"
  ) {
    throw new CliUsageError(`Batch job ${index + 1} must contain a string "name" field.`);
  }
  const raw = candidate as Record<string, unknown>;
  if (raw.rxn !== undefined && typeof raw.rxn !== "string") {
    throw new CliUsageError(`Batch job ${index + 1} "rxn" must be a string.`);
  }
  for (const field of ["reactants", "agents", "products", "above", "below"] as const) {
    if (raw[field] !== undefined && (
      !Array.isArray(raw[field]) || !(raw[field] as unknown[]).every((entry) => typeof entry === "string")
    )) {
      throw new CliUsageError(`Batch job ${index + 1} "${field}" must be an array of strings.`);
    }
  }
  if (raw.out !== undefined && typeof raw.out !== "string") {
    throw new CliUsageError(`Batch job ${index + 1} "out" must be a string.`);
  }
  if (raw.conditions !== undefined && typeof raw.conditions !== "string") {
    throw new CliUsageError(`Batch job ${index + 1} "conditions" must be a string.`);
  }
  if (raw.caption !== undefined && typeof raw.caption !== "string") {
    throw new CliUsageError(`Batch job ${index + 1} "caption" must be a string.`);
  }
  const job: BatchReactionJob = {
    name: raw.name as string,
    rxn: raw.rxn as string | undefined,
    reactants: raw.reactants as string[] | undefined,
    agents: raw.agents as string[] | undefined,
    products: raw.products as string[] | undefined,
    out: raw.out as string | undefined,
    format: raw.format === undefined ? undefined : reactionFormat(raw.format, `Batch job ${index + 1} format`),
    conditions: raw.conditions as string | undefined,
    above: raw.above as string[] | undefined,
    below: raw.below as string[] | undefined,
    caption: raw.caption as string | undefined,
    arrow: raw.arrow === undefined ? undefined : reactionArrow(raw.arrow, `Batch job ${index + 1} arrow`),
    width: raw.width === undefined ? undefined : positiveWidth(raw.width, `Batch job ${index + 1} width`),
    background: raw.background === undefined
      ? undefined
      : reactionBackground(raw.background, `Batch job ${index + 1} background`)
  };
  validateReactionLabels(job, (field) => `Batch job ${index + 1} "${field}"`);
  return job;
}

async function readReactionJobs(args: ParsedArguments): Promise<ReactionJob[]> {
  const jobs = await readBatchFile(args.jobsFile!, parseBatchJob, (job) => {
    validateReactionLabels({
      above: job.above ?? args.above, below: job.below ?? args.below,
      caption: job.caption ?? args.caption, conditions: job.conditions ?? args.conditions
    }, (field) => `Batch job "${job.name}" ${field}`);
    if (args.style === "document" && job.width !== undefined) throw new CliUsageError(`Batch job "${job.name}" width conflicts with --style document.`);
    const hasArrays = job.reactants !== undefined || job.agents !== undefined || job.products !== undefined;
    if ((job.rxn === undefined) === !hasArrays) {
      throw new CliUsageError(
        `Batch job "${job.name}" must contain exactly one of "rxn" or reaction component arrays.`
      );
    }
    if (job.rxn !== undefined) parseReactionSmiles(job.rxn);
    else repeatedReactionComponents(job.reactants ?? [], job.agents ?? [], job.products ?? [], `Batch job "${job.name}"`);
    if (job.out !== undefined) outputFormat(job.out);
    if (job.out === undefined && args.outDir === undefined) {
      throw new CliUsageError(`Batch job "${job.name}" needs "out" when --out-dir is not provided.`);
    }
  });
  return jobs.map((job) => {
    const format = job.format ?? args.format ?? "png";
    const input = job.rxn !== undefined
      ? parseReactionSmiles(job.rxn)
      : repeatedReactionComponents(
          job.reactants ?? [],
          job.agents ?? [],
          job.products ?? [],
          `Batch job "${job.name}"`
        );
    return {
      name: job.name,
      style: args.style,
      dpi: args.dpi,
      input,
      ...(job.rxn !== undefined ? { rxn: job.rxn } : {}),
      out: job.out ?? join(args.outDir!, `${job.name}.${format}`),
      conditions: job.conditions ?? args.conditions,
      above: job.above ?? args.above,
      below: job.below ?? args.below,
      caption: job.caption ?? args.caption,
      arrow: job.arrow ?? args.arrow,
      width: job.width ?? args.width,
      background: job.background ?? args.background
    };
  });
}

async function depictComponent(smiles: string, index: number, style?: FigureStyle): Promise<BuiltSmilesDocument> {
  try {
    // The scheme layout places the radical dots once, where they are drawn, and reports that placement.
    return await buildSmilesDocument(smiles, {
      name: `reaction-component-${index + 1}`,
      style,
      bondLength: renderDefaults.bondLength,
      deferRadicalDots: true
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Unable to render reaction component SMILES "${smiles}": ${message}`);
  }
}

function formulaCount(symbol: string, count: number): string {
  return count === 1 ? symbol : `${symbol}${count}`;
}

const SUPERSCRIPT_DIGITS = ["⁰", "¹", "²", "³", "⁴", "⁵", "⁶", "⁷", "⁸", "⁹"];

/**
 * Net ionic charge as a superscript suffix: "⁻", "⁺", "²⁻". Same convention as the ionization
 * figure's charge marks (packages/analysis-core/src/ionizationFigure.ts): magnitude digits then the
 * sign, and no digit for a single charge — so SO4²⁻, never SO4⁻² or SO4--.
 */
function chargeSuperscript(charge: number): string {
  if (charge === 0) return "";
  const sign = charge > 0 ? "⁺" : "⁻";
  const magnitude = Math.abs(charge);
  return magnitude === 1
    ? sign
    : `${String(magnitude).split("").map((digit) => SUPERSCRIPT_DIGITS[Number(digit)] ?? digit).join("")}${sign}`;
}

const HYDROGEN_HALIDES = new Set(["F", "Cl", "Br", "I"]);
// Pnictogen and tetrel hydrides are written element-first (NH3, NH4⁺, N2H4, PH3, SiH4), unlike
// chalcogen hydrides (H2O, H2S), which Hill order already writes H-first.
const ELEMENT_FIRST_HYDRIDES = new Set(["N", "P", "As", "Sb", "Si", "Ge"]);
const METAL_ORDER = [
  "Li", "Na", "K", "Rb", "Cs", "Fr",
  "Be", "Mg", "Ca", "Sr", "Ba", "Ra",
  "Al",
  "Sc", "Ti", "V", "Cr", "Mn", "Fe", "Co", "Ni", "Cu", "Zn",
  "Y", "Zr", "Nb", "Mo", "Tc", "Ru", "Rh", "Pd", "Ag", "Cd",
  "Hf", "Ta", "W", "Re", "Os", "Ir", "Pt", "Au", "Hg",
  "Rf", "Db", "Sg", "Bh", "Hs", "Mt", "Ds", "Rg", "Cn"
] as const;
const METAL_ORDER_INDEX = new Map<string, number>(METAL_ORDER.map((symbol, index) => [symbol, index]));

type CompositionResult = Extract<
  Awaited<ReturnType<typeof analyzeStructureDetailed>>["run"]["results"][number],
  { kind: "composition" }
>;

/** The neutral part of the label, before any charge suffix. */
function reactionFormulaBody(result: CompositionResult, formula: string, charge: number): string {
  if (result.elements.some((entry) => entry.isotope !== undefined)) return formula;
  const counts = new Map(result.elements.map((entry) => [entry.symbol, entry.count]));
  const metalSymbols = [...counts.keys()].filter((symbol) => METAL_ORDER_INDEX.has(symbol));
  const hasMetal = metalSymbols.length > 0;
  const isInorganic = !counts.has("C") || hasMetal;
  const isSalt = result.components.length > 1;
  if (isInorganic && (isSalt || hasMetal)) {
    return metalFirstInorganicFormula(counts, metalSymbols);
  }
  if (counts.has("C")) return formula;
  const hydrogens = counts.get("H");
  const oxygens = counts.get("O");
  // Hydroxide is written OH⁻, its conventional form, rather than Hill's H-first HO⁻.
  if (counts.size === 2 && hydrogens === 1 && oxygens === 1 && charge === -1) return "OH";
  // Hill order puts a carbon-free formula in plain alphabetical order: ClH, H3N, H4N. Readers
  // expect HCl and NH3 / NH4⁺.
  if (counts.size === 2 && hydrogens !== undefined) {
    const [other] = [...counts.keys()].filter((symbol) => symbol !== "H");
    if (other && HYDROGEN_HALIDES.has(other)) {
      return `${formulaCount("H", hydrogens)}${formulaCount(other, counts.get(other)!)}`;
    }
    if (other && ELEMENT_FIRST_HYDRIDES.has(other)) {
      return `${formulaCount(other, counts.get(other)!)}${formulaCount("H", hydrogens)}`;
    }
  }
  // Inorganic oxyacids and oxyanions read H–central atom–O (H2SO4, HSO4⁻, SO4²⁻, KMnO4), while the
  // analysis contract correctly retains strict carbon-free Hill order (H2O4S, O4S).
  if (oxygens !== undefined && [...counts.keys()].some((symbol) => symbol !== "H" && symbol !== "O")) {
    const middle = [...counts.entries()]
      .filter(([symbol]) => symbol !== "H" && symbol !== "O")
      .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
    return [
      hydrogens !== undefined ? formulaCount("H", hydrogens) : "",
      ...middle.map(([symbol, count]) => formulaCount(symbol, count)),
      formulaCount("O", oxygens)
    ].join("");
  }
  return formula;
}

/** Conventional formula order for salts and metal-containing inorganic agents. */
function metalFirstInorganicFormula(
  counts: ReadonlyMap<string, number>,
  metalSymbols: readonly string[]
): string {
  const metals = [...metalSymbols]
    .sort((left, right) => METAL_ORDER_INDEX.get(left)! - METAL_ORDER_INDEX.get(right)!)
    .map((symbol) => formulaCount(symbol, counts.get(symbol)!));
  const remaining = [...counts.entries()].filter(([symbol]) => !METAL_ORDER_INDEX.has(symbol));
  const hydrogens = counts.get("H");
  const oxygens = counts.get("O");
  const halides = remaining
    .filter(([symbol]) => HYDROGEN_HALIDES.has(symbol))
    .sort(([left], [right]) => left.localeCompare(right));
  const central = remaining
    .filter(([symbol]) => symbol !== "H" && symbol !== "O" && !HYDROGEN_HALIDES.has(symbol))
    .sort(([left], [right]) => left.localeCompare(right));

  // OH is the established written form for hydroxide and metal hydroxides.
  if (oxygens === 1 && hydrogens === 1 && central.length === 0 && halides.length === 0) {
    return [...metals, "OH"].join("");
  }
  // Oxyanions put an acidic hydrogen first, then their central atom(s), then oxygen: HCO3,
  // SO4, MnO4. Halides are counterions and therefore remain last.
  if (oxygens !== undefined) {
    return [
      ...metals,
      hydrogens === undefined ? "" : formulaCount("H", hydrogens),
      ...central.map(([symbol, amount]) => formulaCount(symbol, amount)),
      formulaCount("O", oxygens),
      ...halides.map(([symbol, amount]) => formulaCount(symbol, amount))
    ].join("");
  }
  // Ammonium and the other element-first hydrides are conventionally NH4 / NH3, not H4N.
  if (central.length === 1 && hydrogens !== undefined && ELEMENT_FIRST_HYDRIDES.has(central[0]![0])) {
    return [
      ...metals,
      formulaCount(central[0]![0], central[0]![1]),
      formulaCount("H", hydrogens),
      ...halides.map(([symbol, amount]) => formulaCount(symbol, amount))
    ].join("");
  }
  return [
    ...metals,
    ...central.map(([symbol, amount]) => formulaCount(symbol, amount)),
    hydrogens === undefined ? "" : formulaCount("H", hydrogens),
    ...halides.map(([symbol, amount]) => formulaCount(symbol, amount))
  ].join("");
}

/**
 * Display text for an agent. Display-only: the exact Hill formula is kept in the JSON record as
 * hillFormula. A charged species always carries its net charge — dropping it would turn hydroxide
 * into "HO" and bisulfate into "HSO4", i.e. a different species.
 */
function reactionFormula(result: CompositionResult): string | undefined {
  if (!result.formula || result.status !== "ok") return undefined;
  const charge = result.formalCharge ?? 0;
  return `${reactionFormulaBody(result, result.formula, charge)}${chargeSuperscript(charge)}`;
}

/** A radical reaction agent: no radical is ever shown above the arrow as SMILES text or a formula. */
class RadicalAgentRefusal extends Error {}

async function agentText(smiles: string, index: number): Promise<ReactionAgentText> {
  try {
    const detailed = await analyzeStructureDetailed({
      format: "smiles",
      value: smiles,
      runId: `chemdraft-cli-reaction-agent-${index + 1}`,
      startedAt: new Date().toISOString(),
      methodIds: ["rdkit.composition"]
    });
    const composition = detailed.run.results.find((result) =>
      result.methodId === "rdkit.composition" &&
      result.interpretationId === "source" &&
      result.kind === "composition"
    );
    if (composition?.kind !== "composition") {
      throw new Error("RDKit composition did not return a source result.");
    }
    if (composition.radicalElectronCount > 0) {
      throw new RadicalAgentRefusal(
        `Reaction agent "${smiles}" is a radical. ChemDraft cannot yet show a radical above the reaction arrow; ` +
        "give it as a reactant or product, or name it in the conditions text."
      );
    }
    const text = reactionFormula(composition);
    if (!text) {
      const reason = composition.applicability.reasons[0] ?? composition.warnings[0]?.message;
      throw new Error(reason ?? "RDKit composition declined to provide a formula.");
    }
    return {
      smiles,
      text,
      source: "formula",
      ...(composition.formula ? { hillFormula: composition.formula } : {})
    };
  } catch (error) {
    if (error instanceof RadicalAgentRefusal) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Unable to validate reaction agent SMILES "${smiles}": ${message}`);
  }
}

/** Build and crop one reaction scheme. Agents use composition-only validation and formula labels. */
export async function renderReactionScheme(
  input: string | ParsedReactionSmiles,
  options: {
    style?: FigureStyle;
    arrow?: ReactionArrowKind;
    conditions?: string;
    above?: readonly string[];
    below?: readonly string[];
    caption?: string;
    background?: RenderBackground;
  } = {}
): Promise<RenderedReactionScheme> {
  validateReactionLabels(options);
  const parsed = typeof input === "string" ? parseReactionSmiles(input) : input;
  const arrow = options.arrow ?? "forward";
  if (!ARROW_KINDS.has(arrow)) reactionArrow(arrow);
  const background = options.background ?? renderDefaults.background;
  reactionBackground(background);
  installNodeEngines();

  let componentIndex = 0;
  const depictAll = async (components: readonly string[]): Promise<BuiltSmilesDocument[]> => {
    const depicted: BuiltSmilesDocument[] = [];
    for (const smiles of components) {
      depicted.push(await depictComponent(smiles, componentIndex, options.style));
      componentIndex += 1;
    }
    return depicted;
  };
  const reactants = await depictAll(parsed.reactants);
  const products = await depictAll(parsed.products);
  const agentResults = await Promise.all(parsed.agents.map(agentText));
  const agentTexts = agentResults;
  const conditionText = [...agentTexts.map((agent) => agent.text), ...(options.conditions?.trim() ? [options.conditions.trim()] : [])]
    .join(", ");
  const componentFor = (component: BuiltSmilesDocument) => ({
    molecule: component.molecule
  });
  const orientationWarnings: string[] = [];
  const alignProduct = await createReactionProductAligner().catch(error => {
    orientationWarnings.push(`Shared-core orientation unavailable: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  });
  const { document, warnings: layoutWarnings, alignmentWarnings } = await layoutReactionSchemeAsync({
    alignProduct,
    radicalDots: true,
    style: options.style,
    reactants: reactants.map(componentFor),
    products: products.map(componentFor),
    arrowKind: arrow,
    conditionText,
    above: options.above,
    below: options.below,
    caption: options.caption,
    anchor: { x: renderDefaults.padding, y: renderDefaults.padding },
    gutter: REACTION_GUTTER,
    bondLength: renderDefaults.bondLength,
    pagePadding: renderDefaults.padding
  });
  // Every component radical is drawn as exactly as many dots on its own atom.
  for (const object of document.pages[0]!.objects) {
    if (object.type === "molecule") verifyRadicalMarks(object, document.pages[0]!.objects);
  }

  await ensureSvgFontsLoaded(document);
  const exported = exportDocumentToSvg(document, {
    background: background === "white" ? "#ffffff" : "transparent"
  });
  const cropped = cropDocumentSvgToContent(
    exported.contents,
    document,
    renderDefaults.padding,
    background,
    false,
    options.style
  );

  return {
    ...parsed,
    layouts: [...reactants, ...products].map(component => ({ smiles: component.smiles, layout: component.layout })),
    document,
    svg: cropped.svg,
    viewBox: cropped.viewBox,
    arrow,
    conditions: conditionText,
    agentTexts,
    alignmentWarnings,
    warnings: [
      ...reactants,
      ...products
    ].flatMap((component) => component.warnings)
      .concat(orientationWarnings, layoutWarnings, exported.warnings.map((warning) => warning.message))
  };
}

async function renderReactionJob(job: ReactionJob, io: CliIo): Promise<boolean> {
  writeProgress(io, `Rendering reaction ${job.name}\u2026`);
  try {
    const rendered = await renderReactionScheme(job.input, {
      style: job.style,
      arrow: job.arrow,
      conditions: job.conditions,
      above: job.above,
      below: job.below,
      caption: job.caption,
      background: job.background
    });
    await mkdir(dirname(job.out), { recursive: true });
    const format = outputFormat(job.out);
    await writeFile(
      job.out,
      format === "svg" ? rendered.svg : svgToPng(rendered.svg, job.width, job.style, job.dpi)
    );
    writeJsonLine(io, {
      name: job.name,
      ok: true,
      ...figureStyleResult(job, rendered.viewBox, format === "png"),
      out: job.out,
      reactants: rendered.reactants,
      agents: rendered.agents,
      agentTexts: rendered.agentTexts,
      products: rendered.products,
      arrow: rendered.arrow,
      conditions: rendered.conditions,
      layouts: rendered.layouts,
      warnings: rendered.warnings,
      alignmentWarnings: rendered.alignmentWarnings
    });
    writeProgress(io, `Wrote ${job.out}`);
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    writeJsonLine(io, {
      name: job.name,
      ok: false,
      style: job.style ?? "fit",
      ...(job.rxn !== undefined ? { rxn: job.rxn } : {
        reactants: job.input.reactants,
        agents: job.input.agents,
        products: job.input.products
      }),
      out: job.out,
      error: message
    });
    writeProgress(io, `Failed ${job.name}: ${message}`);
    return false;
  }
}

export async function runReactionCommand(
  argv: readonly string[],
  io: CliIo = defaultCliIo
): Promise<CliExitCode> {
  try {
    const parsed = parseArguments(argv);
    if ("help" in parsed) {
      io.stdout(reactionHelp);
      return cliExitCode.ok;
    }
    const jobs = parsed.mode === "single" ? [parsed.job!] : await readReactionJobs(parsed);
    validateFigureDpi(parsed, jobs.some((job) => outputFormat(job.out) === "png"));
    let allSucceeded = true;
    for (const job of jobs) {
      if (!await renderReactionJob(job, io)) allSucceeded = false;
    }
    return resultExitCode(allSucceeded);
  } catch (error) {
    return handleCliError(error, io, "reaction");
  }
}

export const reactionCommand = {
  name: "reaction",
  summary: "Render reaction SMILES as a cropped reaction scheme.",
  run: runReactionCommand
} as const;
