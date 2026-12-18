#!/usr/bin/env node
// Opt-in real-engine OCSR accuracy check (`pnpm test:ocsr-real`). Not part of `pnpm test`: it needs
// an installed MolScribe engine and its model (about 1.1 GB as float32, about 0.2 GB as float16), which CI does not have.
//
// Finds an installed engine, then runs real_engine_check.py with that engine's own venv interpreter
// against the sidecar in this checkout. Set CHEMDRAFT_OCSR_ENGINE_DIR to an `ocsr-engine` directory
// to choose one; otherwise every ChemDraft app data folder (the stable app and every dev build) is
// searched and the most recently installed engine is used.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../..");
const sidecar = join(repoRoot, "apps/desktop/src-tauri/resources/ocsr/molscribe_sidecar.py");
// The two checkpoints an engine may hold (pins.rs ACCEPTED_MODELS), by the SHA-256 its install.json records.
const MODEL_FILES_BY_SHA256 = {
  "62fc3d9282b10904c2ed60f67aed599ef967d490a39e1ac72595be299dfdcfb1": "swin_base_char_aux_1m.fp16.pth",
  "6f0df56fa32b5ffc21f8c7f311ef333da522f590bf5622e966c6bcb1f2d9ea1d": "swin_base_char_aux_1m.pth",
};
const MODEL_FILENAMES = Object.values(MODEL_FILES_BY_SHA256);
const STABLE_ID = "org.chemdraft.desktop";

function venvPython(engineDir) {
  return platform() === "win32"
    ? join(engineDir, "venv", "Scripts", "python.exe")
    : join(engineDir, "venv", "bin", "python");
}

/** Where Tauri puts `app_data_dir()` for each bundle id on this OS. */
function appDataRoots() {
  if (platform() === "darwin") return [join(homedir(), "Library", "Application Support")];
  if (platform() === "win32") return [process.env.APPDATA ?? join(homedir(), "AppData", "Roaming")];
  return [process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share")];
}

/** The model file the engine holds: named by its install.json receipt, else whichever known file exists. */
function modelFile(engineDir) {
  const receipt = join(engineDir, "install.json");
  if (existsSync(receipt)) {
    let sha;
    try {
      sha = JSON.parse(readFileSync(receipt, "utf8")).modelSha256;
    } catch (error) {
      return { error: `${receipt} is unreadable: ${error.message}` };
    }
    const filename = MODEL_FILES_BY_SHA256[sha];
    if (!filename) {
      return { error: `${receipt} records an unknown model hash ${JSON.stringify(sha)}; expected one of ${Object.keys(MODEL_FILES_BY_SHA256).join(", ")}` };
    }
    return existsSync(join(engineDir, filename)) ? { filename } : { error: `${receipt} names ${filename}, which is missing` };
  }
  const filename = MODEL_FILENAMES.find((name) => existsSync(join(engineDir, name)));
  return filename ? { filename } : { error: `no model file (${MODEL_FILENAMES.join(" or ")})` };
}

function isUsable(engineDir) {
  return existsSync(venvPython(engineDir)) && modelFile(engineDir).filename !== undefined;
}

function discoverEngines() {
  const found = [];
  for (const root of appDataRoots()) {
    let entries = [];
    try {
      entries = readdirSync(root);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (name !== STABLE_ID && name !== `${STABLE_ID}.dev` && !name.startsWith(`${STABLE_ID}.dev.`)) continue;
      const engineDir = join(root, name, "ocsr-engine");
      if (!isUsable(engineDir)) continue;
      const receipt = join(engineDir, "install.json");
      const installedAt = existsSync(receipt) ? statSync(receipt).mtimeMs : 0;
      found.push({ engineDir, installedAt });
    }
  }
  return found.sort((a, b) => b.installedAt - a.installedAt).map((entry) => entry.engineDir);
}

let engineDir = process.env.CHEMDRAFT_OCSR_ENGINE_DIR;
if (engineDir) {
  if (!isUsable(engineDir)) {
    console.error(
      `CHEMDRAFT_OCSR_ENGINE_DIR=${engineDir} has no venv interpreter (${venvPython(engineDir)}) or no usable model: ${modelFile(engineDir).error ?? "unknown"}.`
    );
    process.exit(2);
  }
} else {
  const engines = discoverEngines();
  if (engines.length === 0) {
    console.error(
      "No installed OCSR engine found in the ChemDraft app data folders. Install it from the app " +
        "(Add or Remove Plugins → Structure from Image), or set CHEMDRAFT_OCSR_ENGINE_DIR."
    );
    process.exit(2);
  }
  if (engines.length > 1) console.log(`found ${engines.length} engines; using the newest:\n  ${engines.join("\n  ")}`);
  engineDir = engines[0];
}

const result = spawnSync(
  venvPython(engineDir),
  [join(here, "real_engine_check.py"), "--engine", engineDir, "--sidecar", sidecar, "--fixtures", here],
  { stdio: "inherit" }
);
if (result.error) {
  console.error(`Could not start ${venvPython(engineDir)}: ${result.error.message}`);
  process.exit(2);
}
process.exit(result.status ?? 1);
