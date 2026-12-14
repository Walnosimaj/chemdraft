#!/usr/bin/env node
// Interactive 3D bench: the WebAssembly module on the 43-atom smoke input.
//
//   node --import tsx scripts/engine3d-bench.mjs [--engine module]
//
// `--engine module` is accepted; any other engine is refused (the module is the only one). It reads
// the committed hold200 input (the 43-atom real-structure smoke molecule: createSession, beginDrag,
// 5 approach and 200 held updateDrag frames, endDrag) and prints one table, in ms and MB:
//
// - ready: from the cold-start boundary (the factory call, which reads and compiles the module) to
//   the `ready` event. The module answers createSession in one call, so its `ready` line is read
//   when the whole reply is, at createSession completion.
// - createSession: from the same boundary to createSession's last line.
// - updateDrag median and p95: the reply time of each of the 200 held frames, one at a time.
// - settle: the endDrag reply.
// - memory after the session: the module's `rss` and `arrayBuffers` growth in this process from
//   before the load (process.memoryUsage()).
//
// Measurements vary by machine: this is never a CI step.
import { readInputLines } from "./engine3d-conformance-lib.mjs";

const HELD_FRAMES = 200;
const MB = 1024 * 1024;

function option(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) return undefined;
  const value = process.argv[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`Missing value for ${name}.`);
  return value;
}

/** The bench's requests: the hold200 input up to its endDrag, with the held frames marked. */
export function benchRequests(lines = readInputLines("hold200")) {
  const requests = lines.map((line) => ({ line, request: JSON.parse(line) }));
  const end = requests.findIndex(({ request }) => request.type === "endDrag");
  if (requests[0]?.request.type !== "createSession" || requests[1]?.request.type !== "beginDrag" || end === -1) {
    throw new Error("The hold200 input must start with createSession and beginDrag and contain an endDrag.");
  }
  const drags = requests.slice(2, end);
  if (drags.length < HELD_FRAMES || drags.some(({ request }) => request.type !== "updateDrag")) {
    throw new Error(`The hold200 input must hold at least ${HELD_FRAMES} updateDrag frames before its endDrag.`);
  }
  return {
    create: requests[0].line,
    begin: requests[1].line,
    approach: drags.slice(0, drags.length - HELD_FRAMES).map(({ line }) => line),
    held: drags.slice(drags.length - HELD_FRAMES).map(({ line }) => line),
    end: requests[end].line,
    protocolVersion: requests[0].request.protocolVersion,
    sessionId: requests[1].request.sessionId
  };
}

export function median(values) {
  return percentile(values, 50);
}

/** The nearest-rank percentile of a list of numbers. */
export function percentile(values, p) {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}

async function benchModule(requests) {
  const before = process.memoryUsage();
  const { createNodeAvogadro3dSession } = await import("../packages/avogadro3d-adapter/src/node.ts");
  const coldStart = performance.now();
  // The factory call: createNodeAvogadro3dSession reads, compiles and instantiates the module.
  const session = await createNodeAvogadro3dSession();
  const lines = session.handle(requests.create);
  const created = performance.now() - coldStart;
  if (!lines.some((line) => JSON.parse(line).eventType === "ready")) throw new Error("The module's createSession printed no ready event.");
  const time = (line) => {
    const start = performance.now();
    session.handle(line);
    return performance.now() - start;
  };
  time(requests.begin);
  for (const line of requests.approach) time(line);
  const held = requests.held.map(time);
  const settle = time(requests.end);
  const after = process.memoryUsage();
  session.dispose();
  return {
    ready: created,
    createSession: created,
    dragMedian: median(held),
    dragP95: percentile(held, 95),
    settle,
    memory: `rss +${((after.rss - before.rss) / MB).toFixed(1)}, arrayBuffers +${((after.arrayBuffers - before.arrayBuffers) / MB).toFixed(1)}`
  };
}

function table(columns) {
  const rows = [
    ["ready (ms, from cold start)", "ready"],
    ["createSession complete (ms, from cold start)", "createSession"],
    [`updateDrag median (ms, ${HELD_FRAMES} held)`, "dragMedian"],
    [`updateDrag p95 (ms, ${HELD_FRAMES} held)`, "dragP95"],
    ["endDrag settle (ms)", "settle"],
    ["memory after the session (MB)", "memory"]
  ];
  const cell = (value) => (typeof value === "number" ? value.toFixed(1) : String(value ?? "-"));
  const header = ["", ...columns.map(({ name }) => name)];
  const body = rows.map(([label, key]) => [label, ...columns.map(({ result }) => cell(result[key]))]);
  const widths = header.map((_, i) => Math.max(...[header, ...body].map((row) => row[i].length)));
  const format = (row) => `| ${row.map((value, i) => value.padEnd(widths[i])).join(" | ")} |`;
  return [format(header), `| ${widths.map((width) => "-".repeat(width)).join(" | ")} |`, ...body.map(format)].join("\n");
}

async function main() {
  if (process.argv.includes("--sidecar")) {
    throw new Error("--sidecar is no longer supported: the native helper was removed; the benchmark measures the built-in module");
  }
  const engine = option("--engine") ?? "module";
  if (engine !== "module") throw new Error(`Unknown engine: ${engine}. The only engine is module.`);
  const requests = benchRequests();
  const columns = [{ name: "module", result: await benchModule(requests) }];
  console.log(`Interactive 3D bench, 43-atom smoke input (hold200), ${process.platform}/${process.arch}, Node ${process.version}`);
  console.log("module ready = createSession complete: the module answers createSession in one call.");
  console.log(table(columns));
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("engine3d-bench.mjs")) {
  await main();
}
