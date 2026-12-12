#!/usr/bin/env node
// Checks that a built avogadro3d-sidecar's initial relaxation still reaches the energy the previous
// sidecar build reached. The optimizer in the rebuilt sidecar is about 30x faster on this chain, and a
// faster optimizer that stops earlier would look identical to a byte comparison of coordinates only
// after the fact, so this pins the energy of the first energyChanged event after one createSession of
// a 900-carbon zigzag chain (1.299 A apart along x, alternating 0 / 0.75 A in y, bonded in sequence).
// Node built-ins only. Usage: HELPER=<path to avogadro3d-sidecar> node scripts/check-engine3d-relax-energy.mjs
import { spawn } from "node:child_process";

// The energy (kJ/mol) of the first energyChanged event after createSession of the chain below, as
// reported by the previous sidecar build (avogadrolibs 416651dd / Eigen 3.4.0) on an arm64 Mac on
// 2026-12-12. The rebuilt sidecar's optimizer is about 30x faster on this chain; this pins that it
// still reaches the same energy rather than stopping early at a worse one.
const REFERENCE_ENERGY_KJ_MOL = 5279.129376;
// The largest relative difference from the reference that still passes: 0.05%. The rebuilt sidecar
// measured 5281.580754 on an arm64 Mac, 0.046% above the reference. CI's x86_64 Linux build
// (ubuntu-22.04) measured the same 5281.580754 kJ/mol (0.0464%), so on the current helpers the limit
// is not platform-tight: it is a guard against an early stop, not a cross-platform noise bound.
const TOLERANCE = 0.0005;
const TIMEOUT_MS = 60_000;

const helper = process.env.HELPER;
const count = 900;
const ids = [];
const coords = {};
const atomLines = [];
const bondLines = [];
const pad = (value, width) => String(value).padStart(width);
for (let index = 0; index < count; index += 1) {
  const x = index * 1.299038;
  const y = index % 2 === 0 ? 0 : 0.75;
  ids.push(`a${index + 1}`);
  coords[`a${index + 1}`] = { x, y, z: 0 };
  atomLines.push(`${pad(x.toFixed(4), 10)}${pad(y.toFixed(4), 10)}${pad((0).toFixed(4), 10)} C   0  0  0  0  0  0  0  0  0  0  0  0`);
  if (index > 0) bondLines.push(`${pad(index, 3)}${pad(index + 1, 3)}  1  0`);
}
const molfile = ["chain900", "  ChemDraft", "", `${pad(count, 3)}${pad(count - 1, 3)}  0  0  0  0  0  0  0  0999 V2000`, ...atomLines, ...bondLines, "M  END"].join("\n");
const request = {
  protocolVersion: 2,
  type: "createSession",
  requestId: "req_1",
  input: {
    molfile,
    format: "molfile-v2000",
    atomIdByMolfileIndex: ids,
    graphSignature: "graph:chain900",
    bondSignature: "bond:chain900",
    selectedAtomIds: ["a1"],
    coords3dByAtomId: coords
  }
};
if (!helper) {
  console.error("::error::HELPER is not set.");
  process.exit(1);
}
const child = spawn(helper, ["--stdio"], { stdio: ["pipe", "pipe", "pipe"] });
let buffer = "";
let stderr = "";
let closed = false;
let energy;
let fatal;
const finish = () => {
  if (!closed) {
    closed = true;
    child.stdin.end();
  }
};
// Every fatal path comes through here: end stdin, kill the child if it is still running, and leave the
// one ::error:: line and the exit to the close handler, which runs once the child is really gone.
const fail = (message) => {
  if (fatal !== undefined) return;
  fatal = message;
  finish();
  try {
    child.kill("SIGKILL");
  } catch {
    // The child already exited; the close handler still runs.
  }
};
const timer = setTimeout(() => {
  fail(`The helper did not finish createSession within ${TIMEOUT_MS / 1000} s.`);
}, TIMEOUT_MS);
const handleData = (chunk) => {
  if (fatal !== undefined) return;
  buffer += chunk.toString("utf8");
  let newline;
  while (energy === undefined && fatal === undefined && (newline = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    if (!line.trim()) continue;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      fail(`Protocol error: the helper wrote a stdout line that is not valid JSON: ${line.slice(0, 200)}`);
      return;
    }
    if (message === null || typeof message !== "object" || Array.isArray(message)) {
      fail(`Protocol error: the helper wrote a stdout line that is not a JSON object: ${line.slice(0, 200)}`);
      return;
    }
    if (message.eventType === "energyChanged") {
      if (typeof message.energy !== "number" || !Number.isFinite(message.energy)) {
        fail("Protocol error: an energyChanged event has an energy that is not a finite JSON number.");
        return;
      }
      energy = message.energy;
      finish();
    }
  }
};
child.stdout.on("data", (chunk) => {
  try {
    handleData(chunk);
  } catch (error) {
    fail(`Unexpected error while reading the helper's output: ${error instanceof Error ? error.message : "unknown"}`);
  }
});
child.stderr.on("data", (chunk) => { stderr += chunk.toString("utf8"); });
child.stdin.on("error", () => {});
child.on("error", (error) => {
  // A spawn failure: there is no child to wait for, so there is no close event either.
  clearTimeout(timer);
  console.error(`::error::Could not start the helper: ${error.message}`);
  process.exit(1);
});
child.stdin.write(`${JSON.stringify(request)}\n`);
child.on("close", (code) => {
  clearTimeout(timer);
  process.stderr.write(stderr);
  if (fatal !== undefined) {
    console.error(`::error::${fatal}`);
    process.exit(1);
  }
  const failures = [];
  if (code !== 0) failures.push(`the helper exited with ${code}`);
  if (energy === undefined || !Number.isFinite(energy)) {
    failures.push("stdout has no energyChanged event with a finite energy");
  } else {
    const difference = (energy - REFERENCE_ENERGY_KJ_MOL) / REFERENCE_ENERGY_KJ_MOL;
    console.log(`energy ${energy} kJ/mol, reference ${REFERENCE_ENERGY_KJ_MOL} kJ/mol, difference ${(difference * 100).toFixed(4)}% (limit ${(TOLERANCE * 100).toFixed(2)}%)`);
    if (Math.abs(difference) > TOLERANCE) {
      failures.push(`the first energyChanged energy ${energy} kJ/mol differs from the reference ${REFERENCE_ENERGY_KJ_MOL} kJ/mol by ${(difference * 100).toFixed(4)}%, over ${(TOLERANCE * 100).toFixed(2)}%`);
    }
  }
  // One ::error:: line per run: the first failure wins.
  if (failures.length) console.error(`::error::${failures[0]}`);
  process.exit(failures.length ? 1 : 0);
});
