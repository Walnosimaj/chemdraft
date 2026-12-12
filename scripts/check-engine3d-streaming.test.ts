import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const SCRIPT = fileURLToPath(new URL("./check-engine3d-streaming.mjs", import.meta.url));
/** The initial-relax time the fakes report, so each early line must lead it by half of this. */
const RELAX_MS = 200;
/** How long the fakes really "relax": longer than reported, so a busy runner cannot fail a good fake. */
const DELAY_MS = 350;

const RESPONSE = { requestId: "req_1", ok: true };
const READY = { eventType: "ready" };
const EMBED = { eventType: "coordinatesChanged", reason: "embed" };
const RELAXED = { eventType: "coordinatesChanged", reason: "initial-relax" };
const ENERGY = { eventType: "energyChanged" };

// The fakes are shebang scripts, which Windows cannot spawn; the workflow runs this check on Linux.
describe.skipIf(process.platform === "win32")("check-engine3d-streaming", () => {
  const work = mkdtempSync(join(tmpdir(), "engine3d-streaming-check-"));
  afterAll(() => rmSync(work, { recursive: true, force: true }));

  /**
   * Runs the check against a fake helper that, on the request, writes `before` at once and `after`
   * when its relaxation ends. Each group is a single write, so its lines arrive together.
   */
  const check = (name: string, before: object[], after: object[]) => {
    const helper = join(work, `${name}.cjs`);
    const requestPath = join(work, `${name}.request.json`);
    const text = (messages: object[]) => messages.map((message) => `${JSON.stringify(message)}\n`).join("");
    writeFileSync(helper, `#!/usr/bin/env node
let input = "";
process.stdin.on("data", (chunk) => {
  input += chunk;
  if (!input.includes("\\n")) return;
  process.stdin.removeAllListeners("data");
  process.stdin.resume();
  require("node:fs").writeFileSync(${JSON.stringify(requestPath)}, input);
  process.stdout.write(${JSON.stringify(text(before))});
  setTimeout(() => {
    process.stderr.write("[engine3d-timing] phase=initial-relax ms=${RELAX_MS}\\n");
    process.stdout.write(${JSON.stringify(text(after))});
  }, ${DELAY_MS});
});
`);
    chmodSync(helper, 0o755);
    const result = spawnSync(process.execPath, [SCRIPT], {
      env: { ...process.env, HELPER: helper },
      encoding: "utf8",
      timeout: 4_000
    });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, requestPath };
  };

  const failures = (stderr: string) => stderr.split("\n").filter((line) => line.startsWith("::error::"));

  it("passes a helper that streams each line, and asks it to open the strained 125-carbon lattice", () => {
    const result = check("streams", [RESPONSE, READY, EMBED], [RELAXED, ENERGY]);
    expect(failures(result.stderr)).toEqual([]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`initial-relax took ${RELAX_MS} ms`);
    const request = JSON.parse(readFileSync(result.requestPath, "utf8"));
    expect(request.type).toBe("createSession");
    expect(request.input.atomIdByMolfileIndex).toHaveLength(125);
    expect(request.input.molfile).toContain("\n124125  1  0");
  });

  it("fails a helper that writes embed only after the relaxation", () => {
    const result = check("late-embed", [RESPONSE, READY], [EMBED, RELAXED, ENERGY]);
    expect(result.status).toBe(1);
    expect(failures(result.stderr)).toEqual([
      `::error::embed arrived only 0.0 ms before the initial-relax line, under half of ${RELAX_MS} ms`
    ]);
  });

  it("fails a helper that buffers all its output until the relaxation ends", () => {
    const result = check("buffered", [], [RESPONSE, READY, EMBED, RELAXED, ENERGY]);
    expect(result.status).toBe(1);
    expect(failures(result.stderr)).toEqual(
      ["the createSession response", "ready", "embed"].map(
        (label) => `::error::${label} arrived only 0.0 ms before the initial-relax line, under half of ${RELAX_MS} ms`
      )
    );
  });

  it("fails a helper that writes the lines out of order", () => {
    const result = check("reordered", [READY, RESPONSE, EMBED], [RELAXED, ENERGY]);
    expect(result.status).toBe(1);
    expect(failures(result.stderr)).toEqual([
      "::error::createSession lines arrived out of order (response, ready, embed, initial-relax at positions 1, 0, 2, 3)"
    ]);
  });
});
