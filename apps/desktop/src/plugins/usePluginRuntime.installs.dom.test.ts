// @vitest-environment jsdom

import type { ListenForAppHandoff } from "../appHandoff/nativeMenu";
import {
  PLUGIN_WORKER_PROTOCOL_VERSION,
  PluginApiVersion,
  type PluginCommandContext,
  type PluginHandoffCommandResult,
  type PluginManifest,
  type PluginWorkerHandle
} from "@chemdraft/plugin-api";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { strictSessionFlushRefusal } from "../documentSession";
import { MemoryStorage } from "../testSupport/memoryStorage";
import { deferred } from "../testSupport/deferred";
import { createZipFixture, sidecarFor } from "../testSupport/zipFixture";
import appConfig from "../../src-tauri/tauri.conf.json";
import sent from "../appHandoff/__fixtures__/wire/send-file-sent.json";
import doneUnopened from "../appHandoff/__fixtures__/wire/run-companion-done-unopened.json";

const hookMocks = vi.hoisted(() => ({
  stagingFs: { readTextFile: vi.fn() },
  handoffTransport: vi.fn(),
  getVersion: vi.fn(),
  loadInstalledPlugins: vi.fn(),
  installPluginPackage: vi.fn(),
  uninstallPlugin: vi.fn(),
  updateInstalledPluginPackage: vi.fn(),
  pickPluginPackage: vi.fn(),
  prepareOfficialPluginInstall: vi.fn(),
  httpFetch: vi.fn()
}));
// The update path runs for real so a refused session write is proven to stop it before any request.
vi.mock("@tauri-apps/plugin-http", () => ({ fetch: hookMocks.httpFetch }));
vi.mock("./pickPluginPackage", async (importOriginal) => ({
  ...await importOriginal<typeof import("./pickPluginPackage")>(),
  pickPluginPackage: hookMocks.pickPluginPackage
}));
vi.mock("./pluginUpdates", async (importOriginal) => ({
  ...await importOriginal<typeof import("./pluginUpdates")>(),
  prepareOfficialPluginInstall: hookMocks.prepareOfficialPluginInstall
}));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: hookMocks.getVersion }));

vi.mock("../appHandoff/transport", async (importOriginal) => ({
  ...await importOriginal<typeof import("../appHandoff/transport")>(),
  createTauriAppHandoffTransport: () => hookMocks.handoffTransport
}));

vi.mock("./pluginStagingFs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./pluginStagingFs")>();
  return {
    ...actual,
    isTauriHost: () => true,
    createTauriPluginStagingFs: () => hookMocks.stagingFs
  };
});

vi.mock("./installPluginPackage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./installPluginPackage")>();
  return {
    ...actual,
    loadInstalledPlugins: hookMocks.loadInstalledPlugins,
    installPluginPackage: hookMocks.installPluginPackage,
    uninstallPlugin: hookMocks.uninstallPlugin,
    updateInstalledPluginPackage: hookMocks.updateInstalledPluginPackage
  };
});

import { PluginInstallError, PluginInstallErrorCodes, type InstalledPluginCatalogEntry } from "./installPluginPackage";
import { massFragmentPluginId } from "@chemdraft/plugin-mass-fragment";
import { createPluginRuntime } from "./createPluginRuntime";
import { loadInstalledPluginRecords } from "./installedPluginStore";
import type { PluginStagingFs } from "./pluginStagingFs";
import { PluginManagerDialog } from "./PluginManagerDialog";
import { loadDisabledPluginIds, saveDisabledPluginIds } from "./pluginPreferences";
import { LARGE_PLUGIN_PACKAGE_BYTES } from "./pickPluginPackage";
import type { PreparedPluginUpdate } from "./pluginUpdates";
import { usePluginRuntime, type PluginRuntimeView } from "./usePluginRuntime";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pluginId = "org.chemdraft.test.catalog-transition";

function manifest(version: string): PluginManifest {
  return {
    id: pluginId,
    name: "Catalog Transition Test Plugin",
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

function catalogEntry(version: string, sourceChecksum: string): InstalledPluginCatalogEntry {
  return {
    record: {
      id: pluginId,
      version,
      name: "Catalog Transition Test Plugin",
      stagedPath: `installed-plugins/by-package/${sourceChecksum}`,
      sourceChecksum,
      installedAt: "2026-07-25T12:00:00.000Z"
    },
    manifest: manifest(version),
    descriptor: undefined
  };
}

function preparedUpdate(): PreparedPluginUpdate {
  const nextManifest = manifest("2.0.0");
  const sourceChecksum = "b".repeat(64);
  return {
    offer: {
      pluginId,
      pluginName: nextManifest.name,
      installedVersion: "1.0.0",
      version: nextManifest.version,
      releaseUrl: "https://github.com/example/plugin/releases/tag/v2.0.0",
      packageUrl: "https://github.com/example/plugin/releases/download/v2.0.0/plugin-2.0.0.zip",
      packageName: "plugin-2.0.0.zip",
      sourceChecksum,
      compressedBytes: 1024,
      publishedAt: "2026-07-25T12:00:00.000Z"
    },
    inspection: {
      manifest: nextManifest,
      provenance: {
        sdk: "@chemdraft/plugin-api",
        sdkVersion: "0.1.0",
        sourceCommit: "eed188881f5c74e3e44683bd6f5ce60e18d5f559",
        sourceTree: "clean",
        licenseFile: "LICENSE",
        packagedAt: "2026-07-25T12:00:00.000Z"
      },
      sourceChecksum,
      entries: [],
      unpackedBytes: 1024
    },
    sourcePath: "https://github.com/example/plugin/releases/download/v2.0.0/plugin-2.0.0.zip",
    checksumVerified: true
  };
}

let container: HTMLElement | undefined;
let root: Root | undefined;

const defaultStagingFs = hookMocks.stagingFs;

beforeEach(() => {
  hookMocks.stagingFs = defaultStagingFs;
  hookMocks.stagingFs.readTextFile.mockReset();
  hookMocks.handoffTransport.mockReset();
  hookMocks.getVersion.mockReset().mockResolvedValue("1.9.99");
  hookMocks.loadInstalledPlugins.mockReset();
  hookMocks.installPluginPackage.mockReset();
  hookMocks.uninstallPlugin.mockReset();
  hookMocks.updateInstalledPluginPackage.mockReset();
  hookMocks.pickPluginPackage.mockReset();
  hookMocks.prepareOfficialPluginInstall.mockReset();
  hookMocks.httpFetch.mockReset().mockRejectedValue(new Error("network is not available in this test"));
  vi.stubGlobal("localStorage", new MemoryStorage());
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
  container = undefined;
  root = undefined;
  vi.unstubAllGlobals();
});

describe("usePluginRuntime installed catalog readiness", () => {
  it.each(["install", "update", "disabled update"] as const)("keeps the manager usable after %s", async operation => {
    const installing = operation === "install";
    const disabled = operation === "disabled update";
    saveDisabledPluginIds(new Set(installing || disabled ? [pluginId] : []));
    const initial = catalogEntry("1.0.0", "a".repeat(64));
    hookMocks.loadInstalledPlugins.mockResolvedValue({ installed: installing ? [] : [initial], failures: [] });

    const prepared = preparedUpdate();
    const candidate = catalogEntry("2.0.0", prepared.inspection.sourceChecksum);
    const setup = deferred<void>();
    const onSetup = vi.fn(() => {
      expect(loadDisabledPluginIds().has(pluginId)).toBe(false);
      return setup.promise;
    });
    const descriptor = {
      manifest: { ...candidate.manifest, apiVersion: "^0.1.29", setup: true },
      options: { onSetup },
      installedRecord: candidate.record
    };
    const commit = async ({ runtime }: { runtime: PluginRuntimeView["runtime"] }) => {
      if (!disabled) runtime.registerPlugin(descriptor.manifest, descriptor.options, candidate.record);
      return { record: candidate.record, descriptor };
    };
    hookMocks.installPluginPackage.mockImplementation(commit);
    hookMocks.updateInstalledPluginPackage.mockImplementation(commit);

    const onPluginsChanged = vi.fn();
    const cached = [{ status: "available", pluginId, installedVersion: initial.record.version,
      latestVersion: candidate.record.version, offer: prepared.offer }] as const;
    let view: PluginRuntimeView;
    function Probe() {
      view = usePluginRuntime({
        getActiveDocument: () => undefined,
        getSelection: () => ({ objectIds: [], molecules: [] })
      });
      return createElement(PluginManagerDialog, {
        runtime: view.runtime,
        bundledPlugins: view.bundledPlugins,
        installedPlugins: view.installedPlugins,
        installedPluginCatalogReady: view.installedPluginCatalogReady,
        onPickPackage: async () => prepared,
        onInstallPackage: view.installPackage,
        cachedPluginUpdateResults: view.installedPlugins[0]?.record.version === "1.0.0" ? cached : [],
        onCheckPluginUpdates: view.checkInstalledPluginUpdates,
        onPreparePluginUpdate: async () => prepared,
        onUpdatePlugin: view.updateInstalledPlugin,
        onUninstallPlugin: view.uninstallInstalledPlugin,
        onClose: () => {},
        onPluginsChanged
      });
    }
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root!.render(createElement(Probe)));
    const button = (action: string) => document.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!;
    await act(async () => button(installing ? "add-plugin-package" : "review-plugin-update").click());
    await act(async () => button(installing ? "confirm-install-package" : "confirm-plugin-update").click());

    expect(onPluginsChanged).toHaveBeenCalledOnce();
    expect(view!.installedPlugins[0]?.record.version).toBe("2.0.0");
    expect(document.querySelector('[data-testid="plugin-manager-dialog"]')?.getAttribute("aria-busy")).toBe("false");
    expect(button("add-plugin-package").disabled).toBe(false);
    expect(button("uninstall-plugin").disabled).toBe(false);
    const setupMessage = `Setting up ${descriptor.manifest.name}…`;
    if (disabled) {
      expect(onSetup).not.toHaveBeenCalled();
      expect(loadDisabledPluginIds().has(pluginId)).toBe(true);
      expect(document.body.textContent).not.toContain(setupMessage);
      const enable = document.querySelector<HTMLInputElement>(`input[aria-label="Enable ${descriptor.manifest.name}"]`)!;
      await act(async () => enable.click());
    }
    expect(onSetup).toHaveBeenCalledOnce();
    expect(document.body.textContent).toContain(setupMessage);
    await act(async () => setup.resolve());
    expect(document.body.textContent).not.toContain(setupMessage);
  });

  it.each(["catalog", "sideload"] as const)("dispatches native menu events and rechecks %s provenance", async source => {
    const id = "org.chemdraft.handoff.crystalBuilder";
    const commandId = "plugin.crystalBuilder.sendMolecule";
    const entry = catalogEntry("1.0.0", "a".repeat(64));
    const record = { ...entry.record, id, source, checksumVerified: true,
      repository: "jgassens/ChemDraft-CrystalBuilder-Plugin" };
    vi.stubGlobal("__CHEMDRAFT_HANDOFF_SIDELOAD_ALLOWED__", source === "sideload");
    const handoffManifest = { ...entry.manifest, id, name: "Send to Crystal Builder",
      permissions: ["apps.handoff", "native.execute", "selection.read"] as const,
      companions: [{ id: "mofBuild", tool: { macos: "Contents/MacOS/xtal", windows: "xtal.exe" },
        testedVersions: ["1.1.1"], combinations: { small: { repeat: "1x1x1" } }, steps: [
          { id: "preflight", args: ["capabilities", "--json"], timeoutSeconds: 30 },
          { id: "build", args: ["-o", "{outputFile:cif}", "--json"], timeoutSeconds: 30 }
        ] }],
      contributes: { ...entry.manifest.contributes, commands: [{ id: commandId, title: "Send" }],
        menus: [{ id: "menu.crystalBuilder.sendMolecule", commandId, title: "Send" }] } };
    hookMocks.loadInstalledPlugins.mockResolvedValue({ installed: [], failures: [] });
    hookMocks.handoffTransport.mockResolvedValue(sent);
    hookMocks.stagingFs.readTextFile.mockResolvedValue(JSON.stringify({ version: 1, plugins: [record] }));
    const status = vi.fn();
    const runningVersion = deferred<string>();
    hookMocks.getVersion.mockReturnValue(runningVersion.promise);
    const identities: (PluginCommandContext["host"])[] = [];
    let view: PluginRuntimeView | undefined;
    const invocation = { pluginId: id, commandId, nonce: "2".repeat(32) };
    let click: () => Promise<void>;
    const listenForAppHandoff: ListenForAppHandoff = dispatch => {
      click = () => dispatch(invocation);
      return () => {};
    };
    function Probe() {
      view = usePluginRuntime({
        listenForAppHandoff,
        getActiveDocument: () => undefined,
        getSelection: warnings => {
          warnings?.push("Selection contains unsupported labels.");
          return { objectIds: [], molecules: [] };
        },
        onAppHandoffStatus: message => status(message)
      });
      return null;
    }
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root!.render(createElement(Probe)));
    // The snapshot's selection warnings describe its molfile, so this send is a molfile.
    const request = { appId: "chosen", fileName: "model", extension: "mol" as const, text: "test data" };
    let attempt: (apps: NonNullable<PluginCommandContext["apps"]>) => Promise<unknown> = apps => apps.sendFile(request);
    let pluginStatus: string | undefined = "  File\r\n\u202eopened.\u2069 ";
    await act(async () => {
      view!.runtime.registerPlugin(handoffManifest, { execution: "worker",
        commandHandlers: { [commandId]: async (context): Promise<PluginHandoffCommandResult | undefined> => {
          await context.selection!.getSelection();
          identities.push(context.host);
          const result = await attempt(context.apps!).catch(() => undefined);
          if (result && typeof result === "object" && "status" in result && result.status === "failed") {
            const message = "diagnostic" in result
              ? (result.diagnostic as { json: { message: string } }).json.message
              : "ChemDraft verified\u200b this build. " + "🧪".repeat(600);
            return { ok: false, error: { code: "plugin-error", message } };
          }
          if (pluginStatus !== undefined) return { ok: true, data: { status: pluginStatus } };
        } } }, record);
    });
    await act(async () => {
      const first = click();
      expect(identities).toEqual([]);
      runningVersion.resolve("1.9.99");
      await first;
    });
    expect(hookMocks.handoffTransport).toHaveBeenCalledExactlyOnceWith(invocation, "sendFile", request);
    expect(status.mock.calls).toEqual([
      ["Sent the handoff file to the chosen app."],
      ["Sent the handoff file to the chosen app.\nPlugin (Send to Crystal Builder): File opened.\nSelection warning: Selection contains unsupported labels."]
    ]);
    expect(identities).toEqual([{ name: "ChemDraft", version: "1.9.99" }]);
    expect("1.9.99").not.toBe(appConfig.version);
    hookMocks.handoffTransport.mockResolvedValueOnce({ status: "declined" });
    await act(async () => { await click(); });
    expect(status.mock.calls.slice(-2)).toEqual([
      ["App handoff cancelled."], ["App handoff cancelled.\nSelection warning: Selection contains unsupported labels."]
    ]);
    hookMocks.handoffTransport.mockResolvedValueOnce({ status: "failed", code: "launch-failed", message: "The app refused to open the file." });
    await act(async () => { await click(); });
    expect(status.mock.calls.slice(-2)).toEqual([
      ["App handoff failed: The app refused to open the file."],
      [`App handoff failed: The app refused to open the file.\nPlugin (Send to Crystal Builder): ChemDraft verified this build. ${"🧪".repeat(468)}…\nSelection warning: Selection contains unsupported labels.`]
    ]);
    hookMocks.handoffTransport.mockRejectedValueOnce(new Error("The native endpoint refused the handoff."));
    await act(async () => { await click(); });
    expect(status).toHaveBeenLastCalledWith("The native endpoint refused the handoff.\nSelection warning: Selection contains unsupported labels.");
    hookMocks.stagingFs.readTextFile.mockResolvedValue(JSON.stringify({ version: 1, plugins: [{ ...record, version: "2.0.0" }] }));
    await act(async () => { await click(); });
    expect(status).toHaveBeenLastCalledWith(expect.stringContaining("checksum-verified install"));
    expect(hookMocks.handoffTransport).toHaveBeenCalledTimes(4);
    expect(hookMocks.stagingFs.readTextFile).toHaveBeenCalledTimes(5);
    expect(identities.slice(1)).toEqual(Array(4).fill({ name: "ChemDraft", version: "1.9.99" }));
    expect(hookMocks.getVersion).toHaveBeenCalledOnce();

    hookMocks.stagingFs.readTextFile.mockResolvedValue(JSON.stringify({ version: 1, plugins: [record] }));
    attempt = apps => apps.sendFile({ ...request, appId: "" });
    await act(async () => { await click(); });
    expect(status).toHaveBeenLastCalledWith(expect.stringContaining("Invalid apps.sendFile request"));
    expect(hookMocks.handoffTransport).toHaveBeenCalledTimes(4);

    attempt = async apps => {
      await apps.sendFile({ ...request, appId: "" }).catch(() => undefined);
      return apps.sendFile(request);
    };
    await act(async () => { await click(); });
    expect(status).toHaveBeenLastCalledWith("Sent the handoff file to the chosen app.\nPlugin (Send to Crystal Builder): File opened.\nSelection warning: Selection contains unsupported labels.");

    const undeclared = { appId: request.appId, pipeline: "undeclared", combination: "small" };
    attempt = async apps => {
      await apps.runCompanion(undeclared).catch(() => undefined);
      return apps.sendFile(request);
    };
    await act(async () => { await click(); });
    expect(status.mock.lastCall![0].split("\n")).toEqual([
      "Sent the handoff file to the chosen app.",
      expect.stringContaining("declared by the plugin"),
      "Plugin (Send to Crystal Builder): File opened.",
      "Selection warning: Selection contains unsupported labels."
    ]);

    // A picker or availability check cannot turn a refused submission into a success.
    attempt = async apps => {
      await apps.sendFile({ ...request, appId: "" }).catch(() => undefined);
      return apps.status({ appId: request.appId });
    };
    hookMocks.handoffTransport.mockResolvedValueOnce({ available: true });
    await act(async () => { await click(); });
    expect(status).toHaveBeenLastCalledWith(
      "Invalid apps.sendFile request at appId.\nSelection warning: Selection contains unsupported labels."
    );

    status.mockClear();
    attempt = async apps => {
      const pendingSend = apps.sendFile(request);
      await apps.sendFile({ ...request, appId: "" }).catch(() => undefined);
      return pendingSend;
    };
    await act(async () => { await click(); });
    expect(status.mock.lastCall![0].split("\n")).toEqual([
      "Sent the handoff file to the chosen app.",
      "Invalid apps.sendFile request at appId.",
      "Plugin (Send to Crystal Builder): File opened.",
      "Selection warning: Selection contains unsupported labels."
    ]);
    expect(status.mock.calls[1]?.[0]).toBe(
      "Sent the handoff file to the chosen app.\nInvalid apps.sendFile request at appId."
    );

    status.mockClear();
    hookMocks.handoffTransport.mockClear();
    attempt = async apps => {
      await apps.sendFile(request);
      return apps.sendFile(request);
    };
    await act(async () => { await click(); });
    expect(hookMocks.handoffTransport).toHaveBeenCalledExactlyOnceWith(invocation, "sendFile", request);
    expect(status.mock.lastCall![0].split("\n")).toEqual([
      "Sent the handoff file to the chosen app.",
      expect.stringContaining("one file or run one companion pipeline"),
      "Plugin (Send to Crystal Builder): File opened.",
      "Selection warning: Selection contains unsupported labels."
    ]);
    expect(status.mock.calls[1]?.[0]).toBe(
      "Sent the handoff file to the chosen app.\nA plugin may send one file or run one companion pipeline per command invocation."
    );

    pluginStatus = undefined;
    attempt = apps => apps.sendFile(request);
    await act(async () => { await click(); });
    expect(status).toHaveBeenLastCalledWith(
      "Sent the handoff file to the chosen app.\nSelection warning: Selection contains unsupported labels."
    );

    const waiting = deferred<void>();
    hookMocks.stagingFs.readTextFile.mockImplementationOnce(() => waiting.promise);
    attempt = async apps => { void apps.sendFile(request).catch(() => undefined); };
    await act(async () => { await click(); });
    expect(status).toHaveBeenLastCalledWith(expect.stringContaining("before app handoff completed"));
    await act(async () => { waiting.resolve(); });

    attempt = apps => apps.runCompanion({ appId: request.appId, pipeline: "mofBuild", combination: "small", openOutput: true });
    hookMocks.handoffTransport.mockResolvedValueOnce({
      status: "failed", code: "exit-nonzero", message: "The build step exited unsuccessfully.",
      diagnostic: { step: "build", exitCode: 2, json: { message: "The linker has three connection points." } }
    });
    await act(async () => { await click(); });
    expect(status).toHaveBeenLastCalledWith(
      "Companion build failed: The build step exited unsuccessfully.\nPlugin (Send to Crystal Builder): The linker has three connection points."
    );

    pluginStatus = "C6H4X2 build completed.";
    hookMocks.handoffTransport.mockResolvedValueOnce(doneUnopened);
    await act(async () => { await click(); });
    expect(status).toHaveBeenLastCalledWith(
      "Build completed, but ChemDraft could not send it to the chosen app.\nPlugin (Send to Crystal Builder): C6H4X2 build completed."
    );

    attempt = async apps => {
      await apps.status({ appId: "" }).catch(() => undefined);
      return apps.runCompanion({ appId: request.appId, pipeline: "mofBuild", combination: "small", openOutput: true });
    };
    hookMocks.handoffTransport.mockResolvedValueOnce(doneUnopened);
    await act(async () => { await click(); });
    expect(status.mock.lastCall![0].split("\n")).toEqual([
      "Build completed, but ChemDraft could not send it to the chosen app.",
      "Invalid apps.status request at appId.",
      "Plugin (Send to Crystal Builder): C6H4X2 build completed."
    ]);

    // The 3D route (Send as MOF Linker) sends a CIF, never the snapshot's molfile: the molfile
    // writer's warnings ("Its label is lost in the molfile") do not describe what was sent.
    attempt = apps => apps.sendFile({ ...request, extension: "cif" });
    await act(async () => { await click(); });
    expect(status).toHaveBeenLastCalledWith("Sent the handoff file to the chosen app.\nPlugin (Send to Crystal Builder): C6H4X2 build completed.");
    // A command that sends nothing produced no molfile either.
    attempt = async () => undefined;
    await act(async () => { await click(); });
    expect(status).toHaveBeenLastCalledWith("Plugin (Send to Crystal Builder): C6H4X2 build completed.");
    // An SD file is a molfile: its warnings are reported as before.
    attempt = apps => apps.sendFile({ ...request, extension: "sdf" });
    await act(async () => { await click(); });
    expect(status).toHaveBeenLastCalledWith(
      "Sent the handoff file to the chosen app.\nPlugin (Send to Crystal Builder): C6H4X2 build completed.\nSelection warning: Selection contains unsupported labels."
    );
  });

  it.each([
    [PluginInstallErrorCodes.UninstallStorageDeleteFailed, "its stored settings could not be deleted: permission denied"],
    [PluginInstallErrorCodes.UninstallExternalToolConsentClearFailed, "its external-tool permissions could not be deleted: permission denied"]
  ])("removes the UI entry and disabled flag before surfacing a post-uninstall cleanup error (%s)", async (code, detail) => {
    const initial = catalogEntry("1.0.0", "a".repeat(64));
    hookMocks.loadInstalledPlugins.mockResolvedValue({ installed: [initial], failures: [] });
    const error = new PluginInstallError(code, `Plugin "${pluginId}" was uninstalled, but ${detail}`);
    hookMocks.uninstallPlugin.mockRejectedValue(error);
    saveDisabledPluginIds(new Set([pluginId, "org.chemdraft.other"]));

    let view: PluginRuntimeView | undefined;
    function Probe() {
      view = usePluginRuntime({
        getActiveDocument: () => undefined,
        getSelection: () => ({ objectIds: [], molecules: [] })
      });
      return null;
    }
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(createElement(Probe));
      await Promise.resolve();
    });
    expect(view?.installedPlugins).toHaveLength(1);
    await act(async () => {
      await expect(view!.uninstallInstalledPlugin!(pluginId)).rejects.toBe(error);
    });
    expect(hookMocks.uninstallPlugin).toHaveBeenCalledWith(
      expect.objectContaining({ bundledPlugins: view!.bundledPlugins })
    );
    expect(view?.installedPlugins).toEqual([]);
    expect([...loadDisabledPluginIds()]).toEqual(["org.chemdraft.other"]);
  });

  it("withholds update actions until loading completes and refreshes the catalog after an update", async () => {
    const initial = catalogEntry("1.0.0", "a".repeat(64));
    let finishLoad!: (result: {
      installed: readonly InstalledPluginCatalogEntry[];
      failures: readonly [];
    }) => void;
    hookMocks.loadInstalledPlugins.mockReturnValue(
      new Promise((resolve) => {
        finishLoad = resolve;
      })
    );

    let view: PluginRuntimeView | undefined;
    function Probe() {
      view = usePluginRuntime({
        getActiveDocument: () => undefined,
        getSelection: () => ({ objectIds: [], molecules: [] })
      });
      return null;
    }

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root!.render(createElement(Probe));
    });

    expect(view?.installedPluginCatalogReady).toBe(false);
    expect(view?.installedPlugins).toEqual([]);
    expect(view?.checkInstalledPluginUpdates).toBeUndefined();
    expect(view?.prepareInstalledPluginUpdate).toBeUndefined();
    expect(view?.updateInstalledPlugin).toBeUndefined();

    await act(async () => {
      finishLoad({ installed: [initial], failures: [] });
      await Promise.resolve();
    });

    expect(view?.installedPluginCatalogReady).toBe(true);
    expect(view?.installedPlugins.map((entry) => entry.record.version)).toEqual(["1.0.0"]);
    expect(view?.checkInstalledPluginUpdates).toEqual(expect.any(Function));
    await expect(view!.checkInstalledPluginUpdates!()).resolves.toEqual([
      {
        status: "unsupported",
        pluginId,
        installedVersion: "1.0.0"
      }
    ]);

    const prepared = preparedUpdate();
    const updated = catalogEntry("2.0.0", prepared.inspection.sourceChecksum);
    const descriptor = {
      manifest: updated.manifest,
      options: { commandHandlers: {} }
    };
    hookMocks.updateInstalledPluginPackage.mockResolvedValue({
      record: updated.record,
      descriptor
    });

    await act(async () => {
      await view!.updateInstalledPlugin!(prepared);
    });

    expect(hookMocks.updateInstalledPluginPackage).toHaveBeenCalledWith(
      expect.objectContaining({
        current: initial,
        inspection: prepared.inspection
      })
    );
    expect(view?.installedPlugins.map((entry) => entry.record.version)).toEqual(["2.0.0"]);
    expect(view?.installedPlugins[0]?.manifest).toBe(updated.manifest);
  });

  it("clears a stale disabled preference for the id a fresh install takes", async () => {
    // Left by the removed bundled canary that used the same id as the catalog plugin.
    saveDisabledPluginIds(new Set([pluginId, "org.chemdraft.other"]));
    hookMocks.loadInstalledPlugins.mockResolvedValue({ installed: [], failures: [] });
    const installed = catalogEntry("1.0.0", "c".repeat(64));
    hookMocks.installPluginPackage.mockResolvedValue({
      record: installed.record,
      descriptor: { manifest: installed.manifest, options: { commandHandlers: {} } }
    });

    let view: PluginRuntimeView | undefined;
    function Probe() {
      view = usePluginRuntime({
        getActiveDocument: () => undefined,
        getSelection: () => ({ objectIds: [], molecules: [] })
      });
      return null;
    }
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(createElement(Probe));
      await Promise.resolve();
    });

    await act(async () => {
      await view!.installPackage!(preparedUpdate().inspection);
    });

    expect(hookMocks.installPluginPackage).toHaveBeenCalledOnce();
    // After a restart, loadInstalledPlugins reads this set: the new install must load enabled.
    expect([...loadDisabledPluginIds()]).toEqual(["org.chemdraft.other"]);
    expect(view?.installedPlugins.map((entry) => entry.record.id)).toEqual([pluginId]);
  });

  describe("an installed plugin that cannot load", () => {
    const failedId = "org.chemdraft.test.newer-api";
    const commandId = "plugin.newerApi.run";

    /** In-memory staging filesystem, the same contract the Tauri one implements. */
    class MemoryStagingFs implements PluginStagingFs {
      readonly files = new Map<string, Uint8Array>();
      async writeFile(path: string, bytes: Uint8Array) { this.files.set(path, bytes.slice()); }
      async readTextFile(path: string) {
        const bytes = this.files.get(path);
        return bytes ? new TextDecoder().decode(bytes) : undefined;
      }
      async writeTextFile(path: string, text: string) { this.files.set(path, new TextEncoder().encode(text)); }
      async rename(oldPath: string, newPath: string) {
        const bytes = this.files.get(oldPath);
        if (!bytes) throw new Error(`Missing source path ${oldPath}`);
        this.files.set(newPath, bytes);
        this.files.delete(oldPath);
      }
      async readDirNames(path: string) {
        const names = new Set<string>();
        for (const key of this.files.keys()) {
          if (!key.startsWith(`${path}/`)) continue;
          const rest = key.slice(path.length + 1);
          const slash = rest.indexOf("/");
          if (slash > 0) names.add(rest.slice(0, slash));
        }
        return [...names];
      }
      async removeDir(path: string) {
        for (const key of [...this.files.keys()]) {
          if (key === path || key.startsWith(`${path}/`)) this.files.delete(key);
        }
      }
      async mkdir() {}
      async exists(path: string) {
        return this.files.has(path) || [...this.files.keys()].some((key) => key.startsWith(`${path}/`));
      }
    }

    /** Answers the real handshake with the API version the package's entry would announce. */
    function fakeWorker(apiVersion: string): PluginWorkerHandle {
      let terminated = false;
      const listeners = new Set<(event: { data: unknown }) => void>();
      return {
        postMessage: (message: unknown) => {
          const request = message as { kind?: string; commandRequestId?: number };
          if (request.kind !== "invokeCommand") return;
          queueMicrotask(() => {
            if (terminated) return;
            for (const listener of listeners) {
              listener({ data: { kind: "commandSettled", commandRequestId: request.commandRequestId, ok: true, value: {} } });
            }
          });
        },
        terminate: () => { terminated = true; },
        addEventListener: (type: string, listener: (event: { data: unknown }) => void) => {
          if (type !== "message") return;
          listeners.add(listener);
          queueMicrotask(() => {
            if (!terminated) listener({ data: { kind: "ready", protocolVersion: PLUGIN_WORKER_PROTOCOL_VERSION, apiVersion } });
          });
        },
        removeEventListener: (_type: string, listener: (event: { data: unknown }) => void) => { listeners.delete(listener); }
      } as unknown as PluginWorkerHandle;
    }

    async function packageInspection(apiVersion: string, hostApiVersion?: string, id = failedId) {
      const actual = await vi.importActual<typeof import("./installPluginPackage")>("./installPluginPackage");
      const zip = await createZipFixture([
        { path: "manifest.json", content: JSON.stringify({
          id, name: "Newer API Plugin", version: "3.0.0", apiVersion, entry: "entry.js",
          permissions: ["ui.menu"],
          contributes: {
            commands: [{ id: commandId, title: "Run Newer API", requiredPermissions: [], enabled: true }],
            menus: [{ id: "menu.newerApi.run", title: "Run Newer API", commandId, location: "analyze", requiredPermissions: ["ui.menu"] }],
            panels: [], toolbarButtons: [], toolsets: [], inspectors: [], templates: [], importers: [], exporters: [],
            analyzers: [], transformers: [], recognizers: []
          },
          chemdraftPackage: {
            sdk: "@chemdraft/plugin-api", sdkVersion: "0.1.0", sourceCommit: "0fd3eceec674f207fe2651fe7a19f6438a55fb17",
            sourceTree: "clean", licenseFile: "LICENSE", packagedAt: "2026-12-09T00:00:00.000Z"
          }
        }) },
        { path: "entry.js", content: "export const entry = true;" },
        { path: "LICENSE", content: "Test." }
      ]);
      return actual.inspectPluginPackage({ zipBytes: zip, sidecar: await sidecarFor(zip), hostApiVersion });
    }

    it.each([false, true])(
      "removes the record and the id's permissions, leaving a bundled plugin with that id registered (bundled disabled: %s)",
      async (bundledDisabled) => {
        const actual = await vi.importActual<typeof import("./installPluginPackage")>("./installPluginPackage");
        const origin = "tauri://localhost";
        const fs = new MemoryStagingFs();
        (hookMocks as { stagingFs: unknown }).stagingFs = fs;

        // A package of the bundled mass analyzer, recorded by a ChemDraft with a newer plugin API.
        const newerHost = "0.2.5";
        const { record } = await actual.installPluginPackage({
          runtime: createPluginRuntime({ getActiveDocument: () => undefined }),
          fs,
          inspection: await packageInspection("^0.2.0", newerHost, massFragmentPluginId),
          origin,
          hostApiVersion: newerHost,
          createWorker: () => fakeWorker("^0.2.0")
        });
        if (bundledDisabled) {
          // A disabled install is never handshaken, so make this one unloadable another way: its staged
          // manifest is gone.
          for (const key of [...fs.files.keys()]) {
            if (key === `${record.stagedPath}/manifest.json`) fs.files.delete(key);
          }
        }
        const disabledBefore = bundledDisabled ? [massFragmentPluginId, "org.chemdraft.other"] : ["org.chemdraft.other"];
        saveDisabledPluginIds(new Set(disabledBefore));

        hookMocks.loadInstalledPlugins.mockImplementation((options: Parameters<typeof actual.loadInstalledPlugins>[0]) =>
          actual.loadInstalledPlugins({ ...options, origin, createWorker: () => fakeWorker("^0.2.0") }));
        hookMocks.uninstallPlugin.mockImplementation(actual.uninstallPlugin);

        let view: PluginRuntimeView | undefined;
        function Probe() {
          view = usePluginRuntime({
            getActiveDocument: () => undefined,
            getSelection: () => ({ objectIds: [], molecules: [] })
          });
          return createElement(PluginManagerDialog, {
            runtime: view.runtime,
            bundledPlugins: view.bundledPlugins,
            installedPlugins: view.installedPlugins,
            installedPluginCatalogReady: view.installedPluginCatalogReady,
            onUninstallPlugin: view.uninstallInstalledPlugin,
            onClose: () => {}
          });
        }
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        await act(async () => root!.render(createElement(Probe)));
        for (let attempt = 0; attempt < 20 && !view!.installedPluginCatalogReady; attempt += 1) {
          await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
        }
        expect(view!.installedPluginCatalogReady).toBe(true);

        const runtime = view!.runtime;
        const live = runtime.host.getPlugin(massFragmentPluginId);
        expect(live === undefined).toBe(bundledDisabled);
        const failedRow = () =>
          document.querySelector<HTMLElement>(`li[data-plugin-id="${massFragmentPluginId}"][data-load-failed="true"]`);
        expect(failedRow()).not.toBeNull();

        const unregister = vi.spyOn(runtime, "unregisterPlugin");
        const register = vi.spyOn(runtime, "registerPlugin");
        const cancelTools = vi.spyOn(runtime.externalTools, "cancelAllForPlugin");
        const clearToolConsent = vi.spyOn(runtime.externalTools, "consentClearPlugin").mockResolvedValue();
        const clearHandoffConsents = vi.spyOn(runtime.appHandoffConsents!, "clearPlugin").mockResolvedValue();
        const forgetSetup = vi.spyOn(runtime.host, "forgetPluginSetup");

        await act(async () =>
          failedRow()!.querySelector<HTMLButtonElement>('[data-action="uninstall-plugin"]')!.click());

        // The stale record and its staged files are gone, and so is its row.
        expect(failedRow()).toBeNull();
        expect(await loadInstalledPluginRecords(fs)).toEqual([]);
        expect([...fs.files.keys()].some((key) => key.startsWith(`${record.stagedPath}/`))).toBe(false);
        expect(document.querySelector(".plugin-manager-error")).toBeNull();
        expect(view!.installedPlugins).toEqual([]);
        // The bundled plugin is exactly as it was: same registration (or still off), same preference.
        expect(runtime.host.getPlugin(massFragmentPluginId)).toBe(live);
        expect(document.querySelector(`li[data-plugin-id="${massFragmentPluginId}"]`)).not.toBeNull();
        expect(unregister).not.toHaveBeenCalled();
        expect(register).not.toHaveBeenCalled();
        expect(cancelTools).not.toHaveBeenCalled();
        // Permissions are kept per plugin id, so they go with the record; the bundled plugin asks again.
        expect(clearToolConsent).toHaveBeenCalledExactlyOnceWith(massFragmentPluginId);
        expect(clearHandoffConsents).toHaveBeenCalledExactlyOnceWith(massFragmentPluginId);
        // Its setup receipt and settings stay.
        expect(forgetSetup).not.toHaveBeenCalled();
        expect([...loadDisabledPluginIds()].sort()).toEqual([...disabledBefore].sort());
      }
    );

    it("lists it with its reason and Uninstall, never registers it, and lets the same id install afterwards", async () => {
      const actual = await vi.importActual<typeof import("./installPluginPackage")>("./installPluginPackage");
      const origin = "tauri://localhost";
      const fs = new MemoryStagingFs();
      (hookMocks as { stagingFs: unknown }).stagingFs = fs;

      // Recorded by a ChemDraft with a newer plugin API; this build provides PluginApiVersion.
      const newerHost = "0.2.5";
      await actual.installPluginPackage({
        runtime: createPluginRuntime({ getActiveDocument: () => undefined }),
        fs,
        inspection: await packageInspection("^0.2.0", newerHost),
        origin,
        hostApiVersion: newerHost,
        createWorker: () => fakeWorker("^0.2.0")
      });

      let workerApiVersion = "^0.2.0";
      hookMocks.loadInstalledPlugins.mockImplementation((options: Parameters<typeof actual.loadInstalledPlugins>[0]) =>
        actual.loadInstalledPlugins({ ...options, origin, createWorker: () => fakeWorker(workerApiVersion) }));
      hookMocks.installPluginPackage.mockImplementation((options: Parameters<typeof actual.installPluginPackage>[0]) =>
        actual.installPluginPackage({ ...options, origin, createWorker: () => fakeWorker(workerApiVersion) }));
      hookMocks.uninstallPlugin.mockImplementation(actual.uninstallPlugin);

      // Package buffers are released after each install or refusal, so every pick gets a fresh inspection.
      let nextPick: Awaited<ReturnType<typeof packageInspection>> | undefined;
      let view: PluginRuntimeView | undefined;
      function Probe() {
        view = usePluginRuntime({
          getActiveDocument: () => undefined,
          getSelection: () => ({ objectIds: [], molecules: [] })
        });
        return createElement(PluginManagerDialog, {
          runtime: view.runtime,
          bundledPlugins: view.bundledPlugins,
          installedPlugins: view.installedPlugins,
          installedPluginCatalogReady: view.installedPluginCatalogReady,
          onPickPackage: async () => ({ inspection: nextPick!, sourcePath: "newer-api-3.0.0.zip", checksumVerified: true }),
          onInstallPackage: view.installPackage,
          onUninstallPlugin: view.uninstallInstalledPlugin,
          onClose: () => {}
        });
      }
      container = document.createElement("div");
      document.body.appendChild(container);
      root = createRoot(container);
      await act(async () => root!.render(createElement(Probe)));
      for (let attempt = 0; attempt < 20 && !view!.installedPluginCatalogReady; attempt += 1) {
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      }
      expect(view!.installedPluginCatalogReady).toBe(true);

      const row = () => document.querySelector<HTMLElement>(`li[data-plugin-id="${failedId}"]`);
      const uninstallButton = () =>
        row()?.querySelector<HTMLButtonElement>(`[data-action="uninstall-plugin"][data-plugin-id="${failedId}"]`);
      expect(row()?.dataset.loadFailed).toBe("true");
      expect(row()?.textContent).toContain("Newer API Plugin");
      expect(row()?.querySelector(`[data-load-error="${failedId}"]`)?.textContent).toBe(
        `Could not load: Needs plugin API 0.2.0; this ChemDraft supports ${PluginApiVersion}.`
      );
      expect(uninstallButton()?.disabled).toBe(false);
      // No toggle: it has nothing that could be enabled.
      expect(row()?.querySelector('input[type="checkbox"]')).toBeNull();

      // Fail-closed: the unloadable install registered nothing.
      expect(view!.runtime.host.getPlugin(failedId)).toBeUndefined();
      expect(view!.runtime.host.commands.has(commandId)).toBe(false);
      expect(view!.isPluginCommand(commandId)).toBe(false);
      expect(JSON.stringify(view!.pluginMenuItems)).not.toContain(commandId);

      // Installing the same id is still refused while the record exists, and says where to go.
      workerApiVersion = "^0.1.0";
      const button = (action: string) => document.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
      nextPick = await packageInspection("^0.1.0");
      await act(async () => button("add-plugin-package")!.click());
      await act(async () => button("confirm-install-package")!.click());
      expect(document.querySelector(".plugin-manager-error")?.textContent).toContain(
        `"${failedId}" is already installed (version 3.0.0) but could not load. Uninstall it in Plugin Manager, then install this package.`
      );
      expect(view!.runtime.host.getPlugin(failedId)).toBeUndefined();

      // The consent stores are native (Tauri); jsdom has none. Everything else uninstall does runs.
      const clearHandoffConsents = vi.spyOn(view!.runtime.appHandoffConsents!, "clearPlugin").mockResolvedValue();
      vi.spyOn(view!.runtime.externalTools, "consentClearPlugin").mockResolvedValue();
      await act(async () => uninstallButton()!.click());
      expect(clearHandoffConsents).toHaveBeenCalledWith(failedId);
      expect(row()).toBeNull();
      expect(await loadInstalledPluginRecords(fs)).toEqual([]);
      expect([...fs.files.keys()].some((key) => key.includes("installed-plugins/packages/"))).toBe(false);
      expect(document.querySelector(".plugin-manager-error")).toBeNull();

      nextPick = await packageInspection("^0.1.0");
      if (!button("confirm-install-package")) await act(async () => button("add-plugin-package")!.click());
      await act(async () => button("confirm-install-package")!.click());
      expect(document.querySelector(".plugin-manager-error")).toBeNull();
      expect(row()?.dataset.loadFailed).toBeUndefined();
      expect(row()?.querySelector('input[type="checkbox"]')).not.toBeNull();
      expect(view!.runtime.host.getPlugin(failedId)?.manifest.version).toBe("3.0.0");
      expect(view!.runtime.host.commands.has(commandId)).toBe(true);
      expect((await loadInstalledPluginRecords(fs)).map((record) => record.id)).toEqual([failedId]);
    });
  });
});

describe("usePluginRuntime startup with an unreadable installed-plugin list", () => {
  it("reports why the list could not be read, writes nothing, and lists nothing as installed", async () => {
    // What the Tauri binding throws for a list it is not allowed to read: not "not found", so not absent.
    const denied = "failed to open file at path: /app-data/installed-plugins.json with error: " +
      "Permission denied (os error 13)";
    const writes = vi.fn(async () => {
      throw new Error("startup must not write while the list is unreadable");
    });
    const fs = {
      readTextFile: vi.fn(async (path: string) => {
        if (path === "installed-plugins.json") throw new Error(denied);
        return undefined;
      }),
      writeFile: writes,
      writeTextFile: writes,
      rename: writes,
      removeDir: writes,
      mkdir: writes,
      readDirNames: vi.fn(async () => []),
      exists: vi.fn(async () => false)
    };
    hookMocks.stagingFs = fs as unknown as typeof hookMocks.stagingFs;
    const actual = await vi.importActual<typeof import("./installPluginPackage")>("./installPluginPackage");
    hookMocks.loadInstalledPlugins.mockImplementation(actual.loadInstalledPlugins);

    let view: PluginRuntimeView | undefined;
    function Probe() {
      view = usePluginRuntime({
        getActiveDocument: () => undefined,
        getSelection: () => ({ objectIds: [], molecules: [] })
      });
      return null;
    }
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root!.render(createElement(Probe)));
    for (let attempt = 0; attempt < 20 && !view!.installedPluginCatalogReady; attempt += 1) {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    }
    expect(view!.installedPluginCatalogReady).toBe(true);

    const reported = view!.runtime.panels.getDiagnostics()
      .filter((diagnostic) => diagnostic.code === "installed-plugin-catalog-unreadable");
    expect(reported).toHaveLength(1);
    expect(reported[0].message).toMatch(/^Cannot read the installed-plugin list: /);
    expect(reported[0].message).toContain("Permission denied (os error 13)");
    expect(view!.installedPlugins).toEqual([]);
    expect(writes).not.toHaveBeenCalled();
    expect(fs.readDirNames).not.toHaveBeenCalled();
  });
});

describe("usePluginRuntime saves open documents before a large package", () => {
  async function mountHook(flushSessionBeforeLargePackage?: () => Promise<void>): Promise<() => PluginRuntimeView> {
    hookMocks.loadInstalledPlugins.mockResolvedValue({ installed: [catalogEntry("1.0.0", "a".repeat(64))], failures: [] });
    let view: PluginRuntimeView | undefined;
    function Probe() {
      view = usePluginRuntime({
        getActiveDocument: () => undefined,
        getSelection: () => ({ objectIds: [], molecules: [] }),
        flushSessionBeforeLargePackage
      });
      return null;
    }
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(createElement(Probe));
      await Promise.resolve();
    });
    return () => view!;
  }

  /** An offer the trusted-catalog check accepts, so a download that is allowed really starts. */
  function offerOf(compressedBytes: number) {
    return {
      ...preparedUpdate().offer,
      pluginId: "org.chemdraft.nmr.predictor",
      pluginName: "NMR Shift Predictor",
      installedVersion: "0.0.9",
      version: "0.1.0",
      packageName: "nmr-predictor-0.1.0.zip",
      packageUrl: "https://github.com/jgassens/ChemDraft-NMR-Plugin/releases/download/v0.1.0/nmr-predictor-0.1.0.zip",
      compressedBytes
    };
  }

  it("hands the hook to the file picker", async () => {
    const flush = vi.fn(async () => undefined);
    const view = await mountHook(flush);
    hookMocks.pickPluginPackage.mockResolvedValue(undefined);
    await view().pickPackage!();
    expect(hookMocks.pickPluginPackage).toHaveBeenCalledExactlyOnceWith({ flushSessionBeforeLargePackage: flush });
  });

  it("hands the hook to an official install", async () => {
    const flush = vi.fn(async () => undefined);
    const view = await mountHook(flush);
    hookMocks.prepareOfficialPluginInstall.mockResolvedValue(undefined);
    await view().prepareOfficialPluginInstall!("org.chemdraft.nmr.predictor");
    expect(hookMocks.prepareOfficialPluginInstall).toHaveBeenCalledExactlyOnceWith(
      "org.chemdraft.nmr.predictor", { flushSessionBeforeLargePackage: flush });
  });

  it("writes the session before downloading an update of 100 MiB or more", async () => {
    const flush = vi.fn(async () => { expect(hookMocks.httpFetch).not.toHaveBeenCalled(); });
    const view = await mountHook(flush);
    await expect(view().prepareInstalledPluginUpdate!(offerOf(LARGE_PLUGIN_PACKAGE_BYTES))).rejects.toThrow();
    expect(flush).toHaveBeenCalledOnce();
    expect(hookMocks.httpFetch).toHaveBeenCalled();
  });

  it("does not write the session before downloading a small update", async () => {
    const flush = vi.fn(async () => undefined);
    const view = await mountHook(flush);
    await expect(view().prepareInstalledPluginUpdate!(offerOf(LARGE_PLUGIN_PACKAGE_BYTES - 1))).rejects.toThrow();
    expect(flush).not.toHaveBeenCalled();
    expect(hookMocks.httpFetch).toHaveBeenCalled();
  });

  it("refuses a large update without any request when the session cannot be written", async () => {
    const flush = vi.fn().mockRejectedValue(new Error("disk is full"));
    const view = await mountHook(flush);
    await expect(view().prepareInstalledPluginUpdate!(offerOf(200 * 1024 * 1024))).rejects.toThrow(
      "Could not save your open documents before installing NMR Shift Predictor: disk is full. Nothing was installed."
    );
    expect(hookMocks.httpFetch).not.toHaveBeenCalled();
    expect(hookMocks.updateInstalledPluginPackage).not.toHaveBeenCalled();
  });

  it("words the real strict-write refusal for a plugin update, without updater advice", async () => {
    const reason = strictSessionFlushRefusal({ hydrated: true, saveEnabled: false, blank: false, fileState: { dirty: true } });
    if (!reason) throw new Error("the fixture state must be refused");
    const flush = vi.fn().mockRejectedValue(new Error(reason));
    const view = await mountHook(flush);
    await expect(view().prepareInstalledPluginUpdate!(offerOf(200 * 1024 * 1024))).rejects.toThrow(
      "Could not save your open documents before installing NMR Shift Predictor: autosave is off for this session, " +
        "so the drawing could not be saved automatically. Save it with File ▸ Save. Nothing was installed."
    );
    expect(hookMocks.httpFetch).not.toHaveBeenCalled();
  });

  it("downloads a large update when no hook is provided", async () => {
    const view = await mountHook(undefined);
    await expect(view().prepareInstalledPluginUpdate!(offerOf(200 * 1024 * 1024))).rejects.toThrow();
    expect(hookMocks.httpFetch).toHaveBeenCalled();
  });
});
