/**
 * The installed-plugin list must never be rewritten from a read that failed.
 *
 * Only a list that is genuinely not there may be treated as empty. A failed read or a list that does
 * not parse is "unreadable": every writer (install, update, uninstall) refuses with a specific error
 * before changing anything, so the list on disk stays byte-identical and no other installed plugin
 * disappears from the app. Writers read the list once, before any change, save that snapshot under one
 * in-process lock, and an uninstall forgets the record before it tears anything down. There is no
 * chemistry here; the comparison is the list file's bytes and its parsed entries, before and after.
 *
 * These tests drive the real Tauri binding (`createTauriPluginStagingFs`) over a mocked
 * `@tauri-apps/plugin-fs` that behaves like the pinned plugin (2.5.1): `exists()` is Rust's
 * `Path::exists()`, so it answers `false` on any metadata error, and a failed read rejects with a string
 * carrying the OS error text, as on macOS, Linux and Windows.
 */
import {
  PLUGIN_WORKER_PROTOCOL_VERSION,
  type PluginManifest,
  type PluginWorkerHandle
} from "@chemdraft/plugin-api";
import { beforeEach, describe, expect, it, vi } from "vitest";

const storageInvoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: storageInvoke }));

/** An app-data directory that fails the way the pinned Tauri fs plugin does. */
const disk = vi.hoisted(() => {
  const LIST = "installed-plugins.json";
  const state = {
    files: new Map<string, Uint8Array>(),
    /** Path -> OS error text for every metadata or open call on it (a denied permission, an I/O fault). */
    faults: new Map<string, string>(),
    /** The text a read of a missing file rejects with; differs by platform. */
    notFoundText: "No such file or directory (os error 2)",
    /** Reads of the list so far. */
    listReads: 0,
    /** Fail every list read from this one (1-based) onwards with `laterReadFault`. */
    failListReadsFrom: undefined as number | undefined,
    laterReadFault: "Permission denied (os error 13)",
    /** Fail the rename that commits the list. */
    listRenameFault: undefined as string | undefined,
    /** Reject every list read with exactly this text (a post-open failure, a scope denial). */
    listReadRejection: undefined as string | undefined,
    /** Awaited before a rename that commits the list, so a test can hold one writer mid-save. */
    listRenameGate: undefined as (() => Promise<void>) | undefined,
    /** Every mutating call, so a refusal can be shown to have written nothing. */
    mutations: [] as string[]
  };
  const reject = (verb: string, path: string, error: string) =>
    // The plugin's command errors reach JavaScript as strings, not Error objects.
    Promise.reject(`failed to ${verb} at path: /app-data/${path} with error: ${error}`);
  const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const under = (path: string) => [...state.files.keys()].filter((key) => key === path || key.startsWith(`${path}/`));
  const api = {
    BaseDirectory: { AppData: 14 },
    async exists(path: string): Promise<boolean> {
      // Path::exists(): any metadata error reads as "does not exist".
      if (state.faults.has(path)) return false;
      return under(path).length > 0;
    },
    async readTextFile(path: string): Promise<string> {
      await tick();
      if (path === LIST) {
        state.listReads += 1;
        if (state.listReadRejection !== undefined) return Promise.reject(state.listReadRejection);
        if (state.failListReadsFrom !== undefined && state.listReads >= state.failListReadsFrom) {
          return reject("open file", path, state.laterReadFault);
        }
      }
      const fault = state.faults.get(path);
      if (fault) return reject("open file", path, fault);
      const bytes = state.files.get(path);
      if (!bytes) return reject("open file", path, state.notFoundText);
      return new TextDecoder().decode(bytes);
    },
    async writeTextFile(path: string, text: string): Promise<void> {
      await tick();
      state.mutations.push(`writeTextFile ${path}`);
      state.files.set(path, new TextEncoder().encode(text));
    },
    async writeFile(path: string, bytes: Uint8Array, options?: { append?: boolean }): Promise<void> {
      await tick();
      state.mutations.push(`writeFile ${path}`);
      const existing = options?.append ? state.files.get(path) ?? new Uint8Array() : new Uint8Array();
      const joined = new Uint8Array(existing.byteLength + bytes.byteLength);
      joined.set(existing);
      joined.set(bytes, existing.byteLength);
      state.files.set(path, joined);
    },
    async rename(oldPath: string, newPath: string): Promise<void> {
      await tick();
      if (newPath === LIST && state.listRenameGate) await state.listRenameGate();
      if (newPath === LIST && state.listRenameFault) return reject("rename old path", oldPath, state.listRenameFault);
      state.mutations.push(`rename ${oldPath} -> ${newPath}`);
      const bytes = state.files.get(oldPath);
      if (!bytes) return reject("rename old path", oldPath, state.notFoundText);
      state.files.set(newPath, bytes);
      state.files.delete(oldPath);
    },
    async remove(path: string): Promise<void> {
      await tick();
      state.mutations.push(`remove ${path}`);
      for (const key of under(path)) state.files.delete(key);
    },
    async mkdir(): Promise<void> {},
    async readDir(path: string): Promise<Array<{ name: string; isDirectory: boolean }>> {
      const names = new Set<string>();
      for (const key of state.files.keys()) {
        if (key.startsWith(`${path}/`) && key.slice(path.length + 1).includes("/")) {
          names.add(key.slice(path.length + 1).split("/")[0]);
        }
      }
      return [...names].map((name) => ({ name, isDirectory: true }));
    },
    async stat(path: string): Promise<{ size: number }> {
      return { size: state.files.get(path)?.byteLength ?? 0 };
    }
  };
  return { state, api };
});
vi.mock("@tauri-apps/plugin-fs", () => disk.api);

import { createZipFixture, sidecarFor } from "../testSupport/zipFixture";
import { createPluginRuntime, type DesktopPluginRuntime } from "./createPluginRuntime";
import { INSTALLED_PLUGINS_RECORD_FILE, installedPluginStagingDir } from "./installedPluginPaths";
import {
  InstalledPluginCatalogUnreadableError,
  createInstalledPluginRecord,
  readInstalledPluginCatalog,
  readInstalledPluginRecordsForWrite,
  saveInstalledPluginRecords,
  type InstalledPluginRecord
} from "./installedPluginStore";
import {
  PluginInstallError,
  PluginInstallErrorCodes,
  inspectPluginPackage,
  installPluginPackage,
  loadInstalledPlugins,
  uninstallPlugin,
  updateInstalledPluginPackage
} from "./installPluginPackage";
import { createTauriPluginStagingFs, type PluginStagingFs, type StagingFsPlatform } from "./pluginStagingFs";

const NEW_ID = "org.chemdraft.test.readerror";
const SECOND_ID = "org.chemdraft.test.readerror2";
const OTHER_ID = "org.chemdraft.test.alreadyinstalled";
const ORIGIN = "tauri://localhost";
const LIST = INSTALLED_PLUGINS_RECORD_FILE;
const REFUSAL = /^Cannot read the installed-plugin list: .+; nothing was changed\.$/;

const NOT_FOUND: Record<string, string> = {
  macos: "No such file or directory (os error 2)",
  linux: "No such file or directory (os error 2)",
  windows: "The system cannot find the file specified. (os error 2)"
};

beforeEach(() => {
  disk.state.files.clear();
  disk.state.faults.clear();
  disk.state.notFoundText = NOT_FOUND.macos;
  disk.state.listReads = 0;
  disk.state.failListReadsFrom = undefined;
  disk.state.laterReadFault = "Permission denied (os error 13)";
  disk.state.listRenameFault = undefined;
  disk.state.listReadRejection = undefined;
  disk.state.listRenameGate = undefined;
  disk.state.mutations.length = 0;
  storageInvoke.mockReset();
});

function manifestDocument(overrides: Partial<PluginManifest> = {}): Record<string, unknown> {
  const id = overrides.id ?? NEW_ID;
  const action = id === NEW_ID ? "run" : `run${id.length}`;
  const manifest: PluginManifest = {
    id,
    name: "Read Error Test Plugin",
    version: "1.0.0",
    apiVersion: "^0.1.0",
    description: "A package used to verify the installed-plugin list is never rewritten blind.",
    entry: "entry.js",
    permissions: ["ui.menu"],
    contributes: {
      commands: [{ id: `plugin.readerror.${action}`, title: "Run", requiredPermissions: [], enabled: true }],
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

async function install(fs: PluginStagingFs, runtime = createRuntime(), overrides: Partial<PluginManifest> = {}) {
  return installPluginPackage({
    runtime,
    fs,
    inspection: await inspection(overrides),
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

function listBytes(): Uint8Array | undefined {
  return disk.state.files.get(LIST)?.slice();
}

function parsedList(bytes: Uint8Array | undefined = listBytes()): { version: number; plugins: InstalledPluginRecord[] } | undefined {
  return bytes === undefined ? undefined : JSON.parse(new TextDecoder().decode(bytes));
}

function listedIds(): string[] {
  return (parsedList()?.plugins ?? []).map((record) => record.id);
}

/** A list holding one other plugin, plus that plugin's staged files and a same-id legacy directory. */
async function seededFs(platform: StagingFsPlatform = "macos"): Promise<PluginStagingFs> {
  const fs = createTauriPluginStagingFs(platform);
  await saveInstalledPluginRecords(fs, [otherRecord]);
  disk.state.files.set(`${otherRecord.stagedPath}/manifest.json`, new TextEncoder().encode("{}"));
  // Files an earlier build staged for this very id. Only the (unreadable) list would say whether they
  // are live, so a refused install must not clear them.
  disk.state.files.set(`${installedPluginStagingDir(NEW_ID)}/entry.js`, new TextEncoder().encode("live"));
  disk.state.mutations.length = 0;
  disk.state.listReads = 0;
  return fs;
}

describe("the Tauri binding decides 'missing' from the read error, never from exists()", () => {
  it.each([
    ["macos", "No such file or directory (os error 2)"],
    ["linux", "No such file or directory (os error 2)"],
    ["windows", "The system cannot find the file specified. (os error 2)"],
    ["windows", "The system cannot find the path specified. (os error 3)"]
  ] as const)("on %s, %j is an absent list: install writes a one-entry list", async (platform, text) => {
    disk.state.notFoundText = text;
    const fs = createTauriPluginStagingFs(platform);
    expect(await readInstalledPluginCatalog(fs)).toEqual({ status: "absent", records: [] });

    const { record } = await install(fs);

    expect(parsedList()).toEqual({ version: 1, plugins: [record] });
    expect(listedIds()).toEqual([NEW_ID]);
  });

  it("a read the platform cannot attribute to a missing file is unreadable, even when exists() says false", async () => {
    const fs = createTauriPluginStagingFs("linux");
    disk.state.notFoundText = "No such process (os error 3)";
    // ESRCH is not "not found" off Windows; the binding must not guess.
    await expect(fs.readTextFile(LIST)).rejects.toThrow(/os error 3/);
    expect(await disk.api.exists(LIST)).toBe(false);
  });
});

type Breakage = [label: string, platform: StagingFsPlatform, apply: () => void, reason: RegExp];
const fault = (text: string) => () => disk.state.faults.set(LIST, text);
const breakages: Breakage[] = [
  ["macOS: permission denied", "macos", fault("Permission denied (os error 13)"), /Permission denied \(os error 13\)/],
  ["macOS: operation not permitted", "macos", fault("Operation not permitted (os error 1)"), /os error 1\)/],
  ["Linux: I/O error", "linux", fault("Input/output error (os error 5)"), /Input\/output error \(os error 5\)/],
  ["Windows: access denied", "windows", fault("Access is denied. (os error 5)"), /Access is denied\. \(os error 5\)/],
  [
    "Windows: sharing violation",
    "windows",
    fault("The process cannot access the file because it is being used by another process. (os error 32)"),
    /os error 32/
  ],
  [
    "the list is corrupt JSON",
    "macos",
    () => disk.state.files.set(LIST, new TextEncoder().encode('{ "version": 1, "plugins": [')),
    /not valid JSON/
  ]
];

describe.each(breakages)("when the list cannot be read (%s)", (_label, platform, breakList, reason) => {
  const readFails = () => disk.state.faults.has(LIST);

  it("exists() says the list is not there, as the pinned Tauri plugin does", async () => {
    await seededFs(platform);
    breakList();
    expect(await disk.api.exists(LIST)).toBe(!readFails());
  });

  it("install refuses with a specific error before changing anything, and the list is byte-identical", async () => {
    const fs = await seededFs(platform);
    const runtime = createRuntime();
    breakList();
    const before = listBytes();
    const filesBefore = new Map(disk.state.files);

    const refusal = await install(fs, runtime).then(
      () => undefined,
      (error: unknown) => error
    );

    expect(refusal).toBeInstanceOf(PluginInstallError);
    expect((refusal as PluginInstallError).code).toBe(PluginInstallErrorCodes.CatalogUnreadable);
    expect((refusal as Error).message).toMatch(REFUSAL);
    expect((refusal as Error).message).toMatch(reason);
    expect(listBytes()).toEqual(before);
    if (readFails()) {
      // The list itself was fine on disk; the read failed. It still names the other plugin.
      expect(parsedList()).toEqual({ version: 1, plugins: [otherRecord] });
    }
    expect(disk.state.mutations).toEqual([]);
    expect(disk.state.files).toEqual(filesBefore);
    expect(runtime.host.getPlugin(NEW_ID)).toBeUndefined();
  });

  it("uninstall refuses before tearing down or deleting files", async () => {
    const fs = await seededFs(platform);
    const runtime = createRuntime();
    breakList();
    const before = listBytes();
    const filesBefore = new Map(disk.state.files);

    await expect(uninstallPlugin({ runtime, fs, pluginId: OTHER_ID, record: otherRecord })).rejects.toThrow(REFUSAL);

    expect(listBytes()).toEqual(before);
    expect(disk.state.mutations).toEqual([]);
    expect(disk.state.files).toEqual(filesBefore);
  });

  it("update refuses before staging, and the list is byte-identical", async () => {
    const fs = createTauriPluginStagingFs(platform);
    const runtime = createRuntime();
    const installed = await install(fs, runtime);
    await saveInstalledPluginRecords(fs, [otherRecord, installed.record]);
    const recordsBefore = parsedList();
    breakList();
    const before = listBytes();
    disk.state.mutations.length = 0;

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

    expect(listBytes()).toEqual(before);
    if (readFails()) {
      expect(parsedList()).toEqual(recordsBefore);
    }
    expect(disk.state.mutations).toEqual([]);
    expect(runtime.host.getPlugin(NEW_ID)?.manifest.version).toBe("1.0.0");
  });

  it("the strict reader refuses while the display reader reports it unreadable", async () => {
    const fs = await seededFs(platform);
    breakList();

    const catalog = await readInstalledPluginCatalog(fs);
    expect(catalog.status).toBe("unreadable");
    expect(catalog.reason).toMatch(reason);
    await expect(readInstalledPluginRecordsForWrite(fs)).rejects.toBeInstanceOf(InstalledPluginCatalogUnreadableError);
  });

  it("startup says why the list could not be read, and writes nothing", async () => {
    const fs = await seededFs(platform);
    breakList();
    const before = listBytes();
    const filesBefore = new Map(disk.state.files);

    const loaded = await loadInstalledPlugins({ runtime: createRuntime(), fs, origin: ORIGIN, createWorker: () => readyWorker() });

    expect(loaded.catalogFailure?.reason).toMatch(reason);
    expect(loaded.catalogFailure?.message).toMatch(/^Cannot read the installed-plugin list: /);
    expect(loaded.installed).toEqual([]);
    expect(listBytes()).toEqual(before);
    expect(disk.state.mutations).toEqual([]);
    expect(disk.state.files).toEqual(filesBefore);
  });
});

describe("writers read the list once, before any change", () => {
  it("uninstall of a registered plugin completes when a later list read would fail", async () => {
    const fs = await seededFs();
    const runtime = createRuntime();
    const installed = await install(fs, runtime);
    expect(listedIds()).toEqual([OTHER_ID, NEW_ID]);
    expect(runtime.host.getPlugin(NEW_ID)).toBeDefined();
    disk.state.listReads = 0;
    // The first read works; any second read fails, as a transient permission or I/O fault would.
    disk.state.failListReadsFrom = 2;

    await uninstallPlugin({ runtime, fs, pluginId: NEW_ID, record: installed.record, descriptor: installed.descriptor });

    expect(disk.state.listReads).toBe(1);
    expect(parsedList()).toEqual({ version: 1, plugins: [otherRecord] });
    expect(runtime.host.getPlugin(NEW_ID)).toBeUndefined();
    expect([...disk.state.files.keys()].filter((path) => path.startsWith(`${installed.record.stagedPath}/`))).toEqual([]);
    // The other plugin's files are untouched.
    expect(disk.state.files.has(`${otherRecord.stagedPath}/manifest.json`)).toBe(true);
  });

  it("uninstall that cannot save the list tears nothing down and says nothing was removed", async () => {
    const fs = await seededFs();
    const runtime = createRuntime();
    const installed = await install(fs, runtime);
    const before = listBytes();
    const staged = [...disk.state.files.keys()].filter((path) => path.startsWith(`${installed.record.stagedPath}/`));
    expect(staged.length).toBeGreaterThan(0);
    disk.state.mutations.length = 0;
    disk.state.listRenameFault = "Access is denied. (os error 5)";

    await expect(
      uninstallPlugin({ runtime, fs, pluginId: NEW_ID, record: installed.record, descriptor: installed.descriptor })
    ).rejects.toThrow(/was not uninstalled: the installed-plugin list could not be saved.*os error 5/);

    expect(listBytes()).toEqual(before);
    expect(listedIds()).toEqual([OTHER_ID, NEW_ID]);
    expect(runtime.host.getPlugin(NEW_ID)).toBeDefined();
    for (const path of staged) expect(disk.state.files.has(path)).toBe(true);
    expect(disk.state.mutations.filter((entry) => entry.startsWith("remove "))).toEqual([]);
  });

  it("install completes from its one read when a later list read would fail", async () => {
    const fs = await seededFs();
    disk.state.failListReadsFrom = 2;

    const { record } = await install(fs);

    expect(disk.state.listReads).toBe(1);
    expect(parsedList()).toEqual({ version: 1, plugins: [otherRecord, record] });
  });

  it("update completes from its one read when a later list read would fail", async () => {
    const fs = await seededFs();
    const runtime = createRuntime();
    const installed = await install(fs, runtime);
    disk.state.listReads = 0;
    disk.state.failListReadsFrom = 2;

    const updated = await updateInstalledPluginPackage({
      runtime,
      fs,
      current: { record: installed.record, manifest: installed.descriptor.manifest, descriptor: installed.descriptor },
      inspection: await inspection({ version: "1.1.0" }),
      disabled: false,
      origin: ORIGIN,
      createWorker: () => readyWorker()
    });

    expect(disk.state.listReads).toBe(1);
    expect(parsedList()).toEqual({ version: 1, plugins: [otherRecord, updated.record] });
    expect(runtime.host.getPlugin(NEW_ID)?.manifest.version).toBe("1.1.0");
  });
});

describe("list read-modify-writes run one at a time", () => {
  it("two overlapping installs both stay in the list", async () => {
    const fs = await seededFs();
    const runtime = createRuntime();

    const [first, second] = await Promise.all([
      install(fs, runtime),
      install(fs, runtime, { id: SECOND_ID, name: "Second Read Error Test Plugin" })
    ]);

    expect(parsedList()).toEqual({ version: 1, plugins: [otherRecord, first.record, second.record] });
    expect(runtime.host.getPlugin(NEW_ID)).toBeDefined();
    expect(runtime.host.getPlugin(SECOND_ID)).toBeDefined();
  });

  it("an install overlapping an uninstall of another plugin keeps the install and drops only the uninstalled one", async () => {
    const fs = await seededFs();
    const runtime = createRuntime();

    const [installed] = await Promise.all([
      install(fs, runtime),
      uninstallPlugin({ runtime, fs, pluginId: OTHER_ID, record: otherRecord })
    ]);

    expect(parsedList()).toEqual({ version: 1, plugins: [installed.record] });
  });
});

/**
 * The pinned plugin's other rejections that end in a not-found code but do not mean "missing": a read
 * that failed after the file opened (`read_file_inner`), and a scope denial (`resolve_path`) whose
 * directory name happens to contain the text. Both are "unreadable", so nothing is written or deleted.
 */
describe("only the plugin's open failure can mean 'missing'", () => {
  const appData = "/Users/me/Library/Application Support/org.chemdraft.desktop.dev";
  const rejections: Array<[label: string, platform: StagingFsPlatform, text: string]> = [
    [
      "macOS: read failed after a successful open",
      "macos",
      `failed to read file as text at path: ${appData}/${LIST} with error: No such file or directory (os error 2)`
    ],
    [
      "Windows: read failed after a successful open",
      "windows",
      `failed to read file as text at path: C:\\Users\\me\\AppData\\Roaming\\org.chemdraft.desktop.dev\\${LIST} ` +
        "with error: The system cannot find the path specified. (os error 3)"
    ],
    ["Linux: scope denial in a directory named like an error", "linux", `forbidden path: /home/me/odd (os error 2)/${LIST}`],
    [
      "Windows: scope denial in a directory named like an error",
      "windows",
      `forbidden path: C:\\Users\\me\\odd (os error 3)\\${LIST}`
    ]
  ];

  it.each(rejections)("%s: install refuses and the list is byte-identical", async (_label, platform, text) => {
    const fs = await seededFs(platform);
    const runtime = createRuntime();
    const before = listBytes();
    const filesBefore = new Map(disk.state.files);
    disk.state.listReadRejection = text;

    const refusal = await install(fs, runtime).then(
      () => undefined,
      (error: unknown) => error
    );

    expect((refusal as PluginInstallError | undefined)?.code).toBe(PluginInstallErrorCodes.CatalogUnreadable);
    expect((refusal as Error).message).toMatch(REFUSAL);
    expect(listBytes()).toEqual(before);
    expect(parsedList()).toEqual({ version: 1, plugins: [otherRecord] });
    expect(disk.state.mutations).toEqual([]);
    expect(disk.state.files).toEqual(filesBefore);
    expect(runtime.host.getPlugin(NEW_ID)).toBeUndefined();
  });

  it.each(rejections)("%s: startup reports it and deletes no live package", async (_label, platform, text) => {
    const fs = await seededFs(platform);
    const filesBefore = new Map(disk.state.files);
    disk.state.listReadRejection = text;

    const loaded = await loadInstalledPlugins({ runtime: createRuntime(), fs, origin: ORIGIN, createWorker: () => readyWorker() });

    expect(loaded.catalogFailure?.message).toMatch(/^Cannot read the installed-plugin list: /);
    expect(disk.state.mutations).toEqual([]);
    expect(disk.state.files).toEqual(filesBefore);
    expect(disk.state.files.has(`${otherRecord.stagedPath}/manifest.json`)).toBe(true);
  });
});

/** Two writers, the first held at the rename that commits the list until the second has read it. */
describe("a writer held mid-save cannot be overtaken", () => {
  /**
   * Hold the first list commit until another list read happens, or a bounded number of turns pass.
   * Unserialized writers read the stale list during the hold and then save it without the first
   * writer's change; serialized ones cannot read until the first has committed.
   */
  function holdFirstCommit(): { overlapped: () => boolean } {
    let overlapped = false;
    let held = false;
    disk.state.listRenameGate = async () => {
      if (held) return;
      held = true;
      const readsAtHold = disk.state.listReads;
      for (let turn = 0; turn < 50 && disk.state.listReads === readsAtHold; turn += 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
      overlapped = disk.state.listReads !== readsAtHold;
    };
    return { overlapped: () => overlapped };
  }

  it("two installs both report success and both stay listed", async () => {
    const fs = await seededFs();
    const runtime = createRuntime();
    const hold = holdFirstCommit();

    const [first, second] = await Promise.all([
      install(fs, runtime),
      install(fs, runtime, { id: SECOND_ID, name: "Second Read Error Test Plugin" })
    ]);

    expect(hold.overlapped()).toBe(false);
    expect(parsedList()).toEqual({ version: 1, plugins: [otherRecord, first.record, second.record] });
  });

  it("an uninstall and an install both report success and only the uninstalled record goes", async () => {
    const fs = await seededFs();
    const runtime = createRuntime();
    const hold = holdFirstCommit();

    const [, installed] = await Promise.all([
      uninstallPlugin({ runtime, fs, pluginId: OTHER_ID, record: otherRecord }),
      install(fs, runtime)
    ]);

    expect(hold.overlapped()).toBe(false);
    expect(parsedList()).toEqual({ version: 1, plugins: [installed.record] });
  });
});

/**
 * An uninstall requested while an update of the same plugin is still running (Plugin Manager closed
 * and reopened) passes the record and descriptor it saw before the update finished. It must remove
 * what is installed when it runs: the updated record, its directory and its worker.
 */
describe("uninstall during an update of the same plugin", () => {
  function countingWorkers() {
    const workers: Array<{ terminated: boolean }> = [];
    const create = (): PluginWorkerHandle => {
      const state = { terminated: false };
      workers.push(state);
      return {
        postMessage: () => {},
        terminate: () => {
          state.terminated = true;
        },
        addEventListener: (type: string, listener: (event: { data: unknown }) => void) => {
          if (type !== "message") return;
          // Answer the handshake a few turns later, so the uninstall is queued mid-update.
          void (async () => {
            for (let turn = 0; turn < 3; turn += 1) await new Promise<void>((resolve) => setTimeout(resolve, 0));
            if (!state.terminated) {
              listener({ data: { kind: "ready", protocolVersion: PLUGIN_WORKER_PROTOCOL_VERSION, apiVersion: "^0.1.0" } });
            }
          })();
        },
        removeEventListener: () => {}
      } as unknown as PluginWorkerHandle;
    };
    return { workers, create };
  }

  const filesUnder = (path: string) => [...disk.state.files.keys()].filter((key) => key.startsWith(`${path}/`));

  it("removes the updated record, its directory and its worker, and leaves the other plugin", async () => {
    const fs = await seededFs();
    const runtime = createRuntime();
    const { workers, create } = countingWorkers();
    const installed = await installPluginPackage({
      runtime,
      fs,
      inspection: await inspection(),
      origin: ORIGIN,
      createWorker: create
    });
    // What the manager row holds when the user clicks Uninstall: the pre-update entry.
    const staleEntry = { record: installed.record, descriptor: installed.descriptor };

    const updating = updateInstalledPluginPackage({
      runtime,
      fs,
      current: { record: installed.record, manifest: installed.descriptor.manifest, descriptor: installed.descriptor },
      inspection: await inspection({ version: "1.1.0" }),
      disabled: false,
      origin: ORIGIN,
      createWorker: create
    });
    // Let the update take the queue and start staging before the uninstall is requested.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    const uninstalling = uninstallPlugin({ runtime, fs, pluginId: NEW_ID, ...staleEntry });

    const [updated] = await Promise.all([updating, uninstalling]);

    expect(updated.record.version).toBe("1.1.0");
    expect(updated.record.stagedPath).not.toBe(installed.record.stagedPath);
    expect(parsedList()).toEqual({ version: 1, plugins: [otherRecord] });
    expect(runtime.host.getPlugin(NEW_ID)).toBeUndefined();
    expect(filesUnder(updated.record.stagedPath)).toEqual([]);
    expect(filesUnder(installed.record.stagedPath)).toEqual([]);
    expect(workers.length).toBeGreaterThanOrEqual(2);
    expect(workers.map((worker) => worker.terminated)).toEqual(workers.map(() => true));
    expect(disk.state.files.has(`${otherRecord.stagedPath}/manifest.json`)).toBe(true);
  });
});
