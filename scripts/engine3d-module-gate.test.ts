// The module parity gate's CLI (`engine3d-conformance.mjs --engine module`), spawned on a recorded
// candidate made from the Apple-silicon goldens with each commit's engine set to the module's
// values: unchanged it passes; one atom moved just past the module's b, one energy just past its be,
// or one energy label changed where all three natives agree, and it exits 1 naming what moved.
// The one label difference it allows is a rounding straddle: the module's energy within be of every
// native's, and its displayed number one step of the last displayed digit from theirs
// (hold200.continuous line 541 on the vendored module); two steps or more, or a label changed any
// other way, still fails. Each candidate carries its diagnostics (the Apple-silicon golden's stderr
// unless a test changes them), and a candidate that ignores a switch fails.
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
  gateModuleTranscript,
  moduleEngineValues,
  readGolden,
  readGoldenStderr,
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

/** A golden's recorded diagnostics (stderr); every transcript has them, empty or not. */
function goldenStderr(triple: string, name: string): string {
  const stderr = readGoldenStderr(triple, name);
  if (stderr === undefined) throw new Error(`No recorded stderr for ${triple}/${name}.`);
  return stderr;
}

/** Writes each transcript's stdout and its diagnostics: the Apple-silicon golden's unless `diagnostics` names it. */
function writeCandidate(transcripts: Record<string, Message[]>, diagnostics: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "engine3d-module-gate-"));
  dirs.push(dir);
  for (const [name, messages] of Object.entries(transcripts)) {
    writeFileSync(join(dir, `${name}.jsonl`), messages.map(message => `${JSON.stringify(message)}\n`).join(""));
    writeFileSync(join(dir, `${name}.stderr.txt`), diagnostics[name] ?? goldenStderr(APPLE, name));
  }
  return dir;
}

/** The gate's references for one transcript, read straight from all three natives' goldens. */
function gateInputs(name: string) {
  return {
    references: Object.fromEntries(RELEASE_NATIVES.map((triple: string) => [triple, readGolden(triple, name)!.stdout])),
    referenceDiagnostics: Object.fromEntries(RELEASE_NATIVES.map((triple: string) => [triple, goldenStderr(triple, name)]))
  };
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

  it("fails a changed energy label where all three natives' labels agree and the module's energy is past be", { timeout: 120_000 }, () => {
    const natives = RELEASE_NATIVES.map((triple: string) => goldenMessages(triple, "structure43"));
    const transcripts = candidate();
    // The first energyChanged line whose label all three natives show alike, in fixed notation.
    const index = natives[0].findIndex((message, i) => message.eventType === "energyChanged" &&
      typeof message.forceField?.energy === "number" && Math.abs(message.forceField.energy) < 10_000 &&
      natives.every(lines => label(lines[i]) === label(message)));
    expect(index).toBeGreaterThanOrEqual(0);
    const event = transcripts.structure43[index];
    const shift = moduleBounds.be + 0.0001;
    const moved = { ...event, energy: event.energy + shift, forceField: { ...event.forceField, energy: event.forceField.energy + shift } };
    expect(label(moved)).not.toBe(label(event));
    transcripts.structure43[index] = moved;

    const { status, output } = gate(writeCandidate(transcripts));
    expect(status, output).toBe(1);
    expect(output).toContain(`structure43 line ${index + 1} energyLabel: energy label ${JSON.stringify(label(moved))}, ` +
      `where all three release natives show ${JSON.stringify(label(event))}; not a rounding straddle:`);
    expect(output).toContain(`more than be ${moduleBounds.be}`);
    expect(output).toContain(`1 of ${TRANSCRIPTS.length} module transcripts fail the parity gate`);
  });
});

describe("the energy label's rounding straddle", () => {
  // hold200.continuous line 541 (req_drag_178's energyChanged): the vendored module reports
  // 7842.454495 kJ/mol and shows .454, the three natives 7842.454503 to .454508 and show .455.
  const MODULE_ENERGY = 7842.454495;
  const straddleIndex = () => {
    const natives = RELEASE_NATIVES.map((triple: string) => goldenMessages(triple, "hold200.continuous"));
    const index = natives[0].findIndex(message => message.requestId === "req_drag_178.event" && message.eventType === "energyChanged");
    expect(index + 1).toBe(541);
    const nativeEnergies = natives.map(lines => lines[index].forceField.energy);
    expect(nativeEnergies).toEqual([7842.454503, 7842.454506, 7842.454508]);
    expect(new Set(natives.map(lines => label(lines[index])))).toEqual(new Set(["UFF running · 7842.455 kJ/mol"]));
    return index;
  };
  const atEnergy = (event: Message, energy: number) => ({ ...event, energy, forceField: { ...event.forceField, energy } });

  it("passes hold200.continuous line 541: module 7842.454495 shows .454 where every native shows .455", { timeout: 120_000 }, () => {
    const index = straddleIndex();
    const transcripts = candidate();
    const event = atEnergy(transcripts["hold200.continuous"][index], MODULE_ENERGY);
    expect(label(event)).toBe("UFF running · 7842.454 kJ/mol");
    transcripts["hold200.continuous"][index] = event;
    const { status, output } = gate(writeCandidate(transcripts));
    expect(output).not.toContain("energyLabel");
    expect(output).toContain(`All ${TRANSCRIPTS.length} module transcripts pass the parity gate`);
    expect(status, output).toBe(0);
  });

  it("fails the same straddle when the non-number part of the label differs", { timeout: 120_000 }, () => {
    const index = straddleIndex();
    const transcripts = candidate();
    const event = atEnergy(transcripts["hold200.continuous"][index], MODULE_ENERGY);
    const changed = { ...event, forceField: { ...event.forceField, status: "settled" } };
    expect(label(changed)).toBe("UFF settled · 7842.454 kJ/mol");
    transcripts["hold200.continuous"][index] = changed;
    const { status, output } = gate(writeCandidate(transcripts));
    expect(status, output).toBe(1);
    expect(output).toContain(`hold200.continuous line ${index + 1} energyLabel: energy label "UFF settled · 7842.454 kJ/mol", ` +
      `where all three release natives show "UFF running · 7842.455 kJ/mol"; not a rounding straddle: ` +
      "the labels differ in more than the rounding of the energy");
  });

  it("fails a label off by one digit with no rounding boundary between the module's energy and the natives'", async () => {
    // structure43's first energyChanged line, which all three natives show alike: the module's energy
    // moves by 1e-7 kJ/mol (same side of every boundary), and its label is changed by hand.
    const natives = RELEASE_NATIVES.map((triple: string) => goldenMessages(triple, "structure43"));
    const index = natives[0].findIndex((message, i) => message.eventType === "energyChanged" &&
      typeof message.forceField?.energy === "number" && Math.abs(message.forceField.energy) < 10_000 &&
      natives.every(lines => label(lines[i]) === label(message)));
    expect(index).toBeGreaterThanOrEqual(0);
    const messages = candidate().structure43;
    const event = messages[index];
    const nudged = atEnergy(event, event.forceField.energy + 1e-7);
    expect(label(nudged)).toBe(label(event));
    messages[index] = nudged;
    const shownByHand = label(event)!.replace(/(\d)( kJ\/mol)$/, (_, digit, units) => `${(Number(digit) + 1) % 10}${units}`);
    expect(shownByHand).not.toBe(label(event));
    const handLabel = (state: Engine3dWorkspaceSessionState) =>
      state.forceField?.energy === nudged.forceField.energy ? shownByHand : interactive3dEnergyLabel(state);

    const inputs = gateInputs("structure43");
    const problems = await gateModuleTranscript("structure43", messages.map(message => JSON.stringify(message)), {
      ...inputs, moduleDiagnostics: "", b: moduleBounds.b, be: moduleBounds.be, moduleEngine, energyLabel: handLabel
    });
    expect(problems.map((problem: { message: string }) => problem.message)).toEqual([
      `structure43 line ${index + 1} energyLabel: energy label ${JSON.stringify(shownByHand)}, ` +
      `where all three release natives show ${JSON.stringify(label(event))}; not a rounding straddle: ` +
      `the app's label for the module's own energy is ${JSON.stringify(label(nudged))}`
    ]);

    // The same candidate with the app's own label passes: the hand-changed label is the only problem.
    expect(await gateModuleTranscript("structure43", messages.map(message => JSON.stringify(message)), {
      ...inputs, moduleDiagnostics: "", b: moduleBounds.b, be: moduleBounds.be, moduleEngine
    })).toEqual([]);
  });

  it("fails the line 541 straddle when the module's energy is past be from the natives'", async () => {
    // Same rounding boundary between the energies, but every bound the gate is given is tightened
    // below the module's 8e-6 kJ/mol distance from the nearest native: the energy rule and the
    // straddle both refuse it.
    const index = straddleIndex();
    const messages = candidate()["hold200.continuous"];
    messages[index] = atEnergy(messages[index], MODULE_ENERGY);
    const be = 5e-6;
    const problems = await gateModuleTranscript("hold200.continuous", messages.map(message => JSON.stringify(message)), {
      ...gateInputs("hold200.continuous"), moduleDiagnostics: "", b: moduleBounds.b, be, moduleEngine
    });
    const labelProblems = problems.filter((problem: { field?: string }) => problem.field === "energyLabel");
    expect(labelProblems.map((problem: { message: string }) => problem.message)).toEqual([
      `hold200.continuous line ${index + 1} energyLabel: energy label "UFF running · 7842.454 kJ/mol", ` +
      `where all three release natives show "UFF running · 7842.455 kJ/mol"; not a rounding straddle: ` +
      `energy ${MODULE_ENERGY} is more than be ${be} from a native's 7842.454503`
    ]);
  });

  it("fails a label two displayed steps from the natives' even though the energy is within be", { timeout: 120_000 }, () => {
    // 7842.4528 is 0.0017 kJ/mol from the nearest native (inside be 0.005) and shows .453 where the
    // natives show .455: two steps of the last displayed digit.
    const index = straddleIndex();
    const transcripts = candidate();
    const twoSteps = 7842.4528;
    expect(Math.abs(twoSteps - 7842.454508)).toBeLessThan(moduleBounds.be);
    const event = atEnergy(transcripts["hold200.continuous"][index], twoSteps);
    expect(label(event)).toBe("UFF running · 7842.453 kJ/mol");
    transcripts["hold200.continuous"][index] = event;
    const { status, output } = gate(writeCandidate(transcripts));
    expect(status, output).toBe(1);
    expect(output).toContain(`hold200.continuous line ${index + 1} energyLabel: energy label "UFF running · 7842.453 kJ/mol", ` +
      `where all three release natives show "UFF running · 7842.455 kJ/mol"; not a rounding straddle: ` +
      "the module's 7842.453 is not one step of the last displayed digit from the natives' 7842.455");
    expect(output).toContain(`1 of ${TRANSCRIPTS.length} module transcripts fail the parity gate`);
  });

  it("fails both line 541 energies at 7842.449600: .450 against the natives' .455, five steps, inside be", { timeout: 120_000 }, () => {
    const index = straddleIndex();
    const transcripts = candidate();
    const energy = 7842.4496;
    expect(Math.abs(energy - 7842.454508)).toBeLessThan(moduleBounds.be);
    const event = atEnergy(transcripts["hold200.continuous"][index], energy);
    expect(label(event)).toBe("UFF running · 7842.450 kJ/mol");
    transcripts["hold200.continuous"][index] = event;
    const { status, output } = gate(writeCandidate(transcripts));
    expect(status, output).toBe(1);
    expect(output).toContain(`hold200.continuous line ${index + 1} energyLabel: energy label "UFF running · 7842.450 kJ/mol", ` +
      `where all three release natives show "UFF running · 7842.455 kJ/mol"; not a rounding straddle: ` +
      "the module's 7842.450 is not one step of the last displayed digit from the natives' 7842.455");
    expect(output).toContain(`1 of ${TRANSCRIPTS.length} module transcripts fail the parity gate`);
  });
});

describe("the switch variants", () => {
  it("fails a candidate that ignores CHEMDRAFT_ENGINE3D_TIMING: no timing markers where the natives print them", { timeout: 120_000 }, () => {
    // The timing variants' stdout equals the default's on every native; only the markers show the switch.
    expect(goldenStderr(APPLE, "structure43.timing-1")).toContain("[engine3d-timing] phase=initial-relax");
    const { status, output } = gate(writeCandidate(candidate(), { "structure43.timing-1": "" }));
    expect(status, output).toBe(1);
    expect(output).toContain("structure43.timing-1 diagnostics: timing marker 1 is null where the native's is " +
      `"phase=initial-relax atoms=43" (0 timing markers, the native has 7; CHEMDRAFT_ENGINE3D_TIMING not honoured)`);
    expect(output).toContain(`1 of ${TRANSCRIPTS.length} module transcripts fail the parity gate`);
  });

  it("fails a candidate that prints timing markers with CHEMDRAFT_ENGINE3D_TIMING off", { timeout: 120_000 }, () => {
    expect(goldenStderr(APPLE, "octane-fold")).toBe("");
    const { status, output } = gate(writeCandidate(candidate(), { "octane-fold": goldenStderr(APPLE, "octane-fold.timing-1") }));
    expect(status, output).toBe(1);
    expect(output).toContain("octane-fold diagnostics: timing marker 1 is \"phase=initial-relax atoms=8\" where the native's is null");
    expect(output).toContain(`1 of ${TRANSCRIPTS.length} module transcripts fail the parity gate`);
  });

  it("passes timing markers whose elapsed times differ from the natives'", { timeout: 120_000 }, () => {
    const slower = goldenStderr(APPLE, "structure43.timing-1").replace(/ ms=[0-9.]+/g, " ms=999.999");
    expect(slower).not.toBe(goldenStderr(APPLE, "structure43.timing-1"));
    const { status, output } = gate(writeCandidate(candidate(), { "structure43.timing-1": slower }));
    expect(status, output).toBe(0);
  });

  it("fails a candidate that ignores CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG or ANNEAL_SETTLE: the default run's stdout", { timeout: 120_000 }, () => {
    const transcripts = candidate();
    transcripts["octane-fold.continuous-drag-0"] = transcripts["octane-fold"];
    transcripts["octane-fold.anneal-settle-1"] = transcripts["octane-fold"];
    const { status, output } = gate(writeCandidate(transcripts));
    expect(status, output).toBe(1);
    expect(output).toContain("::error::module octane-fold.continuous-drag-0 ");
    expect(output).toContain("::error::module octane-fold.anneal-settle-1 ");
    expect(output).toContain(`2 of ${TRANSCRIPTS.length} module transcripts fail the parity gate`);
  });

  it("CHEMDRAFT_ENGINE3D_NO_REUSE has no observable effect in the goldens, so the gate has nothing to check it by", () => {
    // Recorded here so the gap is visible: if a native ever shows the switch, this fails and the gate
    // must learn to check it.
    for (const triple of RELEASE_NATIVES) {
      for (const name of ["structure43", "octane-fold"]) {
        expect(readGolden(triple, `${name}.no-reuse-1`)!.stdout).toBe(readGolden(triple, name)!.stdout);
        expect(goldenStderr(triple, `${name}.no-reuse-1`)).toBe("");
      }
    }
  });

  it("refuses to gate without the module's or a native's diagnostics", async () => {
    const lines = candidate().structure43.map(message => JSON.stringify(message));
    const inputs = gateInputs("structure43");
    await expect(gateModuleTranscript("structure43", lines, { ...inputs, b: moduleBounds.b, be: moduleBounds.be, moduleEngine }))
      .rejects.toThrow("needs the module's diagnostics");
    await expect(gateModuleTranscript("structure43", lines, {
      references: inputs.references, moduleDiagnostics: "", b: moduleBounds.b, be: moduleBounds.be, moduleEngine
    })).rejects.toThrow("needs every release native's diagnostics");
  });
});

