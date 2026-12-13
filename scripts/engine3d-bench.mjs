#!/usr/bin/env node
// Interactive 3D bench: the WebAssembly module against a native helper on the 43-atom smoke input.
//
//   node --import tsx scripts/engine3d-bench.mjs [--sidecar <path>]
//
// Without --sidecar it benches the committed helper for this machine, when there is one. It reads
// the committed hold200 input (the 43-atom real-structure smoke molecule: createSession, beginDrag,
// 5 approach and 200 held updateDrag frames, endDrag) and prints one table, in ms and MB:
//
// - ready: from the same cold-start boundary (module: the factory call, which reads and compiles the
//   module; helper: spawn) to the `ready` event, taken when that line is read. The helper prints
//   `ready` before its initial relaxation and answers no ping until that ends (main.cpp), so a ping
//   never times `ready`; its stdout is read line by line instead. The module answers createSession
//   in one call, so its `ready` line is read when the whole reply is, at createSession completion.
// - createSession: from the same boundary to createSession's last line.
// - updateDrag median and p95: the reply time of each of the 200 held frames, one at a time.
// - settle: the endDrag reply.
// - memory after the session: the module's `rss` and `arrayBuffers` growth in this process from
//   before the load (process.memoryUsage()); the helper process's resident size (`ps` on macOS and
//   Linux, `tasklist` on Windows), read before its stdin is closed.
//
// Each helper request after createSession is followed by a `ping`; its reply time is the time to
// the ping's heartbeat. Measurements vary by machine: this is never a CI step.
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { defaultHelperPath, helperFor, readInputLines, transcriptEnv } from "./engine3d-conformance-lib.mjs";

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

/**
 * A process's resident size in MB from `ps -o rss= -p <pid>` (KiB; macOS and Linux) or from
 * `tasklist /FI "PID eq <pid>" /FO CSV /NH` (Windows: the last field, "12,345 K").
 */
export function parseProcessMemory(text, platform) {
  if (platform === "win32") {
    const line = text.split(/\r?\n/).find((entry) => entry.startsWith("\""));
    const fields = line?.match(/"([^"]*)"/g)?.map((field) => field.slice(1, -1));
    const memory = fields?.at(-1)?.replace(/[^0-9]/g, "");
    if (!memory) throw new Error(`Cannot read the helper's memory from tasklist output: ${JSON.stringify(text)}`);
    return Number(memory) / 1024;
  }
  const kib = Number(text.trim());
  if (!Number.isFinite(kib) || kib <= 0) throw new Error(`Cannot read the helper's memory from ps output: ${JSON.stringify(text)}`);
  return kib / 1024;
}

function processMemory(pid, platform = process.platform) {
  const text = platform === "win32"
    ? execFileSync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8" })
    : execFileSync("ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8" });
  return parseProcessMemory(text, platform);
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

async function benchHelper(helper, requests) {
  const coldStart = performance.now();
  const child = spawn(helper, ["--stdio"], { stdio: ["pipe", "pipe", "inherit"], env: transcriptEnv({}) });
  const lines = createInterface({ input: child.stdout });
  const waiters = [];
  const seen = [];
  lines.on("line", (text) => {
    const at = performance.now();
    let message;
    try {
      message = JSON.parse(text);
    } catch {
      return;
    }
    seen.push({ at, message });
    for (const waiter of [...waiters]) {
      if (waiter.match(message)) {
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve(at);
      }
    }
  });
  const exited = new Promise((resolveExit) => child.on("close", resolveExit));
  const until = (match) => {
    const earlier = seen.find(({ message }) => match(message));
    if (earlier) return Promise.resolve(earlier.at);
    return new Promise((resolveLine, reject) => {
      waiters.push({ match, resolve: resolveLine });
      exited.then(() => reject(new Error("The helper exited before answering.")));
    });
  };
  let pings = 0;
  const ping = () => {
    pings += 1;
    const requestId = `bench-ping-${pings}`;
    return { requestId, line: JSON.stringify({ protocolVersion: requests.protocolVersion, type: "ping", requestId, sessionId: requests.sessionId }) };
  };
  const heartbeat = (requestId) => (message) => message.eventType === "heartbeat" && message.requestId === `${requestId}.event`;
  /** Write a request and a ping; resolves with the time from the write to the ping's heartbeat. */
  const timed = async (line) => {
    const { requestId, line: pingLine } = ping();
    const start = performance.now();
    child.stdin.write(`${line}\n${pingLine}\n`);
    return (await until(heartbeat(requestId))) - start;
  };

  const createId = JSON.parse(requests.create).requestId;
  const afterCreate = ping();
  child.stdin.write(`${requests.create}\n${afterCreate.line}\n`);
  const readyAt = await until((message) => message.eventType === "ready" && message.requestId === `${createId}.event`);
  await until(heartbeat(afterCreate.requestId));
  // createSession's last line: the last one with its request id, read before the ping's reply.
  const createLines = seen.filter(({ message }) => message.requestId === createId || message.requestId === `${createId}.event`);
  const createdAt = createLines.at(-1).at;

  await timed(requests.begin);
  for (const line of requests.approach) await timed(line);
  const held = [];
  for (const line of requests.held) held.push(await timed(line));
  const settle = await timed(requests.end);
  const memory = processMemory(child.pid);
  child.stdin.end();
  await exited;
  return {
    ready: readyAt - coldStart,
    createSession: createdAt - coldStart,
    dragMedian: median(held),
    dragP95: percentile(held, 95),
    settle,
    memory: `rss ${memory.toFixed(1)}`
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
  const requests = benchRequests();
  let sidecar = option("--sidecar");
  if (!sidecar) {
    try {
      const committed = defaultHelperPath(helperFor(process.platform, process.arch));
      if (existsSync(committed)) sidecar = committed;
    } catch {
      // No committed helper for this machine: bench the module only.
    }
  }
  const columns = [{ name: "module", result: await benchModule(requests) }];
  if (sidecar) {
    const path = resolve(sidecar);
    if (!existsSync(path)) throw new Error(`The 3D helper does not exist: ${path}`);
    columns.push({ name: "helper", result: await benchHelper(path, requests) });
  }
  console.log(`Interactive 3D bench, 43-atom smoke input (hold200), ${process.platform}/${process.arch}, Node ${process.version}` +
    `${sidecar ? `; helper ${resolve(sidecar)}` : "; no helper"}`);
  console.log("module ready = createSession complete: the module answers createSession in one call.");
  console.log(table(columns));
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("engine3d-bench.mjs")) {
  await main();
}
