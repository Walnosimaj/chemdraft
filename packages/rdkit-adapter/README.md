# @chemdraft/rdkit-adapter

`@chemdraft/rdkit-adapter` is ChemDraft's real RDKit implementation: analysis and
ETKDGv3 conformers run on the vendored, custom RDKit MinimalLib WebAssembly build in
[`vendor/`](vendor/). It implements the engine-neutral contract in
`@chemdraft/chemistry-adapter`; the pure analysis result and method-contract types are
owned by `@chemdraft/analysis-core`. It is an engine adapter, not a document or UI
package, as required by AGENTS.md §6 Package boundaries.

Unknown/query bond orders are outside the analysis contract: the engine's JSON evidence is checked
before composition or descriptor calculation. Every requested method returns `unsupported` with
`structure.unknown_bond_order` and no result payload, including formula, average/exact mass and
identifiers. The legacy adapter and CLI/MCP analysis share this behavior; identifier export also
declines. Known bonds, including aromatic and coordination bonds, keep their existing behavior.

## Entry points

| Import | Exports and intended caller |
| --- | --- |
| `@chemdraft/rdkit-adapter` | The browser or worker-facing barrel. It groups the analysis API, whose reports cover composition, mass, descriptor, pKa, and ionization methods (`analyzeStructure`, `analyzeStructureDetailed`, `AnalyzeStructureRequest`, `DetailedAnalysis`); composition helpers (`compositionFromRdkitJson`, `hillFormula`, `DerivedComposition`); bounded depiction transport (`createDepictionWorkerClient`, `DepictionWorkerPort`, `DepictionReply`, `DepictionRequestOptions`); conformers and loader registration (`generateSmiles2DMolfile`, `generate3DConformerProgressive`, `rdkitConformerGenerator`, `setRdkitModuleLoader`, `ensureRdkit`); isotope-envelope building (`computeEnvelope`, `isotopeEnvelopeContract`, `ISOTOPE_ENVELOPE_METHOD_ID`); derived interpretations (`deriveInterpretation`, `sourceInterpretation`); and RDKit method contracts (`rdkitMethodContracts`, `PINNED_RDKIT_VERSION`, `PINNED_RDKIT_WASM_SHA256`). It also re-exports the legacy adapter entry point. Engine-bound calls reject with `RdkitNotConfiguredError` until a loader is registered, but pure helpers such as `hillFormula`, `compositionFromRdkitJson`, and `rdkitMethodContracts` do not need one. The barrel statically reaches the pKa model through its analysis export, which is why the lighter `./constants` entry exists. |
| `@chemdraft/rdkit-adapter/adapter` | `createRdkitAdapter`, `rdkitAdapterCapabilities`, and `rdkitAdapterStatus`. Use this narrower compatibility shim for the `ChemistryAdapter` contract; its methods load analysis on demand. |
| `@chemdraft/rdkit-adapter/depiction` | Bounded depiction worker transport, request/reply types, budget constants, and engine-readiness helper. UI callers use this entry to avoid the analysis barrel and pKa model data. No engine is initialized by importing it. |
| `@chemdraft/rdkit-adapter/identifiers` | `computeStructureIdentifiers` and `StructureIdentifiers`. Use for engine-provided canonical SMILES, InChI, and InChI Key from a molblock. |
| `@chemdraft/rdkit-adapter/constants` | `ISOTOPE_ENVELOPE_METHOD_ID`, `PINNED_PKA_MODEL_SHA256`, `PINNED_RDKIT_VERSION`, `PINNED_RDKIT_WASM_SHA256`, `SOURCE_INTERPRETATION_ID`, and `sourceInterpretation`. Use when constants or the source interpretation are needed without importing the analysis barrel. |
| `@chemdraft/rdkit-adapter/node` | `installNodeRdkitModuleLoader`. Node callers use it to install the RDKit and IsoSpec loader setup. |
| `@chemdraft/rdkit-adapter/testing` | `installRealRdkitModuleLoader`. Tests use it to install the vendored Node loaders before exercising the real engine. |

The main entry point exposes the public analysis API rather than direct pKa or
ionization implementation helpers. Analysis results carry method contracts,
interpretations, warnings, and statuses; a method can decline with an unsupported
status. This keeps the adapter aligned with AGENTS.md §8 Analysis and prediction
claims.

The main entry also exports `createDepictionWorkerClient`, `DepictionWorkerPort`,
`DepictionReply`, `DepictionRequestOptions`, and the `DEPICTION_*` budget/lifetime constants.
The client waits for engine readiness before starting its two-second layout deadline,
supports per-request `AbortSignal` cancellation and interactive priority, and warns on
deadline or crash fallback. Readiness requires at least one engine: a failed RDKit
initialization is remembered for that worker's lifetime, so requests go directly to
OpenChemLib with the load-failure warning. If only OpenChemLib fails, RDKit remains
available and reports that stereo center counts are unavailable. Browser and Node
hosts supply their own worker transport; idle death discards the cached transport.
`AnalyzeStructureRequest.includeDepiction` explicitly disables the optional ionization
depiction for callers on a UI thread; it defaults to true for worker/headless analysis.

## Loading

Importing this package never instantiates RDKit. The adapter holds a registered
`RdkitModuleLoader`; the engine is created only when `ensureRdkit` calls that loader.
AGENTS.md §13 Security, errors, and performance asks not to load heavy engines at
startup unless required, and to prefer lazy loading.

`ensureRdkit` resolves to a stable front, not to the engine instance itself: the same
object every time, forwarding each call to the current instance. A fatal engine error
retires that instance and a replacement starts at once, so a reference a caller kept
keeps working. See [Engine stack and limits](#engine-stack-and-limits).

Every real loader goes through one shared step,
`createLargeStackRdkitLoader` ([`src/engineStack.ts`](src/engineStack.ts)), which gives
each instance an 8 MB stack before its first use and compiles the bytes once per loader,
so a replacement never refetches them.

One path starts it soon after launch. When the document window opens,
[`apps/desktop/src/MainWindow.tsx`](../../apps/desktop/src/MainWindow.tsx) schedules a
conformer-worker warm-up with `requestIdleCallback` (1500 ms timeout; a 600 ms timer
where that call is missing). The warm-up runs off the main thread after the window
is up and passes the user's Spin 3D engine preference to `currentEngine`. It calls
`ensureRdkit` only for `auto` or `rdkit`; with `openchemlib` it warms OpenChemLib only.

In desktop browser and Web Worker code,
[`apps/desktop/src/rdkitWasmLoader.ts`](../../apps/desktop/src/rdkitWasmLoader.ts)
uses Vite's `?raw` import for `RDKit_minimal.js` and `?url` import for
`RDKit_minimal.wasm`. `registerRdkitWasmLoader` evaluates the UMD glue to obtain its
factory and hands it to `createLargeStackRdkitLoader` with a byte reader that tries
`fetch` and then XMLHttpRequest for the emitted WASM URL. The glue's own fetch and
streaming path is never used, because the stack step needs the bytes. Registration does
not instantiate the module.

[`apps/desktop/src/analysisWorker.ts`](../../apps/desktop/src/analysisWorker.ts)
registers the RDKit and IsoSpec loaders once when it first handles a non-cancellation
request, rather than at module scope; its warm-up and analysis requests then call
`analyzeStructure`. The module remains resident in that worker after its first
initialization. [`apps/desktop/src/conformerWorker.ts`](../../apps/desktop/src/conformerWorker.ts)
calls `registerRdkitWasmLoader()` at worker module scope. Its `ensureRdkit` probe is
triggered by the document-window idle warm-up or Spin 3D conformer requests only with
the `auto` or `rdkit` preference while RDKit has not yet been probed; initialization is
deferred until then.

In Node,
[`src/node.ts`](src/node.ts)'s `installNodeRdkitModuleLoader` installs the Node IsoSpec
loader and an RDKit loader. The latter reads the vendored glue source, constructs the
Emscripten factory with Node's `require` context, and passes both to
`createLargeStackRdkitLoader`, which reads the WASM bytes on first use. Each call starts
a new front; a front obtained earlier keeps its own loader. Instantiation waits for
`ensureRdkit`.

## Engine stack and limits

**The stack.** The vendored `RDKit_minimal.wasm` was linked with Emscripten's default
64 KB stack, placed directly above its static data with no overflow check. The SMILES
writer and parser and the canonical tautomer recurse about 64 bytes per atom of
traversal depth, so a chain of about 1,011 atoms overflowed it, and InChI needs about
213 bytes per undefined stereocenter, so about 250 overflowed it. An overflow writes
over static data, after which later calls on any molecule trap, return null or an empty
string, or loop.

`createLargeStackRdkitLoader` fixes this without vendoring another build (AGENTS.md §6).
The files on disk and their SHA-256 pins are unchanged. In memory only, it checks that
the binary still has the pinned shape: global 0 is the mutable i32 stack pointer, no
global is imported, and the glue names the memory, `malloc` and
`emscripten_stack_get_end` exports. It then adds one export, `chemdraft_stack_pointer`,
for global 0, compiles that once, and instantiates it through the glue's
`instantiateWasm` hook. When the glue has finished starting up, it allocates 8 MB with
the engine's own `malloc` and points the stack pointer at the 16-byte-aligned top of that
block. If any check fails, the load fails with `RdkitEngineLoadError`; the engine never
runs on its small stack. The extra memory is 8 MB per instance (one per window or
worker that uses RDKit).

**The guard** ([`src/engineGuard.ts`](src/engineGuard.ts)). `WebAssembly.RuntimeError`,
`WebAssembly.Exception` and `RangeError` thrown out of any engine call (a module function
or a molecule-handle method) retire the instance. They are judged by class, never by
message. The call throws `RdkitEngineFailureError` and is not retried. Handles of the
retired instance refuse with `RdkitEngineRetiredError` without entering the engine, and
their `delete()` is a quiet no-op. A synchronous caller that arrives while the
replacement loads gets `RdkitEngineRestartingError`. At most five replacements are made
in a minute; after that, `RdkitEngineUnavailableError` until the minute has passed. An
Embind `BindingError`, a null from `get_mol`, and an error our own code throws outside an
engine call are ordinary and retire nothing.

The typed errors carry plain sentences: "The chemistry engine stopped working on this
structure and was restarted. Nothing was changed." and "The chemistry engine is
restarting. Try again in a moment." The raw engine error is the `cause`; it goes to the
console when the instance retires and never into user-facing text. Catch blocks that
turn an engine refusal into a decline or a fallback call `throwIfRdkitEngineError`
first, so an engine failure rejects the whole analysis or identifier read. It never
becomes one method's `failed` result, a parse failure, or an empty identity. Caches of
engine-derived values or handles are keyed with `rdkitEngineInstanceKey`, so a
replacement starts with empty caches.

**Recovering from a stack overflow in the analysis worker**
([`src/engineCallSkips.ts`](src/engineCallSkips.ts)). WebKit (macOS, and the Linux
webview) gives a worker thread a smaller JavaScript stack than the main thread, so in the
Molecular Inspector's worker one engine call can throw `RangeError` on a big structure
far below the measured limit below: `get_inchi` on graphene-like sheets of about 240
carbons and up (the 306-carbon sheet, C306H354), `get_smiles` on chains of about 275
carbons and up. The guard still retires the instance, because the call was abandoned
midway. A run that asks for it (`recoverFromStackOverflow: true`; only the analysis worker
does) then waits for the replacement and runs again with that call skipped: through a
view of the engine (`withSkippedRdkitCalls`) the call throws `RdkitCallStackExceededError`
before entering the engine. That error is a size refusal (a subclass of
`RdkitStructureTooLargeError`), so every method that needs the call declines as
`unsupported`, with the warning code `engine.structure_too_large` and the sentence "This
structure is too large for InChI on this computer, so it was not calculated." (InChI,
SMILES, the canonical tautomer, a substructure search, and so on). Every other line of the
report is computed as usual. No fallback or estimated value replaces the declined line.
Unlike its parent, `RdkitCallStackExceededError` also escapes `throwIfRdkitEngineError`,
so a catch block that turns a refusal into "found nothing" (a SMARTS pattern that matched
no atom) cannot turn a skipped call into an empty answer. It never leaves the analysis: a
skipped call the report cannot lack ends the recovery as described below. Only a `RangeError` cause,
judged by class, is recovered. A WebAssembly trap or exception keeps the plain failure
and is never remembered. Validation, the CLI and every other caller of the guard are
unchanged.

The replacement budget is the reason for what the worker remembers. Without it, each
click on a big sheet cost a replacement, and after five in a minute the engine paused and
refused benzene. Two memories, both bounded and both kept for the life of the worker:

- **A size ceiling per engine call.** When a call overflows, the run records the
  structure's heavy-atom count N (RDKit's own composition, measured right after the parse
  and before any call that has been seen to overflow). The ceiling it learns is
  max(`RDKIT_STACK_OVERFLOW_CEILING_FLOOR`, floor(N × `RDKIT_STACK_OVERFLOW_CEILING_MARGIN`)),
  that is a 10% margin (0.9) under the structure and never below 150 heavy atoms. A later
  structure with at least that many heavy atoms skips the call up front, with the same "too
  large" decline. So editing a big sheet (each edit is new text) costs one replacement in
  all, not one per edit, and the margin covers the usual shrinking edits too: deleting an
  atom or a ring from a structure that overflowed lands at or above the ceiling instead of
  spending another replacement and lowering the ceiling by one atom each time. A ceiling
  only falls, and at most `RDKIT_STACK_OVERFLOW_MAX_CEILINGS` (32) calls carry one.
- **The floor (150 heavy atoms).** The smallest overflows measured in the Inspector's worker
  on Apple silicon were InChI on graphene-like sheets of about 240 carbons and SMILES on
  chains of about 275 carbons, and 218-carbon sheets work there. Recovery judges a
  `RangeError` by class, not by its message, so a `RangeError` that is not a stack overflow
  is recovered too. The floor keeps such an error on a small structure from teaching a
  ceiling that would decline every mid-size molecule for the rest of the session. An
  overflow on a structure under the floor still recovers that run (the call is skipped and
  its lines decline) and is remembered by its exact text below, but it teaches no ceiling.
- **What the ceilings cost.** The heavy-atom count is used rather than the chain bound of
  `RDKIT_CHAIN_ATOM_LIMIT` because that bound is calibrated only for the depth-first
  writers, while what drives InChI's recursion on a fused sheet was never measured. It is
  never smaller than the chain bound, so a structure with fewer heavy atoms than every
  ceiling is never affected. Above a ceiling the decline is conservative. A molecule
  between the ceiling and its own real limit is declined as too large rather than tried:
  the 10% margin under a 240-carbon sheet declines InChI from 216 heavy atoms up, although
  a 218-carbon sheet would have worked. So is a structure at or above a ceiling that would
  not have overflowed at all (many small fragments). These declines last until the worker
  restarts.
- **A memo of the last 32 inputs**, keyed on the exact input (format and text). Analysing
  the same structure again skips its calls up front. A structure that cannot recover (past
  the bound below, or the skipped call is one no report can lack, such as the parse or the
  structure's JSON) is remembered too. Later runs refuse it without entering the engine, with
  `RdkitStackOverflowRefusedError`, whose sentence says a structure this size stopped the
  engine earlier and was not tried again. It does not claim the engine restarted on that
  attempt; only the attempt that did restart it reports the guard's failure.

One request recovers from at most `RDKIT_STACK_OVERFLOW_MAX_SKIPPED_CALLS` (3) overflows.
Each costs one replacement, so the worst case for one new structure is four replacements:
three recovered overflows and a fourth that ends the recovery with the plain failure. That
is one short of the pause, so a second such structure within the minute does pause the
engine. The ceilings make that unlikely in practice, because a later structure as large
skips every call already seen to overflow.

The worker passes `isCancelled` with each request. The recovery asks it before every
further pass, so a request the Inspector has superseded starts no further pass and spends
no more replacements; what it learned is kept for the next request. Requests overlap in the
worker at their awaits, so one request's overflow can retire the instance under another.
The recovering run then waits for the replacement (`ensureRdkit()`) and runs again, once
(`RDKIT_STACK_OVERFLOW_ENGINE_WAITS`), for `RdkitEngineRetiredError` and
`RdkitEngineRestartingError` only. A paused engine (`RdkitEngineUnavailableError`) is never
waited for. The pause itself is unchanged. It still guards against an engine that keeps
crashing, which recovery cannot fix. Calls are skipped by name across the whole run, so a
call that overflowed on a derived form (the canonical tautomer) is also skipped for the
structure as drawn.

Two deliberate C++ exceptions are now avoided before the call, because an exception that
escapes the engine retires it. The V2000 writer is not asked to write more than 999 atoms
or bonds (the derived interpretations decline instead). The JSON writer is not asked to
describe an empty molecule (identifiers return `undefined`).

**The one limit.** On the 8 MB stack, the SMILES and SMARTS writers (`get_smiles`,
`get_cxsmiles`, `get_smarts`, `get_cxsmarts`) and `get_canonical_tautomer_molblock`
still overflow the JavaScript engine's own call stack on deep chains. In Node 26 (V8), a
2,800-atom chain worked for all five; 2,900 failed for `get_cxsmiles` and the tautomer, and
3,001 for all five (a clean `RangeError`, which the guard would also catch; the limit spares
the restart). So for those calls only, a structure whose longest
chain can exceed `RDKIT_CHAIN_ATOM_LIMIT` (2,100 atoms) is refused before the call with
`RdkitStructureTooLargeError`, for example "This structure is too large for SMILES in this
version of ChemDraft (a chain of up to 3,001 atoms; the limit is 2,100)." The chain length
is an upper bound on the longest simple path, computed from the engine's JSON only when the
molecule has more than 2,100 atoms. It is exact for chains and trees; a ring system counts
all its atoms. For chains and trees this refuses nothing that worked on 1.2.4: those calls
overflowed the 64 KB stack beyond about 1,011 atoms of depth, and a tree whose longest path
is over 2,100 atoms is more than 1,050 atoms deep from any root. A large, compact fused-ring
system can be refused although it worked: `'C12CCCCC(CCCC1)(CCCC2)'.repeat(151)` (2,114
atoms) gave its SMILES on 1.2.4 in under a second and is refused here, because its ring
system counts as a chain of all its atoms. No other call is limited. InChI refuses more
than 1,023 atoms on its own, returning an empty string.

**Measured times** (Apple silicon, Node 26, one child process per cell, killed at 60 s;
`node --import tsx packages/rdkit-adapter/src/measureEngineLimits.mjs`). "Validate" is the
desktop's path, `createRdkitAdapter().analyzeStructure`, the full method suite. "Next"
is toluene's SMILES read on the same engine right after. The 1.2.4 column ran the 1.2.4
adapter code on the 64 KB stack.

| Structure | Call | 1.2.4 (64 KB) | ms | next | 1.2.5 (8 MB + guard) | ms | next |
| --- | --- | --- | ---: | --- | --- | ---: | --- |
| Chain, 1,000 C | `get_mol` (molfile) | ok | 22 | ok | ok | 27 | ok |
| Chain, 1,000 C | `get_mol` (SMILES text) | ok | 19 | ok | ok | 22 | ok |
| Chain, 1,000 C | `get_smiles` | ok | 40 | ok | ok | 47 | ok |
| Chain, 1,000 C | `get_inchi` | ok | 63 | ok | ok | 81 | ok |
| Chain, 1,000 C | canonical tautomer | empty string | 53 | ok | empty string | 65 | ok |
| Chain, 1,000 C | Validate (full suite) | "Invalid" (1 method threw) | 367 | ok | valid | 558 | ok |
| Chain, 2,000 C | `get_mol` (molfile) | ok | 25 | ok | ok | 33 | ok |
| Chain, 2,000 C | `get_mol` (SMILES text) | **trap**: memory access out of bounds | 17 | **trap** | ok | 39 | ok |
| Chain, 2,000 C | `get_smiles` | **hang** (killed at 60 s) | 60,005 | — | ok | 101 | ok |
| Chain, 2,000 C | `get_inchi` | empty string | 33 | ok | empty string | 41 | ok |
| Chain, 2,000 C | canonical tautomer | **hang** (killed at 60 s) | 60,005 | — | empty string | 113 | ok |
| Chain, 2,000 C | Validate (full suite) | **trap**: memory access out of bounds | 771 | **trap** | valid | 980 | ok |
| Chain, 3,001 C | `get_mol` (molfile) | ok | 28 | ok | ok | 30 | ok |
| Chain, 3,001 C | `get_mol` (SMILES text) | **trap**: memory access out of bounds | 18 | **trap** | ok | 23 | ok |
| Chain, 3,001 C | `get_smiles` | **hang** (killed at 60 s) | 60,005 | — | refused: too large for SMILES | 44 | ok |
| Chain, 3,001 C | `get_inchi` | empty string | 63 | ok | empty string | 47 | ok |
| Chain, 3,001 C | canonical tautomer | **trap**: memory access out of bounds | 190 | **trap** | refused: too large for the tautomer | 43 | ok |
| Chain, 3,001 C | Validate (full suite) | **trap**: function signature mismatch | 2,074 | **trap** | valid | 1,830 | ok |
| Chain, 5,000 C | `get_mol` (molfile) | ok | 46 | ok | ok | 38 | ok |
| Chain, 5,000 C | `get_mol` (SMILES text) | **trap**: memory access out of bounds | 28 | **trap** | ok | 29 | ok |
| Chain, 5,000 C | `get_smiles` | **trap**: memory access out of bounds | 471 | **trap** | refused: too large for SMILES | 61 | ok |
| Chain, 5,000 C | `get_inchi` | empty string | 106 | ok | empty string | 85 | ok |
| Chain, 5,000 C | canonical tautomer | **trap**: memory access out of bounds | 461 | **trap** | refused: too large for the tautomer | 54 | ok |
| Chain, 5,000 C | Validate (full suite) | **trap**: function signature mismatch | 11,475 | **trap** | valid | 5,917 | ok |
| 13 × 10 sheet, 306 C | `get_mol` (molfile) | ok | 82 | ok | ok | 25 | ok |
| 13 × 10 sheet, 306 C | `get_smiles` | ok | 73 | ok | ok | 29 | ok |
| 13 × 10 sheet, 306 C | `get_inchi` | ok | 59 | **trap** | ok | 43 | ok |
| 13 × 10 sheet, 306 C | canonical tautomer | ok | 61 | ok | ok | 42 | ok |
| 13 × 10 sheet, 306 C | Validate (full suite) | "Invalid" (2 methods threw) | 506 | **trap** | valid | 394 | ok |
| 14 × 10 sheet, 328 C | `get_mol` (molfile) | ok | 38 | ok | ok | 24 | ok |
| 14 × 10 sheet, 328 C | `get_smiles` | ok | 44 | ok | ok | 29 | ok |
| 14 × 10 sheet, 328 C | `get_inchi` | ok | 51 | **empty SMILES** | ok | 42 | ok |
| 14 × 10 sheet, 328 C | canonical tautomer | ok | 53 | ok | ok | 44 | ok |
| 14 × 10 sheet, 328 C | Validate (full suite) | valid | 505 | **empty SMILES** | valid | 445 | ok |

"empty string" from InChI is InChI's own refusal beyond 1,023 atoms, and from the
tautomer call it is RDKit's own decline; both are ordinary results, unchanged. The
1.2.4 Validate failures are the damage described above: "function signature mismatch"
and "table index is out of bounds" are traps on overwritten data. The 14 × 10 sheet
"passed" on 1.2.4 but left the engine writing an empty SMILES for toluene. Validate of
the 5,000-atom chain still takes about 6 s, against 11.5 s to a trap on 1.2.4. It is not
refused, because a branched structure of that size with short chains works on 1.2.4 and
would be refused by any atom-count limit. No call
measured here overflows the 8 MB WASM stack itself.

Engine start-up in Node (three fresh processes each, the first `get_mol` included): the
first instance takes about 44 ms before and after. A later instance took 17-19 ms on
1.2.4, which read and compiled the bytes again. On 1.2.5 it takes 9.6-9.7 ms, because it
reuses the loader's compiled module. Unmeasured in WebKit and WebView2.

## Consumers

The desktop app uses the adapter in its analysis and conformer workers, and the
loader above supports those workers. Other production desktop importers are
[`MainWindow.tsx`](../../apps/desktop/src/MainWindow.tsx),
[`analysisClient.ts`](../../apps/desktop/src/analysisClient.ts),
[`moleculeSmiles.ts`](../../apps/desktop/src/moleculeSmiles.ts),
[`smilesListPaste.ts`](../../apps/desktop/src/smilesListPaste.ts), and the plugin
integration modules
[`plugins/pluginChemistry.ts`](../../apps/desktop/src/plugins/pluginChemistry.ts)
and [`plugins/pluginStructureRecognition.ts`](../../apps/desktop/src/plugins/pluginStructureRecognition.ts),
which both route their dynamic adapter imports through `loadRdkitWithAppLoader` in
[`plugins/rdkitAppLoader.ts`](../../apps/desktop/src/plugins/rdkitAppLoader.ts). It
registers the app's WASM loader before handing back the imported adapter.

The CLI installs the Node engines through
[`packages/chemdraft-cli/src/engine.ts`](../chemdraft-cli/src/engine.ts).
[`packages/chemdraft-cli/src/commands/analyze.ts`](../chemdraft-cli/src/commands/analyze.ts)
uses `analyzeStructureDetailed`; the CLI's document and export modules and its reaction
command also import adapter entry points or types.
`packages/document-workflow-core/src/moleculeSmiles.ts` exposes the
`ComputeStructureIdentifiers` type at the package boundary rather than loading the
engine itself.

## Dependencies and boundary

This package depends on `@chemdraft/analysis-core`,
`@chemdraft/chemistry-adapter`, and `@chemdraft/isospec-adapter`. The dependency
direction is deliberate: `@chemdraft/isospec-adapter` must never depend on this
package. `src/envelope.ts` builds isotope-envelope results by combining RDKit-derived
composition with IsoSpec distribution data; that builder belongs here, not in the
IsoSpec adapter. The adapter must not add a second chemistry interpretation engine;
AGENTS.md §8 Analysis and prediction claims keeps composition, charge, and mass with
RDKit.

## Vendored build and licence

`vendor/` contains `RDKit_minimal.js`, `RDKit_minimal.wasm`, the eight local patches,
[`BUILD.md`](vendor/BUILD.md), and
[`RDKit-LICENSE.txt`](vendor/RDKit-LICENSE.txt), as well as the pKa-model assets.
`vendor/BUILD.md` is the rebuild record for the custom MinimalLib artifact, including
its pin, patches, build procedure, and artifact hashes. The RDKit licence file is the
full licence text for the vendored build.

RDKit MinimalLib and IsoSpec have entries in the repository
[`NOTICE`](../../NOTICE) and
[`dependency inventory`](../../docs/architecture/dependency-inventory.md). Any new
vendored binary must update both records in the same change, following
AGENTS.md §4.7 Licensing and redistribution.

## Testing

Run this package's unit and real-engine suites with:

```bash
pnpm vitest run packages/rdkit-adapter/src
```

The root Vitest configuration includes `packages/**/*.test.ts`, so it includes both
plain `*.test.ts` files and `*.real.test.ts` files. Plain tests cover pure helpers,
contracts, and loader behavior without necessarily initializing RDKit. Suites that
need the engine install `installRealRdkitModuleLoader` in their setup, then run the
vendored RDKit and IsoSpec builds through Node; suites that reset the adapter pair
that setup with `resetRdkitForTesting`. AGENTS.md §14 Testing and verification expects
every meaningful change to add or update tests in its area.
