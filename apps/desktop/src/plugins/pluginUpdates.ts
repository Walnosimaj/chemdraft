/**
 * Host-owned official plugin catalog, update checks, and download path.
 *
 * Update locations never come from a plugin manifest. This module maps an allowlisted plugin id to
 * one exact public release repository, validates that repository's response, and downloads through
 * Tauri's native HTTP client. Installed plugin workers retain their same-origin-only CSP.
 */

import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { isPluginApiVersionCompatible, PluginApiVersion } from "@chemdraft/plugin-api";
import type { PluginAppHandoffProvenance } from "@chemdraft/plugin-host";

import {
  discardPluginPackageInspection,
  inspectPluginPackage,
  type InstalledPluginCatalogEntry,
  type PluginPackageInspection
} from "./installPluginPackage";
import {
  LARGE_PLUGIN_PACKAGE_BYTES,
  saveSessionBeforeLargePackage,
  type FlushSessionBeforeLargePackage
} from "./pickPluginPackage";
import {
  tightenPluginPackageLimits,
  type PluginPackageArchiveLimits
} from "./pluginPackageArchive";
import {
  comparePluginVersions,
  isPluginPrereleaseVersion,
  pluginVersionFromReleaseTag
} from "./pluginVersion";
import { releaseBytes } from "./releasePackageBuffers";

export interface OfficialPluginCatalogEntry {
  pluginId: string;
  displayName: string;
  description: string;
  repository: string;
  assetStem: string;
  /** A host-managed engine the plugin cannot work without. Installing the plugin from the catalog
   *  also installs it, in the same flow, after saying so in the review. */
  requiresEngine?: "structureRecognition" | "structureNaming";
  /** Marks a catalog entry whose recognition quality is not yet reliable enough for general use.
   *  Surfaces must show the experimental caveat wherever the entry, its install, or its output
   *  is shown to the user. */
  experimental?: true;
}

/**
 * The complete host-owned list of official plugins. It is compiled into ChemDraft and is the sole
 * authority for both one-click installs and update locations; plugin manifests never extend it.
 */
export const OFFICIAL_PLUGIN_CATALOG: readonly OfficialPluginCatalogEntry[] = [
  {
    pluginId: "org.chemdraft.naming.orthonym",
    displayName: "Name from Structure (Orthonym)",
    description: "Name the selected structure. Every name shown was read back by OPSIN as exactly the drawn structure. Installing it also downloads a local naming engine (about 100 MB).",
    repository: "jgassens/ChemDraft-Orthonym-Plugin",
    assetStem: "orthonym-naming",
    requiresEngine: "structureNaming"
  },
  {
    pluginId: "org.chemdraft.nmr.predictor",
    displayName: "NMR Shift Predictor",
    description: "¹H/¹³C shift prediction from NMRShiftDB2-derived statistics.",
    repository: "jgassens/ChemDraft-NMR-Plugin",
    assetStem: "nmr-predictor"
  },
  {
    pluginId: "org.chemdraft.opsin.nameToStructure",
    displayName: "Name to Structure (OPSIN)",
    description: "Type a systematic chemical name and insert its structure.",
    repository: "jgassens/ChemDraft-OPSIN-Plugin",
    assetStem: "opsin-name-to-structure"
  },
  {
    pluginId: "org.chemdraft.ocsr.molscribe",
    displayName: "Structure from Image (MolScribe)",
    description:
      "Recognize a drawn structure from an image or screenshot. Installing it also downloads a local recognition engine (about 1.5 GB).",
    repository: "jgassens/ChemDraft-MolScribe-Plugin",
    assetStem: "molscribe-ocsr",
    requiresEngine: "structureRecognition",
    experimental: true
  }
];

const OFFICIAL_PLUGIN_SOURCES = new Map(
  OFFICIAL_PLUGIN_CATALOG.map((entry) => [entry.pluginId, entry] as const)
);

// The same inspected package goes through review and installation. Trust metadata is assigned
// only by the verified download path, independently of the ZIP manifest or a sideload checksum.
const verifiedCatalogPackages = new WeakMap<PluginPackageInspection, string>();

export function installedPackageProvenance(inspection: PluginPackageInspection): PluginAppHandoffProvenance {
  const repository = verifiedCatalogPackages.get(inspection);
  return repository ? { source: "catalog", repository, checksumVerified: true } : { source: "sideload" };
}

/** One sentence shown wherever an `experimental` catalog entry, its install, or its recognition
 *  output is surfaced to the user. Kept here so every surface quotes the same wording. */
export const EXPERIMENTAL_PLUGIN_NOTICE =
  "Experimental: works best on clean, computer-drawn structures; hand-drawn, sketch-style or " +
  "color-filled drawings and images with grid lines are often misread. Check every result " +
  "before inserting.";

/** Compact form of the notice for space-constrained surfaces such as a proposal review row. */
export const EXPERIMENTAL_RECOGNITION_REVIEW_NOTICE =
  "Experimental recognition — check every atom and bond before inserting.";

export function isOfficialPluginExperimental(pluginId: string): boolean {
  return OFFICIAL_PLUGIN_SOURCES.get(pluginId)?.experimental === true;
}

interface HostFetchInit extends RequestInit {
  /** Tauri HTTP client option. Zero prevents Rust/reqwest from following an unchecked target. */
  maxRedirections?: number;
  /** Tauri HTTP client connection timeout, in milliseconds. */
  connectTimeout?: number;
}

type HostFetch = (url: string, init?: HostFetchInit) => Promise<Response>;

interface NetworkDiagnosis {
  category: string;
  message: string | null;
  logDetail: string;
}

type DiagnosisInvoke = (command: "diagnose_download_host", args: { host: string }) => Promise<NetworkDiagnosis>;
interface DownloadOptions {
  fetch?: HostFetch;
  invoke?: DiagnosisInvoke;
  /** Tests only: small injected package limits. They can only tighten the defaults, never loosen them. */
  limits?: Readonly<PluginPackageArchiveLimits>;
  /** Writes the open-document session; called before downloading a package of
   *  `LARGE_PLUGIN_PACKAGE_BYTES` or more. Absent (web build, tests): no write. */
  flushSessionBeforeLargePackage?: FlushSessionBeforeLargePackage;
}

/** Save the open documents before a large download; a failure stops the download. */
async function saveSessionBeforeLargeDownload(
  offer: Pick<PluginUpdateOffer, "pluginName" | "compressedBytes">,
  options: DownloadOptions
): Promise<void> {
  if (offer.compressedBytes >= LARGE_PLUGIN_PACKAGE_BYTES) {
    await saveSessionBeforeLargePackage(options.flushSessionBeforeLargePackage, offer.pluginName);
  }
}

/** Keep only the public address, never credentials or a signed URL's temporary tokens. */
export function redactUrl(value: string): string {
  try {
    const url = new URL(value.split(/[?#]/, 1)[0]);
    return `${url.protocol}//${url.hostname}${url.pathname}`;
  } catch {
    return "[redacted URL]";
  }
}

export function redactUrls(text: string): string {
  // Consume the whole non-whitespace token. Punctuation in a malformed URL or its query must not
  // separate a sensitive suffix from the URL we redact.
  return text.replace(/https?:\/\/\S+/gi, (token) => {
    const url = token.replace(/[).,]+$/, "");
    return redactUrl(url) + token.slice(url.length);
  });
}

export function isNetworkDownloadFailure(message: string): boolean {
  return message.startsWith("Couldn't reach ");
}

function diagnosedFetch(options: DownloadOptions): HostFetch {
  const fetch = options.fetch ?? (tauriFetch as HostFetch);
  const invoke = options.invoke ?? tauriInvoke<NetworkDiagnosis>;
  return async (url, init) => {
    try {
      return await fetch(url, init);
    } catch (cause: unknown) {
      // withUpdateTimeout owns cancellation and its existing, specific timeout wording.
      if (init?.signal?.aborted) throw new Error("Download canceled.");
      const host = new URL(url).hostname;
      console.warn(`Download transport failure for ${host}: ${messageOf(cause)}`);
      let diagnosis: NetworkDiagnosis;
      try {
        diagnosis = await invoke("diagnose_download_host", { host });
      } catch {
        throw new Error(`Couldn't reach ${host}: the connection failed.`);
      }
      if (diagnosis.logDetail) console.warn(redactUrls(diagnosis.logDetail));
      throw new Error(diagnosis.category === "reachable"
        ? `Couldn't reach ${host}: the connection was dropped or interrupted; try again.`
        : redactUrls(diagnosis.message ?? `Couldn't reach ${host}: the connection failed.`));
    }
  };
}

const RELEASE_METADATA_LIMIT_BYTES = 1024 * 1024;
const UPDATE_CHECK_TIMEOUT_MS = 20_000;
/** A package download fails when no response headers or body bytes arrive for this long. */
const UPDATE_DOWNLOAD_NO_PROGRESS_MS = 60_000;
/** Absolute ceiling so a trickle cannot hold a package download open forever. */
const UPDATE_DOWNLOAD_CEILING_MS = 2 * 60 * 60 * 1000;
const UPDATE_CONNECT_TIMEOUT_MS = 15_000;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
/**
 * Where GitHub redirects a release-asset download.
 *
 * These two strings are also spelled out in `capabilities/plugin-updates.json`, and the runtime
 * needs both to agree: this module refuses a redirect that does not match, and the capability scope
 * refuses the follow-up request that does not match. GitHub has moved this host before (from
 * `objects.githubusercontent.com`), so a test pins the constants to the capability file — otherwise
 * a future move would surface as "redirect did not target GitHub's trusted release-asset host" with
 * nothing pointing at the cause. Exported for that test.
 */
export const GITHUB_RELEASE_ASSET_HOST = "release-assets.githubusercontent.com";
export const GITHUB_RELEASE_ASSET_PATH_PREFIX = "/github-production-release-asset/";

export interface PluginUpdateOffer {
  pluginId: string;
  pluginName: string;
  installedVersion: string;
  version: string;
  releaseUrl: string;
  packageUrl: string;
  packageName: string;
  sourceChecksum: string;
  compressedBytes: number;
  publishedAt: string;
}

type OfficialPluginReleaseOffer = Omit<PluginUpdateOffer, "installedVersion">;

export type PluginUpdateCheckResult =
  | {
      /** No metadata was available. Keep any previous offer; this is not an error dialog. */
      status: "unavailable";
      pluginId: string;
      installedVersion: string;
    }
  | {
      status: "unsupported";
      pluginId: string;
      installedVersion: string;
    }
  | {
      status: "upToDate";
      pluginId: string;
      installedVersion: string;
      latestVersion: string;
    }
  | {
      status: "available";
      pluginId: string;
      installedVersion: string;
      latestVersion: string;
      offer: PluginUpdateOffer;
      /** The releases-list fallback succeeded, but manual callers should report the outage. */
      metadataUnavailable?: true;
    }
  | {
      status: "incompatible";
      pluginId: string;
      installedVersion: string;
      latestVersion: string;
      message: string;
    }
  | {
      status: "failed";
      pluginId: string;
      installedVersion: string;
      message: string;
    };

export interface PreparedPluginUpdate {
  offer: PluginUpdateOffer;
  inspection: PluginPackageInspection;
  /** HTTPS source shown in the existing package-review disclosure. */
  sourcePath: string;
  /** The archive matched the SHA-256 digest in the trusted release response. */
  checksumVerified: true;
}

export interface PreparedOfficialPluginInstall {
  pluginId: string;
  /** Explain a fallback selection in the package review, before the user installs it. */
  selectionMessage?: string;
  inspection: PluginPackageInspection;
  /** HTTPS source shown in the existing package-review disclosure. */
  sourcePath: string;
  /** The archive matched the SHA-256 digest in the trusted release response. */
  checksumVerified: true;
}

/** Check every installed plugin without allowing one failed source to hide the others. */
export async function checkForPluginUpdates(
  installedPlugins: readonly InstalledPluginCatalogEntry[],
  options: DownloadOptions = {}
): Promise<readonly PluginUpdateCheckResult[]> {
  const fetch = options.fetch ?? (tauriFetch as HostFetch);
  const limits = tightenPluginPackageLimits(options.limits);
  return Promise.all(
    installedPlugins.map(async (entry): Promise<PluginUpdateCheckResult> => {
      const source = OFFICIAL_PLUGIN_SOURCES.get(entry.record.id);
      if (!source) {
        return {
          status: "unsupported",
          pluginId: entry.record.id,
          installedVersion: entry.record.version
        };
      }

      try {
        const release = asRecord(await fetchReleaseMetadata(source, fetch), "latest release");
        const version = stableReleaseVersion(source, release);
        if (comparePluginVersions(version, entry.record.version) <= 0) {
          return {
            status: "upToDate", pluginId: entry.record.id,
            installedVersion: entry.record.version, latestVersion: version
          };
        }
        const message = incompatibleReleaseMessage(release);
        let selected: SelectedRelease | undefined;
        if (message) {
          selected = await selectCompatibleRelease(source, fetch, entry.record.version, limits);
          if (selected === undefined) {
            return {
              status: "incompatible", pluginId: entry.record.id,
              installedVersion: entry.record.version, latestVersion: version, message
            };
          }
        }
        const offer: PluginUpdateOffer = {
          ...(selected?.offer ?? releaseOfferFromMetadata(source, release, limits)),
          installedVersion: entry.record.version
        };
        return {
          status: "available",
          pluginId: entry.record.id,
          installedVersion: entry.record.version,
          latestVersion: offer.version,
          offer,
          ...(selected?.metadataUnavailable ? { metadataUnavailable: true as const } : {})
        };
      } catch (cause: unknown) {
        if (cause instanceof PluginReleaseMetadataUnavailableError) {
          return { status: "unavailable", pluginId: entry.record.id, installedVersion: entry.record.version };
        }
        return {
          status: "failed",
          pluginId: entry.record.id,
          installedVersion: entry.record.version,
          message: messageOf(cause)
        };
      }
    })
  );
}

/** Download and fully inspect an offered update, but do not install it. */
export async function preparePluginUpdate(
  offer: PluginUpdateOffer,
  options: DownloadOptions = {}
): Promise<PreparedPluginUpdate> {
  await saveSessionBeforeLargeDownload(offer, options);
  const fetch = diagnosedFetch(options);
  const inspection = await prepareTrustedReleasePackage(
    offer,
    fetch,
    tightenPluginPackageLimits(options.limits)
  );
  if (comparePluginVersions(inspection.manifest.version, offer.installedVersion) <= 0) {
    // Refused: the package has no further use, so its unpacked files go back now.
    discardPluginPackageInspection(inspection);
    throw new Error(
      `The downloaded plugin version ${inspection.manifest.version} is not newer than installed version ` +
        `${offer.installedVersion}.`
    );
  }

  return {
    offer,
    inspection,
    sourcePath: offer.packageUrl,
    checksumVerified: true
  };
}

/** Fetch, verify, and inspect a compatible package for one compiled-in official plugin. */
export async function prepareOfficialPluginInstall(
  pluginId: string,
  options: DownloadOptions = {}
): Promise<PreparedOfficialPluginInstall> {
  const source = OFFICIAL_PLUGIN_SOURCES.get(pluginId);
  if (!source) {
    throw new Error(`Plugin "${pluginId}" is not in ChemDraft's official plugin catalog.`);
  }
  const fetch = diagnosedFetch(options);
  const metadataFetch = options.fetch ?? (tauriFetch as HostFetch);
  const limits = tightenPluginPackageLimits(options.limits);
  let metadata: unknown;
  try {
    metadata = await fetchReleaseMetadata(source, metadataFetch);
  } catch (error) {
    if (error instanceof PluginReleaseMetadataUnavailableError) {
      throw new PluginReleaseMetadataUnavailableError(PLUGIN_INSTALL_METADATA_UNAVAILABLE_MESSAGE, error.kind);
    }
    throw error;
  }
  const release = asRecord(metadata, "latest release");
  stableReleaseVersion(source, release);
  const requirement = incompatibleReleaseMessage(release);
  let selectionMessage: string | undefined;
  let selected: SelectedRelease | undefined;
  if (requirement) {
    selected = await selectCompatibleRelease(source, metadataFetch, undefined, limits);
    if (selected === undefined) throw new Error(requirement);
    if (selected.offer) {
      selectionMessage = selected.marked
        ? `Selected version ${selected.offer.version}, the newest release compatible with this ChemDraft. The latest release is not compatible with this ChemDraft version.`
        : `Selected version ${selected.offer.version} with unknown API compatibility because no marked compatible release was found. The package must still pass the install-time compatibility check.`;
    }
    if (selected.metadataUnavailable) selectionMessage = PLUGIN_INSTALL_METADATA_UNAVAILABLE_MESSAGE;
  }
  const offer = selected?.offer ?? releaseOfferFromMetadata(source, release, limits);
  await saveSessionBeforeLargeDownload(offer, options);
  const inspection = await prepareTrustedReleasePackage(offer, fetch, limits);
  return {
    pluginId,
    selectionMessage,
    inspection,
    sourcePath: offer.packageUrl,
    checksumVerified: true
  };
}

/** Only the exact, single-line markers and the range forms supported by the install gate count.
 * Duplicate declarations are ambiguous and therefore unknown. Validation reuses the strict release
 * version parser; compatibility itself always goes through the install gate's shared function. */
export function parsePluginReleaseRequirements(body: unknown): { apiVersion?: string; minAppVersion?: string } {
  if (typeof body !== "string") return {};
  const lines = body.split(/\r?\n/);
  const marker = (key: string, range: boolean): string | undefined => {
    const declarations = lines.filter(line => line.startsWith(`${key}:`));
    if (declarations.length !== 1) return undefined;
    const value = declarations[0]!.slice(key.length + 2);
    if (declarations[0] !== `${key}: ${value}`) return undefined;
    if (value.length > 64 || (!range && !/^\d+\.\d+\.\d+$/.test(value))) return undefined;
    try {
      pluginVersionFromReleaseTag(`v${range ? value.replace(/^[~^]/, "") : value}`);
      return value;
    } catch { return undefined; }
  };
  return { apiVersion: marker("ChemDraft-Plugin-API", true), minAppVersion: marker("ChemDraft-Min-App", false) };
}

export function incompatibleReleaseMessage(
  release: Record<string, unknown>, hostApiVersion: string = PluginApiVersion
): string | undefined {
  const { apiVersion, minAppVersion } = parsePluginReleaseRequirements(release.body);
  if (apiVersion === undefined || isPluginApiVersionCompatible(apiVersion, hostApiVersion)) return undefined;
  if (comparePluginVersions(hostApiVersion, apiVersion.replace(/^[~^]/, "")) > 0) {
    return "Not yet available for this ChemDraft version";
  }
  return minAppVersion ? `Needs ChemDraft ${minAppVersion} or later` : "Needs a newer ChemDraft";
}

/** Optional GitHub metadata must never block the established version/install-gate flow. */
export const PLUGIN_METADATA_UNAVAILABLE_MESSAGE =
  "Couldn't reach GitHub to check for plugin updates. Try again later.";
export const PLUGIN_INSTALL_METADATA_UNAVAILABLE_MESSAGE =
  "Couldn't reach GitHub to download the plugin. Try again later.";

export class PluginReleaseMetadataUnavailableError extends Error {
  constructor(message = PLUGIN_METADATA_UNAVAILABLE_MESSAGE, readonly kind = "unavailable") {
    super(message);
  }
}

interface SelectedRelease {
  /** Absent only when metadata was unavailable: use the already validated latest release. */
  offer?: OfficialPluginReleaseOffer;
  marked?: boolean;
  metadataUnavailable?: true;
}

async function selectCompatibleRelease(
  source: OfficialPluginCatalogEntry,
  fetch: HostFetch,
  installedVersion: string | undefined,
  limits: Readonly<PluginPackageArchiveLimits>
): Promise<SelectedRelease | undefined> {
  let releases: unknown;
  try {
    releases = await fetchReleaseMetadata(source, fetch, true);
  } catch (cause) {
    if (cause instanceof PluginReleaseMetadataUnavailableError) return { metadataUnavailable: true };
    throw cause;
  }
  if (!Array.isArray(releases)) throw new Error("The plugin releases response is not a release list.");
  const candidates: Array<{ release: Record<string, unknown>; version: string; marked: boolean }> = [];
  for (const value of releases.slice(0, 20)) {
    try {
      const release = asRecord(value, "release");
      const version = stableReleaseVersion(source, release);
      if (installedVersion !== undefined && comparePluginVersions(version, installedVersion) <= 0) continue;
      if (incompatibleReleaseMessage(release)) continue;
      candidates.push({ release, version, marked: parsePluginReleaseRequirements(release.body).apiVersion !== undefined });
    } catch { /* An invalid release entry does not hide the remaining candidates. */ }
  }
  candidates.sort((left, right) => Number(right.marked) - Number(left.marked) || comparePluginVersions(right.version, left.version));
  // Validate assets before choosing a candidate. Do not download unselected packages.
  let assetError: unknown;
  for (const candidate of candidates) {
    try {
      return { offer: releaseOfferFromMetadata(source, candidate.release, limits), marked: candidate.marked };
    } catch (cause) { assetError ??= cause; }
  }
  if (assetError) throw assetError;
  return undefined;
}

async function fetchReleaseMetadata(
  source: OfficialPluginCatalogEntry,
  fetch: HostFetch,
  list = false
): Promise<unknown> {
  const apiUrl = `https://api.github.com/repos/${source.repository}/releases${list ? "?per_page=20" : "/latest"}`;
  return withUpdateTimeout(
    UPDATE_CHECK_TIMEOUT_MS,
    `Checking ${source.displayName} releases`,
    async (signal) => {
      const response = await fetch(apiUrl, {
        method: "GET",
        headers: { Accept: "application/vnd.github+json" },
        maxRedirections: 0,
        connectTimeout: UPDATE_CONNECT_TIMEOUT_MS,
        signal
      }).catch((cause: unknown) => {
        const kind = /allow|scope|forbidden/i.test(messageOf(cause)) ? "allowlist denial"
          : cause instanceof Error ? cause.name : typeof cause;
        throw new PluginReleaseMetadataUnavailableError(undefined, `fetch rejection (${kind})`);
      });
      await assertResponseStayedAt(response, apiUrl, "release metadata");
      if (REDIRECT_STATUSES.has(response.status)) {
        await cancelResponseBody(response);
        throw new Error(`Checking ${source.displayName} refused an unexpected metadata redirect.`);
      }
      if (!response.ok) {
        await cancelResponseBody(response);
        if (response.status === 429 || (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0")) {
          throw new PluginReleaseMetadataUnavailableError(undefined, `rate limit (HTTP ${response.status})`);
        }
        if (response.status === 404) {
          throw new Error("No release published yet");
        }
        throw new Error(
          `Checking ${source.displayName} releases failed with HTTP ${response.status} ${response.statusText}.`
        );
      }
      const bytes = await readBoundedResponseBytes(
        response,
        RELEASE_METADATA_LIMIT_BYTES,
        `${source.displayName} release metadata`,
        apiUrl,
        signal,
        true
      );
      try {
        return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
      } catch {
        throw new Error(`The ${list ? "" : "latest "}${source.displayName} release response is not valid JSON.`);
      }
    },
    true
  ).catch((cause: unknown) => {
    const kind = cause instanceof PluginReleaseMetadataUnavailableError ? cause.kind
      : cause instanceof Error ? cause.name : typeof cause;
    console.warn(`Plugin release metadata failure for ${new URL(apiUrl).hostname}: ${kind}`);
    throw cause;
  });
}

function stableReleaseVersion(source: OfficialPluginCatalogEntry, release: Record<string, unknown>): string {
  if (release.draft !== false || release.prerelease !== false) {
    throw new Error(`The latest ${source.displayName} release is not a published stable release.`);
  }
  const tag = requiredString(release.tag_name, "release tag");
  const version = pluginVersionFromReleaseTag(tag);
  if (isPluginPrereleaseVersion(version)) {
    throw new Error(`Plugin release "${tag}" is a prerelease; only stable updates are offered.`);
  }
  return version;
}

function releaseOfferFromMetadata(
  source: OfficialPluginCatalogEntry,
  release: Record<string, unknown>,
  limits: Readonly<PluginPackageArchiveLimits>
): OfficialPluginReleaseOffer {
  const version = stableReleaseVersion(source, release);
  const tag = requiredString(release.tag_name, "release tag");

  const expectedReleaseUrl = `https://github.com/${source.repository}/releases/tag/${tag}`;
  const releaseUrl = requiredString(release.html_url, "release page");
  if (releaseUrl !== expectedReleaseUrl) {
    throw new Error(`The plugin release page did not match the trusted ${source.repository} repository.`);
  }

  if (!Array.isArray(release.assets)) {
    throw new Error("The plugin release does not contain an asset list.");
  }
  const packageName = `${source.assetStem}-${version}.zip`;
  const sidecarName = `${packageName}.sha256`;
  const packageAsset = release.assets.map((value) => asRecord(value, "release asset")).find((asset) => asset.name === packageName);
  const sidecarAsset = release.assets.map((value) => asRecord(value, "release asset")).find((asset) => asset.name === sidecarName);
  if (!packageAsset || !sidecarAsset) {
    throw new Error(
      `Plugin release ${tag} must contain both "${packageName}" and "${sidecarName}".`
    );
  }

  const expectedDownloadUrl = `https://github.com/${source.repository}/releases/download/${tag}/${packageName}`;
  const packageUrl = requiredString(packageAsset.browser_download_url, "package download URL");
  if (packageUrl !== expectedDownloadUrl) {
    throw new Error(`The plugin package download did not match the trusted ${source.repository} release path.`);
  }
  const expectedSidecarUrl = `${expectedDownloadUrl}.sha256`;
  if (requiredString(sidecarAsset.browser_download_url, "checksum download URL") !== expectedSidecarUrl) {
    throw new Error(`The plugin checksum download did not match the trusted ${source.repository} release path.`);
  }

  const sourceChecksum = parseAssetDigest(packageAsset.digest);
  const compressedBytes = requiredPositiveInteger(packageAsset.size, "package size");
  if (compressedBytes > limits.maxCompressedBytes) {
    throw new Error(
      `Plugin release ${tag} is ${compressedBytes} compressed bytes, exceeding ChemDraft's ` +
        `${limits.maxCompressedBytes}-byte package limit.`
    );
  }
  const publishedAt = requiredIsoDate(release.published_at, "release publication time");

  return {
    pluginId: source.pluginId,
    pluginName: source.displayName,
    version,
    releaseUrl,
    packageUrl,
    packageName,
    sourceChecksum,
    compressedBytes,
    publishedAt
  };
}

async function prepareTrustedReleasePackage(
  offer: OfficialPluginReleaseOffer,
  fetch: HostFetch,
  limits: Readonly<PluginPackageArchiveLimits>
): Promise<PluginPackageInspection> {
  const source = assertTrustedOffer(offer);
  const zipBytes = await downloadTrustedReleaseAsset(fetch, {
    url: offer.packageUrl,
    limit: limits.maxCompressedBytes,
    publishedBytes: offer.compressedBytes,
    timeout: {
      kind: "progress",
      noProgressMs: UPDATE_DOWNLOAD_NO_PROGRESS_MS,
      ceilingMs: UPDATE_DOWNLOAD_CEILING_MS
    },
    timeoutLabel: `Downloading ${offer.pluginName} ${offer.version}`,
    assetLabel: "plugin package",
    boundedLabel: `${offer.pluginName} package`,
    failureLabel: `Downloading ${offer.pluginName} ${offer.version}`,
    redirectLabel: `Downloading ${offer.pluginName}`
  });

  // The release's own published `.sha256` must agree with GitHub's recorded asset digest. Both are
  // integrity metadata, not a publisher signature.
  let inspection: PluginPackageInspection;
  try {
    const sidecar = await fetchReleaseSidecar(offer, fetch);
    inspection = await inspectPluginPackage({ zipBytes, sidecar, limits });
  } finally {
    // Reviewed or refused, the download was only needed to unpack it: the inspection holds its own copy
    // of every file. A sidecar failure, which never reached the review, comes through here too.
    releaseBytes(zipBytes);
  }
  if (inspection.manifest.id !== source.pluginId) {
    discardPluginPackageInspection(inspection);
    throw new Error(
      `The package declares plugin id "${inspection.manifest.id}", but the trusted offer is for ` +
        `"${source.pluginId}". Refusing the package.`
    );
  }
  if (inspection.manifest.version !== offer.version) {
    discardPluginPackageInspection(inspection);
    throw new Error(
      `The package declares version "${inspection.manifest.version}", but the trusted release offered ` +
        `"${offer.version}". Refusing the package.`
    );
  }
  verifiedCatalogPackages.set(inspection, source.repository);
  return inspection;
}

function assertTrustedOffer(offer: OfficialPluginReleaseOffer): OfficialPluginCatalogEntry {
  const source = OFFICIAL_PLUGIN_SOURCES.get(offer.pluginId);
  if (!source) {
    throw new Error(`Plugin "${offer.pluginId}" has no trusted ChemDraft update source.`);
  }
  const version = pluginVersionFromReleaseTag(`v${offer.version}`);
  const expectedName = `${source.assetStem}-${version}.zip`;
  const expectedUrl = `https://github.com/${source.repository}/releases/download/v${version}/${expectedName}`;
  if (
    offer.packageName !== expectedName ||
    offer.packageUrl !== expectedUrl ||
    !/^[0-9a-f]{64}$/.test(offer.sourceChecksum)
  ) {
    throw new Error(`The ${offer.pluginName} update offer does not match ChemDraft's trusted catalog.`);
  }
  return source;
}

async function withUpdateTimeout<T>(
  timeoutMs: number,
  label: string,
  operation: (signal: AbortSignal) => Promise<T>,
  quietMetadata = false
): Promise<T> {
  const controller = new AbortController();
  let metadataTimeout: ((cause: Error) => void) | undefined;
  const timeout = setTimeout(() => {
    controller.abort();
    metadataTimeout?.(new PluginReleaseMetadataUnavailableError(undefined, "timeout"));
  }, timeoutMs);
  try {
    const pending = operation(controller.signal);
    // Optional metadata must finish even if a transport ignores cancellation. The losing
    // operation remains handled by the race and cannot start another attempt.
    return quietMetadata ? await Promise.race([
      pending,
      new Promise<T>((_resolve, reject) => { metadataTimeout = reject; })
    ]) : await pending;
  } catch (cause: unknown) {
    if (controller.signal.aborted) {
      if (quietMetadata) throw new PluginReleaseMetadataUnavailableError(undefined, "timeout");
      throw new Error(`${label} timed out after ${Math.ceil(timeoutMs / 1000)} seconds.`);
    }
    if (cause instanceof PluginReleaseMetadataUnavailableError) throw cause;
    throw new Error(messageOf(cause));
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Run one package download under a no-progress timeout plus an absolute ceiling.
 *
 * `noProgressMs` is armed immediately (it covers waiting for response headers) and re-armed by every
 * `touch()` the operation makes: once per response head and once per received body chunk. A slow but
 * steady download of a large package therefore completes, while a stalled one fails promptly. The
 * ceiling is never re-armed. Abort also rejects the returned promise itself, so a transport that
 * ignores cancellation cannot leave the caller hanging.
 */
async function withProgressTimeout<T>(
  timeout: { noProgressMs: number; ceilingMs: number },
  label: string,
  operation: (signal: AbortSignal, touch: () => void) => Promise<T>
): Promise<T> {
  const controller = new AbortController();
  let failure: Error | undefined;
  let rejectOnAbort: ((cause: Error) => void) | undefined;
  const abortWith = (message: string): void => {
    failure ??= new Error(message);
    controller.abort();
    rejectOnAbort?.(failure);
  };
  let stallTimer: ReturnType<typeof setTimeout> | undefined;
  const touch = (): void => {
    if (controller.signal.aborted) return;
    clearTimeout(stallTimer);
    stallTimer = setTimeout(
      () => abortWith(`${label} stalled: no progress for ${Math.ceil(timeout.noProgressMs / 1000)} seconds.`),
      timeout.noProgressMs
    );
  };
  const ceilingTimer = setTimeout(
    () => abortWith(`${label} exceeded ${formatCeiling(timeout.ceilingMs)}.`),
    timeout.ceilingMs
  );
  touch();
  try {
    return await Promise.race([
      operation(controller.signal, touch),
      new Promise<never>((_resolve, reject) => { rejectOnAbort = reject; })
    ]);
  } catch (cause: unknown) {
    if (failure) throw failure;
    throw new Error(messageOf(cause));
  } finally {
    clearTimeout(stallTimer);
    clearTimeout(ceilingTimer);
  }
}

function formatCeiling(ms: number): string {
  const hours = ms / 3_600_000;
  if (Number.isInteger(hours) && hours >= 1) return `${hours} ${hours === 1 ? "hour" : "hours"}`;
  return `${Math.ceil(ms / 1000)} seconds`;
}

/** A shasum-format digest file is a few dozen bytes; anything larger is not one. */
const MAX_SIDECAR_BYTES = 4096;

/**
 * Fetch one allowlisted release asset: no automatic redirects, at most one hop that must resolve to
 * GitHub's release-asset host, and a body read that stops at `limit` rather than after buffering.
 */
async function downloadTrustedReleaseAsset(
  fetch: HostFetch,
  options: {
    url: string;
    limit: number;
    /** The release's published asset size, when known; caps the body preallocation. */
    publishedBytes?: number;
    timeout:
      | { kind: "total"; ms: number }
      | { kind: "progress"; noProgressMs: number; ceilingMs: number };
    timeoutLabel: string;
    assetLabel: string;
    boundedLabel: string;
    failureLabel: string;
    redirectLabel: string;
  }
): Promise<Uint8Array> {
  const run = async (signal: AbortSignal, touch: () => void): Promise<Uint8Array> => {
    const initialResponse = await fetch(options.url, {
      method: "GET",
      maxRedirections: 0,
      connectTimeout: UPDATE_CONNECT_TIMEOUT_MS,
      signal
    });
    touch();
    await assertResponseStayedAt(initialResponse, options.url, options.assetLabel);

    let response = initialResponse;
    let responseUrl = options.url;
    if (REDIRECT_STATUSES.has(initialResponse.status)) {
      let redirectUrl: string;
      try {
        redirectUrl = trustedGitHubAssetRedirect(
          requiredString(initialResponse.headers.get("location"), `${options.assetLabel} redirect`)
        );
      } catch (cause: unknown) {
        await cancelResponseBody(initialResponse);
        throw cause;
      }
      await cancelResponseBody(initialResponse);
      response = await fetch(redirectUrl, {
        method: "GET",
        maxRedirections: 0,
        connectTimeout: UPDATE_CONNECT_TIMEOUT_MS,
        signal
      });
      touch();
      responseUrl = redirectUrl;
      await assertResponseStayedAt(response, redirectUrl, "release asset");
    }
    if (REDIRECT_STATUSES.has(response.status)) {
      await cancelResponseBody(response);
      throw new Error(`${options.redirectLabel} refused an unexpected second redirect.`);
    }
    if (!response.ok) {
      await cancelResponseBody(response);
      throw new Error(
        `${options.failureLabel} failed with HTTP ${response.status} ${response.statusText}.`
      );
    }

    return readBoundedResponseBytes(
      response, options.limit, options.boundedLabel, responseUrl, signal, false, touch, options.publishedBytes
    );
  };
  return options.timeout.kind === "progress"
    ? withProgressTimeout(options.timeout, options.timeoutLabel, run)
    : withUpdateTimeout(options.timeout.ms, options.timeoutLabel, (signal) => run(signal, () => undefined));
}

async function fetchReleaseSidecar(offer: OfficialPluginReleaseOffer, fetch: HostFetch): Promise<string> {
  const bytes = await downloadTrustedReleaseAsset(fetch, {
    url: `${offer.packageUrl}.sha256`,
    limit: MAX_SIDECAR_BYTES,
    timeout: { kind: "total", ms: UPDATE_CHECK_TIMEOUT_MS },
    timeoutLabel: `Downloading the ${offer.pluginName} ${offer.version} checksum`,
    assetLabel: "plugin checksum",
    boundedLabel: `The ${offer.pluginName} ${offer.version} checksum`,
    failureLabel: `Downloading the ${offer.pluginName} ${offer.version} checksum`,
    redirectLabel: `Downloading the ${offer.pluginName} checksum`
  });

  const text = new TextDecoder().decode(bytes);
  // shasum output is `<hex>  <name>`; `shasum -b` marks binary with `*`, and publishers on Windows
  // produce uppercase digests.
  const match = /^([0-9a-fA-F]{64})(?:\s|$)/.exec(text.trim());
  if (!match) {
    throw new Error(
      `The published ${offer.pluginName} ${offer.version} checksum file is not in shasum format.`
    );
  }
  if (match[1].toLowerCase() !== offer.sourceChecksum.toLowerCase()) {
    throw new Error(
      `The published ${offer.pluginName} ${offer.version} checksum does not match the digest recorded ` +
        "for the release asset. Refusing the replacement."
    );
  }
  return text;
}

async function readBoundedResponseBytes(
  response: Response,
  limit: number,
  label: string,
  responseUrl: string,
  signal: AbortSignal,
  quietMetadata = false,
  onProgress?: () => void,
  publishedBytes?: number
): Promise<Uint8Array> {
  const declaredBytes = parseContentLength(response.headers.get("content-length"));
  if (declaredBytes !== undefined && declaredBytes > limit) {
    await cancelResponseBody(response);
    throw new Error(`${label} declares ${declaredBytes} bytes, exceeding ChemDraft's ${limit}-byte limit.`);
  }
  if (!response.body) {
    throw new Error(`${label} returned no response body.`);
  }

  const reader = response.body.getReader();
  // With a declared length inside the limit, read straight into one buffer so a large package costs
  // one copy of itself, not a chunk list plus a concatenation. Bytes beyond the declared length (a
  // server that sends more than it said) spill into `overflow` and remain bound by `limit`.
  const preallocated = declaredBytes === undefined
    ? undefined
    : new Uint8Array(preallocationBytes(declaredBytes, limit, publishedBytes));
  let filled = 0;
  const overflow: Uint8Array[] = [];
  let overflowBytes = 0;
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read().catch((cause: unknown) => {
        // Classify by the failed operation, never the engine's error wording. The caller owns
        // abort/timeout messages; our own size-limit errors below must also remain authoritative.
        if (signal.aborted) throw cause;
        if (quietMetadata) throw new PluginReleaseMetadataUnavailableError(undefined, "body read rejection");
        const host = new URL(responseUrl).hostname;
        console.warn(`Download body failure for ${host}: ${messageOf(cause)}`);
        throw new Error(`Couldn't reach ${host}: the connection was interrupted during the download; try again.`);
      });
      if (done) break;
      // An empty chunk carries no data, so it is not progress and must not re-arm the stall timer.
      if (!value || value.byteLength === 0) continue;
      onProgress?.();
      total += value.byteLength;
      // The read limit is min(published size, package limit): a package never grows past the size its
      // release published. Only the package asset carries a published size.
      if (publishedBytes !== undefined && total > publishedBytes) {
        try {
          await reader.cancel();
        } catch {
          // The size violation remains authoritative; cancellation is best-effort cleanup.
        }
        throw new Error(
          `${label} is larger than its release published: more than ${publishedBytes} bytes arrived, ` +
            `but the release lists ${publishedBytes} bytes (ChemDraft's limit is ${limit} bytes).`
        );
      }
      if (total > limit) {
        try {
          await reader.cancel();
        } catch {
          // The limit violation remains authoritative; cancellation is best-effort cleanup.
        }
        throw new Error(`${label} exceeded ChemDraft's ${limit}-byte limit while downloading.`);
      }
      if (preallocated) {
        const room = preallocated.byteLength - filled;
        const direct = Math.min(room, value.byteLength);
        if (direct > 0) {
          preallocated.set(direct === value.byteLength ? value : value.subarray(0, direct), filled);
          filled += direct;
        }
        if (direct < value.byteLength) {
          overflow.push(value.slice(direct));
          overflowBytes += value.byteLength - direct;
        }
      } else {
        overflow.push(value);
        overflowBytes += value.byteLength;
      }
    }
  } catch (cause: unknown) {
    try {
      await reader.cancel();
    } catch {
      // The original read/limit failure is the useful error.
    }
    // A download that failed, was canceled or timed out must not leave up to a package of bytes behind.
    releaseBytes(preallocated);
    throw cause;
  } finally {
    reader.releaseLock();
  }

  if (preallocated && overflowBytes === 0) {
    // The common case: exactly the declared bytes. A short body (fewer than declared) is trimmed so
    // the result is exactly what arrived.
    if (filled === preallocated.byteLength) return preallocated;
    const trimmed = preallocated.slice(0, filled);
    releaseBytes(preallocated);
    return trimmed;
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  if (preallocated) {
    bytes.set(preallocated.subarray(0, filled), 0);
    offset = filled;
    // Copied out: the preallocation is no longer needed.
    releaseBytes(preallocated);
  }
  for (const chunk of overflow) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function trustedGitHubAssetRedirect(location: string): string {
  let target: URL;
  try {
    target = new URL(location);
  } catch {
    throw new Error("The plugin package redirect is not a valid absolute URL.");
  }
  if (
    target.protocol !== "https:" ||
    target.hostname !== GITHUB_RELEASE_ASSET_HOST ||
    target.port !== "" ||
    target.username !== "" ||
    target.password !== "" ||
    !target.pathname.startsWith(GITHUB_RELEASE_ASSET_PATH_PREFIX)
  ) {
    throw new Error("The plugin package redirect did not target GitHub's trusted release-asset host.");
  }
  return target.toString();
}

async function assertResponseStayedAt(
  response: Response,
  expectedUrl: string,
  label: string
): Promise<void> {
  // Browser Response fixtures have an empty URL; Tauri's native fetch always reports the effective URL.
  if (response.url !== "" && response.url !== expectedUrl) {
    await cancelResponseBody(response);
    throw new Error(`The ${label} request followed an unexpected redirect.`);
  }
}

async function cancelResponseBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // The validation error remains authoritative; cancellation is best-effort resource cleanup.
  }
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`The plugin ${label} response is not an object.`);
  }
  return value as Record<string, unknown>;
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`The plugin ${label} is missing or invalid.`);
  }
  return value;
}

function requiredPositiveInteger(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`The plugin ${label} is missing or invalid.`);
  }
  return value;
}

function requiredIsoDate(value: unknown, label: string): string {
  const text = requiredString(value, label);
  if (!Number.isFinite(Date.parse(text))) {
    throw new Error(`The plugin ${label} is not an ISO date.`);
  }
  return text;
}

function parseAssetDigest(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("The plugin release asset has no SHA-256 digest.");
  }
  const match = /^sha256:([0-9a-f]{64})$/.exec(value);
  if (!match) {
    throw new Error("The plugin release asset does not carry a valid SHA-256 digest.");
  }
  return match[1];
}

/**
 * How many bytes to allocate up front for a body that declares `declaredBytes`. Never more than the
 * limit or, when the release publishes its asset size, that size: a server's own header cannot make
 * ChemDraft reserve more than the package is known to be. Bytes beyond the allocation still arrive
 * (bounded by the limit) and then fail the checksum and size checks as before.
 */
export function preallocationBytes(declaredBytes: number, limit: number, publishedBytes?: number): number {
  const ceiling = publishedBytes === undefined ? limit : Math.min(limit, publishedBytes);
  return Math.min(declaredBytes, ceiling);
}

function parseContentLength(value: string | null): number | undefined {
  if (value === null) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

function messageOf(cause: unknown): string {
  return redactUrls(cause instanceof Error ? cause.message : String(cause));
}
