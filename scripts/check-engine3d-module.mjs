#!/usr/bin/env node
// Checks that the vendored Interactive 3D WebAssembly module completes the protocol handshake with
// Avogadro's UFF linked in and reports its own engine name and version and the pinned avogadrolibs
// commit. Every stdout line is parsed as a protocol message, as the app parses it (packages/engine3d-api).
// The handshake runs in a child process: the module's calls are synchronous, so a stuck engine would
// block the thread it runs on, and only killing that process can stop it.
// Usage: node --import tsx scripts/check-engine3d-module.mjs
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PINNED_AVOGADROLIBS_COMMIT } from "../packages/avogadro3d-adapter/src/pins.ts";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const ROOT_DIR = dirname(dirname(SCRIPT_PATH));
const MODULE_PATH = "packages/avogadro3d-adapter/vendor/avogadro3d.wasm";
const RUN_HANDSHAKE_FLAG = "--run-handshake";
const HANDSHAKE_TIMEOUT_MS = 60_000;
/** How long to wait for a killed child's pipes to close before giving up on them. */
const KILL_GRACE_MS = 3_000;
const MAX_MESSAGE_BYTES = 4 * 1024 * 1024;
const ENGINE_NAME = "avogadro3d-wasm";
const ENGINE_VERSION = "engine3d-module-1";

/** The session the handshake creates; every message the module writes back must carry it. */
export const MODULE_HANDSHAKE_SESSION = "module-check";

// Ethanol's heavy atoms as a V2000 molfile.
const ETHANOL_MOLFILE = [
  "ethanol", "  ChemDraft", "", "  3  2  0  0  0  0  0  0  0  0999 V2000",
  "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "    1.5200    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "    2.0300    1.3500    0.1000 O   0  0  0  0  0  0  0  0  0  0  0  0",
  "  1  2  1  0  0  0  0", "  2  3  1  0  0  0  0", "M  END", ""
].join("\n");

/** The four requests, one protocol line each. */
export function moduleHandshakeRequests() {
  const request = (requestId, type, extra = {}) =>
    JSON.stringify({ protocolVersion: 2, requestId, sessionId: MODULE_HANDSHAKE_SESSION, type, ...extra });
  return [
    request("check-create", "createSession", {
      input: {
        molfile: ETHANOL_MOLFILE, format: "molfile-v2000", atomIdByMolfileIndex: ["a1", "a2", "a3"],
        graphSignature: "check", bondSignature: "check"
      }
    }),
    request("check-ping", "ping"),
    request("check-commit", "commit"),
    request("check-dispose", "dispose")
  ].map((line) => `${line}\n`).join("");
}

const HANDSHAKE_REQUEST_IDS = ["check-create", "check-ping", "check-commit", "check-dispose"];
/** Engine3DEventType in packages/engine3d-api. */
const EVENT_TYPES = new Set([
  "ready", "coordinatesChanged", "energyChanged", "selectionChanged", "warning", "error", "heartbeat", "closed"
]);

const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const field = (value, path) => path.split(".").reduce((node, key) => isRecord(node) ? node[key] : undefined, value);
const isCoordinate = (value) => isRecord(value) && ["x", "y", "z"].every((axis) => Number.isFinite(value[axis]));
const coordinatesFor = (atomIds) => (value) => isRecord(value) &&
  Object.keys(value).sort().join() === [...atomIds].sort().join() && atomIds.every((id) => isCoordinate(value[id]));

/**
 * The module's stdout as the app reads it (packages/engine3d-api parseEngine3DMessageLine): one
 * protocol-version-2 JSON object per newline-terminated line, each a response or an event for this
 * session. Returns the messages, or the first problem.
 */
function parseModuleMessages(stdout) {
  if (stdout === "") return { messages: [] };
  if (!stdout.endsWith("\n")) return { problem: "wrote a non-protocol line to stdout (the last line is not newline-terminated)" };
  const messages = [];
  for (const [index, line] of stdout.slice(0, -1).split("\n").entries()) {
    const bad = (why) => ({ problem: `wrote a non-protocol line to stdout (line ${index + 1} ${why})` });
    if (Buffer.byteLength(line, "utf8") > MAX_MESSAGE_BYTES) return bad(`is longer than the app's ${MAX_MESSAGE_BYTES}-byte limit`);
    let message;
    try { message = JSON.parse(line); } catch { return bad("is not JSON"); }
    if (!isRecord(message)) return bad("is not a JSON object");
    if (message.protocolVersion !== 2) return bad(`has protocolVersion ${JSON.stringify(message.protocolVersion)}, not 2`);
    if (message.type !== "response" && message.type !== "event") return bad(`has type ${JSON.stringify(message.type)}, not response or event`);
    if (typeof message.requestId !== "string" || message.requestId === "") return bad("has no requestId");
    if (message.sessionId !== MODULE_HANDSHAKE_SESSION) {
      return bad(`has sessionId ${JSON.stringify(message.sessionId)}, not "${MODULE_HANDSHAKE_SESSION}"`);
    }
    const ids = message.type === "response" ? HANDSHAKE_REQUEST_IDS : HANDSHAKE_REQUEST_IDS.map((id) => `${id}.event`);
    if (!ids.includes(message.requestId)) return bad(`answers requestId ${JSON.stringify(message.requestId)}, which was never sent`);
    if (message.type === "response" && typeof message.ok !== "boolean") return bad("is a response without a boolean ok");
    if (message.type === "event" && !EVENT_TYPES.has(message.eventType)) return bad(`has eventType ${JSON.stringify(message.eventType)}`);
    messages.push(message);
  }
  return { messages };
}

/** The first handshake problem in the module's stdout, or undefined. */
export function moduleHandshakeProblem(stdout, commit) {
  const { messages, problem } = parseModuleMessages(stdout);
  if (problem) return problem;
  // The app records an error event on the session even when the expected messages follow it.
  const error = messages.find((message) => message.type === "event" && message.eventType === "error");
  if (error) {
    const detail = typeof error.message === "string" && error.message !== "" ? `: ${error.message}` : "";
    return `handshake reported an error event for ${error.requestId}${detail}`;
  }
  const response = (requestId) => messages.filter((message) => message.type === "response" && message.requestId === requestId);
  const event = (requestId, eventType) => messages.filter((message) =>
    message.type === "event" && message.requestId === `${requestId}.event` && message.eventType === eventType);
  const atoms = ["a1", "a2", "a3"];
  // [what, the matching messages, [field path, expected value or predicate, description]...]
  const expectations = [
    ["the createSession response", response("check-create"), [["ok", true], ["result.sessionId", MODULE_HANDSHAKE_SESSION]]],
    ["the ready event", event("check-create", "ready"), [
      ["capabilities.headlessPhysics", true], ["capabilities.forceField", "UFF"],
      ["coords3dByAtomId", coordinatesFor(atoms), "a coordinate for each of a1, a2, a3"]
    ]],
    ["the ping response", response("check-ping"), [["ok", true]]],
    ["the commit response", response("check-commit"), [
      ["ok", true], ["result.sessionId", MODULE_HANDSHAKE_SESSION], ["result.graphSignature", "check"], ["result.bondSignature", "check"],
      ["result.engine.name", ENGINE_NAME], ["result.engine.version", ENGINE_VERSION], ["result.engine.sourceCommit", commit],
      ["result.forceField.name", "UFF"], ["result.forceField.avogadroBacked", true],
      ["result.coords3dByAtomId", coordinatesFor(atoms), "a coordinate for each of a1, a2, a3"]
    ]],
    ["the dispose response", response("check-dispose"), [["ok", true]]]
  ];
  for (const [what, found, fields] of expectations) {
    if (found.length === 0) return `handshake is missing ${what}`;
    if (found.length > 1) return `handshake has ${found.length} of ${what}, not one`;
    for (const [path, expected, description] of fields) {
      const actual = field(found[0], path);
      const matches = typeof expected === "function" ? expected(actual) : actual === expected;
      if (!matches) {
        const wanted = description ?? JSON.stringify(expected);
        return `handshake has an unexpected ${what.replace(/^the /, "")} (${path} must be ${wanted}, not ${JSON.stringify(actual) ?? "missing"})`;
      }
    }
  }
  return undefined;
}

/** Runs the child and collects its output; after `timeoutMs` kills it. */
function runChild(childArgs, timeoutMs) {
  return new Promise((resolveRun) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    const timers = [];
    // The repository root is where `--import tsx` resolves from.
    const child = spawn(process.execPath, childArgs, { cwd: ROOT_DIR, stdio: ["ignore", "pipe", "pipe"] });
    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      timers.forEach(clearTimeout);
      resolveRun({ stdout, stderr, timedOut, ...outcome });
    };
    timers.push(setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
      timers.push(setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        finish({});
      }, KILL_GRACE_MS));
    }, timeoutMs));
    child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    child.on("error", (error) => finish({ launchError: error }));
    child.on("close", (code, signal) => finish({ code, signal }));
  });
}

/**
 * Runs the handshake on the vendored module. Logs the success line and resolves to undefined, or
 * resolves to the problem. `childArgs` replaces the child's arguments, for tests only.
 */
export async function checkEngine3dModule({
  log = console.log,
  timeoutMs = HANDSHAKE_TIMEOUT_MS,
  childArgs = ["--import", "tsx", SCRIPT_PATH, RUN_HANDSHAKE_FLAG]
} = {}) {
  const { stdout, stderr, timedOut, launchError, code, signal } = await runChild(childArgs, timeoutMs);
  const problem = timedOut
    ? `did not finish the handshake within ${timeoutMs / 1000} s and was stopped`
    : launchError
      ? `could not start the handshake process: ${launchError.message}`
      : code !== 0
        ? `exited with ${signal ?? `status ${code}`}`
        : moduleHandshakeProblem(stdout, PINNED_AVOGADROLIBS_COMMIT);
  if (problem) {
    if (stdout) process.stderr.write(`--- module stdout\n${stdout}`);
    if (stderr) process.stderr.write(`--- module stderr\n${stderr}`);
    return problem;
  }
  log(`3D module ${MODULE_PATH}: handshake complete (UFF, avogadrolibs ${PINNED_AVOGADROLIBS_COMMIT}, engine ${ENGINE_NAME} ${ENGINE_VERSION}).`);
  return undefined;
}

/** The child's side: the requests through the module, its replies on stdout. */
async function runHandshake() {
  const { runModule } = await import("./engine3d-smoke-lib.mjs");
  const messages = moduleHandshakeRequests().trimEnd().split("\n").map((line) => JSON.parse(line));
  const { stdout, stderr, code } = await runModule(messages);
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  process.exitCode = code;
}

if (process.argv[1] && resolve(process.argv[1]) === SCRIPT_PATH) {
  if (process.argv[2] === RUN_HANDSHAKE_FLAG) {
    await runHandshake();
  } else {
    const problem = await checkEngine3dModule();
    if (problem) {
      console.log(`3D module check failed: ${problem}`);
      process.exit(1);
    }
  }
}
