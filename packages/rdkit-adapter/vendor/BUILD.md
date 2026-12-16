# Building the custom RDKit MinimalLib WASM (Spin 3D fast embed)

The stock `@rdkit/rdkit` MinimalLib exposes **2D coordinates only** — no 3D
embedding. This is a *patched* MinimalLib that adds two `JSMol` methods —
`generate_3d_embed` and `optimize_3d_conformer` — and links RDKit's conformer +
force-field libraries into the JS (Embind) target. ETKDGv3 embedding is the Spin 3D
fast-embed engine (replacing OpenChemLib's ~45 s embed; see
`docs/benchmarks/spin3d-rdkit-native-spike.md` — native RDKit does it in ~1 s).

The committed artifact was rebuilt on **2026-10-26** with patches **0001-0008**.
The compile needs Docker + Emscripten (multi-GB, long); everything needed to reproduce it is pinned here.

## Pin
- RDKit tag: **`Release_2026_03_3`**
- Commit: **`e74e7b0a5a2fc4e7f77c04ec26a61d4b8edbf22f`**
- Matches the native-spike RDKit version (algorithm parity with the recorded benchmark).
- License: **BSD-3-Clause** — bundle RDKit's `license.txt` next to the artifacts.

## Stack size at run time (no rebuild)
The committed artifact was linked with Emscripten's default **64 KB** stack (global 0, the stack
pointer, starts at 2,215,664; the stack ends at 2,150,128, directly above the static data). No recipe
here sets `-sSTACK_SIZE`, and there is no runtime overflow check, so deep SMILES/tautomer recursion
(about 1,011 chain atoms) and InChI on dense stereo (about 250 stereocenters) wrote over static data and
damaged the instance for the rest of the session.

Since 1.2.5 this is fixed at load time, not by rebuilding: every loader goes through
`createLargeStackRdkitLoader` (`src/engineStack.ts`), which adds one export of global 0 to the bytes **in
memory**, then allocates 8 MB with the engine's own `malloc` and moves the stack pointer to the top of
that block before the first call. The files and the hashes below are unchanged. The step checks the
pinned shape (global 0 a defined, mutable i32; the glue's `assignWasmExports` naming the memory,
`_malloc` and `_emscripten_stack_get_end` exports) and refuses to load otherwise.

**On the next rebuild**, add `-sSTACK_SIZE=8MB` to the link flags, then remove or adapt the loader step
(it would otherwise reserve a second 8 MB block), and re-run `src/measureEngineLimits.mjs` and
`src/engineGuard.real.test.ts`.

## Patches (`./patches/`, apply with `patch -p1` from the rdkit repo root)
| Patch | Effect |
|---|---|
| `0001-…CMakeLists.txt.patch` | Adds `DistGeomHelpers;ForceFieldHelpers;DistGeometry;ForceField;Alignment` to `MINIMAL_LIB_LIBRARIES` (the `RDKit_minimal` Embind target — these were CFFI-only before). |
| `0002-…minilib.h.patch` | Declares `generate_3d_embed` / `optimize_3d_conformer` on `JSMolBase`. |
| `0003-…minilib.cpp.patch` | Implements them: `addHs` → `EmbedMolecule(ETKDGv3, {seed,maxIterations,timeout,enforceChirality,useRandomCoords})`; `MMFF/UFFOptimizeMolecule`. Returns the JSON payload below. |
| `0004-…jswrapper.cpp.patch` | Registers both methods in `class_<JSMolBase>("Mol")`. |
| `0006-minimallib-tpsa-includeSandP.patch` | Adds an optional details-JSON argument to `get_descriptors` and honours `{"includeSandP":true}` by recomputing **only** `tpsa` through RDKit's own `calcTPSA(m, force, includeSandP)`. Every other descriptor stays exactly as `Descriptors::Properties` produced it. Without it the Properties calculator hard-codes `includeSandP=false`, so every sulfonamide and phosphate reads low with no way to ask for the other convention (docs/plans/PLANS.md §7). Touches `common.h`, `minilib.h`, `minilib.cpp`, `jswrapper.cpp`; the embind registration follows the existing `get_morgan_fp` `select_overload` idiom. |
| `0007-minimallib-canonical-tautomer-MolStandardize.patch` | Links `MolStandardize` into `MINIMAL_LIB_LIBRARIES` and adds `JSMolBase::get_canonical_tautomer_molblock()`, which runs `MolStandardize::TautomerEnumerator::canonicalize` (default scoring, Sitzmann et al. JCAMD 24:521 2010) and returns the result as a V2000 molblock, or `""` on failure. MinimalLib ships no tautomer support at all, so without this the pKa ladder was built from whichever tautomer was drawn — and 4- vs 5-methylimidazole, which are ONE substance sharing a tabulated pKa of 7.5, scored 7.48 and 7.69 with their N-H values 0.39 apart. Touches the same four files as `0001–0004`; the embind registration follows the `generate_3d_embed` idiom. Verified to apply cleanly **in sequence after `0001–0006`** against a pristine checkout of the pinned commit. |
| `0008-minimallib-interfrag-optimize-minilib.cpp.patch` | Adds optional boolean `ignoreInterfragInteractions` to `optimize_3d_conformer` details and forwards it to both `UFFOptimizeMolecule` and `MMFFOptimizeMolecule`. Defaults to `true`, preserving the previous behavior; `false` enables interfragment nonbonded interactions so overlapping disconnected fragments can separate. Without it the optimizer ignores interfragment contacts even when the caller requests them. Touches only `minilib.cpp`, with no new method registration or linked library. Verified by value for MMFF94s and UFF in `src/interfragOptimize.real.test.ts`, with byte-for-byte default-path regression coverage in `src/optimizeDefault.real.test.ts`. |
| `0005-build-freetype-mirror-…patch` | Build-env fix: points the deps Dockerfile's FreeType download at a SourceForge mirror (the pinned savannah.gnu.org URL was returning 502). FreeType 2.13.3 is statically linked into the shipped `RDKit_minimal.wasm` (RDKit MinimalLib builds with `RDK_BUILD_FREETYPE_SUPPORT=ON` against static `libfreetype.a`); it is used only for MolDraw2D SVG fonts, unrelated to 3D embedding. ChemDraft elects the FreeType Project License (FTL); see NOTICE and the dependency inventory. |

`0001–0004` were generated by diffing the pinned source files and verified to apply
cleanly (`patch -p1 --dry-run`); `0005` patches the build's deps Dockerfile. `0006` was
generated the same way and verified to apply **in sequence after `0001–0005`** against a
pristine checkout of the pinned commit.

## Patch budget
**Eight patches.** docs/plans/PLANS.md §7 tracks this deliberately: every patch is a rebuild obligation, and
a tenth is a maintenance smell. Record the count in
`docs/architecture/dependency-inventory.md` whenever it changes.

> ✅ **All eight patches are in the committed artifact** as of the 2026-10-26 rebuild; the first seven
> were in the 2026-08-05 one and the first six in the 2026-07-30 one. In the earlier builds, the two that had
> been pending — `0003`'s `useRandomCoords` and `0006`'s `includeSandP` — were verified live by
> running one probe script against the old and new binaries with nothing else changed:
>
> | Probe | Pre-rebuild artifact | Committed artifact |
> |---|---|---|
> | `CS(=O)(=O)C` tpsa, no flag | 34.14 | 34.14 |
> | `CS(=O)(=O)C` tpsa, `{"includeSandP":true}` | 34.14 (**argument ignored**) | **42.52** |
> | sulfamethoxazole tpsa, `{"includeSandP":true}` | 98.22 (**ignored**) | **106.60000000000001** |
> | every non-TPSA descriptor under the flag | unchanged | unchanged |
> | `generate_3d_embed` coords, `useRandomCoords` false vs true | identical (**ignored**) | **differ** |
>
> The S-included 106.60000000000001 independently matches the OpenChemLib value already recorded for
> sulfamethoxazole in `packages/analysis-core/src/propertyCorpus.ts` — two engines agreeing on the
> convention, not just a number that moved.
>
> **`detectEngineCapabilities` still probes by value, not arity, and must keep doing so.** The
> pre-rebuild binary did not *reject* the extra argument, it silently ignored it, so "did the call
> succeed" would have reported patch `0006` as present and labelled an S-excluded number with the
> S-included convention. Any future artifact that lags the patch set fails identically.
>
> **Why `useRandomCoords` exists** (patch `0003`): ETKDG's default eigenvalue-decomposition start
> *fails* to embed large, flexible molecules — a ~234-heavy-atom peptide returns no conformer
> (verified: native RDKit 2026.03.3 `EmbedMolecule` returns -1 with `useRandomCoords=False`, succeeds
> with `True`). `packages/rdkit-adapter/src/conformer.ts` retries failed embeds with
> `useRandomCoords:true`, and that retry is now effective. Note that
> `docs/benchmarks/offending-chemdraft.mol` is **not** that peptide — it is a 64-heavy-atom ladder
> polyether that embeds either way, so it demonstrates the flag is *read* (coordinates differ) but
> cannot demonstrate the rescue. The peptide is not in the repo.

### Patch 0008 probe (2026-10-26)

`src/interfragOptimize.real.test.ts` embeds benzene + ethane with seed 42, retains explicit Hs,
then translates the whole ethane fragment by a fixed offset so the closest heavy-atom contact is
**1.868154 Å**. This models a realistic overlapping embed, with the start asserted between 1.5 and
2 Å. Each optimizer call reparses the identical starting geometry, with `maxIters:2000`:

| Force field | Default / explicit `true` closest contact (Å) | `ignoreInterfragInteractions:false` closest contact (Å) | Default / false energy (kcal/mol) |
|---|---|---|---|
| MMFF94s | 1.906983 | 4.115202 | 11.492602 / 10.222469 |
| UFF | 1.907061 | 3.811228 | 10.686007 / 7.910715 |

All four report `status:"converged"`. The tests require a >1 Å change from the default and a
**>2.5 Å** enabled contact for both fields; omitted and explicit `true` results must be byte-identical.
`src/optimizeDefault.real.test.ts` separately compares the entire default-path JSON with pre-0008
goldens for MMFF94, MMFF94s, and UFF.

The original fixture placed ethane almost on top of benzene (**0.538516 Å** initial contact).
UFF with `false` converged at **1999.744662 kcal/mol**, **2.447270 Å** closest contact, and a benzene
C–C bond stretched to **2.298763 Å**; with `true`, it converged at **10.686007 kcal/mol** and
**0.568735 Å**. Increasing `maxIters` from 2,000 to 10,000 and 50,000 gave identical results.
This supports a pathological, distorted local minimum under UFF's interfragment repulsion, rather
than an unread flag or exhausted iteration budget. MMFF94s escaped even that start (4.115187 Å).
The payload's `forceField.iterations` reports the requested budget (2,000 / 10,000 / 50,000), **not**
the number of steps actually taken. Realistic 1.868154 Å starts also gave unchanged results at those
larger budgets. This test demonstrates separation for the stated fixture, not a guarantee for all embeds.

## Build
Colima with the default profile: 6 CPU, 10 GiB RAM, 60 GiB disk (`colima start`).
The 2026-10-26 rebuild reused the cached Docker deps image; stage 3 took ~12 minutes and
upstream `tests.js` passed as the build gate.

```bash
# 1. Fetch the pinned commit and apply our patches. A depth-1 fetch of the exact SHA is enough
#    (~300 MB) — a full clone is not needed, and a smaller context speeds up step 2.
git init rdkit-src && cd rdkit-src
git remote add origin https://github.com/rdkit/rdkit.git
git fetch --depth 1 origin e74e7b0a5a2fc4e7f77c04ec26a61d4b8edbf22f
git checkout FETCH_HEAD
printf '.git\n' > .dockerignore
for p in /path/to/packages/rdkit-adapter/vendor/patches/*.patch; do patch -p1 --forward < "$p"; done
rm -f Code/MinimalLib/*.orig     # patch leaves these behind; keep them out of the build context

# 2. Build. `docker compose` and `docker build -o` both require buildx, which is NOT installed
#    here — run the three stages as plain `docker build` calls against the classic builder instead.
cd Code/MinimalLib/docker

#    2a. deps (emsdk + boost + freetype + zlib). SKIP THIS if `rdkit-minimallib-deps:latest` already
#        exists — it is the multi-hour stage, it is what patch 0005 fixes, and nothing in patches
#        0001-0004/0006-0008 touches it. Stage 2 only needs the tag to resolve. (Skipped on 2026-08-05:
#        the cached image was reused and stage 3 took ~25 minutes, MolStandardize being new to link.)
docker build --target deps-stage -t rdkit-minimallib-deps:latest -f Dockerfile_1_deps .

#    2b. copy the patched source in (fast)
docker build --target local-src-stage -t rdkit-minimallib-rdkit-src:latest \
  -f Dockerfile_2_rdkit_copy_from_local ../../..

#    2c. compile (the long one; upstream hard-codes `make -j2` — leave it, an OOM restarts the
#        whole RUN layer from zero). Ends by running upstream's own tests.js as a gate.
docker build -t rdkit-minimallib:latest \
  --build-arg "EXCEPTION_HANDLING=-fwasm-exceptions" -f Dockerfile_3_rdkit_build .

# 3. Export. `Dockerfile_4_rdkit_export`'s `-o` needs buildx; without it, copy out of a container.
#    The final image is FROM scratch, so `docker create` needs a placeholder command even though the
#    container is never started.
docker create --name=rdkit-export rdkit-minimallib:latest /placeholder
docker cp rdkit-export:/RDKit_minimal.js   ./out/
docker cp rdkit-export:/RDKit_minimal.wasm ./out/
docker rm rdkit-export
```
> ⚠️ Do not pipe the build through `tee` and trust `$?` — you get **tee's** exit status, so a failed
> stage looks like success. Check the log tail, or set `pipefail`.

## Vendor + pin the output
```bash
cp out/RDKit_minimal.js   packages/rdkit-adapter/vendor/RDKit_minimal.js
cp out/RDKit_minimal.wasm packages/rdkit-adapter/vendor/RDKit_minimal.wasm
cp rdkit-src/license.txt  packages/rdkit-adapter/vendor/RDKit-LICENSE.txt
shasum -a 256 packages/rdkit-adapter/vendor/RDKit_minimal.{js,wasm}
```
Record the `.wasm` hash **both** here and in `PINNED_RDKIT_WASM_SHA256`
(`packages/rdkit-adapter/src/methods.ts`). `methods.test.ts` checks this file, the constant, and the
bytes on disk against each other, so forgetting either one is a test failure rather than a silent
provenance lie.

- `RDKit_minimal.js` (104,624 bytes) SHA-256: `c2b2d83f30eb3c7de81c8dba85bcb5a7889af5c5180f4ac404bd56414b2b8867`
- `RDKit_minimal.wasm` (7,659,098 bytes) SHA-256: `b28002c9f9548639f2fabeeee5930ea2aee3032126e4a5361bd2a41fdb3f9374`
- Built 2026-10-26 from `Release_2026_03_3` (+ patches 0001-0008) via Colima/Docker. The wasm grew
  185 bytes from the previous 7,658,913-byte artifact (SHA-256 `66dab556e9d55708ce67afbf71e9853ed5fda217a9330961722f838f38836bf0`).
- The `.wasm` is committed directly (7.7 MB; no Git LFS in this repo).
- **The `.js` did NOT move in the 2026-10-26 build**: it is byte-identical to the previous glue.
  Adding this C++ option needs no new import or export, consistent with the rule that adding
  methods/options does not itself alter the glue.
- **The `.js` MOVED in the 2026-08-05 build**, having been byte-identical from 2026-06-15 through
  2026-07-30. That was flagged here as a signal worth understanding before vendoring, so it was:
  diffing the glue shows exactly two changes, and neither is an emsdk move. `___syscall_ioctl` is
  newly present — MolStandardize pulls in code that calls it, so Emscripten now emits that shim, which
  is the whole 1.7 KB — and every import/export letter assignment shifted by one (`U`→`V`, `V`→`W`, …)
  because Emscripten mangles those by index and there is now one more import. No emscripten version
  string differs. So the rule stands with a correction: adding C++ *methods* does not alter the glue,
  but linking a new *library* can, when that library needs a syscall the old link did not.
- Loading the vendored `.js` from Node with `require()` fails (`initRDKitModule is not a function`):
  the package is `"type": "module"`, so a `.js` under it is treated as ESM and `module.exports` never
  runs. Copy it somewhere neutral first, or import it as ESM.

## Smoke test (gate before integrating)
With Node, load the artifact and embed the exact offending molfile and confirm it
matches the native spike (≤ a few seconds, all stereo preserved):
```js
const initRDKitModule = require("./RDKit_minimal.js");
const fs = require("node:fs");
initRDKitModule().then((RDKit) => {
  const molblock = fs.readFileSync("docs/benchmarks/offending-chemdraft.mol", "utf8");
  const mol = RDKit.get_mol(molblock);
  const t = Date.now();
  const embed = JSON.parse(mol.generate_3d_embed(JSON.stringify({ seed: 42, timeoutSeconds: 10 })));
  console.log("embedOk", embed.embedOk, "ms", Date.now() - t,
              "engineAtoms", embed.coords3dByEngineAtom.length / 3,
              "addedH", embed.generatedHydrogenEngineAtoms.length);
  // refine re-derives a pristine copy from the embed molblock (no long-lived handle):
  const work = RDKit.get_mol(embed.molblock, JSON.stringify({ removeHs: false }));
  const refined = JSON.parse(work.optimize_3d_conformer(JSON.stringify({ forceField: "mmff94", maxIters: 200 })));
  console.log("ff", refined.forceField);
  work.delete();
  mol.delete();
});
```
Then run the *worker-realistic* benchmark (the real gate): load the `.wasm` the way the
app will (Vite `?url` import in `conformerWorker.ts`) and measure WASM init / first /
warmed embed — target warmed embed ≤ 2–3 s (hard cap 5 s).

## JSON payload contract (consumed by `packages/rdkit-adapter/src/conformer.ts`)
`generate_3d_embed(detailsJson)` and `optimize_3d_conformer(detailsJson)` return:
```jsonc
{
  "embedOk": true,                       // false => embed/timeout/FF-setup failed; fall back per policy
  "coords3dByEngineAtom": [x0,y0,z0,…],  // ENGINE-atom order, length nEngine*3, y-up frame
  "engineToOriginalAtom": [0,1,2,-1,…],  // -1 = RDKit-added H/extra (read from the per-atom prop)
  "generatedHydrogenEngineAtoms": [64,…],
  "molblock": "…3D engine-order molblock…",  // generate_3d_embed ONLY — pristine copy for refine
  "forceField": { "name":"MMFF94", "status":"converged|not-converged|setup-failed",
                  "energy": -12.3, "iterations": 200 } // optimize_3d_conformer ONLY
}
```
- `details` for embed: `{ seed, maxIterations, timeoutSeconds }`.
- `details` for optimize: `{ forceField, maxIters, ignoreInterfragInteractions? }`.
  `forceField` is `"mmff94"|"mmff94s"|"uff"`; `ignoreInterfragInteractions` is an optional boolean,
  default `true`. Set it to `false` to enable interfragment nonbonded interactions (patch `0008`).
- The adapter scatters `coords3dByEngineAtom` onto original atoms via
  `engineToOriginalAtom` (stored from the embed). On the refine copy the atom props are
  absent, so its `engineToOriginalAtom` is all `-1` and is ignored — the adapter reuses
  the embed's mapping (engine atom order is identical because the refine re-parses the
  embed molblock).
- The payload is **plain data** (structured-clone-safe). No `JSMol` handle is kept on the
  JS side between calls — each `get_mol` is `.delete()`d within the call, so there is no
  WASM-heap lifecycle to leak.
