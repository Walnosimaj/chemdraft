// Shared helpers for the Engine 3D headless smokes: the module runner, fixtures and geometry
// measures. New smokes import from here instead of copying its helpers.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { BOUNDS_PATH } from "./engine3d-conformance-lib.mjs";

export const protocolVersion = 2;
export const commitRequestId = "req_commit";

const desktopRequire = createRequire(new URL("../apps/desktop/package.json", import.meta.url));
const OCL = desktopRequire("openchemlib");

export function argValue(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index === -1) return fallback;
  const value = process.argv[index + 1];
  if (!value || value.startsWith("--")) {
    fail(`Missing value for ${name}.`);
  }
  return value;
}

// The 3D engine is the vendored WebAssembly module, run in this process. `--engine module` is still
// accepted; any other engine is refused.
export function resolveEngine() {
  const engine = argValue("--engine", "module");
  if (engine !== "module") {
    fail(`Unknown engine: ${engine}. The only engine is module.`);
  }
  return engine;
}

export function engineLine() {
  return "Engine: module (packages/avogadro3d-adapter/vendor/avogadro3d.wasm)";
}

// Build atoms/bonds/coordinates from a SMILES via OCL 2D layout plus deterministic depth
// jitter, mirroring how the desktop app seeds an interactive 3D session from the drawing.
// The engine adds no hydrogens, and OCL folds a SMILES's [H] atoms back into implicit ones, so
// `explicitHydrogens: true` draws every hydrogen in as an atom of its own (after the heavy atoms):
// OCL places it beside its atom, and it is moved out along that direction to the layout's ordinary
// bond length, as a hydrogen drawn with the bond tool is. Its bond then starts as long as a C-C bond,
// well above the force field's X-H length.
export function createFixtureFromSmiles(inputSmiles, selectedAtomNumber, { explicitHydrogens = false } = {}) {
  const mol = OCL.Molecule.fromSmiles(inputSmiles);
  mol.inventCoordinates();
  if (explicitHydrogens) {
    drawHydrogensIn(mol);
  }
  const atomIds = [];
  const atoms = [];
  const coordinates = [];
  for (let index = 0; index < mol.getAllAtoms(); index += 1) {
    const id = `atom_${index + 1}`;
    atomIds.push(id);
    atoms.push({ id, element: mol.getAtomLabel(index) });
    coordinates.push({
      x: mol.getAtomX(index),
      y: -mol.getAtomY(index),
      z: ((index % 7) - 3) * 0.08
    });
  }

  const bonds = [];
  for (let index = 0; index < mol.getAllBonds(); index += 1) {
    bonds.push({
      id: `bond_${index + 1}`,
      fromAtomId: atomIds[mol.getBondAtom(0, index)],
      toAtomId: atomIds[mol.getBondAtom(1, index)],
      order: bondOrder(mol.getBondOrder(index))
    });
  }

  const selectedAtomIndex = Number.isInteger(selectedAtomNumber)
    ? Math.max(0, Math.min(atomIds.length - 1, selectedAtomNumber - 1))
    : 1;
  const selectedAtomId = atomIds[selectedAtomIndex] ?? atomIds[0];
  const coords3dByAtomId = Object.fromEntries(atomIds.map((atomId, index) => [atomId, coordinates[index]]));

  return {
    molfile: mol.toMolfile(),
    atomIds,
    atoms,
    coords3dByAtomId,
    bonds,
    graphSignature: createGraphSignature({ atoms, bonds }),
    bondSignature: createBondSignature(bonds),
    selectedAtomId
  };
}

// Adds every implicit hydrogen of a laid-out molecule as an atom, each at the layout's ordinary bond
// length (1 in OCL's units) from its atom, in the direction OCL placed it.
function drawHydrogensIn(mol) {
  const heavyAtomCount = mol.getAllAtoms();
  mol.ensureHelperArrays(OCL.Molecule.cHelperNeighbours);
  mol.addImplicitHydrogens();
  for (let bond = 0; bond < mol.getAllBonds(); bond += 1) {
    const [first, second] = [mol.getBondAtom(0, bond), mol.getBondAtom(1, bond)];
    if (first < heavyAtomCount && second < heavyAtomCount) continue;
    const [parent, hydrogen] = first < heavyAtomCount ? [first, second] : [second, first];
    const dx = mol.getAtomX(hydrogen) - mol.getAtomX(parent);
    const dy = mol.getAtomY(hydrogen) - mol.getAtomY(parent);
    const length = Math.hypot(dx, dy);
    if (!(length > 1e-6)) {
      fail(`OCL placed a hydrogen on top of atom ${parent + 1}.`);
    }
    mol.setAtomX(hydrogen, mol.getAtomX(parent) + dx / length);
    mol.setAtomY(hydrogen, mol.getAtomY(parent) + dy / length);
  }
}

// Outward-from-centroid drag target, matching the real-structure smoke's tug direction.
export function outwardDragTarget(fixture, targetScale, targetZ) {
  const start = fixture.coords3dByAtomId[fixture.selectedAtomId];
  const centroid = vectorCentroid(Object.values(fixture.coords3dByAtomId));
  const outward = normalize(subtract(start, centroid));
  return {
    x: start.x + outward.x * targetScale,
    y: start.y + outward.y * targetScale,
    z: start.z + targetZ
  };
}

// Fold drag target: pull the selected atom toward another atom's position. Used to push a
// flexible chain into a strained torsion basin the deterministic settle will not escape.
export function foldDragTarget(fixture, towardAtomNumber, fraction, targetZ) {
  const start = fixture.coords3dByAtomId[fixture.selectedAtomId];
  const towardId = fixture.atomIds[Math.max(0, Math.min(fixture.atomIds.length - 1, towardAtomNumber - 1))];
  const toward = fixture.coords3dByAtomId[towardId];
  return {
    x: start.x + (toward.x - start.x) * fraction,
    y: start.y + (toward.y - start.y) * fraction,
    z: start.z + targetZ
  };
}

// createSession -> beginDrag -> approach frames -> optional held frames at the final target
// -> endDrag -> commit -> dispose.
export function createTranscript(fixture, targetCoord, { approachFrames = 5, holdFrames = 0 } = {}) {
  const sessionId = "engine3d-session-1";
  const input = {
    molfile: fixture.molfile,
    format: "molfile-v2000",
    atomIdByMolfileIndex: fixture.atomIds,
    graphSignature: fixture.graphSignature,
    bondSignature: fixture.bondSignature,
    selectedAtomIds: [fixture.selectedAtomId],
    coords3dByAtomId: fixture.coords3dByAtomId
  };
  const start = fixture.coords3dByAtomId[fixture.selectedAtomId];
  const dragPoints = [];
  for (let index = 1; index <= approachFrames; index += 1) {
    const t = index / approachFrames;
    dragPoints.push({
      x: start.x + (targetCoord.x - start.x) * t,
      y: start.y + (targetCoord.y - start.y) * t,
      z: start.z + (targetCoord.z - start.z) * t
    });
  }
  for (let index = 0; index < holdFrames; index += 1) {
    dragPoints.push({ ...targetCoord });
  }

  return [
    { protocolVersion, type: "createSession", requestId: "req_1", input },
    { protocolVersion, type: "beginDrag", requestId: "req_begin", sessionId, atomId: fixture.selectedAtomId },
    ...dragPoints.map((target, index) => ({
      protocolVersion,
      type: "updateDrag",
      requestId: `req_drag_${index + 1}`,
      sessionId,
      atomId: fixture.selectedAtomId,
      target
    })),
    { protocolVersion, type: "endDrag", requestId: "req_end", sessionId, atomId: fixture.selectedAtomId },
    { protocolVersion, type: "commit", requestId: commitRequestId, sessionId },
    { protocolVersion, type: "dispose", requestId: "req_dispose", sessionId }
  ];
}

// The Engine 3D switches a module session gets. They come from this process's environment, then
// `envOverrides`: a value of undefined DELETES the switch so flags leaking in from the caller's shell
// cannot skew an A/B run, a string is set as given.
async function moduleSwitches(envOverrides) {
  const { AVOGADRO3D_SWITCH_NAMES } = await import("../packages/avogadro3d-adapter/src/index.ts");
  const switches = {};
  for (const name of AVOGADRO3D_SWITCH_NAMES) {
    if (process.env[name] !== undefined) switches[name] = process.env[name];
  }
  for (const [key, value] of Object.entries(envOverrides)) {
    if (value === undefined) {
      delete switches[key];
    } else {
      switches[key] = value;
    }
  }
  return switches;
}

// Run messages through the module's `handle`, with explicit control over the Engine 3D switches
// (moduleSwitches). The adapter is TypeScript, so it is imported here only (run under `--import tsx`).
export async function runModule(messages, envOverrides = {}) {
  const { createNodeAvogadro3dSession } = await import("../packages/avogadro3d-adapter/src/node.ts");
  const switches = await moduleSwitches(envOverrides);

  let stdout = "";
  let stderr = "";
  let code = 0;
  let session;
  try {
    session = await createNodeAvogadro3dSession(switches);
    for (const message of messages) {
      for (const line of session.handle(JSON.stringify(message))) {
        stdout += `${line}\n`;
      }
      stderr += session.takeDiagnostics();
    }
    session.dispose();
  } catch (error) {
    code = 1;
    stderr += `${error?.message ?? error}\n`;
    try {
      session?.dispose();
    } catch {
      // A module that threw may not dispose; the first error is the one to report.
    }
  }

  return { stdout, stderr, code, signal: null };
}

// A live module session, for a smoke whose next request depends on the last answer (a pull aimed from
// where the atoms are now). send() returns the parsed lines that one request printed. Switches as
// for runModule.
export async function openModuleSession(envOverrides = {}) {
  const { createNodeAvogadro3dSession } = await import("../packages/avogadro3d-adapter/src/node.ts");
  const session = await createNodeAvogadro3dSession(await moduleSwitches(envOverrides));
  return {
    send(message) {
      return session.handle(JSON.stringify(message)).map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          fail(`Invalid NDJSON line: ${line}`);
        }
      });
    },
    dispose() {
      session.dispose();
    }
  };
}

// The fixture seeded the way the app seeds a session from a drawing
// (initialEngine3dCoordsFromMolecule2d in apps/desktop/src/engine3dSidecar.ts): centred, scaled so
// the median 2D bond is `bondLength` angstroms, with depth jitter ((index % 7) - 3) * 0.045. The
// engine takes its bond rest lengths from these seed coordinates.
export function appSeededFixture(fixture, bondLength = 1.45) {
  const points = fixture.atomIds.map((atomId) => fixture.coords3dByAtomId[atomId]);
  const centroid = points.reduce((acc, point) => ({
    x: acc.x + point.x / points.length,
    y: acc.y + point.y / points.length
  }), { x: 0, y: 0 });
  const lengths = fixture.bonds
    .map((bond) => {
      const from = fixture.coords3dByAtomId[bond.fromAtomId];
      const to = fixture.coords3dByAtomId[bond.toAtomId];
      return Math.hypot(from.x - to.x, from.y - to.y);
    })
    .filter((length) => Number.isFinite(length) && length > 1e-6)
    .sort((left, right) => left - right);
  const middle = Math.floor(lengths.length / 2);
  const median = lengths.length === 0
    ? 1
    : lengths.length % 2 === 0 ? (lengths[middle - 1] + lengths[middle]) / 2 : lengths[middle];
  const scale = median > 1e-6 ? bondLength / median : 1;
  const coords3dByAtomId = Object.fromEntries(fixture.atomIds.map((atomId, index) => {
    const point = fixture.coords3dByAtomId[atomId];
    return [atomId, {
      x: (point.x - centroid.x) * scale,
      y: (point.y - centroid.y) * scale,
      z: ((index % 7) - 3) * 0.045
    }];
  }));
  return { ...fixture, coords3dByAtomId };
}

// How far the module may sit from a release native: the `module` entry of the conformance bounds.json,
// with b in angstroms per atom and be in kJ/mol. A missing, zero or infinite bound is refused, so the
// module comparisons can never pass by having no bound. The entry's `source` says where the numbers
// came from; its optional `rationale` says why the bound is 2x the natives' spread (top-level b, be).
export function readModuleBounds(path = BOUNDS_PATH) {
  const entry = JSON.parse(readFileSync(path, "utf8")).module;
  for (const key of ["b", "be"]) {
    if (!Number.isFinite(entry?.[key]) || !(entry[key] > 0)) {
      throw new Error(`${path}: module.${key} must be a finite number above 0.`);
    }
  }
  if (typeof entry.source !== "string" || !entry.source.trim()) {
    throw new Error(`${path}: module.source must say where the module bounds came from.`);
  }
  if (entry.rationale !== undefined && (typeof entry.rationale !== "string" || !entry.rationale.trim())) {
    throw new Error(`${path}: module.rationale, when present, must say why the module bounds are what they are.`);
  }
  return { b: entry.b, be: entry.be };
}

export function parseProtocolLines(stdout) {
  return stdout
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        fail(`Invalid NDJSON line: ${line}`);
      }
    });
}

export function commitResponse(messages) {
  const commit = messages.find((message) => message.type === "response" && message.requestId === commitRequestId);
  if (!commit?.ok || !commit.result?.coords3dByAtomId) {
    fail(`Missing successful commit response. Got ${JSON.stringify(commit)}.`);
  }
  return commit;
}

export function coordinateEvents(messages, reason) {
  return messages.filter((message) =>
    message.type === "event" &&
    message.eventType === "coordinatesChanged" &&
    (reason === undefined || message.reason === reason)
  );
}

// Post-initial-relax geometry: the baseline every drift/safety comparison should use. The raw
// embed frame is OCL 2D layout with short bonds and must not be treated as physical geometry.
export function relaxedBaseline(messages) {
  const initialRelax = coordinateEvents(messages, "initial-relax").at(0);
  if (initialRelax?.coords3dByAtomId) {
    return initialRelax.coords3dByAtomId;
  }
  const embed = coordinateEvents(messages, "embed").at(0);
  if (!embed?.coords3dByAtomId) {
    fail("Missing embed coordinates.");
  }
  return embed.coords3dByAtomId;
}

export function annealTrialCount(stderr) {
  const line = stderr
    .split("\n")
    .filter((entry) => entry.includes("[engine3d-timing]") && entry.includes("phase=endDrag-anneal"))
    .at(-1);
  const match = line?.match(/trials=(\d+)/);
  return match ? Number(match[1]) : null;
}

// Net rigid-body drift of the non-dragged atoms between two frames: centroid translation plus
// a rotation proxy (angle between centroid-relative direction vectors per atom). A pure rigid
// rotation about the centroid shows up directly; shape relaxation shows up in maxAtomDrift.
export function bulkDriftStats(atomIds, selectedAtomId, referenceCoords, frameCoords) {
  const bulkIds = atomIds.filter((atomId) => atomId !== selectedAtomId);
  const refCentroid = vectorCentroid(bulkIds.map((atomId) => referenceCoords[atomId]));
  const frameCentroid = vectorCentroid(bulkIds.map((atomId) => frameCoords[atomId]));
  const centroidDrift = distance(refCentroid, frameCentroid);

  let maxAtomDrift = 0;
  let rotationSum = 0;
  let rotationMax = 0;
  let rotationCount = 0;
  for (const atomId of bulkIds) {
    maxAtomDrift = Math.max(maxAtomDrift, distance(referenceCoords[atomId], frameCoords[atomId]));
    const refRadial = subtract(referenceCoords[atomId], refCentroid);
    const frameRadial = subtract(frameCoords[atomId], frameCentroid);
    if (vectorLength(refRadial) < 0.75 || vectorLength(frameRadial) < 0.75) {
      continue; // too close to the centroid for a stable direction
    }
    const angle = vectorAngle(normalize(refRadial), normalize(frameRadial));
    rotationSum += angle;
    rotationMax = Math.max(rotationMax, angle);
    rotationCount += 1;
  }

  return {
    centroidDrift,
    maxAtomDrift,
    meanRotationDeg: rotationCount > 0 ? degrees(rotationSum / rotationCount) : 0,
    maxRotationDeg: degrees(rotationMax)
  };
}

export function meanBulkFrameToFrameMovement(atomIds, selectedAtomId, previousCoords, currentCoords) {
  const bulkIds = atomIds.filter((atomId) => atomId !== selectedAtomId);
  if (bulkIds.length === 0) {
    return 0;
  }
  const total = bulkIds.reduce((sum, atomId) => sum + distance(previousCoords[atomId], currentCoords[atomId]), 0);
  return total / bulkIds.length;
}

export function bondLengthStats(fixture, coords) {
  let max = 0;
  let min = Infinity;
  for (const bond of fixture.bonds) {
    const length = distance(coords[bond.fromAtomId], coords[bond.toAtomId]);
    max = Math.max(max, length);
    min = Math.min(min, length);
  }
  return { max, min };
}

export function minNonbondedDistance(fixture, coords) {
  const bonded = new Set(fixture.bonds.flatMap((bond) => [
    `${bond.fromAtomId}|${bond.toAtomId}`,
    `${bond.toAtomId}|${bond.fromAtomId}`
  ]));
  let min = Infinity;
  for (let i = 0; i < fixture.atomIds.length; i += 1) {
    for (let j = i + 1; j < fixture.atomIds.length; j += 1) {
      const a = fixture.atomIds[i];
      const b = fixture.atomIds[j];
      if (bonded.has(`${a}|${b}`)) continue;
      min = Math.min(min, distance(coords[a], coords[b]));
    }
  }
  return min;
}

export function radiusOfGyration(atomIds, coords) {
  const centroid = vectorCentroid(atomIds.map((atomId) => coords[atomId]));
  const meanSquare = atomIds.reduce((sum, atomId) => {
    const d = distance(coords[atomId], centroid);
    return sum + d * d;
  }, 0) / Math.max(1, atomIds.length);
  return Math.sqrt(meanSquare);
}

export function assertAllCoordinatesFinite(fixture, coords, label) {
  for (const atomId of fixture.atomIds) {
    if (!coords[atomId]) {
      fail(`${label}: missing coordinates for ${atomId}.`);
    }
    if (!isFiniteCoord(coords[atomId])) {
      fail(`${label}: coordinates for ${atomId} are not finite.`);
    }
  }
}

export function vectorCentroid(coords) {
  const finiteCoords = coords.filter(Boolean);
  if (finiteCoords.length === 0) {
    return { x: 0, y: 0, z: 0 };
  }
  const sum = finiteCoords.reduce((acc, coord) => ({
    x: acc.x + coord.x,
    y: acc.y + coord.y,
    z: acc.z + coord.z
  }), { x: 0, y: 0, z: 0 });
  return {
    x: sum.x / finiteCoords.length,
    y: sum.y / finiteCoords.length,
    z: sum.z / finiteCoords.length
  };
}

export function subtract(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function vectorLength(vector) {
  return Math.sqrt(vector.x * vector.x + vector.y * vector.y + vector.z * vector.z);
}

export function normalize(vector) {
  const length = vectorLength(vector);
  if (length < 1e-9) {
    return { x: 1, y: 0, z: 0 };
  }
  return { x: vector.x / length, y: vector.y / length, z: vector.z / length };
}

export function vectorAngle(a, b) {
  const dot = Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z));
  return Math.acos(dot);
}

export function distance(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

export function isFiniteCoord(coord) {
  return Number.isFinite(coord?.x) && Number.isFinite(coord?.y) && Number.isFinite(coord?.z);
}

export function degrees(radiansValue) {
  return radiansValue * 180 / Math.PI;
}

export function formatCoord(coord) {
  return `(${coord.x.toFixed(4)}, ${coord.y.toFixed(4)}, ${coord.z.toFixed(4)})`;
}

function createGraphSignature({ atoms, bonds }) {
  const atomPart = atoms.map((atom) => `${atom.id}:${atom.element}`).join("|");
  return `atoms=${atomPart};bonds=${createBondSignature(bonds)}`;
}

function createBondSignature(bonds) {
  return bonds
    .map((bond) => {
      const [a, b] = [bond.fromAtomId, bond.toAtomId].sort();
      return `${a}-${b}:${bond.order ?? "unknown"}`;
    })
    .sort()
    .join("|");
}

function bondOrder(order) {
  if (order === 2) return "double";
  if (order === 3) return "triple";
  return "single";
}

export function fail(message) {
  console.error(message);
  process.exit(1);
}
