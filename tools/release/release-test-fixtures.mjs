import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { artifactDigest, LINUX_BUILD_TARGET } from "./record-build.mjs";
import { releaseBuildFiles } from "./release-assets.mjs";
import { writeReleaseChecksums } from "./release-checksums.mjs";

export const version = "1.2.3";
export const commit = "a".repeat(40);
export const arm = `ChemDraft_${version}_aarch64.dmg`;
export const intel = `ChemDraft_${version}_x86_64.dmg`;
export const installer = `ChemDraft_${version}_x64-setup.exe`;
export const allusersInstaller = `ChemDraft_${version}_x64-allusers-setup.exe`;
export const offlineInstaller = `ChemDraft_${version}_x64-allusers-offline-setup.exe`;
// The three Windows downloads in release-page order, with their labels.
export const windowsInstallers = [
  { name: installer, label: "per-user, no admin required" },
  { name: allusersInstaller, label: "all-users, for managed or shared machines" },
  { name: offlineInstaller, label: "offline, for IT-managed machines" }
];
// Updater-capable Windows installers and their feeds; offline media has no .sig or feed.
export const windowsUpdates = [
  { installer, feed: "latest.json" },
  { installer: allusersInstaller, feed: "latest-allusers.json" }
];
export const windowsFiles = [
  ...windowsUpdates.flatMap(({ installer: name, feed }) => [name, `${name}.sig`, `${name}.build.json`, feed]),
  offlineInstaller, `${offlineInstaller}.build.json`
];
// Tauri's own Linux package names, under the same v1.2.3 tag.
export const deb = `ChemDraft_${version}_amd64.deb`;
export const appImage = `ChemDraft_${version}_amd64.AppImage`;

// Private keys exist only in memory for this test process.
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const keyId = randomBytes(8);
const keyPacket = Buffer.concat([Buffer.from("Ed"), keyId, publicKey.export({ format: "der", type: "spki" }).subarray(-32)]);
export const updaterPublicKey = Buffer.from(`untrusted comment: ephemeral test key\n${keyPacket.toString("base64")}\n`).toString("base64");
export const windowsPlatformKey = "windows-x86_64-nsis";
export const installerUrl = `https://github.com/jgassens/ChemDraft/releases/download/v${version}/${installer}`;

/** A Tauri updater signature as `tauri signer sign --app-version <signedVersion>` writes it; `null`
 *  leaves the version out, as the CLI does without `--app-version`. */
export function updaterSignature(bytes, file = installer, signedVersion = version) {
  const signature = sign(null, createHash("blake2b512").update(bytes).digest(), privateKey);
  const comment = `timestamp:1792540800\tfile:${file}${signedVersion === null ? "" : `\tversion:${signedVersion}`}`;
  const packet = Buffer.concat([Buffer.from("ED"), keyId, signature]);
  const global = sign(null, Buffer.concat([signature, Buffer.from(comment)]), privateKey);
  return Buffer.from(`untrusted comment: ephemeral test signature\n${packet.toString("base64")}\ntrusted comment: ${comment}\n${global.toString("base64")}\n`).toString("base64");
}

// The Linux updater set the signed build uploads: a .sig per package and latest-linux.json. `skip`
// leaves files out, `feed` edits the feed, and `signedVersion` is the AppImage signature's version.
export function addLinuxUpdater(assets, { skip = [], feed = (value) => value, signedVersion = version } = {}) {
  const platforms = {};
  for (const [name, platform] of [[deb, "linux-x86_64-deb"], [appImage, "linux-x86_64-appimage"]]) {
    const signature = updaterSignature(readFileSync(join(assets, name)), name, name === appImage ? signedVersion : version);
    if (!skip.includes(`${name}.sig`)) writeFileSync(join(assets, `${name}.sig`), `${signature}\n`);
    platforms[platform] = { url: `https://github.com/jgassens/ChemDraft/releases/download/v${version}/${name}`, signature };
  }
  if (!skip.includes("latest-linux.json")) {
    writeFileSync(join(assets, "latest-linux.json"), JSON.stringify(feed({ version, pub_date: "2026-12-18T00:00:00.000Z", platforms })));
  }
  writeReleaseChecksums(assets);
}

/**
 * A complete release in a temporary folder: every build with its record, the Windows updater set,
 * and the Linux updater set. `withLinux: false` leaves Linux out entirely; `linuxUpdater: false`
 * keeps the Linux packages and records but leaves out their .sig files and feed, and an object is
 * passed to `addLinuxUpdater`.
 */
export function releaseFixture(t, { withLinux = true, linuxUpdater = withLinux } = {}) {
  const rootDir = mkdtempSync(join(dirname(fileURLToPath(import.meta.url)), ".release-test-"));
  t.after(() => rmSync(rootDir, { recursive: true, force: true }));
  const assets = join(rootDir, "assets");
  mkdirSync(assets);
  for (const { target, name } of releaseBuildFiles(version)) {
    if (!withLinux && target === LINUX_BUILD_TARGET) continue;
    const file = join(assets, name);
    writeFileSync(file, `synthetic ${name}`);
    writeFileSync(`${file}.build.json`, JSON.stringify({ commit, version, target, clean: true, ...artifactDigest(file) }));
  }
  for (const { installer: name, feed } of windowsUpdates) {
    const signature = updaterSignature(readFileSync(join(assets, name)), name);
    writeFileSync(join(assets, `${name}.sig`), `${signature}\n`);
    writeFileSync(join(assets, feed), JSON.stringify({
      version, platforms: { [windowsPlatformKey]: { url: `https://github.com/jgassens/ChemDraft/releases/download/v${version}/${name}`, signature } }
    }));
  }
  if (withLinux && linuxUpdater) addLinuxUpdater(assets, linuxUpdater === true ? {} : linuxUpdater);
  else writeReleaseChecksums(assets);
  return { rootDir, assets, version };
}

export function fakeReleaseRunner({ taggedCommit = commit, embeddedCommit = commit, unsigned = false, calls = [], downloadFrom } = {}) {
  return (command, args, options) => {
    calls.push({ command, args });
    assert.equal(options.encoding, "utf8");
    if (command === "git") {
      assert.ok([
        ["fetch", "origin", "tag", `v${version}`, "--no-tags"],
        ["rev-parse", "--verify", "--quiet", "FETCH_HEAD^{commit}"]
      ].some((expected) => JSON.stringify(args) === JSON.stringify(expected)), `Unexpected git arguments: ${args}`);
      return { status: 0, stdout: args[0] === "fetch" ? "" : `${taggedCommit}\n` };
    }
    if (command === "gh") {
      assert.deepEqual(args.slice(0, 3), ["release", "download", `v${version}`]);
      assert.equal(args[3], "--dir");
      for (const name of readdirSync(downloadFrom)) copyFileSync(join(downloadFrom, name), join(args[4], name));
      return { status: 0 };
    }
    if (command === "/usr/bin/hdiutil") {
      if (args[0] === "attach") {
        assert.deepEqual(args.slice(0, 4), ["attach", "-readonly", "-nobrowse", "-mountpoint"]);
        assert.equal(args.length, 6);
        const app = join(args[4], "ChemDraft.app", "Contents");
        mkdirSync(app, { recursive: true });
        writeFileSync(join(app, "Info.plist"), JSON.stringify({
          ChemDraftSourceCommit: typeof embeddedCommit === "function" ? embeddedCommit(args[5]) : embeddedCommit,
          ...((typeof unsigned === "function" ? unsigned(args[5]) : unsigned) ? { ChemDraftUnsignedBuild: true } : {})
        }));
      } else assert.deepEqual(args, ["detach", args[1]]);
      return { status: 0 };
    }
    if (command === "/usr/bin/plutil") {
      assert.deepEqual(args.slice(0, 5), ["-convert", "json", "-o", "-", args[4]]);
      assert.equal(args.length, 5);
      return { status: 0, stdout: readFileSync(args[4], "utf8") };
    }
    assert.fail(`Unexpected native command: ${command} ${args.join(" ")}`);
  };
}
