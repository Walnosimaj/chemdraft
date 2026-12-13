import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { interactive3dEnergyLabel } from "../apps/desktop/src/documentWindow/interactive3dWorkspaceModel";
import type { Engine3dWorkspaceSessionState } from "../apps/desktop/src/engine3dSidecar";
import {
  BOUNDS_PATH,
  INPUTS,
  PLATFORMS,
  RELEASE_NATIVES,
  STEREO_PULL_REACH,
  TRANSCRIPTS,
  compareTranscripts,
  goldenPath,
  helperFor,
  inputPath,
  largestDifferences,
  measureBounds,
  readGolden,
  readGoldensByPlatform,
  readInputLines,
  signedVolume,
  stdoutLines,
  stereoInverted,
  stereoLinesWithReach,
  stereoScanFrames
} from "./engine3d-conformance-lib.mjs";
import { readModuleBounds } from "./engine3d-smoke-lib.mjs";

type Message = Record<string, unknown>;
type Coordinate = { x: number; y: number; z: number };

const b = 0.01;
const be = 0.001;
const engine = { name: "avogadro3d-sidecar", version: "protocol-scout", sourceCommit: "abc" };

function forceField(energy: number): Message {
  return { name: "UFF", status: "running", energy, energyUnits: "kJ/mol", avogadroBacked: true };
}

function coords(atom1: Coordinate = { x: 0, y: 0, z: 0 }): Record<string, Coordinate> {
  return { atom_1: atom1, atom_2: { x: 1.5, y: 0.25, z: -0.5 } };
}

/** A small transcript shaped like the helper's: responses, events, an error and a commit. */
function crafted(): Message[] {
  const envelope = { protocolVersion: 2, sessionId: "engine3d-session-1" };
  return [
    { ...envelope, requestId: "req_1", type: "response", ok: true, result: { sessionId: "engine3d-session-1" } },
    { ...envelope, requestId: "req_1.event", type: "event", eventType: "coordinatesChanged", coordinateRevision: 1, reason: "initial-relax", coords3dByAtomId: coords() },
    { ...envelope, requestId: "req_1.event", type: "event", eventType: "energyChanged", energy: 12.5, forceField: forceField(12.5) },
    { ...envelope, requestId: "req_begin.event", type: "event", eventType: "selectionChanged", selectedAtomIds: ["atom_1"] },
    { ...envelope, requestId: "req_bad", type: "response", ok: false, error: "Unknown dragged atom id." },
    {
      ...envelope, requestId: "req_commit", type: "response", ok: true, result: {
        sessionId: "engine3d-session-1", coords3dByAtomId: coords(), coordinateRevision: 2, graphSignature: "g", bondSignature: "b",
        engine, forceField: forceField(12.5), warnings: []
      }
    }
  ];
}

function edited(edit: (messages: Message[]) => void): Message[] {
  const messages = structuredClone(crafted());
  edit(messages);
  return messages;
}

const at = (messages: Message[], line: number) => messages[line - 1] as Record<string, any>;

function session(energy: number): Engine3dWorkspaceSessionState {
  return {
    processSessionId: "conformance", requestSerial: 0, coordinateRevision: 0, closed: false, exited: false,
    selectedAtomIds: [], warnings: [], errors: [],
    forceField: { name: "UFF", status: "running", energy, energyUnits: "kJ/mol" }
  };
}

describe("transcript comparison", () => {
  it("finds no problems in identical transcripts", () => {
    expect(compareTranscripts(crafted(), crafted(), { b, be })).toEqual([]);
  });

  it("accepts an atom moved by exactly b and refuses one moved by b + 0.0001, naming line and atom", () => {
    expect(compareTranscripts(crafted(), edited(m => { at(m, 2).coords3dByAtomId.atom_1.x = b; }), { b, be })).toEqual([]);
    const problems = compareTranscripts(crafted(), edited(m => { at(m, 2).coords3dByAtomId.atom_1.x = b + 0.0001; }), { b, be });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ line: 2, path: "coords3dByAtomId.atom_1" });
    expect(problems[0].message).toContain("line 2");
    expect(problems[0].message).toContain("atom_1");
  });

  it("applies b to the commit result's coordinates too", () => {
    const problems = compareTranscripts(crafted(), edited(m => { at(m, 6).result.coords3dByAtomId.atom_2.z += 0.02; }), { b, be });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ line: 6, path: "result.coords3dByAtomId.atom_2" });
  });

  it("refuses an energy that differs by more than be", () => {
    expect(compareTranscripts(crafted(), edited(m => { at(m, 3).energy = 12.5 + be / 2; }), { b, be })).toEqual([]);
    const problems = compareTranscripts(crafted(), edited(m => { at(m, 3).energy = 12.5 + be * 2; }), { b, be });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ line: 3, path: "energy" });
    const nested = compareTranscripts(crafted(), edited(m => { at(m, 6).result.forceField.energy = 13; }), { b, be });
    expect(nested.map(problem => problem.path)).toEqual(["result.forceField.energy"]);
  });

  it.each([
    ["reason", 2, (m: Message[]) => { at(m, 2).reason = "settle"; }],
    ["requestId", 1, (m: Message[]) => { at(m, 1).requestId = "req_2"; }],
    ["ok", 1, (m: Message[]) => { at(m, 1).ok = false; }],
    ["error", 5, (m: Message[]) => { at(m, 5).error = "Unknown interactive 3D request type."; }],
    ["coordinateRevision", 2, (m: Message[]) => { at(m, 2).coordinateRevision = 2; }],
    ["selectedAtomIds[0]", 4, (m: Message[]) => { at(m, 4).selectedAtomIds = ["atom_2"]; }],
    ["selectedAtomIds", 4, (m: Message[]) => { at(m, 4).selectedAtomIds = []; }]
  ])("refuses a changed %s with one problem naming the field", (path, line, edit) => {
    const problems = compareTranscripts(crafted(), edited(edit), { b, be });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ line, path });
    expect(problems[0].message).toContain(path);
  });

  it("refuses an extra or a missing line", () => {
    const extra = compareTranscripts(crafted(), edited(m => { m.push({ ...m[0] }); }), { b, be });
    expect(extra).toHaveLength(1);
    expect(extra[0]).toMatchObject({ line: 7 });
    expect(extra[0].message).toContain("extra");
    const missing = compareTranscripts(crafted(), edited(m => { m.pop(); }), { b, be });
    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatchObject({ line: 6 });
    expect(missing[0].message).toContain("missing");
  });

  it.each([
    ["forceField.energyUnits", 3, (m: Message[]) => { delete at(m, 3).forceField.energyUnits; }],
    ["forceField.energyUnits", 3, (m: Message[]) => { at(m, 3).forceField.energyUnits = "kcal/mol"; }],
    ["result.coordinateRevision", 6, (m: Message[]) => { at(m, 6).result.coordinateRevision = 3; }],
    ["protocolVersion", 1, (m: Message[]) => { at(m, 1).protocolVersion = 3; }],
    ["result.extra", 1, (m: Message[]) => { at(m, 1).result.extra = true; }],
    ["energy", 3, (m: Message[]) => { delete at(m, 3).energy; }],
    ["result.forceField.energy", 6, (m: Message[]) => { delete at(m, 6).result.forceField.energy; }],
    ["coords3dByAtomId.atom_3", 2, (m: Message[]) => { at(m, 2).coords3dByAtomId.atom_3 = { x: 0, y: 0, z: 0 }; }]
  ])("refuses a shape change at %s with one problem naming its path", (path, line, edit) => {
    const problems = compareTranscripts(crafted(), edited(edit), { b, be });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ line, path });
  });

  it("refuses an energy present on the reference side only, and on the candidate side only", () => {
    const withoutEnergy = edited(m => { delete at(m, 3).energy; });
    expect(compareTranscripts(withoutEnergy, crafted(), { b, be }).map(problem => problem.path)).toEqual(["energy"]);
    expect(compareTranscripts(crafted(), withoutEnergy, { b, be }).map(problem => problem.path)).toEqual(["energy"]);
  });

  it("compares the engine exactly unless an expected engine is given for each side", () => {
    const other = { name: "avogadro3d-wasm", version: "1", sourceCommit: "abc" };
    const candidate = edited(m => { at(m, 6).result.engine = other; });
    expect(compareTranscripts(crafted(), candidate, { b, be }).map(problem => problem.path))
      .toEqual(["result.engine.name", "result.engine.version"]);
    expect(compareTranscripts(crafted(), candidate, { b, be, engine: { reference: engine, candidate: other } })).toEqual([]);
    expect(compareTranscripts(crafted(), crafted(), { b, be, engine: { reference: engine, candidate: other } })
      .map(problem => problem.path)).toEqual(["result.engine"]);
  });

  it("reads stdout text line by line", () => {
    const text = crafted().map(message => `${JSON.stringify(message)}\n`).join("");
    expect(compareTranscripts(text, text, { b, be })).toEqual([]);
    expect(compareTranscripts(text, `${text}not json\n`, { b, be })).toHaveLength(1);
  });

  it("applies the module bounds: just under b and be passes, just over either fails", () => {
    const module = readModuleBounds();
    const step = 1e-6;
    const moved = (distance: number) => edited(m => { at(m, 6).result.coords3dByAtomId.atom_1.x = distance; });
    const heated = (difference: number) => edited(m => { at(m, 3).energy = 12.5 + difference; });
    expect(compareTranscripts(crafted(), moved(module.b - step), module)).toEqual([]);
    expect(compareTranscripts(crafted(), heated(module.be - step), module)).toEqual([]);
    expect(compareTranscripts(crafted(), moved(module.b + step), module).map(problem => problem.path))
      .toEqual(["result.coords3dByAtomId.atom_1"]);
    expect(compareTranscripts(crafted(), heated(module.be + step), module).map(problem => problem.path))
      .toEqual(["energy"]);
  });

  it("formats energies through the app's own label: 3 decimals", () => {
    expect(interactive3dEnergyLabel(session(12.3451))).toBe(interactive3dEnergyLabel(session(12.3454)));
    expect(interactive3dEnergyLabel(session(12.3451))).not.toBe(interactive3dEnergyLabel(session(12.3461)));
  });

  it("names the committed helper for each platform, which is always passed in", () => {
    expect(helperFor("darwin", "arm64")).toBe("aarch64-apple-darwin");
    expect(helperFor("darwin", "x64")).toBe("x86_64-apple-darwin");
    expect(helperFor("win32", "x64")).toBe("x86_64-pc-windows-msvc");
    expect(helperFor("linux", "x64")).toBe("x86_64-unknown-linux-gnu");
    expect(() => helperFor("linux", "arm64")).toThrow("No committed 3D helper for linux/arm64.");
  });

  it("measures the largest per-atom distance and energy difference", () => {
    const candidate = edited(m => {
      at(m, 2).coords3dByAtomId.atom_1.x = 0.003;
      at(m, 6).result.coords3dByAtomId.atom_2.y += 0.004;
      at(m, 3).forceField.energy = 12.5005;
    });
    expect(largestDifferences(crafted(), candidate)).toEqual({ distance: Math.abs(0.25 + 0.004 - 0.25), energy: Math.abs(12.5005 - 12.5) });
    const text = (messages: Message[]) => messages.map(message => `${JSON.stringify(message)}\n`).join("");
    const goldens = {
      "aarch64-apple-darwin": { only: text(crafted()) },
      "x86_64-apple-darwin": { only: text(candidate) },
      "x86_64-pc-windows-msvc": { only: text(crafted()) }
    };
    expect(measureBounds(goldens, { transcripts: ["only"] })).toEqual({
      b: Math.abs(0.25 + 0.004 - 0.25), be: Math.abs(12.5005 - 12.5), natives: [...RELEASE_NATIVES], transcripts: ["only"]
    });
  });
});

const switchesOf = (name: string) => TRANSCRIPTS.find(entry => entry.name === name)?.env;

function typeRuns(input: string): string[] {
  const runs: [string, number][] = [];
  for (const line of readInputLines(input)) {
    const type = (JSON.parse(line) as { type: string }).type;
    const last = runs.at(-1);
    if (last?.[0] === type) last[1] += 1;
    else runs.push([type, 1]);
  }
  return runs.map(([type, count]) => (count > 1 ? `${type}x${count}` : type));
}

describe("transcript inputs", () => {
  it("names 18 transcripts over seven input files with their switches", () => {
    expect(INPUTS).toEqual(["structure43", "hold200", "octane-fold", "handshake", "reseed", "refusals", "stereo"]);
    expect(TRANSCRIPTS.map(entry => [entry.name, entry.input])).toEqual([
      ["structure43", "structure43"], ["structure43.continuous-drag-0", "structure43"], ["structure43.anneal-settle-1", "structure43"],
      ["structure43.no-reuse-1", "structure43"], ["structure43.timing-1", "structure43"],
      ["hold200.continuous", "hold200"], ["hold200.deterministic", "hold200"],
      ["octane-fold", "octane-fold"], ["octane-fold.continuous-drag-0", "octane-fold"], ["octane-fold.anneal-settle-1", "octane-fold"],
      ["octane-fold.no-reuse-1", "octane-fold"], ["octane-fold.timing-1", "octane-fold"],
      ["octane-anneal-off", "octane-fold"], ["octane-anneal-on", "octane-fold"],
      ["handshake", "handshake"], ["reseed", "reseed"], ["refusals", "refusals"], ["stereo", "stereo"]
    ]);
    for (const base of ["structure43", "octane-fold"]) {
      expect(switchesOf(base)).toEqual({});
      expect(switchesOf(`${base}.continuous-drag-0`)).toEqual({ CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG: "0" });
      expect(switchesOf(`${base}.anneal-settle-1`)).toEqual({ CHEMDRAFT_ENGINE3D_ANNEAL_SETTLE: "1" });
      expect(switchesOf(`${base}.no-reuse-1`)).toEqual({ CHEMDRAFT_ENGINE3D_NO_REUSE: "1" });
      expect(switchesOf(`${base}.timing-1`)).toEqual({ CHEMDRAFT_ENGINE3D_TIMING: "1" });
    }
    expect(switchesOf("hold200.continuous")).toEqual({ CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG: "1" });
    expect(switchesOf("hold200.deterministic")).toEqual({ CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG: "0" });
    expect(switchesOf("octane-anneal-off")).toEqual({ CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG: "0", CHEMDRAFT_ENGINE3D_TIMING: "1" });
    expect(switchesOf("octane-anneal-on")).toEqual({
      CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG: "0", CHEMDRAFT_ENGINE3D_TIMING: "1", CHEMDRAFT_ENGINE3D_ANNEAL_SETTLE: "1"
    });
    for (const name of ["handshake", "reseed", "refusals", "stereo"]) expect(switchesOf(name)).toEqual({});
  });

  it("has an input file for every transcript, each line a protocol-version-2 request", () => {
    for (const { input } of TRANSCRIPTS) expect(existsSync(inputPath(input)), input).toBe(true);
    for (const input of INPUTS) {
      const text = readFileSync(inputPath(input), "utf8");
      expect(text.endsWith("\n"), input).toBe(true);
      for (const line of readInputLines(input)) expect((JSON.parse(line) as { protocolVersion: number }).protocolVersion, input).toBe(2);
    }
  });

  it("sends the request types each input is for", () => {
    const drag = ["createSession", "beginDrag", "updateDragx5", "endDrag", "commit", "dispose"];
    expect(typeRuns("structure43")).toEqual(drag);
    expect(typeRuns("octane-fold")).toEqual(drag);
    expect(typeRuns("hold200")).toEqual(["createSession", "beginDrag", "updateDragx205", "endDrag", "commit", "dispose"]);
    expect(typeRuns("handshake")).toEqual(["createSession", "ping", "commit", "dispose"]);
    expect(typeRuns("reseed")).toEqual([
      "createSession", "beginDrag", "updateDragx3", "createSession", "beginDrag", "updateDrag", "endDrag", "commit", "dispose"
    ]);
    expect(typeRuns("refusals")).toEqual([
      "createSession", "beginDrag", "updateDrag", "endDrag", "updateDrag", "createSession", "teleport", "createSession", "dispose"
    ]);
    expect(typeRuns("stereo")).toEqual([
      "createSession", "beginDrag", "updateDragx8", "endDrag", "createSession", "beginDrag", "updateDrag", "endDrag", "commit", "dispose"
    ]);
  });

  it("reseeds the same session with the same input and the structure's fourth target", () => {
    const structure = readInputLines("structure43").map(line => JSON.parse(line));
    const reseed = readInputLines("reseed").map(line => JSON.parse(line));
    expect(reseed.slice(0, 5)).toEqual(structure.slice(0, 5));
    expect(reseed[5]).toMatchObject({ type: "createSession", requestId: "req_reseed", sessionId: "engine3d-session-1" });
    expect(reseed[5].input).toEqual(structure[0].input);
    expect(reseed.slice(6, 9).map((request: { requestId: string }) => request.requestId)).toEqual(["req_begin_2", "req_drag_reseed", "req_end_2"]);
    expect(reseed[7].target).toEqual(structure[5].target);
  });

  it("refuses unknown atoms, a request without a session, V3000, an unknown type and an unknown element", () => {
    const refusals = readInputLines("refusals").map(line => JSON.parse(line));
    expect(readInputLines("refusals")[0]).toBe(readInputLines("handshake")[0]);
    expect(refusals.slice(1, 4).map((request: { atomId: string }) => request.atomId)).toEqual(["missing", "missing", "missing"]);
    expect(refusals[4]).not.toHaveProperty("sessionId");
    expect(refusals[5].input.format).toBe("molfile-v3000");
    expect(refusals[6].type).toBe("teleport");
    const oxygenLine = "    2.0300    1.3500    0.1000 O   0  0  0  0  0  0  0  0  0  0  0  0";
    const unknownLine = "    2.0300    1.3500    0.1000 Xx  0  0  0  0  0  0  0  0  0  0  0  0";
    expect(refusals[7].input.molfile).toBe(refusals[0].input.molfile.replace(oxygenLine, unknownLine));
    expect(refusals[7].input.molfile).not.toBe(refusals[0].input.molfile);
  });

  it("pulls the stereo input's oxygen in exactly 8 frames, then once after its reseed", () => {
    const stereo = readInputLines("stereo").map(line => JSON.parse(line) as { type: string; requestId: string; atomId?: string });
    const firstEnd = stereo.findIndex(request => request.type === "endDrag");
    expect(stereo.slice(0, firstEnd).filter(request => request.type === "updateDrag")).toHaveLength(8);
    const reseed = stereo.findIndex((request, index) => index > 0 && request.type === "createSession");
    expect(stereo[reseed].requestId).toBe("req_reseed");
    expect(stereo.slice(reseed).filter(request => request.type === "updateDrag")).toHaveLength(1);
    expect(new Set(stereo.filter(request => request.atomId).map(request => request.atomId))).toEqual(new Set(["atom_3"]));
  });

  it("decides a stereocenter is inverted from the sign of its neighbors' signed volume", () => {
    // A hand-made tetrahedron: c at the origin, three neighbors, and the same with n3 reflected through the n1-n2 plane.
    const tetrahedron = {
      c: { x: 0, y: 0, z: 0 }, n1: { x: 1, y: 1, z: 1 }, n2: { x: 1, y: -1, z: -1 }, n3: { x: -1, y: 1, z: -1 }
    };
    const mirrored = { ...tetrahedron, n3: { x: -1, y: -1, z: 1 } };
    const turned = { c: { x: 5, y: 0, z: 0 }, n1: { x: 6, y: -1, z: -1 }, n2: { x: 6, y: 1, z: 1 }, n3: { x: 4, y: -1, z: 1 } };
    const flat = { ...tetrahedron, n3: { x: 2, y: 0, z: 0 } };
    const neighbors = ["n1", "n2", "n3"];
    expect(signedVolume(tetrahedron.c, [tetrahedron.n1, tetrahedron.n2, tetrahedron.n3])).toBe(4);
    expect(signedVolume(mirrored.c, [mirrored.n1, mirrored.n2, mirrored.n3])).toBe(-4);
    expect(signedVolume(turned.c, [turned.n1, turned.n2, turned.n3])).toBe(4);
    expect(stereoInverted(tetrahedron, tetrahedron, "c", neighbors)).toBe(false);
    expect(stereoInverted(tetrahedron, mirrored, "c", neighbors)).toBe(true);
    expect(stereoInverted(mirrored, tetrahedron, "c", neighbors)).toBe(true);
    // Moved and rotated 180 degrees about x is the same handedness, so not inverted.
    expect(stereoInverted(tetrahedron, turned, "c", neighbors)).toBe(false);
    // A flat center has no handedness yet.
    expect(signedVolume(flat.c, [flat.n1, flat.n2, flat.n3])).toBe(0);
    expect(stereoInverted(tetrahedron, flat, "c", neighbors)).toBe(false);
    // Near planar: a tiny opposite-sign volume (unit-normalized |volume| below 0.06) is flat, not inverted.
    const nearPlanar = { ...tetrahedron, n3: { x: -1, y: 1, z: 1.05 } };
    expect(Math.sign(signedVolume(nearPlanar.c, [nearPlanar.n1, nearPlanar.n2, nearPlanar.n3]))).toBe(-1);
    expect(stereoInverted(tetrahedron, nearPlanar, "c", neighbors)).toBe(false);
    expect(stereoInverted(nearPlanar, tetrahedron, "c", neighbors)).toBe(false);
    // The same near-planar center against a clearly handed reference stays not inverted; a clear mirror is.
    expect(stereoInverted(tetrahedron, { ...tetrahedron, n3: { x: -3, y: -3, z: 3 } }, "c", neighbors)).toBe(true);
    expect(() => stereoInverted(tetrahedron, { c: tetrahedron.c }, "c", neighbors)).toThrow(/No coordinates for n1, n2, n3/);
  });

  it("rebuilds the committed stereo pull at its own reach, and lengthens only the first pull's targets", () => {
    const committed = readInputLines("stereo");
    const same = stereoLinesWithReach(committed, STEREO_PULL_REACH);
    expect(same.lines).toEqual(committed);
    expect(same).toMatchObject({ centerId: "atom_2", neighborIds: ["atom_1", "atom_3", "atom_4"], oxygenId: "atom_3" });
    const longer = stereoLinesWithReach(committed, 2 * STEREO_PULL_REACH).lines;
    const changed = longer.flatMap((line, index) => (line === committed[index] ? [] : [JSON.parse(committed[index]).requestId]));
    expect(changed).toEqual(Array.from({ length: 8 }, (_, index) => `req_drag_${index + 1}`));
    const target = (lines: string[], index: number) => JSON.parse(lines[index]).target as Coordinate;
    const seed = JSON.parse(committed[0]).input.coords3dByAtomId.atom_3 as Coordinate;
    const last = committed.findIndex(line => JSON.parse(line).requestId === "req_drag_8");
    for (const axis of ["x", "y", "z"] as const) {
      expect(target(longer, last)[axis] - seed[axis]).toBeCloseTo(2 * (target(committed, last)[axis] - seed[axis]), 12);
    }
  });

  it("judges each drag frame of a stereo pull against frame 0 from the helper's JSON lines", () => {
    const frame = (requestId: string, reason: string, n3: Coordinate) => JSON.stringify({
      requestId, type: "event", eventType: "coordinatesChanged", reason,
      coords3dByAtomId: { c: { x: 0, y: 0, z: 0 }, n1: { x: 1, y: 1, z: 1 }, n2: { x: 1, y: -1, z: -1 }, n3 }
    });
    const up = { x: -1, y: 1, z: -1 };
    const down = { x: -1, y: -1, z: 1 };
    const stdout = [
      JSON.stringify({ requestId: "req_1", type: "response", ok: true }),
      JSON.stringify({ type: "event", eventType: "ready" }),
      frame("req_1.event", "embed", up), frame("req_drag_1.event", "drag", up), frame("req_drag_2.event", "drag", down),
      frame("req_end.event", "settle", up), JSON.stringify({ requestId: "req_reseed", type: "response", ok: true }),
      frame("req_drag_reseed.event", "drag", down)
    ].map(line => `${line}\n`).join("");
    const judged = stereoScanFrames(stdout, "c", ["n1", "n2", "n3"]);
    expect(judged.frames.map(({ frame: index, inverted }) => [index, inverted])).toEqual([[0, false], [1, false], [2, true]]);
    expect(judged.frames[0]).toMatchObject({ requestId: "req_1.event", reason: "embed" });
    expect(judged.firstInvertedFrame).toBe(2);
    expect(judged.settle).toMatchObject({ requestId: "req_end.event", inverted: false });
  });
});

type StereoInput = { input: { molfile: string; atomIdByMolfileIndex: string[] } };

function framesOf(stdout: string) {
  return stdoutLines(stdout).map(line => JSON.parse(line) as Message & { coords3dByAtomId?: Record<string, Coordinate> })
    .filter(message => message.type === "event" && (message.eventType === "ready" || message.eventType === "coordinatesChanged") && message.coords3dByAtomId);
}

describe("native goldens", () => {
  const goldens = readGoldensByPlatform();

  it("has a golden for every transcript on each of the four platforms, headed with transcript, platform and switches", () => {
    for (const triple of PLATFORMS) {
      for (const entry of TRANSCRIPTS) {
        expect(existsSync(goldenPath(triple, entry.name)), `${triple}/${entry.name}`).toBe(true);
        const { header } = readGolden(triple, entry.name)!;
        expect(header, `${triple}/${entry.name}`).toMatchObject({ transcript: entry.name, platform: triple, env: entry.env, exitCode: 0 });
      }
    }
  });

  it("the three release natives agree exactly on every exact field of every line", () => {
    const problems: string[] = [];
    for (const { name } of TRANSCRIPTS) {
      for (let i = 0; i < RELEASE_NATIVES.length; i += 1) {
        for (let j = i + 1; j < RELEASE_NATIVES.length; j += 1) {
          const [left, right] = [RELEASE_NATIVES[i], RELEASE_NATIVES[j]];
          for (const problem of compareTranscripts(goldens[left][name], goldens[right][name], { b: Infinity, be: Infinity })) {
            problems.push(`${name}: ${left} vs ${right}: ${problem.message}`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("B and Be recomputed from the goldens equal bounds.json exactly", () => {
    const bounds = JSON.parse(readFileSync(BOUNDS_PATH, "utf8"));
    const measured = measureBounds(goldens);
    expect(measured.b).toBe(bounds.b);
    expect(measured.be).toBe(bounds.be);
    expect(bounds.natives).toEqual([...RELEASE_NATIVES]);
    expect(bounds.transcripts).toEqual(TRANSCRIPTS.map(entry => entry.name));
    console.log(`B = ${measured.b}, Be = ${measured.be}`);
    // The module entry is set by hand: finite, sourced, and no tighter than the natives' own spread.
    const module = readModuleBounds();
    expect(module.b).toBeGreaterThanOrEqual(bounds.b);
    expect(module.be).toBeGreaterThanOrEqual(bounds.be);
  });

  it("timing writes stderr only: the timing-1 variants print the same stdout as their defaults", () => {
    for (const triple of PLATFORMS) {
      expect(goldens[triple]["structure43.timing-1"], triple).toBe(goldens[triple].structure43);
      expect(goldens[triple]["octane-fold.timing-1"], triple).toBe(goldens[triple]["octane-fold"]);
    }
  });

  it("reports how far the x86_64 Linux helper is from each release native (not part of B)", () => {
    const linux = "x86_64-unknown-linux-gnu";
    for (const native of RELEASE_NATIVES) {
      let largest = { distance: 0, energy: 0 };
      for (const { name } of TRANSCRIPTS) {
        const pair = largestDifferences(goldens[native][name], goldens[linux][name]);
        largest = { distance: Math.max(largest.distance, pair.distance), energy: Math.max(largest.energy, pair.energy) };
      }
      console.log(`${linux} vs ${native}: largest distance ${largest.distance}, energy difference ${largest.energy}`);
      expect(Number.isFinite(largest.distance) && Number.isFinite(largest.energy)).toBe(true);
    }
  });

  it("the refusals golden holds unknown-atom errors and an unsupported-element session without energy", () => {
    for (const triple of PLATFORMS) {
      const messages = stdoutLines(goldens[triple].refusals).map(line => JSON.parse(line) as Record<string, any>);
      const response = (requestId: string) => messages.find(message => message.type === "response" && message.requestId === requestId);
      for (const requestId of ["refuse-begin-missing", "refuse-update-missing", "refuse-end-missing"]) {
        expect(response(requestId), `${triple} ${requestId}`).toMatchObject({ ok: false, error: "Unknown dragged atom id." });
      }
      expect(response("refuse-no-session")).toMatchObject({ ok: false, error: "Interactive 3D request is missing sessionId." });
      expect(response("refuse-v3000")).toMatchObject({ ok: false, error: "Interactive 3D sidecar supports molfile-v2000 only; molfile-v3000 is not parsed." });
      expect(response("refuse-teleport")).toMatchObject({ ok: false, error: "Unknown interactive 3D request type." });
      const reports = messages.filter(message => message.requestId === "refuse-unsupported-element.event" && message.forceField);
      expect(reports.length, triple).toBeGreaterThan(0);
      for (const report of reports) {
        expect(report.forceField.status).toBe("unsupported-element");
        expect(report.forceField).not.toHaveProperty("energy");
        expect(report.forceField).not.toHaveProperty("energyUnits");
      }
    }
  });

  it("each release native's stereo golden fails the app's stereo check at the same first frame", async () => {
    const { createPhase4Document, getSelectedMolecule, insertNativeMolfileMolecule } = await import("../apps/desktop/src/documentWorkflow");
    const { engine3dCoordsInAtomOrder } = await import("../apps/desktop/src/engine3dSidecar");
    const { Spin3dStereoReference } = await import("../apps/desktop/src/interaction/spin3dStereo");
    const { ensureRdkit, resetRdkitForTesting } = await import("../packages/rdkit-adapter/src/index");
    const { installRealRdkitModuleLoader } = await import("../packages/rdkit-adapter/src/testing");
    installRealRdkitModuleLoader();
    try {
      const { input } = JSON.parse(readInputLines("stereo")[0]) as StereoInput;
      const document = insertNativeMolfileMolecule(createPhase4Document(), { x: 300, y: 300 }, input.molfile, "molfile-v2000");
      const molecule = getSelectedMolecule(document)!;
      expect(molecule.atoms).toHaveLength(input.atomIdByMolfileIndex.length);
      const stereo = new Spin3dStereoReference(await ensureRdkit(), molecule);
      const firstRejected: Record<string, string | undefined> = {};
      for (const triple of RELEASE_NATIVES) {
        const frames = framesOf(goldens[triple].stereo);
        const drags = frames.filter(frame => frame.reason === "drag" && /^req_drag_\d+\.event$/.test(String(frame.requestId)));
        console.log(`${triple}: stereo pull ran ${drags.length} drag frames of ${frames.length} frames`);
        const rejected = frames.filter(frame => {
          // A frame whose coordinates do not map counts as rejected, as MainWindow.tsx does.
          const ordered = engine3dCoordsInAtomOrder(input.atomIdByMolfileIndex, frame.coords3dByAtomId!);
          return ordered ? stereo.checkGeometry(ordered, true) !== undefined : true;
        });
        expect(rejected.length, `${triple} rejects no stereo frame`).toBeGreaterThan(0);
        firstRejected[triple] = String(rejected[0].requestId);
      }
      console.log(`Rejection checkpoint: ${JSON.stringify(firstRejected)}`);
      expect(new Set(Object.values(firstRejected)).size).toBe(1);
    } finally {
      resetRdkitForTesting();
    }
  }, 120_000);
});
