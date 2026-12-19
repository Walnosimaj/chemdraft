# Interactive 3D on the WebAssembly module: parity gate and bench

Interactive 3D (the Spin 3D tug) runs on a built-in WebAssembly module compiled from the session
code in `packages/avogadro3d-adapter/vendor/src/engine3d_session.cpp`; it replaced the former native
helper. The module has to give the same answers as the recorded goldens of the release natives. This page covers
what the gate checks, where it runs, how to run the bench, and the stop rules for the switch.

## The parity gate

`pnpm contract:engine3d --engine module` (`scripts/engine3d-conformance.mjs`) runs all 18 contract
transcripts on the vendored module. It then checks each one with `gateModuleTranscript`
(`scripts/engine3d-conformance-lib.mjs`) against the goldens of all three release natives at once
(Apple silicon, Intel Mac, Windows):

- **Exact:** the order of the messages, and every key at every level with its exact value. This
  covers `protocolVersion`, `forceField.energyUnits`, the commit's `coordinateRevision`, the bond
  and graph signatures, refusals and their errors. Only coordinates, energies and `engine` are
  exempt. Stereo and bond orders are never compared through coordinates.
- **`engine`:** each native must report the values its own golden recorded. The module must
  report its own values: `avogadro3d-wasm`, `engine3d-module-1`, and the adapter's pinned
  avogadrolibs commit (`packages/avogadro3d-adapter/src/pins.ts`).
- **Coordinates:** every atom of every `ready`, `embed`, `initial-relax`, `drag` and `settle`
  frame, and of the commit, in every transcript that has coordinates (the ethanol handshake
  included). Each must be within the module bound **b** of each native.
- **Energies:** every energy within the module bound **be** of each native.
- **Energy label:** wherever all three natives show the same `interactive3dEnergyLabel` text, the
  module must show that text too, with one exception, a rounding straddle: the module's energy is
  within **be** of every native's, its displayed number is one step of the last displayed digit
  from theirs, and the rest of the label (force field, status, units) is identical. The gate
  judges this with the app's own label code: it swaps only the energies between the module's and
  each native's state, and compares the numbers as `interactive3dEnergyLabel` prints them.
  Example: hold200.continuous line 541, where the module's 7842.454495 kJ/mol shows
  `UFF running · 7842.454 kJ/mol` and the natives' 7842.454503 to 7842.454508 show `7842.455`, about
  1e-5 kJ/mol apart. Two steps or more fail even inside **be** (`7842.450` or `7842.453` against
  `7842.455`), and so does any other label difference.
- **Switches:** each switch variant runs with that switch set in the module's `ENV` and is compared
  with the same variant's golden. The timing variants' stdout equals the default's, so the gate
  also compares the timing markers in the module's diagnostics with each native's recorded stderr:
  each `[engine3d-timing]` line's phase and atom count, never its elapsed time. They must be
  present exactly when `CHEMDRAFT_ENGINE3D_TIMING` is on. `CHEMDRAFT_ENGINE3D_NO_REUSE` has no
  observable effect in the goldens (its stdout equals the default's, its stderr is empty), so the
  gate has nothing more to check it by. A `--candidate` directory must hold each transcript's
  `<name>.stderr.txt` beside its `<name>.jsonl`.

Each problem names its transcript, line, field and reference native. Any problem exits 1.

### The bounds

The bounds are read only from `scripts/fixtures/engine3d-conformance/bounds.json`, never typed in
code:

- **Top-level `b` and `be`** are the natives' own spread: the largest per-atom distance and the
  largest energy difference between any two release natives at any checkpoint (0.00507 Å and
  0.00227 kJ/mol). This is the reference. `--bounds` re-measures it from the goldens, and nothing
  else changes it.
- **The `module` entry** (`b` 0.01 Å, `be` 0.005 kJ/mol) is the gate's bound. The gate reads it
  through `readModuleBounds()` in `scripts/engine3d-smoke-lib.mjs`.

The module bound is **2× the natives' spread, rounded**. Why: the module and the natives are
separate compilers of the same code. The module's measured drift (0.0036 Å, 0.00221 kJ/mol) sits
close to the natives' own energy spread, so a 1× bound would fail on compiler noise. 2× still
catches a real change in geometry or energy. The entry's `source` and `rationale` record this.

**Never widen a bound to make the module pass.** A gate failure is a finding.

### Where it runs

- **`ci.yml`, `web` job:** step `Interactive 3D module parity gate`, after the module smokes, on
  the vendored module. It fails the job.
- **`engine3d-module.yml`, `wasm-gate` job:** the same gate on every fresh `wasm-build`. The
  artifact's `avogadro3d.js` and `avogadro3d.wasm` are copied over the vendored files in the job's
  own checkout and never committed. The required `wasm-pin` check needs it: whenever a rebuild was
  requested, `wasm-pin` fails unless `wasm-gate` succeeded.
- **The hard-pull smoke** (`pnpm smoke:engine3d-hard-pull --engine module`) runs after the gate in
  `wasm-gate`, with the module smokes in `ci.yml`, and in the Intel smoke workflow. It runs in both
  drag modes and checks:
  - *Fixed hard pulls* of ethanol (heavy atoms only, and with its hydrogens drawn in), ethylamine with
    its hydrogens and tridecan-1-ol (whose far atoms the engine anchors) must relax after release,
    and the gentle pull after them must not be refused.
  - *A 26-direction sweep*: in a fresh session, one heavy atom is pulled along each of the 26
    directions of a cube, released and followed by a gentle pull. Sweep pulls get the same relax and
    gentle-pull checks as the fixed pulls. It pulls every heavy atom of ethanol (with and without
    hydrogens), butane, isopropanol and acetic acid; C1 to C3 of pentane; C1 and C2 of cyclohexane; and
    C and O of methanol with its hydrogens drawn in. After the settle, two heavy atoms that share no
    bond must stay at least their fold floor apart: for two atoms bonded to the same atom, their
    distance before the pull less 0.5 Å; for any other two, the smaller of that and 2.3 Å. In methanol,
    two atoms bonded to the same atom, hydrogens included, must also stay at least 1.2 Å apart.
  - `knownSweepExceptions` lists the pulls that fail on native builds of the source (or, for one,
    only on the module). Each carries a reason: refused by the 1-3 rule that keeps the propyne pull
    refused, or accepted by the guard before any recovery existed. A known exception may fail the
    relax check (the settle is refused, or a bond ends more than 10% off its relaxed length), the
    gentle-pull check (a step is refused) and the fold-floor and methanol checks. Those failures are
    printed as known, not failed. A non-finite coordinate or a commit that changes the molecule
    (atom ids, elements, bonds or bond orders) still fails.
  - *Propyne* is the one must-stay-refused case: a hard pull of its middle carbon folds it, and the
    settle must be refused as a collapse, with finite coordinates and no pair of heavy atoms that
    share no bond closer than its fold floor (or, if the drag frames already left it lower, closer
    than the last drag frame left it).
  - *Pentane, C1 pulled onto C5's place and 20% past it*, is a far fold case. Every coordinate must
    stay finite. The settle is expected to be accepted; an accepted settle must leave C1 and C5 no
    closer than 2.3 Å. If a settle were refused, they must be no closer than the smaller of 2.3 Å
    and their distance after the last drag frame.

A failed gate blocks the change that caused it from landing.

The tests behind it: `scripts/engine3d-module-gate.test.ts` (the CLI on recorded candidates),
`apps/desktop/src/engine3dWasm/engine3dStereoContract.real.test.ts` (the window's stereo check
accepts and rejects the module's stereo frames exactly as each native's) and the module cases of
`apps/desktop/src/MainWindow.interactive3dFlatten.dom.test.tsx` (the real window on the module
transport: open, pull, release, flatten).

## The bench

```sh
node --import tsx scripts/engine3d-bench.mjs
```

It benches the built-in module only; the native helper was removed, and `--sidecar` is rejected
with an error. It runs the committed 43-atom smoke input (`inputs/hold200.jsonl`) and prints one table, in ms and
MB:

- **Time to the `ready` event**, from the same cold-start boundary for both: the factory call for
  the module, `spawn` for the helper. It is taken when that line is read. The helper prints `ready`
  before its initial relaxation and answers no ping until that ends, so stdout is read line by line.
  The module answers createSession in one call, so its `ready` line is read when the whole reply
  arrives.
- **Full createSession completion** (its last line), from the same boundary.
- **Reply times for the 200 held `updateDrag` frames:** median and 95th percentile.
- **The `endDrag` settle** reply.
- **Memory after the session:** for the module, the growth of `rss` and `arrayBuffers` in the Node
  process since before the load; for the helper, its resident size (`ps` on macOS and Linux,
  `tasklist` on Windows).

Results vary by machine, so the bench is never a CI step.

### Measurements

| Machine | Node bench: ready (ms) | Node bench: createSession (ms) | Node bench: updateDrag median / p95 (ms) | Node bench: settle (ms) | Node bench: memory (MB) | In-app log reply times (A-09's branch) |
| --- | --- | --- | --- | --- | --- | --- |
| MacBook (Apple silicon) | not measured yet | not measured yet | not measured yet | not measured yet | not measured yet | not measured yet |
| iMac (Intel) | not measured yet | not measured yet | not measured yet | not measured yet | not measured yet | not measured yet |
| Windows VM | not measured yet | not measured yet | not measured yet | not measured yet | not measured yet | not measured yet |

## Stop rules

The switch to the module stops if any of these holds on any machine:

| Measure | Stops the switch when |
| --- | --- |
| First session's time to the `ready` event | over 12 s anywhere, or more than 1 s above the helper's, from the same cold-start boundary on the same machine (owner question 5) |
| Drag frame reply, median | over 33 ms anywhere |
| Settle | over 2 s anywhere |
| Memory (worker and module) | more than 100 MB above the helper process (owner question 5) |

These stop nothing:

| Measure | Why it does not stop the switch |
| --- | --- |
| Disk size, engine values, log format | Not a stop condition. |
| Held drag updates replaced when a reply takes over 250 ms | The last target is the same. Skipped frames can change the settled geometry, but this happens only when a reply exceeds 250 ms, and each replacement is counted in the log line `replaced held updateDrag (<n> this session)`. |
| Switches in the app between A-09 and A-11 | The defaults apply. |
