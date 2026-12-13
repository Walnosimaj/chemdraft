# The Interactive 3D WebAssembly module: native/avogadro3d-sidecar/src/main.cpp, the native helper's
# session code, compiled with Emscripten against an installed headless avogadrolibs (Core, Calc).
# Configure with emcmake; vendor/BUILD.md gives the recipe the wasm-build job in
# .github/workflows/engine3d-module.yml runs.
cmake_minimum_required(VERSION 3.24)

project(avogadro3d-module LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

find_package(AvogadroLibs REQUIRED)

set(CHEMDRAFT_AVOGADRO3D_AVOGADRO_COMMIT ""
    CACHE STRING "The OpenChemistry/avogadrolibs commit the installed AvogadroLibs was built from")

# CMake's regular expressions have no counted repetition ({40}), so check the length, then the digits.
string(LENGTH "${CHEMDRAFT_AVOGADRO3D_AVOGADRO_COMMIT}" _chemdraft_commit_length)
if(NOT _chemdraft_commit_length EQUAL 40)
  message(FATAL_ERROR
    "CHEMDRAFT_AVOGADRO3D_AVOGADRO_COMMIT must be a 40-character commit, "
    "got \"${CHEMDRAFT_AVOGADRO3D_AVOGADRO_COMMIT}\".")
endif()
if(NOT CHEMDRAFT_AVOGADRO3D_AVOGADRO_COMMIT MATCHES "^[0-9a-f]+$")
  message(FATAL_ERROR
    "CHEMDRAFT_AVOGADRO3D_AVOGADRO_COMMIT must be lowercase hexadecimal, "
    "got \"${CHEMDRAFT_AVOGADRO3D_AVOGADRO_COMMIT}\".")
endif()

get_filename_component(_chemdraft_checkout "${CMAKE_CURRENT_SOURCE_DIR}/../../../.." ABSOLUTE)

add_executable(avogadro3d "${_chemdraft_checkout}/native/avogadro3d-sidecar/src/main.cpp")
set_target_properties(avogadro3d PROPERTIES SUFFIX ".js")

# Eigen is MPL-2.0 apart from a few LGPL-licensed modules; EIGEN_MPL2_ONLY makes including any of
# them a compile error.
target_compile_definitions(avogadro3d PRIVATE
  CHEMDRAFT_AVOGADRO3D_USE_AVOGADRO_CALC=1
  CHEMDRAFT_AVOGADRO3D_AVOGADRO_COMMIT="${CHEMDRAFT_AVOGADRO3D_AVOGADRO_COMMIT}"
  EIGEN_MPL2_ONLY
)

# Real WebAssembly exceptions, like the vendored RDKit and IsoSpec modules; no checkout path in
# the output.
target_compile_options(avogadro3d PRIVATE
  -fwasm-exceptions
  "-ffile-prefix-map=${_chemdraft_checkout}=."
)

target_link_libraries(avogadro3d PRIVATE Avogadro::Calc Avogadro::Core)

# Single-threaded (no -pthread, so no SharedArrayBuffer or cross-origin isolation), no file system,
# no runtime-generated Embind JavaScript, memory that grows to 2 GB like IsoSpec's, and a loader
# shaped like initRDKitModule/initIsoSpecModule.
target_link_options(avogadro3d PRIVATE
  -O3
  -fwasm-exceptions
  --bind
  -sDYNAMIC_EXECUTION=0
  -sEMBIND_AOT=1
  -sMODULARIZE=1
  -sEXPORT_NAME=initAvogadro3dModule
  -sALLOW_MEMORY_GROWTH=1
  -sMAXIMUM_MEMORY=2GB
  -sSTACK_OVERFLOW_CHECK=1
  -sENVIRONMENT=web,worker,node
  -sFILESYSTEM=0
  -sEXPORTED_RUNTIME_METHODS=ENV
)
