// The update feeds are staged beside each other and landed by pull request after publishing
// (docs/releasing/four-builds.md); the three JSON feeds are also attached to the release. This checks
// that a staging directory holds all five for the release version, each pointing at the right build.
//
// This module reaches jsdom through macos-appcast.mjs, so check-release-assets.mjs loads it only
// for --feeds: the Windows and Linux upload jobs run that checker with no npm dependencies.
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { targetForFeed, verifyAppcast } from "./macos-appcast.mjs";
import { BUILD_TARGETS, buildFileName } from "./record-build.mjs";
import { LINUX_UPDATE_FEED, verifyUpdateFeedManifest, WINDOWS_UPDATE_FEEDS } from "./release-assets.mjs";
import { RELEASE_DOWNLOAD_BASE } from "./windows-updater.mjs";

export const MACOS_FEEDS = ["appcast.xml", "appcast-intel.xml"];
export const UPDATER_FEEDS = [...WINDOWS_UPDATE_FEEDS.map(({ feed }) => feed), LINUX_UPDATE_FEED];
export const RELEASE_FEEDS = [...MACOS_FEEDS, ...UPDATER_FEEDS];

/**
 * The staging directory as the filesystem resolves it: symbolic links and `..` are followed in
 * order (the native realpath), never collapsed by string first.
 */
export function stagingDirectory(feeds) {
  if (typeof feeds !== "string" || !feeds) throw new Error("Release feeds: --feeds needs the staging directory that holds the update feeds");
  let folder;
  try { folder = realpathSync.native(feeds); }
  catch { throw new Error(`Release feeds: ${resolve(feeds)} is not a directory`); }
  try { readdirSync(folder); }
  catch { throw new Error(`Release feeds: ${folder} is not a directory`); }
  return folder;
}

/** `path` as the filesystem would resolve it, including a file or directories not created yet. */
function physicalPath(path) {
  const absolute = resolve(path);
  try { return realpathSync.native(absolute); }
  catch (error) {
    const parent = dirname(absolute);
    if (parent === absolute || error.code !== "ENOENT") return absolute;
    return join(physicalPath(parent), basename(absolute));
  }
}

/**
 * Refuses an output path (such as --write-checksums) that would land on a staged feed or anywhere in
 * the staging directory. Case-insensitive where the filesystem usually is (macOS and Windows).
 */
export function refuseOutputInStaging(output, feeds, { platform = process.platform, label = "--write-checksums" } = {}) {
  const fold = (path) => (platform === "darwin" || platform === "win32" ? path.toLowerCase() : path);
  const folder = stagingDirectory(feeds);
  const target = physicalPath(output);
  const path = relative(fold(folder), fold(target));
  if (path === "" || !(path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path))) {
    throw new Error(`Release feeds: ${label} ${target} is inside the feed staging directory ${folder}; write it elsewhere so no staged feed is overwritten`);
  }
}

/** The release item of one appcast, read the way Sparkle reads it. */
function verifyStagedAppcast(name, xml, version) {
  const target = targetForFeed(name);
  // The appcast's own checks: parse, unique versions, every enclosure's architecture and notes.
  const items = verifyAppcast(xml, target);
  const candidates = items.filter((item) => item.version === version || item.directVersions.includes(version));
  if (candidates.length !== 1) throw new Error(`${name}: expected one item for version ${version}, found ${candidates.length}`);
  const [item] = candidates;
  if (item.directVersions.length !== 1 || item.directVersions[0] !== version) {
    throw new Error(`${name}: item ${version}: expected exactly one <sparkle:version>${version}</sparkle:version> directly in the item, found ${JSON.stringify(item.directVersions)}`);
  }
  if (item.directEnclosures.length !== 1) {
    throw new Error(`${name}: item ${version}: expected exactly one full <enclosure> directly in the item, found ${item.directEnclosures.length}`);
  }
  const [enclosure] = item.directEnclosures;
  const dmg = buildFileName(version, target, BUILD_TARGETS[target][0]);
  const expectedUrl = `${RELEASE_DOWNLOAD_BASE}/v${version}/${encodeURIComponent(dmg)}`;
  if (enclosure.url !== expectedUrl) throw new Error(`${name}: item ${version} enclosure: expected ${expectedUrl}, found ${enclosure.url}`);
  if (enclosure.version !== undefined && enclosure.version !== version) {
    throw new Error(`${name}: item ${version} enclosure: sparkle:version expected ${version}, found ${enclosure.version}`);
  }
}

/**
 * Requires all five feeds in `feeds` for `version`, each an exact-name regular file (not a symbolic
 * link, not a directory). Appcasts are checked with the macOS appcast helpers; JSON feeds with the
 * same manifest check the asset gate uses, and must be byte-identical to a copy already in
 * `assets`, when there is one. With `checksumOutput`, refuses first if it would land in the
 * staging directory. Every problem across the five feeds is reported at once.
 */
export function verifyReleaseFeeds({ feeds, version, assets, checksumOutput, platform = process.platform }) {
  const folder = stagingDirectory(feeds);
  if (checksumOutput) refuseOutputInStaging(checksumOutput, folder, { platform });
  const entries = readdirSync(folder, { withFileTypes: true });
  const missing = [];
  const errors = [];
  const readable = [];
  for (const name of RELEASE_FEEDS) {
    const entry = entries.find((candidate) => candidate.name === name);
    if (!entry) {
      missing.push(name);
      const lookalike = entries.find((candidate) => candidate.name.toLowerCase() === name.toLowerCase());
      if (lookalike) errors.push(`${name}: found ${lookalike.name} instead; feed names are exact and case-sensitive`);
    } else if (entry.isSymbolicLink()) errors.push(`${name}: a symbolic link, not a regular file; stage the feed itself`);
    else if (!entry.isFile()) errors.push(`${name}: not a regular file${entry.isDirectory() ? " (a directory)" : ""}`);
    else readable.push(name);
  }
  if (missing.length) errors.unshift(`Release feeds are incomplete in ${folder}: missing ${missing.join(", ")}.`);
  for (const name of readable) {
    try {
      const bytes = readFileSync(join(folder, name));
      if (MACOS_FEEDS.includes(name)) verifyStagedAppcast(name, bytes.toString("utf8"), version);
      else {
        verifyUpdateFeedManifest(name, bytes.toString("utf8"), version);
        if (assets) {
          let published;
          try { published = readFileSync(join(assets, name)); }
          catch (error) { if (error.code !== "ENOENT") throw error; }
          if (published && !published.equals(bytes)) throw new Error(`${name}: the staged feed differs from the release asset ${join(assets, name)}`);
        }
      }
    } catch (error) {
      errors.push(error.message.startsWith(`${name}:`) ? error.message : `${name}: ${error.message}`);
    }
  }
  if (errors.length) throw new Error(errors.join("\n"));
  return RELEASE_FEEDS;
}
