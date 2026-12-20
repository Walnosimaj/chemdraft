#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { verifyDmgSourceCommit } from "./macos-dmg.mjs";
import { COMMIT_PATTERN } from "./source-commit.mjs";

export { COMMIT_PATTERN } from "./source-commit.mjs";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
export const LINUX_BUILD_TARGET = "x86_64-unknown-linux-gnu";
export const BUILD_TARGETS = {
  "aarch64-apple-darwin": ["aarch64.dmg"],
  "x86_64-apple-darwin": ["x86_64.dmg"],
  // Per-user, all-users, and all-users offline (WebView2 bundled) NSIS installers.
  "x86_64-pc-windows-msvc": ["x64-setup.exe", "x64-allusers-setup.exe", "x64-allusers-offline-setup.exe"],
  [LINUX_BUILD_TARGET]: ["amd64.deb", "amd64.AppImage"]
};
// Every release file is ChemDraft_<version>_<suffix>, Linux included: the .deb and AppImage are the
// files Tauri writes (ChemDraft_<version>_amd64.deb / .AppImage), which the updater signatures cover.
// The target is kept in the signature so callers stay platform-neutral.
export function buildFileName(version, _target, suffix) {
  return `ChemDraft_${version}_${suffix}`;
}

// Hash in bounded chunks: release installers and DMGs can be hundreds of MB.
export function artifactDigest(artifact) {
  const fd = openSync(artifact, "r");
  try {
    if (!statSync(artifact).isFile()) throw new Error(`Not a release file: ${artifact}`);
    const hash = createHash("sha256");
    const buffer = Buffer.alloc(1024 * 1024);
    let size = 0;
    let count;
    while ((count = readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, count));
      size += count;
    }
    return { sha256: hash.digest("hex"), size };
  } finally { closeSync(fd); }
}

export function gitOutput(rootDir, args, run = spawnSync) {
  const result = run("git", args, { cwd: rootDir, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr || result.error?.message}`);
  return result.stdout.trim();
}

export function buildSource(rootDir = ROOT, { run = spawnSync } = {}) {
  const commit = gitOutput(rootDir, ["rev-parse", "HEAD"], run);
  if (!COMMIT_PATTERN.test(commit)) throw new Error("Expected a full 40-character source commit");
  if (gitOutput(rootDir, ["status", "--porcelain", "--untracked-files=normal"], run)) {
    throw new Error("Refusing release build record: source tree is dirty");
  }
  const { version } = JSON.parse(readFileSync(join(rootDir, "apps", "desktop", "src-tauri", "tauri.conf.json"), "utf8"));
  if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) throw new Error("Invalid app version");
  return { commit, version, clean: true };
}

export function recordBuild({ artifact, target, rootDir = ROOT }, { run = spawnSync } = {}) {
  if (!Object.hasOwn(BUILD_TARGETS, target)) throw new Error(`Unsupported release target: ${target}`);
  const source = buildSource(rootDir, { run });
  const expected = BUILD_TARGETS[target].map((suffix) => buildFileName(source.version, target, suffix));
  if (!expected.includes(basename(artifact)) || !statSync(artifact).isFile()) {
    throw new Error(`Expected release artifact ${expected.join(" or ")}`);
  }
  if (artifact.endsWith(".dmg")) verifyDmgSourceCommit(artifact, source.commit, { run });
  const record = { ...source, target, ...artifactDigest(artifact) };
  writeFileSync(`${artifact}.build.json`, `${JSON.stringify(record, null, 2)}\n`);
  return record;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { artifact: { type: "string" }, target: { type: "string" } } });
    if (!values.artifact || !values.target) throw new Error("Usage: node tools/release/record-build.mjs --artifact <file> --target <triple>");
    recordBuild(values);
    console.log(`Recorded ${values.artifact}.build.json`);
  } catch (error) { console.error(`Build record: ${error.message}`); process.exitCode = 1; }
}
