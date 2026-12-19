import { readFileSync } from "node:fs";
import type { PluginManifest } from "@chemdraft/plugin-api";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createZipFixture, tamperByte } from "../testSupport/zipFixture";
import { MemoryStorage } from "../testSupport/memoryStorage";
import type { InstalledPluginCatalogEntry } from "./installPluginPackage";
import { createPluginUpdateChecker } from "./pluginUpdateAutoCheck";
import { DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS, sha256Hex } from "./pluginPackageArchive";
import { strictSessionFlushRefusal } from "../documentSession";
import { LARGE_PLUGIN_PACKAGE_BYTES } from "./pickPluginPackage";
import {
  checkForPluginUpdates,
  GITHUB_RELEASE_ASSET_HOST,
  GITHUB_RELEASE_ASSET_PATH_PREFIX,
  isNetworkDownloadFailure,
  installedPackageProvenance,
  isOfficialPluginExperimental,
  OFFICIAL_PLUGIN_CATALOG,
  parsePluginReleaseRequirements,
  prepareOfficialPluginInstall,
  preallocationBytes,
  preparePluginUpdate,
  redactUrl,
  redactUrls,
  type PluginUpdateOffer
} from "./pluginUpdates";

const PLUGIN_ID = "org.chemdraft.nmr.predictor";
const API_URL = "https://api.github.com/repos/jgassens/ChemDraft-NMR-Plugin/releases/latest";
const RELEASES_LIST_URL = "https://api.github.com/repos/jgassens/ChemDraft-NMR-Plugin/releases?per_page=20";

function manifest(version: string, id = PLUGIN_ID): PluginManifest {
  return {
    id,
    name: "NMR Shift Predictor",
    version,
    apiVersion: "^0.1.0",
    entry: "entry.js",
    permissions: [],
    contributes: {
      commands: [],
      menus: [],
      panels: [],
      toolbarButtons: [],
      toolsets: [],
      inspectors: [],
      templates: [],
      importers: [],
      exporters: [],
      analyzers: [],
      transformers: [],
      recognizers: []
    }
  };
}

function installedEntry(version: string, id = PLUGIN_ID): InstalledPluginCatalogEntry {
  return {
    record: {
      id,
      version,
      name: "NMR Shift Predictor",
      stagedPath: `installed-plugins/${id}`,
      sourceChecksum: "a".repeat(64),
      installedAt: "2026-07-24T12:00:00.000Z"
    },
    manifest: manifest(version, id),
    descriptor: undefined
  };
}

async function pluginPackage(version: string, id = PLUGIN_ID): Promise<Uint8Array> {
  return createZipFixture([
    {
      path: "manifest.json",
      content: JSON.stringify({
        ...manifest(version, id),
        chemdraftPackage: {
          sdk: "@chemdraft/plugin-api",
          sdkVersion: "0.1.0",
          sourceCommit: "eed188881f5c74e3e44683bd6f5ce60e18d5f559",
          sourceTree: "clean",
          licenseFile: "LICENSE",
          packagedAt: "2026-07-25T12:00:00.000Z"
        }
      })
    },
    { path: "entry.js", content: "export const ready = true;" },
    { path: "LICENSE", content: "MIT code; bundled database separately licensed." }
  ]);
}

async function releaseDocument(
  version: string,
  zip: Uint8Array,
  overrides: Record<string, unknown> = {}
): Promise<Record<string, unknown>> {
  const packageName = `nmr-predictor-${version}.zip`;
  const packageUrl =
    `https://github.com/jgassens/ChemDraft-NMR-Plugin/releases/download/v${version}/${packageName}`;
  return {
    tag_name: `v${version}`,
    html_url: `https://github.com/jgassens/ChemDraft-NMR-Plugin/releases/tag/v${version}`,
    published_at: "2026-07-25T13:44:21Z",
    draft: false,
    prerelease: false,
    assets: [
      {
        name: packageName,
        browser_download_url: packageUrl,
        size: zip.byteLength,
        digest: `sha256:${await sha256Hex(zip)}`
      },
      {
        name: `${packageName}.sha256`,
        browser_download_url: `${packageUrl}.sha256`,
        size: 90,
        digest: `sha256:${"b".repeat(64)}`
      }
    ],
    ...overrides
  };
}

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json" }
  });
}

describe("host-managed plugin update catalog", () => {
  it("offers NMR 0.4.0 to an older installation", async () => {
    const zip = await pluginPackage("0.4.0");
    const release = await releaseDocument("0.4.0", zip, { body: "ChemDraft-Plugin-API: ^0.1.25" });
    const results = await checkForPluginUpdates([installedEntry("0.3.0")], {
      fetch: async () => jsonResponse(release)
    });
    expect(results[0]).toMatchObject({
      status: "available",
      offer: { version: "0.4.0", releaseUrl: "https://github.com/jgassens/ChemDraft-NMR-Plugin/releases/tag/v0.4.0" }
    });
  });

  it.each([
    "ChemDraft-Plugin-API: not-semver",
    "ChemDraft-Plugin-API: ^0.01.99",
    "ChemDraft-Plugin-API: ^0.1.99 trailing prose",
    "ChemDraft-Plugin-API: ^0.1.99\nChemDraft-Plugin-API: ^0.1.0",
    "ChemDraft-Plugin-API:\n^0.1.99",
    "ChemDraft-Plugin-API:^0.1.99",
    " ChemDraft-Plugin-API: ^0.1.99",
    "chemdraft-plugin-api: ^0.1.99",
    "Release notes: ChemDraft-Plugin-API: ^0.1.99"
  ])("treats malformed or ambiguous API markers as unknown: %s", async body => {
    expect(parsePluginReleaseRequirements(body).apiVersion).toBeUndefined();
    const zip = await pluginPackage("0.2.0");
    const results = await checkForPluginUpdates([installedEntry("0.1.0")], {
      fetch: async () => jsonResponse(await releaseDocument("0.2.0", zip, { body }))
    });
    expect(results[0]?.status).toBe("available");
  });

  it.each(["^0.1.25", "~0.1.25", "0.1.25", "0.1.25-rc.1+build.2"])(
    "reads exact release markers with CRLF and a valid range/version: %s", apiVersion => {
      expect(parsePluginReleaseRequirements(`Notes\r\nChemDraft-Plugin-API: ${apiVersion}\r\nChemDraft-Min-App: 1.2.0\r\n`))
        .toEqual({ apiVersion, minAppVersion: "1.2.0" });
    }
  );

  it("ignores a malformed minimum app version without losing the API requirement", async () => {
    const zip = await pluginPackage("0.2.0");
    const results = await checkForPluginUpdates([installedEntry("0.1.0")], {
      fetch: async (url) => jsonResponse(url === RELEASES_LIST_URL ? [] : await releaseDocument("0.2.0", zip, {
        body: "ChemDraft-Plugin-API: ^0.1.99\nChemDraft-Min-App: ^1.9.0"
      }))
    });
    expect(results[0]).toMatchObject({ status: "incompatible", message: "Needs a newer ChemDraft" });
  });

  const signedUrl = "https://release-assets.githubusercontent.com/github-production-release-asset/1/package?sig=secret-signature&jwt=secret-token#fragment";
  const rawFailure = `error sending request for url (${signedUrl})`;

  it.each(["zip", "sidecar", "zip redirect", "sidecar redirect"])("diagnoses a rejected %s fetch using the requested host", async (stage) => {
    const zip = await pluginPackage("0.1.0");
    const release = await releaseDocument("0.1.0", zip);
    const diagnosedMessage = `Couldn't reach ${stage.includes("redirect") ? GITHUB_RELEASE_ASSET_HOST : "github.com"}: the server's security certificate isn't trusted.`;
    const invoke = vi.fn(async () => ({
      category: "certificate_untrusted",
      message: diagnosedMessage,
      logDetail: `nested cause: ${signedUrl}`
    }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const fetch = vi.fn(async (url: string) => {
        if (url === API_URL) return jsonResponse(release);
        const targeted = stage.startsWith("sidecar") ? url.endsWith(".sha256") : url.endsWith(".zip");
        if (url === signedUrl || (targeted && !stage.includes("redirect"))) throw new Error(rawFailure);
        if (targeted) return new Response(null, { status: 302, headers: { location: signedUrl } });
        return new Response(zip.slice().buffer);
      });
      await expect(prepareOfficialPluginInstall(PLUGIN_ID, { fetch, invoke })).rejects.toThrow(diagnosedMessage);
      expect(invoke).toHaveBeenCalledWith("diagnose_download_host", { host: stage.includes("redirect") ? GITHUB_RELEASE_ASSET_HOST : "github.com" });
      expect(warn).toHaveBeenCalledWith(
        `Download transport failure for ${stage.includes("redirect") ? GITHUB_RELEASE_ASSET_HOST : "github.com"}: error sending request for url (https://release-assets.githubusercontent.com/github-production-release-asset/1/package)`
      );
      const logs = warn.mock.calls.flat().join(" ");
      for (const secret of ["?", "sig=", "jwt=", "secret-token", "secret-signature"]) expect(logs).not.toContain(secret);
    } finally { warn.mockRestore(); }
  });

  it("logs update-check transport failures without exposing the rejected error", async () => {
    const message = "Couldn't reach api.github.com: the name could not be found.";
    const invoke = vi.fn(async () => ({ category: "dns", message, logDetail: rawFailure }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const result = await checkForPluginUpdates([installedEntry("0.0.9")], {
        fetch: async () => { throw new Error(rawFailure); }, invoke
      });
      expect(result[0]).toMatchObject({ status: "unavailable" });
      expect(invoke).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("Plugin release metadata failure for api.github.com"));
      expect(warn.mock.calls.flat().join(" ")).not.toContain(rawFailure);
    } finally { warn.mockRestore(); }
  });

  it.each(["zip", "sidecar", "zip redirect", "sidecar redirect"])("explains an interrupted %s body and redacts its logged cause", async (stage) => {
    const zip = await pluginPackage("0.1.0");
    const release = await releaseDocument("0.1.0", zip);
    const host = stage.includes("redirect") ? GITHUB_RELEASE_ASSET_HOST : "github.com";
    const message = `Couldn't reach ${host}: the connection was interrupted during the download; try again.`;
    const invoke = vi.fn();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const fetch = async (url: string) => {
        if (url === API_URL) return jsonResponse(release);
        const targeted = stage.startsWith("sidecar") ? url.endsWith(".sha256") : url.endsWith(".zip");
        if (targeted && stage.includes("redirect")) {
          return new Response(null, { status: 302, headers: { location: signedUrl } });
        }
        if (targeted || url === signedUrl) {
          let reads = 0;
          return new Response(new ReadableStream<Uint8Array>({
            pull(controller) {
              if (reads++ === 0) controller.enqueue(new Uint8Array([1, 2]));
              // Even timeout/abort-looking text is a read failure unless our signal was aborted.
              else controller.error(new Error(`AbortError: timed out reading ${signedUrl})jwt=secret-token`));
            }
          }));
        }
        return new Response(zip.slice().buffer);
      };
      await expect(prepareOfficialPluginInstall(PLUGIN_ID, { fetch, invoke })).rejects.toThrow(message);
      expect(isNetworkDownloadFailure(message)).toBe(true);
      expect(invoke).not.toHaveBeenCalled();
      const logs = warn.mock.calls.flat().join(" ");
      expect(logs).toContain(`Download body failure for ${host}: AbortError: timed out reading https://`);
      expect(logs).not.toMatch(/\?|sig=|jwt=|secret-token|secret-signature|fragment/);
    } finally { warn.mockRestore(); }
  });

  it.each(["zip", "sidecar"])("preserves our timeout message while reading the %s body", async (stage) => {
    const zip = await pluginPackage("0.1.0");
    const release = await releaseDocument("0.1.0", zip);
    const invoke = vi.fn();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers();
    try {
      const pending = prepareOfficialPluginInstall(PLUGIN_ID, {
        invoke,
        fetch: async (url, init) => {
          if (url === API_URL) return jsonResponse(release);
          const targeted = stage === "sidecar" ? url.endsWith(".sha256") : url.endsWith(".zip");
          if (!targeted) return new Response(zip.slice().buffer);
          return new Response(new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new Uint8Array([1, 2]));
              init?.signal?.addEventListener("abort", () => controller.error(new Error(rawFailure)));
            }
          }));
        }
      });
      const expected = stage === "zip"
        ? "Downloading NMR Shift Predictor 0.1.0 stalled: no progress for 60 seconds."
        : "Downloading the NMR Shift Predictor 0.1.0 checksum timed out after 20 seconds.";
      const assertion = expect(pending).rejects.toThrow(expected);
      await vi.advanceTimersByTimeAsync(stage === "zip" ? 60_000 : 20_000);
      await assertion;
      expect(invoke).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); warn.mockRestore(); }
  });

  it.each([true, false])("uses a safe download fallback if diagnosis fails (reachable=%s)", async (reachable) => {
    const zip = await pluginPackage("0.1.0");
    const release = await releaseDocument("0.1.0", zip);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const invoke = vi.fn(async () => {
        if (!reachable) throw new Error(rawFailure);
        return { category: "reachable", message: null, logDetail: "" };
      });
      await expect(prepareOfficialPluginInstall(PLUGIN_ID, {
        fetch: async (url) => {
          if (url === API_URL) return jsonResponse(release);
          throw new Error(rawFailure);
        }, invoke
      })).rejects.toThrow(reachable
        ? "Couldn't reach github.com: the connection was dropped or interrupted; try again."
        : "Couldn't reach github.com: the connection failed.");
      expect(invoke).toHaveBeenCalledExactlyOnceWith("diagnose_download_host", { host: "github.com" });
      expect(warn.mock.calls.flat().join(" ")).not.toMatch(/\?|sig=|jwt=|secret-token/);
    } finally { warn.mockRestore(); }
  });

  it("preserves HTTP status errors without diagnosing a transport failure", async () => {
    const invoke = vi.fn();
    const result = await checkForPluginUpdates([installedEntry("0.0.9")], {
      fetch: async () => new Response(null, { status: 503, statusText: "Service Unavailable" }), invoke
    });
    expect(result[0]).toMatchObject({ status: "failed", message: "Checking NMR Shift Predictor releases failed with HTTP 503 Service Unavailable." });
    expect(invoke).not.toHaveBeenCalled();
  });

  it("keeps metadata timeouts quiet without running diagnosis", async () => {
    vi.useFakeTimers();
    const invoke = vi.fn();
    try {
      const pending = checkForPluginUpdates([installedEntry("0.0.9")], {
        fetch: async (_url, init) => new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error(rawFailure)));
        }), invoke
      });
      await vi.advanceTimersByTimeAsync(20_000);
      expect((await pending)[0]).toMatchObject({ status: "unavailable" });
      expect(invoke).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it("redacts credentials, queries and fragments from every URL in text", () => {
    expect(redactUrl("https://user:password@github.com/path?sig=secret#fragment")).toBe("https://github.com/path");
    expect(redactUrl("not a URL?sig=secret")).toBe("[redacted URL]");
    const clean = redactUrls(`outer (${signedUrl}); inner HTTP://user:password@github.com/path?jwt=secret-token`);
    expect(clean).toContain("https://release-assets.githubusercontent.com/github-production-release-asset/1/package");
    expect(clean).not.toMatch(/\?|sig=|jwt=|secret-token|password|fragment/);
  });

  it.each([
    "https://user:password@github.com/path?sig=secret'jwt=secret",
    'https://github.com/path?sig=secret"jwt=secret',
    "https://github.com/path?sig=secret`jwt=secret",
    "https://github.com/path?sig=secret,jwt=secret",
    "https://github.com/path?sig=secret)jwt=secret",
    "https://github.com/path?sig=%29%22%60secret%23jwt%3Dsecret",
    "HTTPS://github.com/path#secret)jwt=secret?sig=secret",
    "https://[invalid/path?sig=secret)jwt=secret",
    "https://[invalid/path#secret`jwt=secret",
    "https://[invalid]/path?sig=secret)jwt=secret"
  ])("redacts the entire sensitive suffix even with unusual delimiters: %s", (url) => {
    const expected = url.includes("[invalid") ? "[redacted URL]" : "https://github.com/path";
    expect(redactUrl(url)).toBe(expected);
    expect(redactUrls(`outer ${url} next`)).toBe(`outer ${expected} next`);
  });

  it.each([")", ".", ",", ")).,"])("preserves trailing URL punctuation: %s", (suffix) => {
    for (const query of ["", "?sig=secret"]) {
      expect(redactUrls(`request https://github.com/path${query}${suffix} client`))
        .toBe(`request https://github.com/path${suffix} client`);
    }
  });

  it("redacts query text on both sides of an internal closing parenthesis", () => {
    expect(redactUrls("request https://github.com/path?sig=ab)cd client"))
      .toBe("request https://github.com/path client");
  });

  it("compiles the complete official plugin catalog into the host", () => {
    expect(OFFICIAL_PLUGIN_CATALOG).toEqual([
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
    ]);
  });

  it("checks only allowlisted installed plugins and reports up-to-date without downloading", async () => {
    const zip = await pluginPackage("0.1.0");
    const fetch = vi.fn(async (url: string, _init?: RequestInit & { maxRedirections?: number }) => {
      expect(url).toBe(API_URL);
      return jsonResponse(await releaseDocument("0.1.0", zip));
    });

    const results = await checkForPluginUpdates(
      [installedEntry("0.1.0"), installedEntry("1.0.0", "org.example.untrusted")],
      { fetch }
    );

    expect(results).toEqual([
      {
        status: "upToDate",
        pluginId: PLUGIN_ID,
        installedVersion: "0.1.0",
        latestVersion: "0.1.0"
      },
      {
        status: "unsupported",
        pluginId: "org.example.untrusted",
        installedVersion: "1.0.0"
      }
    ]);
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ maxRedirections: 0 });
  });

  it("does not treat inherited object-property plugin ids as trusted catalog entries", async () => {
    const fetch = vi.fn();
    const results = await checkForPluginUpdates(
      ["constructor", "toString", "__proto__"].map((id) => installedEntry("1.0.0", id)),
      { fetch }
    );

    expect(results).toEqual(
      ["constructor", "toString", "__proto__"].map((pluginId) => ({
        status: "unsupported",
        pluginId,
        installedVersion: "1.0.0"
      }))
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("offers a strictly newer exact NMR release and fails closed on a foreign asset URL", async () => {
    const zip = await pluginPackage("0.1.0");
    const valid = await checkForPluginUpdates([installedEntry("0.0.9")], {
      fetch: async () => jsonResponse(await releaseDocument("0.1.0", zip))
    });
    expect(valid[0]).toMatchObject({
      status: "available",
      latestVersion: "0.1.0",
      offer: {
        pluginId: PLUGIN_ID,
        installedVersion: "0.0.9",
        sourceChecksum: await sha256Hex(zip)
      }
    });

    const release = await releaseDocument("0.1.0", zip);
    const assets = release.assets as Record<string, unknown>[];
    assets[0] = { ...assets[0], browser_download_url: "https://example.com/nmr-predictor-0.1.0.zip" };
    const refused = await checkForPluginUpdates([installedEntry("0.0.9")], {
      fetch: async () => jsonResponse(release)
    });
    expect(refused[0]).toMatchObject({ status: "failed" });
    expect(refused[0]?.status === "failed" ? refused[0].message : "").toMatch(/trusted.*release path/i);
  });

  it.each([
    {
      body: "ChemDraft-Plugin-API: ^0.1.99\nChemDraft-Min-App: 1.9.0",
      message: "Needs ChemDraft 1.9.0 or later"
    },
    {
      body: "ChemDraft-Plugin-API: ^0.1.99",
      message: "Needs a newer ChemDraft"
    }
  ])("withholds an incompatible update before download: $message", async ({ body, message }) => {
    const zip = await pluginPackage("0.2.0");
    const release = await releaseDocument("0.2.0", zip, { body });
    const fetch = vi.fn(async (url: string) => jsonResponse(url === RELEASES_LIST_URL ? [] : release));
    const entry = installedEntry("0.1.0");
    const before = structuredClone(entry);

    const results = await checkForPluginUpdates([entry], { fetch });

    expect.soft(results[0]?.status).not.toBe("available");
    expect.soft(results[0]).not.toHaveProperty("offer");
    expect.soft(results[0]).toMatchObject({ pluginId: PLUGIN_ID, message });
    // Check for a compatible fallback, without requesting any archive or checksum.
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([API_URL, RELEASES_LIST_URL]);
    expect(entry).toEqual(before);
  });

  it.each([
    { label: "without compatibility markers", body: "Release notes for this older plugin." },
    { label: "with a compatible API marker", body: "ChemDraft-Plugin-API: ^0.1.0\nChemDraft-Min-App: 1.2.0" }
  ])("preserves the existing update offer $label", async ({ body }) => {
    const zip = await pluginPackage("0.2.0");
    const release = await releaseDocument("0.2.0", zip, { body });
    const fetch = vi.fn(async (_url: string) => jsonResponse(release));

    const results = await checkForPluginUpdates([installedEntry("0.1.0")], { fetch });

    expect(results[0]).toMatchObject({
      status: "available",
      pluginId: PLUGIN_ID,
      installedVersion: "0.1.0",
      latestVersion: "0.2.0",
      offer: {
        pluginId: PLUGIN_ID,
        version: "0.2.0",
        installedVersion: "0.1.0",
        sourceChecksum: await sha256Hex(zip),
        packageName: "nmr-predictor-0.2.0.zip"
      }
    });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([API_URL]);
  });

  it("does not announce an incompatible release during the automatic check", async () => {
    const zip = await pluginPackage("0.2.0");
    const release = await releaseDocument("0.2.0", zip, {
      body: "ChemDraft-Plugin-API: ^0.1.99\nChemDraft-Min-App: 1.9.0"
    });
    const fetch = vi.fn(async (url: string) => jsonResponse(url === RELEASES_LIST_URL ? [] : release));
    const setStatus = vi.fn();
    const checker = createPluginUpdateChecker({
      storage: new MemoryStorage(),
      check: (installed) => checkForPluginUpdates(installed, { fetch }),
      onResults: vi.fn(),
      setStatus
    });

    await checker.automatic({
      isDesktop: true, enabled: true, catalogReady: true, installed: [installedEntry("0.1.0")]
    });

    expect(setStatus).not.toHaveBeenCalled();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([API_URL, RELEASES_LIST_URL]);
  });

  it("accepts stable build metadata but does not offer prerelease tags", async () => {
    const stableZip = await pluginPackage("0.1.0+mac-arm64");
    const stable = await checkForPluginUpdates([installedEntry("0.0.9")], {
      fetch: async () => jsonResponse(await releaseDocument("0.1.0+mac-arm64", stableZip))
    });
    expect(stable[0]).toMatchObject({ status: "available", latestVersion: "0.1.0+mac-arm64" });

    const prereleaseZip = await pluginPackage("0.1.0-rc.1");
    const prerelease = await checkForPluginUpdates([installedEntry("0.0.9")], {
      fetch: async () => jsonResponse(await releaseDocument("0.1.0-rc.1", prereleaseZip))
    });
    expect(prerelease[0]).toMatchObject({ status: "failed" });
    expect(prerelease[0]?.status === "failed" ? prerelease[0].message : "").toMatch(/prerelease/i);
  });

  it("downloads, checksum-verifies, and inspects an offer without installing it", async () => {
    const zip = await pluginPackage("0.1.0");
    const checked = await checkForPluginUpdates([installedEntry("0.0.9")], {
      fetch: async () => jsonResponse(await releaseDocument("0.1.0", zip))
    });
    const offer = checked[0]?.status === "available" ? checked[0].offer : undefined;
    expect(offer).toBeDefined();

    const assetUrl =
      "https://release-assets.githubusercontent.com/github-production-release-asset/1/asset" +
      "?response-content-disposition=nmr-predictor-0.1.0.zip";
    const sidecarUrl = `${offer!.packageUrl}.sha256`;
    const fetch = vi.fn(async (url: string, _init?: RequestInit & { maxRedirections?: number }) => {
      if (url === offer!.packageUrl) {
        return new Response(null, { status: 302, headers: { location: assetUrl } });
      }
      if (url === sidecarUrl) {
        return new Response(`${offer!.sourceChecksum}  ${offer!.packageName}\n`, { status: 200 });
      }
      expect(url).toBe(assetUrl);
      return new Response(zip.slice().buffer, {
        status: 200,
        headers: { "content-length": String(zip.byteLength) }
      });
    });
    const prepared = await preparePluginUpdate(offer!, {
      fetch
    });

    expect(prepared.inspection.manifest).toMatchObject({ id: PLUGIN_ID, version: "0.1.0" });
    expect(prepared.inspection.sourceChecksum).toBe(offer!.sourceChecksum);
    expect(prepared.checksumVerified).toBe(true);
    expect(installedPackageProvenance(prepared.inspection)).toEqual({
      source: "catalog", repository: "jgassens/ChemDraft-NMR-Plugin", checksumVerified: true
    });
    // Package request, its validated redirect, then the published sidecar.
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch.mock.calls.map((call) => call[0])).toContain(sidecarUrl);
    expect(fetch.mock.calls.every((call) => call[1]?.maxRedirections === 0)).toBe(true);
  });

  it("prepares an official catalog install through the same verified release path", async () => {
    const zip = await pluginPackage("0.1.0");
    const release = await releaseDocument("0.1.0", zip);
    const checksum = await sha256Hex(zip);
    const fetch = vi.fn(async (url: string) => {
      if (url === API_URL) return jsonResponse(release);
      if (url.endsWith(".sha256")) {
        return new Response(`${checksum}  nmr-predictor-0.1.0.zip\n`, { status: 200 });
      }
      return new Response(zip.slice().buffer, { status: 200 });
    });

    const prepared = await prepareOfficialPluginInstall(PLUGIN_ID, { fetch });

    expect(prepared).toMatchObject({
      pluginId: PLUGIN_ID,
      checksumVerified: true,
      inspection: { manifest: { id: PLUGIN_ID, version: "0.1.0" } }
    });
    expect(installedPackageProvenance(prepared.inspection)).toEqual({
      source: "catalog", repository: "jgassens/ChemDraft-NMR-Plugin", checksumVerified: true
    });
    expect(installedPackageProvenance({ ...prepared.inspection })).toEqual({ source: "sideload" });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("prepares the newest marked compatible release when latest requires a newer ChemDraft", async () => {
    const zip = await pluginPackage("0.2.0");
    const latestZip = await pluginPackage("0.4.0");
    const body = "ChemDraft-Plugin-API: ^0.1.0";
    const latest = await releaseDocument("0.4.0", latestZip, {
      body: "ChemDraft-Plugin-API: ^0.1.99\nChemDraft-Min-App: 1.9.0"
    });
    const compatible = await releaseDocument("0.2.0", zip, { body });
    const releases = [
      latest,
      await releaseDocument("0.6.0", zip, { body, draft: true }),
      await releaseDocument("0.5.0-rc.1", zip, { body, prerelease: true }),
      await releaseDocument("0.3.0", zip), // Unknown loses to a marked compatible release.
      await releaseDocument("0.1.0", zip, { body }),
      compatible // Deliberately unsorted: choose the newest compatible version.
    ];
    const packageUrl = "https://github.com/jgassens/ChemDraft-NMR-Plugin/releases/download/v0.2.0/nmr-predictor-0.2.0.zip";
    const latestPackageUrl = "https://github.com/jgassens/ChemDraft-NMR-Plugin/releases/download/v0.4.0/nmr-predictor-0.4.0.zip";
    const fetch = vi.fn(async (url: string) => {
      if (url === API_URL) return jsonResponse(latest);
      if (url === RELEASES_LIST_URL) return jsonResponse(releases);
      if (url === `${packageUrl}.sha256`) return new Response(`${await sha256Hex(zip)}  nmr-predictor-0.2.0.zip\n`);
      if (url === packageUrl) return new Response(zip.slice().buffer);
      // Serve valid latest assets too, so ignoring compatibility fails on the chosen version.
      if (url === `${latestPackageUrl}.sha256`) return new Response(`${await sha256Hex(latestZip)}  nmr-predictor-0.4.0.zip\n`);
      if (url === latestPackageUrl) return new Response(latestZip.slice().buffer);
      throw new Error(`Unexpected request: ${url}`);
    });

    const prepared = await prepareOfficialPluginInstall(PLUGIN_ID, { fetch });

    expect.soft(prepared).toMatchObject({
      sourcePath: packageUrl,
      selectionMessage: "Selected version 0.2.0, the newest release compatible with this ChemDraft. The latest release is not compatible with this ChemDraft version.",
      checksumVerified: true,
      inspection: { manifest: { id: PLUGIN_ID, version: "0.2.0" } }
    });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      API_URL, RELEASES_LIST_URL, packageUrl, `${packageUrl}.sha256`
    ]);
  });

  it("refuses a fresh install without downloading when no compatible release exists", async () => {
    const zip = await pluginPackage("0.4.0");
    const body = "ChemDraft-Plugin-API: ^0.1.99\nChemDraft-Min-App: 1.9.0";
    const latest = await releaseDocument("0.4.0", zip, { body });
    const releases = [
      latest,
      await releaseDocument("0.3.0", zip, { body }),
      await releaseDocument("0.5.0", zip, { body: "ChemDraft-Plugin-API: ^0.1.0", draft: true }),
      await releaseDocument("0.5.0-rc.1", zip, { body: "ChemDraft-Plugin-API: ^0.1.0", prerelease: true })
    ];
    const fetch = vi.fn(async (url: string) => {
      if (url === API_URL) return jsonResponse(latest);
      if (url === RELEASES_LIST_URL) return jsonResponse(releases);
      if (url.endsWith(".sha256")) return new Response(`${await sha256Hex(zip)}  nmr-predictor-0.4.0.zip\n`);
      return new Response(zip.slice().buffer);
    });

    const failure = await prepareOfficialPluginInstall(PLUGIN_ID, { fetch }).then(
      () => undefined,
      (cause: unknown) => cause
    );
    expect.soft(failure).toBeInstanceOf(Error);
    expect.soft(failure instanceof Error ? failure.message : "").toBe("Needs ChemDraft 1.9.0 or later");
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([API_URL, RELEASES_LIST_URL]);
  });

  it("uses the newest unknown release only when there is no marked compatible release and explains why", async () => {
    const zip = await pluginPackage("0.3.0");
    const latest = await releaseDocument("0.4.0", zip, { body: "ChemDraft-Plugin-API: ^0.1.99" });
    const packageUrl = "https://github.com/jgassens/ChemDraft-NMR-Plugin/releases/download/v0.3.0/nmr-predictor-0.3.0.zip";
    const fetch = vi.fn(async (url: string) => {
      if (url === API_URL) return jsonResponse(latest);
      if (url === RELEASES_LIST_URL) return jsonResponse([
        await releaseDocument("0.1.0", zip), latest, await releaseDocument("0.3.0", zip)
      ]);
      if (url === packageUrl) return new Response(zip.slice().buffer);
      if (url === `${packageUrl}.sha256`) return new Response(`${await sha256Hex(zip)}  nmr-predictor-0.3.0.zip\n`);
      throw new Error(`Unexpected request: ${url}`);
    });
    const prepared = await prepareOfficialPluginInstall(PLUGIN_ID, { fetch });
    expect(prepared).toMatchObject({
      sourcePath: packageUrl,
      selectionMessage: "Selected version 0.3.0 with unknown API compatibility because no marked compatible release was found. The package must still pass the install-time compatibility check.",
      inspection: { manifest: { version: "0.3.0" } }
    });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([API_URL, RELEASES_LIST_URL, packageUrl, `${packageUrl}.sha256`]);
  });

  it.each(["org.chemdraft.opsin.nameToStructure", "org.chemdraft.ocsr.molscribe"])(
    "reports an official catalog entry with no release explicitly (%s)",
    async (pluginId) => {
      await expect(
        prepareOfficialPluginInstall(pluginId, {
          fetch: async () => new Response(null, { status: 404, statusText: "Not Found" })
        })
      ).rejects.toThrow("No release published yet");
    }
  );

  it("keeps the trusted redirect host in step with the capability scope", async () => {
    // The module refuses a redirect that misses these strings, and the capability scope refuses the
    // follow-up request that misses them. If GitHub moves the host again, both must move together
    // or every update dies with a misleading "did not target GitHub's trusted release-asset host".
    const capability = JSON.parse(
      readFileSync(new URL("../../src-tauri/capabilities/plugin-updates.json", import.meta.url), "utf8")
    ) as { permissions: Array<{ identifier: string; allow?: Array<{ url: string }> }> };
    const allowed = capability.permissions
      .filter((permission) => permission.identifier === "http:default")
      .flatMap((permission) => permission.allow ?? [])
      .map((entry) => entry.url);

    expect(allowed).toContain(
      `https://${GITHUB_RELEASE_ASSET_HOST}${GITHUB_RELEASE_ASSET_PATH_PREFIX}*`
    );

    // Match real URLs against the real patterns. The previous version of this test asserted only
    // that the `.zip` pattern existed, which is why a missing `.zip.sha256` entry shipped: Tauri
    // compiles these with URLPattern, whose pathname match is exact, so `…zip` does not cover
    // `…zip.sha256` and every update died after downloading the package.
    const isAllowed = (url: string) =>
      allowed.some((pattern) => new URLPattern(pattern).test(url));

    const nmr040 = "https://github.com/jgassens/ChemDraft-NMR-Plugin/releases/download/v0.4.0/nmr-predictor-0.4.0.zip";
    expect(allowed).toContain(nmr040);
    expect(allowed).toContain(`${nmr040}.sha256`);
    expect(isAllowed(nmr040)).toBe(true);
    expect(isAllowed(`${nmr040}.sha256`)).toBe(true);

    for (const entry of OFFICIAL_PLUGIN_CATALOG) {
      const apiUrl = `https://api.github.com/repos/${entry.repository}/releases/latest`;
      const releasesListUrl = `https://api.github.com/repos/${entry.repository}/releases?per_page=20`;
      const packageUrl =
        `https://github.com/${entry.repository}/releases/download/v0.1.0/` +
        `${entry.assetStem}-0.1.0.zip`;
      expect(isAllowed(apiUrl), `${entry.pluginId} release API`).toBe(true);
      expect.soft(allowed, `${entry.pluginId} exact release-list scope`).toContain(releasesListUrl);
      expect.soft(isAllowed(releasesListUrl), `${entry.pluginId} release-list API`).toBe(true);
      expect.soft(isAllowed(`https://api.github.com/repos/${entry.repository}/issues`)).toBe(false);
      expect.soft(isAllowed(`https://api.github.com/repos/${entry.repository}/releases?per_page=100`)).toBe(false);
      expect(isAllowed(packageUrl), `${entry.pluginId} package`).toBe(true);
      expect(isAllowed(`${packageUrl}.sha256`), `${entry.pluginId} checksum`).toBe(true);
    }
    expect(
      isAllowed(`https://${GITHUB_RELEASE_ASSET_HOST}${GITHUB_RELEASE_ASSET_PATH_PREFIX}1/asset?x=1`)
    ).toBe(true);

    // And nothing outside the catalog is reachable.
    expect(isAllowed("https://example.com/nmr-predictor-0.1.0.zip")).toBe(false);
    expect(
      isAllowed("https://github.com/attacker/ChemDraft-NMR-Plugin/releases/download/v1/nmr-predictor-1.zip")
    ).toBe(false);
  });

  it("requires the published sidecar to agree with the release asset digest", async () => {
    const zip = await pluginPackage("0.1.0");
    const checked = await checkForPluginUpdates([installedEntry("0.0.9")], {
      fetch: async () => jsonResponse(await releaseDocument("0.1.0", zip))
    });
    const offer = checked[0]?.status === "available" ? checked[0].offer : undefined;
    const serve = (sidecarBody: string) => async (url: string) =>
      url.endsWith(".sha256")
        ? new Response(sidecarBody, { status: 200 })
        : new Response(zip.slice().buffer, { status: 200 });

    await expect(
      preparePluginUpdate(offer!, { fetch: serve(`${"c".repeat(64)}  nmr-predictor-0.1.0.zip\n`) })
    ).rejects.toThrow(/checksum does not match/i);

    await expect(
      preparePluginUpdate(offer!, { fetch: serve("not a shasum file") })
    ).rejects.toThrow(/not in shasum format/i);

    // Windows publishers emit uppercase digests; the archive still verifies.
    const upper = await preparePluginUpdate(offer!, {
      fetch: serve(`${offer!.sourceChecksum.toUpperCase()} *nmr-predictor-0.1.0.zip\r\n`)
    });
    expect(upper.checksumVerified).toBe(true);

    // An oversized sidecar is refused while streaming, not after buffering.
    await expect(
      preparePluginUpdate(offer!, { fetch: serve("a".repeat(8192)) })
    ).rejects.toThrow(/limit/i);
  });

  it("refuses corrupted bytes and a package whose manifest id does not match the trusted offer", async () => {
    const zip = await pluginPackage("0.1.0");
    const checksum = await sha256Hex(zip);
    const offer: PluginUpdateOffer = {
      pluginId: PLUGIN_ID,
      pluginName: "NMR Shift Predictor",
      installedVersion: "0.0.9",
      version: "0.1.0",
      releaseUrl: "https://github.com/jgassens/ChemDraft-NMR-Plugin/releases/tag/v0.1.0",
      packageUrl:
        "https://github.com/jgassens/ChemDraft-NMR-Plugin/releases/download/v0.1.0/nmr-predictor-0.1.0.zip",
      packageName: "nmr-predictor-0.1.0.zip",
      sourceChecksum: checksum,
      compressedBytes: zip.byteLength,
      publishedAt: "2026-07-25T13:44:21Z"
    };

    // A sidecar that matches the offer, but tampered archive bytes: the archive must still fail.
    await expect(
      preparePluginUpdate(offer, {
        fetch: async (url) =>
          url.endsWith(".sha256")
            ? new Response(`${checksum}  ${offer.packageName}\n`, { status: 200 })
            : new Response(tamperByte(zip, 45).slice().buffer, { status: 200 })
      })
    ).rejects.toThrow(/checksum/i);

    const wrongPlugin = await pluginPackage("0.1.0", "org.example.impostor");
    const wrongChecksum = await sha256Hex(wrongPlugin);
    const wrongOffer = { ...offer, sourceChecksum: wrongChecksum };
    await expect(
      preparePluginUpdate(wrongOffer, {
        fetch: async (url) =>
          url.endsWith(".sha256")
            ? new Response(`${wrongChecksum}  ${offer.packageName}\n`, { status: 200 })
            : new Response(wrongPlugin.slice().buffer, { status: 200 })
      })
    ).rejects.toThrow(/declares plugin id/i);
  });

  it("refuses redirects outside GitHub's release-asset host and bounds a body with no Content-Length", async () => {
    const zip = await pluginPackage("0.1.0");
    const checked = await checkForPluginUpdates([installedEntry("0.0.9")], {
      fetch: async () => jsonResponse(await releaseDocument("0.1.0", zip))
    });
    const offer = checked[0]?.status === "available" ? checked[0].offer : undefined;
    expect(offer).toBeDefined();

    const cancel = vi.fn();
    await expect(
      preparePluginUpdate(offer!, {
        fetch: async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              cancel
            }),
            {
              status: 302,
              headers: { location: "https://example.com/foreign.zip" }
            }
          )
      })
    ).rejects.toThrow(/trusted release-asset host/i);
    expect(cancel).toHaveBeenCalledOnce();

    // Small injected limit: never allocate default-limit-sized buffers in a test.
    const limits = { ...DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS, maxCompressedBytes: 64 };
    const tooLarge = new Uint8Array(limits.maxCompressedBytes + 1);
    await expect(
      preparePluginUpdate(offer!, {
        limits,
        fetch: async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(tooLarge);
                controller.close();
              }
            }),
            { status: 200 }
          )
      })
    ).rejects.toThrow(/exceeded.*64-byte limit/i);
  });
});

describe("package size limits on the update path (small injected limits)", () => {
  async function offerFor(zip: Uint8Array, limits = DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS): Promise<PluginUpdateOffer> {
    const checked = await checkForPluginUpdates([installedEntry("0.0.9")], {
      limits,
      fetch: async () => jsonResponse(await releaseDocument("0.1.0", zip))
    });
    if (checked[0]?.status !== "available") throw new Error(`no offer: ${JSON.stringify(checked[0])}`);
    return checked[0].offer;
  }

  function serve(zip: Uint8Array, headers: Record<string, string> = {}) {
    return async (url: string) => {
      if (url.endsWith(".sha256")) return new Response(`${await sha256Hex(zip)}  nmr-predictor-0.1.0.zip\n`);
      return new Response(zip.slice().buffer, { status: 200, headers });
    };
  }

  it("accepts a package exactly at the compressed limit and refuses one byte more", async () => {
    const zip = await pluginPackage("0.1.0");
    const offer = await offerFor(zip);
    const atLimit = { ...DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS, maxCompressedBytes: zip.byteLength };
    const pastLimit = { ...DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS, maxCompressedBytes: zip.byteLength - 1 };

    for (const headers of [{}, { "content-length": String(zip.byteLength) }] as Array<Record<string, string>>) {
      const prepared = await preparePluginUpdate(offer, { limits: atLimit, fetch: serve(zip, headers) });
      expect(prepared.inspection.sourceChecksum).toBe(offer.sourceChecksum);
    }
    await expect(preparePluginUpdate(offer, { limits: pastLimit, fetch: serve(zip) }))
      .rejects.toThrow(/exceeded ChemDraft's \d+-byte limit while downloading/);
    await expect(
      preparePluginUpdate(offer, { limits: pastLimit, fetch: serve(zip, { "content-length": String(zip.byteLength) }) })
    ).rejects.toThrow(/declares \d+ bytes, exceeding ChemDraft's \d+-byte limit/);
  });

  it("still enforces the limit when the server sends more than its Content-Length", async () => {
    const zip = await pluginPackage("0.1.0");
    const offer = await offerFor(zip);
    const understated = { "content-length": "10" };
    // Within the limit, the extra bytes are kept and the package still verifies.
    const prepared = await preparePluginUpdate(offer, { fetch: serve(zip, understated) });
    expect(prepared.inspection.manifest.version).toBe("0.1.0");
    // Past the limit, the read stops at the limit regardless of the declared length.
    const limits = { ...DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS, maxCompressedBytes: zip.byteLength - 1 };
    await expect(preparePluginUpdate(offer, { limits, fetch: serve(zip, understated) }))
      .rejects.toThrow(/exceeded.*limit while downloading/);
  });

  it("refuses a release whose published size is over the limit, and accepts exactly the limit", async () => {
    const zip = await pluginPackage("0.1.0");
    const release = await releaseDocument("0.1.0", zip);
    const check = (maxCompressedBytes: number) => checkForPluginUpdates([installedEntry("0.0.9")], {
      limits: { ...DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS, maxCompressedBytes },
      fetch: async () => jsonResponse(release)
    });
    expect((await check(zip.byteLength))[0]?.status).toBe("available");
    const refused = (await check(zip.byteLength - 1))[0];
    expect(refused?.status).toBe("failed");
    expect(refused?.status === "failed" ? refused.message : "").toMatch(/compressed bytes, exceeding ChemDraft's/);
  });

  it("only tightens the injected limits: a looser value never raises a default", async () => {
    const d = DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS;
    const loose = {
      maxCompressedBytes: d.maxCompressedBytes * 2,
      maxEntryCount: d.maxEntryCount * 2,
      maxEntryUncompressedBytes: d.maxEntryUncompressedBytes * 2,
      maxTotalUncompressedBytes: d.maxTotalUncompressedBytes * 2,
      maxCompressionRatio: d.maxCompressionRatio * 5_000
    };
    // A published size above the default cap is still refused when the caller offers a bigger cap.
    const zip = await pluginPackage("0.1.0");
    const release = await releaseDocument("0.1.0", zip);
    (release.assets as Array<Record<string, unknown>>)[0]!.size = d.maxCompressedBytes + 1;
    const checked = await checkForPluginUpdates([installedEntry("0.0.9")], {
      limits: loose,
      fetch: async () => jsonResponse(release)
    });
    expect(checked[0]?.status).toBe("failed");
    expect(checked[0]?.status === "failed" ? checked[0].message : "").toMatch(/compressed bytes, exceeding ChemDraft's/);

    // A compression ratio above the default 200:1 is still refused when the caller offers more.
    const bomb = await createZipFixture([
      {
        path: "manifest.json",
        content: JSON.stringify({ ...manifest("0.1.0"), chemdraftPackage: {
          sdk: "@chemdraft/plugin-api", sdkVersion: "0.1.0", sourceCommit: "a".repeat(40),
          sourceTree: "clean", licenseFile: "LICENSE", packagedAt: "2026-07-25T12:00:00.000Z"
        } })
      },
      { path: "pad.txt", content: "A".repeat(500_000), deflate: true }
    ]);
    const offer = await offerFor(bomb, loose);
    await expect(preparePluginUpdate(offer, { limits: loose, fetch: serve(bomb) })).rejects.toThrow(/compression ratio/);
  });

  it("caps the body preallocation at the published asset size as well as the limit", () => {
    const limit = 200 * 1024 * 1024;
    expect(preallocationBytes(1_000, limit, 5_000)).toBe(1_000);
    expect(preallocationBytes(limit, limit, 5_000)).toBe(5_000);
    expect(preallocationBytes(limit, limit, undefined)).toBe(limit);
    expect(preallocationBytes(10_000, 4_000, 9_000)).toBe(4_000);
    expect(preallocationBytes(0, limit, 5_000)).toBe(0);
  });

  it("refuses a body one byte longer than the published size, however it is declared, and accepts exactly the published size", async () => {
    const zip = await pluginPackage("0.1.0");
    const offer = await offerFor(zip);
    const sidecar = async () => new Response(`${await sha256Hex(zip)}  nmr-predictor-0.1.0.zip\n`);
    const longer = new Uint8Array(zip.byteLength + 1);
    longer.set(zip);
    const refusal = `is larger than its release published: more than ${zip.byteLength} bytes arrived, ` +
      `but the release lists ${zip.byteLength} bytes (ChemDraft's limit is ${DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS.maxCompressedBytes} bytes).`;
    for (const headers of [{}, { "content-length": String(longer.byteLength) }] as Array<Record<string, string>>) {
      await expect(preparePluginUpdate(offer, {
        fetch: async (url: string) => url.endsWith(".sha256")
          ? sidecar()
          : new Response(longer.slice().buffer, { status: 200, headers })
      })).rejects.toThrow(refusal);
    }
    // Exactly the published size passes every download gate, with or without a Content-Length.
    for (const headers of [{}, { "content-length": String(zip.byteLength) }] as Array<Record<string, string>>) {
      const prepared = await preparePluginUpdate(offer, {
        fetch: async (url: string) => url.endsWith(".sha256")
          ? sidecar()
          : new Response(zip.slice().buffer, { status: 200, headers })
      });
      expect(prepared.checksumVerified).toBe(true);
    }
  });

  it("returns exactly what arrived when the body is shorter than its Content-Length", async () => {
    const zip = await pluginPackage("0.1.0");
    const offer = await offerFor(zip);
    const short = zip.subarray(0, zip.byteLength - 10);
    const seen: number[] = [];
    await expect(preparePluginUpdate(offer, {
      fetch: async (url: string) => {
        if (url.endsWith(".sha256")) return new Response(`${await sha256Hex(zip)}  nmr-predictor-0.1.0.zip\n`);
        seen.push(short.byteLength);
        return new Response(short.slice().buffer, { status: 200, headers: { "content-length": String(zip.byteLength) } });
      }
    })).rejects.toThrow(/does not match its \.sha256 checksum.*got [0-9a-f]{64}/);
    expect(seen).toEqual([zip.byteLength - 10]);
    // The digest in the message is that of the short body, not of a zero-padded buffer.
    await expect(preparePluginUpdate(offer, {
      fetch: async (url: string) => url.endsWith(".sha256")
        ? new Response(`${await sha256Hex(short)}  nmr-predictor-0.1.0.zip\n`)
        : new Response(short.slice().buffer, { status: 200, headers: { "content-length": String(zip.byteLength) } })
    })).rejects.toThrow(/does not match the digest recorded for the release asset/);
  });

  it("applies the per-entry, total, entry-count and ratio limits to a downloaded package", async () => {
    const zip = await pluginPackage("0.1.0");
    const offer = await offerFor(zip);
    const base = DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS;
    for (const [limits, message] of [
      [{ ...base, maxEntryUncompressedBytes: 8 }, /per-entry limit/],
      [{ ...base, maxTotalUncompressedBytes: 8 }, /total limit/],
      [{ ...base, maxEntryCount: 2 }, /3 archive entries/],
      [{ ...base, maxCompressionRatio: 0.5 }, /compression ratio/]
    ] as const) {
      await expect(preparePluginUpdate(offer, { limits, fetch: serve(zip) })).rejects.toThrow(message);
    }
  });
});

describe("releasing the downloaded package's buffers", () => {
  const hasTransfer = typeof (ArrayBuffer.prototype as { transfer?: unknown }).transfer === "function";
  const originalTransfer = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, "transfer");

  afterEach(() => {
    if (originalTransfer) Object.defineProperty(ArrayBuffer.prototype, "transfer", originalTransfer);
    else delete (ArrayBuffer.prototype as { transfer?: unknown }).transfer;
    vi.restoreAllMocks();
  });

  /** Sizes (in bytes, before they were emptied) of every ArrayBuffer emptied from here on. */
  function recordReleases(): number[] {
    const sizes: number[] = [];
    const proto = ArrayBuffer.prototype as unknown as { transfer: (this: ArrayBuffer, length?: number) => ArrayBuffer };
    const real = proto.transfer;
    vi.spyOn(proto, "transfer").mockImplementation(function (this: ArrayBuffer, length?: number) {
      sizes.push(this.byteLength);
      return real.call(this, length);
    });
    return sizes;
  }

  async function offerFor(zip: Uint8Array): Promise<PluginUpdateOffer> {
    const checked = await checkForPluginUpdates([installedEntry("0.0.9")], {
      fetch: async () => jsonResponse(await releaseDocument("0.1.0", zip))
    });
    if (checked[0]?.status !== "available") throw new Error(`no offer: ${JSON.stringify(checked[0])}`);
    return checked[0].offer;
  }

  const sidecarFor = async (zip: Uint8Array) => new Response(`${await sha256Hex(zip)}  nmr-predictor-0.1.0.zip\n`);

  it.skipIf(!hasTransfer)("empties the download once it is reviewed, and keeps the reviewed files", async () => {
    const zip = await pluginPackage("0.1.0");
    const offer = await offerFor(zip);
    const sizes = recordReleases();
    const prepared = await preparePluginUpdate(offer, {
      fetch: async (url: string) => url.endsWith(".sha256")
        ? sidecarFor(zip)
        : new Response(zip.slice().buffer, { status: 200, headers: { "content-length": String(zip.byteLength) } })
    });
    expect(sizes).toEqual([zip.byteLength]);
    expect(prepared.inspection.entries.map((entry) => entry.bytes.byteLength).every((length) => length > 0)).toBe(true);
    expect(new TextDecoder().decode(prepared.inspection.entries[1]!.bytes)).toBe("export const ready = true;");
  });

  it.skipIf(!hasTransfer)("empties the download and the reviewed files when the update is refused", async () => {
    const zip = await pluginPackage("0.1.0");
    const offer = await offerFor(zip);
    const sizes = recordReleases();
    // Not newer than what is installed: refused after review.
    await expect(preparePluginUpdate({ ...offer, installedVersion: "0.1.0" }, {
      fetch: async (url: string) => url.endsWith(".sha256")
        ? sidecarFor(zip)
        : new Response(zip.slice().buffer, { status: 200, headers: { "content-length": String(zip.byteLength) } })
    })).rejects.toThrow(/not newer/);
    // The download plus the three unpacked files.
    expect(sizes).toHaveLength(4);
    expect(sizes[0]).toBe(zip.byteLength);
  });

  it.skipIf(!hasTransfer)("empties the download when the checksum sidecar fails or disagrees", async () => {
    const zip = await pluginPackage("0.1.0");
    const offer = await offerFor(zip);
    const sizes = recordReleases();
    await expect(preparePluginUpdate(offer, {
      fetch: async (url: string) => {
        if (url.endsWith(".sha256")) throw new Error("sidecar unavailable");
        return new Response(zip.slice().buffer, { status: 200, headers: { "content-length": String(zip.byteLength) } });
      }
    })).rejects.toThrow();
    expect(sizes).toEqual([zip.byteLength]);

    sizes.length = 0;
    await expect(preparePluginUpdate(offer, {
      fetch: async (url: string) => url.endsWith(".sha256")
        ? new Response(`${"c".repeat(64)}  nmr-predictor-0.1.0.zip\n`)
        : new Response(zip.slice().buffer, { status: 200, headers: { "content-length": String(zip.byteLength) } })
    })).rejects.toThrow(/checksum does not match/i);
    expect(sizes).toEqual([zip.byteLength]);
  });

  it.skipIf(!hasTransfer)("empties what a download that fails part-way had preallocated", async () => {
    const zip = await pluginPackage("0.1.0");
    const offer = await offerFor(zip);
    const sizes = recordReleases();
    const broken = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(zip.slice(0, 20));
        controller.error(new Error("connection reset"));
      }
    });
    await expect(preparePluginUpdate(offer, {
      fetch: async () => new Response(broken, { status: 200, headers: { "content-length": String(zip.byteLength) } })
    })).rejects.toThrow(/interrupted|reach/i);
    expect(sizes).toEqual([zip.byteLength]);
  });

  it.skipIf(!hasTransfer)("empties the preallocation, and then the trimmed copy, when the body is short", async () => {
    const zip = await pluginPackage("0.1.0");
    const offer = await offerFor(zip);
    const short = zip.slice(0, zip.byteLength - 10);
    const sizes = recordReleases();
    await expect(preparePluginUpdate(offer, {
      fetch: async (url: string) => url.endsWith(".sha256")
        ? sidecarFor(zip)
        : new Response(short.slice().buffer, { status: 200, headers: { "content-length": String(zip.byteLength) } })
    })).rejects.toThrow(/does not match/);
    expect(sizes).toEqual([zip.byteLength, zip.byteLength - 10]);
  });

  it("downloads and reviews the same package where ArrayBuffer.prototype.transfer is missing", async () => {
    Object.defineProperty(ArrayBuffer.prototype, "transfer", { value: undefined, configurable: true, writable: true });
    const zip = await pluginPackage("0.1.0");
    const offer = await offerFor(zip);
    const fetch = async (url: string) => url.endsWith(".sha256")
      ? sidecarFor(zip)
      : new Response(zip.slice().buffer, { status: 200, headers: { "content-length": String(zip.byteLength) } });
    const prepared = await preparePluginUpdate(offer, { fetch });
    expect(prepared.inspection.manifest.version).toBe("0.1.0");
    expect(prepared.inspection.entries.every((entry) => entry.bytes.byteLength > 0)).toBe(true);
    // The refusals are the same too.
    await expect(preparePluginUpdate({ ...offer, installedVersion: "0.1.0" }, { fetch })).rejects.toThrow(/not newer/);
    await expect(preparePluginUpdate(offer, {
      fetch: async (url: string) => url.endsWith(".sha256")
        ? new Response(`${"c".repeat(64)}  nmr-predictor-0.1.0.zip\n`)
        : new Response(zip.slice().buffer, { status: 200 })
    })).rejects.toThrow(/checksum does not match/i);
  });
});

describe("package download progress timeout", () => {
  const rawFailure = "aborted";

  /** A package body that releases one chunk per entry in `delaysMs`, then closes. Honours `signal`. */
  function slowBody(zip: Uint8Array, delaysMs: readonly number[], signal?: AbortSignal, headers: HeadersInit = {}): Response {
    const size = Math.ceil(zip.byteLength / delaysMs.length);
    let index = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    return new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          try { controller.error(new Error(rawFailure)); } catch { /* already closed */ }
        });
      },
      pull(controller) {
        if (index >= delaysMs.length) { controller.close(); return undefined; }
        return new Promise<void>((resolve) => {
          timer = setTimeout(() => {
            controller.enqueue(zip.subarray(index * size, Math.min((index + 1) * size, zip.byteLength)));
            index += 1;
            resolve();
          }, delaysMs[index]);
        });
      }
    }), { status: 200, headers });
  }

  async function setup() {
    const zip = await pluginPackage("0.1.0");
    const checked = await checkForPluginUpdates([installedEntry("0.0.9")], {
      fetch: async () => jsonResponse(await releaseDocument("0.1.0", zip))
    });
    if (checked[0]?.status !== "available") throw new Error("no offer");
    const offer = checked[0].offer;
    const fetchWith = (body: (signal?: AbortSignal) => Response | Promise<Response>) =>
      async (url: string, init?: { signal?: AbortSignal | null }) => {
        if (url.endsWith(".sha256")) return new Response(`${await sha256Hex(zip)}  nmr-predictor-0.1.0.zip\n`);
        return body(init?.signal ?? undefined);
      };
    return { zip, offer, fetchWith };
  }

  it.each([false, true])(
    "completes a slow but steady 10-minute download (chunk every 50 s, Content-Length=%s)",
    async (withLength) => {
      const { zip, offer, fetchWith } = await setup();
      vi.useFakeTimers();
      try {
        const pending = preparePluginUpdate(offer, {
          fetch: fetchWith((signal) =>
            slowBody(zip, Array<number>(12).fill(50_000), signal, withLength ? { "content-length": String(zip.byteLength) } : {}))
        });
        const settled = pending.then((value) => ({ value }), (error: unknown) => ({ error }));
        await vi.advanceTimersByTimeAsync(10 * 60_000 + 1_000);
        const result = await settled;
        expect(result).not.toHaveProperty("error");
        expect(result).toMatchObject({ value: { inspection: { sourceChecksum: offer.sourceChecksum } } });
      } finally { vi.useRealTimers(); }
    }
  );

  it("fails with the no-progress message after a 61 s stall mid-body", async () => {
    const { zip, offer, fetchWith } = await setup();
    vi.useFakeTimers();
    try {
      const pending = preparePluginUpdate(offer, {
        fetch: fetchWith((signal) => slowBody(zip, [10_000, 61_000, 1_000], signal))
      });
      const assertion = expect(pending).rejects.toThrow(
        "Downloading NMR Shift Predictor 0.1.0 stalled: no progress for 60 seconds."
      );
      await vi.advanceTimersByTimeAsync(10_000 + 60_000);
      await assertion;
    } finally { vi.useRealTimers(); }
  });

  it("fails with the no-progress message when no response headers arrive for 60 s", async () => {
    const { offer, fetchWith } = await setup();
    vi.useFakeTimers();
    try {
      const pending = preparePluginUpdate(offer, {
        fetch: fetchWith((signal) => new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(new Error(rawFailure)));
        }))
      });
      const assertion = expect(pending).rejects.toThrow(/stalled: no progress for 60 seconds/);
      await vi.advanceTimersByTimeAsync(59_999);
      await vi.advanceTimersByTimeAsync(1);
      await assertion;
    } finally { vi.useRealTimers(); }
  });

  it("fails after the 2 hour ceiling even when bytes keep trickling in", async () => {
    const { zip, offer, fetchWith } = await setup();
    vi.useFakeTimers();
    try {
      // A chunk every 50 s never trips the 60 s stall timer, but the body would need > 2 hours.
      const pending = preparePluginUpdate(offer, {
        fetch: fetchWith((signal) => slowBody(zip.subarray(0, 400), Array<number>(400).fill(50_000), signal))
      });
      const assertion = expect(pending).rejects.toThrow("Downloading NMR Shift Predictor 0.1.0 exceeded 2 hours.");
      await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000);
      await assertion;
    } finally { vi.useRealTimers(); }
  });

  it("does not let a transport that ignores cancellation hang the caller", async () => {
    const { offer, fetchWith } = await setup();
    vi.useFakeTimers();
    try {
      const pending = preparePluginUpdate(offer, { fetch: fetchWith(() => new Promise<Response>(() => undefined)) });
      const assertion = expect(pending).rejects.toThrow(/stalled: no progress for 60 seconds/);
      await vi.advanceTimersByTimeAsync(60_000);
      await assertion;
    } finally { vi.useRealTimers(); }
  });

  /** A body the test feeds by hand, so a chunk lands at an exact fake-clock moment. */
  function manualBody(signal?: AbortSignal) {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const response = new Response(new ReadableStream<Uint8Array>({
      start(c) {
        controller = c;
        signal?.addEventListener("abort", () => { try { c.error(new Error(rawFailure)); } catch { /* closed */ } });
      }
    }), { status: 200 });
    return { response, controller: () => controller };
  }

  it("passes after 59,999 ms of silence mid-body and fails at 60,000 ms", async () => {
    for (const silenceMs of [59_999, 60_000]) {
      const { zip, offer, fetchWith } = await setup();
      vi.useFakeTimers();
      try {
        let body: ReturnType<typeof manualBody> | undefined;
        const pending = preparePluginUpdate(offer, {
          fetch: fetchWith((signal) => (body = manualBody(signal)).response)
        });
        const settled = pending.then((value) => ({ value }), (error: unknown) => ({ error }));
        await vi.advanceTimersByTimeAsync(5);
        const half = Math.floor(zip.byteLength / 2);
        body!.controller().enqueue(zip.slice(0, half));
        await vi.advanceTimersByTimeAsync(0); // the first chunk is read and re-arms the timer
        // Exactly `silenceMs` of silence since the first chunk re-armed the timer (59,999, then 60,000).
        await vi.advanceTimersByTimeAsync(silenceMs === 59_999 ? silenceMs : silenceMs - 1);
        if (silenceMs === 59_999) {
          body!.controller().enqueue(zip.slice(half));
          body!.controller().close();
          await vi.advanceTimersByTimeAsync(0);
          expect(await settled).toMatchObject({ value: { inspection: { sourceChecksum: offer.sourceChecksum } } });
        } else {
          await vi.advanceTimersByTimeAsync(1);
          const result = await settled;
          expect(result).toHaveProperty("error");
          expect((result as { error: Error }).error.message)
            .toBe("Downloading NMR Shift Predictor 0.1.0 stalled: no progress for 60 seconds.");
        }
        expect(vi.getTimerCount()).toBe(0);
      } finally { vi.useRealTimers(); }
    }
  });

  it("does not treat an empty chunk as progress", async () => {
    const { zip, offer, fetchWith } = await setup();
    vi.useFakeTimers();
    try {
      let body: ReturnType<typeof manualBody> | undefined;
      const pending = preparePluginUpdate(offer, {
        fetch: fetchWith((signal) => (body = manualBody(signal)).response)
      });
      const settled = pending.then((value) => ({ value }), (error: unknown) => ({ error }));
      await vi.advanceTimersByTimeAsync(5);
      body!.controller().enqueue(zip.slice(0, 100));
      await vi.advanceTimersByTimeAsync(0);
      // Empty chunks every 20 s must not keep a silent download alive past 60 s.
      for (let beat = 0; beat < 2; beat++) {
        await vi.advanceTimersByTimeAsync(20_000);
        body!.controller().enqueue(new Uint8Array(0));
        await vi.advanceTimersByTimeAsync(0);
      }
      await vi.advanceTimersByTimeAsync(20_000);
      const result = await settled;
      expect((result as { error?: Error }).error?.message).toMatch(/stalled: no progress for 60 seconds/);
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it.each([
    ["success", async (ctx: Awaited<ReturnType<typeof setup>>) => {
      const prepared = await preparePluginUpdate(ctx.offer, { fetch: ctx.fetchWith(() => new Response(ctx.zip.slice().buffer, { status: 200 })) });
      expect(prepared.inspection.manifest.version).toBe("0.1.0");
    }],
    ["body read error", async (ctx: Awaited<ReturnType<typeof setup>>) => {
      await expect(preparePluginUpdate(ctx.offer, {
        fetch: ctx.fetchWith(() => new Response(new ReadableStream<Uint8Array>({
          start(controller) { controller.error(new Error("socket reset")); }
        }), { status: 200 }))
      })).rejects.toThrow(/connection was interrupted/);
    }],
    ["HTTP failure", async (ctx: Awaited<ReturnType<typeof setup>>) => {
      await expect(preparePluginUpdate(ctx.offer, {
        fetch: ctx.fetchWith(() => new Response("no", { status: 500, statusText: "Server Error" }))
      })).rejects.toThrow(/failed with HTTP 500/);
    }],
    ["limit refusal while streaming", async (ctx: Awaited<ReturnType<typeof setup>>) => {
      const limits = { ...DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS, maxCompressedBytes: ctx.zip.byteLength - 1 };
      await expect(preparePluginUpdate(ctx.offer, { limits, fetch: ctx.fetchWith(() => new Response(ctx.zip.slice().buffer, { status: 200 })) }))
        .rejects.toThrow(/exceeded.*limit while downloading/);
    }],
    ["limit refusal from Content-Length", async (ctx: Awaited<ReturnType<typeof setup>>) => {
      const limits = { ...DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS, maxCompressedBytes: ctx.zip.byteLength - 1 };
      await expect(preparePluginUpdate(ctx.offer, {
        limits,
        fetch: ctx.fetchWith(() => new Response(ctx.zip.slice().buffer, { status: 200, headers: { "content-length": String(ctx.zip.byteLength) } }))
      })).rejects.toThrow(/declares \d+ bytes, exceeding/);
    }]
  ])("leaves no pending timer after %s", async (_name, run) => {
    const ctx = await setup();
    vi.useFakeTimers();
    try {
      await run(ctx);
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it("leaves no pending timer after a stall abort or a ceiling abort", async () => {
    const { zip, offer, fetchWith } = await setup();
    vi.useFakeTimers();
    try {
      const stalled = preparePluginUpdate(offer, { fetch: fetchWith(() => new Promise<Response>(() => undefined)) });
      const stalledAssertion = expect(stalled).rejects.toThrow(/stalled/);
      await vi.advanceTimersByTimeAsync(60_000);
      await stalledAssertion;
      expect(vi.getTimerCount()).toBe(0);

      const trickled = preparePluginUpdate(offer, {
        fetch: fetchWith((signal) => slowBody(zip.subarray(0, 400), Array<number>(400).fill(50_000), signal))
      });
      const trickledAssertion = expect(trickled).rejects.toThrow(/exceeded 2 hours/);
      await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000);
      await trickledAssertion;
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });
});

describe("isOfficialPluginExperimental", () => {
  it("is true only for the MolScribe OCSR catalog entry", () => {
    expect(isOfficialPluginExperimental("org.chemdraft.ocsr.molscribe")).toBe(true);
    expect(isOfficialPluginExperimental("org.chemdraft.nmr.predictor")).toBe(false);
    expect(isOfficialPluginExperimental("org.chemdraft.opsin.nameToStructure")).toBe(false);
    expect(isOfficialPluginExperimental("org.chemdraft.unknown.plugin")).toBe(false);
  });

  it("matches the flag recorded on the catalog entry itself", () => {
    const molscribe = OFFICIAL_PLUGIN_CATALOG.find((entry) => entry.pluginId === "org.chemdraft.ocsr.molscribe");
    expect(molscribe?.experimental).toBe(true);
  });
});

/** The refusal the strict session write throws (MainWindow wraps `strictSessionFlushRefusal` in an Error). */
function strictRefusal(hydrated: boolean): Error {
  const reason = strictSessionFlushRefusal({ hydrated, saveEnabled: false, blank: false, fileState: { dirty: true } });
  if (!reason) throw new Error("the fixture state must be refused");
  return new Error(reason);
}
const AUTOSAVE_OFF = "autosave is off for this session, so the drawing could not be saved automatically. Save it with File ▸ Save";

describe("saving open documents before a large official package is downloaded", () => {
  const PACKAGE_URL =
    "https://github.com/jgassens/ChemDraft-NMR-Plugin/releases/download/v0.1.0/nmr-predictor-0.1.0.zip";

  /** A release document whose package asset publishes `bytes`, and a fetch that records every request. */
  async function scenario(bytes: number) {
    const zip = await pluginPackage("0.1.0");
    const release = await releaseDocument("0.1.0", zip);
    (release.assets as { size: number }[])[0]!.size = bytes;
    const requests: string[] = [];
    const fetch = vi.fn(async (url: string) => {
      requests.push(url);
      if (url === API_URL) return jsonResponse(release);
      // Stop at the first byte of the package: a large preallocation is not what these tests are about.
      throw new Error("download reached");
    });
    const [checked] = await checkForPluginUpdates([installedEntry("0.0.9")], { fetch });
    if (checked?.status !== "available") throw new Error("no offer");
    requests.length = 0;
    fetch.mockClear();
    return { offer: checked.offer, fetch, requests };
  }

  it("publishes the threshold as 100 MiB", () => {
    expect(LARGE_PLUGIN_PACKAGE_BYTES).toBe(104_857_600);
  });

  it.each([
    ["update", (flush: () => Promise<void>, fetch: never, offer: PluginUpdateOffer) =>
      preparePluginUpdate(offer, { fetch, flushSessionBeforeLargePackage: flush })],
    ["official install", (flush: () => Promise<void>, fetch: never) =>
      prepareOfficialPluginInstall(PLUGIN_ID, { fetch, flushSessionBeforeLargePackage: flush })]
  ])("%s: writes the session before the package request when the published size is 100 MiB", async (_name, run) => {
    const { offer, fetch, requests } = await scenario(LARGE_PLUGIN_PACKAGE_BYTES);
    const flush = vi.fn(async () => { expect(requests.filter((url) => url === PACKAGE_URL)).toEqual([]); });
    await expect(run(flush, fetch as never, offer)).rejects.toThrow();
    expect(flush).toHaveBeenCalledOnce();
    expect(requests).toContain(PACKAGE_URL);
  });

  it.each([
    ["update", (flush: () => Promise<void>, fetch: never, offer: PluginUpdateOffer) =>
      preparePluginUpdate(offer, { fetch, flushSessionBeforeLargePackage: flush })],
    ["official install", (flush: () => Promise<void>, fetch: never) =>
      prepareOfficialPluginInstall(PLUGIN_ID, { fetch, flushSessionBeforeLargePackage: flush })]
  ])("%s: does not write the session for a package one byte under 100 MiB", async (_name, run) => {
    const { offer, fetch, requests } = await scenario(LARGE_PLUGIN_PACKAGE_BYTES - 1);
    const flush = vi.fn(async () => undefined);
    await expect(run(flush, fetch as never, offer)).rejects.toThrow();
    expect(flush).not.toHaveBeenCalled();
    expect(requests).toContain(PACKAGE_URL);
  });

  it.each([
    ["update", (flush: () => Promise<void>, fetch: never, offer: PluginUpdateOffer) =>
      preparePluginUpdate(offer, { fetch, flushSessionBeforeLargePackage: flush })],
    ["official install", (flush: () => Promise<void>, fetch: never) =>
      prepareOfficialPluginInstall(PLUGIN_ID, { fetch, flushSessionBeforeLargePackage: flush })]
  ])("%s: downloads nothing and says nothing was installed when the session write fails", async (_name, run) => {
    const { offer, fetch, requests } = await scenario(150 * 1024 * 1024);
    const flush = vi.fn().mockRejectedValue(new Error("the session file is locked"));
    await expect(run(flush, fetch as never, offer)).rejects.toThrow(
      "Could not save your open documents before installing NMR Shift Predictor: the session file is locked. Nothing was installed."
    );
    expect(requests.filter((url) => url === PACKAGE_URL || url.endsWith(".sha256"))).toEqual([]);
    expect(fetch.mock.calls.every(([url]) => url === API_URL || url.includes("api.github.com"))).toBe(true);
  });

  it.each([
    ["update", (flush: () => Promise<void>, fetch: never, offer: PluginUpdateOffer) =>
      preparePluginUpdate(offer, { fetch, flushSessionBeforeLargePackage: flush })],
    ["official install", (flush: () => Promise<void>, fetch: never) =>
      prepareOfficialPluginInstall(PLUGIN_ID, { fetch, flushSessionBeforeLargePackage: flush })]
  ])("%s: words the real strict-write refusal for a plugin install, without updater advice", async (_name, run) => {
    const { offer, fetch } = await scenario(150 * 1024 * 1024);
    for (const [hydrated, tail] of [
      [true, `${AUTOSAVE_OFF}. Nothing was installed.`],
      [false, "the last session is still loading. Try again in a moment. Nothing was installed."]
    ] as const) {
      const flush = vi.fn().mockRejectedValue(strictRefusal(hydrated));
      const failure = await run(flush, fetch as never, offer).then(() => undefined, (error: Error) => error);
      expect(failure?.message).toBe(`Could not save your open documents before installing NMR Shift Predictor: ${tail}`);
    }
  });

  it("proceeds without a hook", async () => {
    const { offer, fetch, requests } = await scenario(150 * 1024 * 1024);
    await expect(preparePluginUpdate(offer, { fetch: fetch as never })).rejects.toThrow();
    expect(requests).toContain(PACKAGE_URL);
  });
});
