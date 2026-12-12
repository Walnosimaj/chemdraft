import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const SCRIPT = fileURLToPath(new URL("./check-engine3d-relax-energy.mjs", import.meta.url));
/** The reference the check pins: the previous sidecar build's energy for the 900-carbon chain. */
const REFERENCE = 5279.129376;

const RESPONSE = { requestId: "req_1", ok: true };
const READY = { eventType: "ready" };
const energy = (value: number) => ({ eventType: "energyChanged", energy: value });

// The fakes are shebang scripts, which Windows cannot spawn; the workflow runs this check on Linux.
describe.skipIf(process.platform === "win32")("check-engine3d-relax-energy", () => {
  const work = mkdtempSync(join(tmpdir(), "engine3d-relax-energy-check-"));
  afterAll(() => rmSync(work, { recursive: true, force: true }));

  /** Runs the check against a fake helper that answers the request with `lines`, then exits with `exitCode` (at once when it sent no energy or must fail, else when stdin ends). */
  const check = (name: string, lines: object[], exitCode = 0) => {
    const helper = join(work, `${name}.cjs`);
    const requestPath = join(work, `${name}.request.json`);
    const text = lines.map((message) => `${JSON.stringify(message)}\n`).join("");
    writeFileSync(helper, `#!/usr/bin/env node
let input = "";
process.stdin.on("data", (chunk) => {
  input += chunk;
  if (!input.includes("\\n")) return;
  process.stdin.removeAllListeners("data");
  process.stdin.resume();
  require("node:fs").writeFileSync(${JSON.stringify(requestPath)}, input);
  process.stdout.write(${JSON.stringify(text)}, () => {
    if (${exitCode} !== 0 || ${!lines.some((message) => "energy" in message)}) process.exit(${exitCode});
  });
});
process.stdin.on("end", () => process.exit(${exitCode}));
`);
    chmodSync(helper, 0o755);
    const result = spawnSync(process.execPath, [SCRIPT], {
      env: { ...process.env, HELPER: helper },
      encoding: "utf8",
      timeout: 10_000
    });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, requestPath };
  };

  /** Runs the check against a fake helper that writes `text` verbatim after the request and then keeps running until killed; it records its pid so a test can see whether it survived. */
  const checkRunning = (name: string, text: string) => {
    const helper = join(work, `${name}.cjs`);
    const pidPath = join(work, `${name}.pid`);
    writeFileSync(helper, `#!/usr/bin/env node
let input = "";
process.stdin.on("data", (chunk) => {
  input += chunk;
  if (!input.includes("\\n")) return;
  process.stdin.removeAllListeners("data");
  process.stdin.resume();
  require("node:fs").writeFileSync(${JSON.stringify(pidPath)}, String(process.pid));
  process.stdout.write(${JSON.stringify(text)});
});
setInterval(() => {}, 1000);
`);
    chmodSync(helper, 0o755);
    const result = spawnSync(process.execPath, [SCRIPT], {
      env: { ...process.env, HELPER: helper },
      encoding: "utf8",
      timeout: 10_000
    });
    const pid = Number(readFileSync(pidPath, "utf8"));
    const alive = (() => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    })();
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, alive };
  };

  const failures = (stderr: string) => stderr.split("\n").filter((line) => line.startsWith("::error::"));

  it("passes an energy inside the tolerance, and sends the 900-carbon chain", () => {
    const result = check("in-tolerance", [RESPONSE, READY, energy(REFERENCE * 1.0004)]);
    expect(failures(result.stderr)).toEqual([]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`reference ${REFERENCE} kJ/mol`);
    expect(result.stdout).toContain("difference 0.0400%");
    const request = JSON.parse(readFileSync(result.requestPath, "utf8"));
    expect(request.type).toBe("createSession");
    expect(request.input.atomIdByMolfileIndex).toHaveLength(900);
  });

  it("fails an energy outside the tolerance", () => {
    const result = check("out-of-tolerance", [RESPONSE, READY, energy(REFERENCE * 1.001)]);
    expect(result.status).toBe(1);
    expect(failures(result.stderr)).toHaveLength(1);
    expect(failures(result.stderr)[0]).toContain("differs from the reference");
  });

  it("fails an energy below the reference by more than the tolerance", () => {
    const result = check("below-tolerance", [RESPONSE, READY, energy(REFERENCE * 0.999)]);
    expect(result.status).toBe(1);
    expect(failures(result.stderr)).toHaveLength(1);
    expect(failures(result.stderr)[0]).toContain("differs from the reference");
    expect(result.stdout).toContain("difference -0.1000%");
  });

  it("treats a line that parses to null as a protocol error and does not leave the helper running", () => {
    const result = checkRunning("null-line", "null\n");
    expect(result.status).toBe(1);
    expect(failures(result.stderr)).toHaveLength(1);
    expect(failures(result.stderr)[0]).toContain("not a JSON object");
    expect(result.alive).toBe(false);
  });

  it("treats a line that is not valid JSON as a protocol error and does not leave the helper running", () => {
    const result = checkRunning("invalid-json", "{not json\n");
    expect(result.status).toBe(1);
    expect(failures(result.stderr)).toHaveLength(1);
    expect(failures(result.stderr)[0]).toContain("not valid JSON");
    expect(result.alive).toBe(false);
  });

  it("fails when HELPER is not set", () => {
    const { HELPER: _unset, ...env } = process.env;
    const result = spawnSync(process.execPath, [SCRIPT], { env, encoding: "utf8", timeout: 10_000 });
    expect(result.status).toBe(1);
    expect(failures(result.stderr)).toEqual(["::error::HELPER is not set."]);
  });

  it("fails a helper that never sends energyChanged", () => {
    const result = check("no-energy", [RESPONSE, READY]);
    expect(result.status).toBe(1);
    expect(failures(result.stderr)).toEqual(["::error::stdout has no energyChanged event with a finite energy"]);
  });

  it("fails a helper that exits non-zero, even with an energy in tolerance", () => {
    const result = check("non-zero", [RESPONSE, READY, energy(REFERENCE)], 3);
    expect(result.status).toBe(1);
    expect(failures(result.stderr)).toEqual(["::error::the helper exited with 3"]);
  });

  it("fails an energy given as an object through cleanup with one error", () => {
    const result = checkRunning("object-energy", '{"eventType":"energyChanged","energy":{"toString":0}}\n');
    expect(result.status).toBe(1);
    expect(failures(result.stderr)).toHaveLength(1);
    expect(failures(result.stderr)[0]).toContain("not a finite JSON number");
    expect(result.alive).toBe(false);
  });

  it("fails a string energy through cleanup with one error", () => {
    const result = checkRunning("string-energy", '{"eventType":"energyChanged","energy":"5279.1"}\n');
    expect(result.status).toBe(1);
    expect(failures(result.stderr)).toHaveLength(1);
    expect(failures(result.stderr)[0]).toContain("not a finite JSON number");
    expect(result.alive).toBe(false);
  });

  it("reports one error for an out-of-tolerance energy and a non-zero exit", () => {
    const result = check("out-and-non-zero", [RESPONSE, READY, energy(REFERENCE * 1.001)], 3);
    expect(result.status).toBe(1);
    expect(failures(result.stderr)).toHaveLength(1);
  });
});
