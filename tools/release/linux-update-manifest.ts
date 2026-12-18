/**
 * Write `latest-linux.json`, the Linux update feed, from the signed release .deb and AppImage.
 *
 * The Linux counterpart of windows-update-manifest.ts: the installed app fetches this file from `main`
 * (next to `latest.json` and `latest-allusers.json`), compares `version` with its own and, if newer,
 * downloads the `url` for its bundle type and verifies it against `signature` with the public key
 * built into the app. Linux uses the same signing key as Windows. The feed lists exactly two
 * platforms, `linux-x86_64-deb` and `linux-x86_64-appimage`; there is no RPM.
 *
 *   pnpm exec tsx tools/release/linux-update-manifest.ts --version 1.2.6 \
 *     --deb release-assets/ChemDraft_1.2.6_amd64.deb --appimage release-assets/ChemDraft_1.2.6_amd64.AppImage \
 *     [--notes notes.md] --out release-assets/latest-linux.json
 *
 *   pnpm exec tsx tools/release/linux-update-manifest.ts check --version 1.2.6 \
 *     --feed release-assets/latest-linux.json --assets release-assets
 *
 *   pnpm exec tsx tools/release/linux-update-manifest.ts test-feed-config --url <https URL> \
 *     --ref <test tag> --workflow-ref <github.ref> [--release-tag <tag>] --out <file>
 *
 * Each package must have the `.sig` file CI wrote beside it after its last modification. Every
 * signature is verified over the package bytes before anything is written, and its signed version
 * (`version:` in the trusted comment, from `tauri signer sign --app-version`) must be the feed's
 * version: the app has `requireSignedVersion` on. The URLs point at the
 * GitHub release `v<version>`, so upload those exact files there before committing the feed to main.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { loadLinuxUpdaterPublicKey, RELEASE_DOWNLOAD_BASE, verifyUpdaterSignatureVersion } from "./updater-signature.mjs";
import type { UpdateManifest } from "./windows-update-manifest";

export type { UpdateManifest } from "./windows-update-manifest";
export { RELEASE_DOWNLOAD_BASE } from "./updater-signature.mjs";

/** tauri-plugin-updater's `{os}-{arch}-{installer}` keys for the two Linux bundle types. */
export const LINUX_PLATFORM_KEYS = { deb: "linux-x86_64-deb", appimage: "linux-x86_64-appimage" } as const;
export type LinuxPackageKind = keyof typeof LINUX_PLATFORM_KEYS;
const KINDS = Object.keys(LINUX_PLATFORM_KEYS) as LinuxPackageKind[];

const VERSION = /^\d+\.\d+\.\d+$/;

export function linuxPackageFileName(version: string, kind: LinuxPackageKind): string {
  return `ChemDraft_${version}_amd64.${kind === "deb" ? "deb" : "AppImage"}`;
}

export function linuxReleaseDownloadBase(version: string): string {
  return `${RELEASE_DOWNLOAD_BASE}/v${version}/`;
}

function checkVersion(version: string): void {
  if (!VERSION.test(version)) throw new Error(`"${version}" is not a version like 1.2.6 (no leading "v").`);
}

/** Refuses any file name but Tauri's own `ChemDraft_<version>_amd64.deb` / `.AppImage`. */
export function checkLinuxPackageFileName(version: string, kind: LinuxPackageKind, fileName: string): void {
  const expected = linuxPackageFileName(version, kind);
  if (fileName === expected) return;
  if (/\.rpm$/i.test(fileName)) {
    throw new Error(`"${fileName}" is an RPM package. ChemDraft publishes only the .deb and AppImage as updates.`);
  }
  if (/[-_~]beta/i.test(fileName)) {
    throw new Error(`"${fileName}" has a beta file name. The ${kind} package must be named "${expected}".`);
  }
  if (/\(dev\)/i.test(fileName)) {
    throw new Error(`"${fileName}" is a branch build. Build the release with CHEMDRAFT_STABLE_BUILD=1 so it installs as ChemDraft.`);
  }
  throw new Error(`"${fileName}" is not the ${version} ${kind} package: expected "${expected}".`);
}

export interface LinuxPackageInput {
  fileName: string;
  bytes: Buffer;
  signature: string;
  /** Defaults to the file on the GitHub release v<version>; anything else is refused. */
  url?: string;
}

function checkSignature(version: string, fileName: string, bytes: Buffer, signature: string, publicKey: string): string {
  const trimmed = signature.trim();
  if (!trimmed) throw new Error(`The .sig file for "${fileName}" is empty.`);
  try {
    verifyUpdaterSignatureVersion(bytes, trimmed, publicKey, version);
  } catch (error) {
    throw new Error(
      `The updater signature for "${fileName}" was refused: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  return trimmed;
}

function checkUrl(version: string, fileName: string, url: string): void {
  const base = linuxReleaseDownloadBase(version);
  const expected = `${base}${encodeURIComponent(fileName)}`;
  if (url === expected) return;
  if (!url.startsWith(base)) throw new Error(`URL "${url}" is outside ${base}.`);
  throw new Error(`URL "${url}" does not name "${fileName}": expected "${expected}".`);
}

function checkExactKeys(keys: readonly string[], allowed: readonly string[], what: string): void {
  const extra = keys.filter((key) => !allowed.includes(key));
  if (extra.length) throw new Error(`${what} has ${extra.map((key) => `"${key}"`).join(", ")}; only the .deb and AppImage are published.`);
  const missing = allowed.filter((key) => !keys.includes(key));
  if (missing.length) throw new Error(`${what} lacks ${missing.map((key) => `"${key}"`).join(" and ")}.`);
}

export function buildLinuxUpdateManifest(input: {
  version: string;
  packages: Record<LinuxPackageKind, LinuxPackageInput>;
  publicKey: string;
  notes?: string;
  publishedAt: Date;
}): UpdateManifest {
  const { version, packages, publicKey, notes, publishedAt } = input;
  checkVersion(version);
  checkExactKeys(Object.keys(packages), KINDS, "The Linux update feed");
  const platforms: UpdateManifest["platforms"] = {};
  for (const kind of KINDS) {
    const { fileName, bytes, signature, url = `${linuxReleaseDownloadBase(version)}${encodeURIComponent(fileName)}` } = packages[kind];
    checkLinuxPackageFileName(version, kind, fileName);
    checkUrl(version, fileName, url);
    platforms[LINUX_PLATFORM_KEYS[kind]] = { signature: checkSignature(version, fileName, bytes, signature, publicKey), url };
  }
  const trimmedNotes = notes?.trim();
  return {
    version,
    ...(trimmedNotes ? { notes: trimmedNotes } : {}),
    pub_date: publishedAt.toISOString(),
    platforms
  };
}

/**
 * Re-checks a written feed against the files about to be uploaded: exactly the two Linux keys, the
 * release URLs, and each signature equal to the package's `.sig`, valid over the package bytes and
 * signed for this version.
 */
export function verifyLinuxUpdateManifest(
  manifest: UpdateManifest,
  { version, publicKey, readPackage }: {
    version: string;
    publicKey: string;
    readPackage: (fileName: string) => { bytes: Buffer; signature: string };
  }
): void {
  checkVersion(version);
  if (manifest.version !== version) throw new Error(`The feed is for ${manifest.version}, not ${version}.`);
  checkExactKeys(Object.keys(manifest.platforms ?? {}), Object.values(LINUX_PLATFORM_KEYS), "The Linux update feed");
  for (const kind of KINDS) {
    const entry = manifest.platforms[LINUX_PLATFORM_KEYS[kind]];
    const fileName = linuxPackageFileName(version, kind);
    checkUrl(version, fileName, entry.url);
    const { bytes, signature } = readPackage(fileName);
    const expected = checkSignature(version, fileName, bytes, signature, publicKey);
    if (entry.signature !== expected) throw new Error(`The feed's signature for "${fileName}" is not the one in its .sig file.`);
  }
}

/**
 * The `--config` that points a TEST build at a test feed. A shipped build reads its feed only from
 * `main`, so this is refused for anything that could ship: a release tag v<version>, the main branch,
 * a bare commit, or a build that uploads to a release.
 */
export function updaterTestFeedConfig({ url, ref, workflowRef, releaseTag }: {
  url: string;
  ref: string;
  workflowRef: string;
  releaseTag?: string;
}): { plugins: { updater: { endpoints: [string] } } } {
  const refuse = (why: string) => {
    throw new Error(`The updater test feed is for test tags only: ${why}`);
  };
  if (releaseTag?.trim()) refuse(`this build uploads to release ${releaseTag}.`);
  const tag = ref.replace(/^refs\/tags\//, "");
  if (/^[0-9a-f]{40}$/i.test(ref)) refuse("ref is a commit, not a test tag.");
  if (/^refs\/heads\//.test(ref) || tag === "main") refuse(`ref ${ref} is a branch, not a test tag.`);
  if (/^v\d/.test(tag)) refuse(`ref ${ref} is a release tag.`);
  if (!tag) refuse("ref is empty.");
  if (workflowRef === "refs/heads/main" || workflowRef === "main") refuse("the workflow runs from main.");
  if (/^refs\/tags\/v\d/.test(workflowRef)) refuse(`the workflow runs from release tag ${workflowRef}.`);
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return refuse(`"${url}" is not a URL.`);
  }
  if (parsed.protocol !== "https:") refuse(`"${url}" is not an https URL.`);
  if (parsed.username || parsed.password) refuse(`"${url}" carries credentials.`);
  if (/\s/.test(url)) refuse(`"${url}" contains whitespace.`);
  return { plugins: { updater: { endpoints: [url] } } };
}

function readPackageFrom(dir: string) {
  return (fileName: string) => {
    const path = join(dir, fileName);
    if (!existsSync(path)) throw new Error(`No package at ${path}.`);
    if (!existsSync(`${path}.sig`)) throw new Error(`No signature at ${path}.sig.`);
    return { bytes: readFileSync(path), signature: readFileSync(`${path}.sig`, "utf8") };
  };
}

function readPackageInput(path: string | undefined, flag: string): LinuxPackageInput {
  if (!path) throw new Error(`Missing --${flag}.`);
  const resolved = resolve(path);
  if (!existsSync(resolved)) throw new Error(`No package at ${resolved}.`);
  if (!existsSync(`${resolved}.sig`)) {
    throw new Error(`No signature at ${resolved}.sig. Sign the package after its last change (see linux-build.yml).`);
  }
  return {
    fileName: resolved.split(/[\\/]/).at(-1)!,
    bytes: readFileSync(resolved),
    signature: readFileSync(`${resolved}.sig`, "utf8")
  };
}

export function main(argv: readonly string[], { publicKey = () => loadLinuxUpdaterPublicKey(), now = () => new Date() } = {}): void {
  const [command, ...rest] = argv[0] && !argv[0].startsWith("--") ? [argv[0], ...argv.slice(1)] : ["generate", ...argv];
  if (command === "test-feed-config") {
    const { values } = parseArgs({
      args: [...rest],
      options: { url: { type: "string" }, ref: { type: "string" }, "workflow-ref": { type: "string" }, "release-tag": { type: "string" }, out: { type: "string" } }
    });
    if (!values.url || values.ref === undefined || values["workflow-ref"] === undefined || !values.out) {
      throw new Error("Usage: test-feed-config --url <https URL> --ref <test tag> --workflow-ref <github.ref> [--release-tag <tag>] --out <file>");
    }
    const config = updaterTestFeedConfig({ url: values.url, ref: values.ref, workflowRef: values["workflow-ref"], releaseTag: values["release-tag"] });
    writeFileSync(resolve(values.out), `${JSON.stringify(config, null, 2)}\n`);
    console.log(`TEST BUILD: the updater reads ${values.url}. This build must never be published.`);
    return;
  }
  if (command === "check") {
    const { values } = parseArgs({ args: [...rest], options: { version: { type: "string" }, feed: { type: "string" }, assets: { type: "string" } } });
    if (!values.version || !values.feed || !values.assets) throw new Error("Usage: check --version <x.y.z> --feed <latest-linux.json> --assets <dir>");
    const manifest = JSON.parse(readFileSync(resolve(values.feed), "utf8")) as UpdateManifest;
    verifyLinuxUpdateManifest(manifest, { version: values.version, publicKey: publicKey(), readPackage: readPackageFrom(resolve(values.assets)) });
    console.log(`Verified ${values.feed} against the packages in ${values.assets}.`);
    return;
  }
  if (command !== "generate") throw new Error(`Unknown command "${command}".`);
  const { values } = parseArgs({
    args: [...rest],
    options: { version: { type: "string" }, deb: { type: "string" }, appimage: { type: "string" }, notes: { type: "string" }, out: { type: "string" } }
  });
  if (!values.version || !values.out) {
    throw new Error("Usage: --version <x.y.z> --deb <path> --appimage <path> [--notes <file>] --out <latest-linux.json>");
  }
  const manifest = buildLinuxUpdateManifest({
    version: values.version,
    packages: { deb: readPackageInput(values.deb, "deb"), appimage: readPackageInput(values.appimage, "appimage") },
    publicKey: publicKey(),
    notes: values.notes ? readFileSync(resolve(values.notes), "utf8") : undefined,
    publishedAt: now()
  });
  const out = resolve(values.out);
  writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Wrote ${out}: ChemDraft ${values.version} for ${Object.keys(manifest.platforms).join(" and ")}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`linux-update-manifest: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
