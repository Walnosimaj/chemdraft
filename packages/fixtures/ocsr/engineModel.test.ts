import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { MODEL_ARTIFACTS, modelFile } from "./engine-model.mjs";

type Artifact = { filename: string; bytes: number; sha256: string };
type Choice = { path?: string; artifact?: Artifact; error?: string };

const here = fileURLToPath(new URL(".", import.meta.url));
const python = ["python3", "python"].find((command) => {
  const probe = spawnSync(command, ["-c", "import sys; sys.exit(0 if sys.version_info.major == 3 else 1)"],
    { encoding: "utf8", timeout: 3000 });
  return !probe.error && probe.status === 0;
});

// Small stand-ins for the two real checkpoints, so no model download is needed.
const fp16Bytes = Buffer.from("float16 stand-in");
const fp32Bytes = Buffer.from("float32 stand-in, longer");
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const artifacts: Artifact[] = [
  { filename: "model.fp16.pth", bytes: fp16Bytes.length, sha256: sha(fp16Bytes) },
  { filename: "model.pth", bytes: fp32Bytes.length, sha256: sha(fp32Bytes) },
];
const [fp16, fp32] = artifacts;

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function engine(files: Record<string, Buffer | "dir">, receipt?: unknown) {
  const root = mkdtempSync(join(tmpdir(), "chemdraft-engine-model-"));
  roots.push(root);
  const dir = join(root, "ocsr-engine");
  mkdirSync(dir);
  for (const [name, content] of Object.entries(files)) {
    if (content === "dir") mkdirSync(join(dir, name));
    else writeFileSync(join(dir, name), content);
  }
  if (receipt !== undefined) {
    writeFileSync(join(dir, "install.json"), typeof receipt === "string" ? receipt : JSON.stringify(receipt));
  }
  return dir;
}

const receiptOf = (artifact: Artifact) => ({ modelSha256: artifact.sha256, modelBytes: artifact.bytes });

/** The same choice from engine_model.py, run with only the standard library. */
function pythonChoice(dir: string): Choice {
  const child = spawnSync(python!, ["-I", "-B", "-c", `
import json, sys
sys.path.insert(0, sys.argv[1])
from engine_model import ModelError, find_model
data = json.load(sys.stdin)
try:
    print(json.dumps({"path": find_model(data["dir"], data["artifacts"])}))
except ModelError as error:
    print(json.dumps({"error": str(error)}))
`, here], { input: JSON.stringify({ dir, artifacts }), encoding: "utf8", timeout: process.env.CI ? 19_000 : 4_000 });
  expect(child.error).toBeUndefined();
  expect(child.status, child.stderr).toBe(0);
  return JSON.parse(child.stdout);
}

/** Both helpers' choices for `dir`; they must agree on whether the model is usable and which file it is. */
function choose(dir: string): Choice {
  const node: Choice = modelFile(dir, { artifacts });
  if (python) {
    const fromPython = pythonChoice(dir);
    expect(fromPython.path, `python: ${fromPython.error}`).toBe(node.path);
    expect(fromPython.error === undefined, `python: ${fromPython.error}`).toBe(node.error === undefined);
  }
  return node;
}

describe("the real-engine check's model choice", () => {
  it("lists the two models pins.rs accepts", () => {
    expect(MODEL_ARTIFACTS.map((artifact: Artifact) => [artifact.filename, artifact.bytes])).toEqual([
      ["swin_base_char_aux_1m.fp16.pth", 194_273_060],
      ["swin_base_char_aux_1m.pth", 1_134_940_406],
    ]);
  });

  it("uses the file the receipt names when its hash, size and file all match one model", () => {
    for (const artifact of artifacts) {
      const dir = engine({ [fp16.filename]: fp16Bytes, [fp32.filename]: fp32Bytes }, receiptOf(artifact));
      expect(choose(dir)).toEqual({ path: join(dir, artifact.filename), artifact });
    }
  });

  it("refuses a receipt whose hash and size belong to different models, or to none", () => {
    const files = { [fp16.filename]: fp16Bytes, [fp32.filename]: fp32Bytes };
    for (const receipt of [
      { modelSha256: fp16.sha256, modelBytes: fp32.bytes },
      { modelSha256: fp16.sha256 },
      { modelSha256: fp16.sha256, modelBytes: String(fp16.bytes) },
      { modelSha256: "0".repeat(64), modelBytes: fp16.bytes },
      // Inherited object keys name no model (a plain-object lookup would find a function here).
      { modelSha256: "__proto__", modelBytes: fp16.bytes },
      { modelSha256: "constructor", modelBytes: fp16.bytes },
      { modelSha256: "toString", modelBytes: fp16.bytes },
      [],
    ]) {
      expect(choose(engine(files, receipt)).error, JSON.stringify(receipt)).toMatch(/not together one known model/);
    }
    expect(choose(engine(files, "{not json")).error).toMatch(/unreadable/);
  });

  it("refuses a model file of the wrong size or digest, a directory, or a missing file", () => {
    const tampered = Buffer.from(fp16Bytes);
    tampered[0] ^= 1;
    expect(choose(engine({ [fp16.filename]: tampered }, receiptOf(fp16))).error).toMatch(/SHA-256/);
    expect(choose(engine({ [fp16.filename]: fp32Bytes }, receiptOf(fp16))).error).toMatch(/bytes/);
    expect(choose(engine({ [fp16.filename]: "dir" }, receiptOf(fp16))).error).toMatch(/not a regular file/);
    expect(choose(engine({ [fp32.filename]: fp32Bytes }, receiptOf(fp16))).error).toMatch(/missing/);
  });

  it("refuses a model that is a symbolic link, even to the right bytes", (context) => {
    const dir = engine({ "elsewhere.pth": fp16Bytes }, receiptOf(fp16));
    try {
      symlinkSync(join(dir, "elsewhere.pth"), join(dir, fp16.filename));
    } catch {
      context.skip(); // Windows without the privilege to make symbolic links
    }
    expect(choose(dir).error).toMatch(/symbolic link/);
  });

  it("without a receipt, verifies the first known file present", () => {
    const dir = engine({ [fp32.filename]: fp32Bytes });
    expect(choose(dir)).toEqual({ path: join(dir, fp32.filename), artifact: fp32 });
    const wrong = Buffer.from(fp32Bytes);
    wrong[3] ^= 1;
    expect(choose(engine({ [fp32.filename]: wrong })).error).toMatch(/SHA-256/);
    expect(choose(engine({ [fp32.filename]: fp16Bytes })).error).toMatch(/bytes/);
    expect(choose(engine({})).error).toMatch(/no model file/);
  });

  it("returns an absolute path for a relative engine folder", () => {
    const dir = engine({ [fp16.filename]: fp16Bytes }, receiptOf(fp16));
    const choice = choose(relative(process.cwd(), dir));
    expect(choice.path).toBe(join(dir, fp16.filename));
  });

  it("skips only the digest when asked to scan quickly", () => {
    const tampered = Buffer.from(fp16Bytes);
    tampered[0] ^= 1;
    const dir = engine({ [fp16.filename]: tampered }, receiptOf(fp16));
    expect(modelFile(dir, { artifacts, hash: false }).path).toBe(join(dir, fp16.filename));
    expect(modelFile(dir, { artifacts }).error).toMatch(/SHA-256/);
  });
});
