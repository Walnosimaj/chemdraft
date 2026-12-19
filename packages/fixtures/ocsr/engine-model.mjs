// Which model file an installed OCSR engine holds, checked before the real-engine check runs it.
// engine_model.py applies the same rules on the Python side; engineModel.test.ts tests both.

import { createHash } from "node:crypto";
import { closeSync, lstatSync, openSync, readFileSync, readSync } from "node:fs";
import { join, resolve } from "node:path";

// The two checkpoints an engine may hold: apps/desktop/src-tauri/src/ocsr_engine/pins.rs MODEL and
// LEGACY_FP32_MODEL (ACCEPTED_MODELS), with the file name, size and SHA-256 of each.
export const MODEL_ARTIFACTS = Object.freeze([
  Object.freeze({
    filename: "swin_base_char_aux_1m.fp16.pth",
    bytes: 194_273_060,
    sha256: "62fc3d9282b10904c2ed60f67aed599ef967d490a39e1ac72595be299dfdcfb1",
  }),
  Object.freeze({
    filename: "swin_base_char_aux_1m.pth",
    bytes: 1_134_940_406,
    sha256: "6f0df56fa32b5ffc21f8c7f311ef333da522f590bf5622e966c6bcb1f2d9ea1d",
  }),
]);

export function sha256File(path) {
  const hash = createHash("sha256");
  const buffer = Buffer.alloc(1 << 20);
  const fd = openSync(path, "r");
  try {
    for (;;) {
      const read = readSync(fd, buffer, 0, buffer.length, null);
      if (read === 0) break;
      hash.update(buffer.subarray(0, read));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest("hex");
}

/**
 * Why `path` is not `artifact`'s model file, or undefined when it is: a regular file (not a directory
 * or a symbolic link) of the artifact's size and, when `hash` is set, its SHA-256.
 */
export function modelFileProblem(path, artifact, { hash = true } = {}) {
  let info;
  try {
    info = lstatSync(path);
  } catch {
    return `${path} is missing`;
  }
  if (info.isSymbolicLink()) return `${path} is a symbolic link, not the model file itself`;
  if (!info.isFile()) return `${path} is not a regular file`;
  if (info.size !== artifact.bytes) {
    return `${path} is ${info.size} bytes; ${artifact.filename} is ${artifact.bytes} bytes`;
  }
  if (hash) {
    const digest = sha256File(path);
    if (digest !== artifact.sha256) {
      return `${path} has SHA-256 ${digest}; ${artifact.filename} has ${artifact.sha256}`;
    }
  }
  return undefined;
}

function lexists(path) {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * The model file the engine at `engineDir` holds, as `{ path, artifact }`, or `{ error }`.
 *
 * With an install.json receipt, the model hash and size it records must both belong to one known
 * artifact (looked up in a Map, so a hash such as "__proto__" names nothing), and that artifact's file
 * must be present with that size and hash. Without a receipt, the first known file present is used,
 * after the same check. `hash: false` skips only the SHA-256 (for a quick scan of many engines); check
 * the chosen engine again with it on before running anything.
 */
export function modelFile(engineDir, { hash = true, artifacts = MODEL_ARTIFACTS } = {}) {
  const engine = resolve(engineDir);
  const bySha256 = new Map(artifacts.map((artifact) => [artifact.sha256, artifact]));
  const receipt = join(engine, "install.json");
  let artifact;
  if (lexists(receipt)) {
    let recorded;
    try {
      recorded = JSON.parse(readFileSync(receipt, "utf8"));
    } catch (error) {
      return { error: `${receipt} is unreadable: ${error.message}` };
    }
    const sha = recorded?.modelSha256;
    const size = recorded?.modelBytes;
    const named = typeof sha === "string" ? bySha256.get(sha) : undefined;
    if (!named || size !== named.bytes) {
      const known = artifacts.map((candidate) => `${candidate.sha256} ${candidate.bytes} bytes`).join(", ");
      return {
        error: `${receipt} records model SHA-256 ${JSON.stringify(sha)} and size ${JSON.stringify(size)}, which are not together one known model (${known})`,
      };
    }
    artifact = named;
  } else {
    artifact = artifacts.find((candidate) => lexists(join(engine, candidate.filename)));
    if (!artifact) {
      return { error: `no model file in ${engine} (looked for ${artifacts.map((a) => a.filename).join(" or ")})` };
    }
  }
  const path = join(engine, artifact.filename);
  const problem = modelFileProblem(path, artifact, { hash });
  return problem ? { error: problem } : { path, artifact };
}
