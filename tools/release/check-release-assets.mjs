#!/usr/bin/env node
// Final byte/source gate over ALL assets actually attached to the release.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { expectedReleaseCommit, missingBuildFiles, releaseBuildFiles, verifyBuildAssets, verifyWindowsUpdateAssets, writeReleaseChecksums } from "./release-assets.mjs";
import { verifyDmgSourceCommit } from "./macos-dmg.mjs";
import { canonicalOutputPath, verifyReleaseChecksums } from "./release-checksums.mjs";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

// Only node: built-ins and these sibling modules load at startup: the Windows and Linux release
// upload jobs run this checker with no npm dependencies installed. The feed check reaches jsdom
// (macos-appcast.mjs), so it loads on demand, only for --feeds.
export async function loadReleaseFeeds() {
  try { return await import("./release-feeds.mjs"); }
  catch (error) {
    if (error?.code !== "ERR_MODULE_NOT_FOUND") throw error;
    throw new Error(`--feeds needs the repository's npm dependencies installed (pnpm install): ${error.message}`);
  }
}

export function checkReleaseAssets({ tag, version = tag?.replace(/^v/, ""), commit, assets, rootDir = ROOT, allowIncomplete = false, skipDmgProvenance = false, checksumOutput, feeds }, {
  run = spawnSync, makeTemp = () => mkdtempSync(join(tmpdir(), "chemdraft-release-assets-")),
  cleanup = (path) => rmSync(path, { recursive: true, force: true }), platform = process.platform, log = console.log,
  updaterPublicKey, releaseFeeds
} = {}) {
  releaseBuildFiles(version);
  // `releaseFeeds` is the module loadReleaseFeeds() returns; synchronous callers load it first.
  if (feeds !== undefined && typeof releaseFeeds?.verifyReleaseFeeds !== "function") {
    throw new Error("Checking feeds needs the release-feeds module: pass { releaseFeeds: await loadReleaseFeeds() }");
  }
  if (tag !== undefined && tag !== `v${version}`) throw new Error("Release tag must match --version");
  if (!assets && !tag) throw new Error("Downloading release assets requires --tag vX.Y.Z");
  if (platform !== "darwin") {
    log(`DMG embedded commit check skipped on ${platform}: mounting DMGs requires macOS.`);
    if (!skipDmgProvenance) throw new Error("Use --skip-dmg-provenance to acknowledge the skipped check; final publishing verification must run on macOS without this flag");
  }
  // Where --write-checksums lands, resolved once: the feed guard checks and the writer replaces
  // this same path, the realpath of its directory as given plus its name (release-checksums.mjs).
  const output = checksumOutput ? canonicalOutputPath(checksumOutput, { label: "--write-checksums" }) : undefined;
  const expectedCommit = expectedReleaseCommit({ commit, tag, rootDir }, { run });
  const temporary = !assets;
  const folder = assets ? resolve(assets) : makeTemp();
  try {
    if (temporary) {
      // No patterns: stale/opposite-version builds must be visible to validation.
      const result = run("gh", ["release", "download", tag, "--dir", folder], { cwd: rootDir, encoding: "utf8" });
      if (result.status !== 0) throw new Error(`gh release download ${tag}: ${result.stderr || result.error?.message || "download failed"}`);
    }
    const builds = verifyBuildAssets({ assets: folder, version, expectedCommit, allowIncomplete }, {
      updaterPublicKey,
      checkDmgCommit: platform === "darwin"
        ? (dmg, _target, expected, recordCommit) => verifyDmgSourceCommit(dmg, expected, { run, recordCommit })
        : undefined
    });
    // Strict mode validates updater assets in verifyBuildAssets; preserve the partial-upload gate.
    if (allowIncomplete) verifyWindowsUpdateAssets({ assets: folder, version, allowIncomplete }, { updaterPublicKey });
    // Staged update feeds are never optional once asked for, in either mode.
    // It also refuses, before anything is written, a checksum output that could replace or write
    // through a staged feed: in the staging directory, a symbolic link, or a hard link to a feed.
    if (feeds !== undefined) releaseFeeds.verifyReleaseFeeds({ feeds, version, assets: folder, checksumOutput: output, platform });
    const missing = missingBuildFiles(folder, version);
    // Written to a new file renamed into place, so a link at the output is replaced, not written through.
    if (output) writeReleaseChecksums(folder, output);
    else verifyReleaseChecksums(folder);
    if (missing.length) return { complete: false, missing };
    return { complete: true, commit: expectedCommit, builds };
  } finally { if (temporary) cleanup(folder); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { tag: { type: "string" }, version: { type: "string" }, commit: { type: "string" }, assets: { type: "string" }, "allow-incomplete": { type: "boolean", default: false }, "skip-dmg-provenance": { type: "boolean", default: false }, "write-checksums": { type: "string" }, feeds: { type: "string" } } });
    const releaseFeeds = values.feeds !== undefined ? await loadReleaseFeeds() : undefined;
    const result = checkReleaseAssets({ ...values, allowIncomplete: values["allow-incomplete"], skipDmgProvenance: values["skip-dmg-provenance"], checksumOutput: values["write-checksums"] }, { releaseFeeds });
    const feeds = values.feeds ? ` and all five update feeds in ${releaseFeeds.stagingDirectory(values.feeds)}` : "";
    if (result.complete) console.log(`Release assets PASS: ${result.builds.join(", ")} at ${result.commit}${feeds}`);
    else console.log(`Release assets INCOMPLETE (not a publishing pass): missing ${result.missing.join(", ")}`);
  } catch (error) { console.error(`Release assets: ${error.message}`); process.exitCode = 1; }
}
