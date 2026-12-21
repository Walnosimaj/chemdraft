/**
 * The installed-plugin list must never be rewritten from a read that failed.
 *
 * Only a list that is genuinely not there may be treated as empty. A failed existence check, a failed
 * read, or a list that does not parse is "unreadable": every writer (install, update, uninstall) refuses
 * with a specific error before changing anything, so the list on disk stays byte-identical and no
 * other installed plugin disappears from the app. There is no chemistry here; the comparison is the
 * list file's bytes and its parsed entries, before and after.
 *
 * The fake filesystem reads the list the way the Tauri binding does (`exists`, then read), so the
 * existence check and the read can each be made to fail on their own.
 */
import {
  PLUGIN_WORKER_PROTOCOL_VERSION,
  type PluginManifest,
  type PluginWorkerHandle
} from "@chemdraft/plugin-api";
import { describe, expect, it, vi } from "vitest";

const storageInvoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: storageInvoke }));

import { createZipFixture, sidecarFor } from "../testSupport/zipFixture";
import { createPluginRuntime, type DesktopPluginRuntime } from "./createPluginRuntime";
import { INSTALLED_PLUGINS_RECORD_FILE, installedPluginStagingDir } from "./installedPluginPaths";
import {
  InstalledPluginCatalogUnreadableError,
  createInstalledPluginRecord,
  readInstalledPluginCatalog,
  readInstalledPluginRecordsForWrite,
  saveInstalledPluginRecords
} from "./installedPluginStore";
import {
  PluginInstallError,
  PluginInstallErrorCodes,
  inspectPluginPackage,
  installPluginPackage,
  uninstallPlugin,
  updateInstalledPluginPackage
} from "./installPluginPackage";
import type { PluginStagingFs } from "./pluginStagingFs";

const NEW_ID = "org.chemdraft.test.readerror";
const OTHER_ID = "org.chemdraft.test.alreadyinstalled";
const ORIGIN = "tauri://localhost";
const REFUSAL = /^Cannot read the installed-plugin list: .+; nothing was changed\.$/;

type Failure = "exists" | "read" | undefined;

/** In-memory staging port whose list read can fail at the existence check or at the read itself. */
class FaultyStagingFs implements PluginStagingFs {
  readonly files = new Map<string, Uint8Array>();
  /** Every mutating call, so a refusal can be shown to have written nothing at all. */
  readonly mutations: string[] = [];
  failListAt: Failure;

  async writeFile(path: string, bytes: Uint8Array): Promise<void> {
    this.mutations.push(`writeFile ${path}`);
    this.files.set(path, bytes.slice());
  }
  async readTextFile(path: string): Promise<string | undefined> {
    // Mirrors createTauriPluginStagingFs: exists-then-read, with errors left loud.
    if (!(await this.exists(path))) return undefined;
    if (path === INSTALLED_PLUGINS_RECORD_FILE && this.failListAt === "read") {
      throw new Error("EACCES: permission denied");
    }
    return new TextDecoder().decode(this.files.get(path)!);
  }
  async writeTextFile(path: string, text: string): Promise<void> {
    this.mutations.push(`writeTextFile ${path}`);
    this.files.set(path, new TextEncoder().encode(text));
  }
  async rename(oldPath: string, newPath: string): Promise<void> {
    this.mutations.push(`rename ${oldPath} -> ${newPath}`);
    const bytes = this.files.get(oldPath);
    if (!bytes) throw new Error(`Missing source path ${oldPath}`);
    this.files.set(newPath, bytes);
    this.files.delete(oldPath);
  }
  async removeDir(path: string): Promise<void> {
    this.mutations.push(`removeDir ${path}`);
    for (const key of [...this.files.keys()]) {
      if (key === path || key.startsWith(`${path}/`)) this.files.delete(key);
    }
  }
  async readDirNames(): Promise<readonly string[]> {
    return [];
  }
  async mkdir(): Promise<void> {}
  async exists(path: string): Promise<boolean> {
    if (path === INSTALLED_PLUGINS_RECORD_FILE && this.failListAt === "exists") {
      throw new Error("EIO: input/output error");
    }
    return this.files.has(path) || [...this.files.keys()].some((key) => key.startsWith(`${path}/`));
  }

  listBytes(): Uint8Array | undefined {
    return this.files.get(INSTALLED_PLUGINS_RECORD_FILE)?.slice();
  }
}

function manifestDocument(overrides: Partial<PluginManifest> = {}): Record<string, unknown> {
  const manifest: PluginManifest = {
    id: NEW_ID,
    name: "Read Error Test Plugin",
    version: "1.0.0",
    apiVersion: "^0.1.0",
    description: "A package used to verify the installed-plugin list is never rewritten blind.",
    entry: "entry.js",
    permissions: ["ui.menu"],
    contributes: {
      commands: [{ id: "plugin.readerror.run", title: "Run", requiredPermissions: [], enabled: true }],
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

async function inspection(overrides: Partial<PluginManifest> = {}) {
  const zip = await createZipFixture([
    { path: "manifest.json", content: JSON.stringify(manifestDocument(overrides)) },
    { path: "entry.js", content: "export const entry = true;" },
    { path: "LICENSE", content: "Test only." }
  ]);
  return inspectPluginPackage({ zipBytes: zip, sidecar: await sidecarFor(zip) });
}

/** Just enough of the worker protocol to complete the real handshake. */
function readyWorker(): PluginWorkerHandle {
  let terminated = false;
  return {
    postMessage: () => {},
    terminate: () => {
      terminated = true;
    },
    addEventListener: (type: string, listener: (event: { data: unknown }) => void) => {
      if (type !== "message") return;
      queueMicrotask(() => {
        if (!terminated) {
          listener({ data: { kind: "ready", protocolVersion: PLUGIN_WORKER_PROTOCOL_VERSION, apiVersion: "^0.1.0" } });
        }
      });
    },
    removeEventListener: () => {}
  } as unknown as PluginWorkerHandle;
}

function createRuntime(): DesktopPluginRuntime {
  return createPluginRuntime({
    getActiveDocument: () => undefined,
    getSelection: () => ({ objectIds: [], molecules: [] })
  });
}

async function install(fs: FaultyStagingFs, runtime = createRuntime()) {
  return installPluginPackage({
    runtime,
    fs,
    inspection: await inspection(),
    origin: ORIGIN,
    createWorker: () => readyWorker()
  });
}

const otherRecord = createInstalledPluginRecord({
  id: OTHER_ID,
  version: "3.2.1",
  name: "Already Installed",
  sourceChecksum: "a".repeat(64),
  installedAt: new Date("2026-12-01T00:00:00.000Z")
});

/** A list holding one other plugin, plus that plugin's staged files and a same-id legacy directory. */
async function seededFs(): Promise<FaultyStagingFs> {
  const fs = new FaultyStagingFs();
  await saveInstalledPluginRecords(fs, [otherRecord]);
  fs.files.set(`${otherRecord.stagedPath}/manifest.json`, new TextEncoder().encode("{}"));
  // Files an earlier build staged for this very id. Only the (unreadable) list would say whether they
  // are live, so a refused install must not clear them.
  fs.files.set(`${installedPluginStagingDir(NEW_ID)}/entry.js`, new TextEncoder().encode("live"));
  fs.mutations.length = 0;
  return fs;
}

type BreakList = (fs: FaultyStagingFs) => void;
const breakages: Array<[string, BreakList, RegExp]> = [
  ["exists() throws", (fs) => (fs.failListAt = "exists"), /EIO: input\/output error/],
  ["the read throws", (fs) => (fs.failListAt = "read"), /EACCES: permission denied/],
  [
    "the list is corrupt JSON",
    (fs) => fs.files.set(INSTALLED_PLUGINS_RECORD_FILE, new TextEncoder().encode('{ "version": 1, "plugins": [')),
    /not valid JSON/
  ]
];

function parsedList(bytes: Uint8Array | undefined): unknown {
  return bytes === undefined ? undefined : JSON.parse(new TextDecoder().decode(bytes));
}

describe("installed-plugin list read errors", () => {
  it("(a) treats a list that is genuinely not there as empty: install writes a one-entry list", async () => {
    const fs = new FaultyStagingFs();
    expect(await readInstalledPluginCatalog(fs)).toEqual({ status: "absent", records: [] });

    const { record } = await install(fs);

    const list = parsedList(fs.listBytes()) as { version: number; plugins: Array<{ id: string }> };
    expect(list.version).toBe(1);
    expect(list.plugins).toEqual([record]);
    expect(list.plugins.map((entry) => entry.id)).toEqual([NEW_ID]);
  });

  describe.each(breakages)("when %s", (_label, breakList, reason) => {
    it("install refuses with a specific error before changing anything, and the list is byte-identical", async () => {
      const fs = await seededFs();
      const runtime = createRuntime();
      breakList(fs);
      const before = fs.listBytes();
      const filesBefore = new Map(fs.files);

      const refusal = await install(fs, runtime).then(
        () => undefined,
        (error: unknown) => error
      );

      expect(refusal).toBeInstanceOf(PluginInstallError);
      expect((refusal as PluginInstallError).code).toBe(PluginInstallErrorCodes.CatalogUnreadable);
      expect((refusal as Error).message).toMatch(REFUSAL);
      expect((refusal as Error).message).toMatch(reason);

      expect(fs.listBytes()).toEqual(before);
      if (fs.failListAt !== undefined) {
        // The list itself was fine on disk; the read failed. It still names the other plugin.
        expect(parsedList(fs.listBytes())).toEqual({ version: 1, plugins: [otherRecord] });
      }
      expect(fs.mutations).toEqual([]);
      expect(fs.files).toEqual(filesBefore);
      expect(runtime.host.getPlugin(NEW_ID)).toBeUndefined();
    });

    it("uninstall refuses before tearing down or deleting files", async () => {
      const fs = await seededFs();
      const runtime = createRuntime();
      breakList(fs);
      const before = fs.listBytes();
      const filesBefore = new Map(fs.files);

      await expect(
        uninstallPlugin({ runtime, fs, pluginId: OTHER_ID, record: otherRecord })
      ).rejects.toThrow(REFUSAL);

      expect(fs.listBytes()).toEqual(before);
      expect(fs.mutations).toEqual([]);
      expect(fs.files).toEqual(filesBefore);
    });

    it("update refuses before staging, and the list is byte-identical", async () => {
      const fs = new FaultyStagingFs();
      const runtime = createRuntime();
      const installed = await install(fs, runtime);
      await saveInstalledPluginRecords(fs, [otherRecord, installed.record]);
      const recordsBefore = parsedList(fs.listBytes());
      breakList(fs);
      const before = fs.listBytes();
      fs.mutations.length = 0;

      await expect(
        updateInstalledPluginPackage({
          runtime,
          fs,
          current: { record: installed.record, manifest: installed.descriptor.manifest, descriptor: installed.descriptor },
          inspection: await inspection({ version: "1.1.0" }),
          disabled: false,
          origin: ORIGIN,
          createWorker: () => readyWorker()
        })
      ).rejects.toThrow(REFUSAL);

      expect(fs.listBytes()).toEqual(before);
      if (fs.failListAt !== undefined) {
        expect(parsedList(fs.listBytes())).toEqual(recordsBefore);
      }
      expect(fs.mutations).toEqual([]);
      expect(runtime.host.getPlugin(NEW_ID)?.manifest.version).toBe("1.0.0");
    });

    it("the strict reader refuses while the display reader degrades to what it could read", async () => {
      const fs = await seededFs();
      breakList(fs);

      const catalog = await readInstalledPluginCatalog(fs);
      expect(catalog.status).toBe("unreadable");
      expect(catalog.reason).toMatch(reason);
      await expect(readInstalledPluginRecordsForWrite(fs)).rejects.toBeInstanceOf(
        InstalledPluginCatalogUnreadableError
      );
    });
  });
});
