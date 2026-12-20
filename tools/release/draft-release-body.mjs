#!/usr/bin/env node
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { spawnSync } from "node:child_process";
import { dmgArchitecture, parseAppcast } from "./macos-appcast.mjs";
import { expectedReleaseCommit, verifyBuildAssets, windowsUpdateFiles } from "./release-assets.mjs";
import { BUILD_TARGETS, LINUX_BUILD_TARGET } from "./record-build.mjs";
import { verifyDmgCommit } from "./verify-macos-feed.mjs";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const WINDOWS_BUILD_TARGET = "x86_64-pc-windows-msvc";

// The release page's label for each Windows installer, in download order.
export const WINDOWS_INSTALLER_LABELS = {
  "x64-setup.exe": "per-user, no admin required",
  "x64-allusers-setup.exe": "all-users, for managed or shared machines",
  "x64-allusers-offline-setup.exe": "offline, for IT-managed machines"
};

export function windowsInstallerLines(version) {
  return BUILD_TARGETS[WINDOWS_BUILD_TARGET].map((suffix) => {
    const label = WINDOWS_INSTALLER_LABELS[suffix];
    if (!label) throw new Error(`No release-page label for Windows installer ${suffix}`);
    return `- \`ChemDraft_${version}_${suffix}\`: ${label}`;
  });
}

// The release page's label for each Linux package, in download order.
export const LINUX_PACKAGE_LABELS = {
  "amd64.deb": "Ubuntu 22.04 or later, Linux Mint 21 or later, Debian 12 or later",
  "amd64.AppImage": "other x86-64 distributions with glibc 2.35 or later"
};

export function linuxPackageLines(version) {
  return BUILD_TARGETS[LINUX_BUILD_TARGET].map((suffix) => {
    const label = LINUX_PACKAGE_LABELS[suffix];
    if (!label) throw new Error(`No release-page label for Linux package ${suffix}`);
    return `- \`ChemDraft_${version}_${suffix}\`: ${label}`;
  });
}

export function draftReleaseBody({ version, commit, tag = `v${version}`, assets = process.cwd(), rootDir = ROOT, gaps = [], noGaps = false }, {
  run = spawnSync, checkDmgCommit = (dmg, target, expected) => verifyDmgCommit(dmg, target, expected, { run }),
  updaterPublicKey
} = {}) {
  if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) throw new Error("Expected --version X.Y.Z");
  if (!gaps.length && !noGaps) throw new Error("Supply at least one --gap or explicitly pass --no-gaps");
  if (gaps.length && noGaps) throw new Error("Use --gap or --no-gaps, not both");
  if (tag !== `v${version}`) throw new Error("Release tag must match --version");
  const expectedCommit = expectedReleaseCommit({ commit, tag, rootDir }, { run });
  const platforms = [
    { key: "macos", heading: "macOS (Apple silicon)", dmg: `ChemDraft_${version}_aarch64.dmg`, feed: "appcast.xml", arch: "arm64", notes: join("release-notes", "macos", `ChemDraft_${version}_aarch64.md`) },
    { key: "macos-intel", heading: "macOS (Intel)", dmg: `ChemDraft_${version}_x86_64.dmg`, feed: "appcast-intel.xml", arch: "x86_64", notes: join("release-notes", "macos-intel", `ChemDraft_${version}_x86_64.md`) },
    { key: "windows", heading: "Windows", notes: join("release-notes", `windows-${version}.md`), downloads: { label: "Installers", lines: windowsInstallerLines(version) } },
    { key: "linux", heading: "Linux", notes: join("release-notes", `linux-${version}.md`), downloads: { label: "Packages", lines: linuxPackageLines(version) } }
  ];
  const errors = [];
  // Strict: every build, Linux included, with its record and updater files.
  try { verifyBuildAssets({ assets, version, expectedCommit }, { checkDmgCommit, updaterPublicKey }); }
  catch (error) { errors.push(error.message); }
  const windowsUpdates = windowsUpdateFiles(version).flatMap(({ installer, signature, feed }) => [installer, signature, feed]);
  for (const name of [platforms[0].dmg, platforms[1].dmg, ...windowsUpdates]) {
    try { if (!statSync(join(assets, name)).isFile()) throw new Error(); }
    catch { errors.push(`Missing release file: ${name}`); }
  }
  for (const platform of platforms.slice(0, 2)) {
    try {
      const items = parseAppcast(readFileSync(join(assets, platform.feed), "utf8"));
      const matches = items.filter((item) => item.version === version);
      if (matches.length !== 1) throw new Error(`expected exactly one item for ${version}`);
      const item = matches[0];
      if (dmgArchitecture(item.url) !== platform.arch || basename(decodeURIComponent(new URL(item.url).pathname)) !== platform.dmg) {
        throw new Error(`expected ${platform.dmg}, found ${item.url}`);
      }
    } catch (error) { errors.push(`${platform.feed}: ${error.message}`); }
  }
  for (const platform of platforms) {
    try {
      platform.content = readFileSync(join(rootDir, platform.notes), "utf8").trim();
      if (!platform.content) throw new Error("empty file");
    } catch (error) { errors.push(`Release notes ${platform.notes}: ${error.message}`); }
  }
  if (errors.length) throw new Error(errors.join("\n"));
  const gapMap = new Map(platforms.map(({ key }) => [key, []]));
  for (const gap of gaps) {
    const match = /^([^:]+):([^\r\n]+)$/.exec(gap);
    if (!match || !gapMap.has(match[1]) || !match[2].trim()) {
      throw new Error(`Invalid gap ${JSON.stringify(gap)}. Use a platform followed by :text. Available platforms are ${[...gapMap.keys()].join(", ")}.`);
    }
    gapMap.get(match[1]).push(match[2].trim());
  }
  const sections = platforms.map((platform) => {
    const lines = gapMap.get(platform.key).map((gap) => `Not in this build: ${gap}`);
    const downloads = platform.downloads ? [`${platform.downloads.label}:\n\n${platform.downloads.lines.join("\n")}`] : [];
    return [`## ${platform.heading}`, platform.content, ...downloads, ...lines].join("\n\n");
  });
  return `${sections.join("\n\n")}\n\nPlatform differences: ${gaps.length ? "See the feature gaps and reasons above." : "None."}\n`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: {
      version: { type: "string" },
      commit: { type: "string" },
      tag: { type: "string" },
      assets: { type: "string" },
      out: { type: "string" },
      gap: { type: "string", multiple: true },
      "no-gaps": { type: "boolean", default: false }
    } });
    const body = draftReleaseBody({ ...values, gaps: values.gap, noGaps: values["no-gaps"] });
    if (values.out) writeFileSync(values.out, body);
    else process.stdout.write(body);
  } catch (error) { console.error(`Release body: ${error.message}`); process.exitCode = 1; }
}
