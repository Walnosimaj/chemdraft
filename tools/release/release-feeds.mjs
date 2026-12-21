// The update feeds are not release assets: they are staged beside each other and landed by pull
// request after publishing (docs/releasing/four-builds.md). This checks that a staging directory
// holds all five for the release version, each pointing at the right build.
import { readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { dmgArchitecture, parseAppcast, targetForFeed, verifyAppcast } from "./macos-appcast.mjs";
import { targetArchitecture } from "./macos-mach-o.mjs";
import { BUILD_TARGETS, buildFileName } from "./record-build.mjs";
import { LINUX_UPDATE_FEED, verifyUpdateFeedManifest, WINDOWS_UPDATE_FEEDS } from "./release-assets.mjs";
import { RELEASE_DOWNLOAD_BASE } from "./windows-updater.mjs";

export const MACOS_FEEDS = ["appcast.xml", "appcast-intel.xml"];
export const UPDATER_FEEDS = [...WINDOWS_UPDATE_FEEDS.map(({ feed }) => feed), LINUX_UPDATE_FEED];
export const RELEASE_FEEDS = [...MACOS_FEEDS, ...UPDATER_FEEDS];

const isFile = (path) => { try { return statSync(path).isFile(); } catch { return false; } };
const isDirectory = (path) => { try { return statSync(path).isDirectory(); } catch { return false; } };

/** The appcast's own checks (parse, every item's architecture and notes), then the release item. */
function verifyStagedAppcast(name, xml, version) {
  const target = targetForFeed(name);
  const architecture = targetArchitecture(target);
  verifyAppcast(xml, target);
  const items = parseAppcast(xml).filter((item) => item.version === version);
  if (items.length !== 1) throw new Error(`${name}: expected one item for version ${version}, found ${items.length}`);
  const dmg = buildFileName(version, target, BUILD_TARGETS[target][0]);
  const expectedUrl = `${RELEASE_DOWNLOAD_BASE}/v${version}/${encodeURIComponent(dmg)}`;
  if (dmgArchitecture(items[0].url) !== architecture || items[0].url !== expectedUrl) {
    throw new Error(`${name}: item ${version} enclosure: expected ${expectedUrl}, found ${items[0].url}`);
  }
}

/**
 * Requires all five feeds in `feeds` for `version`. Appcasts are checked with the macOS appcast
 * helpers; JSON feeds with the same manifest check the asset gate uses, and must be byte-identical
 * to a copy already in `assets`, when there is one. Every problem is reported at once.
 */
export function verifyReleaseFeeds({ feeds, version, assets }) {
  if (typeof feeds !== "string" || !feeds) throw new Error("Release feeds: --feeds needs the staging directory that holds the update feeds");
  const folder = resolve(feeds);
  if (!isDirectory(folder)) throw new Error(`Release feeds: ${folder} is not a directory`);
  const missing = RELEASE_FEEDS.filter((name) => !isFile(join(folder, name)));
  const errors = missing.length ? [`Release feeds are incomplete in ${folder}: missing ${missing.join(", ")}.`] : [];
  for (const name of RELEASE_FEEDS.filter((feed) => !missing.includes(feed))) {
    const bytes = readFileSync(join(folder, name));
    try {
      if (MACOS_FEEDS.includes(name)) verifyStagedAppcast(name, bytes.toString("utf8"), version);
      else {
        verifyUpdateFeedManifest(name, bytes.toString("utf8"), version);
        const published = assets ? join(assets, name) : undefined;
        if (published && isFile(published) && !readFileSync(published).equals(bytes)) {
          throw new Error(`${name}: the staged feed differs from the release asset ${published}`);
        }
      }
    } catch (error) {
      errors.push(error.message.startsWith(`${name}:`) ? error.message : `${name}: ${error.message}`);
    }
  }
  if (errors.length) throw new Error(errors.join("\n"));
  return RELEASE_FEEDS;
}
