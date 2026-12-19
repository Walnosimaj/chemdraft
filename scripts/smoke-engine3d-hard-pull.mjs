#!/usr/bin/env node
// Headless regression for a hard pull in Interactive 3D: after an atom is pulled far out and let go,
// the molecule must relax back to its own shape, and a pull that folds the molecule must stay refused.
//
// The engine's geometry guard refuses an optimizer step that looks unsafe (geometryChangeIsUnsafe in
// packages/avogadro3d-adapter/vendor/src/engine3d_session.cpp). A hard pull of a small molecule leaves
// its bonds stretched, and the relaxation that brings them back shrinks the molecule faster than the
// guard's collapse check allowed when it measured against the stretched shape. Every settle step was
// then refused, the molecule stayed stretched (a C-C or C-O bond about 1.6x its drawn length after
// flattening), and the next gentle pull started from that stretched shape and was refused too.
//
// Each molecule is seeded as the app seeds a drawing (median bond 1.45 A); the engine adds no
// hydrogens, so a molecule has them only when they are drawn in. Both drag modes run: continuous (the
// default) and deterministic (CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG=0), with every other Engine 3D switch
// deleted from the environment.
//
// Recovery cases. For each atom, in a fresh session: a hard pull (--hard-pull A outward from the
// centroid over 6 frames, then endDrag), then a gentle pull of the next atom. Then one session pulls
// every atom hard in turn and finishes with a gentle pull. Asserted:
//   (a) a hard pull's settle is not refused (its forceField status is not "guarded");
//   (b) after every settle each bond is within 10% of its length in the session's relaxed shape
//       (initial-relax), with every coordinate finite;
//   (c) no step of a gentle pull that follows hard pulls is refused, drag frames and settle alike;
//   (d) the commit keeps the atom ids, the graph signature (elements, bonds) and the bond signature
//       (bond orders) the session was opened with;
//   (e) where the engine anchors atoms (a molecule over 12 atoms: those more than 5 bonds from the
//       pulled one, localDragMobileAtoms), the anchored atoms keep their shape through the pull: no
//       distance between two of them changes by more than 0.001 A (the engine still turns and moves
//       the whole molecule to undo drift, so their positions are compared up to that).
// The molecules:
//   - ethanol, heavy atoms only, as the app sends a skeletal drawing: the case that was refused;
//   - ethanol and ethylamine with every hydrogen drawn in: each X-H bond seeds at about 1.45 A, the
//     ordinary bond length, where the force field puts it near 1.0-1.1 A, so a recovery must not be
//     refused for bringing a bond back to its natural length well under its seed length;
//   - tridecan-1-ol, 14 heavy atoms: most pulls anchor the far end of the chain (e), and at least one
//     must, so the case cannot quietly stop covering it.
//
// Direction sweep. Whether a molecule recovers depends on which way the atom is pulled: pulled one
// way, the two atoms bonded to ethanol's middle carbon trail behind it and the drag frames press them
// together. Every settle step was then refused, and the middle carbon was left under the O label. The
// outward pulls above missed that. So for ethanol, heavy atoms only and with every hydrogen drawn in,
// each heavy atom is pulled in a fresh session --hard-pull A along each of the 26 directions of a cube
// (6 faces, 12 edges, 8 corners, normalized; in the engine's frame, with no added depth) over 6 frames,
// released, and followed by a gentle pull of the next atom, in both drag modes. Asserted: (a)-(d) as
// for the recovery cases, and
//   (i) after the settle, no two heavy atoms bonded to the same atom are closer than their fold floor
//       (their distance before the pull less 0.5 A, as in (h)): the angles the drag frames closed are
//       open again. Pairs further apart in the graph are not held to it, since turning about a bond
//       may bring them closer than that (butane's end carbons are 3.84 A apart anti, 3.1 A gauche).
// A pull that fails is printed with its direction, the steps the guard refused and why, and the
// closest pair of heavy atoms that share no bond: before the pull, after the last drag frame and after
// the settle.
//
// Refusal case. Propyne, a hard pull of its middle carbon in each drag mode: the drag frames fold the
// molecule (the end carbons come together), and the settle's steps would fold it further or swing the
// end carbons through each other. Asserted:
//   (f) the settle is refused, with the guard's collapse reason ("...collapsed...");
//   (g) every coordinate stays finite, in every drag frame, the settle and the commit;
//   (h) the settle does not fold the molecule further. The fold floor of two atoms that share no bond
//       (here the end carbons) is their distance before the pull less 0.5 A, the margin the engine's
//       recovery allows (kRecoveryNonbondedMarginAngstroms). After the settle the pair is no closer
//       than that floor, or, where the drag frames already brought it below the floor, no closer than
//       the last drag frame left it. The drag frames themselves are not held to the floor: the guard
//       accepted them before any recovery existed, and with a 4 A pull they bring propyne's end
//       carbons from 2.67 A to 1.5-1.6 A.
//
// It prints every refused step with the guard's reason, then every failed assertion, and exits 1 if
// any failed. --smiles runs that one molecule as a recovery case and through the direction sweep
// instead of the lists (--explicit-hydrogens draws its hydrogens in).
import {
  argValue,
  resolveEngine,
  engineLine,
  createFixtureFromSmiles,
  appSeededFixture,
  openModuleSession,
  protocolVersion,
  vectorCentroid,
  normalize,
  subtract,
  distance,
  isFiniteCoord,
  fail
} from "./engine3d-smoke-lib.mjs";

resolveEngine();
console.log(engineLine());
const customSmiles = argValue("--smiles", null);
const hardPull = Number(argValue("--hard-pull", "4"));
const gentlePull = Number(argValue("--gentle-pull", "0.3"));
const hardFrames = 6;
const gentleFrames = 3;
const bondTolerance = 0.1;
const anchoredTolerance = 0.001;
const foldMargin = 0.5;
const foldTolerance = 1e-4;
const sessionId = "engine3d-session-1";
if (!(hardPull > 0) || !(gentlePull > 0)) {
  fail("--hard-pull and --gentle-pull must be positive distances in angstroms.");
}

const recoveryCases = customSmiles
  ? [{ label: customSmiles, smiles: customSmiles, explicitHydrogens: process.argv.includes("--explicit-hydrogens") }]
  : [
      { label: "ethanol", smiles: "CCO", explicitHydrogens: false },
      { label: "ethanol, hydrogens drawn in", smiles: "CCO", explicitHydrogens: true },
      { label: "ethylamine, hydrogens drawn in", smiles: "CCN", explicitHydrogens: true },
      { label: "tridecan-1-ol", smiles: "CCCCCCCCCCCCCO", explicitHydrogens: false, requireAnchoredShell: true }
    ];
const sweepCases = customSmiles
  ? recoveryCases
  : [
      { label: "ethanol", smiles: "CCO", explicitHydrogens: false },
      { label: "ethanol, hydrogens drawn in", smiles: "CCO", explicitHydrogens: true }
    ];
const sweepDirections = cubeDirections();
const refusalCases = customSmiles
  ? []
  : [{ label: "propyne, middle carbon", smiles: "C#CC", atomNumber: 2 }];

// Every Engine 3D switch is deleted first (undefined), so none leaks in from the caller's shell
// (moduleSwitches in engine3d-smoke-lib.mjs); then the drag mode is set.
const noSwitches = {
  CHEMDRAFT_ENGINE3D_TIMING: undefined,
  CHEMDRAFT_ENGINE3D_ANNEAL_SETTLE: undefined,
  CHEMDRAFT_ENGINE3D_NO_REUSE: undefined,
  CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG: undefined
};
const modes = [
  { label: "continuous", env: { ...noSwitches, CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG: "1" } },
  { label: "deterministic", env: { ...noSwitches, CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG: "0" } }
];

const failures = [];
for (const recoveryCase of recoveryCases) {
  const molecule = createMolecule(recoveryCase);
  let anchoredPulls = 0;
  for (const mode of modes) {
    for (const atomId of molecule.fixture.atomIds) {
      anchoredPulls += await runScenario(molecule, mode, `hard pull ${molecule.atomLabel(atomId)}`, [
        { atomId, distance: hardPull, kind: "hard" },
        { atomId: molecule.nextAtomId(atomId), distance: gentlePull, kind: "gentle" }
      ]);
    }
    anchoredPulls += await runScenario(molecule, mode, "hard pulls of every atom in turn", [
      ...molecule.fixture.atomIds.map((atomId) => ({ atomId, distance: hardPull, kind: "hard" })),
      { atomId: molecule.fixture.atomIds[0], distance: gentlePull, kind: "gentle" }
    ]);
  }
  if (recoveryCase.requireAnchoredShell && anchoredPulls === 0) {
    failures.push(`${molecule.label}: (e) no hard pull anchored any atoms, so the anchored-shell path was not covered.`);
  }
}
let sweepPulls = 0;
const failedSweepPulls = [];
for (const sweepCase of sweepCases) {
  const molecule = createMolecule(sweepCase);
  for (const mode of modes) {
    for (const atomId of molecule.heavyAtomIds) {
      const failed = [];
      for (const direction of sweepDirections) {
        sweepPulls += 1;
        if (!(await runSweepPull(molecule, mode, atomId, direction))) {
          failed.push(direction.label);
        }
      }
      failedSweepPulls.push(...failed.map((label) => `[${mode.label}] ${molecule.label} ${molecule.atomLabel(atomId)} ${label}`));
      console.log(
        `\n[${mode.label}] ${molecule.label}: direction sweep of ${molecule.atomLabel(atomId)}: ` +
        `${sweepDirections.length - failed.length} of ${sweepDirections.length} directions relax` +
        (failed.length > 0 ? `; failed ${failed.join(" ")}` : "")
      );
    }
  }
}
if (failedSweepPulls.length > 0) {
  console.log(`\nDirection sweep: ${failedSweepPulls.length} of ${sweepPulls} pulls failed:`);
  for (const pull of failedSweepPulls) {
    console.log(`  ${pull}`);
  }
}
for (const refusalCase of refusalCases) {
  const molecule = createMolecule(refusalCase);
  const atomId = molecule.fixture.atomIds[refusalCase.atomNumber - 1];
  for (const mode of modes) {
    await runRefusalScenario(molecule, mode, atomId);
  }
}

if (failures.length > 0) {
  console.error(`\nEngine 3D hard-pull smoke FAILED: ${failures.length} problem(s).`);
  for (const failure of failures) {
    console.error(`  - ${failure}`);
  }
  process.exit(1);
}
console.log(
  `\nEngine 3D hard-pull smoke passed: hard pulls of ${hardPull} A of ` +
  `${recoveryCases.map((recoveryCase) => recoveryCase.label).join("; ")} relax to within ${bondTolerance * 100}% ` +
  "of the relaxed bond lengths in both drag modes, the gentle pulls after them are not refused, and anchored " +
  "atoms keep their shape; " +
  `all ${sweepPulls} pulls of the direction sweep (${sweepCases.map((sweepCase) => sweepCase.label).join("; ")}, ` +
  `every heavy atom, ${sweepDirections.length} directions) relax with no fold left` +
  (refusalCases.length > 0
    ? `; the pull of ${refusalCases.map((refusalCase) => refusalCase.label).join("; ")} stays refused as a collapse, ` +
      "with finite coordinates and no further fold."
    : ".")
);

function createMolecule({ label, smiles, explicitHydrogens }) {
  const fixture = appSeededFixture(createFixtureFromSmiles(smiles, 1, { explicitHydrogens }));
  if (fixture.atomIds.length < 2 || fixture.bonds.length < 1) {
    fail(`${label} (${smiles}) needs at least two atoms and a bond.`);
  }
  const elementById = Object.fromEntries(fixture.atoms.map((atom) => [atom.id, atom.element]));
  const number = (atomId) => atomId.replace("atom_", "");
  return {
    label: `${label} (${fixture.atomIds.length} atoms)`,
    fixture,
    heavyAtomIds: fixture.atomIds.filter((atomId) => !isHydrogen(elementById[atomId])),
    isHeavy: (atomId) => !isHydrogen(elementById[atomId]),
    atomLabel: (atomId) => `${atomId} (${elementById[atomId]})`,
    bondLabel: (bond) => `${elementById[bond.fromAtomId]}${number(bond.fromAtomId)}-${elementById[bond.toAtomId]}${number(bond.toAtomId)}`,
    nextAtomId: (atomId) => fixture.atomIds[(fixture.atomIds.indexOf(atomId) + 1) % fixture.atomIds.length],
    graphDistances: (atomId) => graphDistances(fixture, atomId)
  };
}

// Opens a session on the molecule and returns its relaxed (initial-relax) coordinates, or null after
// recording a failure.
function createSession(session, molecule, label) {
  const { fixture } = molecule;
  const created = session.send({
    protocolVersion,
    type: "createSession",
    requestId: "req_create",
    input: {
      molfile: fixture.molfile,
      format: "molfile-v2000",
      atomIdByMolfileIndex: fixture.atomIds,
      graphSignature: fixture.graphSignature,
      bondSignature: fixture.bondSignature,
      selectedAtomIds: [fixture.selectedAtomId],
      coords3dByAtomId: fixture.coords3dByAtomId
    }
  });
  const relaxed = created.find((message) => message.eventType === "coordinatesChanged" && message.reason === "initial-relax");
  if (!relaxed) {
    failures.push(`${label}: createSession sent no initial-relax coordinates.`);
    return null;
  }
  return relaxed.coords3dByAtomId;
}

// Returns how many of the hard pulls anchored atoms (assertion e).
async function runScenario(molecule, mode, title, pulls) {
  const label = `[${mode.label}] ${molecule.label}: ${title}`;
  console.log(`\n${label}`);
  const { fixture } = molecule;
  const session = await openModuleSession(mode.env);
  let anchoredPulls = 0;
  try {
    const relaxedCoords = createSession(session, molecule, label);
    if (!relaxedCoords) return anchoredPulls;
    const relaxedLengths = fixture.bonds.map((bond) => distance(
      relaxedCoords[bond.fromAtomId],
      relaxedCoords[bond.toAtomId]
    ));
    let current = relaxedCoords;
    let hardPullsSoFar = 0;

    for (const [pullIndex, pull] of pulls.entries()) {
      const pullLabel = `${label}, pull ${pullIndex + 1} (${pull.kind} ${pull.distance} A of ${molecule.atomLabel(pull.atomId)})`;
      const steps = performPull(session, molecule, pull, current, pullIndex);
      const refused = steps.filter((step) => step.status === "guarded");
      console.log(`  ${pull.kind} pull ${pull.distance} A of ${molecule.atomLabel(pull.atomId)}: ` +
        steps.map((step) => `${step.name} ${step.status}`).join(", "));
      for (const step of refused) {
        console.log(`    refused ${step.name}: ${step.warning}`);
      }

      const commit = session.send({ protocolVersion, type: "commit", requestId: `req_commit_${pullIndex + 1}`, sessionId })
        .find((message) => message.type === "response");
      if (!commit?.ok || !commit.result?.coords3dByAtomId) {
        failures.push(`${pullLabel}: commit failed: ${JSON.stringify(commit)}.`);
        return anchoredPulls;
      }
      const committed = commit.result.coords3dByAtomId;
      checkCommit(molecule, pullLabel, commit, relaxedLengths);
      if (pull.kind === "hard" && checkAnchoredAtoms(molecule, pullLabel, pull.atomId, current, committed)) {
        anchoredPulls += 1;
      }
      current = committed;

      const settle = steps.at(-1);
      if (pull.kind === "hard" && settle.status === "guarded") {
        failures.push(`${pullLabel}: (a) the settle after release was refused: "${settle.warning}"`);
      }
      if (pull.kind === "gentle" && hardPullsSoFar > 0 && refused.length > 0) {
        failures.push(
          `${pullLabel}: (c) the gentle pull after ${hardPullsSoFar} hard pull(s) was refused on ` +
          `${refused.map((step) => step.name).join(", ")}: "${refused[0].warning}"`
        );
      }
      if (pull.kind === "hard") hardPullsSoFar += 1;
    }
  } finally {
    session.dispose();
  }
  return anchoredPulls;
}

// One pull of the direction sweep: a fresh session, a hard pull of `atomId` along `direction`, then a
// gentle pull of the next atom. Returns true when every assertion held; a pull that fails is printed
// with what the guard refused and where the closest heavy atoms that share no bond ended up.
async function runSweepPull(molecule, mode, atomId, direction) {
  const label = `[${mode.label}] ${molecule.label}: sweep pull ${molecule.atomLabel(atomId)} along ${direction.label}`;
  const failuresBefore = failures.length;
  const session = await openModuleSession(mode.env);
  let steps = [];
  let relaxedCoords = null;
  try {
    relaxedCoords = createSession(session, molecule, label);
    if (!relaxedCoords) return false;
    const { fixture } = molecule;
    const relaxedLengths = fixture.bonds.map((bond) => distance(relaxedCoords[bond.fromAtomId], relaxedCoords[bond.toAtomId]));
    const hard = { atomId, distance: hardPull, kind: "hard", direction };
    steps = performPull(session, molecule, hard, relaxedCoords, 0);
    const settle = steps.at(-1);
    if (settle.status === "guarded") {
      failures.push(`${label}: (a) the settle after release was refused: "${settle.warning}"`);
    }
    const committed = commitAndCheck(session, molecule, label, relaxedLengths, 1);
    if (!committed) return false;
    if (!settle.coords) {
      failures.push(`${label}: (i) the settle sent no coordinates.`);
    } else {
      for (const [fromId, toId] of nonbondedPairs(fixture)) {
        if (!molecule.isHeavy(fromId) || !molecule.isHeavy(toId) || molecule.graphDistances(fromId)[toId] !== 2) continue;
        const floor = distance(relaxedCoords[fromId], relaxedCoords[toId]) - foldMargin;
        const settled = distance(settle.coords[fromId], settle.coords[toId]);
        if (!(settled >= floor - foldTolerance)) {
          failures.push(
            `${label}: (i) after the settle ${molecule.atomLabel(fromId)}-${molecule.atomLabel(toId)} are ` +
            `${settled.toFixed(3)} A apart, under their fold floor ${floor.toFixed(3)} A.`
          );
        }
      }
    }
    const gentle = { atomId: molecule.nextAtomId(atomId), distance: gentlePull, kind: "gentle" };
    const gentleSteps = performPull(session, molecule, gentle, committed, 1);
    const refused = gentleSteps.filter((step) => step.status === "guarded");
    if (refused.length > 0) {
      failures.push(
        `${label}: (c) the gentle pull of ${molecule.atomLabel(gentle.atomId)} after it was refused on ` +
        `${refused.map((step) => step.name).join(", ")}: "${refused[0].warning}"`
      );
    }
    commitAndCheck(session, molecule, `${label}, then a gentle pull`, relaxedLengths, 2);
  } finally {
    session.dispose();
  }
  if (failures.length === failuresBefore) return true;
  console.log(`\n  FAILED ${label}`);
  for (const step of steps.filter((entry) => entry.status === "guarded")) {
    console.log(`    refused ${step.name}: ${step.warning}`);
  }
  const closest = closestHeavyNonbondedPair(molecule, relaxedCoords, steps.at(-2)?.coords, steps.at(-1)?.coords);
  if (closest) console.log(`    ${closest}`);
  return false;
}

// Commits, checks the commit (b, d) without printing, and returns its coordinates, or null after
// recording a failure.
function commitAndCheck(session, molecule, label, relaxedLengths, commitIndex) {
  const commit = session.send({ protocolVersion, type: "commit", requestId: `req_commit_${commitIndex}`, sessionId })
    .find((message) => message.type === "response");
  if (!commit?.ok || !commit.result?.coords3dByAtomId) {
    failures.push(`${label}: commit failed: ${JSON.stringify(commit)}.`);
    return null;
  }
  checkCommit(molecule, label, commit, relaxedLengths, { quiet: true });
  return commit.result.coords3dByAtomId;
}

// The pair of heavy atoms that share no bond and end the settle closest together, as text: their
// distance before the pull, after the last drag frame, and after the settle.
function closestHeavyNonbondedPair(molecule, relaxedCoords, lastDragCoords, settleCoords) {
  if (!relaxedCoords || !lastDragCoords || !settleCoords) return null;
  let closest = null;
  for (const [fromId, toId] of nonbondedPairs(molecule.fixture)) {
    if (!molecule.isHeavy(fromId) || !molecule.isHeavy(toId)) continue;
    const settled = distance(settleCoords[fromId], settleCoords[toId]);
    if (!closest || settled < closest.settled) closest = { fromId, toId, settled };
  }
  if (!closest) return null;
  const { fromId, toId, settled } = closest;
  return `closest heavy atoms that share no bond: ${molecule.atomLabel(fromId)}-${molecule.atomLabel(toId)} ` +
    `${distance(relaxedCoords[fromId], relaxedCoords[toId]).toFixed(3)} A before the pull, ` +
    `${distance(lastDragCoords[fromId], lastDragCoords[toId]).toFixed(3)} A after the last drag frame, ` +
    `${settled.toFixed(3)} A after the settle`;
}

// The 26 directions from the centre of a cube to its 6 faces, 12 edges and 8 corners, normalized.
function cubeDirections() {
  const directions = [];
  for (const x of [-1, 0, 1]) {
    for (const y of [-1, 0, 1]) {
      for (const z of [-1, 0, 1]) {
        if (x === 0 && y === 0 && z === 0) continue;
        directions.push({ ...normalize({ x, y, z }), label: `(${x},${y},${z})` });
      }
    }
  }
  return directions;
}

function isHydrogen(element) {
  return element === "H" || element === "D" || element === "T";
}

async function runRefusalScenario(molecule, mode, atomId) {
  const label = `[${mode.label}] ${molecule.label}: hard pull ${molecule.atomLabel(atomId)} (must stay refused)`;
  console.log(`\n${label}`);
  const session = await openModuleSession(mode.env);
  try {
    const relaxedCoords = createSession(session, molecule, label);
    if (!relaxedCoords) return;
    const pull = { atomId, distance: hardPull, kind: "hard" };
    const steps = performPull(session, molecule, pull, relaxedCoords, 0);
    console.log(`  hard pull ${hardPull} A of ${molecule.atomLabel(atomId)}: ` +
      steps.map((step) => `${step.name} ${step.status}`).join(", "));
    for (const step of steps.filter((entry) => entry.status === "guarded")) {
      console.log(`    refused ${step.name}: ${step.warning}`);
    }
    const settle = steps.at(-1);
    if (settle.status !== "guarded" || !settle.warning.includes("collapsed")) {
      failures.push(
        `${label}: (f) the settle was ${settle.status === "guarded" ? `refused for another reason: "${settle.warning}"` : `not refused (status ${settle.status})`}; ` +
        "it must stay refused as a collapse."
      );
    }
    const commit = session.send({ protocolVersion, type: "commit", requestId: "req_commit_1", sessionId })
      .find((message) => message.type === "response");
    if (!commit?.ok || !commit.result?.coords3dByAtomId) {
      failures.push(`${label}: commit failed: ${JSON.stringify(commit)}.`);
      return;
    }
    const frames = [...steps, { name: "commit", coords: commit.result.coords3dByAtomId }];
    const nonFinite = frames.flatMap((step) => {
      const atomIds = molecule.fixture.atomIds.filter((id) => !isFiniteCoord(step.coords?.[id]));
      return atomIds.length > 0 ? [`${step.name} (${atomIds.join(", ")})`] : [];
    });
    if (nonFinite.length > 0) {
      failures.push(`${label}: (g) missing or non-finite coordinates after ${nonFinite.join("; ")}.`);
      return;
    }
    const lastFrame = steps.at(-2).coords;
    for (const [fromId, toId] of nonbondedPairs(molecule.fixture)) {
      const pairLabel = `${molecule.atomLabel(fromId)}-${molecule.atomLabel(toId)}`;
      const prePull = distance(relaxedCoords[fromId], relaxedCoords[toId]);
      const floor = prePull - foldMargin;
      const dragged = distance(lastFrame[fromId], lastFrame[toId]);
      const settled = distance(settle.coords[fromId], settle.coords[toId]);
      console.log(
        `    ${pairLabel}: ${prePull.toFixed(3)} A before the pull (fold floor ${floor.toFixed(3)} A), ` +
        `${dragged.toFixed(3)} A after the last drag frame, ${settled.toFixed(3)} A after the settle`
      );
      if (settled < Math.min(floor, dragged) - foldTolerance) {
        failures.push(
          `${label}: (h) the settle brought ${pairLabel} to ${settled.toFixed(3)} A, below the fold floor ` +
          `${floor.toFixed(3)} A (${prePull.toFixed(3)} A before the pull less ${foldMargin} A) and closer than the ` +
          `${dragged.toFixed(3)} A the drag frames left.`
        );
      }
    }
  } finally {
    session.dispose();
  }
}

// beginDrag, `frames` updateDrag frames walking the atom `pull.distance` angstroms outward from the
// molecule's centroid (plus a little depth), or along `pull.direction` (a unit vector, no added depth)
// when the pull has one, then endDrag. Returns each step's forceField report.
function performPull(session, molecule, pull, current, pullIndex) {
  const { fixture } = molecule;
  const frames = pull.kind === "hard" ? hardFrames : gentleFrames;
  const start = current[pull.atomId];
  const outward = pull.direction ??
    normalize(subtract(start, vectorCentroid(fixture.atomIds.map((atomId) => current[atomId]))));
  const depth = pull.direction ? 0 : pull.kind === "hard" ? 0.5 : 0.05;
  const target = {
    x: start.x + outward.x * pull.distance,
    y: start.y + outward.y * pull.distance,
    z: start.z + outward.z * pull.distance + depth
  };
  const prefix = `req_p${pullIndex + 1}`;
  expectOk(session.send({ protocolVersion, type: "beginDrag", requestId: `${prefix}_begin`, sessionId, atomId: pull.atomId }), `${prefix}_begin`);
  const steps = [];
  for (let frame = 1; frame <= frames; frame += 1) {
    const t = frame / frames;
    const lines = session.send({
      protocolVersion,
      type: "updateDrag",
      requestId: `${prefix}_drag_${frame}`,
      sessionId,
      atomId: pull.atomId,
      target: {
        x: start.x + (target.x - start.x) * t,
        y: start.y + (target.y - start.y) * t,
        z: start.z + (target.z - start.z) * t
      }
    });
    steps.push(stepReport(lines, `${prefix}_drag_${frame}`, `drag ${frame}`));
  }
  const ended = session.send({ protocolVersion, type: "endDrag", requestId: `${prefix}_end`, sessionId, atomId: pull.atomId });
  steps.push(stepReport(ended, `${prefix}_end`, "settle"));
  return steps;
}

function expectOk(lines, requestId) {
  const response = lines.find((message) => message.type === "response" && message.requestId === requestId);
  if (!response?.ok) {
    fail(`${requestId} failed: ${JSON.stringify(response)}`);
  }
}

// A step's forceField status and warning, and the coordinates it sent (undefined if it sent none).
function stepReport(lines, requestId, name) {
  expectOk(lines, requestId);
  const energy = lines.find((message) => message.eventType === "energyChanged");
  if (!energy?.forceField) {
    fail(`${requestId} sent no energyChanged event.`);
  }
  const moved = lines.find((message) => message.eventType === "coordinatesChanged");
  return {
    name,
    status: energy.forceField.status,
    warning: energy.forceField.warning ?? "",
    coords: moved?.coords3dByAtomId
  };
}

// Every pair of atoms that share no bond, as [atomId, atomId].
function nonbondedPairs(fixture) {
  const bonded = new Set(fixture.bonds.flatMap((bond) => [
    `${bond.fromAtomId}|${bond.toAtomId}`,
    `${bond.toAtomId}|${bond.fromAtomId}`
  ]));
  const pairs = [];
  for (let i = 0; i < fixture.atomIds.length; i += 1) {
    for (let j = i + 1; j < fixture.atomIds.length; j += 1) {
      if (!bonded.has(`${fixture.atomIds[i]}|${fixture.atomIds[j]}`)) {
        pairs.push([fixture.atomIds[i], fixture.atomIds[j]]);
      }
    }
  }
  return pairs;
}

function checkCommit(molecule, pullLabel, commit, relaxedLengths, { quiet = false } = {}) {
  const { fixture } = molecule;
  const result = commit.result;
  if (result.graphSignature !== fixture.graphSignature) {
    failures.push(`${pullLabel}: (d) the commit changed the graph signature (elements or bonds).`);
  }
  if (result.bondSignature !== fixture.bondSignature) {
    failures.push(`${pullLabel}: (d) the commit changed the bond signature (bond orders).`);
  }
  const committedIds = Object.keys(result.coords3dByAtomId).sort();
  if (JSON.stringify(committedIds) !== JSON.stringify([...fixture.atomIds].sort())) {
    failures.push(`${pullLabel}: (d) the commit's atom ids ${committedIds.join(",")} are not the session's.`);
  }
  const nonFinite = fixture.atomIds.filter((atomId) => !isFiniteCoord(result.coords3dByAtomId[atomId]));
  if (nonFinite.length > 0) {
    failures.push(`${pullLabel}: (b) non-finite coordinates for ${nonFinite.join(", ")}.`);
    return;
  }
  let worst = null;
  for (const [bondIndex, bond] of fixture.bonds.entries()) {
    const length = distance(result.coords3dByAtomId[bond.fromAtomId], result.coords3dByAtomId[bond.toAtomId]);
    const drawn = distance(fixture.coords3dByAtomId[bond.fromAtomId], fixture.coords3dByAtomId[bond.toAtomId]);
    const ratio = length / relaxedLengths[bondIndex];
    if (!worst || Math.abs(ratio - 1) > Math.abs(worst.ratio - 1)) {
      worst = { bond, length, ratio, drawn };
    }
    if (Math.abs(ratio - 1) > bondTolerance) {
      failures.push(
        `${pullLabel}: (b) bond ${molecule.bondLabel(bond)} is ${length.toFixed(3)} A after the settle, ${ratio.toFixed(2)}x its ` +
        `relaxed ${relaxedLengths[bondIndex].toFixed(3)} A (${(length / drawn).toFixed(2)}x its drawn length); allowed ` +
        `${(1 - bondTolerance).toFixed(2)}-${(1 + bondTolerance).toFixed(2)}x.`
      );
    }
  }
  if (quiet) return;
  console.log(
    `    after the settle: furthest bond from relaxed ${molecule.bondLabel(worst.bond)} ${worst.length.toFixed(3)} A ` +
    `(${worst.ratio.toFixed(2)}x relaxed, ${(worst.length / worst.drawn).toFixed(2)}x drawn); commit status ${result.forceField?.status}`
  );
}

// The atoms the engine anchors for the settle of a pull of `atomId` (localDragMobileAtoms with a reach
// of 5 bonds, the pulled atom free): none for a molecule of 12 atoms or fewer, or when fewer than 2 atoms
// would be free or fewer than 3 anchored. The drag frames anchor these and more (a reach of 4 bonds).
function anchoredAtomIds(molecule, atomId) {
  const { fixture } = molecule;
  if (fixture.atomIds.length <= 12) return [];
  const distances = molecule.graphDistances(atomId);
  const anchored = fixture.atomIds.filter((id) => distances[id] > 5);
  const mobileCount = fixture.atomIds.length - anchored.length;
  return mobileCount < 2 || anchored.length < 3 ? [] : anchored;
}

// (e): returns true when the pull anchored atoms, after checking that they kept their shape.
function checkAnchoredAtoms(molecule, pullLabel, atomId, beforePull, afterPull) {
  const anchored = anchoredAtomIds(molecule, atomId);
  if (anchored.length === 0) return false;
  let worst = { change: 0, pair: "" };
  for (let i = 0; i < anchored.length; i += 1) {
    for (let j = i + 1; j < anchored.length; j += 1) {
      const change = Math.abs(
        distance(afterPull[anchored[i]], afterPull[anchored[j]]) - distance(beforePull[anchored[i]], beforePull[anchored[j]])
      );
      if (change > worst.change) worst = { change, pair: `${anchored[i]}-${anchored[j]}` };
    }
  }
  console.log(`    ${anchored.length} anchored atoms; largest change in a distance between two of them ${worst.change.toFixed(4)} A`);
  if (worst.change > anchoredTolerance) {
    failures.push(
      `${pullLabel}: (e) the anchored atoms moved against each other: ${worst.pair} changed by ${worst.change.toFixed(4)} A ` +
      `(allowed ${anchoredTolerance} A).`
    );
  }
  return true;
}

function graphDistances(fixture, fromAtomId) {
  const neighbors = Object.fromEntries(fixture.atomIds.map((atomId) => [atomId, []]));
  for (const bond of fixture.bonds) {
    neighbors[bond.fromAtomId].push(bond.toAtomId);
    neighbors[bond.toAtomId].push(bond.fromAtomId);
  }
  const distances = Object.fromEntries(fixture.atomIds.map((atomId) => [atomId, Infinity]));
  distances[fromAtomId] = 0;
  const queue = [fromAtomId];
  while (queue.length > 0) {
    const atomId = queue.shift();
    for (const neighbor of neighbors[atomId]) {
      if (distances[neighbor] === Infinity) {
        distances[neighbor] = distances[atomId] + 1;
        queue.push(neighbor);
      }
    }
  }
  return distances;
}
