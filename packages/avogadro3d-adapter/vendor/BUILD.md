# Interactive 3D WebAssembly module — build provenance

`avogadro3d.js` + `avogadro3d.wasm` are ChemDraft's Interactive 3D session code,
`vendor/src/engine3d_session.cpp`, compiled with Emscripten into a single-threaded
WebAssembly module on avogadrolibs Core and Calc (UFF and its optimizer). The module exposes the
session as a class:

```js
const Module = await initAvogadro3dModule({ wasmBinary });
const session = new Module.Engine3dSession();
const lines = session.handle(requestLine); // every line one request prints, each ending in "\n"
session.takeDiagnostics();                 // timing text since the last call
session.delete();
JSON.parse(Module.buildInfo());            // {"name":"avogadro3d-wasm","version":"engine3d-module-1","sourceCommit":"…","protocolVersion":2}
```

A commit from the module reports engine `avogadro3d-wasm` / `engine3d-module-1` with the pinned
avogadrolibs commit. Until 1.2.5 the same file also built a native helper that ran the session
from stdin; that helper and its native-only code are gone, and the file now holds only what the
module compiles.

The `wasm-build` job in `.github/workflows/engine3d-module.yml` builds the module and uploads it
as the `avogadro3d-wasm` workflow artifact. The bytes are committed here, and the app loads the
module lazily, in a worker per Interactive 3D session (AGENTS.md section 13).

## Vendored artifact

The committed bytes are the `avogadro3d-wasm` artifact from `wasm-build` run **50523113613**,
built with `-sDYNAMIC_EXECUTION=0 -sEMBIND_AOT=1`. Its build manifest names the ChemDraft source and
the avogadrolibs, image and Eigen pins below. This run used the two-build check: its
`"reproducible": true` compared two whole builds in fresh containers. It built the session source
with the direction-sweep fix to the hard-pull relaxation. Only the wasm changed. The js glue is unchanged
from run 49015546449. The link map is not: that run's link map named
`native/avogadro3d-sidecar/src/main.cpp.o` on line 1, and the committed file was later edited by
hand. `link-map.txt` is now run 50523113613's artifact, byte for byte.

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `avogadro3d.js` | 48,886 | `291ce5cc5d1930325b49608f7c562d672cf27215374de27ec9b007eea0f4b2bd` |
| `avogadro3d.wasm` | 836,583 | `4396dfab38edc1e23f1519ff6f14ffa5df0a17a58baf430ac9dc57002a7118f7` |

`link-map.txt` is the link map from run 50523113613's artifact. It lists the objects in that link.
`licenses/` carries the corresponding texts:
`avogadrolibs-LICENSE.txt`, `cppoptlib-LICENSE.txt`, `Eigen-COPYING.MPL2.txt`,
`emscripten-LICENSE.txt`, `musl-COPYRIGHT.txt`, `libcxx-LICENSE.txt`,
`libcxxabi-LICENSE.txt`, `compiler-rt-LICENSE.txt`, `libunwind-LICENSE.txt`, and
`dlmalloc-NOTICE.txt`. `NOTICE` and `docs/architecture/dependency-inventory.md` record each
component. `avogadro3d.pins.test.ts` checks the hashes and records;
`audit-avogadro3d-module.mjs` checks the link-map-to-license mapping.

The audit checks properties and drift of the built module by behaviour; tampering is covered by wasm-pin and review.
The `wasm-pin` rebuild from pinned inputs and the hashes in `src/pins.ts` prove the vendored bytes;
`audit-avogadro3d-module.mjs` checks the built module's runtime properties and link-map-to-license mapping,
while its CMake, workflow and generated-output text checks are drift hints rather than tamper checks.

To replace the bytes, take both module files and `link-map.txt` from a green `wasm-build` run's
`avogadro3d-wasm` artifact (its `build-manifest.json` has `"reproducible": true` only when the two
whole builds gave equal bytes), update `PINNED_AVOGADRO3D_GLUE_SHA256` and
`PINNED_AVOGADRO3D_WASM_SHA256` in `src/pins.ts`, and update this file's run id, hashes and sizes.
Update the license texts and records if the new link map changes the component set. The `wasm-pin`
job compares the committed bytes with the rebuild from the same change.

## Pins

The same values as `src/pins.ts`, which the job reads:

```text
PINNED_AVOGADROLIBS_COMMIT = 5153158525a7752c309925001d7bf6ac63154c58
PINNED_EMSCRIPTEN_VERSION = 4.0.7
PINNED_EMSDK_IMAGE = emscripten/emsdk:4.0.7
PINNED_EMSDK_IMAGE_DIGEST = sha256:8acec700a48dbff5250afc1e3ee545b7c002b689043ee82c277de6481a237fd7
PINNED_EIGEN_VERSION = 5.0.1
PINNED_EIGEN_TARBALL_SHA256 = e9c326dc8c05cd1e044c71f30f1b2e34a6161a3b6ecf445d56b53ff1669e3dec
```

- avogadrolibs `5153158` is the merge of pull request #3475 (2026-11-28), which allows an
  Emscripten build with `USE_QT=OFF USE_OPENGL=OFF`. Emscripten 4.0.7 and Eigen 5.0.1 are what
  upstream's own headless CI job (`.github/workflows/build_wasm.yml`, job `headless`) uses.
- The image digest is the single linux/amd64 manifest of `emscripten/emsdk:4.0.7`. With the
  digest set to `PENDING`, the job pulls by tag, builds and uploads, then fails naming the
  digest to pin.
- The emsdk 4.0.7 image is Ubuntu 22.04, whose CMake (3.22) is older than the 3.24 that
  upstream's `tests/wasm` project and `cmake/CMakeLists.txt` require. The job therefore adds
  Kitware's CMake release, set in the workflow (not a module pin, since it leaves nothing in the
  output): `CMAKE_VERSION = 3.31.6`, `cmake-3.31.6-linux-x86_64.tar.gz` SHA-256
  `5a1133ff103c71eb5120e2cc3de922733e7d8a26a98ae716397e8676adb367bf`. Ninja comes from the
  image's apt (`ninja-build`) when the image has none.

Nothing is patched, and nothing is fetched by tag or branch: avogadrolibs by commit with no tags
(its CMake runs `git describe`, and tags are movable), Eigen and CMake as
tarballs checked with `sha256sum -c`.

## Recipe

What the `wasm-build` job runs. `_wasm/` is inside the ChemDraft checkout, which is mounted at
`/src` in the image.

On the runner:

```sh
# The pins, from src/pins.ts; an empty value fails.
sed -n 's/^export const PINNED_AVOGADROLIBS_COMMIT = "\(.*\)";$/\1/p' packages/avogadro3d-adapter/src/pins.ts
# … and likewise for the other five.
docker pull emscripten/emsdk@sha256:8acec700a48dbff5250afc1e3ee545b7c002b689043ee82c277de6481a237fd7

git init -q _wasm/avogadrolibs
git -C _wasm/avogadrolibs remote add origin https://github.com/OpenChemistry/avogadrolibs.git
git -C _wasm/avogadrolibs fetch --no-tags --depth 1 origin 5153158525a7752c309925001d7bf6ac63154c58
git -C _wasm/avogadrolibs -c advice.detachedHead=false checkout FETCH_HEAD
# Fails unless rev-parse HEAD is the pin and `git tag` prints nothing.
curl -fsSL --retry 3 -o _wasm/eigen-5.0.1.tar.gz https://gitlab.com/libeigen/eigen/-/archive/5.0.1/eigen-5.0.1.tar.gz
(cd _wasm && echo "e9c326dc8c05cd1e044c71f30f1b2e34a6161a3b6ecf445d56b53ff1669e3dec  eigen-5.0.1.tar.gz" | sha256sum -c -)
tar -xzf _wasm/eigen-5.0.1.tar.gz -C _wasm
curl -fsSL --retry 3 -o _wasm/cmake-3.31.6-linux-x86_64.tar.gz https://github.com/Kitware/CMake/releases/download/v3.31.6/cmake-3.31.6-linux-x86_64.tar.gz
(cd _wasm && echo "5a1133ff103c71eb5120e2cc3de922733e7d8a26a98ae716397e8676adb367bf  cmake-3.31.6-linux-x86_64.tar.gz" | sha256sum -c -)
tar -xzf _wasm/cmake-3.31.6-linux-x86_64.tar.gz -C _wasm && mv _wasm/cmake-3.31.6-linux-x86_64 _wasm/cmake
# The repository is "type": "module"; node must run the generated .js files as scripts.
printf '{"type":"commonjs"}\n' > _wasm/package.json
```

In the image, under `setarch -R` (see [Reproducibility](#reproducibility) for the
`docker run`; the job's script also hands `_wasm/` back to the runner user when it exits):

```sh
# Fails unless /proc/self/personality has ADDR_NO_RANDOMIZE (0x0040000) set.
uname -r; ulimit -s; env -0 | wc -c    # the address-layout inputs, recorded in build-manifest.json
git config --global --add safe.directory '*'   # avogadrolibs' version reads its HEAD commit
export PATH="/src/_wasm/cmake/bin:$PATH"
command -v ninja || { apt-get -qq update && apt-get -qq install -y --no-install-recommends ninja-build; }
cmake --version; ninja --version; emcc --version
EIGEN=/src/_wasm/eigen
STAGE=/src/_wasm/stage
LIBRARY_FLAGS="-fwasm-exceptions -DEIGEN_MPL2_ONLY -ffile-prefix-map=/src=."

cmake -S _wasm/eigen-5.0.1 -B _wasm/eigen-build -DCMAKE_INSTALL_PREFIX=$EIGEN \
  -DEIGEN_BUILD_TESTING=OFF -DEIGEN_BUILD_BLAS=OFF -DEIGEN_BUILD_LAPACK=OFF \
  -DEIGEN_BUILD_DEMOS=OFF -DEIGEN_BUILD_DOC=OFF -DEIGEN_BUILD_PKGCONFIG=OFF
cmake --install _wasm/eigen-build

emcmake cmake -S _wasm/avogadrolibs -B _wasm/build-avo -G Ninja -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_INSTALL_PREFIX=$STAGE -DCMAKE_FIND_ROOT_PATH=$EIGEN \
  -DUSE_QT=OFF -DUSE_OPENGL=OFF -DBUILD_SHARED_LIBS=OFF -DENABLE_TESTING=OFF \
  -DENABLE_CALC_BENCHMARKS=OFF -DUSE_HDF5=OFF -DUSE_LIBARCHIVE=OFF -DUSE_LIBMSYM=OFF \
  -DUSE_MMTF=OFF -DUSE_PLOTTER=OFF -DUSE_PYTHON=OFF -DUSE_SPGLIB=OFF \
  "-DCMAKE_C_FLAGS=$LIBRARY_FLAGS" "-DCMAKE_CXX_FLAGS=$LIBRARY_FLAGS"
cmake --build _wasm/build-avo && cmake --install _wasm/build-avo

# Upstream's downstream smoke test (UFF on a distorted water), under node.
emcmake cmake -S _wasm/avogadrolibs/tests/wasm -B _wasm/build-smoke -G Ninja -DCMAKE_BUILD_TYPE=Release \
  "-DCMAKE_PREFIX_PATH=$STAGE;$EIGEN" "-DCMAKE_FIND_ROOT_PATH=$STAGE;$EIGEN" \
  -DCMAKE_CXX_FLAGS=-fwasm-exceptions -DCMAKE_EXE_LINKER_FLAGS=-fwasm-exceptions
cmake --build _wasm/build-smoke && node _wasm/build-smoke/smoke.js

# The module.
emcmake cmake -S packages/avogadro3d-adapter/vendor/cmake -B _wasm/build-module -G Ninja -DCMAKE_BUILD_TYPE=Release \
  "-DCMAKE_PREFIX_PATH=$STAGE;$EIGEN" "-DCMAKE_FIND_ROOT_PATH=$STAGE;$EIGEN" \
  -DCHEMDRAFT_AVOGADRO3D_AVOGADRO_COMMIT=5153158525a7752c309925001d7bf6ac63154c58 \
  -DCMAKE_EXE_LINKER_FLAGS=-Wl,--trace
cmake --build _wasm/build-module 2>&1 | tee _wasm/build-module.log
```

Back on the runner, `_wasm/info/link-map.txt` is written from that log: wasm-ld's `--trace` lines,
then a line naming the glue. The job runs the whole image part twice, each time in its own
`docker run` with every build folder (`eigen-build`, `eigen`, `build-avo`, `stage`, `build-smoke`,
`build-module`, `info`) new: the first build is moved to `_wasm/first/`, and the second, built at
the same paths (the link map records them), is the one checked and uploaded.

`CMAKE_C_FLAGS` is the one addition to upstream's configure besides the exception and Eigen
flags. Some of avogadrolibs' third-party code is C, and CMake appends the C compiler's implicit
link libraries to every C++ link that uses it. Without `-fwasm-exceptions` in the C flags, CMake
detects those as Emscripten's no-exception C++ runtime (`c++-noexcept`, `c++abi-debug-noexcept`),
and the link fails with duplicate symbols against the exception-enabled runtime
(`__cxa_uncaught_exceptions`, first seen linking upstream's `qube` tool).

The job then checks, uploads, and fails on any of these:

1. **Two builds.** `avogadro3d.wasm`, `avogadro3d.js` and `link-map.txt` from the first and
   second builds must have equal SHA-256 (`The two builds of the module differ: <file> …`). On a
   mismatch, both builds' copies of each differing file are uploaded as `avogadro3d-wasm-mismatch`.
2. **Handshake.** In the image's node, the glue is loaded with `createRequire`,
   `await initAvogadro3dModule({ wasmBinary })` is called, and each line of
   `scripts/fixtures/engine3d-conformance/inputs/handshake.jsonl` (the ethanol createSession,
   ping, commit, dispose) goes to `Engine3dSession.handle`. Every output line must be JSON with
   `protocolVersion` 2. All four responses must be `ok: true`, and createSession must send a
   `ready` event. The commit's `result.engine` must be
   `{"name":"avogadro3d-wasm","version":"engine3d-module-1","sourceCommit":"<pin>"}`, with
   `result.forceField.name` `UFF` and `avogadroBacked` true. `buildInfo()` must give that
   engine plus `"protocolVersion":2`.
3. **Exception instructions.** binaryen's `wasm-dis` (from the image) disassembles the module,
   `packages/rdkit-adapter/vendor/RDKit_minimal.wasm` and `packages/isospec-adapter/vendor/IsoSpec.wasm`.
   A file is `exnref` if an instruction line starts with `try_table`, `legacy` if one starts
   with `try` (names and strings do not count), else `none`. All three must be the same kind.
4. **Artifact.** `_wasm/artifact/` holds `avogadro3d.js`, `avogadro3d.wasm`, their `.sha256`
   files, `link-map.txt` (wasm-ld's `--trace` lines from the second build, then a line naming the
   glue) and `build-manifest.json` (sources, image, tool versions, flags, exception kind,
   address-layout inputs, hashes, run id). It is uploaded as `avogadro3d-wasm` on every run that gets as far as
   linking, whatever the hashes.

### The pin check in `cmake/CMakeLists.txt`

`CHEMDRAFT_AVOGADRO3D_AVOGADRO_COMMIT` (the commit the module reports) must first be 40
characters long (`string(LENGTH …)`), then match `^[0-9a-f]+$`; anything else is a
`FATAL_ERROR`. CMake's regular expressions have no counted repetition, so a `{40}` pattern
would refuse every valid pin.

## Reproducibility

Two builds from the same inputs did not always give the same `avogadro3d.wasm`. Experiments found
the session object (then `main.cpp.o`, now `engine3d_session.cpp.o`) and every `wasm-opt` step
deterministic, and four avogadrolibs objects (`avogadro/core`
`molecule.cpp.o`, `slaterset.cpp.o`, `internalcoordinates.cpp.o` and `avogadro/calc`
`energyoptimizer.cpp.o`) compiling to two to four different outputs in six compiles under every
flag tried. With ASLR disabled for the compiler they compiled to one output: clang's output for
these objects depends on where ASLR places its memory.

So every compile and link runs under `setarch "$(uname -m)" -R` in the emsdk container, which sets
`ADDR_NO_RANDOMIZE` in the personality every process in the container inherits; no compiler, linker
or optimizer flag changes. That needs the `personality(0x0040000)` system call, which Docker's
default seccomp profile refuses (it allows `personality` only with 0x0, 0x8, 0x20000, 0x20008 and
0xffffffff). Rather than `seccomp=unconfined`, the build containers run with
`.github/engine3d-module/seccomp-personality.json`: Docker's default profile
(`moby/profiles` `seccomp/v0.3.0`, the one docker-v29 builds in) plus one rule allowing
`personality(0x0040000)`, and nothing else. The job copies the profile to `$RUNNER_TEMP`, outside
the workspace the build containers mount, checks that copy against the upstream file (SHA-256
`6416b47770785a41ac59073cdc77d9fe98517df2799dc83ef207e622de3053f6`) on every run, and gives
that copy to both builds. The in-image script is mounted read-only from `$RUNNER_TEMP` too, not
passed in the environment, so no compiler inherits it.

With ASLR off the output is stable for one address layout, which the kernel, the stack limit and
the size of the environment set. Two builds in one job share all three, so the two-build check
cannot see them change; `build-manifest.json` records them under `layout` (`kernel`,
`stackLimit`, `environmentBytes`) so that a later change of hash can be traced to one of them.

To reproduce one build locally (an x86_64 Linux Docker host; after the runner steps above, with
`build-in-image.sh` in the checkout holding the image commands of the recipe), from the checkout:

```sh
docker run --rm --security-opt seccomp=.github/engine3d-module/seccomp-personality.json \
  -v "$PWD:/src" -w /src -e HOST_IDS="$(id -u):$(id -g)" \
  emscripten/emsdk@sha256:8acec700a48dbff5250afc1e3ee545b7c002b689043ee82c277de6481a237fd7 \
  bash -c 'setarch "$(uname -m)" -R bash -euo pipefail build-in-image.sh; status=$?; chown -R "$HOST_IDS" _wasm; exit $status'
```

The build runs as root in the image (it may install `ninja-build`); the last step hands `_wasm/`
back to you whether or not it succeeded. `HOST_IDS` is read by that step only, not by the recipe.

Run it twice, moving `_wasm/`'s build folders aside in between, and compare the outputs with
`sha256sum`.

## Flags and why

Compile (the module): `-O3 -DNDEBUG` (Release), `-std=c++17`, `-fwasm-exceptions`,
`-ffile-prefix-map=<checkout>=.`, `-DCHEMDRAFT_AVOGADRO3D_USE_AVOGADRO_CALC=1`,
`-DCHEMDRAFT_AVOGADRO3D_AVOGADRO_COMMIT="<pin>"`, `-DEIGEN_MPL2_ONLY`.
Compile (avogadrolibs, C and C++): `-fwasm-exceptions -DEIGEN_MPL2_ONLY -ffile-prefix-map=/src=.`.

Link: `-O3 -fwasm-exceptions --bind -sMODULARIZE=1 -sEXPORT_NAME=initAvogadro3dModule
-sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=2GB -sSTACK_OVERFLOW_CHECK=1
-sENVIRONMENT=web,worker,node -sFILESYSTEM=0 -sDYNAMIC_EXECUTION=0 -sEMBIND_AOT=1
-sEXPORTED_RUNTIME_METHODS=ENV`.

- **`-fwasm-exceptions` on every compile and link**, avogadrolibs, the smoke test and the
  module alike. This gives real WebAssembly exceptions, as in the vendored RDKit and IsoSpec
  modules. The session code catches C++ exceptions and avogadrolibs and the C++ library can
  throw them; without exception support a throw would abort the instance instead of reaching
  the catch.
- **Exception kind: `legacy`** (`try`/`catch`, not `try_table`/exnref). RDKit_minimal.wasm and
  IsoSpec.wasm are both legacy. Node's V8 rejects both with legacy exception handling switched
  off and accepts both with exnref switched off. Emscripten 4.0.7 emits legacy instructions by
  default, so no encoding setting (`-sWASM_LEGACY_EXCEPTIONS`) is needed or set, and the job's
  check confirms the kind on every run.
- **`EIGEN_MPL2_ONLY`.** Eigen is MPL-2.0 apart from a few LGPL modules. The define turns
  including any of them into a compile error, so a module that builds contains only MPL-2.0
  Eigen code.
- **Memory grows up to 2 GB**, like IsoSpec's.
- **No file system** (`-sFILESYSTEM=0`). The module reads nothing from disk; requests and
  answers are strings.
- **No threads** (no `-pthread`). The module needs no `SharedArrayBuffer`, so the app needs no
  cross-origin isolation to load it.
- `MODULARIZE` + `EXPORT_NAME=initAvogadro3dModule` give it the same loader shape as
  `initRDKitModule` and `initIsoSpecModule`. `ENVIRONMENT=web,worker,node` lets one artifact
  serve the worker and node tests. `EXPORTED_RUNTIME_METHODS=ENV` lets a caller set
  `CHEMDRAFT_ENGINE3D_*` switches before creating a session: the worker sets the ones the
  desktop shell found in its own environment (`engine3d_status`).
- The link needed no `--no-entry`: Emscripten links a module without `main` as it is.
- `-ffile-prefix-map` keeps checkout paths out of the output. Together with the pinned image
  and sources and ASLR off (see Reproducibility), that lets two builds give the same bytes.

## Licenses

- avogadrolibs (Core, Calc): BSD-3-Clause.
- cppoptlib (the optimizer avogadrolibs Calc includes): MIT.
- Eigen: MPL-2.0, restricted to its MPL-2.0 parts by `EIGEN_MPL2_ONLY`.
- Emscripten's JavaScript glue and embind-rtti, stubs and noexit objects: MIT or University of
  Illinois/NCSA.
- musl libc: MIT; libc++, libc++abi, compiler-rt and libunwind: Apache-2.0 WITH LLVM-exception;
  dlmalloc: CC0-1.0 public-domain notice.

The corresponding texts are committed in `licenses/`; `NOTICE` and the dependency inventory name
every component.

## Credit

Built on the Avogadro project's avogadrolibs. Geoff Hutchison, Avogadro's maintainer, added the headless WebAssembly build this module uses (avogadrolibs pull request #3475) and pointed ChemDraft to it. Thank you.
