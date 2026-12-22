/**
 * M36 acceptance: install, uninstall, persistence, and every fail-closed path (ADR-0029 §6 as amended).
 *
 * These drive the real installer, the real {@link PluginWorkerBridge} handshake, a real `PluginHost`, and
 * the real archive reader over an in-memory staging filesystem. Two things are stood in for, both
 * deliberately:
 *
 *  - **the staging filesystem**, because the real one is Tauri's — the whole reason it is a port;
 *  - **the worker**, because Node has no DOM `Worker`. The fake speaks the real protocol, so the
 *    handshake it answers is the real handshake.
 *
 * What these tests therefore cannot prove is the part that only a browser engine can answer: that the
 * staged package actually resolves from the app's own origin, nested worker and all. That is not left to
 * inference — it was driven by hand in the running app; see the report for the fetch-log evidence.
 */
import {
  PLUGIN_WORKER_PROTOCOL_VERSION,
  PluginApiVersion,
  type PluginManifest,
  type PluginWorkerHandle
} from "@chemdraft/plugin-api";
import { PluginSetupTeardownPendingError } from "@chemdraft/plugin-host";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const storageInvoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: storageInvoke }));

import type { ExternalToolsPresenter } from "../externalTools/ExternalToolsController";
import { INSTALL_CHANGED, INSTALL_CHANGED_MESSAGE, type ExternalToolStatus, type ExternalToolsEngine } from "../externalTools/externalToolsEngine";
import { createZipFixture, sidecarFor, tamperByte } from "../testSupport/zipFixture";
import { deferred } from "../testSupport/deferred";
import { createPluginRuntime, type DesktopPluginRuntime } from "./createPluginRuntime";
import { INSTALLED_PLUGINS_RECORD_FILE } from "./installedPluginPaths";
import {
  createInstalledPluginRecord,
  loadInstalledPluginRecords,
  saveInstalledPluginRecords
} from "./installedPluginStore";
import {
  MAX_PLUGIN_MANIFEST_BYTES,
  PluginInstallError,
  PluginInstallErrorCodes,
  discardPluginPackageInspection,
  inspectPluginPackage,
  installPluginPackage,
  isCommittedUninstallError,
  loadInstalledPlugins,
  pruneOrphanedPluginPackages,
  uninstallPlugin,
  updateInstalledPluginPackage
} from "./installPluginPackage";
import {
  DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS,
  PluginPackageError,
  PluginPackageErrorCodes,
  sha256Hex
} from "./pluginPackageArchive";
import type { PluginStagingFs } from "./pluginStagingFs";
import { createPersistentPluginStorage, deletePersistentPluginStorage } from "./pluginStorage";
import { applyEnabledPlugins } from "./registerBundledPlugins";
import { createPluginSetupStore, pluginSetupCommandId, runInstalledPluginSetup } from "./pluginSetup";

const PLUGIN_ID = "org.chemdraft.test.installable";
const COMMAND_ID = "plugin.installable.run";

/** In-memory {@link PluginStagingFs}. Records writes so staging can be asserted, including its absence. */
function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const joined = new Uint8Array(a.byteLength + b.byteLength);
  joined.set(a);
  joined.set(b, a.byteLength);
  return joined;
}

class MemoryStagingFs implements PluginStagingFs {
  readonly files = new Map<string, Uint8Array>();
  failNextRename = false;
  readonly refusedRemovals = new Set<string>();
  /** Every file write and append, in order, so piece-wise staging can be asserted. */
  readonly writeLog: Array<{ kind: "write" | "append"; path: string; length: number }> = [];
  /** Throw on the Nth append (1-based) since this was set to a number. */
  failOnAppend: number | undefined;
  private appendCount = 0;

  async writeFile(path: string, bytes: Uint8Array): Promise<void> {
    this.writeLog.push({ kind: "write", path, length: bytes.byteLength });
    this.files.set(path, bytes.slice());
  }
  /** Append the Nth piece (1-based) twice, as a resent IPC request would. */
  duplicateOnAppend: number | undefined;
  async fileSize(path: string): Promise<number> {
    return this.files.get(path)?.byteLength ?? 0;
  }
  async appendFile(path: string, bytes: Uint8Array): Promise<void> {
    this.appendCount += 1;
    if (this.duplicateOnAppend === this.appendCount) {
      this.files.set(path, concatBytes(this.files.get(path)!, bytes));
    }
    if (this.failOnAppend === this.appendCount) {
      throw new Error(`Simulated append failure on piece ${this.appendCount}`);
    }
    this.writeLog.push({ kind: "append", path, length: bytes.byteLength });
    const existing = this.files.get(path);
    if (!existing) throw new Error(`Append to missing file ${path}`);
    const joined = new Uint8Array(existing.byteLength + bytes.byteLength);
    joined.set(existing);
    joined.set(bytes, existing.byteLength);
    this.files.set(path, joined);
  }
  async readTextFile(path: string): Promise<string | undefined> {
    const bytes = this.files.get(path);
    return bytes ? new TextDecoder().decode(bytes) : undefined;
  }
  async writeTextFile(path: string, text: string): Promise<void> {
    this.files.set(path, new TextEncoder().encode(text));
  }
  async rename(oldPath: string, newPath: string): Promise<void> {
    if (this.failNextRename) {
      this.failNextRename = false;
      throw new Error("Simulated atomic catalog commit failure");
    }
    const bytes = this.files.get(oldPath);
    if (!bytes) {
      throw new Error(`Missing source path ${oldPath}`);
    }
    this.files.set(newPath, bytes);
    this.files.delete(oldPath);
  }
  async readDirNames(path: string): Promise<readonly string[]> {
    const prefix = `${path}/`;
    const names = new Set<string>();
    for (const key of this.files.keys()) {
      if (!key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      const slash = rest.indexOf("/");
      // Only directories: a file directly inside `path` has no further separator.
      if (slash > 0) names.add(rest.slice(0, slash));
    }
    return [...names];
  }
  async removeDir(path: string): Promise<void> {
    if (this.refusedRemovals.has(path)) {
      throw new Error(`Simulated cleanup failure for ${path}`);
    }
    for (const key of [...this.files.keys()]) {
      if (key === path || key.startsWith(`${path}/`)) {
        this.files.delete(key);
      }
    }
  }
  async mkdir(): Promise<void> {}
  async exists(path: string): Promise<boolean> {
    return this.files.has(path) || [...this.files.keys()].some((key) => key.startsWith(`${path}/`));
  }

  pathsUnder(prefix: string): string[] {
    return [...this.files.keys()].filter((key) => key.startsWith(prefix)).sort();
  }
}

function manifestDocument(overrides: Partial<PluginManifest> = {}): Record<string, unknown> {
  const manifest: PluginManifest = {
    id: PLUGIN_ID,
    name: "Installable Test Plugin",
    version: "2.0.1",
    apiVersion: "^0.1.0",
    description: "A package used to verify runtime install and uninstall.",
    entry: "entry.js",
    permissions: ["ui.menu", "ui.panel"],
    contributes: {
      commands: [{ id: COMMAND_ID, title: "Run Installable", requiredPermissions: [], enabled: true }],
      menus: [
        {
          id: "menu.installable.run",
          title: "Run Installable",
          commandId: COMMAND_ID,
          location: "analyze",
          requiredPermissions: ["ui.menu"]
        }
      ],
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
    },
    ...overrides
  };
  return {
    ...manifest,
    chemdraftPackage: {
      sdk: "@chemdraft/plugin-api",
      sdkVersion: "0.1.0",
      sourceCommit: "0fd3eceec674f207fe2651fe7a19f6438a55fb17",
      sourceTree: "clean",
      licenseFile: "LICENSE",
      packagedAt: "2026-07-16T14:07:19.768Z"
    }
  };
}

/** Build a realistic package: manifest + entry + a sibling the entry would resolve relatively. */
async function createPackage(
  options: { manifest?: unknown; omitManifest?: boolean; omitEntry?: boolean; extraEntries?: { path: string; content: string }[] } = {}
): Promise<Uint8Array> {
  const entries = [
    ...(options.omitManifest ? [] : [{ path: "manifest.json", content: JSON.stringify(options.manifest ?? manifestDocument()) }]),
    ...(options.omitEntry ? [] : [{ path: "entry.js", content: "export const entry = true;" }]),
    { path: "assets/worker.js", content: "export const nested = true;" },
    { path: "LICENSE", content: "Not finalized." },
    ...(options.extraEntries ?? [])
  ];
  return createZipFixture(entries);
}

interface FakeWorkerOptions {
  protocolVersion?: number;
  apiVersion?: string;
  /** Never send `ready`, to simulate an entry that fails to start. */
  silent?: boolean;
  onSetup?: () => void | Promise<void>;
}

/**
 * A worker that speaks just enough of the real protocol to complete (or fail) the real handshake, and to
 * settle a command so an invocation can be traced back to *which* copy of a plugin is live.
 */
function createFakeWorker(options: FakeWorkerOptions = {}): { handle: PluginWorkerHandle; terminated: () => boolean } {
  let terminated = false;
  const listeners = new Map<string, Set<(event: { data: unknown }) => void>>();
  const emit = (data: unknown): void => {
    if (terminated) return;
    for (const listener of listeners.get("message") ?? []) {
      listener({ data });
    }
  };

  const handle: PluginWorkerHandle = {
    postMessage: (message: unknown) => {
      const request = message as { kind?: string; commandRequestId?: number };
      if (request.kind === "invokeCommand") {
        queueMicrotask(() =>
          emit({ kind: "commandSettled", commandRequestId: request.commandRequestId, ok: true, value: { from: "installed" } })
        );
      }
      if (request.kind === "invokeSetup") {
        void Promise.resolve().then(options.onSetup).then(
          () => emit({ kind: "commandSettled", commandRequestId: request.commandRequestId, ok: true }),
          error => emit({ kind: "commandSettled", commandRequestId: request.commandRequestId, ok: false,
            error: { code: "TEST_SETUP_FAILED", message: String(error) } })
        );
      }
    },
    terminate: () => {
      terminated = true;
    },
    addEventListener: (type: string, listener: (event: { data: unknown }) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
      if (type === "message" && !options.silent) {
        queueMicrotask(() => {
          if (terminated) return;
          listener({
            data: {
              kind: "ready",
              protocolVersion: options.protocolVersion ?? PLUGIN_WORKER_PROTOCOL_VERSION,
              apiVersion: options.apiVersion ?? "^0.1.0",
              ...(options.onSetup ? { hasSetupHandler: true } : {})
            }
          });
        });
      }
    },
    removeEventListener: (type: string, listener: (event: { data: unknown }) => void) => {
      listeners.get(type)?.delete(listener);
    }
  } as unknown as PluginWorkerHandle;

  return { handle, terminated: () => terminated };
}

function createRuntime(createStorage?: typeof createPersistentPluginStorage): DesktopPluginRuntime {
  return createPluginRuntime({
    createStorage,
    getActiveDocument: () => undefined,
    getSelection: () => ({ objectIds: [], molecules: [] })
  });
}

const ORIGIN = "tauri://localhost";

async function installFixture(
  options: {
    fs?: MemoryStagingFs;
    runtime?: DesktopPluginRuntime;
    zip?: Uint8Array;
    worker?: FakeWorkerOptions;
    replaces?: ReturnType<typeof bundledCopy>;
    installedAt?: Date;
    provenance?: import("@chemdraft/plugin-host").PluginAppHandoffProvenance;
  } = {}
) {
  const fs = options.fs ?? new MemoryStagingFs();
  const runtime = options.runtime ?? createRuntime();
  const zip = options.zip ?? (await createPackage());
  const inspection = await inspectPluginPackage({ zipBytes: zip, sidecar: await sidecarFor(zip) });
  const worker = createFakeWorker(options.worker);
  const result = await installPluginPackage({
    runtime,
    fs,
    inspection,
    origin: ORIGIN,
    createWorker: () => worker.handle,
    installedAt: options.installedAt,
    provenance: options.provenance,
    replaces: options.replaces as never
  });
  return { fs, runtime, result, worker };
}

async function updateInspection(
  version = "2.1.0",
  overrides: Partial<PluginManifest> = {}
): Promise<Awaited<ReturnType<typeof inspectPluginPackage>>> {
  const zip = await createPackage({
    manifest: manifestDocument({ version, ...overrides })
  });
  return inspectPluginPackage({ zipBytes: zip, sidecar: await sidecarFor(zip) });
}

function installedCatalogEntry(result: Awaited<ReturnType<typeof installPluginPackage>>) {
  return {
    record: result.record,
    manifest: result.descriptor.manifest,
    descriptor: result.descriptor
  };
}

/** A stand-in for the compiled-in copy a package is normally built from — same id, different handler.
 *  Its manifest carries no `chemdraftPackage` block: that provenance belongs to a *package*, and a
 *  bundled manifest is held to the strict schema that rejects it. */
function bundledCopy(): { manifest: PluginManifest; options: { commandHandlers: Record<string, () => Promise<unknown>> } } {
  const { chemdraftPackage: _provenance, ...manifest } = manifestDocument();
  return {
    manifest: JSON.parse(JSON.stringify(manifest)) as PluginManifest,
    options: { commandHandlers: { [COMMAND_ID]: async () => ({ ok: true, from: "bundled" }) } }
  };
}

describe("inspectPluginPackage", () => {
  it("describes what the package declares, so the UI can display it before anything is staged", async () => {
    const zip = await createPackage();

    const inspection = await inspectPluginPackage({ zipBytes: zip, sidecar: await sidecarFor(zip) });

    expect(inspection.manifest.id).toBe(PLUGIN_ID);
    expect(inspection.manifest.name).toBe("Installable Test Plugin");
    expect(inspection.manifest.version).toBe("2.0.1");
    expect(inspection.manifest.description).toBe("A package used to verify runtime install and uninstall.");
    // Criterion 2: the declared permissions are what the install UI displays.
    expect(inspection.manifest.permissions).toEqual(["ui.menu", "ui.panel"]);
    expect(inspection.provenance.sourceCommit).toBe("0fd3eceec674f207fe2651fe7a19f6438a55fb17");
    expect(inspection.sourceChecksum).toMatch(/^[0-9a-f]{64}$/);
    expect(inspection.unpackedBytes).toBeGreaterThan(0);
  });

  it("installs happily with no sidecar — it is optional and integrity-only", async () => {
    const zip = await createPackage();
    await expect(inspectPluginPackage({ zipBytes: zip })).resolves.toMatchObject({ manifest: { id: PLUGIN_ID } });
  });

  // Criterion 3
  it("refuses a tampered package whose sidecar no longer matches", async () => {
    const zip = await createPackage();
    const sidecar = await sidecarFor(zip);
    await expect(inspectPluginPackage({ zipBytes: tamperByte(zip, 45), sidecar })).rejects.toThrow(PluginPackageError);
  });

  it("hashes the package once when a sidecar is present, and still refuses a mismatch with the same error", async () => {
    const zip = await createPackage();
    const sidecar = await sidecarFor(zip);
    const subtle = globalThis.crypto.subtle;
    const realDigest = subtle.digest.bind(subtle);
    let digests = 0;
    subtle.digest = ((...args: Parameters<typeof realDigest>) => { digests += 1; return realDigest(...args); }) as typeof subtle.digest;
    try {
      const inspection = await inspectPluginPackage({ zipBytes: zip, sidecar });
      expect(digests).toBe(1);
      expect(inspection.sourceChecksum).toBe(sidecar.slice(0, 64));

      digests = 0;
      const wrong = `${"0".repeat(64)}  package.zip\n`;
      const error = await inspectPluginPackage({ zipBytes: zip, sidecar: wrong }).then(() => undefined, (cause: unknown) => cause);
      expect(digests).toBe(1);
      expect(error).toBeInstanceOf(PluginPackageError);
      expect((error as PluginPackageError).code).toBe(PluginPackageErrorCodes.ChecksumMismatch);
      expect((error as PluginPackageError).message).toBe(
        "This plugin package does not match its .sha256 checksum, so it is corrupted or was modified after " +
          `packaging. Expected ${"0".repeat(64)}, got ${inspection.sourceChecksum}. Refusing to install it.`
      );
    } finally {
      subtle.digest = realDigest;
    }
  });

  it("only tightens the archive limits: a looser `limits` value is ignored", async () => {
    const zip = await createPackage();
    const d = DEFAULT_PLUGIN_PACKAGE_ARCHIVE_LIMITS;
    const loose = {
      maxCompressedBytes: d.maxCompressedBytes * 4,
      maxEntryCount: d.maxEntryCount * 4,
      maxEntryUncompressedBytes: d.maxEntryUncompressedBytes * 4,
      maxTotalUncompressedBytes: d.maxTotalUncompressedBytes * 4,
      maxCompressionRatio: d.maxCompressionRatio * 4
    };
    // Loose values cannot raise the defaults, which a small package already satisfies...
    await expect(inspectPluginPackage({ zipBytes: zip, limits: loose })).resolves.toMatchObject({ manifest: { id: PLUGIN_ID } });
    // ...and a tighter value still applies.
    await expect(inspectPluginPackage({ zipBytes: zip, limits: { ...loose, maxCompressedBytes: zip.byteLength - 1 } }))
      .rejects.toMatchObject({ code: PluginPackageErrorCodes.ResourceLimitExceeded });
    // A looser ratio cannot admit a package the default ratio refuses.
    const bomb = await createZipFixture([
      { path: "manifest.json", content: "{}" },
      { path: "pad.txt", content: "A".repeat(200_000), deflate: true }
    ]);
    await expect(inspectPluginPackage({ zipBytes: bomb, limits: { ...d, maxCompressionRatio: 1_000_000 } }))
      .rejects.toMatchObject({ code: PluginPackageErrorCodes.ResourceLimitExceeded });
  });

  it("refuses a package with no manifest.json", async () => {
    const zip = await createPackage({ omitManifest: true });
    await expect(inspectPluginPackage({ zipBytes: zip })).rejects.toMatchObject({
      code: PluginInstallErrorCodes.ManifestMissing
    });
  });

  it("refuses a malformed manifest, and one that fails the same schema a bundled plugin faces", async () => {
    const notJson = await createZipFixture([{ path: "manifest.json", content: "{ this is not json" }]);
    await expect(inspectPluginPackage({ zipBytes: notJson })).rejects.toMatchObject({
      code: PluginInstallErrorCodes.ManifestInvalid
    });

    // No provenance block: valid JSON, valid-ish manifest, still not a package.
    const noProvenance = await createZipFixture([{ path: "manifest.json", content: JSON.stringify({ id: PLUGIN_ID }) }]);
    await expect(inspectPluginPackage({ zipBytes: noProvenance })).rejects.toMatchObject({
      code: PluginInstallErrorCodes.ManifestInvalid
    });

    // A contribution requiring a permission the manifest never declared — a cross-field rule the
    // packaged path must not be able to smuggle past.
    const undeclared = await createPackage({
      manifest: manifestDocument({ permissions: ["ui.panel"] })
    });
    await expect(inspectPluginPackage({ zipBytes: undeclared })).rejects.toMatchObject({
      code: PluginInstallErrorCodes.ManifestInvalid
    });
  });

  it("reads a manifest up to the shared size limit, with or without a leading byte order mark, and refuses a larger one", async () => {
    const document = JSON.stringify(manifestDocument());
    const packageWith = (manifest: string) => createZipFixture([
      { path: "manifest.json", content: manifest },
      { path: "entry.js", content: "export const entry = true;" }
    ]);
    const atLimit = document.padEnd(MAX_PLUGIN_MANIFEST_BYTES, " ");
    await expect(inspectPluginPackage({ zipBytes: await packageWith(atLimit) })).resolves.toMatchObject({ manifest: { id: PLUGIN_ID } });
    await expect(inspectPluginPackage({ zipBytes: await packageWith(`\uFEFF${document}`) })).resolves.toMatchObject({ manifest: { id: PLUGIN_ID } });
    await expect(inspectPluginPackage({ zipBytes: await packageWith(`${atLimit} `) }))
      .rejects.toMatchObject({ code: PluginInstallErrorCodes.ManifestTooLarge });
  });

  it("refuses a manifest pointing at an entry the package does not contain", async () => {
    const zip = await createPackage({ omitEntry: true });
    await expect(inspectPluginPackage({ zipBytes: zip })).rejects.toMatchObject({
      code: PluginInstallErrorCodes.EntryMissing
    });
  });

  // Criterion 4 (cheap half: refused before a byte is staged).
  it("refuses an apiVersion-incompatible package up front", async () => {
    const zip = await createPackage({ manifest: manifestDocument({ apiVersion: "^9.0.0" }) });
    const error = await inspectPluginPackage({ zipBytes: zip }).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(PluginInstallError);
    expect((error as PluginInstallError).code).toBe(PluginInstallErrorCodes.IncompatibleApiVersion);
    expect((error as Error).message).toContain("^9.0.0");
  });
});

describe("installPluginPackage", () => {
  it("stages every file, loads the plugin, registers it, and records the install", async () => {
    const { fs, runtime, result } = await installFixture();

    // Staged flat, co-located — the layout the package's relative references depend on.
    expect(fs.pathsUnder(`installed-plugins/${PLUGIN_ID}/`)).toEqual([
      `installed-plugins/${PLUGIN_ID}/LICENSE`,
      `installed-plugins/${PLUGIN_ID}/assets/worker.js`,
      `installed-plugins/${PLUGIN_ID}/entry.js`,
      `installed-plugins/${PLUGIN_ID}/manifest.json`
    ]);

    // Registered live: its command and menu contribution are now real.
    expect(runtime.host.getPlugin(PLUGIN_ID)).toBeDefined();
    expect(runtime.host.commands.has(COMMAND_ID)).toBe(true);
    expect(runtime.host.listMenuContributions().some((menu) => menu.contribution.commandId === COMMAND_ID)).toBe(true);

    // Served from the app's own origin, under the reserved prefix, with a trailing slash so the
    // package's siblings resolve.
    expect(result.descriptor.entryUrl.toString()).toBe(`tauri://localhost/installed-plugins/${PLUGIN_ID}/entry.js`);

    expect(result.record).toMatchObject({
      id: PLUGIN_ID,
      version: "2.0.1",
      name: "Installable Test Plugin",
      stagedPath: `installed-plugins/${PLUGIN_ID}`
    });
    expect(result.record.sourceChecksum).toMatch(/^[0-9a-f]{64}$/);
    expect(await loadInstalledPluginRecords(fs)).toHaveLength(1);
  });

  it("auto-grants supported declared permissions with no consent gate", async () => {
    const { runtime } = await installFixture();

    // ADR-0029 §3: nothing was asked, and the manifest's permissions are simply in force.
    const registered = runtime.host.getPlugin(PLUGIN_ID);
    expect(registered?.manifest.permissions).toEqual(["ui.menu", "ui.panel"]);
  });

  it("refuses network.fetch before staging or starting a worker", async () => {
    const fs = new MemoryStagingFs();
    const runtime = createRuntime();
    const zip = await createPackage({ manifest: manifestDocument({ permissions: ["ui.menu", "network.fetch"] }) });
    const inspection = await inspectPluginPackage({ zipBytes: zip });
    let workerStarts = 0;

    await expect(
      installPluginPackage({
        runtime,
        fs,
        inspection,
        origin: ORIGIN,
        createWorker: () => {
          workerStarts += 1;
          return createFakeWorker().handle;
        }
      })
    ).rejects.toMatchObject({ code: PluginInstallErrorCodes.Unsupported });

    expect(workerStarts).toBe(0);
    expect(fs.pathsUnder(`installed-plugins/${PLUGIN_ID}/`)).toEqual([]);
    expect(runtime.host.getPlugin(PLUGIN_ID)).toBeUndefined();
    expect(runtime.host.hasPermission(PLUGIN_ID, "network.fetch")).toBe(false);
  });

  it("keeps a legacy network-fetch install visible for removal without loading its worker", async () => {
    const fs = new MemoryStagingFs();
    const runtime = createRuntime();
    const record = createInstalledPluginRecord({
      id: PLUGIN_ID,
      version: "2.0.1",
      name: "Legacy Network Plugin",
      sourceChecksum: "a".repeat(64),
      installedAt: new Date("2026-07-16T00:00:00.000Z")
    });
    await saveInstalledPluginRecords(fs, [record]);
    await fs.writeTextFile(
      `${record.stagedPath}/manifest.json`,
      JSON.stringify(manifestDocument({ permissions: ["ui.menu", "network.fetch"] }))
    );
    let workerStarts = 0;

    const loaded = await loadInstalledPlugins({
      runtime,
      fs,
      origin: ORIGIN,
      createWorker: () => {
        workerStarts += 1;
        return createFakeWorker().handle;
      }
    });

    expect(workerStarts).toBe(0);
    expect(loaded.installed).toHaveLength(1);
    expect(loaded.installed[0]?.descriptor).toBeUndefined();
    expect(loaded.failures[0]?.message).toMatch(/network\.fetch.*unavailable/i);
    expect(runtime.host.getPlugin(PLUGIN_ID)).toBeUndefined();
  });

  // Criterion 4 (the real half): a package that passes inspection but cannot load must not half-install.
  it("fails loudly and rolls back when the worker's protocol version is incompatible", async () => {
    const fs = new MemoryStagingFs();
    const runtime = createRuntime();

    await expect(installFixture({ fs, runtime, worker: { protocolVersion: 99 } })).rejects.toThrow(/protocol/i);

    // Nothing staged, nothing registered, nothing recorded: indistinguishable from never having tried.
    expect(fs.pathsUnder(`installed-plugins/${PLUGIN_ID}/`)).toEqual([]);
    expect(runtime.host.getPlugin(PLUGIN_ID)).toBeUndefined();
    expect(await loadInstalledPluginRecords(fs)).toEqual([]);
  });

  it("fails loudly and rolls back when the worker's apiVersion contradicts its manifest", async () => {
    const fs = new MemoryStagingFs();
    const runtime = createRuntime();

    // The manifest claimed ^0.1.0 and passed inspection; the worker then announces something else.
    await expect(installFixture({ fs, runtime, worker: { apiVersion: "^9.9.9" } })).rejects.toThrow();

    expect(fs.pathsUnder(`installed-plugins/${PLUGIN_ID}/`)).toEqual([]);
    expect(runtime.host.getPlugin(PLUGIN_ID)).toBeUndefined();
    expect(await loadInstalledPluginRecords(fs)).toEqual([]);
  });

  it("refuses installing the same id twice", async () => {
    const { fs, runtime } = await installFixture();

    const second = await installFixture({ fs, runtime }).catch((cause: unknown) => cause);
    expect(second).toBeInstanceOf(PluginInstallError);
    expect((second as PluginInstallError).code).toBe(PluginInstallErrorCodes.DuplicateId);
    expect((second as Error).message).toContain("already installed");

    // The first install is untouched by the refusal.
    expect(await loadInstalledPluginRecords(fs)).toHaveLength(1);
    expect(runtime.host.getPlugin(PLUGIN_ID)).toBeDefined();
  });

  /**
   * A package keeps the id of the plugin it was built from, so installing `mass-fragment-demo-0.0.0.zip`
   * on a build that already bundles the mass analyzer is the ordinary case — both are
   * `org.chemdraft.mass.fragment`. The install therefore *replaces* the bundled registration rather than
   * being refused, and uninstall gives the id back.
   */
  it("replaces a bundled plugin of the same id, and restores it on uninstall", async () => {
    const runtime = createRuntime();
    let deactivations = 0;
    let activations = 0;
    const bundled = {
      ...bundledCopy(),
      deactivate: () => {
        deactivations += 1;
      },
      activate: () => {
        activations += 1;
      }
    };
    runtime.host.registerPlugin(bundled.manifest, bundled.options);

    const { fs, result } = await installFixture({ runtime, replaces: bundled });

    // The installed copy now owns the id: invoking the command reaches the *packaged* plugin's worker,
    // not the bundled handler. One registration, not two.
    expect(runtime.host.listPlugins().filter((manifest) => manifest.id === PLUGIN_ID)).toHaveLength(1);
    expect(deactivations).toBe(1);
    await expect(runtime.host.invokeCommand(COMMAND_ID)).resolves.toMatchObject({ from: "installed" });

    await uninstallPlugin({
      runtime,
      fs,
      pluginId: PLUGIN_ID,
      descriptor: result.descriptor,
      restores: bundled as never
    });

    // The bundled copy is back and live again — the build returns to its shipped state.
    expect(runtime.host.getPlugin(PLUGIN_ID)).toBeDefined();
    expect(activations).toBe(1);
    await expect(runtime.host.invokeCommand(COMMAND_ID)).resolves.toMatchObject({ from: "bundled" });
  });

  it("does not resurrect a bundled plugin the user had disabled", async () => {
    const runtime = createRuntime();
    const bundled = bundledCopy();
    const { fs, result } = await installFixture({ runtime });

    await uninstallPlugin({
      runtime,
      fs,
      pluginId: PLUGIN_ID,
      descriptor: result.descriptor,
      restores: bundled as never,
      disabledIds: new Set([PLUGIN_ID])
    });

    expect(runtime.host.getPlugin(PLUGIN_ID)).toBeUndefined();
  });

  // Criterion 7
  it("cannot be made to write outside the staging directory", async () => {
    const zip = await createPackage({ extraEntries: [{ path: "../../../../evil.js", content: "pwned" }] });

    const error = await inspectPluginPackage({ zipBytes: zip }).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(PluginPackageError);
    expect((error as PluginPackageError).code).toBe(PluginPackageErrorCodes.UnsafeEntryPath);
  });

  it("replaces a partial staging directory left by an earlier failure", async () => {
    const fs = new MemoryStagingFs();
    // Debris from a previous, failed attempt.
    await fs.writeFile(`installed-plugins/${PLUGIN_ID}/stale.js`, new TextEncoder().encode("stale"));

    await installFixture({ fs });

    expect(fs.pathsUnder(`installed-plugins/${PLUGIN_ID}/`)).not.toContain(`installed-plugins/${PLUGIN_ID}/stale.js`);
  });

  it("reserves the checksum-addressed packages namespace before removing any staged bytes", async () => {
    const fs = new MemoryStagingFs();
    const sentinelPath = "installed-plugins/packages/existing-update/entry.js";
    await fs.writeFile(sentinelPath, new TextEncoder().encode("keep"));
    const zip = await createPackage({ manifest: manifestDocument({ id: "packages" }) });
    const inspection = await inspectPluginPackage({ zipBytes: zip, sidecar: await sidecarFor(zip) });

    await expect(
      installPluginPackage({
        runtime: createRuntime(),
        fs,
        inspection,
        origin: ORIGIN,
        createWorker: () => createFakeWorker().handle
      })
    ).rejects.toThrow(/unsafe installed-plugin id/i);

    expect(fs.files.has(sentinelPath)).toBe(true);
  });
});

describe("staging large files in pieces", () => {
  const PIECE = 8 * 1024 * 1024;
  // One piece and a bit: the smallest file that is written in two calls at the real piece size.
  const LARGE = PIECE + 1024 * 1024;
  const MODEL_PATH = "assets/model.bin";

  function largeContent(): string {
    return "0123456789abcdef".repeat(LARGE / 16);
  }

  it("installs a file over 8 MiB as a write plus an append, byte-identical, and small files in one write", async () => {
    const zip = await createPackage({ extraEntries: [{ path: MODEL_PATH, content: largeContent() }] });
    const { fs, result } = await installFixture({ zip });
    const staged = `installed-plugins/${PLUGIN_ID}`;

    expect(fs.writeLog.filter((op) => op.path === `${staged}/${MODEL_PATH}`)).toEqual([
      { kind: "write", path: `${staged}/${MODEL_PATH}`, length: PIECE },
      { kind: "append", path: `${staged}/${MODEL_PATH}`, length: LARGE - PIECE }
    ]);
    expect(fs.writeLog.filter((op) => op.path === `${staged}/entry.js`)).toEqual([
      { kind: "write", path: `${staged}/entry.js`, length: "export const entry = true;".length }
    ]);
    expect(await sha256Hex(fs.files.get(`${staged}/${MODEL_PATH}`)!)).toBe(
      await sha256Hex(new TextEncoder().encode(largeContent()))
    );
    expect(result.record.id).toBe(PLUGIN_ID);
  });

  it("fails an install on a failed append, removes the staging folder, and records nothing", async () => {
    const fs = new MemoryStagingFs();
    fs.failOnAppend = 1;
    const zip = await createPackage({ extraEntries: [{ path: MODEL_PATH, content: largeContent() }] });
    const inspection = await inspectPluginPackage({ zipBytes: zip, sidecar: await sidecarFor(zip) });
    const runtime = createRuntime();
    let workerStarts = 0;

    await expect(
      installPluginPackage({
        runtime,
        fs,
        inspection,
        origin: ORIGIN,
        createWorker: () => {
          workerStarts += 1;
          return createFakeWorker().handle;
        }
      })
    ).rejects.toThrow(/Simulated append failure/);

    expect(workerStarts).toBe(0);
    // No partial model file, and nothing else left of the staged package either.
    expect(fs.pathsUnder("installed-plugins/")).toEqual([]);
    expect(runtime.host.getPlugin(PLUGIN_ID)).toBeUndefined();
    expect(await loadInstalledPluginRecords(fs)).toEqual([]);
  });

  it("refuses an install whose piece was appended twice, with the same rollback", async () => {
    const fs = new MemoryStagingFs();
    fs.duplicateOnAppend = 1;
    const zip = await createPackage({ extraEntries: [{ path: MODEL_PATH, content: largeContent() }] });
    const inspection = await inspectPluginPackage({ zipBytes: zip, sidecar: await sidecarFor(zip) });
    const runtime = createRuntime();

    await expect(
      installPluginPackage({ runtime, fs, inspection, origin: ORIGIN, createWorker: () => createFakeWorker().handle })
    ).rejects.toThrow(/bytes on disk but/);

    expect(fs.pathsUnder("installed-plugins/")).toEqual([]);
    expect(runtime.host.getPlugin(PLUGIN_ID)).toBeUndefined();
    expect(await loadInstalledPluginRecords(fs)).toEqual([]);
  });

  it("keeps the installed version untouched when an update's piece is duplicated", async () => {
    const { fs, runtime, result: installed } = await installFixture();
    const before = new Map(fs.files);
    const zip = await createPackage({
      manifest: manifestDocument({ version: "2.1.0" }),
      extraEntries: [{ path: MODEL_PATH, content: largeContent() }]
    });
    const inspection = await inspectPluginPackage({ zipBytes: zip, sidecar: await sidecarFor(zip) });
    fs.duplicateOnAppend = 1;

    await expect(
      updateInstalledPluginPackage({
        runtime,
        fs,
        current: installedCatalogEntry(installed),
        inspection,
        disabled: false,
        origin: ORIGIN,
        createWorker: () => createFakeWorker().handle
      })
    ).rejects.toThrow(/kept the installed version/i);

    expect(fs.pathsUnder("installed-plugins/packages/")).toEqual([]);
    expect(runtime.host.getPlugin(PLUGIN_ID)?.manifest.version).toBe("2.0.1");
    for (const [path, bytes] of before) expect(fs.files.get(path)).toEqual(bytes);
  });

  it("keeps the installed version untouched when an update's append fails", async () => {
    const { fs, runtime, result: installed, worker: oldWorker } = await installFixture();
    const before = new Map(fs.files);
    const zip = await createPackage({
      manifest: manifestDocument({ version: "2.1.0" }),
      extraEntries: [{ path: MODEL_PATH, content: largeContent() }]
    });
    const inspection = await inspectPluginPackage({ zipBytes: zip, sidecar: await sidecarFor(zip) });
    const candidateWorker = createFakeWorker();
    fs.failOnAppend = 1;

    await expect(
      updateInstalledPluginPackage({
        runtime,
        fs,
        current: installedCatalogEntry(installed),
        inspection,
        disabled: false,
        origin: ORIGIN,
        createWorker: () => candidateWorker.handle
      })
    ).rejects.toThrow(/kept the installed version/i);

    expect(fs.pathsUnder("installed-plugins/packages/")).toEqual([]);
    expect(runtime.host.getPlugin(PLUGIN_ID)?.manifest.version).toBe("2.0.1");
    expect(oldWorker.terminated()).toBe(false);
    expect(await loadInstalledPluginRecords(fs)).toEqual([installed.record]);
    // Every file that existed before the failed update is still there, byte for byte.
    for (const [path, bytes] of before) {
      expect(fs.files.get(path)).toEqual(bytes);
    }
    expect(fs.files.size).toBe(before.size);
  });
});

describe("updateInstalledPluginPackage", () => {
  it("handshakes at an immutable path, swaps the enabled runtime, records it, then removes the old package", async () => {
    const { fs, runtime, result: installed, worker: oldWorker } = await installFixture();
    const inspection = await updateInspection();
    const candidateWorker = createFakeWorker();

    const updated = await updateInstalledPluginPackage({
      runtime,
      fs,
      current: installedCatalogEntry(installed),
      inspection,
      disabled: false,
      origin: ORIGIN,
      createWorker: () => candidateWorker.handle
    });

    expect(updated.record).toMatchObject({
      id: PLUGIN_ID,
      version: "2.1.0",
      sourceChecksum: inspection.sourceChecksum
    });
    expect(updated.record.stagedPath).toBe(`installed-plugins/packages/${inspection.sourceChecksum}`);
    expect(updated.descriptor.entryUrl.toString()).toBe(
      `tauri://localhost/installed-plugins/packages/${inspection.sourceChecksum}/entry.js`
    );
    expect(fs.pathsUnder(`${installed.record.stagedPath}/`)).toEqual([]);
    expect(fs.pathsUnder(`${updated.record.stagedPath}/`)).toContain(`${updated.record.stagedPath}/manifest.json`);
    expect(oldWorker.terminated()).toBe(true);
    expect(candidateWorker.terminated()).toBe(false);
    expect(runtime.host.getPlugin(PLUGIN_ID)?.manifest.version).toBe("2.1.0");
    expect(await loadInstalledPluginRecords(fs)).toEqual([updated.record]);
  });

  it("keeps the old runtime, record, and files when the candidate handshake fails", async () => {
    const { fs, runtime, result: installed, worker: oldWorker } = await installFixture();
    const inspection = await updateInspection();
    const candidateWorker = createFakeWorker({ protocolVersion: 99 });

    await expect(
      updateInstalledPluginPackage({
        runtime,
        fs,
        current: installedCatalogEntry(installed),
        inspection,
        disabled: false,
        origin: ORIGIN,
        createWorker: () => candidateWorker.handle
      })
    ).rejects.toThrow(/kept the installed version/i);

    expect(runtime.host.getPlugin(PLUGIN_ID)?.manifest.version).toBe("2.0.1");
    expect(oldWorker.terminated()).toBe(false);
    expect(candidateWorker.terminated()).toBe(true);
    expect(await loadInstalledPluginRecords(fs)).toEqual([installed.record]);
    expect(fs.pathsUnder(`${installed.record.stagedPath}/`)).toContain(`${installed.record.stagedPath}/manifest.json`);
    expect(fs.pathsUnder("installed-plugins/packages/")).toEqual([]);
  });

  it("refuses a different plugin id and a same or older version before staging", async () => {
    const { fs, runtime, result: installed } = await installFixture();
    const wrongId = await updateInspection("2.1.0", { id: "org.chemdraft.other" });
    const sameVersion = await updateInspection("2.0.1");

    await expect(
      updateInstalledPluginPackage({
        runtime,
        fs,
        current: installedCatalogEntry(installed),
        inspection: wrongId,
        disabled: false,
        origin: ORIGIN,
        createWorker: () => createFakeWorker().handle
      })
    ).rejects.toMatchObject({ code: PluginInstallErrorCodes.UpdateIdMismatch });
    await expect(
      updateInstalledPluginPackage({
        runtime,
        fs,
        current: installedCatalogEntry(installed),
        inspection: sameVersion,
        disabled: false,
        origin: ORIGIN,
        createWorker: () => createFakeWorker().handle
      })
    ).rejects.toMatchObject({ code: PluginInstallErrorCodes.UpdateVersionNotNewer });

    expect(fs.pathsUnder("installed-plugins/packages/")).toEqual([]);
    expect(await loadInstalledPluginRecords(fs)).toEqual([installed.record]);
  });

  it.each(["packages", "PACKAGES"])(
    "refuses to stage beneath a legacy reserved-path record named %s",
    async (reservedId) => {
      const { fs, runtime, result: installed } = await installFixture();
      const inspection = await updateInspection();
      await saveInstalledPluginRecords(fs, [
        installed.record,
        {
          ...installed.record,
          id: reservedId,
          name: "Legacy reserved-path collision",
          stagedPath: `installed-plugins/${reservedId}`
        }
      ]);

      await expect(
        updateInstalledPluginPackage({
          runtime,
          fs,
          current: installedCatalogEntry(installed),
          inspection,
          disabled: false,
          origin: ORIGIN,
          createWorker: () => createFakeWorker().handle
        })
      ).rejects.toMatchObject({ code: PluginInstallErrorCodes.UpdateStateChanged });

      expect(runtime.host.getPlugin(PLUGIN_ID)?.manifest.version).toBe("2.0.1");
      expect(fs.pathsUnder("installed-plugins/packages/")).toEqual([]);
    }
  );

  it("restores the still-live old runtime when the atomic record commit fails", async () => {
    const { fs, runtime, result: installed, worker: oldWorker } = await installFixture();
    const inspection = await updateInspection();
    const candidateWorker = createFakeWorker();
    fs.failNextRename = true;

    await expect(
      updateInstalledPluginPackage({
        runtime,
        fs,
        current: installedCatalogEntry(installed),
        inspection,
        disabled: false,
        origin: ORIGIN,
        createWorker: () => candidateWorker.handle
      })
    ).rejects.toThrow(/kept the installed version/i);

    expect(runtime.host.getPlugin(PLUGIN_ID)?.manifest.version).toBe("2.0.1");
    expect(oldWorker.terminated()).toBe(false);
    expect(candidateWorker.terminated()).toBe(true);
    expect(await loadInstalledPluginRecords(fs)).toEqual([installed.record]);
    expect(fs.pathsUnder("installed-plugins/packages/")).toEqual([]);
  });

  it("preserves disabled state, but leaves the updated descriptor re-enableable", async () => {
    const { fs, runtime, result: installed } = await installFixture();
    runtime.unregisterPlugin(PLUGIN_ID);
    installed.descriptor.deactivate?.();
    const inspection = await updateInspection();
    const workers: ReturnType<typeof createFakeWorker>[] = [];

    const updated = await updateInstalledPluginPackage({
      runtime,
      fs,
      current: installedCatalogEntry(installed),
      inspection,
      disabled: true,
      origin: ORIGIN,
      createWorker: () => {
        const worker = createFakeWorker();
        workers.push(worker);
        return worker.handle;
      }
    });

    expect(runtime.host.getPlugin(PLUGIN_ID)).toBeUndefined();
    expect(workers).toHaveLength(1);
    expect(workers[0]?.terminated()).toBe(true);
    expect((await loadInstalledPluginRecords(fs))[0]?.version).toBe("2.1.0");

    updated.descriptor.activate?.();
    runtime.registerPlugin(updated.descriptor.manifest, updated.descriptor.options);
    await expect(runtime.host.invokeCommand(COMMAND_ID)).resolves.toMatchObject({ from: "installed" });
    expect(workers).toHaveLength(2);
    expect(runtime.host.getPlugin(PLUGIN_ID)?.manifest.version).toBe("2.1.0");
  });

  it("commits successfully and reports a diagnostic when old-directory cleanup fails", async () => {
    const { fs, runtime, result: installed } = await installFixture();
    const inspection = await updateInspection();
    fs.refusedRemovals.add(installed.record.stagedPath);

    const updated = await updateInstalledPluginPackage({
      runtime,
      fs,
      current: installedCatalogEntry(installed),
      inspection,
      disabled: false,
      origin: ORIGIN,
      createWorker: () => createFakeWorker().handle
    });

    expect(updated.record.version).toBe("2.1.0");
    expect(await loadInstalledPluginRecords(fs)).toEqual([updated.record]);
    expect(runtime.panels.getDiagnostics().at(-1)).toMatchObject({
      code: "installed-plugin-update-cleanup-failed"
    });
  });

  it("keeps the committed package when post-commit reporting itself fails", async () => {
    const { fs, runtime, result: installed } = await installFixture();
    const inspection = await updateInspection();
    // Force the cleanup handler to run, then make the diagnostic channel throw from inside it. The
    // record already names the new directory at that point, so escaping to the failure path would
    // delete the live payload and leave the catalog pointing at nothing.
    fs.refusedRemovals.add(installed.record.stagedPath);
    vi.spyOn(runtime.panels, "reportDiagnostic").mockImplementation(() => {
      throw new Error("Diagnostic channel unavailable");
    });

    const updated = await updateInstalledPluginPackage({
      runtime,
      fs,
      current: installedCatalogEntry(installed),
      inspection,
      disabled: false,
      origin: ORIGIN,
      createWorker: () => createFakeWorker().handle
    });

    expect(updated.record.version).toBe("2.1.0");
    expect(await loadInstalledPluginRecords(fs)).toEqual([updated.record]);
    expect(fs.pathsUnder(`${updated.record.stagedPath}/`).length).toBeGreaterThan(0);
    expect(runtime.host.getPlugin(PLUGIN_ID)?.manifest.version).toBe("2.1.0");
    vi.restoreAllMocks();
  });

  it("refuses to update when the catalog cannot be read, before staging anything", async () => {
    const { fs, runtime, result: installed } = await installFixture();
    const inspection = await updateInspection();
    // A catalog this build cannot parse cannot be rewritten without dropping the records it could
    // not read. Failing here beats failing after the runtime has already been swapped.
    await fs.writeTextFile(INSTALLED_PLUGINS_RECORD_FILE, "{ truncated");

    await expect(
      updateInstalledPluginPackage({
        runtime,
        fs,
        current: installedCatalogEntry(installed),
        inspection,
        disabled: false,
        origin: ORIGIN,
        createWorker: () => createFakeWorker().handle
      })
    ).rejects.toThrow(/Cannot read the installed-plugin list: .*; nothing was changed\./);

    expect(runtime.host.getPlugin(PLUGIN_ID)?.manifest.version).toBe(installed.record.version);
    expect(fs.pathsUnder(`installed-plugins/packages/${inspection.sourceChecksum}/`)).toEqual([]);
  });
});

describe("external-tool consent across installs and updates", () => {
  const toolPermissions = ["ui.menu", "ui.panel", "assistant.run", "native.execute"] as PluginManifest["permissions"];
  const plugin = { id: PLUGIN_ID, name: "Installable Test Plugin" };

  /**
   * A runtime whose external-tool engine keeps grants the way the native store does: by tool, plugin
   * id and install identity, with the identity read from the catalog when it is asked for.
   */
  function toolRuntime(fs: MemoryStagingFs) {
    const identityOf = async (pluginId: string): Promise<string> => {
      const record = (await loadInstalledPluginRecords(fs)).find(candidate => candidate.id === pluginId);
      return record
        ? `installed:${record.handoffInstallId ?? `legacy:${record.installedAt}:${record.sourceChecksum}`}`
        : "bundled";
    };
    const grants = new Set<string>();
    const engine = {
      status: vi.fn(async (tool: "claude" | "codex", _refresh?: boolean, pluginId = ""): Promise<ExternalToolStatus> => {
        const installId = await identityOf(pluginId);
        return {
          tool, publisher: "Anthropic", state: "installed", pinnedVersion: "1.0.0", pinnedDownloadBytes: 0, freeDiskBytes: null,
          canInstall: false, consented: grants.has(`${tool}\0${pluginId}\0${installId}`), probedAt: new Date(0).toISOString(), installId
        };
      }),
      consentSet: vi.fn(async (tool: string, pluginId: string, installId: string, granted: boolean) => {
        if (installId !== await identityOf(pluginId)) throw Object.assign(new Error(INSTALL_CHANGED_MESSAGE), { code: INSTALL_CHANGED });
        if (granted) grants.add(`${tool}\0${pluginId}\0${installId}`);
      }),
      consentClearPlugin: vi.fn(async (pluginId: string) => {
        for (const grant of [...grants]) if (grant.split("\0")[1] === pluginId) grants.delete(grant);
      }),
      runStart: vi.fn(async () => ({ runId: "run", pid: 1, cwd: "/tmp", startedAt: "now" })),
      runCancel: vi.fn(async () => undefined)
    } as unknown as ExternalToolsEngine;
    const runtime = createPluginRuntime({
      getActiveDocument: () => undefined,
      getSelection: () => ({ objectIds: [], molecules: [] }),
      externalToolsEngine: engine
    });
    const consent = vi.fn<ExternalToolsPresenter["consent"]>(async () => "granted");
    runtime.externalTools.attachPresenter({ consent, install: vi.fn() });
    const run = () => runtime.externalTools.run(plugin, {
      tool: "claude", conversationId: "conversation", prompt: "p", systemPrompt: "s", mcpSessionId: ""
    });
    return { runtime, engine, consent, run };
  }

  async function update(
    runtime: DesktopPluginRuntime,
    fs: MemoryStagingFs,
    current: Awaited<ReturnType<typeof installPluginPackage>>,
    version: string,
    permissions: PluginManifest["permissions"]
  ) {
    return updateInstalledPluginPackage({
      runtime, fs, current: installedCatalogEntry(current), disabled: false, origin: ORIGIN,
      inspection: await updateInspection(version, { permissions }),
      createWorker: () => createFakeWorker().handle
    });
  }

  it("saves a fresh install's grant for the install its prompt was shown for", async () => {
    const fs = new MemoryStagingFs();
    const t = toolRuntime(fs);
    // No earlier install: the catalog has no record of the plugin.
    expect(await loadInstalledPluginRecords(fs)).toEqual([]);
    const { result } = await installFixture({ fs, runtime: t.runtime, zip: await createPackage({ manifest: manifestDocument({ permissions: toolPermissions }) }) });
    expect(result.record.handoffInstallId).toEqual(expect.any(String));
    const installId = `installed:${result.record.handoffInstallId}`;

    await t.run();
    expect(t.consent).toHaveBeenCalledOnce();
    expect(t.consent.mock.calls[0]![1]).not.toHaveProperty("installId");
    expect(vi.mocked(t.engine.consentSet).mock.calls).toEqual([["claude", PLUGIN_ID, installId, true]]);
    expect(await t.engine.status("claude", true, PLUGIN_ID)).toMatchObject({ consented: true, installId });

    await t.run();
    expect(t.consent).toHaveBeenCalledOnce();
  });

  it("asks again after an update drops native.execute and a later one restores it, but not after an unrelated change", async () => {
    const fs = new MemoryStagingFs();
    const t = toolRuntime(fs);
    const { result } = await installFixture({ fs, runtime: t.runtime, zip: await createPackage({ manifest: manifestDocument({ permissions: toolPermissions }) }) });
    await t.run();
    expect(t.consent).toHaveBeenCalledTimes(1);

    // An unrelated permission change keeps the install, and with it the grant.
    const unrelated = await update(t.runtime, fs, result, "2.1.0", toolPermissions.filter(permission => permission !== "ui.panel"));
    expect(unrelated.record.handoffInstallId).toBe(result.record.handoffInstallId);
    await t.run();
    expect(t.consent).toHaveBeenCalledTimes(1);

    // The schema accepts no assistant.run without native.execute, so a package dropping native.execute
    // drops assistant.run with it.
    await expect(updateInspection("2.2.0", { permissions: toolPermissions.filter(permission => permission !== "native.execute") }))
      .rejects.toMatchObject({ code: PluginInstallErrorCodes.ManifestInvalid });
    const withoutTools = toolPermissions.filter(permission => permission !== "native.execute" && permission !== "assistant.run");
    const dropped = await update(t.runtime, fs, unrelated, "2.2.0", withoutTools);
    expect(dropped.record.handoffInstallId).toBeUndefined();
    expect(t.engine.consentClearPlugin).toHaveBeenCalledWith(PLUGIN_ID);
    const restored = await update(t.runtime, fs, dropped, "2.3.0", toolPermissions);
    expect(restored.record.handoffInstallId).toEqual(expect.any(String));
    expect(restored.record.handoffInstallId).not.toBe(result.record.handoffInstallId);

    await t.run();
    expect(t.consent).toHaveBeenCalledTimes(2);
  });
});

describe("installed app handoff lifecycle", () => {
  const id = "org.chemdraft.handoff.crystalBuilder";
  const permissions = ["apps.handoff", "native.execute", "ui.menu"] as const;
  const provenance = {
    source: "catalog" as const,
    repository: "jgassens/ChemDraft-CrystalBuilder-Plugin",
    checksumVerified: true
  };

  async function fixture() {
    const fs = new MemoryStagingFs();
    const rows = new Set([id, "org.chemdraft.other"]);
    const clearPlugin = vi.fn(async (pluginId: string) => { rows.delete(pluginId); });
    const runtime = createPluginRuntime({
      getActiveDocument: () => undefined,
      appHandoffConsents: { clearPlugin, list: async () => [], revoke: async () => [] }
    });
    const zip = await createPackage({
      manifest: manifestDocument({ id, permissions: [...permissions] })
    });
    return { fs, rows, clearPlugin, runtime, zip };
  }

  it("registers and reloads verified provenance, preserving consent on a retaining update and disable", async () => {
    const f = await fixture();
    const { result } = await installFixture({ ...f, provenance });
    expect(await loadInstalledPluginRecords(f.fs)).toEqual([expect.objectContaining(provenance)]);
    const inspection = await updateInspection("2.1.0", { id, permissions: [...permissions] });
    const updated = await updateInstalledPluginPackage({
      ...f, current: installedCatalogEntry(result), inspection, provenance, disabled: false,
      origin: ORIGIN, createWorker: () => createFakeWorker().handle
    });
    expect(updated.record).toMatchObject({ ...provenance, version: "2.1.0" });
    expect(updated.record.handoffInstallId).toBe(result.record.handoffInstallId);
    expect(await loadInstalledPluginRecords(f.fs)).toEqual([updated.record]);
    expect(f.clearPlugin).not.toHaveBeenCalled();
    expect(f.rows.has(id)).toBe(true);

    const reopened = createRuntime();
    const { installed, failures } = await loadInstalledPlugins({
      runtime: reopened, fs: f.fs, origin: ORIGIN, disabledIds: new Set([id]),
      createWorker: () => createFakeWorker().handle
    });
    expect(failures).toEqual([]);
    expect(reopened.host.getPlugin(id)).toBeUndefined();
    applyEnabledPlugins(reopened, new Set(), [installed[0].descriptor!]);
    expect(reopened.host.getPlugin(id)?.manifest.version).toBe("2.1.0");
    applyEnabledPlugins(reopened, new Set([id]), [installed[0].descriptor!]);
    expect(f.rows.has(id)).toBe(true);
  });

  it("rejects a checksum-verified sideload and a record with no provenance", async () => {
    const f = await fixture();
    await expect(installFixture({ ...f, provenance: { source: "sideload", checksumVerified: true } }))
      .rejects.toThrow(/official catalog repository/);
    await expect(installFixture(f)).rejects.toThrow(/official catalog repository/);
    expect(await loadInstalledPluginRecords(f.fs)).toEqual([]);
    expect(f.runtime.host.getPlugin(id)).toBeUndefined();
  });

  it("updates without consulting handoff consent when neither version declares it", async () => {
    const f = await fixture();
    const zip = await createPackage({ manifest: manifestDocument({ id }) });
    const { result } = await installFixture({ ...f, zip, provenance });
    f.clearPlugin.mockRejectedValue(new Error("Handoff consent store is unavailable"));
    const updated = await updateInstalledPluginPackage({
      ...f, current: installedCatalogEntry(result), inspection: await updateInspection("2.1.0", { id }),
      provenance, disabled: false, origin: ORIGIN, createWorker: () => createFakeWorker().handle
    });
    expect(f.clearPlugin).not.toHaveBeenCalled();
    expect(updated.record.version).toBe("2.1.0");
    expect(await loadInstalledPluginRecords(f.fs)).toEqual([updated.record]);
  });

  it.each([false, true])("clears only this plugin's rows when an update drops the permission (disabled=%s)", async disabled => {
    const f = await fixture();
    const { result } = await installFixture({ ...f, provenance });
    if (disabled) applyEnabledPlugins(f.runtime, new Set([id]), [result.descriptor]);
    const versionsAtCleanup: (string | undefined)[] = [];
    f.clearPlugin.mockImplementation(async pluginId => {
      versionsAtCleanup.push(f.runtime.host.getPlugin(pluginId)?.manifest.version);
      f.rows.delete(pluginId);
    });
    await updateInstalledPluginPackage({
      ...f, current: installedCatalogEntry(result), inspection: await updateInspection("2.1.0", { id }),
      provenance, disabled, origin: ORIGIN, createWorker: () => createFakeWorker().handle
    });
    expect(f.clearPlugin).toHaveBeenCalledExactlyOnceWith(id);
    // Cleanup runs after the catalog names the replacement.
    expect(versionsAtCleanup).toEqual([disabled ? undefined : "2.1.0"]);
    expect(await loadInstalledPluginRecords(f.fs)).toEqual([expect.objectContaining({ version: "2.1.0" })]);
    expect(f.rows).toEqual(new Set(["org.chemdraft.other"]));
    expect(f.runtime.host.getPlugin(id)?.manifest.version).toBe(disabled ? undefined : "2.1.0");
  });

  it("keeps a remembered refusal when the catalog commit of a permission-dropping update fails", async () => {
    const f = await fixture();
    const { result } = await installFixture({ ...f, provenance });
    // The remembered refusal for the installed version is the row the fixture keeps for this id.
    expect(f.rows.has(id)).toBe(true);
    f.fs.failNextRename = true;
    await expect(updateInstalledPluginPackage({
      ...f, current: installedCatalogEntry(result), inspection: await updateInspection("2.1.0", { id }),
      provenance, disabled: false, origin: ORIGIN, createWorker: () => createFakeWorker().handle
    })).rejects.toThrow(/kept the installed version/i);
    expect(f.clearPlugin).not.toHaveBeenCalled();
    expect(f.rows).toEqual(new Set([id, "org.chemdraft.other"]));
    expect(f.runtime.host.getPlugin(id)?.manifest.version).toBe("2.0.1");
    expect(await loadInstalledPluginRecords(f.fs)).toEqual([result.record]);
  });

  it("keeps the committed update and reports a diagnostic if clearing dropped consent fails", async () => {
    const f = await fixture();
    const { result } = await installFixture({ ...f, provenance });
    const report = vi.spyOn(f.runtime.panels, "reportDiagnostic");
    f.clearPlugin.mockRejectedValueOnce(new Error("Handoff consent store is unavailable"));
    const updated = await updateInstalledPluginPackage({
      ...f, current: installedCatalogEntry(result), inspection: await updateInspection("2.1.0", { id }),
      provenance, disabled: false, origin: ORIGIN, createWorker: () => createFakeWorker().handle
    });
    expect(f.clearPlugin).toHaveBeenCalledExactlyOnceWith(id);
    expect(report).toHaveBeenCalledWith("installed-plugin-update-handoff-consent-clear-failed",
      expect.stringMatching(/updated to 2\.1\.0 without app handoff, but its saved app handoff choices could not be deleted: Handoff consent store is unavailable/));
    expect(f.runtime.host.getPlugin(id)?.manifest.version).toBe("2.1.0");
    expect(await loadInstalledPluginRecords(f.fs)).toEqual([updated.record]);
    expect(updated.record.handoffInstallId).toBeUndefined();
  });

  const both = ["ui.menu", "ui.panel", "assistant.run", "apps.handoff", "native.execute"] as PluginManifest["permissions"];
  const handoffOnly = ["ui.menu", "ui.panel", "apps.handoff", "native.execute"] as PluginManifest["permissions"];
  const zipFor = (permissions: PluginManifest["permissions"]) =>
    createPackage({ manifest: manifestDocument({ id, version: "1.0.0", permissions }) });

  it("takes a new install ID when an update drops assistant.run, so restoring it cannot recover an old grant", async () => {
    const f = await fixture();
    const { runtime, fs } = f;
    const { result: first } = await installFixture({ ...f, zip: await zipFor(both), provenance });
    const firstId = first.record.handoffInstallId;
    expect(firstId).toEqual(expect.any(String));
    // Clearing the dropped permission's rows fails: the leftovers must still never count again.
    vi.spyOn(runtime.externalTools, "consentClearPlugin").mockRejectedValue(new Error("tool store is unavailable"));
    const report = vi.spyOn(runtime.panels, "reportDiagnostic");

    const dropped = await updateInstalledPluginPackage({
      runtime, fs, current: installedCatalogEntry(first), disabled: false, origin: ORIGIN,
      inspection: await updateInspection("2.0.0", { id, permissions: handoffOnly }),
      provenance, createWorker: () => createFakeWorker().handle
    });
    expect(report).toHaveBeenCalledWith("installed-plugin-update-external-tool-consent-clear-failed", expect.any(String));
    expect(dropped.record.handoffInstallId).toEqual(expect.any(String));
    expect(dropped.record.handoffInstallId).not.toBe(firstId);

    // An update that keeps what remains keeps its identity.
    const kept = await updateInstalledPluginPackage({
      runtime, fs, current: installedCatalogEntry(dropped), disabled: false, origin: ORIGIN,
      inspection: await updateInspection("2.1.0", { id, permissions: handoffOnly }),
      provenance, createWorker: () => createFakeWorker().handle
    });
    expect(kept.record.handoffInstallId).toBe(dropped.record.handoffInstallId);

    // Restoring the permission does not return to the identity the old grant was given to.
    const restored = await updateInstalledPluginPackage({
      runtime, fs, current: installedCatalogEntry(kept), disabled: false, origin: ORIGIN,
      inspection: await updateInspection("2.2.0", { id, permissions: both }),
      provenance, createWorker: () => createFakeWorker().handle
    });
    expect(restored.record.handoffInstallId).toBe(dropped.record.handoffInstallId);
    expect(restored.record.handoffInstallId).not.toBe(firstId);
  });

  it("clears the external-tool rows when an update drops assistant.run and keeps apps.handoff", async () => {
    const f = await fixture();
    const { runtime, fs } = f;
    const { result } = await installFixture({ ...f, zip: await zipFor(both), provenance });
    const clearTools = vi.spyOn(runtime.externalTools, "consentClearPlugin").mockResolvedValue();
    await updateInstalledPluginPackage({
      runtime, fs, current: installedCatalogEntry(result), disabled: false, origin: ORIGIN,
      inspection: await updateInspection("2.0.0", { id, permissions: handoffOnly }),
      provenance, createWorker: () => createFakeWorker().handle
    });
    expect(clearTools).toHaveBeenCalledExactlyOnceWith(id);
  });

  it("deletes all of the plugin's rows on uninstall after removing its registration and record", async () => {
    const f = await fixture();
    const { result } = await installFixture({ ...f, provenance });
    f.clearPlugin.mockImplementation(async pluginId => {
      expect(f.runtime.host.getPlugin(pluginId)).toBeUndefined();
      expect(await loadInstalledPluginRecords(f.fs)).toEqual([]);
      f.rows.delete(pluginId);
    });
    await uninstallPlugin({ ...f, pluginId: id, descriptor: result.descriptor });
    expect(f.clearPlugin).toHaveBeenCalledExactlyOnceWith(id);
    expect(f.rows).toEqual(new Set(["org.chemdraft.other"]));
  });

  it("reports a failed external-tool clear and a failed handoff clear together", async () => {
    const f = await fixture();
    const { result } = await installFixture({ ...f, provenance });
    vi.spyOn(f.runtime.externalTools, "consentClearPlugin").mockRejectedValueOnce(new Error("tool store is unavailable"));
    f.clearPlugin.mockRejectedValueOnce(new Error("handoff store is unavailable"));

    const failure = await uninstallPlugin({ ...f, pluginId: id, descriptor: result.descriptor })
      .then(() => undefined, (error: unknown) => error);

    expect(failure).toMatchObject({ code: PluginInstallErrorCodes.UninstallExternalToolConsentClearFailed });
    expect((failure as Error).message).toContain("external-tool permissions could not be deleted: tool store is unavailable");
    expect((failure as Error).message).toContain("app handoff consents could not be deleted: handoff store is unavailable");
    expect(isCommittedUninstallError(failure)).toBe(true);
    expect(await loadInstalledPluginRecords(f.fs)).toEqual([]);
  });

  it("assigns a new handoff install ID when reinstalling the same package after consent cleanup fails", async () => {
    const f = await fixture();
    const options = { ...f, provenance, installedAt: new Date("2026-11-24T00:00:00Z") };
    const { result: first } = await installFixture(options);
    f.clearPlugin.mockRejectedValueOnce(new Error("Handoff consent store is unavailable"));
    await expect(uninstallPlugin({ ...f, pluginId: id, descriptor: first.descriptor }))
      .rejects.toThrow(/was uninstalled, but its app handoff consents could not be deleted/);
    expect(f.rows.has(id)).toBe(true);
    const { result: next } = await installFixture(options);
    expect(next.record).toMatchObject({
      sourceChecksum: first.record.sourceChecksum,
      installedAt: first.record.installedAt,
      handoffInstallId: expect.any(String)
    });
    expect(next.record.handoffInstallId).not.toBe(first.record.handoffInstallId);
    expect(await loadInstalledPluginRecords(f.fs)).toEqual([next.record]);
  });
});

describe("uninstallPlugin path validation", () => {
  it("forgets a record whose recorded path is unsafe, without deleting anything", async () => {
    const { fs, runtime, result: installed, worker } = await installFixture();
    const removeDir = vi.spyOn(fs, "removeDir");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    // An id like "packages" collides with the update namespace; older builds could install it, and
    // the path validator rejects it. Refusing the whole uninstall on that basis is what makes the
    // entry unremovable: the catalog keeps resurrecting a plugin the user asked to remove, with no
    // path out from the UI. So the record goes, and only the file deletion is skipped. The unsafe path
    // is the one the list records: uninstall resolves the record from the list, not from its caller.
    const unsafeRecord = { ...installed.record, stagedPath: "installed-plugins/packages" };
    await saveInstalledPluginRecords(fs, [unsafeRecord]);
    await uninstallPlugin({
      runtime,
      fs,
      pluginId: PLUGIN_ID,
      record: unsafeRecord,
      descriptor: installed.descriptor
    });

    expect(await loadInstalledPluginRecords(fs)).toEqual([]);
    expect(runtime.host.getPlugin(PLUGIN_ID)).toBeUndefined();
    expect(worker.terminated()).toBe(true);
    // Critically, the rejected path is never handed to removeDir — that namespace holds every other
    // plugin's package directory.
    expect(removeDir).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();

    removeDir.mockRestore();
    warn.mockRestore();
  });

  it("forgets the record even when the package directory cannot be deleted", async () => {
    const { fs, runtime, result: installed, worker } = await installFixture();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fs.refusedRemovals.add(installed.record.stagedPath);

    // A locked file or a denied scope must not strand the record either; the next launch's orphan
    // sweep retries the directory once nothing points at it.
    await uninstallPlugin({
      runtime,
      fs,
      pluginId: PLUGIN_ID,
      record: installed.record,
      descriptor: installed.descriptor
    });

    expect(await loadInstalledPluginRecords(fs)).toEqual([]);
    expect(runtime.host.getPlugin(PLUGIN_ID)).toBeUndefined();
    expect(worker.terminated()).toBe(true);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("pruneOrphanedPluginPackages", () => {
  const liveRecord = (stagedPath: string) => ({
    id: "org.example.live",
    version: "1.0.0",
    name: "Live",
    stagedPath,
    sourceChecksum: "a".repeat(64),
    installedAt: "2026-07-25T12:00:00.000Z"
  });

  async function treeWithBoth(): Promise<{ fs: MemoryStagingFs; live: string; orphan: string }> {
    const fs = new MemoryStagingFs();
    const live = `installed-plugins/packages/${"a".repeat(64)}`;
    const orphan = `installed-plugins/packages/${"b".repeat(64)}`;
    await fs.writeTextFile(`${live}/manifest.json`, "{}");
    await fs.writeTextFile(`${orphan}/manifest.json`, "{}");
    // A legacy per-id install and the catalog file live outside the swept subtree.
    await fs.writeTextFile("installed-plugins/org.example.legacy/manifest.json", "{}");
    return { fs, live, orphan };
  }

  it("removes only checksum-addressed directories no record points at", async () => {
    const { fs, live, orphan } = await treeWithBoth();

    const removed = await pruneOrphanedPluginPackages(fs, {
      status: "loaded",
      records: [liveRecord(live)]
    });

    expect(removed).toEqual([orphan]);
    expect(fs.pathsUnder(`${live}/`)).toContain(`${live}/manifest.json`);
    expect(fs.pathsUnder(`${orphan}/`)).toEqual([]);
    expect(fs.pathsUnder("installed-plugins/org.example.legacy/")).toHaveLength(1);
  });

  it("refuses to delete anything when the catalog could not be trusted", async () => {
    const { fs, live, orphan } = await treeWithBoth();

    // loadInstalledPluginRecords reports an unreadable, truncated, or partially-invalid catalog as
    // "no records". Sweeping on that would destroy a healthy install's payload.
    const removed = await pruneOrphanedPluginPackages(fs, { status: "unreadable", records: [] });

    expect(removed).toEqual([]);
    expect(fs.pathsUnder(`${live}/`)).toHaveLength(1);
    expect(fs.pathsUnder(`${orphan}/`)).toHaveLength(1);
  });

  it("sweeps a genuinely absent catalog and tolerates stored-path drift", async () => {
    const { fs, live, orphan } = await treeWithBoth();
    expect(await pruneOrphanedPluginPackages(fs, { status: "absent", records: [] }))
      .toEqual(expect.arrayContaining([live, orphan]));

    const drifted = await treeWithBoth();
    // A trailing separator must not make a live directory look orphaned.
    expect(await pruneOrphanedPluginPackages(drifted.fs, {
      status: "loaded",
      records: [liveRecord(`${drifted.live}/`)]
    })).toEqual([drifted.orphan]);
    expect(drifted.fs.pathsUnder(`${drifted.live}/`)).toHaveLength(1);
  });

  it("sweeps nothing when a record points at the packages root or above it", async () => {
    // An older build could install an id that resolves to the packages root itself. Such a record
    // names no single child, so every child looks orphaned — and the sweep would delete the whole
    // subtree, including that record's own payload.
    for (const path of ["installed-plugins/packages", "installed-plugins/packages/", "installed-plugins"]) {
      const { fs, live, orphan } = await treeWithBoth();
      expect(await pruneOrphanedPluginPackages(fs, { status: "loaded", records: [liveRecord(path)] })).toEqual([]);
      expect(fs.pathsUnder(`${live}/`)).toHaveLength(1);
      expect(fs.pathsUnder(`${orphan}/`)).toHaveLength(1);
    }
  });

  it("keeps a directory alive for a record nested below it, and matches case-insensitively", async () => {
    const nested = await treeWithBoth();
    // A record pointing inside a package directory still makes that directory live.
    expect(
      await pruneOrphanedPluginPackages(nested.fs, {
        status: "loaded",
        records: [liveRecord(`${nested.live}/inner`)]
      })
    ).toEqual([nested.orphan]);
    expect(nested.fs.pathsUnder(`${nested.live}/`)).toHaveLength(1);

    const cased = await treeWithBoth();
    // The record and the directory listing can disagree in case on the case-insensitive filesystems
    // this ships on; a missed match here deletes a live payload.
    expect(
      await pruneOrphanedPluginPackages(cased.fs, {
        status: "loaded",
        records: [liveRecord(cased.live.toUpperCase())]
      })
    ).toEqual([cased.orphan]);
    expect(cased.fs.pathsUnder(`${cased.live}/`)).toHaveLength(1);
  });

  it("never throws when a directory resists removal", async () => {
    const fs = new MemoryStagingFs();
    const stubborn = `installed-plugins/packages/${"c".repeat(64)}`;
    await fs.writeTextFile(`${stubborn}/manifest.json`, "{}");
    fs.refusedRemovals.add(stubborn);

    await expect(pruneOrphanedPluginPackages(fs, { status: "absent", records: [] })).resolves.toEqual([]);
    expect(fs.pathsUnder(`${stubborn}/`)).toHaveLength(1);
  });
});

describe("uninstallPlugin", () => {
  // Criterion 5
  it("always attempts consent cleanup, and a cleanup failure finishes the uninstall but is reported with its own code", async () => {
    const { fs, runtime, result, worker } = await installFixture();
    expect(runtime.host.getPlugin(PLUGIN_ID)).toBeDefined();
    const clearConsent = vi
      .spyOn(runtime.externalTools, "consentClearPlugin")
      .mockRejectedValueOnce(new Error("consents.json could not be written"));
    const cancelRuns = vi.spyOn(runtime.externalTools, "cancelAllForPlugin");

    const failure = await uninstallPlugin({ runtime, fs, pluginId: PLUGIN_ID, descriptor: result.descriptor })
      .then(() => undefined, (error: unknown) => error);

    expect(failure).toBeInstanceOf(PluginInstallError);
    expect(failure).toMatchObject({
      code: "PLUGIN_UNINSTALL_EXTERNAL_TOOL_CONSENT_CLEAR_FAILED",
      message: expect.stringContaining("was uninstalled, but its external-tool permissions could not be deleted: consents.json could not be written")
    });
    expect(isCommittedUninstallError(failure)).toBe(true);
    expect(clearConsent).toHaveBeenCalledWith(PLUGIN_ID);
    expect(cancelRuns).toHaveBeenCalledWith(PLUGIN_ID);
    expect(worker.terminated()).toBe(true);
    expect(runtime.host.getPlugin(PLUGIN_ID)).toBeUndefined();
    expect(runtime.host.commands.has(COMMAND_ID)).toBe(false);
    expect(runtime.host.listMenuContributions().some((menu) => menu.contribution.commandId === COMMAND_ID)).toBe(false);
    expect(fs.pathsUnder(`installed-plugins/${PLUGIN_ID}/`)).toEqual([]);
    expect(await loadInstalledPluginRecords(fs)).toEqual([]);
  });

  it("clears external-tool consent for a plugin that can hold it", async () => {
    const zip = await createPackage({
      manifest: manifestDocument({ permissions: ["ui.menu", "ui.panel", "assistant.run", "native.execute"] })
    });
    const { fs, runtime, result } = await installFixture({ zip });
    const clearConsent = vi.spyOn(runtime.externalTools, "consentClearPlugin");

    await uninstallPlugin({ runtime, fs, pluginId: PLUGIN_ID, descriptor: result.descriptor });

    expect(clearConsent).toHaveBeenCalledWith(PLUGIN_ID);
  });

  it("clears consent granted before an update removed assistant.run", async () => {
    const zip = await createPackage({
      manifest: manifestDocument({ version: "1.0.0", permissions: ["ui.menu", "ui.panel", "assistant.run", "native.execute"] })
    });
    const { fs, runtime, result: installed } = await installFixture({ zip });
    const clearConsent = vi.spyOn(runtime.externalTools, "consentClearPlugin");
    const inspection = await updateInspection("2.0.0", { permissions: ["ui.menu", "ui.panel"] });
    const updated = await updateInstalledPluginPackage({
      runtime,
      fs,
      current: installedCatalogEntry(installed),
      inspection,
      disabled: false,
      origin: ORIGIN,
      createWorker: () => createFakeWorker().handle
    });

    expect(updated.descriptor.manifest.permissions).not.toContain("assistant.run");
    await uninstallPlugin({
      runtime,
      fs,
      pluginId: PLUGIN_ID,
      record: updated.record,
      descriptor: updated.descriptor
    });

    expect(clearConsent).toHaveBeenCalledWith(PLUGIN_ID);
  });

  it("reports a failed external-tool consent clear only after the runtime, package and catalog are gone", async () => {
    const zip = await createPackage({
      manifest: manifestDocument({ permissions: ["ui.menu", "ui.panel", "assistant.run", "native.execute"] })
    });
    const { fs, runtime, result, worker } = await installFixture({ zip });
    // Captured when the clear runs and checked once the uninstall has settled, so the checks cannot
    // become part of the failure the uninstall reports.
    let atClear: { registered: boolean; records: unknown } | undefined;
    const clearConsent = vi
      .spyOn(runtime.externalTools, "consentClearPlugin")
      .mockImplementationOnce(async () => {
        atClear = { registered: runtime.host.getPlugin(PLUGIN_ID) !== undefined, records: await loadInstalledPluginRecords(fs) };
        throw new Error("consents.json could not be written");
      });

    await expect(uninstallPlugin({ runtime, fs, pluginId: PLUGIN_ID, descriptor: result.descriptor }))
      .rejects.toMatchObject({ code: PluginInstallErrorCodes.UninstallExternalToolConsentClearFailed });

    expect(clearConsent).toHaveBeenCalledWith(PLUGIN_ID);
    expect(atClear).toEqual({ registered: false, records: [] });
    expect(worker.terminated()).toBe(true);
    expect(runtime.host.commands.has(COMMAND_ID)).toBe(false);
    expect(fs.pathsUnder(`installed-plugins/${PLUGIN_ID}/`)).toEqual([]);
  });

  it("binds a package that declares assistant.run to its own install, and keeps that binding across a retaining update", async () => {
    const permissions = ["ui.menu", "ui.panel", "assistant.run", "native.execute"] as PluginManifest["permissions"];
    const zip = await createPackage({ manifest: manifestDocument({ permissions }) });
    const { fs, runtime, result } = await installFixture({ zip });
    expect(result.record.handoffInstallId).toEqual(expect.any(String));

    const kept = await updateInstalledPluginPackage({
      runtime, fs, current: installedCatalogEntry(result), disabled: false, origin: ORIGIN,
      inspection: await updateInspection("2.1.0", { permissions }),
      createWorker: () => createFakeWorker().handle
    });
    expect(kept.record.handoffInstallId).toBe(result.record.handoffInstallId);

    const reinstalled = await installFixture({ zip, fs: new MemoryStagingFs() });
    expect(reinstalled.result.record.handoffInstallId).toEqual(expect.any(String));
    expect(reinstalled.result.record.handoffInstallId).not.toBe(result.record.handoffInstallId);
  });

  it("leaves the terminated bridge inert, so nothing can arrive from the plugin afterwards", async () => {
    const { fs, runtime, result } = await installFixture();

    await uninstallPlugin({ runtime, fs, pluginId: PLUGIN_ID, descriptor: result.descriptor });

    // M34's teardown contract, restated at the uninstall boundary: no further invocation is possible.
    await expect(result.descriptor.bridge.invokeCommand(COMMAND_ID, {} as never)).rejects.toThrow(/terminated/i);
  });

  it("is safe when the plugin is already disabled (not registered)", async () => {
    const { fs, runtime, result } = await installFixture();
    runtime.host.unregisterPlugin(PLUGIN_ID);

    await expect(
      uninstallPlugin({ runtime, fs, pluginId: PLUGIN_ID, descriptor: result.descriptor })
    ).resolves.toBeUndefined();
    expect(await loadInstalledPluginRecords(fs)).toEqual([]);
  });

  it("removes the exact checksum-addressed directory recorded by an updated install", async () => {
    const { fs, runtime, result: installed } = await installFixture();
    const inspection = await updateInspection();
    const updated = await updateInstalledPluginPackage({
      runtime,
      fs,
      current: installedCatalogEntry(installed),
      inspection,
      disabled: false,
      origin: ORIGIN,
      createWorker: () => createFakeWorker().handle
    });

    await uninstallPlugin({
      runtime,
      fs,
      pluginId: PLUGIN_ID,
      record: updated.record,
      descriptor: updated.descriptor
    });

    expect(fs.pathsUnder(`${updated.record.stagedPath}/`)).toEqual([]);
    expect(await loadInstalledPluginRecords(fs)).toEqual([]);
  });
});

describe("plugin storage lifecycle", () => {
  const files = new Map<string, string>();

  beforeEach(() => {
    files.clear();
    storageInvoke.mockReset();
    storageInvoke.mockImplementation(async (command: string, args: { pluginId: string; contents?: string }) => {
      if (command === "plugin_storage_read") return files.get(args.pluginId) ?? null;
      if (command === "plugin_storage_write") files.set(args.pluginId, args.contents!);
      if (command === "plugin_storage_delete") files.delete(args.pluginId);
    });
    vi.stubGlobal("__TAURI_INTERNALS__", {});
  });

  afterEach(async () => {
    storageInvoke.mockResolvedValue(undefined);
    await deletePersistentPluginStorage(PLUGIN_ID);
    vi.unstubAllGlobals();
  });

  async function installWithStorage() {
    const runtime = createRuntime(createPersistentPluginStorage);
    const zip = await createPackage({
      manifest: manifestDocument({ permissions: ["ui.menu", "ui.panel", "plugin.storage"] })
    });
    return { ...(await installFixture({ runtime, zip })), zip };
  }

  it("uninstalls then reinstalls in the same host with empty storage on disk and in its retained cache", async () => {
    const { fs, runtime, result, zip } = await installWithStorage();
    files.set(PLUGIN_ID, '{"setupDone":true}');
    const storage = runtime.host.getStorage(PLUGIN_ID);
    expect(await storage.get("setupDone")).toBe(true);
    // Leave a debounced write pending: it must not recreate storage after uninstall.
    await storage.set("pending", "old settings");
    await uninstallPlugin({ runtime, fs, pluginId: PLUGIN_ID, descriptor: result.descriptor });
    expect(files.has(PLUGIN_ID)).toBe(false);
    expect(storageInvoke).toHaveBeenCalledWith("plugin_storage_delete", { pluginId: PLUGIN_ID });

    await installFixture({ fs, runtime, zip });
    expect(runtime.host.getStorage(PLUGIN_ID)).toBe(storage);
    expect(await storage.listKeys()).toEqual([]);
    expect(await storage.get("setupDone")).toBeUndefined();
    await storage.set("newSetup", true);
    await vi.waitFor(() => expect(files.get(PLUGIN_ID)).toBe('{"newSetup":true}'));
  });

  it.each(["installed", "bundled", "registered"] as const)(
    "keeps shared storage when a case-colliding %s plugin remains, even when disabled",
    async (kind) => {
      const { fs, runtime, result, worker } = await installWithStorage();
      const otherId = PLUGIN_ID.toUpperCase();
      const other = bundledCopy();
      other.manifest.id = otherId;
      if (kind === "installed") {
        // Disabled or unloadable installs are absent from the runtime, but still own storage.
        await saveInstalledPluginRecords(fs, [result.record, { ...result.record, id: otherId }]);
      } else if (kind === "registered") {
        other.manifest.contributes.commands = [];
        other.manifest.contributes.menus = [];
        other.manifest.contributes.panels = [];
        runtime.registerPlugin(other.manifest, { commandHandlers: {} });
      }
      files.set(PLUGIN_ID, '{"setupDone":true}');
      const storage = runtime.host.getStorage(PLUGIN_ID);
      expect(await storage.get("setupDone")).toBe(true);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        await uninstallPlugin({
          runtime, fs, pluginId: PLUGIN_ID, descriptor: result.descriptor,
          bundledPlugins: kind === "bundled" ? [other] : []
        });
        expect(storageInvoke.mock.calls.some(([command]) => command === "plugin_storage_delete")).toBe(false);
        expect(files.get(PLUGIN_ID)).toBe('{"setupDone":true}');
        expect(await storage.get("setupDone")).toBe(true);
        expect(worker.terminated()).toBe(true);
        expect(runtime.host.getPlugin(PLUGIN_ID)).toBeUndefined();
        expect((await loadInstalledPluginRecords(fs)).some((record) => record.id === PLUGIN_ID)).toBe(false);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining("case-insensitive"));
        expect(warn).toHaveBeenCalledWith(expect.stringContaining(otherId));
      } finally {
        warn.mockRestore();
      }
    }
  );

  it("keeps stored and cached settings through an update", async () => {
    const { fs, runtime, result } = await installWithStorage();
    files.set(PLUGIN_ID, '{"setupDone":true}');
    const storage = runtime.host.getStorage(PLUGIN_ID);
    expect(await storage.get("setupDone")).toBe(true);
    await storage.set("provider", "chosen");
    const inspection = await updateInspection("2.1.0", { permissions: ["ui.menu", "ui.panel", "plugin.storage"] });
    await updateInstalledPluginPackage({
      runtime, fs, current: installedCatalogEntry(result), inspection, disabled: false,
      origin: ORIGIN, createWorker: () => createFakeWorker().handle
    });
    expect(await runtime.host.getStorage(PLUGIN_ID).get("provider")).toBe("chosen");
    await vi.waitFor(() => expect(JSON.parse(files.get(PLUGIN_ID)!)).toEqual({ setupDone: true, provider: "chosen" }));
    expect(storageInvoke.mock.calls.some(([command]) => command === "plugin_storage_delete")).toBe(false);
  });

  it.each([false, true])("keeps storage when returning the id to a bundled plugin (disabled: %s)", async (disabled) => {
    const runtime = createRuntime(createPersistentPluginStorage);
    const bundled = bundledCopy();
    bundled.manifest.permissions.push("plugin.storage");
    runtime.registerPlugin(bundled.manifest, bundled.options);
    files.set(PLUGIN_ID, '{"setupDone":true}');
    const storage = runtime.host.getStorage(PLUGIN_ID);
    expect(await storage.get("setupDone")).toBe(true);
    const zip = await createPackage({ manifest: manifestDocument({ permissions: ["ui.menu", "ui.panel", "plugin.storage"] }) });
    const { fs, result } = await installFixture({ runtime, zip, replaces: bundled });
    expect(await runtime.host.getStorage(PLUGIN_ID).get("setupDone")).toBe(true);
    await storage.set("provider", "chosen");
    await uninstallPlugin({
      runtime, fs, pluginId: PLUGIN_ID, descriptor: result.descriptor,
      restores: bundled as never, disabledIds: new Set(disabled ? [PLUGIN_ID] : [])
    });
    if (disabled) runtime.registerPlugin(bundled.manifest, bundled.options);
    expect(runtime.host.getStorage(PLUGIN_ID)).toBe(storage);
    expect(await storage.get("provider")).toBe("chosen");
    await vi.waitFor(() => expect(JSON.parse(files.get(PLUGIN_ID)!)).toEqual({ setupDone: true, provider: "chosen" }));
    expect(storageInvoke.mock.calls.some(([command]) => command === "plugin_storage_delete")).toBe(false);
  });

  it("reports the external-tool consent code when settings deletion fails after a failed consent clear", async () => {
    const { fs, runtime, result } = await installWithStorage();
    vi.spyOn(runtime.externalTools, "consentClearPlugin").mockRejectedValueOnce(new Error("tool store is unavailable"));
    const originalInvoke = storageInvoke.getMockImplementation()!;
    storageInvoke.mockImplementation((command, args) => {
      if (command !== "plugin_storage_delete") return originalInvoke(command, args);
      throw new Error("storage.json: permission denied");
    });
    const failure = await uninstallPlugin({ runtime, fs, pluginId: PLUGIN_ID, descriptor: result.descriptor })
      .then(() => undefined, (error: unknown) => error);
    expect(failure).toMatchObject({ code: PluginInstallErrorCodes.UninstallExternalToolConsentClearFailed });
    expect((failure as Error).message).toContain("tool store is unavailable");
    expect((failure as Error).message).toContain("stored settings could not be deleted: storage.json: permission denied");
    expect(isCommittedUninstallError(failure)).toBe(true);
  });

  it("reports a storage deletion failure after completing runtime, package, catalog, and consent cleanup", async () => {
    const { fs, runtime, result, worker } = await installWithStorage();
    const clearConsent = vi.spyOn(runtime.externalTools, "consentClearPlugin");
    const originalInvoke = storageInvoke.getMockImplementation()!;
    storageInvoke.mockImplementation((command, args) => {
      if (command !== "plugin_storage_delete") return originalInvoke(command, args);
      expect(worker.terminated()).toBe(true);
      expect(runtime.host.getPlugin(PLUGIN_ID)).toBeUndefined();
      throw new Error("storage.json: permission denied");
    });
    await expect(uninstallPlugin({ runtime, fs, pluginId: PLUGIN_ID, descriptor: result.descriptor }))
      .rejects.toMatchObject({
        code: PluginInstallErrorCodes.UninstallStorageDeleteFailed,
        message: expect.stringContaining("was uninstalled, but its stored settings could not be deleted: storage.json: permission denied")
      });
    expect(clearConsent).toHaveBeenCalledWith(PLUGIN_ID);
    expect(await loadInstalledPluginRecords(fs)).toEqual([]);
    expect(fs.pathsUnder(`${result.record.stagedPath}/`)).toEqual([]);
  });
});

describe("installed plugin setup", () => {
  const setupCommand = pluginSetupCommandId(PLUGIN_ID);
  const apiVersion = "^0.1.29";

  it("exposes the retryable teardown error through the plugin host package", () => {
    expect(new PluginSetupTeardownPendingError()).toMatchObject({ name: "PluginSetupTeardownPendingError", retryable: true });
  });

  it("returns committed install and update records independently of a pending setup hook", async () => {
    const zip = await createPackage({ manifest: manifestDocument({ apiVersion, setup: true }) });
    const setup = deferred<void>();
    const onSetup = vi.fn(() => setup.promise);
    const { fs, runtime, result } = await installFixture({ zip, worker: { apiVersion, onSetup } });
    expect(await loadInstalledPluginRecords(fs)).toEqual([result.record]);
    const installing = runInstalledPluginSetup(runtime, result.descriptor);
    await vi.waitFor(() => expect(onSetup).toHaveBeenCalledOnce());
    const updated = await updateInstalledPluginPackage({
      runtime, fs, current: installedCatalogEntry(result), origin: ORIGIN, disabled: false,
      inspection: await updateInspection("2.1.0", { apiVersion, setup: true }),
      createWorker: () => createFakeWorker({ apiVersion, onSetup }).handle
    });
    expect(await loadInstalledPluginRecords(fs)).toEqual([updated.record]);
    const updating = runInstalledPluginSetup(runtime, updated.descriptor);
    await vi.waitFor(() => expect(onSetup).toHaveBeenCalledTimes(2));
    expect(runtime.host.isPluginSetupRunning(PLUGIN_ID)).toBe(true);
    setup.resolve();
    await Promise.all([installing, updating]);
  });

  it("starts after the install is recorded, skips completed versions on restart, and reruns by command", async () => {
    const fs = new MemoryStagingFs();
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); }
    };
    const runtime = createPluginRuntime({ getActiveDocument: () => undefined, setupStore: createPluginSetupStore(storage) });
    storage.setItem(`chemdraft.plugins.setup.${PLUGIN_ID}`, '["0.9.0"]');
    expect(createPluginSetupStore(storage).get(PLUGIN_ID, "0.9.0")).toBe("complete");
    const onSetup = vi.fn(async () => {
      const records = await loadInstalledPluginRecords(fs);
      expect(records.some(record => record.id === PLUGIN_ID)).toBe(true);
    });
    const zip = await createPackage({ manifest: manifestDocument({ apiVersion, setup: true }) });
    const { result } = await installFixture({ fs, runtime, zip, worker: { apiVersion, onSetup } });
    await runInstalledPluginSetup(runtime, result.descriptor);
    expect(createPluginSetupStore(storage).get(PLUGIN_ID, "0.9.0")).toBe("complete");
    expect(onSetup).toHaveBeenCalledTimes(1);
    expect(runtime.host.commands.get(setupCommand)?.title).toBe("Set Up Installable Test Plugin…");
    await expect(runtime.invokeCommand(setupCommand)).resolves.toBe("complete");
    expect(onSetup).toHaveBeenCalledTimes(2);

    const restarted = createPluginRuntime({ getActiveDocument: () => undefined, setupStore: createPluginSetupStore(storage) });
    const reload = await loadInstalledPlugins({
      runtime: restarted, fs, origin: ORIGIN,
      createWorker: () => createFakeWorker({ apiVersion, onSetup }).handle
    });
    expect(reload.failures).toEqual([]);
    expect(onSetup).toHaveBeenCalledTimes(2);

    const inspection = await updateInspection("2.1.0", { apiVersion, setup: true });
    const latest = await updateInstalledPluginPackage({
      runtime: restarted, fs, current: reload.installed[0]!, inspection, origin: ORIGIN, disabled: false,
      createWorker: () => createFakeWorker({ apiVersion, onSetup }).handle
    });
    await runInstalledPluginSetup(restarted, latest.descriptor);
    expect(onSetup).toHaveBeenCalledTimes(3);
    expect(createPluginSetupStore(storage).get(PLUGIN_ID, latest.record.version)).toBe("complete");
    await uninstallPlugin({ fs, runtime: restarted, pluginId: PLUGIN_ID, record: latest.record, descriptor: latest.descriptor });
    expect(createPluginSetupStore(storage).get(PLUGIN_ID, latest.record.version)).toBeUndefined();
  });

  it("keeps a package installed after a setup error and retries on startup and enable", async () => {
    const onSetup = vi.fn().mockRejectedValueOnce(new Error("setup failed")).mockRejectedValueOnce(new Error("still failing"));
    const zip = await createPackage({ manifest: manifestDocument({ apiVersion, setup: true }) });
    const { fs, result, runtime } = await installFixture({ zip, worker: { apiVersion, onSetup } });
    await runInstalledPluginSetup(runtime, result.descriptor);
    expect(onSetup).toHaveBeenCalledTimes(1);
    expect(await loadInstalledPluginRecords(fs)).toEqual([result.record]);
    await expect(runtime.invokeCommand(COMMAND_ID)).resolves.toEqual({ from: "installed" });

    const restarted = createRuntime();
    const { installed, failures } = await loadInstalledPlugins({
      runtime: restarted, fs, origin: ORIGIN, createWorker: () => createFakeWorker({ apiVersion, onSetup }).handle
    });
    expect(failures).toEqual([]);
    await vi.waitFor(() => expect(restarted.panels.getDiagnostics()).toContainEqual(expect.objectContaining({
      code: "installed-plugin-setup-failed", message: expect.stringContaining("still failing")
    })));
    const descriptors = [installed[0]!.descriptor!];
    applyEnabledPlugins(restarted, new Set([PLUGIN_ID]), descriptors);
    expect(restarted.host.commands.has(setupCommand)).toBe(false);
    applyEnabledPlugins(restarted, new Set(), descriptors);
    await vi.waitFor(() => expect(onSetup).toHaveBeenCalledTimes(3));
  });
});

describe("loadInstalledPlugins (persistence across restart)", () => {
  // Criterion 6
  it("reloads and re-registers an install into a fresh runtime", async () => {
    const { fs } = await installFixture();

    // A "restart": brand-new runtime, same staged files and records.
    const restarted = createRuntime();
    const { installed, failures } = await loadInstalledPlugins({
      runtime: restarted,
      fs,
      origin: ORIGIN,
      createWorker: () => createFakeWorker().handle
    });

    expect(failures).toEqual([]);
    expect(installed).toHaveLength(1);
    expect(installed[0].record.id).toBe(PLUGIN_ID);
    expect(installed[0].manifest.name).toBe("Installable Test Plugin");
    expect(restarted.host.getPlugin(PLUGIN_ID)).toBeDefined();
    expect(restarted.host.commands.has(COMMAND_ID)).toBe(true);
  });

  it("reloads a checksum-addressed updated package from the record's exact path", async () => {
    const { fs, runtime, result: installed } = await installFixture();
    const inspection = await updateInspection();
    const updated = await updateInstalledPluginPackage({
      runtime,
      fs,
      current: installedCatalogEntry(installed),
      inspection,
      disabled: false,
      origin: ORIGIN,
      createWorker: () => createFakeWorker().handle
    });
    const restarted = createRuntime();

    const { installed: reloaded, failures } = await loadInstalledPlugins({
      runtime: restarted,
      fs,
      origin: ORIGIN,
      createWorker: () => createFakeWorker().handle
    });

    expect(failures).toEqual([]);
    expect(reloaded[0]?.record).toEqual(updated.record);
    expect(reloaded[0]?.descriptor?.entryUrl.toString()).toBe(
      `tauri://localhost/installed-plugins/packages/${inspection.sourceChecksum}/entry.js`
    );
    expect(restarted.host.getPlugin(PLUGIN_ID)?.manifest.version).toBe("2.1.0");
  });

  it("keeps an installed-but-disabled plugin listed and re-enableable, without spawning its worker", async () => {
    const { fs } = await installFixture();
    const restarted = createRuntime();
    let workersCreated = 0;

    const { installed } = await loadInstalledPlugins({
      runtime: restarted,
      fs,
      origin: ORIGIN,
      disabledIds: new Set([PLUGIN_ID]),
      createWorker: () => {
        workersCreated += 1;
        return createFakeWorker().handle;
      }
    });

    // Listed, but not live — and it cost nothing to list.
    expect(installed).toHaveLength(1);
    expect(restarted.host.getPlugin(PLUGIN_ID)).toBeUndefined();
    expect(workersCreated).toBe(0);

    // Re-enableable *with its real handlers*: the descriptor existed all along.
    const descriptor = installed[0].descriptor;
    expect(descriptor).toBeDefined();
    expect(Object.keys(descriptor!.options.commandHandlers ?? {})).toEqual([COMMAND_ID]);
    restarted.host.registerPlugin(descriptor!.manifest, descriptor!.options);
    expect(restarted.host.getPlugin(PLUGIN_ID)).toBeDefined();
  });

  it("reports a broken install instead of throwing, so one bad plugin cannot stop startup", async () => {
    const { fs } = await installFixture();
    // The staged files vanished (a manual delete, a failed sync) but the record survives.
    await fs.removeDir(`installed-plugins/${PLUGIN_ID}`);

    const restarted = createRuntime();
    const { installed, failures } = await loadInstalledPlugins({
      runtime: restarted,
      fs,
      origin: ORIGIN,
      createWorker: () => createFakeWorker().handle
    });

    expect(installed).toEqual([]);
    expect(failures).toHaveLength(1);
    expect(failures[0].record.id).toBe(PLUGIN_ID);
    expect(failures[0].message).toMatch(/missing or incomplete/i);
    // No manifest could be read, so the manager falls back to the record and shows the raw message.
    expect(failures[0].manifest).toBeUndefined();
    expect(failures[0].reason).toBe(failures[0].message);
  });

  it("reports a newer-apiVersion install with a short reason, registers nothing, and can be uninstalled and replaced", async () => {
    // Recorded by a build with a newer plugin API (the user then went back to this one).
    const newerHost = "0.2.5";
    const zip = await createPackage({ manifest: manifestDocument({ apiVersion: "^0.2.0" }) });
    const fs = new MemoryStagingFs();
    await installPluginPackage({
      runtime: createRuntime(),
      fs,
      inspection: await inspectPluginPackage({ zipBytes: zip, sidecar: await sidecarFor(zip), hostApiVersion: newerHost }),
      origin: ORIGIN,
      hostApiVersion: newerHost,
      createWorker: () => createFakeWorker({ apiVersion: "^0.2.0" }).handle
    });

    const restarted = createRuntime();
    const { installed, failures } = await loadInstalledPlugins({
      runtime: restarted,
      fs,
      origin: ORIGIN,
      createWorker: () => createFakeWorker({ apiVersion: "^0.2.0" }).handle
    });

    expect(installed).toEqual([]);
    expect(failures).toHaveLength(1);
    expect(failures[0].reason).toBe(`Needs plugin API 0.2.0; this ChemDraft supports ${PluginApiVersion}.`);
    expect(failures[0].manifest?.name).toBe("Installable Test Plugin");
    expect(failures[0].message).toMatch(/incompatible with host API version/);
    // Fail-closed: nothing registered, no command, no menu.
    expect(restarted.host.getPlugin(PLUGIN_ID)).toBeUndefined();
    expect(restarted.host.commands.has(COMMAND_ID)).toBe(false);

    // The record blocks a reinstall until it is uninstalled.
    await expect(installFixture({ fs, runtime: restarted })).rejects.toMatchObject({
      code: PluginInstallErrorCodes.DuplicateId
    });

    await uninstallPlugin({ runtime: restarted, fs, pluginId: PLUGIN_ID, record: failures[0].record });
    expect(await loadInstalledPluginRecords(fs)).toEqual([]);
    expect(fs.pathsUnder(failures[0].record.stagedPath)).toEqual([]);

    const { result } = await installFixture({ fs, runtime: restarted });
    expect(result.record.id).toBe(PLUGIN_ID);
    expect(restarted.host.commands.has(COMMAND_ID)).toBe(true);
  });

  it("reports a load failure that is not about the API version with its real message", async () => {
    const { fs } = await installFixture();

    const restarted = createRuntime();
    const { installed, failures } = await loadInstalledPlugins({
      runtime: restarted,
      fs,
      origin: ORIGIN,
      // The entry starts but speaks a worker protocol this build does not.
      createWorker: () => createFakeWorker({ protocolVersion: PLUGIN_WORKER_PROTOCOL_VERSION + 1 }).handle
    });

    expect(installed).toEqual([]);
    expect(failures).toHaveLength(1);
    expect(failures[0].manifest?.name).toBe("Installable Test Plugin");
    // No API-version wording is invented for it: the manager shows what actually went wrong.
    expect(failures[0].message).not.toMatch(/API version/i);
    expect(failures[0].reason).toBe(failures[0].message);
    expect(restarted.host.getPlugin(PLUGIN_ID)).toBeUndefined();
  });

  it("uninstalling a record that never loaded leaves a bundled plugin with the same id registered, but clears the id's permissions", async () => {
    // Recorded by a build with a newer plugin API; this build bundles a plugin with the same id.
    const newerHost = "0.2.5";
    const zip = await createPackage({ manifest: manifestDocument({ apiVersion: "^0.2.0" }) });
    const fs = new MemoryStagingFs();
    await installPluginPackage({
      runtime: createRuntime(),
      fs,
      inspection: await inspectPluginPackage({ zipBytes: zip, sidecar: await sidecarFor(zip), hostApiVersion: newerHost }),
      origin: ORIGIN,
      hostApiVersion: newerHost,
      createWorker: () => createFakeWorker({ apiVersion: "^0.2.0" }).handle
    });

    const clearHandoffConsents = vi.fn(async () => {});
    const runtime = createPluginRuntime({
      getActiveDocument: () => undefined,
      getSelection: () => ({ objectIds: [], molecules: [] }),
      appHandoffConsents: { clearPlugin: clearHandoffConsents } as never
    });
    let deactivations = 0;
    let activations = 0;
    const bundled = {
      ...bundledCopy(),
      deactivate: () => { deactivations += 1; },
      activate: () => { activations += 1; }
    };
    runtime.registerPlugin(bundled.manifest, bundled.options);
    const live = runtime.host.getPlugin(PLUGIN_ID);
    const { failures } = await loadInstalledPlugins({
      runtime,
      fs,
      origin: ORIGIN,
      replacements: [bundled as never],
      createWorker: () => createFakeWorker({ apiVersion: "^0.2.0" }).handle
    });
    expect(failures).toHaveLength(1);
    expect(runtime.host.getPlugin(PLUGIN_ID)).toBe(live);

    const unregister = vi.spyOn(runtime, "unregisterPlugin");
    const register = vi.spyOn(runtime, "registerPlugin");
    const cancelTools = vi.spyOn(runtime.externalTools, "cancelAllForPlugin");
    const clearToolConsent = vi.spyOn(runtime.externalTools, "consentClearPlugin").mockResolvedValue();
    storageInvoke.mockClear();
    const cancelSetup = vi.spyOn(runtime.host, "cancelPluginSetup");
    const forgetSetup = vi.spyOn(runtime.host, "forgetPluginSetup");

    await uninstallPlugin({
      runtime,
      fs,
      pluginId: PLUGIN_ID,
      record: failures[0].record,
      // Even a caller that still names the bundled copy must not have it torn down and re-registered.
      restores: bundled as never,
      bundledPlugins: [bundled as never],
      neverRegistered: true
    });

    // The stale record and its files are gone.
    expect(await loadInstalledPluginRecords(fs)).toEqual([]);
    expect(fs.pathsUnder(`${failures[0].record.stagedPath}/`)).toEqual([]);
    // The bundled copy is the same live registration, untouched.
    expect(runtime.host.getPlugin(PLUGIN_ID)).toBe(live);
    await expect(runtime.host.invokeCommand(COMMAND_ID)).resolves.toMatchObject({ from: "bundled" });
    expect(unregister).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
    expect(deactivations).toBe(0);
    expect(activations).toBe(0);
    expect(cancelTools).not.toHaveBeenCalled();
    expect(cancelSetup).not.toHaveBeenCalled();
    // Permissions are kept per plugin id, so they go with the record: the bundled copy asks again.
    expect(clearToolConsent).toHaveBeenCalledExactlyOnceWith(PLUGIN_ID);
    expect(clearHandoffConsents).toHaveBeenCalledExactlyOnceWith(PLUGIN_ID);
    // Its setup receipt and stored settings are its own.
    expect(forgetSetup).not.toHaveBeenCalled();
    expect(storageInvoke.mock.calls.some(([command]) => command === "plugin_storage_delete")).toBe(false);
  });

  it("after removing a record that never loaded, the bundled copy and a later package with that id must be allowed again", async () => {
    const newerHost = "0.2.5";
    const zip = await createPackage({ manifest: manifestDocument({ apiVersion: "^0.2.0" }) });
    const fs = new MemoryStagingFs();
    await installPluginPackage({
      runtime: createRuntime(),
      fs,
      inspection: await inspectPluginPackage({ zipBytes: zip, sidecar: await sidecarFor(zip), hostApiVersion: newerHost }),
      origin: ORIGIN,
      hostApiVersion: newerHost,
      createWorker: () => createFakeWorker({ apiVersion: "^0.2.0" }).handle
    });

    // Grants stored the way the native store keeps them: by (tool, plugin id, install identity). The
    // identity is read from the installed-plugin catalog as the native side reads it: the record's
    // install ID, or the bundled copy's own identity when no record names the id.
    const identityOf = async (pluginId: string): Promise<string> => {
      const record = (await loadInstalledPluginRecords(fs)).find(candidate => candidate.id === pluginId);
      return record
        ? `installed:${record.handoffInstallId ?? `legacy:${record.installedAt}:${record.sourceChecksum}`}`
        : "bundled";
    };
    const toolGrants = new Set<string>([`claude\0${PLUGIN_ID}\0bundled`, "claude\0org.chemdraft.other\0bundled"]);
    const handoffRows = new Set<string>([PLUGIN_ID, "org.chemdraft.other"]);
    let failToolClear = false;
    const status = async (tool: "claude" | "codex", pluginId = ""): Promise<ExternalToolStatus> => ({
      tool,
      publisher: "Anthropic",
      state: "installed",
      pinnedVersion: "1.0.0",
      pinnedDownloadBytes: 0,
      freeDiskBytes: null,
      canInstall: false,
      consented: toolGrants.has(`${tool}\0${pluginId}\0${await identityOf(pluginId)}`),
      probedAt: new Date(0).toISOString(),
      installId: await identityOf(pluginId)
    });
    const engine = {
      status: vi.fn(async (tool: "claude" | "codex", _refresh?: boolean, pluginId?: string) => status(tool, pluginId)),
      consentSet: vi.fn(async (tool: string, pluginId: string, installId: string, granted: boolean) => {
        if (installId !== await identityOf(pluginId)) throw new Error("install changed");
        if (granted) toolGrants.add(`${tool}\0${pluginId}\0${installId}`);
      }),
      consentClearPlugin: vi.fn(async (pluginId: string) => {
        if (failToolClear) throw new Error("tool store is unavailable");
        for (const grant of [...toolGrants]) if (grant.split("\0")[1] === pluginId) toolGrants.delete(grant);
      })
    } as unknown as ExternalToolsEngine;
    const runtime = createPluginRuntime({
      getActiveDocument: () => undefined,
      getSelection: () => ({ objectIds: [], molecules: [] }),
      externalToolsEngine: engine,
      appHandoffConsents: {
        clearPlugin: async (pluginId: string) => { handoffRows.delete(pluginId); },
        list: async () => [],
        revoke: async () => []
      } as never
    });
    // The Allow dialog: declines, so a reached dialog ends the call before anything is installed.
    const presenter: ExternalToolsPresenter = {
      consent: vi.fn(async () => "declined" as const),
      install: vi.fn(async (_plugin, current) => current)
    };
    runtime.externalTools.attachPresenter(presenter);
    const plugin = { id: PLUGIN_ID, name: "Installable Test Plugin" };
    const useTool = () =>
      runtime.externalTools.install(plugin, { tool: "claude" }, new AbortController().signal);

    const bundled = bundledCopy();
    runtime.registerPlugin(bundled.manifest, bundled.options);
    const live = runtime.host.getPlugin(PLUGIN_ID);
    const { failures } = await loadInstalledPlugins({
      runtime,
      fs,
      origin: ORIGIN,
      replacements: [bundled as never],
      createWorker: () => createFakeWorker({ apiVersion: "^0.2.0" }).handle
    });
    expect(failures).toHaveLength(1);

    expect(toolGrants.has(`claude\0${PLUGIN_ID}\0bundled`)).toBe(true);

    await uninstallPlugin({
      runtime,
      fs,
      pluginId: PLUGIN_ID,
      record: failures[0].record,
      bundledPlugins: [bundled as never],
      neverRegistered: true
    });

    expect(toolGrants.has(`claude\0${PLUGIN_ID}\0bundled`)).toBe(false);
    // The bundled copy stays registered, and now asks for Allow again.
    expect(runtime.host.getPlugin(PLUGIN_ID)).toBe(live);
    expect((await engine.status("claude", true, PLUGIN_ID)).consented).toBe(false);
    expect(handoffRows.has(PLUGIN_ID)).toBe(false);
    // Another plugin's grants are untouched.
    expect(toolGrants.has("claude\0org.chemdraft.other\0bundled")).toBe(true);
    expect(handoffRows.has("org.chemdraft.other")).toBe(true);
    await expect(useTool()).rejects.toMatchObject({ code: "declined" });
    expect(presenter.consent).toHaveBeenCalledTimes(1);
    expect(vi.mocked(presenter.consent).mock.calls[0][0]).toMatchObject({ id: PLUGIN_ID });

    // A later compatible package with the same id does not inherit a grant either.
    const toolZip = await createPackage({
      manifest: manifestDocument({ permissions: ["ui.menu", "ui.panel", "assistant.run", "native.execute"] })
    });
    const { result } = await installFixture({ fs, runtime, replaces: bundled, zip: toolZip });
    expect(result.record.id).toBe(PLUGIN_ID);
    expect((await engine.status("claude", true, PLUGIN_ID)).consented).toBe(false);
    await expect(useTool()).rejects.toMatchObject({ code: "declined" });
    expect(presenter.consent).toHaveBeenCalledTimes(2);
    // Neither call got past the Allow step.
    expect(presenter.install).not.toHaveBeenCalled();

    // A grant given to this package is its own, apart from the bundled copy's.
    await engine.consentSet("claude", PLUGIN_ID, await identityOf(PLUGIN_ID), true);
    expect((await engine.status("claude", true, PLUGIN_ID)).consented).toBe(true);
    const packageGrant = `claude\0${PLUGIN_ID}\0${await identityOf(PLUGIN_ID)}`;
    expect(packageGrant).toBe(`claude\0${PLUGIN_ID}\0installed:${result.record.handoffInstallId}`);
    expect(toolGrants.has(packageGrant)).toBe(true);

    // Even when clearing it fails on uninstall, the next package with this id does not inherit it.
    failToolClear = true;
    await expect(uninstallPlugin({
      runtime, fs, pluginId: PLUGIN_ID, record: result.record, descriptor: result.descriptor, bundledPlugins: [bundled as never]
    })).rejects.toMatchObject({ code: PluginInstallErrorCodes.UninstallExternalToolConsentClearFailed });
    expect(toolGrants.has(packageGrant)).toBe(true);
    const { result: next } = await installFixture({ fs, runtime, replaces: bundled, zip: toolZip });
    expect(next.record.handoffInstallId).not.toBe(result.record.handoffInstallId);
    expect((await engine.status("claude", true, PLUGIN_ID)).consented).toBe(false);
  });

  it("treats a corrupt or absent records file as 'nothing installed' rather than failing to start", async () => {
    const fs = new MemoryStagingFs();
    expect(await loadInstalledPluginRecords(fs)).toEqual([]);

    await fs.writeTextFile(INSTALLED_PLUGINS_RECORD_FILE, "{ not json");
    expect(await loadInstalledPluginRecords(fs)).toEqual([]);

    await fs.writeTextFile(INSTALLED_PLUGINS_RECORD_FILE, JSON.stringify({ version: 1, plugins: [{ id: "x" }] }));
    expect(await loadInstalledPluginRecords(fs)).toEqual([]);
  });

  it("keeps installs and the disabled-id preference as independent stores", async () => {
    const { fs } = await installFixture();

    // The records file knows nothing about enablement; that is localStorage's job (M32).
    const raw = await fs.readTextFile(INSTALLED_PLUGINS_RECORD_FILE);
    expect(raw).toBeDefined();
    expect(raw).not.toContain("disabled");
    expect(JSON.parse(raw!).plugins[0]).toMatchObject({ id: PLUGIN_ID, version: "2.0.1" });
  });
});

describe("releasing a package's buffers", () => {
  const hasTransfer = typeof (ArrayBuffer.prototype as { transfer?: unknown }).transfer === "function";
  const originalTransfer = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, "transfer");

  afterEach(() => {
    if (originalTransfer) Object.defineProperty(ArrayBuffer.prototype, "transfer", originalTransfer);
    else delete (ArrayBuffer.prototype as { transfer?: unknown }).transfer;
    vi.restoreAllMocks();
  });

  async function inspected(zip?: Uint8Array) {
    const bytes = zip ?? (await createPackage());
    return inspectPluginPackage({ zipBytes: bytes, sidecar: await sidecarFor(bytes) });
  }

  const totalBytes = (inspection: Awaited<ReturnType<typeof inspected>>): number =>
    inspection.entries.reduce((sum, entry) => sum + entry.bytes.byteLength, 0);

  it.skipIf(!hasTransfer)("empties every unpacked file once an install succeeds, after staging them intact", async () => {
    const fs = new MemoryStagingFs();
    const inspection = await inspected();
    expect(totalBytes(inspection)).toBeGreaterThan(0);
    await installPluginPackage({
      runtime: createRuntime(),
      fs,
      inspection,
      origin: ORIGIN,
      createWorker: () => createFakeWorker().handle
    });
    expect(totalBytes(inspection)).toBe(0);
    expect(inspection.entries.every((entry) => entry.bytes.buffer.byteLength === 0)).toBe(true);
    // What was staged is what was in the package, not the emptied buffers.
    expect(await fs.readTextFile(`installed-plugins/${PLUGIN_ID}/entry.js`)).toBe("export const entry = true;");
    expect(await fs.readTextFile(`installed-plugins/${PLUGIN_ID}/LICENSE`)).toBe("Not finalized.");
    // The number shown in the review survives.
    expect(inspection.unpackedBytes).toBeGreaterThan(0);
  });

  it.skipIf(!hasTransfer)("empties the files when the install is refused or fails", async () => {
    const fs = new MemoryStagingFs();
    const runtime = createRuntime();
    await installFixture({ fs, runtime });

    const duplicate = await inspected();
    await expect(
      installPluginPackage({ runtime, fs, inspection: duplicate, origin: ORIGIN, createWorker: () => createFakeWorker().handle })
    ).rejects.toMatchObject({ code: PluginInstallErrorCodes.DuplicateId });
    expect(totalBytes(duplicate)).toBe(0);

    const failing = await inspected();
    const otherRuntime = createRuntime();
    await expect(
      installPluginPackage({
        runtime: otherRuntime,
        fs: new MemoryStagingFs(),
        inspection: failing,
        origin: ORIGIN,
        createWorker: () => createFakeWorker({ protocolVersion: 99 }).handle
      })
    ).rejects.toThrow(/protocol/i);
    expect(totalBytes(failing)).toBe(0);
  });

  it.skipIf(!hasTransfer)("refuses to install a package whose files were already released, and stages nothing", async () => {
    const fs = new MemoryStagingFs();
    const inspection = await inspected();
    discardPluginPackageInspection(inspection);
    discardPluginPackageInspection(inspection); // idempotent
    discardPluginPackageInspection(undefined);
    await expect(
      installPluginPackage({ runtime: createRuntime(), fs, inspection, origin: ORIGIN, createWorker: () => createFakeWorker().handle })
    ).rejects.toMatchObject({ code: PluginInstallErrorCodes.Unsupported, message: expect.stringContaining("Choose the package again") });
    expect(fs.pathsUnder("installed-plugins/")).toEqual([]);
  });

  it.skipIf(!hasTransfer)("empties the unpacked files when the review refuses the package", async () => {
    const transfer = vi.spyOn(ArrayBuffer.prototype as unknown as { transfer: () => ArrayBuffer }, "transfer");
    // No manifest.json: refused after every other file was unpacked (entry.js, worker.js, LICENSE).
    const zip = await createPackage({ omitManifest: true });
    await expect(inspected(zip)).rejects.toMatchObject({ code: PluginInstallErrorCodes.ManifestMissing });
    expect(transfer).toHaveBeenCalledTimes(3);
    transfer.mockClear();

    const incompatible = await createPackage({ manifest: manifestDocument({ apiVersion: "^9.0.0" }) });
    await expect(inspectPluginPackage({ zipBytes: incompatible, hostApiVersion: PluginApiVersion })).rejects.toMatchObject({
      code: PluginInstallErrorCodes.IncompatibleApiVersion
    });
    expect(transfer).toHaveBeenCalledTimes(4);
  });

  it.skipIf(!hasTransfer)("empties the files of an update, whether it commits or is refused", async () => {
    const { fs, runtime, result: installed } = await installFixture();
    const refused = await updateInspection("2.0.0");
    await expect(
      updateInstalledPluginPackage({
        runtime,
        fs,
        current: installedCatalogEntry(installed),
        inspection: refused,
        disabled: false,
        origin: ORIGIN,
        createWorker: () => createFakeWorker().handle
      })
    ).rejects.toMatchObject({ code: PluginInstallErrorCodes.UpdateVersionNotNewer });
    expect(totalBytes(refused)).toBe(0);

    const committed = await updateInspection("2.1.0");
    await updateInstalledPluginPackage({
      runtime,
      fs,
      current: installedCatalogEntry(installed),
      inspection: committed,
      disabled: false,
      origin: ORIGIN,
      createWorker: () => createFakeWorker().handle
    });
    expect(totalBytes(committed)).toBe(0);
    expect(await fs.readTextFile(`installed-plugins/packages/${committed.sourceChecksum}/entry.js`)).toBe(
      "export const entry = true;"
    );
  });

  it("installs, and still refuses a used package, where ArrayBuffer.prototype.transfer is missing", async () => {
    Object.defineProperty(ArrayBuffer.prototype, "transfer", { value: undefined, configurable: true, writable: true });
    const fs = new MemoryStagingFs();
    const runtime = createRuntime();
    const inspection = await inspected();
    const before = totalBytes(inspection);
    await installPluginPackage({
      runtime,
      fs,
      inspection,
      origin: ORIGIN,
      createWorker: () => createFakeWorker().handle
    });
    // Nothing could be emptied early, nothing broke, and the staged files are the package's.
    expect(totalBytes(inspection)).toBe(before);
    expect(await fs.readTextFile(`installed-plugins/${PLUGIN_ID}/entry.js`)).toBe("export const entry = true;");
    // A package that was used is used on every engine, so the answer does not depend on the webview.
    await expect(
      installPluginPackage({ runtime, fs, inspection, origin: ORIGIN, createWorker: () => createFakeWorker().handle })
    ).rejects.toMatchObject({ code: PluginInstallErrorCodes.Unsupported });
  });
});
