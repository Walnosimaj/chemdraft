// Sources are repository-relative; targets are relative to Tauri's resource directory.
// Keep release checks and fixtures driven by this list when adding bundled licences.
export const requiredLicenseFiles = [
  { source: "NOTICE", target: "licenses/NOTICE" },
  { source: "LICENSE", target: "licenses/LICENSE" },
  { source: "packages/export-engine/src/fonts/LICENSE_NOTO.txt", target: "licenses/LICENSE_NOTO.txt" },
  { source: "packages/export-engine/src/fonts/LICENSE_DEJAVU.txt", target: "licenses/LICENSE_DEJAVU.txt" },
  { source: "packages/export-engine/src/fonts/LICENSE_PATRICK_HAND.txt", target: "licenses/LICENSE_PATRICK_HAND.txt" },
  // Statically linked into the avogadro3d-sidecar shipped on every platform (NOTICE).
  { source: "native/avogadro3d-sidecar/licenses/avogadrolibs-LICENSE.txt", target: "licenses/avogadrolibs-LICENSE.txt" },
  { source: "native/avogadro3d-sidecar/licenses/Eigen-COPYING.MPL2.txt", target: "licenses/Eigen-COPYING.MPL2.txt" },
  { source: "native/avogadro3d-sidecar/licenses/cppoptlib-LICENSE.txt", target: "licenses/cppoptlib-LICENSE.txt" },
  // Compiled into the Avogadro 3D WebAssembly module shipped inside the app (NOTICE).
  { source: "packages/avogadro3d-adapter/vendor/licenses/Eigen-COPYING.MPL2.txt", target: "licenses/avogadro3d-module-Eigen-COPYING.MPL2.txt" },
  { source: "packages/avogadro3d-adapter/vendor/licenses/avogadrolibs-LICENSE.txt", target: "licenses/avogadro3d-module-avogadrolibs-LICENSE.txt" },
  { source: "packages/avogadro3d-adapter/vendor/licenses/compiler-rt-LICENSE.txt", target: "licenses/avogadro3d-module-compiler-rt-LICENSE.txt" },
  { source: "packages/avogadro3d-adapter/vendor/licenses/cppoptlib-LICENSE.txt", target: "licenses/avogadro3d-module-cppoptlib-LICENSE.txt" },
  { source: "packages/avogadro3d-adapter/vendor/licenses/dlmalloc-NOTICE.txt", target: "licenses/avogadro3d-module-dlmalloc-NOTICE.txt" },
  { source: "packages/avogadro3d-adapter/vendor/licenses/emscripten-LICENSE.txt", target: "licenses/avogadro3d-module-emscripten-LICENSE.txt" },
  { source: "packages/avogadro3d-adapter/vendor/licenses/libcxx-LICENSE.txt", target: "licenses/avogadro3d-module-libcxx-LICENSE.txt" },
  { source: "packages/avogadro3d-adapter/vendor/licenses/libcxxabi-LICENSE.txt", target: "licenses/avogadro3d-module-libcxxabi-LICENSE.txt" },
  { source: "packages/avogadro3d-adapter/vendor/licenses/libunwind-LICENSE.txt", target: "licenses/avogadro3d-module-libunwind-LICENSE.txt" },
  { source: "packages/avogadro3d-adapter/vendor/licenses/musl-COPYRIGHT.txt", target: "licenses/avogadro3d-module-musl-COPYRIGHT.txt" }
];
