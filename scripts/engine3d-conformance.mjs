#!/usr/bin/env node
// Interactive 3D conformance: the module parity gate against the committed release natives' goldens.
//
//   node --import tsx scripts/engine3d-conformance.mjs [--engine module] [--candidate <dir>] [--bounds-file <path>]
//   node scripts/engine3d-conformance.mjs --write-inputs
//   node scripts/engine3d-conformance.mjs --bounds
//   node --import tsx scripts/engine3d-conformance.mjs --stereo-scan [--out <dir>]
//
// The gate (the default; `--engine module` is still accepted, any other engine is refused) replays
// every transcript through the vendored WebAssembly module and gates it against all three release
// natives' goldens at once with gateModuleTranscript: message order and every exact field; each
// engine's own engine values; every atom of every coordinate frame and commit within the `module`
// entry's b of bounds.json, and every energy within its be; the app's energy label equal wherever
// the three natives' labels are, unless the module's energy is within be of theirs and its
// displayed number one step of the last displayed digit from theirs; and the timing markers in its
// diagnostics equal to each native's (so the timing switch is honoured). It exits 1 on any problem.
// For tests only: --candidate <dir> gates <dir>/<transcript>.jsonl (recorded module stdout) and
// <dir>/<transcript>.stderr.txt (its diagnostics, required) instead of running the module, and
// --bounds-file <path> reads another bounds.json (default the committed one).
//
// --write-inputs rewrites the committed input files except the handshake, which stays as committed.
//
// --bounds measures the top-level b and be again from the goldens and keeps the `module` entry, which
// is set by hand.
//
// --stereo-scan runs the stereo transcript on the module at pull reaches 1 to 4 and writes
// <out>/stereo-scan.json: for each reach, each drag frame's handedness at the stereocenter against
// frame 0, read from the module's JSON output, and the first inverted frame. It exits 0 whatever it
// finds.
//
// --bounds reads only the committed goldens and imports only node: modules (through the library), so
// it runs with no `pnpm install`. The gate and the stereo scan load the smoke library and the
// adapter lazily and need the workspace install and `--import tsx`.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  BOUNDS_PATH,
  FIXTURES_DIR,
  RELEASE_NATIVES,
  SWITCHES,
  TRANSCRIPTS,
  appEnergyLabel,
  gateModuleTranscript,
  largestDifferences,
  measureBounds,
  moduleEngineValues,
  readGolden,
  readGoldenStderr,
  readGoldensByPlatform,
  readInputLines,
  stereoLinesWithReach,
  stereoScanFrames,
  writeInputs
} from "./engine3d-conformance-lib.mjs";

const args = process.argv.slice(2);

function option(name) {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) fail(`Missing value for ${name}.`);
  return value;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

// The module parity gate: every transcript run on the module (or read from --candidate) and gated
// against all three release natives at once by gateModuleTranscript, with the module bounds of
// bounds.json's `module` entry. Any problem exits 1.
async function replayModule() {
  const { readModuleBounds, runModule } = await import("./engine3d-smoke-lib.mjs");
  const boundsFile = resolve(option("--bounds-file") ?? BOUNDS_PATH);
  const candidateDir = option("--candidate");
  const { b, be } = readModuleBounds(boundsFile);
  // The natives' spread must have been measured over every transcript the gate runs.
  const measured = JSON.parse(readFileSync(boundsFile, "utf8")).transcripts ?? [];
  const uncovered = TRANSCRIPTS.map(({ name }) => name).filter((name) => !measured.includes(name));
  if (uncovered.length > 0) fail(`${boundsFile}: the natives' bounds were not measured over ${uncovered.join(", ")}.`);
  const moduleEngine = await moduleEngineValues();
  const energyLabel = await appEnergyLabel();
  let failed = 0;
  let problemCount = 0;
  for (const entry of TRANSCRIPTS) {
    const references = {};
    const referenceDiagnostics = {};
    for (const triple of RELEASE_NATIVES) {
      const golden = readGolden(triple, entry.name);
      if (!golden) fail(`No golden for ${triple}/${entry.name}.`);
      references[triple] = golden.stdout;
      const stderr = readGoldenStderr(triple, entry.name);
      if (stderr === undefined) fail(`No recorded diagnostics for ${triple}/${entry.name}.`);
      referenceDiagnostics[triple] = stderr;
    }
    let stdout;
    let diagnostics;
    if (candidateDir) {
      const path = join(resolve(candidateDir), `${entry.name}.jsonl`);
      const stderrPath = join(resolve(candidateDir), `${entry.name}.stderr.txt`);
      const absent = [path, stderrPath].filter((each) => !existsSync(each));
      if (absent.length > 0) {
        console.log(`::error::module ${entry.name}: no candidate at ${absent.join(", ")}.`);
        failed += 1;
        continue;
      }
      stdout = readFileSync(path, "utf8");
      diagnostics = readFileSync(stderrPath, "utf8");
    } else {
      // All four switches removed, then the transcript's set.
      const env = { ...Object.fromEntries(SWITCHES.map((name) => [name, undefined])), ...entry.env };
      const result = await runModule(readInputLines(entry.input).map((line) => JSON.parse(line)), env);
      if (result.code !== 0) {
        console.log(`::error::module ${entry.name}: the module failed: ${result.stderr.trim()}`);
        failed += 1;
        continue;
      }
      stdout = result.stdout;
      diagnostics = result.stderr;
    }
    const problems = await gateModuleTranscript(entry.name, stdout, {
      references, referenceDiagnostics, moduleDiagnostics: diagnostics, b, be, moduleEngine, energyLabel
    });
    if (problems.length > 0) {
      for (const problem of problems) console.log(`::error::module ${problem.message}`);
      failed += 1;
      problemCount += problems.length;
    } else {
      console.log(`module ${entry.name}: every exact field matches all three release natives, coordinates within ${b} A, ` +
        `energies within ${be} kJ/mol, energy labels equal where the natives agree (or one displayed step apart within be), ` +
        "timing markers as the natives'.");
    }
  }
  if (failed > 0) {
    console.log(`${failed} of ${TRANSCRIPTS.length} module transcripts fail the parity gate (${problemCount} problems).`);
    // exitCode, not process.exit: exit can drop stdout not yet flushed to a pipe.
    process.exitCode = 1;
    return;
  }
  console.log(`All ${TRANSCRIPTS.length} module transcripts pass the parity gate against ${RELEASE_NATIVES.join(", ")}.`);
}

const STEREO_SCAN_REACHES = [1, 2, 3, 4];

async function stereoScan() {
  const { runModule } = await import("./engine3d-smoke-lib.mjs");
  const out = resolve(option("--out") ?? mkdtempSync(join(tmpdir(), "engine3d-stereo-scan-")));
  const entry = TRANSCRIPTS.find(({ name }) => name === "stereo");
  const committed = readInputLines(entry.input);
  const raw = join(out, "stereo-scan", "module");
  mkdirSync(raw, { recursive: true });
  // All four switches removed, then the transcript's set.
  const env = { ...Object.fromEntries(SWITCHES.map((name) => [name, undefined])), ...entry.env };
  const results = [];
  for (const reach of STEREO_SCAN_REACHES) {
    const { lines, centerId, neighborIds } = stereoLinesWithReach(committed, reach);
    const run = await runModule(lines.map((line) => JSON.parse(line)), env);
    const result = { stdout: run.stdout, stderr: run.stderr, exitCode: run.code };
    writeFileSync(join(raw, `stereo.reach-${reach}.jsonl`), result.stdout);
    writeFileSync(join(raw, `stereo.reach-${reach}.stderr.txt`), result.stderr);
    let judged;
    try {
      judged = stereoScanFrames(result.stdout, centerId, neighborIds);
    } catch (error) {
      judged = { frames: [], settle: null, firstInvertedFrame: null, error: String(error?.message ?? error) };
    }
    results.push({ reach, centerId, neighborIds, exitCode: result.exitCode, ...judged });
    console.log(`module stereo reach ${reach}: first inverted frame ${judged.firstInvertedFrame ?? "none"}` +
      `${judged.settle ? `, settle ${judged.settle.inverted ? "inverted" : "not inverted"}` : ""}, exit ${result.exitCode}` +
      `${judged.error ? ` (${judged.error})` : ""}.`);
  }
  writeFileSync(join(out, "stereo-scan.json"), `${JSON.stringify({ engine: "module", results }, null, 2)}\n`);
  console.log(`Wrote ${join(out, "stereo-scan.json")}.`);
}

function bounds() {
  const goldens = readGoldensByPlatform();
  const measured = measureBounds(goldens);
  const { module } = JSON.parse(readFileSync(BOUNDS_PATH, "utf8"));
  writeFileSync(BOUNDS_PATH, `${JSON.stringify({ ...measured, module }, null, 2)}\n`);
  console.log(`B = ${measured.b}, Be = ${measured.be} (release natives ${RELEASE_NATIVES.join(", ")}); wrote ${BOUNDS_PATH}.`);
  const linux = "x86_64-unknown-linux-gnu";
  for (const native of RELEASE_NATIVES) {
    let largest = { distance: 0, energy: 0 };
    for (const { name } of TRANSCRIPTS) {
      if (goldens[linux]?.[name] === undefined || goldens[native]?.[name] === undefined) continue;
      const pair = largestDifferences(goldens[native][name], goldens[linux][name]);
      largest = { distance: Math.max(largest.distance, pair.distance), energy: Math.max(largest.energy, pair.energy) };
    }
    console.log(`${linux} vs ${native} (not part of B): largest distance ${largest.distance}, energy difference ${largest.energy}.`);
  }
}

const engine = option("--engine") ?? "module";
if (engine !== "module") fail(`Unknown engine: ${engine}. The only engine is module.`);

const KNOWN_FLAGS = new Set(["--engine", "--candidate", "--bounds-file", "--out", "--write-inputs", "--bounds", "--stereo-scan"]);
const unknown = args.filter((arg) => arg.startsWith("--") && !KNOWN_FLAGS.has(arg));
if (unknown.length > 0) {
  fail(`Unknown option ${unknown.join(", ")}. Usage: engine3d-conformance.mjs [--engine module] [--candidate <dir>] [--bounds-file <path>] | --write-inputs | --bounds | --stereo-scan [--out <dir>]`);
}

if (args.includes("--write-inputs")) {
  await writeInputs();
  console.log(`Wrote the input files under ${join(FIXTURES_DIR, "inputs")}; the handshake stays as committed.`);
} else if (args.includes("--bounds")) {
  bounds();
} else if (args.includes("--stereo-scan")) {
  await stereoScan();
} else {
  await replayModule();
}
