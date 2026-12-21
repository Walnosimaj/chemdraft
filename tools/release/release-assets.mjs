// Shared, platform-neutral checks over the final artifact bytes and source identity.
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { artifactDigest, BUILD_TARGETS, buildFileName, COMMIT_PATTERN, LINUX_BUILD_TARGET } from "./record-build.mjs";
import { loadLinuxUpdaterPublicKey } from "./updater-signature.mjs";
import { loadUpdaterPublicKey, RELEASE_DOWNLOAD_BASE, verifyUpdaterSignatureVersion, WINDOWS_PLATFORM_KEY } from "./windows-updater.mjs";

export { writeReleaseChecksums } from "./release-checksums.mjs";

// Each updater-capable Windows installer has its own .sig and feed. Offline media has neither. Every
// updater signature must verify over its file and carry the feed's version as its signed version
// (`version:` in the trusted comment): the app has `requireSignedVersion` on.
export const WINDOWS_UPDATE_FEEDS = [
  { suffix: "x64-setup.exe", feed: "latest.json" },
  { suffix: "x64-allusers-setup.exe", feed: "latest-allusers.json" }
];

/** The file each platform key of an updater feed must download, by platform key. */
export function updateFeedFiles(feedName, version) {
  const windows = WINDOWS_UPDATE_FEEDS.find(({ feed }) => feed === feedName);
  if (windows) return { [WINDOWS_PLATFORM_KEY]: `ChemDraft_${version}_${windows.suffix}` };
  if (feedName === LINUX_UPDATE_FEED) return Object.fromEntries(linuxUpdateFiles(version).map(({ package: name, platform }) => [platform, name]));
  throw new Error(`Unknown updater feed: ${feedName}`);
}

/**
 * The checks a Tauri updater feed passes on its own, wherever it sits (release assets or the
 * staging directory): valid JSON, the release version, exactly its platform keys, and each platform
 * entry an object holding this release's download URL for its own file and a non-empty signature.
 * Whether the signature verifies is the asset gate's job, which needs the file's bytes. Returns the
 * parsed feed.
 */
export function verifyUpdateFeedManifest(feedName, text, version) {
  const expectedKeys = UPDATE_FEED_PLATFORM_KEYS[feedName];
  if (!expectedKeys) throw new Error(`Unknown updater feed: ${feedName}`);
  let feed;
  try { feed = JSON.parse(text); }
  catch (error) { throw new Error(`${feedName}: ${error.message}`); }
  if (feed?.version !== version) throw new Error(`${feedName}: version: expected ${version}, found ${feed?.version}`);
  const platforms = feed.platforms;
  const keys = platforms && typeof platforms === "object" && !Array.isArray(platforms) ? Object.keys(platforms).sort() : [];
  if (JSON.stringify(keys) !== JSON.stringify(expectedKeys)) {
    throw new Error(`${feedName}: platforms: expected ${expectedKeys.join(", ")}, found ${keys.join(", ") || JSON.stringify(platforms)}`);
  }
  for (const [key, file] of Object.entries(updateFeedFiles(feedName, version))) {
    const entry = platforms[key];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error(`${feedName}: platforms.${key}: expected an object, found ${JSON.stringify(entry)}`);
    const expectedUrl = `${RELEASE_DOWNLOAD_BASE}/v${version}/${encodeURIComponent(file)}`;
    if (entry.url !== expectedUrl) throw new Error(`${feedName}: platforms.${key}.url: expected ${expectedUrl}, found ${JSON.stringify(entry.url)}`);
    if (typeof entry.signature !== "string" || !entry.signature.trim()) {
      throw new Error(`${feedName}: platforms.${key}.signature: expected a non-empty string, found ${JSON.stringify(entry.signature)}`);
    }
  }
  return feed;
}

export function windowsUpdateFiles(version) {
  return WINDOWS_UPDATE_FEEDS.map(({ suffix, feed }) => {
    const installer = `ChemDraft_${version}_${suffix}`;
    return { installer, signature: `${installer}.sig`, feed };
  });
}

export function verifyWindowsUpdateAssets({ assets, version, allowIncomplete = false }, { updaterPublicKey } = {}) {
  const present = new Set(readdirSync(assets));
  const read = (name, encoding) => {
    try { return readFileSync(join(assets, name), encoding); }
    catch (error) { throw new Error(`${name}: ${error.code === "ENOENT" ? "missing release file" : error.message}`); }
  };
  for (const { installer, signature: signatureName, feed: feedName } of windowsUpdateFiles(version)) {
    // An absent Windows build may be deferred, but a partial updater package must fail closed.
    if (allowIncomplete && ![installer, signatureName, feedName].some((name) => present.has(name))) continue;
    const signature = read(signatureName, "utf8").trim();
    const { platforms } = verifyUpdateFeedManifest(feedName, read(feedName, "utf8"), version);
    const entry = platforms[WINDOWS_PLATFORM_KEY];
    const expectedUrl = `${RELEASE_DOWNLOAD_BASE}/v${version}/${encodeURIComponent(installer)}`;
    if (entry?.url !== expectedUrl) throw new Error(`${feedName}: platforms.${WINDOWS_PLATFORM_KEY}.url: expected ${expectedUrl}, found ${JSON.stringify(entry?.url)}`);
    if (entry?.signature !== signature) {
      throw new Error(`${feedName}: platforms.${WINDOWS_PLATFORM_KEY}.signature: expected ${JSON.stringify(signature)} from ${signatureName}, found ${JSON.stringify(entry?.signature)}`);
    }
    const bytes = read(installer);
    try { verifyUpdaterSignatureVersion(bytes, signature, updaterPublicKey ?? loadUpdaterPublicKey(), version); }
    catch (error) { throw new Error(`${signatureName}: ${error.message}`); }
  }
}

// The Linux updater set: a .sig per package and one feed with exactly these two platform keys.
export const LINUX_UPDATE_FEED = "latest-linux.json";
const LINUX_PLATFORM_KEYS = [["amd64.deb", "linux-x86_64-deb"], ["amd64.AppImage", "linux-x86_64-appimage"]];
/** The platform keys each Tauri updater feed must carry, exactly (sorted). */
export const UPDATE_FEED_PLATFORM_KEYS = {
  ...Object.fromEntries(WINDOWS_UPDATE_FEEDS.map(({ feed }) => [feed, [WINDOWS_PLATFORM_KEY]])),
  [LINUX_UPDATE_FEED]: LINUX_PLATFORM_KEYS.map(([, platform]) => platform).sort()
};

export function linuxUpdateFiles(version) {
  return LINUX_PLATFORM_KEYS.map(([suffix, platform]) => {
    const name = buildFileName(version, LINUX_BUILD_TARGET, suffix);
    return { package: name, signature: `${name}.sig`, platform };
  });
}

/**
 * Every Linux file a published release carries: both packages, each with its .build.json and its
 * updater .sig, and latest-linux.json.
 */
export function requiredLinuxFiles(version) {
  return [
    ...linuxUpdateFiles(version).flatMap(({ package: name, signature }) => [name, `${name}.build.json`, signature]),
    LINUX_UPDATE_FEED
  ];
}

/**
 * The Linux updater set is all or nothing: both .sig files and latest-linux.json, each signature
 * valid over its package, signed for this version, and equal to the feed's. With `required` (a
 * release being published), an absent set fails too. Returns whether the set is present.
 */
export function verifyLinuxUpdateAssets({ assets, version, required = false }, { updaterPublicKey } = {}) {
  const present = new Set(readdirSync(assets));
  const files = linuxUpdateFiles(version);
  const names = [...files.map(({ signature }) => signature), LINUX_UPDATE_FEED];
  if (!names.some((name) => present.has(name))) {
    if (required) throw new Error(`Linux updater files are missing: ${names.join(", ")}. A release needs both .sig files and ${LINUX_UPDATE_FEED}.`);
    return false;
  }
  const missing = names.filter((name) => !present.has(name));
  if (missing.length) throw new Error(`Linux updater files are incomplete: missing ${missing.join(", ")}. Upload both .sig files and ${LINUX_UPDATE_FEED} together, or none of them.`);
  const read = (name, encoding) => {
    try { return readFileSync(join(assets, name), encoding); }
    catch (error) { throw new Error(`${name}: ${error.code === "ENOENT" ? "missing release file" : error.message}`); }
  };
  const { platforms } = verifyUpdateFeedManifest(LINUX_UPDATE_FEED, read(LINUX_UPDATE_FEED, "utf8"), version);
  const publicKey = updaterPublicKey ?? loadLinuxUpdaterPublicKey();
  for (const { package: name, signature: signatureName, platform } of files) {
    const signature = read(signatureName, "utf8").trim();
    const entry = platforms[platform];
    const expectedUrl = `${RELEASE_DOWNLOAD_BASE}/v${version}/${encodeURIComponent(name)}`;
    if (entry?.url !== expectedUrl) throw new Error(`${LINUX_UPDATE_FEED}: platforms.${platform}.url: expected ${expectedUrl}, found ${JSON.stringify(entry?.url)}`);
    if (entry?.signature !== signature) {
      throw new Error(`${LINUX_UPDATE_FEED}: platforms.${platform}.signature: expected ${JSON.stringify(signature)} from ${signatureName}, found ${JSON.stringify(entry?.signature)}`);
    }
    try { verifyUpdaterSignatureVersion(read(name), signature, publicKey, version); }
    catch (error) { throw new Error(`${signatureName}: ${error.message}`); }
  }
  return true;
}

export function expectedReleaseCommit({ commit, tag, rootDir }, { run = spawnSync } = {}) {
  if (commit !== undefined && !COMMIT_PATTERN.test(commit)) throw new Error("Expected --commit to be a full 40-character SHA");
  if (!tag && !commit) throw new Error("Expected --commit or a release --tag; an expected commit is mandatory");
  if (!tag) return commit;
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error("Expected release --tag vX.Y.Z");
  const git = (args) => run("git", args, { cwd: rootDir, encoding: "utf8" });
  // Always refresh, including an existing local tag. A conflicting local tag fails closed.
  const fetched = git(["fetch", "origin", "tag", tag, "--no-tags"]);
  if (fetched.status !== 0) throw new Error(`Expected --commit or a resolvable release tag: cannot fetch ${tag}: ${fetched.stderr || fetched.error?.message || "git fetch failed"}`);
  // FETCH_HEAD is the fetched origin value, rather than a pre-existing local ref.
  const result = git(["rev-parse", "--verify", "--quiet", "FETCH_HEAD^{commit}"]);
  const taggedCommit = result.stdout?.trim();
  if (result.status !== 0 || !COMMIT_PATTERN.test(taggedCommit ?? "")) throw new Error(`Cannot resolve release tag ${tag} to a full commit`);
  if (commit && commit !== taggedCommit) throw new Error(`--commit ${commit} disagrees with tag ${tag} (${taggedCommit})`);
  return taggedCommit;
}

export function releaseBuildFiles(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) throw new Error("Expected --version X.Y.Z");
  return Object.entries(BUILD_TARGETS).flatMap(([target, suffixes]) =>
    suffixes.map((suffix) => ({ target, name: buildFileName(version, target, suffix) })));
}

/** Every file a publishable release still lacks: each build and its record, and Linux's updater set. */
export function missingBuildFiles(assets, version) {
  const builds = releaseBuildFiles(version).flatMap(({ name }) => [name, `${name}.build.json`]);
  const linuxUpdater = requiredLinuxFiles(version).filter((name) => !builds.includes(name));
  return [...builds, ...linuxUpdater].filter((name) => {
    try { return !statSync(join(assets, name)).isFile(); } catch { return true; }
  });
}

/** Why a file can never be part of a release, or undefined. Checked over every attached file. */
export function refusedReleaseFile(name, version) {
  const linux = linuxUpdateFiles(version).map(({ package: file }) => file).join(" and ");
  if (/\.rpm(?:$|\.)/i.test(name)) return `Unexpected release build: ${name}: RPM packages are never released; Linux ships only ${linux}`;
  if (/-beta/i.test(name)) return `Unexpected release file: ${name}: Linux is no longer a beta, so no release file has "-beta" in its name (the Linux packages are ${linux})`;
  return undefined;
}

export function verifyBuildAssets({ assets, version, expectedCommit, allowIncomplete = false }, { checkDmgCommit, updaterPublicKey } = {}) {
  if (!COMMIT_PATTERN.test(expectedCommit ?? "")) throw new Error("An expected full source commit is mandatory");
  const builds = releaseBuildFiles(version);
  const allowed = new Set(builds.flatMap(({ name }) => [name, `${name}.build.json`]));
  for (const { signature, feed } of windowsUpdateFiles(version)) {
    allowed.add(signature);
    allowed.add(feed);
  }
  for (const { signature } of linuxUpdateFiles(version)) allowed.add(signature);
  allowed.add(LINUX_UPDATE_FEED);
  const errors = [];
  // Feeds, checksums and notes are allowed; unexpected packages/signatures/records are not. An RPM
  // and a "-beta" name never are, whatever the file.
  const present = new Set(readdirSync(assets));
  const isPresent = ({ name }) => present.has(name) || present.has(`${name}.build.json`);
  const hasLinuxAssets = builds.some((build) => build.target === LINUX_BUILD_TARGET && isPresent(build));
  for (const name of present) {
    const refused = refusedReleaseFile(name, version);
    if (refused) errors.push(refused);
    else if (/\.(?:dmg|exe|deb|appimage|build\.json|sig|msi|zip|pkg|tar\.gz)$/i.test(name) && !allowed.has(name)) errors.push(`Unexpected release build: ${name}`);
  }
  // Publishing requires Linux like every other build: both packages, their records and .sig files,
  // and latest-linux.json. Incomplete mode defers a wholly absent Linux set, as it does the others.
  if (!allowIncomplete) {
    const required = requiredLinuxFiles(version);
    const missing = required.filter((name) => !present.has(name));
    if (missing.length === required.length) {
      errors.push(`The release has no Linux build: missing ${missing.join(", ")}. Every release includes Linux; run linux-release.yml with upload_to_release=v${version}.`);
    } else if (missing.length) {
      errors.push(`The Linux build is incomplete: missing ${missing.join(", ")}.`);
    }
  }
  let commonCommit;
  let commonBuild;
  const checked = [];
  for (const build of builds) {
    const { target, name } = build;
    // A Linux set must be complete once any package or record appears; with none, the Linux
    // requirement above names every missing file at once.
    if (target === LINUX_BUILD_TARGET ? !hasLinuxAssets : allowIncomplete && !isPresent(build)) continue;
    const file = join(assets, name);
    const recordName = `${name}.build.json`;
    checked.push(name);
    let record;
    try { record = JSON.parse(readFileSync(`${file}.build.json`, "utf8")); }
    catch (error) { errors.push(`${recordName}: ${error.code === "ENOENT" ? "missing build record" : error.message}`); }
    if (record !== undefined) {
      if (!COMMIT_PATTERN.test(record?.commit ?? "")) errors.push(`${recordName}: expected full 40-character commit`);
      else {
        if (!commonCommit) { commonCommit = record.commit; commonBuild = recordName; }
        if (record.commit !== commonCommit) errors.push(`${recordName}: commit ${record.commit} differs from ${commonBuild} (${commonCommit})`);
        if (record.commit !== expectedCommit) errors.push(`${recordName}: commit ${record.commit} does not match expected commit (${expectedCommit})`);
      }
      if (record?.clean !== true) errors.push(`${recordName}: source tree must be clean (clean: true)`);
      if (record?.version !== version) errors.push(`${recordName}: expected version ${version}, found ${record?.version}`);
      if (record?.target !== target) errors.push(`${recordName}: expected target ${target}, found ${record?.target}`);
    }
    try {
      const digest = artifactDigest(file);
      if (!/^[0-9a-f]{64}$/.test(record?.sha256 ?? "") || digest.sha256 !== record.sha256) errors.push(`${recordName}: SHA-256 mismatch for ${name}`);
      if (!Number.isSafeInteger(record?.size) || digest.size !== record.size) errors.push(`${recordName}: size mismatch for ${name}`);
      if (name.endsWith(".dmg") && checkDmgCommit) checkDmgCommit(file, target, expectedCommit, record?.commit);
    } catch (error) { errors.push(`${name}: ${error.code === "ENOENT" ? "missing release file" : error.message}`); }
  }
  if (errors.length) throw new Error(errors.join("\n"));
  // In both modes a partial or unverified Linux updater set fails closed; publishing requires it.
  verifyLinuxUpdateAssets({ assets, version, required: !allowIncomplete }, { updaterPublicKey });
  if (!allowIncomplete) verifyWindowsUpdateAssets({ assets, version }, { updaterPublicKey });
  return checked;
}
