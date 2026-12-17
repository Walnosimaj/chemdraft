// The pins of the Interactive 3D WebAssembly module (vendor/BUILD.md). The wasm-build job in
// .github/workflows/engine3d-module.yml reads each value with sed, so keep one
// `export const NAME = "value";` per line.

// The avogadrolibs commit (pull request #3475, the headless WebAssembly build) the module is built on.
export const PINNED_AVOGADROLIBS_COMMIT = "5153158525a7752c309925001d7bf6ac63154c58";
// The Emscripten release that compiles the module, the same as upstream's headless CI job.
export const PINNED_EMSCRIPTEN_VERSION = "4.0.7";
// The official Emscripten SDK image of that release.
export const PINNED_EMSDK_IMAGE = "emscripten/emsdk:4.0.7";
// The image's registry digest; the job pulls the image by it. PENDING makes the job pull by tag and fail naming the digest.
export const PINNED_EMSDK_IMAGE_DIGEST = "sha256:8acec700a48dbff5250afc1e3ee545b7c002b689043ee82c277de6481a237fd7";
// The Eigen release avogadrolibs is compiled against, the same as upstream's headless CI job.
export const PINNED_EIGEN_VERSION = "5.0.1";
// SHA-256 of https://gitlab.com/libeigen/eigen/-/archive/5.0.1/eigen-5.0.1.tar.gz.
export const PINNED_EIGEN_TARBALL_SHA256 = "e9c326dc8c05cd1e044c71f30f1b2e34a6161a3b6ecf445d56b53ff1669e3dec";

// avogadro3d.pins.test.ts checks both hashes against the committed bytes and vendor/BUILD.md.
export const PINNED_AVOGADRO3D_GLUE_SHA256 = "291ce5cc5d1930325b49608f7c562d672cf27215374de27ec9b007eea0f4b2bd";
export const PINNED_AVOGADRO3D_WASM_SHA256 = "57e8d444363ebf5904845b5d9ada1e2792205d6ce84179f57f4dc92573beb9f8";
