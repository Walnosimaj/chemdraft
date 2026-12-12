#!/usr/bin/env node
// Checks that a built avogadro3d-sidecar writes each line the moment it is emitted: createSession's
// response, ready and embed lines must arrive, in that order, before the initial relaxation runs. A
// byte comparison after exit cannot see that, so this times the lines of one createSession as they
// arrive. The molecule is a strained 5 x 5 x 5 simple-cubic carbon lattice: 125 atoms, each bonded to its
// lattice neighbours (up to six bonds per carbon, 300 bonds in all), laid out 1.3 A apart. That is far
// from any UFF optimum, and the sidecar's initial relaxation (one capped chunk of 18 iterations) takes
// hundreds of ms on it; a 900-carbon zigzag chain starts near its optimum and relaxes in a few ms,
// however long it is. The coordinates follow the atom index, with no randomness.
// Node built-ins only. Usage: HELPER=<path to avogadro3d-sidecar> node scripts/check-engine3d-streaming.mjs
import { spawn } from "node:child_process";
import { performance } from "node:perf_hooks";
const helper = process.env.HELPER;
const side = 5;
const count = side ** 3;
const spacing = 1.3;
const ids = [];
const coords = {};
const atomLines = [];
const bondLines = [];
const pad = (value, width) => String(value).padStart(width);
const atomNumber = (i, j, k) => (i * side + j) * side + k + 1;
for (let i = 0; i < side; i += 1) {
  for (let j = 0; j < side; j += 1) {
    for (let k = 0; k < side; k += 1) {
      const number = atomNumber(i, j, k);
      const [x, y, z] = [i * spacing, j * spacing, k * spacing];
      ids.push(`a${number}`);
      coords[`a${number}`] = { x, y, z };
      atomLines.push(`${pad(x.toFixed(4), 10)}${pad(y.toFixed(4), 10)}${pad(z.toFixed(4), 10)} C   0  0  0  0  0  0  0  0  0  0  0  0`);
      if (i > 0) bondLines.push(`${pad(atomNumber(i - 1, j, k), 3)}${pad(number, 3)}  1  0`);
      if (j > 0) bondLines.push(`${pad(atomNumber(i, j - 1, k), 3)}${pad(number, 3)}  1  0`);
      if (k > 0) bondLines.push(`${pad(atomNumber(i, j, k - 1), 3)}${pad(number, 3)}  1  0`);
    }
  }
}
const molfile = ["lattice125", "  ChemDraft", "", `${pad(count, 3)}${pad(bondLines.length, 3)}  0  0  0  0  0  0  0  0999 V2000`, ...atomLines, ...bondLines, "M  END"].join("\n");
const request = {
  protocolVersion: 2,
  type: "createSession",
  requestId: "req_1",
  input: {
    molfile,
    format: "molfile-v2000",
    atomIdByMolfileIndex: ids,
    graphSignature: "graph:lattice125",
    bondSignature: "bond:lattice125",
    selectedAtomIds: ["a1"],
    coords3dByAtomId: coords
  }
};
const child = spawn(helper, ["--stdio"], { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, CHEMDRAFT_ENGINE3D_TIMING: "1" } });
const arrivals = [];
let buffer = "";
let stderr = "";
let closed = false;
const finish = () => {
  if (!closed) {
    closed = true;
    child.stdin.end();
  }
};
const timer = setTimeout(() => {
  console.error("::error::The helper did not finish createSession within 120 s.");
  child.kill("SIGKILL");
}, 120_000);
child.stdout.on("data", (chunk) => {
  const now = performance.now();
  buffer += chunk.toString("utf8");
  let newline;
  while ((newline = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    const message = JSON.parse(line);
    arrivals.push({ at: now, eventType: message.eventType ?? (message.ok ? "ok" : "error"), reason: message.reason });
    if (message.eventType === "energyChanged") finish();
  }
});
child.stderr.on("data", (chunk) => { stderr += chunk.toString("utf8"); });
child.stdin.on("error", () => {});
child.stdin.write(`${JSON.stringify(request)}\n`);
child.on("close", (code) => {
  clearTimeout(timer);
  const t0 = arrivals[0]?.at ?? 0;
  for (const entry of arrivals) console.log(`${(entry.at - t0).toFixed(1)} ms  ${entry.eventType}${entry.reason ? ` (${entry.reason})` : ""}`);
  process.stderr.write(stderr);
  const timing = /\[engine3d-timing\] phase=initial-relax ms=([0-9.]+)/.exec(stderr);
  // Each of createSession's first three lines must arrive, in this order, and each must
  // lead the initial-relax line by at least half the relaxation: a helper that buffers
  // any of them until the relaxation ends fails here.
  const early = [
    { label: "the createSession response", entry: arrivals.find((entry) => entry.eventType === "ok") },
    { label: "ready", entry: arrivals.find((entry) => entry.eventType === "ready") },
    { label: "embed", entry: arrivals.find((entry) => entry.eventType === "coordinatesChanged" && entry.reason === "embed") }
  ];
  const relaxed = arrivals.find((entry) => entry.eventType === "coordinatesChanged" && entry.reason === "initial-relax");
  const failures = [];
  if (code !== 0) failures.push(`the helper exited with ${code}`);
  if (!timing) failures.push("stderr has no initial-relax timing line");
  for (const { label, entry } of early) if (!entry) failures.push(`stdout has no ${label} line`);
  if (!relaxed) failures.push("stdout has no initial-relax coordinatesChanged event");
  if (relaxed && early.every(({ entry }) => entry)) {
    const order = [...early.map(({ entry }) => entry), relaxed].map((entry) => arrivals.indexOf(entry));
    if (!order.every((index, position) => position === 0 || order[position - 1] < index)) {
      failures.push(`createSession lines arrived out of order (response, ready, embed, initial-relax at positions ${order.join(", ")})`);
    }
  }
  if (timing && relaxed) {
    const relaxMs = Number(timing[1]);
    console.log(`initial-relax took ${relaxMs} ms`);
    if (relaxMs < 50) failures.push(`initial-relax took ${relaxMs} ms, under 50 ms: enlarge the molecule`);
    for (const { label, entry } of early) {
      if (!entry) continue;
      const gap = relaxed.at - entry.at;
      console.log(`${label} arrived ${gap.toFixed(1)} ms before the initial-relax line`);
      if (gap < relaxMs / 2) failures.push(`${label} arrived only ${gap.toFixed(1)} ms before the initial-relax line, under half of ${relaxMs} ms`);
    }
  }
  for (const failure of failures) console.error(`::error::${failure}`);
  process.exit(failures.length ? 1 : 0);
});
