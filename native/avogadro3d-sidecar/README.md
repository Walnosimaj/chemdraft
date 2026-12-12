# avogadro3d-sidecar

Native C++17 sidecar for ChemDraft's experimental interactive 3D workspace.

The product target is a ChemDraft-owned 3D editor viewport backed by native
sidecar mechanics. ChemDraft owns the visible WebGL panel and camera; the
sidecar owns molecule state, atom-drag constraints, and force-field
optimization. A sidecar-owned Qt viewport may exist only as a dev-only
diagnostic fallback, not as product UI. The sidecar protocol is newline-delimited
JSON over stdio; stdout is protocol-only and logs go to stderr.

This directory currently contains a protocol-scout executable with the real
Avogadro Core/Calc mechanics path linked when local `_deps` are present. It
returns coordinates from Avogadro's built-in BSD UFF optimizer rather than the
earlier React/WASM live-tug path. The implementation target is:

```text
OpenChemistry/avogadrolibs@5153158525a7752c309925001d7bf6ac63154c58
```

Milestone 1 native build rules:

- C++17.
- Qt/OpenGL rendering is not linked in this headless mechanics slice.
- If a future diagnostic viewport or render backend is added, keep it out of the
  product protocol unless ChemDraft still owns the visible workspace.
- Open Babel is not linked.
- GPL plugins are not linked.
- Optional nonessential features stay disabled until a specific target requires
  them: Python, benchmarks, tests, plotter, libarchive, libmsym, and spglib.
- This slice links only `Avogadro::Core` and `Avogadro::Calc`.

Fetch local source dependencies into the ignored `_deps` directory:

```bash
# By commit alone, with no tags: avogadrolibs' CMake reads `git describe`, which then falls
# back to its fixed version (only Avogadro::version() uses it, and the sidecar never links that).
git init -q native/avogadro3d-sidecar/_deps/avogadrolibs
git -C native/avogadro3d-sidecar/_deps/avogadrolibs remote add origin https://github.com/OpenChemistry/avogadrolibs.git
git -C native/avogadro3d-sidecar/_deps/avogadrolibs fetch --no-tags --depth 1 origin 5153158525a7752c309925001d7bf6ac63154c58
git -C native/avogadro3d-sidecar/_deps/avogadrolibs -c advice.detachedHead=false checkout FETCH_HEAD
# Eigen 5.0.1 by its commit, not by the tag name, which upstream could move.
git init -q native/avogadro3d-sidecar/_deps/eigen
git -C native/avogadro3d-sidecar/_deps/eigen remote add origin https://gitlab.com/libeigen/eigen.git
git -C native/avogadro3d-sidecar/_deps/eigen fetch --no-tags --depth 1 origin bc3b39870ecb690a623a3f49149a358b95c5781d
git -C native/avogadro3d-sidecar/_deps/eigen -c advice.detachedHead=false checkout FETCH_HEAD
```

Build the Avogadro-backed protocol scout:

macOS sidecar builds must target macOS 11.0, the app's declared minimum. The
`protocol-scout` preset sets this deployment target without fixing an architecture.
After building, check the `minos` (or `version` for `LC_VERSION_MIN_MACOSX`)
with `otool -l native/avogadro3d-sidecar/build/protocol-scout/avogadro3d-sidecar`;
it must be no greater than 11.0.

```bash
/opt/homebrew/bin/cmake --preset protocol-scout
/opt/homebrew/bin/cmake --build --preset protocol-scout
```

### Intel macOS sidecar from Apple silicon

Use the same pinned source dependencies above and Apple's SDK/compiler. The
`protocol-scout-x86_64` configure and build presets inherit `protocol-scout`,
including macOS 11.0, and set `CMAKE_OSX_ARCHITECTURES=x86_64` for the executable
and all its static dependencies. Its separate build directory prevents reuse of
arm64 objects. From the repository root:

```bash
cd native/avogadro3d-sidecar
cmake --preset protocol-scout-x86_64
cmake --build --preset protocol-scout-x86_64
file build/protocol-scout-x86_64/avogadro3d-sidecar
otool -l build/protocol-scout-x86_64/avogadro3d-sidecar
cd ../..
```

Expect a thin `x86_64` Mach-O with `minos` (or legacy minimum `version`) no greater
than 11.0, and no non-system dynamic dependencies (`otool -L`). Run all three
smokes below with `CHEMDRAFT_ENGINE3D_SIDECAR` pointing at this build; execution on
Apple silicon requires Rosetta. Then copy and commit the validated executable to
`apps/desktop/src-tauri/binaries/avogadro3d-sidecar-x86_64-apple-darwin`.
That path contains the committed Intel x86_64 Mach-O sidecar, built for macOS
11.0. Its binary details are documented in
`apps/desktop/src-tauri/binaries/README.md`.
The Intel smoke workflow runs only the committed artifact, never a local build.

### x86_64 Linux sidecar (built in CI, committed by a maintainer)

The Linux packages ship the committed
`apps/desktop/src-tauri/binaries/avogadro3d-sidecar-x86_64-unknown-linux-gnu`, like the
macOS and Windows sidecars. It is built by `.github/workflows/linux-sidecar-build.yml`
(run with `gh workflow run linux-sidecar-build.yml --ref <ref>` once the file is on `main`, or by
pushing the commit to build to the branch `ci/linux-sidecar-build`; Ubuntu 22.04, the oldest supported host), which fetches the same
pinned dependencies with the commands above, then:

```bash
cd native/avogadro3d-sidecar
cmake --preset linux-x86_64
cmake --build --preset linux-x86_64
cd ../..
```

The `linux-x86_64` preset inherits `protocol-scout` (the same Avogadro Core/Calc
subset and commit define), builds Release, and links libstdc++ and libgcc
statically, so the executable needs only glibc (2.35 or newer, from the build host).
The job fails unless `scripts/check-engine3d-sidecar.mjs` (an ELF, glibc and
handshake check that needs only Node, no binutils) finds a real x86-64 ELF whose
`DT_NEEDED` entries are only glibc libraries, with no symbol version newer than glibc
2.35, that completes the protocol handshake: every stdout line must parse as a
protocol message for the check's session, and the commit result must report
Avogadro-backed UFF and the pinned commit. A sidecar that hangs is killed (SIGTERM,
then SIGKILL) and fails the check. It then runs `pnpm audit:engine3d-sidecar`
and all three smokes below with `CHEMDRAFT_ENGINE3D_SIDECAR` set to
`native/avogadro3d-sidecar/build/linux-x86_64/avogadro3d-sidecar` (the examples below name the
`protocol-scout` build), and uploads the artifact `engine3d-sidecar-linux-x86_64`
(the binary and its `.sha256`), printing the SHA-256 and the run id in the job summary.

A maintainer commits that binary (mode 0755) and puts the run id and SHA-256 into
`scripts/engine3d-sidecar-linux.json` and `docs/architecture/dependency-inventory.md`;
`docs/releasing/linux.md` ("The x86_64 3D sidecar") lists the steps. Linux packaging
(`.github/workflows/linux-build.yml`) never builds the sidecar or writes over the
committed file: `scripts/verify-committed-linux-sidecar.mjs` checks its SHA-256
against the pin and repeats the handshake check, and fails while the pin still reads
`PENDING-MAINTAINER-COMMIT`. The sidecars inside the finished `.deb` and AppImage are
checked against the same pin and must be regular files with mode 0755 (`--packaged`). The
container smoke repeats the mode and handshake checks on the sidecar installed from the
`.deb` and the AppImage on each distro. Changing the avogadrolibs
commit pinned in `CMakeLists.txt` requires a rebuilt, recommitted Linux sidecar, as
for the other platforms. aarch64 Linux has no build and stays a placeholder.

Without the local `_deps` checkout, the CMake preset intentionally fails rather
than falling back to placeholder mechanics. A no-Avogadro fallback build can be
made explicitly for protocol debugging only:

```bash
mkdir -p native/avogadro3d-sidecar/build/protocol-scout
c++ -std=c++17 \
  '-DCHEMDRAFT_AVOGADRO3D_AVOGADRO_COMMIT="5153158525a7752c309925001d7bf6ac63154c58"' \
  native/avogadro3d-sidecar/src/main.cpp \
  -o native/avogadro3d-sidecar/build/protocol-scout/avogadro3d-sidecar
```

Run the stdio proof:

```bash
native/avogadro3d-sidecar/build/protocol-scout/avogadro3d-sidecar --stdio
```

Run the ChemDraft real-structure smoke against a built sidecar:

```bash
CHEMDRAFT_ENGINE3D_SIDECAR=native/avogadro3d-sidecar/build/protocol-scout/avogadro3d-sidecar pnpm smoke:engine3d-real-structure
```

For interactive Tauri development, `./run-app --dev` automatically exports
`CHEMDRAFT_ENGINE3D_SIDECAR` when this local binary exists. If another project
already owns port 5173, it chooses the next free port and passes that same port
to Vite and Tauri.

The smoke uses a real 43-atom charged structure, sends world-space atom drag
commands, rejects bulk rigid-body drift/collapse, checks selected-bond stretch,
and requires commit metadata to report `forceField.name === "UFF"` and
`avogadroBacked === true`.

Two sibling smokes cover the env-gated drag/settle experiments (they control the
flags themselves, so flags leaking in from the calling shell cannot skew them):

```bash
# Continuous-drag spin/jitter regression: holds the dragged atom at one fixed
# target for 200 frames and asserts the mask-frozen bulk (the atoms only the
# Kabsch alignment can move) accumulates no unbounded rotation/translation.
CHEMDRAFT_ENGINE3D_SIDECAR=native/avogadro3d-sidecar/build/protocol-scout/avogadro3d-sidecar pnpm smoke:engine3d-hold-steady

# Annealed-settle energy A/B on a flexible molecule: folds n-octane into a
# strained torsion basin and asserts the anneal strictly lowers final energy
# with geometry still safe.
CHEMDRAFT_ENGINE3D_SIDECAR=native/avogadro3d-sidecar/build/protocol-scout/avogadro3d-sidecar pnpm smoke:engine3d-anneal-energy
```

Runtime env flags (all off by default; the sidecar reads them at startup):

```text
CHEMDRAFT_ENGINE3D_TIMING           stderr [engine3d-timing] phase lines
CHEMDRAFT_ENGINE3D_NO_REUSE         force a force-field rebuild per optimize (benchmark only)
CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG  keep FIRE optimizer state across updateDrag frames
CHEMDRAFT_ENGINE3D_ANNEAL_SETTLE    endDrag-only deterministic torsion-trial settle
```

Send one JSON request per line. For example:

```json
{"protocolVersion":2,"requestId":"r1","type":"createSession","input":{"molfile":"...","format":"molfile-v2000","atomIdByMolfileIndex":["a1","a2"],"graphSignature":"fixture","bondSignature":"fixture"}}
{"protocolVersion":2,"requestId":"r2","sessionId":"engine3d-session-1","type":"beginDrag","atomId":"a2"}
{"protocolVersion":2,"requestId":"r3","sessionId":"engine3d-session-1","type":"updateDrag","atomId":"a2","target":{"x":1.5,"y":0.2,"z":0.6}}
{"protocolVersion":2,"requestId":"r4","sessionId":"engine3d-session-1","type":"endDrag","atomId":"a2"}
{"protocolVersion":2,"requestId":"r5","sessionId":"engine3d-session-1","type":"commit"}
{"protocolVersion":2,"requestId":"r6","sessionId":"engine3d-session-1","type":"dispose"}
```

The next native slice should keep this stdio envelope and improve the constrained
optimizer behavior before adding any product-facing rendering surface.
