# Interactive 3D on the WebAssembly module: parity gate and bench

Lane A replaces the native helper behind Interactive 3D (the Spin 3D tug) with a WebAssembly
module compiled from the same session code (`native/avogadro3d-sidecar/src/main.cpp`). Before the
switch (A-09), the module has to give the same answers as the release natives. This page covers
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

**Never widen a bound to make the module pass.** A gate failure is a finding. Run the
`engine3d-report` job, and say whether the old-to-new native step or the new-native-to-module step
moved.

### Where it runs

- **`ci.yml`, `web` job:** step `Interactive 3D module parity gate`, after the module smokes, on
  the vendored module. It fails the job.
- **`engine3d-module.yml`, `wasm-gate` job:** the same gate on every fresh `wasm-build`. The
  artifact's `avogadro3d.js` and `avogadro3d.wasm` are copied over the vendored files in the job's
  own checkout and never committed. The required `wasm-pin` check needs it: whenever a rebuild was
  requested, `wasm-pin` fails unless `wasm-gate` succeeded.
- **`engine3d-module.yml`, `engine3d-report` job:** does not gate (`continue-on-error`, and not in
  `wasm-pin`'s needs). It builds the x86_64 Linux helper
  at the adapter's pinned commit against Eigen 5.0.1. Then it uploads `engine3d-attribution`: for
  each transcript and checkpoint, the largest per-atom distance from the committed Linux helper to
  the new build and from the new build to the fresh module, plus the energy differences
  (`attributionReport`). This traces a failure to upstream (old to new moved) or to the wasm
  toolchain (new to module moved).

A failed gate blocks the switch: A-09's activation does not land, and 1.2.5 ships the native
helper active with the module built in but off (A-08b's state).

The tests behind it: `scripts/engine3d-module-gate.test.ts` (the CLI on recorded candidates),
`apps/desktop/src/engine3dWasm/engine3dStereoContract.real.test.ts` (the window's stereo check
accepts and rejects the module's stereo frames exactly as each native's) and the module cases of
`apps/desktop/src/MainWindow.interactive3dFlatten.dom.test.tsx` (the real window on the module
transport: open, pull, release, flatten).

## The bench

```sh
node --import tsx scripts/engine3d-bench.mjs [--sidecar <path>]
```

Without `--sidecar`, it benches the committed helper for the machine it runs on, if there is one.
It runs the committed 43-atom smoke input (`inputs/hold200.jsonl`) and prints one table, in ms and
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
