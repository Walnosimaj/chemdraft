// The module parity gate's CLI (`engine3d-conformance.mjs --engine module`), spawned on a recorded
// candidate made from the Apple-silicon goldens with each commit's engine set to the module's
// values: unchanged it passes; one atom moved just past the module's b, one energy just past its be,
// or one energy label changed where all three natives agree, and it exits 1 naming what moved.
// The bounds are read from bounds.json's module entry, never typed here.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { interactive3dEnergyLabel } from "../apps/desktop/src/documentWindow/interactive3dWorkspaceModel";
import type { Engine3dWorkspaceSessionState } from "../apps/desktop/src/engine3dSidecar";
import {
  BOUNDS_PATH,
  RELEASE_NATIVES,
  ROOT_DIR,
  TRANSCRIPTS,
  moduleEngineValues,
  readGolden,
  stdoutLines
} from "./engine3d-conformance-lib.mjs";
import { readModuleBounds } from "./engine3d-smoke-lib.mjs";

type Message = Record<string, any>;

const APPLE = "aarch64-apple-darwin";
const moduleBounds = readModuleBounds();
const moduleEngine = await moduleEngineValues();
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function goldenMessages(triple: string, name: string): Message[] {
  const golden = readGolden(triple, name);
  if (!golden) throw new Error(`No golden for ${triple}/${name}.`);
  return stdoutLines(golden.stdout).map((line: string) => JSON.parse(line));
}

/** Each transcript's Apple-silicon golden as the module would print it: its commit engine the module's. */
function candidate(): Record<string, Message[]> {
  return Object.fromEntries(TRANSCRIPTS.map(({ name }: { name: string }) => [name, goldenMessages(APPLE, name).map(message =>
    message.type === "response" && message.result?.engine ? { ...message, result: { ...message.result, engine: moduleEngine } } : message)]));
}

function writeCandidate(transcripts: Record<string, Message[]>): string {
  const dir = mkdtempSync(join(tmpdir(), "engine3d-module-gate-"));
  dirs.push(dir);
  for (const [name, messages] of Object.entries(transcripts)) {
    writeFileSync(join(dir, `${name}.jsonl`), messages.map(message => `${JSON.stringify(message)}\n`).join(""));
  }
  return dir;
}

function gate(candidateDir: string, boundsFile?: string) {
  const result = spawnSync(process.execPath, [
    "--import", "tsx", join(ROOT_DIR, "scripts", "engine3d-conformance.mjs"), "--engine", "module",
    "--candidate", candidateDir, ...(boundsFile ? ["--bounds-file", boundsFile] : [])
  ], { cwd: ROOT_DIR, encoding: "utf8", timeout: 120_000 });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

const label = (message: Message) =>
  interactive3dEnergyLabel({ energy: message.energy, forceField: message.forceField } as Engine3dWorkspaceSessionState);

describe("the module parity gate CLI on a recorded candidate", () => {
  it("passes the Apple-silicon goldens with the module's engine values", { timeout: 120_000 }, () => {
    const { status, output } = gate(writeCandidate(candidate()));
    expect(output).toContain(`All ${TRANSCRIPTS.length} module transcripts pass the parity gate`);
    expect(status, output).toBe(0);
  });

  it("fails one structure43 atom moved along x by the module's b + 0.0001, naming transcript, line and atom", { timeout: 120_000 }, () => {
    const transcripts = candidate();
    const index = transcripts.structure43.findIndex(message => message.eventType === "coordinatesChanged" && message.reason === "drag");
    expect(index).toBeGreaterThanOrEqual(0);
    const frame = transcripts.structure43[index];
    const atomId = Object.keys(frame.coords3dByAtomId)[0];
    const point = frame.coords3dByAtomId[atomId];
    transcripts.structure43[index] = {
      ...frame, coords3dByAtomId: { ...frame.coords3dByAtomId, [atomId]: { ...point, x: point.x + moduleBounds.b + 0.0001 } }
    };
    const { status, output } = gate(writeCandidate(transcripts));
    expect(status, output).toBe(1);
    expect(output).toContain(`structure43 line ${index + 1} coords3dByAtomId.${atomId}`);
    expect(output).toContain(`atom ${atomId} moved`);
    expect(output).toContain(`(vs ${APPLE})`);
    expect(output).toContain(`1 of ${TRANSCRIPTS.length} module transcripts fail the parity gate`);
  });

  it("fails one energy moved by the module's be + 0.0001", { timeout: 120_000 }, () => {
    const transcripts = candidate();
    const index = transcripts.structure43.findIndex(message => message.eventType === "energyChanged" && typeof message.energy === "number");
    expect(index).toBeGreaterThanOrEqual(0);
    const event = transcripts.structure43[index];
    transcripts.structure43[index] = { ...event, energy: event.energy + moduleBounds.be + 0.0001 };
    const { status, output } = gate(writeCandidate(transcripts));
    expect(status, output).toBe(1);
    expect(output).toContain(`structure43 line ${index + 1} energy: energy differs by`);
    expect(output).toContain(`1 of ${TRANSCRIPTS.length} module transcripts fail the parity gate`);
  });

  it("fails a changed energy label where all three natives' labels agree, even within a loose be", { timeout: 120_000 }, () => {
    const natives = RELEASE_NATIVES.map((triple: string) => goldenMessages(triple, "structure43"));
    const transcripts = candidate();
    // The first energyChanged line whose label all three natives show alike, in fixed notation.
    const index = natives[0].findIndex((message, i) => message.eventType === "energyChanged" &&
      typeof message.forceField?.energy === "number" && Math.abs(message.forceField.energy) < 10_000 &&
      natives.every(lines => label(lines[i]) === label(message)));
    expect(index).toBeGreaterThanOrEqual(0);
    const event = transcripts.structure43[index];
    const moved = { ...event, energy: event.energy + 0.002, forceField: { ...event.forceField, energy: event.forceField.energy + 0.002 } };
    expect(label(moved)).not.toBe(label(event));
    transcripts.structure43[index] = moved;

    const bounds = JSON.parse(readFileSync(BOUNDS_PATH, "utf8"));
    const dir = writeCandidate(transcripts);
    const boundsFile = join(dir, "bounds.loose-be.json");
    writeFileSync(boundsFile, `${JSON.stringify({ ...bounds, module: { ...bounds.module, be: 1 } }, null, 2)}\n`);
    const { status, output } = gate(dir, boundsFile);
    expect(status, output).toBe(1);
    expect(output).toContain(`structure43 line ${index + 1} energyLabel: energy label ${JSON.stringify(label(moved))}, ` +
      `where all three release natives show ${JSON.stringify(label(event))}`);
    expect(output).not.toContain("energy differs by");
    expect(output).toContain(`1 of ${TRANSCRIPTS.length} module transcripts fail the parity gate`);
  });
});
