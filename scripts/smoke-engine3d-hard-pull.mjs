#!/usr/bin/env node
// Headless regression for a hard pull in Interactive 3D: after an atom is pulled far out and let go,
// the molecule must relax back to its own shape.
//
// The engine's geometry guard refuses an optimizer step that looks unsafe (geometryChangeIsUnsafe in
// packages/avogadro3d-adapter/vendor/src/engine3d_session.cpp). A hard pull of a small molecule leaves
// its bonds stretched, and the relaxation that brings them back shrinks the molecule faster than the
// guard's collapse check allowed when it measured against the stretched shape. Every settle step was
// then refused, the molecule stayed stretched (a C-C or C-O bond about 1.6x its drawn length after
// flattening), and the next gentle pull started from that stretched shape and was refused too.
//
// Ethanol, heavy atoms only as the app sends it (the engine adds no hydrogens), seeded as the app seeds
// a drawing (median bond 1.45 A). For each heavy atom, in a fresh session: a hard pull (--hard-pull A
// outward from the centroid over 6 frames, then endDrag), then a gentle pull of the next atom. Then one
// session pulls every heavy atom hard in turn and finishes with a gentle pull. Both drag modes run:
// continuous (the default) and deterministic (CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG=0). Asserted:
//   (a) a hard pull's settle is not refused (its forceField status is not "guarded");
//   (b) after every settle each bond is within 10% of its length in the session's relaxed shape
//       (initial-relax), with every coordinate finite;
//   (c) no step of a gentle pull that follows hard pulls is refused, drag frames and settle alike;
//   (d) the commit keeps the atom ids, the graph signature (elements, bonds) and the bond signature
//       (bond orders) the session was opened with.
// It prints every refused step with the guard's reason, then every failed assertion, and exits 1 if
// any failed.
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
const smiles = argValue("--smiles", "CCO");
const hardPull = Number(argValue("--hard-pull", "4"));
const gentlePull = Number(argValue("--gentle-pull", "0.3"));
const hardFrames = 6;
const gentleFrames = 3;
const bondTolerance = 0.1;
const sessionId = "engine3d-session-1";
if (!(hardPull > 0) || !(gentlePull > 0)) {
  fail("--hard-pull and --gentle-pull must be positive distances in angstroms.");
}

const fixture = appSeededFixture(createFixtureFromSmiles(smiles, 1));
const elementById = Object.fromEntries(fixture.atoms.map((atom) => [atom.id, atom.element]));
const atomLabel = (atomId) => `${atomId} (${elementById[atomId]})`;
const bondLabel = (bond) => `${elementById[bond.fromAtomId]}${bond.fromAtomId.replace("atom_", "")}-` +
  `${elementById[bond.toAtomId]}${bond.toAtomId.replace("atom_", "")}`;
if (fixture.atomIds.length < 2 || fixture.bonds.length < 1) {
  fail(`${smiles} needs at least two atoms and a bond.`);
}

const modes = [
  { label: "continuous", env: { CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG: "1", CHEMDRAFT_ENGINE3D_ANNEAL_SETTLE: undefined } },
  { label: "deterministic", env: { CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG: "0", CHEMDRAFT_ENGINE3D_ANNEAL_SETTLE: undefined } }
];

const failures = [];
const nextAtomId = (atomId) => fixture.atomIds[(fixture.atomIds.indexOf(atomId) + 1) % fixture.atomIds.length];
for (const mode of modes) {
  for (const atomId of fixture.atomIds) {
    await runScenario(mode, `hard pull ${atomLabel(atomId)}`, [
      { atomId, distance: hardPull, kind: "hard" },
      { atomId: nextAtomId(atomId), distance: gentlePull, kind: "gentle" }
    ]);
  }
  await runScenario(mode, "hard pulls of every atom in turn", [
    ...fixture.atomIds.map((atomId) => ({ atomId, distance: hardPull, kind: "hard" })),
    { atomId: fixture.atomIds[0], distance: gentlePull, kind: "gentle" }
  ]);
}

if (failures.length > 0) {
  console.error(`\nEngine 3D hard-pull smoke FAILED: ${failures.length} problem(s).`);
  for (const failure of failures) {
    console.error(`  - ${failure}`);
  }
  process.exit(1);
}
console.log(
  `\nEngine 3D hard-pull smoke passed: ${smiles}, ${fixture.atomIds.length} heavy atoms, hard pulls of ` +
  `${hardPull} A relax to within ${bondTolerance * 100}% of the relaxed bond lengths in both drag modes, ` +
  "and the gentle pulls after them are not refused."
);

async function runScenario(mode, title, pulls) {
  const label = `[${mode.label}] ${title}`;
  console.log(`\n${label}`);
  const session = await openModuleSession(mode.env);
  try {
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
      return;
    }
    const relaxedLengths = fixture.bonds.map((bond) => distance(
      relaxed.coords3dByAtomId[bond.fromAtomId],
      relaxed.coords3dByAtomId[bond.toAtomId]
    ));
    let current = relaxed.coords3dByAtomId;
    let hardPullsSoFar = 0;

    for (const [pullIndex, pull] of pulls.entries()) {
      const pullLabel = `${label}, pull ${pullIndex + 1} (${pull.kind} ${pull.distance} A of ${atomLabel(pull.atomId)})`;
      const steps = performPull(session, pull, current, pullIndex);
      const refused = steps.filter((step) => step.status === "guarded");
      console.log(`  ${pull.kind} pull ${pull.distance} A of ${atomLabel(pull.atomId)}: ` +
        steps.map((step) => `${step.name} ${step.status}`).join(", "));
      for (const step of refused) {
        console.log(`    refused ${step.name}: ${step.warning}`);
      }

      const commit = session.send({ protocolVersion, type: "commit", requestId: `req_commit_${pullIndex + 1}`, sessionId })
        .find((message) => message.type === "response");
      if (!commit?.ok || !commit.result?.coords3dByAtomId) {
        failures.push(`${pullLabel}: commit failed: ${JSON.stringify(commit)}.`);
        return;
      }
      current = commit.result.coords3dByAtomId;
      checkCommit(pullLabel, commit, relaxedLengths);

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
}

// beginDrag, `frames` updateDrag frames walking the atom `pull.distance` angstroms outward from the
// molecule's centroid (plus a little depth), then endDrag. Returns each step's forceField report.
function performPull(session, pull, current, pullIndex) {
  const frames = pull.kind === "hard" ? hardFrames : gentleFrames;
  const start = current[pull.atomId];
  const outward = normalize(subtract(start, vectorCentroid(fixture.atomIds.map((atomId) => current[atomId]))));
  const depth = pull.kind === "hard" ? 0.5 : 0.05;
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

function stepReport(lines, requestId, name) {
  expectOk(lines, requestId);
  const energy = lines.find((message) => message.eventType === "energyChanged");
  if (!energy?.forceField) {
    fail(`${requestId} sent no energyChanged event.`);
  }
  return { name, status: energy.forceField.status, warning: energy.forceField.warning ?? "" };
}

function checkCommit(pullLabel, commit, relaxedLengths) {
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
  const report = [];
  for (const [bondIndex, bond] of fixture.bonds.entries()) {
    const length = distance(result.coords3dByAtomId[bond.fromAtomId], result.coords3dByAtomId[bond.toAtomId]);
    const drawn = distance(fixture.coords3dByAtomId[bond.fromAtomId], fixture.coords3dByAtomId[bond.toAtomId]);
    const ratio = length / relaxedLengths[bondIndex];
    report.push(`${bondLabel(bond)} ${length.toFixed(3)} A (${ratio.toFixed(2)}x relaxed, ${(length / drawn).toFixed(2)}x drawn)`);
    if (Math.abs(ratio - 1) > bondTolerance) {
      failures.push(
        `${pullLabel}: (b) bond ${bondLabel(bond)} is ${length.toFixed(3)} A after the settle, ${ratio.toFixed(2)}x its ` +
        `relaxed ${relaxedLengths[bondIndex].toFixed(3)} A (${(length / drawn).toFixed(2)}x its drawn length); allowed ` +
        `${(1 - bondTolerance).toFixed(2)}-${(1 + bondTolerance).toFixed(2)}x.`
      );
    }
  }
  console.log(`    after the settle: ${report.join("; ")}; commit status ${result.forceField?.status}`);
}
