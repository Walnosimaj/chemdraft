# Local MolScribe OCSR Engine

ChemDraft's MolScribe integration is an optional, host-managed local engine. It is the native half of
image-to-structure recognition; the TypeScript half (the recognizer plugin and its review flow) calls
the commands below. Nothing is downloaded or started at application startup. The main window must
first obtain explicit user confirmation and invoke `ocsr_engine_install`; recognition remains
proposal-only in the plugin workflow (AGENTS.md §7, §8).

The recognizer plugin itself is not bundled: it is the official MolScribe OCSR plugin, installed from
`jgassens/ChemDraft-MolScribe-Plugin` through Add or Remove Plugins. The engine outlives the plugin —
uninstalling the plugin while the engine is installed asks once whether to remove the engine too, and
the manager's engine row is shown only while the plugin is installed.

## One-click install from the catalog

A catalog entry that needs the engine says so as data — `requiresEngine: "structureRecognition"` in
`OFFICIAL_PLUGIN_CATALOG` (`pluginUpdates.ts`) — and the plugin manager keys only on that, never on a
plugin id. For such an entry the single **Install** button does both installs:

1. The package review states, before the user confirms, that the local recognition engine comes too:
   about 1.5 GB to download, the free space it needs, and the free space now (status is re-read when
   the review opens). It warns if space is short; it says so instead when the engine is already
   installed or the computer is unsupported.
2. Confirming installs the plugin, then immediately starts the engine install in the plugin's row,
   with the same progress display as the first-use dialog.
3. If the engine install fails or is canceled, the plugin stays installed. The row names the error in
   plain words and offers **Install engine again** as a full-size button. The engine row never uses a
   text link: **Install engine**, **Cancel install** and **Remove engine** are all ordinary buttons.

The first-use dialog (opened when recognition runs without an engine) remains the fallback path, and
shares the same install: if one is already running it shows that one and continues when it finishes.

## Install progress

The install belongs to `StructureRecognitionController`, which lives as long as the plugin runtime —
not to whichever window started it. Closing and reopening Add or Remove Plugins therefore shows the
same install still running (`getInstallRun()`), never a second Install. If the webview itself lost that
state (a reload), `ocsr_engine_status` still reports `installing` with the host's latest `progress`
event and `installElapsedMs`, and the controller follows it by polling status every 500 ms until the
install ends.

Every phase shows **Step N of 5**, an overall bar, the elapsed time, and for the current step either a
byte bar ("X MB of Y MB") or, when a step reports no bytes, how long it usually takes. The overall bar
weights steps by size: uv ≈ 20 MB, Python ≈ 40 MB, packages ≈ 1.2 GB, model 0.19 GB, verify small
(`structureRecognitionInstallProgress.ts`). The overall bar must never move backwards, which a Rust
test checks by replaying a scripted install through the same weights. That is why the ~5.7 MB
MolScribe source download, which runs inside the packages step, reports its progress as text only
("Downloaded 2.1 of 5.7 MB.") with no byte counts: the UI reads bytes in a step as that step's
fraction, so a finished 5.7 MB download would put the bar at ~86% before the 1.2 GB package estimate
pulled it back to ~4% (weights total about 1.46 GB, of which the 60 MB before the packages step is
~4%).

uv prints no byte counts when not attached to a terminal, so the two uv steps are **estimated** in Rust
(`src/local_engine/progress.rs`): while `uv python install` runs, the growth of `python/` and the uv cache is measured
every 500 ms against about 75 MB; while `uv pip install` runs, the growth of the uv cache and the venv
against about 1.2 GB. The estimate is monotonic, is capped at 99% while the step runs, and only the
step's successful exit reports 100%; such events carry `estimated: true` and the UI labels them
"(estimated)". The expected totals come from one macOS arm64 install and only drive the bar. Events
reach the webview at most about four times a second (a new phase or a completed byte count always
passes); the status snapshot sees every event.

Code: `apps/desktop/src-tauri/src/` — `ocsr_engine/mod.rs` (commands and state),
`local_engine/install.rs` / `ocsr_engine/install.rs` (installer),
`local_engine/progress.rs` / `ocsr_engine/progress.rs` (install progress estimates),
`local_engine/process.rs` / `ocsr_engine/process.rs` (sidecar lifetime),
`ocsr_engine/protocol.rs` (JSON Lines), `local_engine/platform.rs` / `ocsr_engine/platform.rs` (per-OS seam),
`local_engine/pins.rs` / `ocsr_engine/pins.rs` (every supply-chain pin),
`local_engine/receipt.rs` / `ocsr_engine/receipt.rs` (the install receipt and its versions),
`ocsr_engine/upgrade.rs` (in-place receipt upgrade). Sidecar: `apps/desktop/src-tauri/resources/ocsr/`.

## Installed layout

The engine lives under the platform application-data directory:

```text
ocsr-engine/
  uv | uv.exe                pinned uv, extracted from its verified archive
  python/                    uv-managed Python 3.10 (UV_PYTHON_INSTALL_DIR)
  python-bin/, uv-state/     uv's executable links and state, kept inside the tree
  venv/                      isolated MolScribe environment
  requirements.txt           the hash-locked package set (copied from resources/ocsr/)
  swin_base_char_aux_1m.fp16.pth
                             pinned float16 model (an engine installed before it
                             holds swin_base_char_aux_1m.pth, the float32 one)
  install.json               receipt: schema version, every pin, install date and size
```

Only three names are ever touched, all siblings in the app-data directory: `ocsr-engine/`,
`ocsr-engine.partial/` (staging) and `ocsr-engine.previous/` (a working install set aside during a
reinstall).

A quit or crash mid-install leaves `ocsr-engine.partial/` behind (it can be gigabytes). At launch a
background thread removes it, and removes `ocsr-engine.previous/` too when `ocsr-engine/` is a healthy
install (receipt matches the pins, layout verifies); beside a missing or broken install the set-aside
tree may be the only working engine, so it is left alone. An install or uninstall started meanwhile
waits for the sweep: all three take one staging lock before touching these directories.

## Install transaction

1. **Check disk.** At least 3.0 GB free on the app-data volume, or `insufficientDisk` before anything
   is created.
2. **Stage.** A stale `ocsr-engine.partial/` is removed and a fresh one created. From here on, any
   failure or cancellation deletes it.
3. **uv.** The platform's uv archive is streamed from the GitHub release, SHA-256 verified, and only
   then opened; only the `uv`/`uv.exe` entry is extracted. A `uv` on `PATH` is never used.
4. **Python.** `uv python install 3.10`, then `uv venv --python 3.10 --python-preference only-managed
   --relocatable`.
5. **Packages.** First the MolScribe source archive (GitHub, at the pinned commit; no Git needed) is
   streamed to the staging tree by Rust with the same client, stall timeout and size cut-off as the
   model, and its byte count and SHA-256 must match the pin — so a tampered archive fails in seconds,
   before PyTorch is downloaded. Then the bundled requirements file is checked against its pinned
   SHA-256 and installed with `uv pip install --require-hashes --requirement requirements.txt`: every
   package, transitive ones included, is an exact `==` pin with its archive hashes, and uv refuses
   anything unpinned, unhashed or mismatched. Last, MolScribe is installed from the verified local
   archive with `--no-deps --no-index --no-build-isolation`: its dependencies are the locked set, nothing
   is fetched, and the sdist builds with the venv's hash-locked setuptools rather than an unverified
   build environment. The archive is deleted afterwards.
6. **Model.** The float16 model (`pins::MODEL`, about 194 MB; see [Model precision](#model-precision))
   is streamed to disk with throttled progress (about one event per MB); the byte count and SHA-256
   must both match the pin, and a response that runs past the pinned size is cut off.
7. **Clean up and measure.** The download cache, temporary directory and uv archive are removed, the
   layout is checked, and the tree's size is measured for the receipt. The receipt is not written yet.
8. **Swap and relocate.** An existing `ocsr-engine/` is renamed to `ocsr-engine.previous/`, and the
   staging tree is renamed to `ocsr-engine/`. uv writes the interpreter's location as an absolute path
   — the venv's `python` link, `pyvenv.cfg`'s `home`, and the managed Python's minor-version link —
   so those paths still point into the staging directory, which no longer exists. The installer
   rewrites symlinks and directory junctions under the tree whose target lies in the staging prefix, and the `home` line,
   onto the final prefix (both the path as given and its canonical spelling). On Windows it then
   re-runs the installed uv's `venv --allow-existing` against the final tree to regenerate the
   absolute interpreter paths embedded in `python.exe` and `pythonw.exe` (see Adding Windows).
9. **Prove it, then write the receipt.** The layout is checked again and
   `python -c "import cv2, molscribe, numpy, torch, torchvision"` runs from the final location. This
   is the only check that the relocation worked, so it runs after the swap, not before. Only then is
   `install.json` written into `ocsr-engine/`, as the very last step (`commit_staged_tree` in
   `src/local_engine/install.rs`): an `ocsr-engine/` holding a current receipt is a complete, verified
   engine, and one without is an interrupted install that status never reports as installed.
   If the relocation, launcher rewrite, layout check, probe or receipt write fails or is canceled, the
   new tree is set aside and deleted and `ocsr-engine.previous/` is renamed back — a failed reinstall
   never costs the user a working engine. On success the previous tree is removed.

Every child process runs with inherited `UV_*`, `PIP_*`, `PYTHON*`, `VIRTUAL_ENV*` and `CONDA*`
variables removed and `UV_NO_CONFIG=1`, so ambient configuration cannot redirect the reviewed install
to another index, mirror or interpreter. uv's cache, temporary, state and executable-link directories
are all redirected into the staging tree, or the final tree during a Windows launcher refresh. Cancellation is a flag checked between download chunks and
every 50 ms while a uv child runs, which is then killed **with everything it started**: each child
runs in its own process group on Unix, and the whole group gets SIGKILL (on Windows, `taskkill /T /F`
with `CREATE_NEW_PROCESS_GROUP`; unverified, see Adding Windows). Killing uv alone would leave the
Python it runs for the MolScribe sdist build writing into the staging tree. The HTTP client's
60-second timeout applies to each read, not the whole transfer: a slow link finishes, a dead one
fails with `network`.

**App exit during an install.** The install thread never gets to check its flag when the app is
exiting, so exit does the killing itself: it raises the cancel flag and kills the running uv child's
process tree directly (the child's id is tracked in `RunningChild`, cleared under the same lock that
reaps it, so a recycled process id is never signalled). The staging tree it leaves is swept at the
next launch (above). Exit is handled on both `RunEvent::ExitRequested` and `RunEvent::Exit` — Cmd+Q on
macOS ends the event loop with only `Exit` — as well as main-window destruction; the shutdown is
idempotent.

`ocsr_engine_status` re-reads the receipt on every call. A missing or malformed receipt, a receipt
whose pins differ from this build's, a missing uv/interpreter/model, or a model of the wrong size is
reported as `broken` with a `detail`, never accepted silently. The model checked is the accepted model
the receipt names (see [Model precision](#model-precision)): its file name and size come from the
matched pin in `pins.rs`, never from text in the receipt. Status checks sizes, not hashes: hashing
194 MB (or 1.1 GB for an engine with the float32 model) on every status call would be too slow, and
the hash was verified before the file was kept.
A receipt from an older ChemDraft is the exception: it is checked once, in full, and upgraded in place
(see [Receipt versions](#receipt-versions-and-in-place-upgrade)).

`detail` is shown to the user as it is, so it is always plain words. A receipt that cannot be read
says "The recognition engine’s installation record is damaged. Install the engine again."; an engine
that does not match this build says "The recognition engine needs to be updated. Install the engine
again to update it." The parser's own message (`missing field … at line 17 column 1`) goes to the app
log only. The plugin manager's engine row shows a broken engine as "needs to be installed again" with
the `detail` beneath it and **Install engine again**; the first-use dialog shows the `detail` and the
same button label.

## Receipt versions and in-place upgrade

`install.json` carries `receiptVersion`. Each version is parsed by its own struct (`receipt.rs`), so an
older receipt is read, not rejected:

| Version | Written by | Shape |
| --- | --- | --- |
| 1 | installs before the hash lock (before 6635f42) | range constraints (`torchConstraint` …), no `requirementsSha256`, no `receiptVersion` |
| 2 | 6635f42 on | exact versions and the lock's SHA-256; `receiptVersion: 2` (6635f42 itself wrote no version field and is recognized by `requirementsSha256`); `upgradedInPlace: {fromReceiptVersion, upgradedAt}` when rewritten by the upgrade below |

A version newer than the build understands reads as `broken` ("installed by a newer version of
ChemDraft").

A version-1 engine may be exactly what a fresh install makes today; rejecting it, as 6635f42 did,
costs every existing user a re-download of the whole engine. Instead, the first status call that finds one starts a check
on its own thread and reports `installing` with phase `verifying` ("Checking the installation") while
it runs; the check never runs on the main thread (a synchronous Tauri command does) and never runs
twice. It takes the install's `installing` flag and staging lock, so a real install waits, uninstall
cancels it, and the startup sweep leaves the tree alone. Nothing is downloaded; Windows refreshes
the venv launchers, and the only other write is the new receipt. In order, cheapest first (`upgrade.rs`):

1. The old receipt's uv, Python and MolScribe pins equal the current ones, and its four model fields
   (revision, URL, SHA-256, size) are exactly those of one accepted model.
2. The bundled requirements file is the reviewed lock for the build target's requirements profile.
3. The installed `uv --version` is the pinned version.
4. Windows first refreshes the venv launchers using the final managed Python path (see Adding
   Windows). The platform's venv Python then runs `-I -B -c …` and imports `cv2, molscribe, numpy,
   torch, torchvision` (as the post-install check does), then prints its PEP 508 marker environment;
   its Python must be the pinned minor version. `-B` keeps it from writing bytecode into the engine.
5. The venv's packages, read from each `*.dist-info/METADATA`, equal the lock by `name==version`
   exactly: every lock entry whose marker holds for that environment is installed at its version, and
   nothing else is installed except MolScribe. A marker, variable or requirement form the evaluator
   does not understand fails the check rather than being guessed. An `.egg-info` fails it too.
6. MolScribe's `direct_url.json` names the pinned archive URL (or, for the current installer, the
   verified local archive).
7. That model's file has its pinned size and SHA-256 — hashed last, since it is the slow step. The
   new receipt records the model the engine actually holds, so a version-1 engine with the float32
   model keeps it and is never made to download the float16 one.

Name-and-version equality is enough for step 5 because PyPI never lets a published file be replaced:
the same version on the same platform is the same wheel the lock hashes. On success the receipt is
rewritten in the current format, keeping the original `installedAt` and `diskBytes`, with
`upgradedInPlace`, written to `install.json.tmp` and renamed over the old one. On failure the old
receipt is left as it was, status reports `broken` with the plain `detail` above, the technical reason
goes to the log, and the refusal is remembered for the session (cleared by an install or uninstall), so
status does not hash the model again. Cancelling the check (Cancel install, or uninstall) is remembered
the same way with its own message; a restart checks again.

The first real engine checked this way, a macOS arm64 install from 2026-09-24 with the owner's version-1
receipt, passed every step (89 distributions: the 88 lock entries that apply on that platform, plus
MolScribe) in 56 s in a debug build, most of it the model hash. To repeat that check read-only
against an installed engine that still has a version-1 receipt (the ignored test
`real_engine_passes_the_upgrade_verification_read_only`, built on macOS only, checks the engine as an
Apple-silicon Mac's and fails on an engine whose receipt is already current; it runs steps 1-7 and
asserts `install.json` is left byte for byte as it was, without writing the new receipt):

```bash
cd apps/desktop/src-tauri
CHEMDRAFT_OCSR_ENGINE_DIR="$HOME/Library/Application Support/<bundle id>/ocsr-engine" \
  cargo test --lib ocsr_engine::upgrade::tests::real_engine -- --ignored --nocapture
```

## Pins

All pins live in `src/ocsr_engine/pins.rs` / `src/local_engine/pins.rs`. Changing any of them is a deliberate, reviewed
supply-chain change that must update the affected lock under `resources/ocsr/`, NOTICE when
applicable, the dependency inventory, and this document together. The typed `RequirementsProfile`
(`src/ocsr_engine/requirements.rs`) selects the lock path, SHA-256 and package expectations from
`EngineTarget`, the Rust build target. Install resource lookup, lock verification, current receipts,
rollback health checks and legacy verification all use that profile. Tests check both locks for their
profile's SHA-256, exact pins followed by hashes, and torch, torchvision, NumPy, RDKit and both OpenCV
versions. Both generated locks and their reviewed SHA-256 pins are present.

| What | Pin |
| --- | --- |
| uv | 0.12.18, per-platform archive SHA-256 |
| Python | 3.10 (uv-managed) |
| Python packages, Apple silicon and Windows | Unchanged `resources/ocsr/requirements.txt`: 109 exact pins with SHA-256 hashes (torch 2.14.0, torchvision 0.29.0, NumPy 1.26.4, RDKit 2026.3.6, both OpenCV packages 4.11.0.86); `REQUIREMENTS_LOCK_SHA256` stays unchanged |
| Python packages, Intel Mac | `resources/ocsr/requirements-macos-x86_64.txt`, generated from its own `.in`: 88 exact pins with SHA-256 hashes, including torch 2.2.2, torchvision 0.17.2, RDKit 2023.9.6, both OpenCV packages 4.9.0.80; NumPy remains 1.26.4 and all other pins stay unchanged; separate `REQUIREMENTS_LOCK_SHA256_MACOS_X86_64` |
| MolScribe | `thomas0809/MolScribe` archive at `7296a30413eb55436702011efdff78131f66d162`, 5,727,892 bytes, SHA-256 `8e323f47…e2d6` |
| Model (installs download) | float16 conversion of `yujieq/MolScribe` revision `a0189776…`: `swin_base_char_aux_1m.fp16.pth`, 194,273,060 bytes, SHA-256 `62fc3d92…dfcb1`, from `MODEL_FP16_URL` (`github.com/jgassens/ChemDraft-MolScribe-Weights`, release `fp16-v1`) |
| Model (still accepted, never downloaded) | `yujieq/MolScribe` revision `a0189776…`, `swin_base_char_aux_1m.pth`, 1,134,940,406 bytes, SHA-256 `6f0df56f…ea1d` |
| Free disk | 3.0 GB |

### Model precision

New installs download a float16 copy of the MolScribe checkpoint (`pins::MODEL`), about 194 MB instead
of the 1,134,940,406-byte float32 original. ChemDraft made it from the pinned revision with
`scripts/ocsr/convert/convert_molscribe_fp16.py`: it keeps only `args`, `encoder` and `decoder`, rounds
every float32 tensor to float16, and its `verify` step checks that every value is bit-identical to the
original rounded to float16. Storage is float16; computation is not. MolScribe loads the weights with
`load_state_dict`, which copies them into its float32 parameters, so inference still runs in float32
(on weights rounded to float16 precision) and the sidecar is unchanged. Whether the rounding changes recognitions is measured by
`scripts/ocsr/precision-gate`, which runs the same images through both checkpoints and compares the
results.

The float32 file is still accepted (`pins::LEGACY_FP32_MODEL`), so an engine installed before the
change keeps working with no download. `pins::ACCEPTED_MODELS` lists both. A receipt names an accepted
model only when its revision, URL, SHA-256 and size are all one model's, never a mix; the file name and
size used for every check and for starting the sidecar come from that matched pin. A receipt that
names no accepted model is `broken` ("needs to be updated"), as before. Nothing downloads the float32
file again: **Install engine again** over a float32 engine downloads the float16 one, and the whole old
tree, the 1.1 GB file with it, is set aside and deleted by the usual swap. Removing
`LEGACY_FP32_MODEL` from `ACCEPTED_MODELS` is the one change that would make those engines download
again; it is not forced now because the two files differ only by the rounding the precision gate
measures, and the only gain, about 0.95 GB of disk, does not justify making every existing user
reinstall the whole engine (about 1.5 GB to download).

### The requirements lock

`resources/ocsr/requirements.in` lists what the engine needs — torch, torchvision and numpy at the
reviewed versions, MolScribe's own `install_requires` (read from its `setup.py` at the pinned commit),
and setuptools to build it. `requirements.txt` is generated from it by

```bash
uv pip compile requirements.in --universal --python-version 3.10 --generate-hashes -o requirements.txt
```

`--universal` writes one file for every platform, with environment markers on the packages only some
need (`colorama` on Windows, `uvloop` off Windows, and CUDA packages marked Linux-only, which no
supported target installs). It was first resolved on 2026-09-24 constrained to exactly what a real
macOS arm64 install had produced, so the lock reproduces that install: a fresh venv installed from it
with `--require-hashes`, plus MolScribe from the verified archive, matched the real engine's
`uv pip freeze` package for package and passed the import check. uv keeps the versions already in
`requirements.txt` when it re-locks, so re-running the command changes nothing unless `requirements.in`
changes or `--upgrade` is passed. After any re-lock, update `REQUIREMENTS_LOCK_SHA256` (taken with line
endings normalized to LF, so a CRLF checkout on Windows still matches).

A tarball cannot be hash-locked by URL, which is why MolScribe is not in the lock: Rust verifies the
archive and uv installs the local file with `--no-deps`.

### Intel Mac requirements profile

macOS x86_64 selects `requirements-macos-x86_64.txt` and its own SHA-256 pin; Apple silicon and
Windows continue using exactly the existing `requirements.txt` and hash. Python stays 3.10 and
NumPy stays 1.26.4. Five package pins differ:

- `torch==2.2.2` is the last PyTorch release with Intel Mac wheels; `torchvision==0.17.2` is
  its matching release.
- `rdkit==2023.9.6` supplies the compatible Python 3.10 Intel Mac wheel.
- `opencv-python==4.9.0.80` and `opencv-python-headless==4.9.0.80` support ChemDraft's macOS 11
  floor. The 4.11 Intel wheels require macOS 13.

`requirements-macos-x86_64.in` copies the original input with those changes and adds the remaining
exact pins from the existing lock, including transitive dependencies, to prevent unrelated upgrades.
The generated lock is committed. Re-lock from `apps/desktop/src-tauri/resources/ocsr/` with exactly:

```text
uv pip compile requirements-macos-x86_64.in --python-version 3.10 --python-platform x86_64-apple-darwin --generate-hashes -o requirements-macos-x86_64.txt
```

After any re-lock, review the lock and set `REQUIREMENTS_LOCK_SHA256_MACOS_X86_64` in
`ocsr_engine/pins.rs` to its SHA-256 with line endings normalized to LF. The current pin is
`28413a92463e53747917d84d7c469fb59b44ddcd637bb382b82f70d15e643b20`.
The lock-hash test checks that the committed file matches, and the installer never bypasses hash
verification. Checked against PyPI on 2026-11-09: every one of the 88 locked packages has an
x86_64 macOS or pure-Python wheel for Python 3.10, and the highest macOS floor is 10.16 (macOS 11).

The receipt records the selected lock's SHA-256, exact torch/torchvision/NumPy versions and the
MolScribe archive's SHA-256. Only Intel receipts also record the exact RDKit and both OpenCV
versions; Intel validation requires all three fields. On Apple silicon and Windows these optional
fields remain absent, keeping fresh and legacy-upgraded receipts byte-identical to the previous
format and existing version-2 receipts valid without a re-download. A receipt from either
requirements profile is rejected under the other, even if its uv fields are changed to match. A
legacy install is checked against the selected profile's complete lock before its receipt can be
upgraded.

**Intel recognition must be proven on a real Intel Mac.** A compatible wheel set and mocked Rust
tests do not prove model loading or image recognition. Before release, complete a clean install on
real Intel hardware (including the macOS 11 compatibility floor), load the model and recognize a
real image through the normal proposal-review flow. Also exercise
cancellation, reinstall/rollback and uninstall there. Apple silicon and Windows install and
recognition regression checks remain required; the wheel checks do not replace live platform
validation.

## Sidecar protocol (version 2)

`resources/ocsr/molscribe_sidecar.py` is bundled with the app; its heavy imports come from the
user-installed venv. It is started as `venv/bin/python -I molscribe_sidecar.py --checkpoint <model>`
(isolated mode) with `HF_HUB_OFFLINE=1` and `TRANSFORMERS_OFFLINE=1`, in the engine directory. Stdin
and stdout carry one JSON object per line; stderr is log only and is copied to the app log. Before
importing anything heavy the sidecar points file descriptor 1 at stderr and keeps a private handle
for protocol output, so a stray `print` from a library cannot corrupt a protocol line.

```json
{"type":"ready","protocol":2,"molscribeVersion":"…","torchVersion":"…"}
{"type":"fatal","code":"model_load_failed","message":"…"}
{"id":"ocsr-1","type":"recognize","imagePath":"/absolute/temporary/image.png"}
{"id":"ocsr-1","type":"progress","stage":"reading","run":1,"runsPlanned":5}
{"id":"ocsr-1","type":"result","smiles":"…","molfile":"…","confidence":0.97,"atoms":[{"index":0,"symbol":"C","x":0.41,"y":0.2,"confidence":0.99}],"bonds":[{"begin":0,"end":1,"bondType":"single","confidence":0.98}],"agreement":{"runs":5,"agreeing":5,"invalidRuns":0,"scalesPx":[800,900,1000,1100,1200]},"elapsedMs":9500}
{"id":"ocsr-1","type":"error","code":"invalid_image","message":"…"}
{"type":"shutdown"}
```

The result maps MolScribe's own output keys one-to-one: `atoms[].atom_symbol` → `symbol`, `x`/`y`
(fractions of image width and height), `bonds[].endpoint_atoms` → `begin`/`end`, `bond_type` →
`bondType` (`single`, `double`, `triple`, `aromatic`, `solid wedge`, `dashed wedge`), and each
`confidence` as given. `molfile` is MolScribe's own, except for a reading in which an abbreviation was
expanded: there it is a molfile of the expanded molecule, which the sidecar writes and checks against
`smiles` (see [The expanded molfile](#the-expanded-molfile)). A value MolScribe did not return is
`null`; nothing is filled in. An image that
Pillow cannot decode is `invalid_image`. When every run raised, the model's own error is returned as
`recognition_failed`; when runs answered but none of their SMILES parsed, `recognition_failed` carries
the plain message "The engine could not read a valid structure from this image. Try a larger or
sharper image." A malformed request line gets an `error` with `id: null`. `shutdown` or EOF on stdin
exits 0. The host refuses a protocol-1 result (no `agreement`), an unknown `agreement` field, and an
inconsistent one (`agreeing` outside `1..=runs`, `agreeing + invalidRuns > runs`, or `scalesPx` not
one entry per run). `invalidRuns` was added within protocol 2; the host reads a result without it as
reporting none.

**Result warnings** were also added within protocol 2 and are optional: a result may end with
`"warnings":[{"code":"ez_dropped_at_abbreviation","message":"…"}]`, and the sidecar omits the
field when there is nothing to say (an older sidecar never sends it, and the host reads that as no
warnings). Today there are four codes. The first, `abbreviation_expanded`, is sent whenever the
returned reading had at least one abbreviation expanded into atoms, and names the labels as MolScribe
read them ("Abbreviations expanded into atoms: MeO, Boc. Check they were read correctly."; one label:
"Abbreviation expanded into atoms: OMe. Check it was read correctly."). Labels are made plain
(printable characters, at most 16 each), deduplicated in order, and at most six are named, the rest
counted ("… and 3 more"). It replaces a note the review used to show: before the sidecar returned an
expanded molfile, the host's validator saw the label's `*` atom and said "An abbreviation or superatom
may be present; confirm that it was interpreted correctly."; with the label written out as atoms that
note is gone, so the sidecar says it instead. It comes first in the list. Two name a kind of mark the
abbreviation expansion could not keep (see [Abbreviation expansion patch](#abbreviation-expansion-patch)): `ez_dropped_at_abbreviation`
for an E/Z mark on a double bond, and `atom_stereo_dropped_at_abbreviation` for a stereo mark on an
atom (a chiral tag, or a wedge or hash that begins at the abbreviation). The third,
`abbreviation_layout_crowded` ("Atoms added for an abbreviation could not be placed without
crowding; tidy the drawing after inserting it."), says that the atoms an expansion added could not
be placed clear of the drawing (see [The expanded molfile](#the-expanded-molfile)); the chemistry is
still right. Each kind has its own code
and its own message because the plugin host keeps one warning per code when it builds the review
(`mergeRecognitionWarnings` in `plugin-host`): under a shared code the second kind would vanish when
both were dropped. The sidecar sends at most 8.
The warnings belong to the prediction the vote returns: each size's prediction records only the
marks dropped (and the labels expanded) while it was made, so a mark dropped at a size that lost the vote, or at another size
that agreed with it, never reaches the result. The host treats the field as untrusted
(`protocol::sanitize_warnings`) and never fails a result because of it: a code must be 1 to 64
characters of `a-z`, `0-9` and `_`, a message is made one line and cut at 500 characters, duplicates
collapse, and past 8 entries the last one says more were omitted. A malformed entry, or a
`warnings` that is not a list, becomes one "could not be read" warning (`unreadable_warning`)
rather than vanishing, since it may be the only sign that a mark was lost. `ocsr_recognize_image`
passes them on as `warnings`; the app shows each in the proposal review and on the proposed patch
as `recognition.<code>` (`ez_dropped_at_abbreviation` as `recognition.stereo_dropped.ez`,
`atom_stereo_dropped_at_abbreviation` as `recognition.stereo_dropped.atom`, and any other code, such
as `abbreviation_expanded` and `abbreviation_layout_crowded`, as `recognition.<code>`), right after the
size-agreement warning.

**Stereo lost, changed or gained** between the reading and the structure to insert is also checked by
the app itself, so the engine's two dropped-mark codes are not the only signal
(`recognitionStereoLossWarnings` in `apps/desktop/src/plugins/pluginStructureRecognition.ts`). After
building the structure to insert, the host reads it with the app's RDKit (the molfile export and
analysis read, `chemicalIdentityMolfile`) and compares configurations, never counts, with what the
recognizer reported:

- **The returned molfile, atom by atom and double bond by double bond.** The structure is built from
  the molfile in the same atom order, so each tetrahedral centre's CIP label (R, S, r, s) and each
  double bond's E/Z is compared at the same atom or bond. A configuration missing from the structure
  to insert is lost, a different one (R for S, E for Z) is changed, a new one is gained; each is
  named by atom number.
- **The E/Z the molfile's 2D geometry shows** once its "either" marks are set aside (MolScribe has no
  "either" bond, so one on a double bond the image draws E or Z is a lost E/Z), but only on double
  bonds between two atoms MolScribe drew. The returned molfile lists MolScribe's atoms in order,
  without each abbreviation the expansion replaced, then the atoms the expansions added (see
  [The expanded molfile](#the-expanded-molfile)); the host lines MolScribe's raw atoms up with the
  molfile's elements to find which atoms are drawn, so a double bond inside an expanded label (a
  condensed `CH=CHCH3`, whose geometry the expansion chose) is never read as image evidence.
- **Each wedge or hash MolScribe read**, at the stereocentre it defines: its narrow end (the bond's
  `begin`, as MolScribe builds its molecule). A configuration kept at the other end says nothing
  about it: in 2,3-dichlorobutane drawn with wedges C2→C3 and C3→Cl, losing C2's wedge is named
  although C3 kept its own. When the narrow end could be a stereocentre (RDKit's
  possible-stereocentre perception) and has no configuration in the structure to insert, its stereo
  was lost and is named. When it has one, it is compared with the configuration the image's wedges
  define: the returned molfile is restated with only MolScribe's raw wedges and hashes (every other
  single-bond mark cleared, each raw mark written from its narrow end) and with the drawn atoms at
  MolScribe's image coordinates, put into the molfile's frame by one scale and offset per axis
  fitted over the drawn atoms, keeping the image's handedness (atoms an expansion added keep the
  molfile's coordinates; when the image coordinates do not span both axes the molfile's own are
  used). RDKit reads that restatement, and a CIP label that differs from the structure to insert's
  (a solid wedge in the image, a hash in the molfile) is named as differing from the one the image's
  wedge or hash defines. A wedge to an expanded label is written to the group's first atom when the
  narrow end has exactly one such label and one such atom, and otherwise only judged for loss. Only
  when the narrow end cannot be a stereocentre (a wedge drawn the wrong way round, or one that
  begins at a label) is the other end judged, for loss alone. A wedge at atoms that cannot be
  stereocentres says nothing, however many unspecified centres the molecule has elsewhere. Two
  centres whose wedges end on the same atom (both ring carbons of an epoxide wedged to the oxygen)
  are judged separately. This is how a stereocentre carrying two abbreviations, whose stereo the
  model's own conversion drops before any SMILES is written, is caught.
- **The returned SMILES, as a whole.** Its atom order is not the molfile's, so it is compared as
  RDKit canonical isomeric SMILES (dummy atoms written as a plain `*`), split into tetrahedral and E/Z
  stereo. A difference no atom or bond above accounts for (a Z in the SMILES drawn E, a centre on
  another carbon) is said as a whole: how many stereocentres or E/Z double bonds each side defines,
  and that they differ.

Findings go under `recognition.stereo_dropped.ez` or `recognition.stereo_dropped.atom`. The review
keeps one warning per code, so warnings sharing a code (the engine's and the host's, for example) are
merged into one whose message keeps each of theirs, and every lost item stays named.
`recognition.stereo_unchecked` says when the check could not run (RDKit could not read a side), when
RDKit could not read the image's wedges restated on the molfile, when the molfile's atoms do not line
up with the structure to insert, or when the SMILES and the structure to insert differ in more than
stereo (so the SMILES's stereo cannot be compared). The check runs for every recognition, also when a
caller injects its own validator (RDKit then reads the stereo). It only reads: it never adds or
removes stereo, never withholds the result, and the review stays mandatory. Validation and the check
share one RDKit engine per recognition: an RDKit loader the caller already installed (a Node test or
tool, with the Node build) is used as it is, and only when none is installed is the app's bundled
WASM loader registered. Where no engine can start, the check says `recognition.stereo_unchecked`.
The "either"-mark reading joins V3000 continuation lines (a record ending in `-`, LF or CRLF) before
it reads a bond.

Known limits. When MolScribe's raw atoms are missing or do not line up with the molfile, every
molfile atom is treated as drawn (an expanded label's E/Z can then be reported falsely, never missed)
and wedges are counted rather than placed: distinct narrow ends beyond the defined centres, up to the
number of possible stereocentres left unspecified, reported without atom names. A wedge whose
stereocentre RDKit does not perceive as possible (for example a ring cis/trans centre that is only
stereogenic together with another) is not reported. A configuration RDKit gives no CIP label (shown as "defined") is not compared with the image's
wedges. Whole-SMILES differences are not named by atom,
and one that a named atom or bond already explains is not repeated unless the SMILES and molfile also
disagree in that kind. Enhanced stereo (stereo groups) is not compared. Tests:
`pluginStructureRecognition.stereoLoss.test.ts` (mocked recognitions, real RDKit).

**Progress lines** were also added within protocol 2, and are purely additive: the final `result` or
`error` line is unchanged, and a sidecar that sends none is still read correctly. Before each reading
the sidecar sends `{"id", "type": "progress", "stage": "reading", "run", "runsPlanned"}`, always before
that request's final line. `run` counts from 1; `runsPlanned` is the first pass's size (usually 5)
and becomes the full vote's size (usually 15) from the first reading after the first pass disagreed.
A request refused before any reading (bad path, undecodable image) sends none. Rust reads progress
strictly (`protocol::classify_for_id`): a progress line for another request id, with `run` outside
`1..=runsPlanned`, with `runsPlanned` above 64, or with an unknown `stage` ends the request as a crash,
exactly like a result for the wrong request.

### Preprocessing: flatten onto white

Every image, whatever its source, is decoded with Pillow and flattened onto white before
recognition: alpha (RGBA, LA, PA) and palette transparency are composited over white, 16-bit gray is
scaled into 8 bits rather than clipped, EXIF orientation is applied, and the result is RGB. MolScribe
reads files with OpenCV, which drops the alpha channel, so a transparent background became black:
Wikimedia's gray + alpha PNG of brevetoxin A came back as a nonsense molecule at confidence 0.087,
and the same image on white was read correctly. The flattened image is handed to MolScribe's
`predict_image` as an RGB array, so OpenCV never reads the file.

### Multi-scale consensus

MolScribe crops the white border and then squashes every image to 384 × 384 with bilinear
resizing. For a large drawing that shrink skips pixels, so the answer depends on the exact input
size — and the confidence does not reveal it. Brevetoxin A on white, resized to width W: 500 wrong
(0.774), 600 right (0.500), 700 wrong (0.336), 800–1200 right (0.33–0.76), 1400–1920 wrong
(0.60–0.72). Even a one-pixel change matters: 800 × 287 was right (0.762) and 800 × 288 unparsable
(0.39).

A single run is therefore chaotic on a large molecule, and the fix is more votes rather than better
tuned sizes. Each image is recognized at many sizes, rescaled (LANCZOS, aspect kept) so its longer side
is the given size:

1. **First pass:** 800, 900, 1000, 1100 and 1200 px. If at least 4 of these 5 give the same valid
   structure, the vote stops here.
2. **Otherwise:** also 760 to 1240 px in steps of 40 (the grid's other ten sizes; 900 and 1100 are
   not on it), so a full vote is **15 runs**.

A size that would enlarge the image more than 2× is skipped; when any are skipped, the original size
votes as well, and an image too small for every size is recognized once as it is.

The answers are compared by RDKit canonical isomeric SMILES. A run whose SMILES does not parse (for
example a pentavalent carbon) or that raised is **invalid**: it never wins and never agrees with
anything, however confident. The winner is the most frequent valid structure; a tie goes to the one
with the higher mean confidence. The most confident run of the winner is returned. `agreement`
reports `{runs, agreeing, invalidRuns, scalesPx}`: `runs` counts every run, invalid ones included,
and `agreeing` the runs that gave the returned structure. Atom `x`/`y` are fractions of the image, so
they do not depend on the size the returned run used. Each request also writes one
`vote {"image", "runs": [{px, key, confidence}]}` line to the log, which the real-engine check reads.

The review uses it (`apps/desktop/src/plugins/recognitionAgreement.ts`): the plugin picks a tier from
the confidence, and the host caps it by how many of **all** runs agreed:

| Runs agreeing | Review tier | Warning |
| --- | --- | --- |
| all (unanimous) | the plugin's tier | none |
| at least two thirds | at most **medium** | yes |
| fewer | **low** | yes |

The warning reads "Recognition gave different answers at different image sizes; check the structure
carefully. Only *k* of *n* readings agreed." The cap is applied where the host builds every review
item (`proposalReviewItem`), keyed by the molfile the host produced, so it holds even if a plugin
drops the warning. A high tier is never shown for a non-unanimous result; an early stop at 4 of 5 is
therefore at most medium.

Measured with the installed engine on brevetoxin A (`pnpm test:ocsr-real`, 2026-09-24; Y the right
structure, x unparsable, - not run):

| Case | 800 900 1000 1100 1200 (first pass) | Result |
| --- | --- | --- |
| 1920 px file, transparent | x Y Y Y Y — stopped | right, 4/5, at most medium |
| Retina screenshot, long side 1400 | Y Y Y Y Y — stopped | right, 5/5, plugin's tier |
| 1x screenshot, long side 700 + 20 px margin | x x x x x — all 15 run | right, 1/15 (14 unparsable), low |

The 1x case is a resolution limit, not a pipeline one: recognizing directly at 740 or 900 px from the
full-resolution source was right.

### Checks

`python3 apps/desktop/src-tauri/resources/ocsr/molscribe_sidecar.py --selftest` runs without torch,
MolScribe or a model (Pillow is required): flattening of gray + alpha, RGBA, palette transparency,
opaque and 16-bit images; an undecodable file; the choice of sizes, including small images; the vote
(unanimous, majority beating a more confident outlier, plurality, ties by mean confidence, invalid
runs never winning); and the whole request loop with a stubbed model — the adaptive stop after 4 of 5,
a full 15-run vote, 11 confident unparsable runs losing to 3 valid ones, every run unparsable
(`recognition_failed` with the plain message), a model exception at every size, result mapping with
`agreement`, missing confidences, a malformed line, a bad path, an undecodable image, and nothing
answered after shutdown. It also checks the progress lines: one per reading numbered from 1, 5 of 5
then 6 to 15 of 15 when the vote widens, one per run even when the run raises or does not parse, none
for a request refused before reading, and never one after that request's final line. Where RDKit is importable (the engine venv) it also checks the canonical-SMILES key
and the expanded molfile on hand-built molecules: drawn atoms keep their exact coordinate columns, a
new atom lands about one drawn bond length from its group's first atom, a molfile that would read as
another molecule (or a molecule without coordinates) is refused, and the `_convert_graph_to_smiles`
wrapper returns the expanded molfile, leaves a reading with nothing expanded or a failed one
untouched, and turns a disagreeing one into an invalid reading with one log line.
Where `molscribe.chemistry` imports (the engine venv) it also runs the abbreviation expansion cases
below; elsewhere it prints a note to stderr and skips them. The final self-test line reports
`abbreviationExpansionChecked`.

`pnpm test:ocsr-real` is the opt-in accuracy check against a real installed engine and the fixtures
in `packages/fixtures/ocsr/` (see its README). It is not part of `pnpm test`.

### Abbreviation expansion patch

MolScribe reads a text label (Me, Ph, CHO, OMe, Boc, CF3, CO2H, or a condensed formula such as
CO2Me or NHBn) as one `*` atom, then `molscribe.chemistry._expand_functional_group` replaces it with
the group's atoms. At the pinned commit (7296a304) that function is wrong in two ways:

- **Use after free.** It removes the bonds to the `*` atom and only then reads their bond orders
  from the removed `Bond` objects. The result is undefined: RDKit 2023.9.6 (the Intel Mac profile),
  2025.9.3 and 2026.3.6 all return 0 on Apple silicon too, `BOND_TYPES[0]` raises `KeyError`, and
  every image with an abbreviation failed with "could not read a valid structure".
- **Stereo lost or inverted.** The bond to the group is appended at the end of the neighbour's
  bond list, but a tetrahedral tag is relative to that order, so the tag could come to mean the
  mirror image (`N[C@](F)(*)O` with Me gave `C[C@](N)(O)F` instead of `C[C@@](N)(O)F`). A
  directional bond (`/`, `\`) to the `*` atom, which carries a double bond's E/Z, was dropped
  (`F/C=C/*` with Me gave `CC=CF` instead of `C/C=C/F`).

Both defects reach the SMILES (shown in the review and used for the vote between sizes). The
molfile has a third problem: `_convert_graph_to_smiles` writes it after `_verify_chirality` and
before expansion ("otherwise the expanded group won't have coordinates", upstream's comment), so each
abbreviation is still one `*` atom with its label as an alias (written `R`, alias `CHO`). The app
imports the molfile through the shared MOL paste path, where that atom is an R placeholder: the
review drew it as `R` with a `?` badge, and Accept failed with "Plugin write refused: cannot refresh
stored chemistry … Atom label "R" is not an element symbol". Before the patch such readings were
invalid, so this was never reached. The sidecar therefore also returns a molfile of the expanded
molecule ([The expanded molfile](#the-expanded-molfile)); the app's MOL import is unchanged. When
expansion raises, the same `except` that marks the reading invalid also replaces the molfile with an
empty string; with the patch that happens only for the bond orders in item 1 below, where upstream
raises too. We do not patch the installed package.
Instead, right after `from molscribe import MolScribe`, the sidecar assigns its own
`make_expand_functional_group(molscribe.chemistry)` to `molscribe.chemistry._expand_functional_group`
and wraps `molscribe.chemistry._convert_graph_to_smiles` (`install_expansion_patch`), and logs
`abbreviation expansion patch active`. This works because `predict_image` converts in-process
(`num_workers=1`), `convert_graph_to_smiles` looks `_convert_graph_to_smiles` up as a module global,
and `_convert_graph_to_smiles` does the same with the expansion. If either function or one of the
helpers (`get_smiles_from_symbol`, `convert_smiles_to_mol`, `BOND_TYPES`, `RGROUP_SYMBOLS`) is
missing, the sidecar logs `abbreviation expansion patch NOT applied` and leaves the module alone.

The replacement is upstream's code (MIT, Copyright (c) 2022 Yujie Qian; attribution in the
sidecar) with these changes, and is otherwise unchanged:

1. Every bond order, bond direction and nearby stereo is read before any bond is removed. An order
   outside single, double or triple (after upstream's own rounding of aromatic to single) raises.
2. For each tetrahedral neighbour, the neighbour order the tag was written for (with `*` replaced by
   the group's first atom) is compared with the order after the new bond is added, and the tag is
   inverted on an odd permutation.
3. `ENDUPRIGHT`/`ENDDOWNRIGHT` on the bond to `*` is copied to the new bond, flipped when `*` was the
   bond's begin atom (the new bond begins at the neighbour). A wedge or hash is copied only when it
   began at the neighbour; the chiral tag already holds what it meant. One that began at the `*`
   atom is not copied, and is a fallback in item 4. Double bonds at the
   neighbour keep their stereo label, and stereo atoms that named `*` name the new atom. If a side
   of such a double bond has no directional bond left, RDKit's
   `SetDoubleBondNeighborDirections` rebuilds the directions from the stereo atoms, because
   `MolToSmiles` re-perceives double-bond stereo from directions once the molecule is edited. That
   call crashes the process (segmentation fault, RDKit 2023.9.6 and 2026.3.6) on any double bond
   labelled E/Z without stereo atoms, so such labels are hidden from it and restored afterwards.
4. Stereo that cannot be carried never fails the reading. That one mark is handled exactly as
   upstream handles it, every other mark is still carried, the sidecar logs one stderr line
   ending `handled as upstream MolScribe does` that names the case, and, where the mark is lost,
   the reviewer is told: the mark is recorded for the prediction being made, and the result line
   for the prediction the vote returns carries an `ez_dropped_at_abbreviation` or
   `atom_stereo_dropped_at_abbreviation` warning (see
   **Result warnings** under the protocol), which the proposal review shows. The cases:
   - a double bond next to `*` labelled E/Z without stereo atoms keeps that label as it is, so
     `MolToSmiles` writes no E/Z for it. Upstream's `_verify_chirality` leaves exactly this when a
     wedge at a stereocentre is drawn to an alkene carbon: it removes and re-adds the wedge bond,
     and RDKit then clears the stereo atoms of the double bond but keeps its label. The same drawing
     with the group written out in atoms reads without that E/Z too;
   - a double bond to the `*` atom itself labelled E/Z: the new double bond gets no label, as
     upstream adds it (bond directions beside it are still carried as in item 3). When both ends
     of the new bond keep a directional single bond, `MolToSmiles` still reads the E/Z from them
     and nothing is lost, so only the log line is written; otherwise the E/Z is lost and recorded;
   - a chiral tag other than tetrahedral at a neighbour, which upstream leaves as it was;
   - a wedge or hash bond that begins at the `*` atom: it marks stereo at the abbreviation, which
     the expanded group's attachment atom does not get, so it is not carried and the atom-stereo
     mark is recorded. Upstream's `_verify_chirality` re-adds wedges only from the stereocentres it
     finds, so this rarely reaches the expansion from a drawing.

   Two internal checks (a stereocentre whose neighbours changed, a double bond whose stereo atoms
   are no longer its neighbours) fall back the same way, and are recorded too. An E/Z label left
   without stereo atoms on a double bond that is not next to an abbreviation was lost before
   expansion (upstream's `_verify_chirality`) and is neither logged nor recorded here; the app's
   stereo check names it instead (see "Stereo lost, changed or gained" under the result warnings). No stereo
   is invented, and a result stays a proposal the user reviews. Only the bond orders in item 1 raise (`ExpansionError`; MolScribe
   reports the run invalid and it loses the vote), where upstream raises `KeyError` too.

#### The crop's aspect ratio

MolScribe predicts atom positions as fractions of a crop of the image, but its own conversion scales
them with the shape of the whole image. The call path, at the pinned commit: the sidecar hands
`MolScribe.predict_image` the RGB array of the flattened, resized image; `predict_image` calls
`predict_images([image])`, which

1. feeds the model `self.transform(image=image)`, where `self.transform` is
   `get_transforms(input_size, augment=False)` (`molscribe/dataset.py`): `CropWhite(pad=5)`
   (`molscribe/augment.py`: crop to the box of pixels that are not `(255, 255, 255)`, then add 5 px
   of white on every side), then a resize of that crop to a square. The predicted x and y are
   fractions of the crop's width and height;
2. calls `convert_graph_to_smiles(..., images=input_images, num_workers=self.num_workers)` with the
   arrays it was given, before any transform. With `num_workers` 1 (MolScribe's default; the sidecar
   keeps it) each reading reaches `_convert_graph_to_smiles(coords, symbols, edges, image)` in the
   sidecar's process, which does `height, width, _ = image.shape; ratio = width / height` and
   multiplies x by that ratio: the whole image's, not the crop's.

So a drawing came back stretched or crushed whenever its ink box had another shape than the image.
On four 456 × 408 px figures of toluene (the methyl relabelled Me, Ph, OMe and Boc;
`packages/fixtures/ocsr/toluene-relabelled-macbook.json`), whose ink is about 326 × 161 px, the
ring's diagonal bonds came out 1.6 to 1.8 times its horizontal ones; on two 1632 × 2112 px
whole-page Windows exports (`toluene-wholepage-windows.json`, ink 134 × 80 and 165 × 80 px) the same
ring came out crushed in x, 1.7 to 2.0 times longer one way than the other. Every drawn ring was
regular.

The sidecar's wrapper around `_convert_graph_to_smiles` (`make_convert_graph_to_smiles`) computes
CropWhite's box on the same array, exactly as `CropWhite.update_params` does (`crop_white_box`: the
same comparison with `(255, 255, 255)`, the same loops; the whole image when nothing is ink), adds
the 5 px pad on each side (`cropped_shape`: `(bottom - top + 10, right - left + 10, 3)`), and hands
upstream a stand-in (`CroppedShape`) whose `.shape` is the crop's, so upstream's own ratio is the
crop's. Nothing else changes: the coordinates are MolScribe's, every reading is converted once, and
the result's `atoms` keep MolScribe's own fractions (of the crop). The array is the resized one the
model saw, so the pad counts in its pixels. When the box cannot be computed (an array CropWhite
could not read either), upstream gets the image as it is, MolScribe's own behaviour, and the first
such failure is logged.

On the rebuilt readings (`abbreviation_expansion_check.py`), the rings come out with every bond
within 0.1 to 5.2% of the ring's mean (longest over shortest 1.00 to 1.09) at the sizes the sidecar
recognizes them at, where the whole image's ratio gave 1.58 to 1.96. What remains is MolScribe's
own prediction, which sits on a grid of 128 steps per side of the crop (2-4% of a bond here). The
Windows page with the Me label, given whole at 1632 × 2112 (which the sidecar never does: a page
that size is always resized to 760-1240 px first), gives 7.6%.

#### The expanded molfile

When the patched expansion replaced at least one abbreviation in a reading, the result's `molfile`
describes the expanded molecule, not MolScribe's pre-expansion one. How it is built
(`expanded_molfile` and `make_convert_graph_to_smiles` in the sidecar):

1. The patched expansion tags its working copy: every atom MolScribe built carries its index before
   expansion, and each group's first atom carries the index of the `*` atom it replaces. Atom
   properties survive `CombineMols` and `RemoveAtom`, so no index arithmetic is needed; the tags are
   cleared before the expanded molecule is returned. It records the molecule before expansion (with
   the 2D conformer `_verify_chirality` built from the drawing) and the expanded one.
2. The wrapper around `_convert_graph_to_smiles` calls upstream's function unchanged (with the
   crop's shape, above), then, if an expansion
   was recorded during that call and the reading is valid, writes the expanded molfile:
   - every atom MolScribe placed keeps exactly its coordinates (the same coordinate columns upstream
     writes with the crop's ratio);
   - each group's first atom stands one drawing bond length (the median of the bonds between drawn
     atoms, not to a label) from the atom the label was bonded to, along the direction towards the
     label (`_first_atom_position`). A label's position is its text's centre, which is rarely a bond
     length out: on the MacBook figures at commit 5de263d3 it was 2.55 (OMe) and 2.82 (Boc) from
     the ring against a 4.6 bond, a stub. Staying on that ray keeps the first atom on the drawing's side of the bond,
     so any E/Z read from it is the drawing's. A label bonded to anything but exactly one drawn atom
     keeps the label's position;
   - only the group's other atoms are placed, by RDKit's 2D depiction (`Compute2DCoords` with every
     other atom pinned through `coordMap`), after scaling the drawing so its median bond length is
     RDKit's 1.5; the new positions are scaled back, so they come out at the drawing's median bond
     length (within about 1.5%, RDKit's own layout). A pinned atom the depiction moved fails the
     molfile. At commit 5de263d3 the group bonds on the MacBook figures were 4.6 units, long beside the
     ring's 2.6-2.9 horizontal bonds; nothing in this placement made them long: the median they
     were scaled to came from the stretched ring (four of six bonds were the 4.6-4.7 diagonals),
     which the crop's ratio now removes;
   - the placed atoms, each group's first atom and its bond to the drawing included, are then checked
     (`placement_problems`), in multiples of that median bond length: each added atom at least 0.5
     from every other atom and from every bond it is not part of; every drawn atom as far from each added bond, unless it is bonded to one of that bond's
     atoms (a drawn neighbour of the label's atom always lies within one bond of a bond leaving it);
     each added bond 0.8 to 1.25 long; no added bond crossing another bond. RDKit's coordMap does not
     steer new atoms away from pinned ones, so a label drawn close to or inside the ring could put a
     group atom on a drawn atom or across a drawn bond. When the check fails, `_place_new_atoms`
     tries alternatives, one group of added atoms at a time: the group turned about its attachment
     atom (the label's atom) in 30° steps, smallest turns first, then mirrored across the line from
     that atom towards its drawn neighbours and turned again; then the same from RDKit placements
     whose rotatable bonds are flipped at random from fixed seeds (`PLACEMENT_SEEDS`). Every
     candidate must also give a molfile that reads as the SMILES (stereo included: turning a group
     can move an E/Z stereo atom), and the first that passes both is kept. When none passes, the
     candidate that reads as the SMILES with the fewest problems is kept, the reading stays valid
     (its chemistry is right), and the prediction carries the `abbreviation_layout_crowded`
     warning, recorded with the dropped-stereo marks and so only for the prediction the vote
     returns. Drawn atoms and each group's first atom never move: the user's drawing is not
     rearranged to make room. A one-atom group (Me) has nothing to place, but its atom is still
     checked, and the warning is given when it crowds the drawing;
   - wedges and hashes are written from the chiral tags the expansion carried; E/Z is carried by the
     2D geometry. A stereo-capable double bond with no E/Z in the SMILES is written "either", as
     RDKit does for an unlabelled one; the sidecar sets that explicitly for an E/Z label left
     without stereo atoms (item 4's first fallback), which `MolToSmiles` does not write but the
     drawn geometry would otherwise turn back into E or Z. The review's dropped-E/Z warning still
     covers that mark. An empty stereo group, which RDKit 2023.9.6's `CombineMols` leaves and which
     alone makes it write V3000, is dropped, so the molfile is V2000 as upstream's.
3. The molfile is read back with `Chem.MolFromMolBlock`; unless RDKit's canonical isomeric SMILES of
   it equals that of the returned SMILES (stereo included), it is never returned. Then, as for a
   failed placement or a molecule that does not sanitize, the reading is returned as upstream returns
   a failed one (`<invalid>`, empty molfile), so it loses the vote and another size is used, and one
   stderr line (`no molfile agrees with the expanded reading`) says why.

A reading with nothing expanded (no abbreviation, or only R-group labels, which are not expanded:
`RGROUP_SYMBOLS`, such as the brevetoxin fixture's `R`) returns MolScribe's molfile, written with
the crop's ratio (byte for byte what upstream writes when given the crop's shape). An
R group beside an expanded label stays a labelled `*` in the expanded molfile, as in the SMILES.
The bytes of an expanded molfile can differ between RDKit versions (the Kekulé pattern, the order of
a group's atoms, where they are placed); its molecule does not.

Why not let the app expand the label instead: the recognition path deliberately imports through the
same MOL import as paste, with no recognition-specific chemistry parser, and the SMILES the review
shows is the expanded one, so the molfile the proposal is drawn from must describe that same molecule. Writing it where the expansion happens keeps the one chemistry
decision, MolScribe's, and the check in item 3 makes a disagreement an invalid reading rather than a
silent change (AGENTS.md §7).

**Condensed labels that cannot match their SMILES are refused, deliberately.** For some condensed
formulas upstream's expansion builds a group that disagrees with its own SMILES: it leaves an atom
short of hydrogens (a radical in the molecule, none in the SMILES), and the formula parse itself can
be wrong (`COCH3` on a ring reads as methoxymethyl, `COCc1ccccc1`, not acetyl). Labels seen to do this
are `COCH3`, `NHCOCH3`, `OCOCH3` and `N3`. The molfile check in item 3 fails for them, so the reading
is invalid, loses the vote, and if no size reads otherwise the user gets "could not read a valid
structure" instead of a wrong molecule. This is deliberate (AGENTS.md §7, Chemistry invariants: an
operation that cannot preserve chemical meaning must fail, never degrade quietly); the names in
MolScribe's `ABBREVIATIONS` table (`Ac`, `OAc`, `NHAc` and the rest) are not affected. Fixing the
condensed-formula parser would be a separate change to upstream behaviour.

A known upstream limit, unchanged here: two labels on the same stereocentre (for example `Ph` and
`CO2Me` both on the mandelate carbon) are two alike `*` neighbours to `_verify_chirality`, which
therefore assigns that centre no stereo before expansion; the reading has none. The sidecar does not
warn, but the app's stereo check does, from MolScribe's wedge on that centre (see "Stereo lost
anywhere" under the result warnings).

**Tests.** `packages/fixtures/ocsr/abbreviation_expansion_check.py` runs without a model or torch
against a MolScribe source tree (see that folder's README). It has the two ledger cases and their
mirror images, `*` first, last and in a ring-closure order, an implicit H, two abbreviations on
one stereocentre, Ph, CHO (E- and Z-cinnamaldehyde), OMe, Boc, CF3, CO2H, NHBn and CO2Me, an
isotope-mapped `*` from the `mappings` argument, a double bond to the group (`=*` keeps order 2),
an R group (not expanded), molecules without abbreviations (unchanged), E/Z held only by stereo
atoms, the fallbacks in item 4 (`FALLBACK_CASES`: an E/Z label without stereo atoms beside the
group, alone and next to an E/Z that is carried (with its directions kept, and cleared so they
must be rebuilt, the case that crashes RDKit without the guard in item 3), such a label away
from the group during a rebuild, an E/Z label on the bond to the group with its bond directions and
without them, a square-planar neighbour; and the wedge cases in the check itself: a wedge or a
hash that begins at a CH label, and a wedge from a stereocentre to Me that is carried; each must log exactly the expected fallback line and
record exactly the expected dropped-mark kinds, and every other case must record none), and
drawings passed through upstream's own
`_convert_graph_to_smiles` (wedges to F or O with Me at each neighbour position, E/Z alkenes,
cinnamaldehyde, methyl mandelate with CO2Me, and a wedge drawn to an E alkene carbon with Me or CHO
at the alkene's far end, which must record the dropped E/Z), each compared with the same drawing
written out in atoms and required to come with a molfile. Its molfile cases go through the wrapped
`_convert_graph_to_smiles`: CHO on (E)-cinnamaldehyde at the fixture's 1000 x 640 image shape (E
kept), CO2Me next to the mandelate stereocentre (hash kept), a wedge with Me, the wedge drawn to an E
alkene carbon (E/Z written "either"), OMe, Ph, Boc, two abbreviations (CO2Me and a ring OMe), and an R
group beside an expanded OMe each return a V2000 molfile that RDKit reads as exactly the returned
SMILES, with no `*` atom left for an expanded label, every drawn atom on the line upstream wrote for it
and each group's first atom one drawing bond length from its label's drawn neighbour, towards the
label, and with the added atoms placed clear (no crowded warning); two drawings without
abbreviations and an R group alone return upstream's molfile byte for byte (upstream called with
the shape of MolScribe's crop, as the sidecar calls it); and a molfile that disagrees with its
SMILES makes the reading invalid with one log line. Its crop cases load `molscribe/augment.py` from
the same source (against small stand-ins for albumentations and cv2, which the engine venvs do not
have; `CropWhite.update_params`, the code that chooses the box, runs as written) and require the
sidecar's `crop_white_box` and `cropped_shape` to equal CropWhite's box and output shape on about
two hundred small arrays (all white, single pixels at corners and edges, one channel off white,
random ink); they also check that the source still crops with `CropWhite(pad=5)` and converts the
images it was given. Its Windows cases rebuild the two whole-page readings from
`toluene-wholepage-windows.json` on a 1632 × 2112 white page whose non-white pixels fill exactly the
recorded ink box, as exported and resized by the sidecar to each first-pass size; its MacBook cases
rebuild the four readings from `toluene-relabelled-macbook.json` on a 456 × 408 white image with ink
in columns 34-359 and rows 124-284 (the Me label's left edge to the ring's right vertex, the ring's
top to its bottom; one box for all four figures, which differ only in the label), as the PNG and at
the sizes the sidecar recognizes it at, plus toluene with a plain methyl on the same coordinates.
Through the wrapped function each must give the recorded SMILES and a molfile that reads as it, with
the drawn atoms on the lines upstream writes given the crop's shape, and even ring bonds: every
ring bond within one coordinate step at each end of the ring's mean (MolScribe's grid is 128 steps
per side of the crop), where upstream's whole-image conversion of the same reading is 1.58-1.96
times longer one way than the other. Whether each is within 5% of the mean is printed: all are but
the MacBook MeO figure (5.0-5.2%, with the Me figure's box) and the Windows Me page given whole
(7.6%). An expanded reading must also have every bond, ring and group, 0.8-1.25 times the median
with no atom on another atom or bond and no crossing (or carry the crowded warning; none does: all
bonds are 0.93-1.02 times the median), and record the `abbreviation_expanded` warning naming its
label. Toluene drawn regular on a 1200 × 300 and a 300 × 1200 image, its positions given as
fractions of CropWhite's crop, keeps a regular ring; and an exception while computing the crop box
gives MolScribe's own reading, logged once, with the crop used again on the next call. Its layout cases measure the placement checks from the molfile
alone (`layout_problems`, independent of the sidecar's code): a sweep puts every abbreviation in
MolScribe's `ABBREVIATIONS` (75 names) on five host drawings: on a benzene ring, at the end of a
chain, drawn close to the ring (0.4 bond lengths out), in a bay between ortho groups, and inside the
ring. Each reading must be valid with a molfile that reads as its SMILES, the same molecule wherever
the label is drawn on the ring; a placement that fails the checks must carry the crowded warning
and one that passes must not; the first three hosts must place every group clear, and the label
inside the ring must always fall back to the warning (`SEM` is not expanded, as upstream cannot
parse its SMILES, and `Me` adds no atom). A constructed case forces RDKit's placement onto a drawn
atom (a turned placement must be taken, with no warning) and then every placement out of reach (the
crowded fallback, with every seed tried); and `COCH3`, `NHCOCH3`, `OCOCH3` and `N3` on a ring must
each make the reading invalid. On 2026-12-19 all 126 cases passed with RDKit 2023.9.6, 2025.9.3
and 2026.3.6; with `--unpatched` (which skips the molfile, crop and layout cases), upstream's own
function failed 53 of the other 56. `apps/desktop/src/plugins/pluginStructureRecognition.test.ts` takes molfiles the
sidecar wrote this way (cinnamaldehyde with CHO, methyl mandelate with CO2Me) through the review and
the desktop's accept path (real plugin host, `previewAcceptedPluginProposal`,
`refreshPluginPatchChemistry`) and checks that they insert with chemistry equal to the SMILES, and
that MolScribe's own molfile, with the CHO label still a `*`, is refused with the message seen in
the app; it also checks that `abbreviation_expanded` reaches the review, the proposed patch and the
plugin host's queued proposal as `recognition.abbreviation_expanded`. The sidecar's `--selftest`
runs the SMILES and fallback cases in the engine venv, `crop_white_box` on small arrays, the
wrapper handing a stand-in upstream the crop's shape (a regular benzene in a crop's fractions comes
back regular; without an image nothing is given; an array the crop cannot read is passed as it is,
logged once), the first-atom rule, and the warning's wording, and with
its fake model checks that a dropped mark reaches the result only from the size the vote returns
(not from a losing size, nor from another agreeing one) and that the next request starts clean. The real-engine fixtures
`cinnamaldehyde-cho`, `methyl-r-mandelate-co2me` and `s-methoxyphenylethanol-me-ome` check the
whole path with a real model (`pnpm test:ocsr-real`).

**When the MolScribe pin moves**, check this again before shipping: diff upstream's
`_expand_functional_group` and its helpers against the copy in the sidecar, check that
`_convert_graph_to_smiles` still writes its molfile from the conformer-bearing molecule it hands to the
expansion (and whether it now writes an expanded one itself), check that the inference transform
still begins with `CropWhite(pad=5)` and that `_convert_graph_to_smiles` still scales x by the shape
of the image it is given (if upstream converts with the crop's shape itself, drop the stand-in), run
the check above
against the new source on the RDKit versions of both requirement profiles, and run
`pnpm test:ocsr-real`. If upstream has fixed the bug, drop the patch instead of carrying it.

## Process lifetime

- **Lazy.** The sidecar starts on the first recognition, not at app start, and is reused afterwards.
- **One request at a time.** A second request while one is running is **rejected** with `busy`
  immediately; there is no queue.
- **Timeout.** 300 s per request (`process::REQUEST_TIMEOUT`, which the timeout message also quotes),
  measured from the command. It must cover the first request's model
  load plus a full 15-run vote. Measured 2026-09-24 on an M1 Pro while the machine was heavily loaded
  (load average 30–90): 2.1–2.3 s per recognition of brevetoxin A, a 2.6–7.6 s model load, 9.3 s for
  a vote that stopped after 5 runs and 26–33 s for a full 15-run vote. 300 s is about 8× the slowest
  full vote measured, for slower CPUs and a cold first load. On timeout the process is killed; the
  timeout is not retried, and the next request starts a fresh process.
- **Crash.** If the process has died (while idle or mid-request) or writes a malformed line, it is
  discarded and the request is retried once against a fresh process. A second failure is reported as
  `engineCrashed`.
- **Idle and exit.** A reaper thread stops the sidecar after 10 idle minutes. It is also stopped at app
  exit, before an install (which may replace its files), and before an uninstall.
- **Stopping never waits for a recognition.** A recognition holds the process manager's lock for its
  whole length (up to 300 s), so exit, install and uninstall do not queue on that lock. They kill the
  sidecar through its `KillSwitch`, a handle held outside the lock and armed as soon as the child
  exists (so it also works during the model load). The request in flight sees the sidecar's output
  close and fails with `engineCrashed` ("MolScribe was stopped before it finished…"); it is not
  retried. Install and uninstall then take the lock on a blocking worker thread; exit, on the main
  thread, only tries the lock: it stops an idle sidecar gracefully and kills a busy one.
- **The user's Cancel** (`ocsr_recognize_cancel`) uses the same switch, but only for a request that is
  running (`KillSwitch::cancel_request`): a Cancel between recognitions leaves the warm sidecar alone.
  The request answers `{status: "cancelled"}` rather than `engineCrashed`, and the next recognition
  starts a fresh sidecar lazily. A Cancel can land before the request has begun (the command is still
  reading the image, say), when there is nothing yet to kill; so every Cancel also bumps a counter the
  recognition read when its command started, and the request checks it once it has begun, before it
  starts or talks to a sidecar. The bump comes before the kill, and the check after `begin`, so no
  request slips between them.
- **Poisoned locks.** A panic during a recognition must not disable recognition for the session: the
  request gate and the process manager recover a poisoned lock (the idle reaper included) instead of
  failing every later request.

Image bytes cross IPC as base64, are capped at 25 MB decoded, and are decoded in Rust first, so a
corrupt or mislabelled image fails as `invalidImage` before the engine starts. The format is taken
from the bytes, not the declared media type. PNG, JPEG, BMP and TIFF are passed through unchanged;
GIF is re-encoded as PNG in Rust (it once had to be, for OpenCV; the sidecar now decodes with Pillow).
WebP is the one format not decoded in Rust — the app's `image` crate is built without a WebP decoder —
so it passes through by its signature and Pillow decodes it in the sidecar, which reports
`invalid_image` if it cannot (the sidecar self-test round-trips a transparent WebP). The bytes go to
a uniquely named file in the app temp directory, which an RAII guard deletes on every path.

The engine accepts exactly the media types a host hands a plugin — PNG, JPEG, TIFF and WebP
(`PluginImageMediaTypes` in `packages/plugin-api`, `SUPPORTED_MEDIA_TYPES` in `mod.rs`). A Rust test
reads the TypeScript list and fails if the two differ, so an image the host accepts is never refused
by the engine.

## Tauri commands

Registered in `lib.rs`; granted only to the `main` window by `capabilities/ocsr-engine.json` (a test
asserts that). No other window, plugin panel or webview HTTP scope gains access, and the webview makes
no network requests for the engine: Rust downloads uv and the model, and the pinned uv fetches the
Python and packages.

| Command | Arguments | Returns |
| --- | --- | --- |
| `ocsr_engine_status` | — | `{state, installed?, requiredDiskBytes, freeDiskBytes, detail?, progress?, installElapsedMs?, engineCheck?}`; `state` is `notInstalled`, `installing`, `installed`, `broken` or `unsupported`; `installed` is `{uvVersion, pythonVersion, molscribeCommit, modelSha256, installedAt, diskBytes}`; `progress` (the latest `InstallProgress`) and `installElapsedMs` are present only while `installing`, which includes the check of an engine with an older receipt (phase `verifying`); `engineCheck: true` marks that check (it is omitted for a real install) |
| `ocsr_engine_install` | `onProgress: Channel<InstallProgress>` | status, or `Err({code, message})` with `insufficientDisk`, `network`, `checksumMismatch`, `cancelled`, `unsupported` or `failed`. One install at a time; a second call fails with `failed`. |
| `ocsr_engine_cancel_install` | — | `()` |
| `ocsr_engine_uninstall` | — | status. Cancels a running install and waits for it, stops the sidecar, then removes the three `ocsr-engine*` directories. |
| `ocsr_recognize_image` | `{mediaType, bytesBase64, onProgress?: Channel<RecognitionProgress>}` | `{status: "recognized", smiles, molfile, confidence, atoms, bonds, agreement: {runs, agreeing, invalidRuns, scalesPx}, elapsedMs, warnings: [{code, message}], engine: {name: "MolScribe", molscribeCommit, modelSha256}}`, `{status: "notInstalled"}` (also while installing or on an unsupported platform), `{status: "cancelled"}` (the user's Cancel only), or `{status: "failed", code, message}` with `invalidImage`, `recognitionFailed`, `engineCrashed` (including a `broken` install, and a stop for exit, install or uninstall), `timeout` or `busy` |
| `ocsr_recognize_cancel` | — | `()`. Stops the running recognition at once (see Process lifetime); does nothing when none is running, and never touches an install or the engine check. |

`InstallProgress` is `{phase, message, bytesDone?, bytesTotal?, estimated?}` with `phase` one of
`checkingDisk`, `downloadingUv`, `installingPython`, `installingPackages`, `downloadingModel`,
`verifying`, `done`. `estimated: true` marks byte counts derived from directory growth (see Install
progress); it is omitted otherwise.

`RecognitionProgress` is `{stage: "starting"}` (Rust is launching the sidecar, which includes the
model load: the sidecar says nothing until it is ready) or `{stage: "reading", run, runsPlanned}`
(forwarded from the sidecar's progress line). The `onProgress` channel is optional — a Tauri
`Channel` argument cannot itself be optional, so Rust takes the raw channel id and binds it to the
calling webview. Events are rate-limited to about four a second (`progress::RecognitionThrottle`); a
new stage, or a change in `runsPlanned`, always passes.

## Recognition progress

The first recognition after an app update can take a minute or more: the one-time engine check
(about a minute; see Receipt versions), the model load (about 10 s), then up to 15 readings (about
2 s each). The host shows that it is working, without blocking the drawing.

**The indicator** (`apps/desktop/src/plugins/RecognitionProgressIndicator.tsx`, mounted once in
`MainWindow`) is a small card in the bottom-right corner of the main window, not a dialog: it takes
no focus, traps nothing, and covers only its corner, so the user keeps drawing. It names the plugin
that asked, the stage in plain words, a bar and the elapsed time, and offers **Cancel**. Only the
stage line is a live region (`role="status"`, `aria-live="polite"`); the clock ticks every second and
is kept out of it. It is shown from the moment a plugin hands an image to recognition until the
result is ready, the recognition fails, or it is canceled — except while the install dialog is open,
which is the feedback then.

| Stage | Text | Bar |
| --- | --- | --- |
| `checking` — reading the engine status, or waiting for the one-time engine check | Checking the recognition engine… | indeterminate |
| `starting` — sidecar launch and model load | Starting the recognition engine… | indeterminate |
| `reading` — a reading of the vote | Reading the structure… (reading *N* of *M*) | *N − 1* of *M* done |
| `validating` — RDKit validation and the proposal | Checking the result… | indeterminate |

*M* is 5 for the first pass and becomes 15 if the first pass disagrees. An engine that reports no
readings leaves the text at "Reading the structure…" rather than going blank.

**The one-time engine check** is no longer shown as an install. When `ocsr_engine_status` answers
`installing` with `engineCheck: true`, `StructureRecognitionController.recognize` waits for it under
the indicator (following the host's status as it already does for an install it did not start) and
then recognizes; if the check refuses the engine, the install dialog opens with "Install engine
again", as before. Cancel during the check stops the waiting only: the check runs on to its own
result, which the next recognition uses.

**Cancel** settles the plugin's `recognizeStructure` as `{status: "cancelled"}` at once (plugins stay
silent on it) and hides the card; if the engine was already recognizing, the controller also calls
`cancelRecognition`, which kills the sidecar through `ocsr_recognize_cancel`. An abandoned plugin
invocation cancels the same way. A recognition started right after a cancel waits (up to 10 s) for
the canceled engine call to settle, so it is not refused as `busy`. One recognition runs at a time:
a second request while one is shown is answered `busy` without disturbing the first.

**Engine-neutral.** Stages travel through `StructureRecognitionEngine` —
`recognizeImage(input, onProgress?)` and an optional `cancelRecognition()` — as
`StructureRecognitionProgress`, so another engine or platform reports the same way.
`UnsupportedStructureRecognitionEngine` reports nothing. The controller shows the stages it knows
itself (`checking`, `validating`) whatever the engine reports, and its progress reaches only the
indicator's own subscription (`subscribeActivity`), so a reading never re-renders `MainWindow`.

**Permissions.** `ocsr_recognize_cancel` is granted to the main window only, in
`capabilities/ocsr-engine.json`. `build.rs` names the command, so its permission is autogenerated at
`permissions/autogenerated/ocsr_recognize_cancel.toml`.

## Platform seam

`EnginePlatform` (`src/local_engine/platform.rs`) owns everything that differs by OS: the uv asset and checksum, the uv
and venv interpreter paths, and child-process flags. `EngineTarget::current()` reads the Rust build's
OS and architecture; `platform::current()` selects that target's platform and requirements profile;
the installer's junction relocation and venv launcher refresh are the other OS-specific steps. Free-disk queries and
`kill_process_tree` are the other per-OS functions (`statvfs` and `killpg` on Unix,
`GetDiskFreeSpaceExW` and `taskkill /T /F` on Windows).

| Target | uv asset | venv Python | Child processes | Status |
| --- | --- | --- | --- | --- |
| macOS arm64 | `uv-aarch64-apple-darwin.tar.gz` | `venv/bin/python` | own process group | implemented |
| macOS x86_64 | `uv-x86_64-apple-darwin.tar.gz` | `venv/bin/python` | own process group | enabled with the separate Intel requirements profile and committed lock/hash; real Intel recognition validation still required (see above) |
| Windows x86_64 | `uv-x86_64-pc-windows-msvc.zip` | `venv/Scripts/python.exe` | `CREATE_NO_WINDOW \| CREATE_NEW_PROCESS_GROUP`; tree kill by `taskkill /T /F` | junction relocation and final-tree launcher refresh implemented; automated Windows validation pending |
| anything else | — | — | — | `unsupported` status; install fails with `unsupported` before creating anything |

## Adding Windows

Both engine installers share the transient-lock policy in `local_engine/file_ops.rs`. On Windows,
file operations on staged, final, previous and discarded trees retry only raw OS errors 5, 32 and
33, with 50, 100, 200, 400, 800 and 1600 ms backoff (3.15 s total). Cancellation stops retries;
cleanup/rollback retain their first attempt. Retries happen after owned children are reaped, never
around a running uv/Python command. Failures name the operation and path(s), retain the engine's
error prefix, and are logged to stderr with its log prefix. macOS remains single-attempt. This
addresses suspected short-lived scanner locks observed in the naming-engine Windows install;
Windows validation of the retry policy remains pending.

A Windows install exposed two independent relocation problems. uv creates a directory junction for
the managed Python's minor version; replacing it with a symlink failed with error 1314 for an ordinary
user. Relocation preserves the junction through `FSCTL_SET_REPARSE_POINT`, using the existing
`windows-sys` dependency, and rebases its absolute target. Real symlinks retain their type; recreating
a junction needs neither Developer Mode nor elevation.

uv also writes `venv/Scripts/python.exe` and `pythonw.exe` as trampolines with the **absolute** base
interpreter path embedded near the end. `--relocatable` does not make that path relative, and the
trampolines ignore `pyvenv.cfg`. After a staging rename, their embedded `.partial` path is missing:
the post-swap check fails with "uv trampoline failed to spawn Python child process" and
"entity not found (os error 2)". Rebasing junctions and rewriting `pyvenv.cfg` cannot fix this.

After relocation and before probing, the shared commit now runs this local command (paths shown
schematically; the Python minor comes from `EngineSpec`, 3.10 for MolScribe and 3.12 for naming):

```text
<final>/uv.exe venv <final>/venv --allow-existing --offline --python <final>/python/cpython-<minor>-windows-x86_64-none/python.exe --python-preference only-managed --relocatable
```

The platform supplies the installed uv path. `UV_PYTHON_INSTALL_DIR`, `UV_PYTHON_BIN_DIR`,
`UV_STATE_DIR`, `UV_CACHE_DIR` and the temporary directories point into the final tree, and
`UV_NO_CONFIG=1`; inherited uv/pip/Python environment overrides are scrubbed exactly as for other
uv runs. The rewrite removes `download-cache/` afterwards, as well as any temporary directory
it created. This regenerates both launchers without changing site-packages or downloading anything.
The harmless staging reference in distribution `direct_url.json` metadata is left alone.
The tester verified the command by hand on a real Windows machine: about one second, and the
post-swap probe then passed. This change's Windows stub tests have not been run on the macOS host.

The command uses the same `RunningChild`, cancellation, process-tree kill and `CREATE_NO_WINDOW`
handling as all other uv runs. Failure or cancellation rolls the swap back just like a failed probe.
Restoring `previous` during rollback or interrupted-install reconciliation refreshes the launchers
again at the final path; a failed startup reconciliation retains the previous tree for a later retry.
The startup sweep uses local process IO without constructing an HTTP client. During reinstall,
a non-canceled recovery failure is logged with its stderr tail and the unusable old trees are
discarded so the fresh install can proceed. If that new install fails, no broken rollback is restored.
Cancellation still aborts reinstall and preserves the previous tree.
Rollback always renames the old engine back. If already canceled, it skips the refresh because the
old launchers already name the final path; no new child starts after cancellation or app exit.
The legacy-receipt check also refreshes Windows launchers before its Python probe. Unix does nothing
extra: symlink relocation already repairs its venv interpreter.

Before calling it release-ready:

- Build and run `cargo clippy --all-targets -- -D warnings` and `cargo test` on Windows.
- Run a real clean install and uninstall, including cancellation during each external step, and quit
  the app mid-install: no `uv.exe` or `python.exe` may survive. `taskkill /T` cannot reach a
  descendant whose parent has already exited; a job object with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`
  would, and would also cover ChemDraft crashing, so it is the stronger fix once this can be tested.
- Run the junction relocation regression test as an ordinary user with Developer Mode disabled,
  then complete a clean engine install. Confirm the junction targets the final directory, both venv
  launchers embed the final managed interpreter path, and the post-swap import check and real
  recognition succeed. Exercise reinstall rollback and interrupted-swap recovery too. Failure must
  still roll back cleanly rather than leave a broken engine.
- Check torch wheel resolution for Python 3.10 on Windows, and paths with spaces and non-ASCII
  characters (the sidecar's image path must be valid Unicode).
- A new architecture (e.g. Windows arm64) needs an upstream uv asset and a reviewed checksum in
  `src/local_engine/pins.rs` and a new `EnginePlatform` implementation. Never fall back to a system uv or Python.
