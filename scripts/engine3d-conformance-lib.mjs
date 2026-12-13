// Interactive 3D conformance: committed request transcripts, replayed against the committed
// avogadro3d-sidecar helpers, with each platform's stdout committed as a golden.
//
// Only `node:` modules are imported at top level. A later job replays a freshly built helper on a
// runner with no `pnpm install`, so --replay, --record and --bounds must never need a package.
// `writeInputs()` is the one function that loads OpenChemLib (and the smoke library that loads it),
// lazily, and it runs once by hand: OpenChemLib's coordinate inventor is unseeded, so requests are
// generated once and committed, and a replay never rebuilds them.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
export const FIXTURES_DIR = join(ROOT_DIR, "scripts", "fixtures", "engine3d-conformance");
export const INPUTS_DIR = join(FIXTURES_DIR, "inputs");
export const BOUNDS_PATH = join(FIXTURES_DIR, "bounds.json");

/** The four switches the helper reads once at start (engine3dEnvFlagEnabled in main.cpp). */
export const SWITCHES = Object.freeze([
  "CHEMDRAFT_ENGINE3D_TIMING",
  "CHEMDRAFT_ENGINE3D_ANNEAL_SETTLE",
  "CHEMDRAFT_ENGINE3D_NO_REUSE",
  "CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG"
]);

export const INPUTS = Object.freeze(["structure43", "hold200", "octane-fold", "handshake", "reseed", "refusals", "stereo"]);

/** The four platforms with a real committed helper (the aarch64 Linux file is a placeholder). */
export const PLATFORMS = Object.freeze([
  "aarch64-apple-darwin",
  "x86_64-apple-darwin",
  "x86_64-pc-windows-msvc",
  "x86_64-unknown-linux-gnu"
]);

/** The three helpers ChemDraft ships; B and Be are measured between these only. */
export const RELEASE_NATIVES = Object.freeze(["aarch64-apple-darwin", "x86_64-apple-darwin", "x86_64-pc-windows-msvc"]);

const transcript = (name, input, env = {}) => Object.freeze({ name, input, env: Object.freeze(env) });

/**
 * Eighteen transcripts over seven input files. Each runs with all four switches deleted from the
 * environment, then the listed ones set.
 */
export const TRANSCRIPTS = Object.freeze([
  transcript("structure43", "structure43"),
  transcript("structure43.continuous-drag-0", "structure43", { CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG: "0" }),
  transcript("structure43.anneal-settle-1", "structure43", { CHEMDRAFT_ENGINE3D_ANNEAL_SETTLE: "1" }),
  transcript("structure43.no-reuse-1", "structure43", { CHEMDRAFT_ENGINE3D_NO_REUSE: "1" }),
  transcript("structure43.timing-1", "structure43", { CHEMDRAFT_ENGINE3D_TIMING: "1" }),
  transcript("hold200.continuous", "hold200", { CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG: "1" }),
  transcript("hold200.deterministic", "hold200", { CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG: "0" }),
  transcript("octane-fold", "octane-fold"),
  transcript("octane-fold.continuous-drag-0", "octane-fold", { CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG: "0" }),
  transcript("octane-fold.anneal-settle-1", "octane-fold", { CHEMDRAFT_ENGINE3D_ANNEAL_SETTLE: "1" }),
  transcript("octane-fold.no-reuse-1", "octane-fold", { CHEMDRAFT_ENGINE3D_NO_REUSE: "1" }),
  transcript("octane-fold.timing-1", "octane-fold", { CHEMDRAFT_ENGINE3D_TIMING: "1" }),
  transcript("octane-anneal-off", "octane-fold", { CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG: "0", CHEMDRAFT_ENGINE3D_TIMING: "1" }),
  transcript("octane-anneal-on", "octane-fold", {
    CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG: "0", CHEMDRAFT_ENGINE3D_TIMING: "1", CHEMDRAFT_ENGINE3D_ANNEAL_SETTLE: "1"
  }),
  transcript("handshake", "handshake"),
  transcript("reseed", "reseed"),
  transcript("refusals", "refusals"),
  transcript("stereo", "stereo")
]);

// ---------------------------------------------------------------------------------------------
// Helpers and paths

/** The committed helper's target triple for a platform and architecture (both always passed in). */
export function helperFor(platform, arch) {
  const triple = {
    "darwin/arm64": "aarch64-apple-darwin",
    "darwin/x64": "x86_64-apple-darwin",
    "win32/x64": "x86_64-pc-windows-msvc",
    "linux/x64": "x86_64-unknown-linux-gnu"
  }[`${platform}/${arch}`];
  if (!triple) throw new Error(`No committed 3D helper for ${platform}/${arch}.`);
  return triple;
}

/** The committed helper for a triple; the file name follows the triple, not the host. */
export function defaultHelperPath(triple, rootDir = ROOT_DIR) {
  const suffix = triple.includes("-windows-") ? ".exe" : "";
  return join(rootDir, "apps", "desktop", "src-tauri", "binaries", `avogadro3d-sidecar-${triple}${suffix}`);
}

export function inputPath(input, inputsDir = INPUTS_DIR) {
  return join(inputsDir, `${input}.jsonl`);
}

export function goldenPath(triple, name, fixturesDir = FIXTURES_DIR) {
  return join(fixturesDir, triple, `${name}.jsonl`);
}

/** The request lines of a committed input file, without their newlines, exactly as sent. */
export function readInputLines(input, inputsDir = INPUTS_DIR) {
  const text = readFileSync(inputPath(input, inputsDir), "utf8");
  if (text.length > 0 && !text.endsWith("\n")) throw new Error(`${inputPath(input, inputsDir)} does not end with a newline.`);
  return text.length === 0 ? [] : text.slice(0, -1).split("\n");
}

export function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

// ---------------------------------------------------------------------------------------------
// Goldens

/** A golden is a header line, then the helper's stdout verbatim. */
export function formatGolden({ transcript: name, platform, helperSha256, env, exitCode }, stdout) {
  return `${JSON.stringify({ transcript: name, platform, helperSha256, env, exitCode })}\n${stdout}`;
}

export function parseGolden(text) {
  const newline = text.indexOf("\n");
  if (newline === -1) throw new Error("A golden needs a header line.");
  return { header: JSON.parse(text.slice(0, newline)), stdout: text.slice(newline + 1) };
}

export function readGolden(triple, name, fixturesDir = FIXTURES_DIR) {
  const path = goldenPath(triple, name, fixturesDir);
  return existsSync(path) ? parseGolden(readFileSync(path, "utf8")) : undefined;
}

/** A golden's recorded diagnostics (the helper's stderr), or undefined when none was recorded. */
export function readGoldenStderr(triple, name, fixturesDir = FIXTURES_DIR) {
  const path = join(fixturesDir, triple, `${name}.stderr.txt`);
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
}

/** stdout split into its lines; every line the helper prints ends with a newline. */
export function stdoutLines(stdout) {
  if (stdout === "") return [];
  const lines = stdout.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** The first 1-based stdout line where two outputs differ, or undefined when they are identical. */
export function firstDifferingLine(expected, actual) {
  if (expected === actual) return undefined;
  const left = expected.split("\n");
  const right = actual.split("\n");
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    if (left[index] !== right[index]) return index + 1;
  }
  return Math.max(left.length, right.length);
}

// ---------------------------------------------------------------------------------------------
// Running a helper

/** The child's environment: the caller's, all four switches deleted, then the listed ones set. */
export function transcriptEnv(env, baseEnv = process.env) {
  const result = { ...baseEnv };
  for (const name of Object.keys(result)) {
    if (SWITCHES.includes(name.toUpperCase())) delete result[name];
  }
  return { ...result, ...env };
}

/**
 * Spawn `<helper> --stdio`, write every request line, close stdin, and collect stdout and stderr.
 * Never reads CHEMDRAFT_ENGINE3D_SIDECAR: the helper is always passed in.
 */
export function runTranscript(helper, inputLines, env, { timeoutMs = 15 * 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(helper, ["--stdio"], { stdio: ["pipe", "pipe", "pipe"], env: transcriptEnv(env) });
    const stdout = [];
    const stderr = [];
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    // A helper that exits early closes its stdin; the exit code reports that, not an EPIPE.
    child.stdin.on("error", () => {});
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolve({
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
        exitCode: timedOut ? `timeout after ${timeoutMs} ms` : code ?? `signal ${signal}`
      });
    });
    child.stdin.end(inputLines.map((line) => `${line}\n`).join(""));
  });
}

// ---------------------------------------------------------------------------------------------
// Comparing transcripts

const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const show = (value) => JSON.stringify(value);
const join_ = (path, key) => (path ? `${path}.${key}` : key);

function parsedLines(transcriptValue) {
  if (typeof transcriptValue !== "string") return transcriptValue.map((message) => ({ message }));
  return stdoutLines(transcriptValue).map((line) => {
    try {
      return { message: JSON.parse(line) };
    } catch {
      return { invalid: line };
    }
  });
}

function deepEqual(left, right) {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((value, index) => deepEqual(value, right[index]));
  }
  if (!isRecord(left) || !isRecord(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && deepEqual(left[key], right[key]));
}

export function distance(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

const isCoordinate = (value) => isRecord(value) && ["x", "y", "z"].every((axis) => typeof value[axis] === "number");

/**
 * Compare two transcripts (stdout strings or arrays of parsed messages) line by line. Every line
 * must have exactly the reference line's keys at every level, and every value must be equal, with
 * three exceptions: each atom of a `coords3dByAtomId` may move up to `b` (Euclidean), each `energy`
 * may differ by up to `be`, and `engine`, when `options.engine` is given, must equal
 * `options.engine.reference` on the reference side and `options.engine.candidate` on the other.
 * Returns the problems found, each `{ line, path, message }`; none means the transcripts conform.
 */
export function compareTranscripts(reference, candidate, { b, be, engine } = {}) {
  if (!(b >= 0) || !(be >= 0)) throw new Error("compareTranscripts needs non-negative b and be.");
  const left = parsedLines(reference);
  const right = parsedLines(candidate);
  const problems = [];
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const line = index + 1;
    const report = (path, message) => problems.push({ line, path, message: `line ${line}: ${path ? `${path}: ` : ""}${message}` });
    if (index >= right.length) {
      report("", "missing from the candidate");
      continue;
    }
    if (index >= left.length) {
      report("", "extra in the candidate");
      continue;
    }
    if (left[index].invalid !== undefined || right[index].invalid !== undefined) {
      if (left[index].invalid !== right[index].invalid) report("", "is not a JSON line on one side");
      continue;
    }
    compareValues(left[index].message, right[index].message, "", { b, be, engine }, report);
  }
  return problems;
}

function compareValues(left, right, path, options, report) {
  if (isRecord(left) && isRecord(right)) {
    for (const key of Object.keys(left)) {
      if (!Object.hasOwn(right, key)) report(join_(path, key), "missing from the candidate");
    }
    for (const key of Object.keys(right)) {
      if (!Object.hasOwn(left, key)) report(join_(path, key), "extra in the candidate");
    }
    for (const key of Object.keys(left)) {
      if (!Object.hasOwn(right, key)) continue;
      const childPath = join_(path, key);
      if (key === "coords3dByAtomId" && isRecord(left[key]) && isRecord(right[key])) {
        compareCoordinates(left[key], right[key], childPath, options, report);
      } else if (key === "energy" && typeof left[key] === "number" && typeof right[key] === "number") {
        const difference = Math.abs(left[key] - right[key]);
        if (difference > options.be) report(childPath, `energy differs by ${difference} (more than be ${options.be})`);
      } else if (key === "engine" && options.engine) {
        if (!deepEqual(left[key], options.engine.reference)) report(childPath, `reference engine ${show(left[key])} is not ${show(options.engine.reference)}`);
        if (!deepEqual(right[key], options.engine.candidate)) report(childPath, `candidate engine ${show(right[key])} is not ${show(options.engine.candidate)}`);
      } else {
        compareValues(left[key], right[key], childPath, options, report);
      }
    }
    return;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) {
      report(path, `${show(left)} != ${show(right)}`);
      return;
    }
    left.forEach((value, index) => compareValues(value, right[index], `${path}[${index}]`, options, report));
    return;
  }
  if (!Object.is(left, right) && !(left === 0 && right === 0)) report(path, `${show(left)} != ${show(right)}`);
}

function compareCoordinates(left, right, path, options, report) {
  for (const atomId of Object.keys(left)) {
    if (!Object.hasOwn(right, atomId)) report(join_(path, atomId), `atom ${atomId} is missing from the candidate`);
  }
  for (const atomId of Object.keys(right)) {
    if (!Object.hasOwn(left, atomId)) report(join_(path, atomId), `atom ${atomId} is extra in the candidate`);
  }
  for (const atomId of Object.keys(left)) {
    if (!Object.hasOwn(right, atomId)) continue;
    const atomPath = join_(path, atomId);
    const [from, to] = [left[atomId], right[atomId]];
    if (!isCoordinate(from) || !isCoordinate(to) || Object.keys(from).length !== 3 || Object.keys(to).length !== 3) {
      compareValues(from, to, atomPath, options, report);
      continue;
    }
    const moved = distance(from, to);
    if (moved > options.b) report(atomPath, `atom ${atomId} moved ${moved} (more than b ${options.b})`);
  }
}

// ---------------------------------------------------------------------------------------------
// Measuring how far the release natives differ

/**
 * The largest per-atom distance and energy difference between two transcripts, line by line,
 * wherever both carry the same atom (any `coords3dByAtomId`) or the same `energy`.
 */
export function largestDifferences(reference, candidate) {
  const left = parsedLines(reference);
  const right = parsedLines(candidate);
  let largestDistance = 0;
  let largestEnergy = 0;
  const walk = (a, c) => {
    if (Array.isArray(a) && Array.isArray(c)) {
      a.forEach((value, index) => walk(value, c[index]));
      return;
    }
    if (!isRecord(a) || !isRecord(c)) return;
    for (const key of Object.keys(a)) {
      if (!Object.hasOwn(c, key)) continue;
      if (key === "coords3dByAtomId" && isRecord(a[key]) && isRecord(c[key])) {
        for (const atomId of Object.keys(a[key])) {
          if (isCoordinate(a[key][atomId]) && isCoordinate(c[key][atomId])) {
            largestDistance = Math.max(largestDistance, distance(a[key][atomId], c[key][atomId]));
          }
        }
      } else if (key === "energy" && typeof a[key] === "number" && typeof c[key] === "number") {
        largestEnergy = Math.max(largestEnergy, Math.abs(a[key] - c[key]));
      } else {
        walk(a[key], c[key]);
      }
    }
  };
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    walk(left[index].message, right[index].message);
  }
  return { distance: largestDistance, energy: largestEnergy };
}

/**
 * B and Be: the largest per-atom distance and the largest energy difference between any two of
 * the three release natives, over every line of every transcript.
 * `goldensByPlatform` is `{ [triple]: { [transcript]: stdout } }`.
 */
export function measureBounds(goldensByPlatform, { natives = RELEASE_NATIVES, transcripts = TRANSCRIPTS.map((t) => t.name) } = {}) {
  let b = 0;
  let be = 0;
  for (const name of transcripts) {
    for (let i = 0; i < natives.length; i += 1) {
      for (let j = i + 1; j < natives.length; j += 1) {
        const reference = goldensByPlatform[natives[i]]?.[name];
        const candidate = goldensByPlatform[natives[j]]?.[name];
        if (reference === undefined || candidate === undefined) {
          throw new Error(`No golden for ${reference === undefined ? natives[i] : natives[j]}/${name}.`);
        }
        const largest = largestDifferences(reference, candidate);
        b = Math.max(b, largest.distance);
        be = Math.max(be, largest.energy);
      }
    }
  }
  return { b, be, natives: [...natives], transcripts: [...transcripts] };
}

/** Every committed golden's stdout for the given platforms, `{ [triple]: { [transcript]: stdout } }`. */
export function readGoldensByPlatform(platforms = PLATFORMS, fixturesDir = FIXTURES_DIR) {
  return Object.fromEntries(platforms.map((triple) => [triple, Object.fromEntries(TRANSCRIPTS.flatMap(({ name }) => {
    const golden = readGolden(triple, name, fixturesDir);
    return golden ? [[name, golden.stdout]] : [];
  }))]));
}

// ---------------------------------------------------------------------------------------------
// Writing the inputs (once, by hand; loads OpenChemLib lazily)

export const STRUCTURE43_SMILES = String.raw`CCN1/C(=C\C=C\C=C\C=C\C2=[N+](C3=C(C2)C=C(C=C3)S(=O)(=O)[O-])CCCCCC(=O)O)/CC4=C1C=CC(=C4)S(=O)(=O)O`;
export const STEREO_SMILES = String.raw`C[C@@H](O)[C@H](Cl)/C=C/C`;
export const STEREO_PULL_FRAMES = 8;
// How far the oxygen's pull runs, as a multiple of the way from its seed to its mirror image.
// 1 ends at the mirror image. Measured with the stereo scan on all four CI hosts (Linux x86_64,
// Apple-silicon macOS, Intel macOS, Windows): reach 1 never inverts the stereocenter; reach 2 first
// inverts at drag frame 5; reach 3 at frame 3; reach 4 at frame 1. Reach 2 is the smallest that
// inverts on every host. If a release native's stereo golden then fails no frame of the app's
// stereo check, lengthen the pull here, rewrite the inputs and re-record every golden.
export const STEREO_PULL_REACH = 2;
const SESSION = "engine3d-session-1";

/** Write the seven input files under scripts/fixtures/engine3d-conformance/inputs/. */
export async function writeInputs(inputsDir = INPUTS_DIR) {
  const smoke = await import("./engine3d-smoke-lib.mjs");
  const { handshakeRequests } = await import("./check-engine3d-sidecar.mjs");
  const OCL = createRequire(new URL("../apps/desktop/package.json", import.meta.url))("openchemlib");
  // The conformer generator needs OpenChemLib's torsion tables, registered once (as the adapter does).
  OCL.Resources.registerFromNodejs();

  // The real-structure and hold-steady smokes' parameters.
  const structureFixture = smoke.createFixtureFromSmiles(STRUCTURE43_SMILES, 2);
  const structureTarget = smoke.outwardDragTarget(structureFixture, 1.7, 0.85);
  const structure43 = smoke.createTranscript(structureFixture, structureTarget, { approachFrames: 5, holdFrames: 0 });
  const hold200 = smoke.createTranscript(structureFixture, structureTarget, { approachFrames: 5, holdFrames: 200 });

  // The anneal smoke's parameters.
  const octaneFixture = smoke.createFixtureFromSmiles("CCCCCCCC", 1);
  const octaneTarget = smoke.foldDragTarget(octaneFixture, 6, 0.8, 0.6);
  const octaneFold = smoke.createTranscript(octaneFixture, octaneTarget, { approachFrames: 5, holdFrames: 0 });

  const handshake = handshakeRequests().split("\n").filter((line) => line.length > 0);

  const lines = {
    structure43: structure43.map((request) => JSON.stringify(request)),
    hold200: hold200.map((request) => JSON.stringify(request)),
    "octane-fold": octaneFold.map((request) => JSON.stringify(request)),
    handshake,
    reseed: reseedRequests(structure43).map((request) => JSON.stringify(request)),
    refusals: refusalLines(handshake[0]),
    stereo: stereoRequests(smoke, OCL).map((request) => JSON.stringify(request))
  };
  mkdirSync(inputsDir, { recursive: true });
  for (const input of INPUTS) {
    writeFileSync(inputPath(input, inputsDir), lines[input].map((line) => `${line}\n`).join(""));
  }
  return lines;
}

function reseedRequests(structure43) {
  const [create, begin, drag1, drag2, drag3, drag4] = structure43;
  const atomId = begin.atomId;
  const protocolVersion = create.protocolVersion;
  return [
    create, begin, drag1, drag2, drag3,
    { protocolVersion, type: "createSession", requestId: "req_reseed", sessionId: SESSION, input: create.input },
    { protocolVersion, type: "beginDrag", requestId: "req_begin_2", sessionId: SESSION, atomId },
    { protocolVersion, type: "updateDrag", requestId: "req_drag_reseed", sessionId: SESSION, atomId, target: drag4.target },
    { protocolVersion, type: "endDrag", requestId: "req_end_2", sessionId: SESSION, atomId },
    { protocolVersion, type: "commit", requestId: "req_commit", sessionId: SESSION },
    { protocolVersion, type: "dispose", requestId: "req_dispose", sessionId: SESSION }
  ];
}

const HANDSHAKE_OXYGEN_LINE = "    2.0300    1.3500    0.1000 O   0  0  0  0  0  0  0  0  0  0  0  0";
const UNSUPPORTED_OXYGEN_LINE = "    2.0300    1.3500    0.1000 Xx  0  0  0  0  0  0  0  0  0  0  0  0";

function refusalLines(handshakeCreateLine) {
  const create = JSON.parse(handshakeCreateLine);
  const { protocolVersion, sessionId } = create;
  const request = (requestId, type, extra = {}) => JSON.stringify({ protocolVersion, requestId, sessionId, type, ...extra });
  const target = { x: 1, y: 1, z: 1 };
  // One exact replacement of the handshake oxygen's whole atom line: UFF has no type for "Xx".
  const occurrences = create.input.molfile.split(HANDSHAKE_OXYGEN_LINE).length - 1;
  if (occurrences !== 1) throw new Error(`Expected the handshake oxygen atom line exactly once in the handshake molfile, found ${occurrences}.`);
  const unsupported = create.input.molfile.replace(HANDSHAKE_OXYGEN_LINE, UNSUPPORTED_OXYGEN_LINE);
  return [
    handshakeCreateLine,
    request("refuse-begin-missing", "beginDrag", { atomId: "missing" }),
    request("refuse-update-missing", "updateDrag", { atomId: "missing", target }),
    request("refuse-end-missing", "endDrag", { atomId: "missing" }),
    JSON.stringify({ protocolVersion, requestId: "refuse-no-session", type: "updateDrag", atomId: "a1", target }),
    request("refuse-v3000", "createSession", { input: { ...create.input, format: "molfile-v3000" } }),
    request("refuse-teleport", "teleport"),
    request("refuse-unsupported-element", "createSession", { input: { ...create.input, molfile: unsupported } }),
    request("refuse-dispose", "dispose")
  ];
}

function stereoRequests(smoke, OCL) {
  const oxygenNumber = 3; // C[C@@H](O)...: the oxygen is the third atom.
  const fixture = smoke.createFixtureFromSmiles(STEREO_SMILES, oxygenNumber);

  // The same molecule again (same SMILES, so the same atom order and the same stereo), tagged and
  // embedded; positions are read back by map number, never by index.
  const molecule = OCL.Molecule.fromSmiles(STEREO_SMILES);
  molecule.inventCoordinates();
  const atomCount = molecule.getAllAtoms();
  const sameGraph = atomCount === fixture.atomIds.length &&
    fixture.atoms.every((atom, index) => molecule.getAtomLabel(index) === atom.element) &&
    molecule.getAllBonds() === fixture.bonds.length &&
    fixture.bonds.every((bond, index) => bond.fromAtomId === fixture.atomIds[molecule.getBondAtom(0, index)] &&
      bond.toAtomId === fixture.atomIds[molecule.getBondAtom(1, index)]);
  if (!sameGraph) throw new Error("The stereo molecule read twice from its SMILES did not give the same atoms and bonds.");
  const copy = new OCL.Molecule(0, 0);
  molecule.copyMolecule(copy);
  for (let index = 0; index < atomCount; index += 1) copy.setAtomMapNo(index, index + 1, false);
  const conformer = new OCL.ConformerGenerator(42).getOneConformerAsMolecule(copy);
  if (!conformer) throw new Error("The conformer generator gave no conformer for the stereo molecule.");
  const seed = new Array(atomCount);
  for (let engineIndex = 0; engineIndex < conformer.getAllAtoms(); engineIndex += 1) {
    const mapNo = conformer.getAtomMapNo(engineIndex);
    if (mapNo === 0) continue;
    if (mapNo > atomCount || seed[mapNo - 1]) throw new Error(`Conformer map number ${mapNo} is out of range or repeated.`);
    seed[mapNo - 1] = { x: conformer.getAtomX(engineIndex), y: conformer.getAtomY(engineIndex), z: conformer.getAtomZ(engineIndex) };
  }
  const missing = fixture.atomIds.filter((_, index) => !seed[index]);
  if (missing.length > 0) throw new Error(`The conformer lost map numbers for ${missing.join(", ")}.`);
  fixture.coords3dByAtomId = Object.fromEntries(fixture.atomIds.map((atomId, index) => [atomId, seed[index]]));

  // The oxygen's mirror image through the plane of its carbon and that carbon's two other heavy neighbors.
  const oxygenId = fixture.selectedAtomId;
  if (fixture.atoms.find((atom) => atom.id === oxygenId)?.element !== "O") throw new Error("The stereo pull must select the oxygen.");
  const oxygen = fixture.coords3dByAtomId[oxygenId];
  const { mirror } = stereoPullTarget(fixture.coords3dByAtomId, fixture.bonds, oxygenId, STEREO_PULL_REACH);

  const pull = smoke.createTranscript(fixture, mirror, { approachFrames: STEREO_PULL_FRAMES, holdFrames: 0 });
  const endIndex = pull.findIndex((request) => request.type === "endDrag");
  const [create] = pull;
  const protocolVersion = create.protocolVersion;
  return [
    ...pull.slice(0, endIndex + 1),
    { protocolVersion, type: "createSession", requestId: "req_reseed", sessionId: SESSION, input: create.input },
    { protocolVersion, type: "beginDrag", requestId: "req_begin_2", sessionId: SESSION, atomId: oxygenId },
    { protocolVersion, type: "updateDrag", requestId: "req_drag_reseed", sessionId: SESSION, atomId: oxygenId, target: { ...oxygen } },
    { protocolVersion, type: "endDrag", requestId: "req_end_2", sessionId: SESSION, atomId: oxygenId },
    ...pull.slice(endIndex + 1)
  ];
}

// ---------------------------------------------------------------------------------------------
// The stereo pull's reach, and whether a frame has inverted the stereocenter

/** The heavy neighbors of an atom, in bond order, from `{ fromAtomId, toAtomId }` bonds. */
export function bondNeighbors(bonds, atomId) {
  return bonds.flatMap((bond) =>
    bond.fromAtomId === atomId ? [bond.toAtomId] : bond.toAtomId === atomId ? [bond.fromAtomId] : []);
}

/**
 * The stereo pull's geometry: the oxygen's carbon (the stereocenter), that carbon's two other heavy
 * neighbors (the mirror plane), and the oxygen's image `reach` times the way from its seed to its
 * mirror image through that plane. `coordsByAtomId` holds the seed positions.
 */
export function stereoPullTarget(coordsByAtomId, bonds, oxygenId, reachFactor) {
  const [carbonId, ...others] = bondNeighbors(bonds, oxygenId);
  if (!carbonId || others.length > 0) throw new Error("The oxygen must have exactly one heavy neighbor.");
  const planeIds = bondNeighbors(bonds, carbonId).filter((atomId) => atomId !== oxygenId);
  if (planeIds.length !== 2) throw new Error(`The oxygen's carbon must have two other heavy neighbors, found ${planeIds.length}.`);
  const at = (atomId) => coordsByAtomId[atomId];
  const sub = (a, c) => ({ x: a.x - c.x, y: a.y - c.y, z: a.z - c.z });
  const u = sub(at(planeIds[0]), at(carbonId));
  const v = sub(at(planeIds[1]), at(carbonId));
  const normal = { x: u.y * v.z - u.z * v.y, y: u.z * v.x - u.x * v.z, z: u.x * v.y - u.y * v.x };
  const length = Math.hypot(normal.x, normal.y, normal.z);
  if (!(length > 1e-6)) throw new Error("The oxygen's carbon and its two other neighbors are collinear.");
  const n = { x: normal.x / length, y: normal.y / length, z: normal.z / length };
  const oxygen = at(oxygenId);
  const offset = sub(oxygen, at(carbonId));
  const side = offset.x * n.x + offset.y * n.y + offset.z * n.z;
  const reach = 2 * side * reachFactor;
  const mirror = { x: oxygen.x - reach * n.x, y: oxygen.y - reach * n.y, z: oxygen.z - reach * n.z };
  return { centerId: carbonId, neighborIds: bondNeighbors(bonds, carbonId), mirror };
}

/** The bonds of a request's `bondSignature` ("a-b:order|..."), read from its JSON, never from a molfile. */
export function bondsFromSignature(bondSignature) {
  if (bondSignature === "") return [];
  return bondSignature.split("|").map((entry) => {
    const ends = entry.slice(0, entry.lastIndexOf(":")).split("-");
    if (ends.length !== 2 || !ends[0] || !ends[1]) throw new Error(`Cannot read the bond "${entry}".`);
    return { fromAtomId: ends[0], toAtomId: ends[1] };
  });
}

/**
 * The committed stereo input's request lines with the first pull's targets rebuilt for another
 * reach, from the committed createSession's JSON (its seed coordinates and bond signature); every
 * other line is returned unchanged. At STEREO_PULL_REACH this gives back the committed lines.
 * Also returns the stereocenter and its heavy neighbors.
 */
export function stereoLinesWithReach(lines, reachFactor) {
  const requests = lines.map((line) => JSON.parse(line));
  const [create] = requests;
  if (create?.type !== "createSession") throw new Error("The stereo input must start with a createSession.");
  const { coords3dByAtomId, bondSignature, selectedAtomIds } = create.input;
  const [oxygenId] = selectedAtomIds;
  const { centerId, neighborIds, mirror } = stereoPullTarget(coords3dByAtomId, bondsFromSignature(bondSignature), oxygenId, reachFactor);
  const endIndex = requests.findIndex((request) => request.type === "endDrag");
  const drags = requests.slice(0, endIndex).flatMap((request, index) => (request.type === "updateDrag" ? [index] : []));
  const start = coords3dByAtomId[oxygenId];
  const rebuilt = [...lines];
  // The same interpolation as the smoke library's createTranscript.
  drags.forEach((lineIndex, frame) => {
    const t = (frame + 1) / drags.length;
    const target = {
      x: start.x + (mirror.x - start.x) * t,
      y: start.y + (mirror.y - start.y) * t,
      z: start.z + (mirror.z - start.z) * t
    };
    rebuilt[lineIndex] = JSON.stringify({ ...requests[lineIndex], target });
  });
  return { lines: rebuilt, centerId, neighborIds, oxygenId };
}

/** (a - c) . ((b - c) x (d - c)) for the first three neighbors: its sign is the center's handedness. */
export function signedVolume(center, [a, b, d]) {
  const u = { x: a.x - center.x, y: a.y - center.y, z: a.z - center.z };
  const v = { x: b.x - center.x, y: b.y - center.y, z: b.z - center.z };
  const w = { x: d.x - center.x, y: d.y - center.y, z: d.z - center.z };
  return u.x * (v.y * w.z - v.z * w.y) + u.y * (v.z * w.x - v.x * w.z) + u.z * (v.x * w.y - v.y * w.x);
}

/** The signed volume of a center's neighbors around it in one frame's `coords3dByAtomId`. */
export function centerVolume(coordsByAtomId, centerId, neighborIds) {
  if (neighborIds.length < 3) throw new Error(`A stereocenter needs three neighbors with coordinates, ${centerId} has ${neighborIds.length}.`);
  const missing = [centerId, ...neighborIds.slice(0, 3)].filter((atomId) => !isCoordinate(coordsByAtomId?.[atomId]));
  if (missing.length > 0) throw new Error(`No coordinates for ${missing.join(", ")}.`);
  return signedVolume(coordsByAtomId[centerId], neighborIds.slice(0, 3).map((atomId) => coordsByAtomId[atomId]));
}

// Copied from apps/desktop/src/interaction/spin3dStereo.ts (minSignedVolume, ~line 25): the app's own
// stereo check treats a volume below this, on unit-normalized ligand vectors, as flat. Not imported:
// this library imports only node: modules.
const MIN_SIGNED_VOLUME = 0.06;

function normalizedVolume(coordsByAtomId, centerId, neighborIds) {
  centerVolume(coordsByAtomId, centerId, neighborIds); // throws on missing coordinates or too few neighbors
  const center = coordsByAtomId[centerId];
  const unit = (atomId) => {
    const p = coordsByAtomId[atomId];
    const v = { x: p.x - center.x, y: p.y - center.y, z: p.z - center.z };
    const length = Math.hypot(v.x, v.y, v.z);
    return length === 0 ? v : { x: v.x / length, y: v.y / length, z: v.z / length };
  };
  const [a, b, d] = neighborIds.slice(0, 3).map(unit);
  return signedVolume({ x: 0, y: 0, z: 0 }, [a, b, d]);
}

/**
 * Whether a frame has the opposite handedness at the center from a reference frame: the signed
 * volumes of the unit-normalized ligand vectors are both beyond MIN_SIGNED_VOLUME and have opposite
 * signs. A near-flat center (|volume| below the threshold) has no handedness and is not inverted.
 */
export function stereoInverted(referenceCoords, frameCoords, centerId, neighborIds) {
  const reference = normalizedVolume(referenceCoords, centerId, neighborIds);
  const frame = normalizedVolume(frameCoords, centerId, neighborIds);
  return Math.abs(reference) >= MIN_SIGNED_VOLUME && Math.abs(frame) >= MIN_SIGNED_VOLUME && reference * frame < 0;
}

/**
 * Judge each frame of the stereo transcript's first pull from the helper's stdout (its JSON lines
 * only). Frame 0 is the embed coordinatesChanged event that follows the ready event (the seed, as
 * embedded); frame k is the coordinates the helper printed for `req_drag_k`; `settle` is what it
 * printed for `req_end`. Each frame carries the event's `reason`.
 */
export function stereoScanFrames(stdout, centerId, neighborIds) {
  const messages = stdoutLines(stdout).map((line) => JSON.parse(line));
  const reseed = messages.findIndex((message) => message.requestId === "req_reseed");
  const firstPull = reseed === -1 ? messages : messages.slice(0, reseed);
  const first = firstPull.filter((message) => isRecord(message.coords3dByAtomId));
  const afterReady = firstPull.slice(firstPull.findIndex((message) => message.eventType === "ready") + 1);
  const embed = afterReady.find((message) => message.eventType === "coordinatesChanged" && isRecord(message.coords3dByAtomId));
  if (!embed) throw new Error("The helper printed no embed coordinatesChanged event for the stereo pull.");
  const reference = embed.coords3dByAtomId;
  const judge = (frame, message) => {
    const volume = centerVolume(message.coords3dByAtomId, centerId, neighborIds);
    return { frame, requestId: message.requestId, reason: message.reason, signedVolume: volume,
      inverted: stereoInverted(reference, message.coords3dByAtomId, centerId, neighborIds) };
  };
  const frames = [judge(0, embed)];
  for (const message of first) {
    const match = /^req_drag_(\d+)\.event$/.exec(String(message.requestId));
    if (match) frames.push(judge(Number(match[1]), message));
  }
  const settleMessage = first.findLast((message) => message.requestId === "req_end.event");
  const settle = settleMessage ? judge("settle", settleMessage) : null;
  const firstInverted = frames.find((frame) => frame.inverted);
  return { frames, settle, firstInvertedFrame: firstInverted ? firstInverted.frame : null };
}

// ---------------------------------------------------------------------------------------------
// Recording

export function writeRecording(dir, triple, name, header, run) {
  mkdirSync(join(dir, triple), { recursive: true });
  writeFileSync(join(dir, triple, `${name}.jsonl`), formatGolden(header, run.stdout));
  writeFileSync(join(dir, triple, `${name}.stderr.txt`), run.stderr);
}

// ---------------------------------------------------------------------------------------------
// The module parity gate (A-08): the WebAssembly module against all three release natives at once
//
// Nothing above changes for it. The gate is built on compareTranscripts and adds what a module run
// needs on top: the module's own engine values, the energy label rule (which needs all three natives
// at once) and a problem list naming transcript, reference, line and field. Its TypeScript pieces
// (the adapter's pinned commit, the app's energy label) are imported lazily, so the replay, record
// and bounds modes above still need only `node:` modules; the gate itself runs under `--import tsx`.

export const MODULE_ENGINE_NAME = "avogadro3d-wasm";
export const MODULE_ENGINE_VERSION = "engine3d-module-1";

/** The module's engine values: its name, its version and the adapter's pinned avogadrolibs commit. */
export async function moduleEngineValues() {
  const { PINNED_AVOGADROLIBS_COMMIT } = await import("../packages/avogadro3d-adapter/src/pins.ts");
  return { name: MODULE_ENGINE_NAME, version: MODULE_ENGINE_VERSION, sourceCommit: PINNED_AVOGADROLIBS_COMMIT };
}

/** The app's own energy label (interactive3dEnergyLabel), loaded lazily. */
export async function appEnergyLabel() {
  const { interactive3dEnergyLabel } = await import("../apps/desktop/src/documentWindow/interactive3dWorkspaceModel.ts");
  return interactive3dEnergyLabel;
}

/** A transcript's engine values as it recorded them: those of its first response that carries any. */
function recordedEngine(lines) {
  for (const { message } of lines) {
    if (isRecord(message) && message.type === "response" && isRecord(message.result?.engine)) return message.result.engine;
  }
  return undefined;
}

/**
 * The session state the energy label is drawn from after each line, keyed by 0-based line index,
 * for every energyChanged event. The window's reducer keeps the last energy and force field when an
 * event omits one (reduceEngine3dMessage in engine3dSidecar.ts), and a reseed's createSession clears
 * the force field before it is sent (restartEngine3dWorkspace), so both are carried the same way here.
 */
function energyStates(lines) {
  const states = new Map();
  let state = {};
  lines.forEach(({ message }, index) => {
    if (!isRecord(message)) return;
    if (message.type === "event" && message.eventType === "ready") state = { energy: state.energy };
    if (message.type !== "event" || message.eventType !== "energyChanged") return;
    state = { energy: message.energy ?? state.energy, forceField: message.forceField ?? state.forceField };
    states.set(index, { ...state });
  });
  return states;
}

/** `state` with its energies (`energy` and `forceField.energy`) taken from `source`, nothing else changed. */
function withEnergiesOf(state, source) {
  const next = { ...state, energy: source.energy };
  if (state.forceField) next.forceField = { ...state.forceField, energy: source.forceField?.energy };
  return next;
}

// A number as the app's label prints it: toFixed (`7842.455`, `-0.001`) or toExponential
// (`1.234e+4`), as formatInteractive3dEnergy writes them.
const LABEL_NUMBER = /-?\d+(?:\.\d+)?(?:e[+-]\d+)?/g;

/** A label split into its numbers (as printed) and the text around them. */
function labelParts(text) {
  return { numbers: text.match(LABEL_NUMBER) ?? [], text: text.split(LABEL_NUMBER) };
}

/**
 * Whether two numbers as the label prints them are exactly one step of the last displayed digit
 * apart: the same notation, the same number of decimals and the same exponent, with the printed
 * digits (sign included) differing by exactly 1 as integers. Two printings of different precision
 * or exponent are never adjacent here, which errs toward failing the gate.
 */
function oneDisplayedStep(left, right) {
  const parse = (number) => {
    const match = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(number);
    if (!match) return undefined;
    const [, sign, whole, fraction = "", exponent = ""] = match;
    return { digits: BigInt(`${sign}${whole}${fraction}`), decimals: fraction.length, exponent };
  };
  const [a, b] = [parse(left), parse(right)];
  if (!a || !b || a.decimals !== b.decimals || a.exponent !== b.exponent) return false;
  const step = a.digits - b.digits;
  return step === 1n || step === -1n;
}

/**
 * Why a module label that differs from the label all natives agree on is not a rounding straddle,
 * or undefined when it is one. A straddle needs all of:
 * - every energy the label state carries (`energy`, `forceField.energy`) within `be` of each
 *   native's at that checkpoint;
 * - the app's own label (`appLabel`, never a hand-written format) giving the module's text for the
 *   module's state and the natives' text for each native's, and swapping only the energies between
 *   the two states swapping the texts, so the energy is the only thing the texts differ by;
 * - every part of the two texts other than their numbers identical (force field, status, units),
 *   and the one number that differs exactly one step of the last displayed digit apart as the app
 *   prints it (`7842.454` against `7842.455`). Two steps or more fail, even inside `be`.
 */
function notRoundingStraddle(moduleState, moduleText, nativeStates, nativeText, be, appLabel) {
  for (const nativeState of nativeStates) {
    for (const [name, pick] of [["energy", (state) => state.energy], ["forceField.energy", (state) => state.forceField?.energy]]) {
      const [mine, theirs] = [pick(moduleState), pick(nativeState)];
      if (mine === undefined && theirs === undefined) continue;
      if (typeof mine !== "number" || typeof theirs !== "number") return `${name} is ${show(mine)} where a native has ${show(theirs)}`;
      if (!(Math.abs(mine - theirs) <= be)) return `${name} ${mine} is more than be ${be} from a native's ${theirs}`;
    }
    if (appLabel(moduleState) !== moduleText) return `the app's label for the module's own energy is ${show(appLabel(moduleState))}`;
    if (appLabel(nativeState) !== nativeText) return `the app's label for a native's energy is ${show(appLabel(nativeState))}`;
    if (appLabel(withEnergiesOf(moduleState, nativeState)) !== nativeText ||
      appLabel(withEnergiesOf(nativeState, moduleState)) !== moduleText) {
      return "the labels differ in more than the rounding of the energy";
    }
  }
  const [mine, theirs] = [labelParts(moduleText), labelParts(nativeText)];
  if (!deepEqual(mine.text, theirs.text) || mine.numbers.length !== theirs.numbers.length) {
    return "the labels differ in more than the rounding of the energy";
  }
  const differing = mine.numbers.map((number, index) => [number, theirs.numbers[index]]).filter(([a, b]) => a !== b);
  if (differing.length !== 1) return "the labels differ in more than the rounding of the energy";
  const [[shownByModule, shownByNatives]] = differing;
  if (!oneDisplayedStep(shownByModule, shownByNatives)) {
    return `the module's ${shownByModule} is not one step of the last displayed digit from the natives' ${shownByNatives}`;
  }
  return undefined;
}

/** The timing markers in a run's diagnostics: each `[engine3d-timing]` line's phase and atom count, never its time. */
export function timingMarkers(diagnostics) {
  const markers = [];
  for (const line of String(diagnostics ?? "").split("\n")) {
    if (!line.startsWith("[engine3d-timing]")) continue;
    const phase = /\bphase=(\S+)/.exec(line)?.[1];
    const atoms = /\batoms=(\S+)/.exec(line)?.[1];
    markers.push(`phase=${phase ?? "?"} atoms=${atoms ?? "?"}`);
  }
  return markers;
}

/**
 * Gate one transcript of the module against all three release natives' goldens.
 *
 * - Message order and every key at every level of nesting, with its exact value (protocolVersion,
 *   forceField.energyUnits, the commit's coordinateRevision, stereo and bond signatures included),
 *   except coordinates, energies and `engine`: A-01's compareTranscripts, unchanged.
 * - `engine`: each native's equal to the values its own golden recorded; the module's equal to the
 *   module's (`avogadro3d-wasm`, `engine3d-module-1`, the adapter's pinned commit).
 * - Every atom of every coordinate frame (embed, initial-relax, drag, settle, ready) and of the
 *   commit within `b` of each native; every energy within `be`.
 * - The app's energy label equal to the natives' wherever all three natives' labels are equal,
 *   except a rounding straddle: the module's energy within `be` of every native's, its displayed
 *   number exactly one step of the last displayed digit from theirs and every other part of the
 *   label equal (notRoundingStraddle). `energyLabel` (default: the app's) computes the labels
 *   shown; the straddle is always judged with the app's own label code.
 * - The switches the module was run with honoured, where the goldens show it: the timing markers
 *   in the module's diagnostics (each `[engine3d-timing]` line's phase and atom count, never its
 *   time) equal each native's, so they are present exactly when CHEMDRAFT_ENGINE3D_TIMING is on.
 *   CHEMDRAFT_ENGINE3D_NO_REUSE has no observable effect in the goldens (its stdout equals the
 *   default's, its diagnostics are empty), so beyond the empty diagnostics nothing checks it.
 *
 * `references` is `{ [triple]: stdout }` with every release native, and `referenceDiagnostics`
 * `{ [triple]: stderr }` likewise; `moduleLines` is the module's stdout, as text or as an array of
 * lines, and `moduleDiagnostics` its diagnostics (stderr). `b` and `be` come from bounds.json's
 * module entry; the gate refuses to run without them or without the diagnostics. Returns every
 * problem found, each `{ transcript, reference, line, field, message }`; an empty list is a pass.
 */
export async function gateModuleTranscript(transcript, moduleLines, {
  references, referenceDiagnostics, moduleDiagnostics, b, be, moduleEngine, energyLabel
} = {}) {
  for (const [name, value] of [["b", b], ["be", be]]) {
    if (!Number.isFinite(value) || !(value > 0)) throw new Error(`gateModuleTranscript needs a finite ${name} above 0, from bounds.json's module entry.`);
  }
  const missing = RELEASE_NATIVES.filter((triple) => typeof references?.[triple] !== "string");
  if (missing.length > 0) throw new Error(`gateModuleTranscript needs every release native's golden for ${transcript}; missing ${missing.join(", ")}.`);
  const missingDiagnostics = RELEASE_NATIVES.filter((triple) => typeof referenceDiagnostics?.[triple] !== "string");
  if (missingDiagnostics.length > 0) {
    throw new Error(`gateModuleTranscript needs every release native's diagnostics for ${transcript}; missing ${missingDiagnostics.join(", ")}.`);
  }
  if (typeof moduleDiagnostics !== "string") throw new Error(`gateModuleTranscript needs the module's diagnostics for ${transcript}.`);
  const engine = moduleEngine ?? await moduleEngineValues();
  const label = energyLabel ?? await appEnergyLabel();
  const candidateText = Array.isArray(moduleLines) ? moduleLines.map((line) => `${line}\n`).join("") : moduleLines;
  const candidate = parsedLines(candidateText);
  const problems = [];
  const add = (reference, line, field, message) => problems.push({
    transcript, reference, line, field,
    message: `${transcript}${line === undefined ? "" : ` line ${line}`}${field ? ` ${field}` : ""}: ${message}${reference ? ` (vs ${reference})` : ""}`
  });

  const nativeLines = {};
  for (const triple of RELEASE_NATIVES) {
    const lines = parsedLines(references[triple]);
    nativeLines[triple] = lines;
    const nativeEngine = recordedEngine(lines);
    const found = compareTranscripts(references[triple], candidateText, {
      b, be, ...(nativeEngine ? { engine: { reference: nativeEngine, candidate: engine } } : {})
    });
    for (const problem of found) {
      // compareTranscripts prefixes its own "line N: path: "; the gate names line and field itself.
      const text = problem.message.replace(/^line \d+: /, "").replace(problem.path ? `${problem.path}: ` : "", "");
      add(triple, problem.line, problem.path, text);
    }
    // A transcript whose golden recorded no engine values still may not let the module report a
    // native's: every engine the module reports is its own.
    if (!nativeEngine) {
      candidate.forEach(({ message }, index) => {
        if (isRecord(message?.result?.engine) && !deepEqual(message.result.engine, engine)) {
          add(triple, index + 1, "result.engine", `module engine ${show(message.result.engine)} is not ${show(engine)}`);
        }
      });
    }
  }

  // The energy label, wherever all three natives show the same text.
  const appLabel = await appEnergyLabel();
  const nativeStates = RELEASE_NATIVES.map((triple) => energyStates(nativeLines[triple]));
  const moduleStates = energyStates(candidate);
  for (const [index, firstState] of nativeStates[0]) {
    const text = label(firstState);
    const states = nativeStates.map((each) => each.get(index));
    if (!states.every((state) => state !== undefined && label(state) === text)) continue;
    const moduleState = moduleStates.get(index);
    const shown = moduleState === undefined ? undefined : label(moduleState);
    if (shown === text) continue;
    const why = shown === undefined ? undefined : notRoundingStraddle(moduleState, shown, states, text, be, appLabel);
    if (shown !== undefined && why === undefined) continue;
    add(undefined, index + 1, "energyLabel",
      `energy label ${shown === undefined ? "missing" : show(shown)}, where all three release natives show ${show(text)}` +
      (why ? `; not a rounding straddle: ${why}` : ""));
  }

  // The switches: the timing markers (phase and atom count, never elapsed time) as each native's.
  const moduleMarkers = timingMarkers(moduleDiagnostics);
  for (const triple of RELEASE_NATIVES) {
    const nativeMarkers = timingMarkers(referenceDiagnostics[triple]);
    if (deepEqual(moduleMarkers, nativeMarkers)) continue;
    const at = moduleMarkers.findIndex((marker, index) => marker !== nativeMarkers[index]);
    const index = at === -1 ? moduleMarkers.length : at;
    add(triple, undefined, "diagnostics",
      `timing marker ${index + 1} is ${show(moduleMarkers[index] ?? null)} where the native's is ${show(nativeMarkers[index] ?? null)} ` +
      `(${moduleMarkers.length} timing markers, the native has ${nativeMarkers.length}; CHEMDRAFT_ENGINE3D_TIMING not honoured)`);
  }
  return problems;
}

// ---------------------------------------------------------------------------------------------
// Attribution: where a gate failure came from (old native, new native, module)

/**
 * Run request lines on a module built into `moduleDir` (its avogadro3d.js and avogadro3d.wasm), with
 * the transcript's switches set as for a helper: all four removed, then the listed ones. Loads the
 * adapter lazily (TypeScript, `--import tsx`). Returns `{ stdout, stderr, exitCode }`.
 */
export async function runModuleFromDir(moduleDir, inputLines, env = {}) {
  const { createAvogadro3dSession } = await import("../packages/avogadro3d-adapter/src/index.ts");
  const glue = join(moduleDir, "avogadro3d.js");
  const wasm = join(moduleDir, "avogadro3d.wasm");
  const wasmBinary = new Uint8Array(readFileSync(wasm));
  const init = new Function("require", "__dirname", `${readFileSync(glue, "utf8")}\n;return initAvogadro3dModule;`)(
    createRequire(glue), moduleDir);
  const factory = (options = {}) => init({ ...options, locateFile: () => wasm, wasmBinary });
  const switches = Object.fromEntries(Object.entries(env).filter(([name, value]) => SWITCHES.includes(name) && value !== undefined));
  let stdout = "";
  let stderr = "";
  let session;
  try {
    session = await createAvogadro3dSession(factory, switches);
    for (const line of inputLines) {
      for (const reply of session.handle(line)) stdout += `${reply}\n`;
      stderr += session.takeDiagnostics();
    }
    session.dispose();
    return { stdout, stderr, exitCode: 0 };
  } catch (error) {
    try {
      session?.dispose();
    } catch {
      // The first error is the one to report.
    }
    return { stdout, stderr: `${stderr}${error?.message ?? error}\n`, exitCode: 1 };
  }
}

/** A line's checkpoint name: its request id, then its event and reason, or "response". */
function checkpointName(message) {
  if (!isRecord(message)) return "(not JSON)";
  const what = message.type === "event" ? [message.eventType, message.reason].filter(Boolean).join(" ") : message.type;
  return `${message.requestId ?? "-"} ${what ?? ""}`.trim();
}

const formatNumber = (value) => (value === undefined ? "-" : value.toFixed(6));

/**
 * Run every transcript on the old native helper, the new native helper and the module in
 * `moduleDir`, and report, per transcript and checkpoint (each line with coordinates or an energy),
 * the largest per-atom distance old to new and new to module, and the energy differences. Lines
 * whose kinds differ between engines, and exit codes other than 0, are reported as such. Returns the
 * report as text; it gates nothing.
 */
export async function attributionReport({ oldHelper, newHelper, moduleDir }) {
  const out = [
    "Interactive 3D attribution report",
    `old native: ${oldHelper} (sha256 ${sha256File(oldHelper)})`,
    `new native: ${newHelper} (sha256 ${sha256File(newHelper)})`,
    `module:     ${moduleDir} (avogadro3d.wasm sha256 ${sha256File(join(moduleDir, "avogadro3d.wasm"))})`,
    "Distances in angstroms (largest per atom), energies in kJ/mol (absolute difference).",
    ""
  ];
  for (const { name, input, env } of TRANSCRIPTS) {
    const lines = readInputLines(input);
    const [oldRun, newRun, moduleRun] = [
      await runTranscript(oldHelper, lines, env),
      await runTranscript(newHelper, lines, env),
      await runModuleFromDir(moduleDir, lines, env)
    ];
    out.push(`## ${name} (switches ${JSON.stringify(env)})`);
    for (const [engineName, run] of [["old native", oldRun], ["new native", newRun], ["module", moduleRun]]) {
      if (run.exitCode !== 0) out.push(`${engineName} exited with ${run.exitCode}: ${run.stderr.trim().split("\n").at(-1) ?? ""}`);
    }
    const [a, b, c] = [oldRun, newRun, moduleRun].map((run) => parsedLines(run.stdout));
    out.push(["line", "checkpoint", "old->new A", "new->module A", "old->new kJ/mol", "new->module kJ/mol"].join("\t"));
    let largest = { oldNew: 0, newModule: 0, oldNewEnergy: 0, newModuleEnergy: 0 };
    for (let index = 0; index < Math.max(a.length, b.length, c.length); index += 1) {
      const [x, y, z] = [a[index]?.message, b[index]?.message, c[index]?.message];
      const kinds = [x, y, z].map(checkpointName);
      if (new Set(kinds).size > 1) {
        out.push(`${index + 1}\tdiffers: old ${kinds[0]} | new ${kinds[1]} | module ${kinds[2]}`);
        continue;
      }
      const hasCoordinates = [x, y, z].some((message) => isRecord(message?.coords3dByAtomId) || isRecord(message?.result?.coords3dByAtomId));
      const hasEnergy = [x, y, z].some((message) => typeof message?.energy === "number" || typeof message?.result?.forceField?.energy === "number");
      if (!hasCoordinates && !hasEnergy) continue;
      const oldNew = largestDifferences([x], [y]);
      const newModule = largestDifferences([y], [z]);
      largest = {
        oldNew: Math.max(largest.oldNew, oldNew.distance), newModule: Math.max(largest.newModule, newModule.distance),
        oldNewEnergy: Math.max(largest.oldNewEnergy, oldNew.energy), newModuleEnergy: Math.max(largest.newModuleEnergy, newModule.energy)
      };
      out.push([index + 1, kinds[0],
        hasCoordinates ? formatNumber(oldNew.distance) : "-", hasCoordinates ? formatNumber(newModule.distance) : "-",
        hasEnergy ? formatNumber(oldNew.energy) : "-", hasEnergy ? formatNumber(newModule.energy) : "-"].join("\t"));
    }
    out.push(`largest: old->new ${formatNumber(largest.oldNew)} A, new->module ${formatNumber(largest.newModule)} A, ` +
      `old->new ${formatNumber(largest.oldNewEnergy)} kJ/mol, new->module ${formatNumber(largest.newModuleEnergy)} kJ/mol`, "");
  }
  return `${out.join("\n")}\n`;
}
