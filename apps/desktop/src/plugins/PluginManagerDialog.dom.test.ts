// @vitest-environment jsdom

import { setNativePromptProvider, type NativePromptOptions } from "../nativePrompt";
import { PluginApiVersion, runPluginWorker, type PluginManifest, type PluginSetupContext } from "@chemdraft/plugin-api";
import type { AppHandoffConsent } from "../appHandoff/consents";
import { act, createElement, Fragment, useEffect, useReducer, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { MemoryStorage } from "../testSupport/memoryStorage";
import {
  PluginInstallError,
  PluginInstallErrorCodes,
  type InstalledPluginCatalogEntry,
  type PluginPackageInspection
} from "./installPluginPackage";
import type { PickedPluginPackage } from "./pickPluginPackage";
import { buildPluginMenuItems } from "./pluginMenuModel";
import { PluginManagerDialog } from "./PluginManagerDialog";
import { loadDisabledPluginIds, saveDisabledPluginIds } from "./pluginPreferences";
import type {
  PreparedOfficialPluginInstall,
  PluginUpdateCheckResult,
  PluginUpdateOffer,
  PreparedPluginUpdate
} from "./pluginUpdates";
import { createPluginRuntime, type DesktopPluginRuntime } from "./createPluginRuntime";
import { fakeNamingEngine, namingManifest } from "./structureNamingTestFixtures";
import { OFFICIAL_PLUGIN_CATALOG, type OfficialPluginCatalogEntry } from "./pluginUpdates";
import { applyEnabledPlugins, createWorkerRoutedOptions, type BundledPluginDescriptor } from "./registerBundledPlugins";
import { PluginWorkerBridge } from "./PluginWorkerBridge";
import { runInstalledPluginSetup } from "./pluginSetup";
import type {
  StructureRecognitionEngine,
  StructureRecognitionEngineStatus,
  StructureRecognitionInstallProgress
} from "./structureRecognitionEngine";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pluginId = "org.chemdraft.test.manager";
const commandId = "plugin.managerTest.run";

const manifest: PluginManifest = {
  id: pluginId,
  name: "Manager Test Plugin",
  version: "1.2.3",
  apiVersion: "^0.1.0",
  description: "A fixture plugin used to verify live plugin management.",
  entry: "dist/plugin.js",
  permissions: ["ui.menu"],
  contributes: {
    commands: [{ id: commandId, title: "Run Manager Test", requiredPermissions: [], enabled: true }],
    menus: [
      {
        id: "menu.managerTest.run",
        title: "Run Manager Test",
        commandId,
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
  }
};

const descriptors: readonly BundledPluginDescriptor[] = [
  {
    manifest,
    options: { commandHandlers: { [commandId]: async () => ({ ok: true }) } }
  }
];

it.each([["allowed", "Allowed"], ["refused", "Refused"]] as const)("lists a remembered %s decision and keeps it visible after revocation", async (decision, label) => {
  const entry = installedEntry();
  let status: AppHandoffConsent["status"] = decision;
  const appPath = "/Applications/Crystal Builder.app";
  const row = {
    pluginId: entry.record.id, consentId: "consent-1", appName: "Crystal Builder", appPath,
    pipeline: "mofBuild", at: "2026-11-23T12:00:00Z"
  };
  const list = vi.fn(async (): Promise<AppHandoffConsent[]> => [
    { ...row, status },
    { ...row, consentId: "consent-2", pipeline: null, status: "allowed" },
    { ...row, consentId: "consent-3", appName: "Previous App", status: "inactive" }
  ]);
  const revoke = vi.fn(async () => { status = "revoked"; return ["consent-1"]; });
  const runtime = createPluginRuntime({
    getActiveDocument: () => undefined,
    appHandoffConsents: { list, revoke, clearPlugin: async () => {} }
  });
  mount(createElement(PluginManagerDialog, {
    runtime, bundledPlugins: descriptors, installedPlugins: [entry], onClose: () => {}
  }));
  await act(async () => {});
  const button = document.querySelector<HTMLButtonElement>('button[aria-label^="Revoke app handoff from"]')!;
  const section = button.closest("section")!;
  expect(section.querySelector("h3")?.textContent).toBe("App handoff consents");
  expect(section.textContent).toContain(entry.record.name);
  expect(section.textContent).toContain(appPath);
  expect(section.textContent).toContain(`Pipeline mofBuild · ${label} for menu and assistant runs`);
  expect(section.textContent).toContain("File handoff · Allowed for menu and assistant runs");
  expect(section.textContent).toContain("Pipeline mofBuild · Inactive");
  expect(button.getAttribute("aria-label")).toContain("(Pipeline mofBuild)");
  button.focus();
  expect(document.activeElement).toBe(button);
  await act(async () => button.click());
  expect(revoke).toHaveBeenCalledExactlyOnceWith(entry.record.id, "consent-1");
  expect(section.textContent).toContain("Pipeline mofBuild · Revoked");
  expect(section.textContent).toContain("File handoff · Allowed");
  expect(section.querySelector('button[aria-label$="(File handoff)"]')).not.toBeNull();
  expect(button.isConnected).toBe(false);
  expect(document.activeElement).toBe(section.querySelector("h3"));
});

it("drops sibling consents the native revoke also removed when the refresh fails", async () => {
  const entry = installedEntry();
  const row = {
    pluginId: entry.record.id, consentId: "consent-1", appName: "Crystal Builder",
    appPath: "/Applications/Crystal Builder.app", pipeline: "mofBuild", at: "2026-11-23T12:00:00Z"
  };
  const list = vi.fn()
    .mockResolvedValueOnce([
      { ...row, status: "allowed" },
      { ...row, consentId: "consent-2", pipeline: null, status: "allowed" },
      { ...row, consentId: "consent-3", appName: "Previous App", status: "allowed" }
    ] satisfies AppHandoffConsent[])
    .mockRejectedValue(new Error("store unavailable"));
  // The store was full, so revoking also removed the app's other operation.
  const revoke = vi.fn(async () => ["consent-1", "consent-2"]);
  const runtime = createPluginRuntime({
    getActiveDocument: () => undefined,
    appHandoffConsents: { list, revoke, clearPlugin: async () => {} }
  });
  mount(createElement(PluginManagerDialog, {
    runtime, bundledPlugins: descriptors, installedPlugins: [entry], onClose: () => {}
  }));
  await act(async () => {});
  const button = document.querySelector<HTMLButtonElement>('button[aria-label$="(Pipeline mofBuild)"]')!;
  const section = button.closest("section")!;
  expect(section.textContent).toContain("File handoff · Allowed");
  await act(async () => button.click());
  expect(revoke).toHaveBeenCalledExactlyOnceWith(entry.record.id, "consent-1");
  expect(list).toHaveBeenCalledTimes(2);
  expect(section.textContent).toContain("Could not list app handoff consents: store unavailable");
  expect(section.textContent).toContain("Crystal Builder");
  expect(section.textContent).toContain("Pipeline mofBuild · Revoked");
  expect(section.textContent).not.toContain("File handoff");
  expect(section.textContent).toContain("Previous App");
  const remaining = section.querySelectorAll<HTMLButtonElement>("button");
  expect(remaining).toHaveLength(1);
  expect(remaining[0]!.getAttribute("aria-label")).toContain("Previous App");
});

it("drops a conflict group the native revoke removed to fit the store when the refresh fails", async () => {
  const entry = installedEntry();
  const allowed: AppHandoffConsent = {
    pluginId: entry.record.id, consentId: "consent-1", appName: "Crystal Builder",
    appPath: "/Applications/Crystal Builder.app", pipeline: null, status: "allowed", at: "2026-11-23T12:00:00Z"
  };
  const conflict: AppHandoffConsent = {
    ...allowed, consentId: "conflict-1", appName: "Test App", appPath: "/Applications/Test App.app", status: "conflict"
  };
  const list = vi.fn()
    .mockResolvedValueOnce([allowed, conflict])
    .mockRejectedValue(new Error("store unavailable"));
  // The store was full, so revoking also removed the plugin's conflict group, listed by its conflict ID.
  const revoke = vi.fn(async () => ["consent-1", "consent-a", "consent-b", "conflict-1"]);
  const runtime = createPluginRuntime({
    getActiveDocument: () => undefined,
    appHandoffConsents: { list, revoke, clearPlugin: async () => {} }
  });
  mount(createElement(PluginManagerDialog, {
    runtime, bundledPlugins: descriptors, installedPlugins: [entry], onClose: () => {}
  }));
  await act(async () => {});
  const button = document.querySelector<HTMLButtonElement>('button[aria-label*="Crystal Builder"]')!;
  const section = button.closest("section")!;
  expect(section.textContent).toContain("Conflicting consents");
  await act(async () => button.click());
  expect(revoke).toHaveBeenCalledExactlyOnceWith(entry.record.id, "consent-1");
  expect(list).toHaveBeenCalledTimes(2);
  expect(section.textContent).toContain("Could not list app handoff consents: store unavailable");
  expect(section.textContent).toContain("File handoff · Revoked");
  expect(section.textContent).not.toContain("Conflicting consents");
  expect(section.textContent).not.toContain("Test App");
  expect(section.querySelectorAll("button")).toHaveLength(0);
});

it("ignores a handoff consent read that resolves just after revoke succeeds", async () => {
  const entry = installedEntry();
  const row: AppHandoffConsent = {
    pluginId: entry.record.id, consentId: "consent-1", appName: "Crystal Builder",
    appPath: "/Applications/Crystal Builder.app", pipeline: null, status: "allowed", at: "2026-11-23T12:00:00Z"
  };
  const stale = deferred<AppHandoffConsent[]>();
  const refresh = deferred<AppHandoffConsent[]>();
  const revoke = deferred<readonly string[]>();
  const list = vi.fn()
    .mockResolvedValueOnce([row])
    .mockReturnValueOnce(stale.promise)
    .mockReturnValue(refresh.promise);
  const runtime = createPluginRuntime({
    getActiveDocument: () => undefined,
    appHandoffConsents: { list, revoke: () => revoke.promise, clearPlugin: async () => {} }
  });
  mount(createElement(PluginManagerDialog, {
    runtime, bundledPlugins: descriptors, installedPlugins: [entry], onClose: () => {}
  }));
  await act(async () => {});
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(list).toHaveBeenCalledTimes(2);
  const button = document.querySelector<HTMLButtonElement>('button[aria-label^="Revoke app handoff from"]')!;
  const section = button.closest("section")!;
  await act(async () => {
    button.click();
    revoke.resolve(["consent-1"]);
    stale.resolve([row]);
  });
  expect(section.textContent).toContain("File handoff · Revoked");
  expect(section.querySelector("button")).toBeNull();
});

it("shows a conflicted app handoff group and lets the user revoke it", async () => {
  const entry = installedEntry();
  const row: AppHandoffConsent = {
    pluginId: entry.record.id, consentId: "conflict-1", appName: "Test App",
    appPath: "/Applications/Test App.app", pipeline: null,
    status: "conflict", at: "2026-11-23T12:00:00Z"
  };
  const unrelated: AppHandoffConsent = {
    pluginId: entry.record.id, consentId: "consent-other", appName: "Other App",
    appPath: "/Applications/Other App.app", pipeline: null,
    status: "allowed", at: "2026-11-23T12:00:00Z"
  };
  let resolveRefresh!: (rows: AppHandoffConsent[]) => void;
  const list = vi.fn()
    .mockResolvedValueOnce([row, unrelated])
    .mockImplementation(() => new Promise<AppHandoffConsent[]>((resolve) => { resolveRefresh = resolve; }));
  const revoke = vi.fn(async () => [] as const);
  const runtime = createPluginRuntime({
    getActiveDocument: () => undefined,
    appHandoffConsents: { list, revoke, clearPlugin: async () => {} }
  });
  mount(createElement(PluginManagerDialog, {
    runtime, bundledPlugins: descriptors, installedPlugins: [entry], onClose: () => {}
  }));
  await act(async () => {});
  const button = document.querySelector<HTMLButtonElement>('button[aria-label^="Revoke app handoff from"]')!;
  const section = button.closest("section")!;
  expect(section.textContent).toContain("Conflicting consents");
  expect(section.textContent).toContain("Other App");
  expect(button.getAttribute("aria-label")).toContain("all operations");
  expect(button.getAttribute("aria-label")).toContain("Test App");
  await act(async () => button.click());
  expect(revoke).toHaveBeenCalledExactlyOnceWith(entry.record.id, "conflict-1");
  // The refresh after revoking is still pending, so only the component itself can have
  // removed the conflict row.
  expect(list).toHaveBeenCalledTimes(2);
  expect(section.textContent).not.toContain("Conflicting consents");
  expect(section.textContent).not.toContain("Test App");
  expect(section.textContent).toContain("Other App");
  const remaining = section.querySelectorAll<HTMLButtonElement>("button");
  expect(remaining).toHaveLength(1);
  expect(remaining[0]!.getAttribute("aria-label")).toContain("Other App");
  await act(async () => resolveRefresh([unrelated]));
  expect(section.textContent).not.toContain("Conflicting consents");
  expect(section.textContent).toContain("Other App");
});

describe("naming engine catalog ownership", () => {
  it("shows the fallback release selection reason before a catalog install is confirmed", async () => {
    const runtime = createPluginRuntime({ getActiveDocument: () => undefined });
    const official = { ...manifest, id: "org.chemdraft.nmr.predictor", version: "0.2.0" };
    const selectionMessage = "Selected version 0.2.0, the newest release compatible with this ChemDraft. The latest release needs a newer ChemDraft.";
    const prepared: PreparedOfficialPluginInstall = {
      ...pickedPackage(official), pluginId: official.id, checksumVerified: true, selectionMessage
    };
    const install = vi.fn(async () => undefined);
    mount(createElement(OfficialCatalogHarness, { runtime, prepare: async () => prepared, onInstall: install }));
    await act(async () => {
      document.querySelector<HTMLButtonElement>(`[data-action="install-official-plugin"][data-plugin-id="${official.id}"]`)!.click();
    });
    expect(document.querySelector('[data-testid="plugin-release-selection"]')?.textContent).toBe(selectionMessage);
    expect(install).not.toHaveBeenCalled();
  });

  it("discloses and starts the naming engine after the catalog plugin install", async () => {
    const engine = fakeNamingEngine({ state: "notInstalled", requiredDiskBytes: 1e9, freeDiskBytes: 8e9 });
    const runtime = createPluginRuntime({ getActiveDocument: () => undefined, structureNamingEngine: engine });
    const official = { ...namingManifest, id: "org.chemdraft.naming.orthonym" };
    const prepared: PreparedOfficialPluginInstall = {
      ...pickedPackage(official), pluginId: official.id, checksumVerified: true
    };
    const install = vi.fn(async () => undefined);
    mount(createElement(OfficialCatalogHarness, { runtime, prepare: async () => prepared, onInstall: install }));
    await act(async () => {
      document.querySelector<HTMLButtonElement>(`[data-action="install-official-plugin"][data-plugin-id="${official.id}"]`)!.click();
    });
    const review = document.querySelector('[data-testid="plugin-package-engine-disclosure"]');
    expect(review?.textContent).toContain("100 MB");
    expect(review?.textContent).toContain("uses about 0.3 GB once installed");
    expect(review?.textContent).toMatch(/Needs about [\d.]+ GB free while installing/);
    expect(review?.textContent).toContain("GPL-2.0-with-Classpath-Exception");
    expect(engine.install).not.toHaveBeenCalled();
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="confirm-install-package"]')!.click();
    });
    expect(install).toHaveBeenCalledOnce();
    expect(engine.install).toHaveBeenCalledOnce();
  });

  it("shows a catalog-started naming install failure without reopening, even when the review's status read arrives late", async () => {
    const notInstalled = { state: "notInstalled" as const, requiredDiskBytes: 1e9, freeDiskBytes: 8e9 };
    const engine = fakeNamingEngine(notInstalled);
    let resolveStaleStatus!: (status: Awaited<ReturnType<typeof engine.status>>) => void;
    vi.mocked(engine.status).mockImplementationOnce(
      () => new Promise((resolve) => { resolveStaleStatus = resolve; })
    ).mockResolvedValue(notInstalled);
    vi.mocked(engine.install).mockRejectedValue({ code: "network", message: "The download connection was lost." });
    const runtime = createPluginRuntime({ getActiveDocument: () => undefined, structureNamingEngine: engine });
    const official = { ...namingManifest, id: "org.chemdraft.naming.orthonym" };
    const prepared: PreparedOfficialPluginInstall = {
      ...pickedPackage(official), pluginId: official.id, checksumVerified: true
    };
    mount(createElement(OfficialCatalogHarness, { runtime, prepare: async () => prepared }));
    await act(async () => {
      document.querySelector<HTMLButtonElement>(`[data-action="install-official-plugin"][data-plugin-id="${official.id}"]`)!.click();
    });
    await vi.waitFor(() => expect(engine.status).toHaveBeenCalled());
    await act(async () => {
      document.querySelector<HTMLButtonElement>("[data-action=confirm-install-package]")!.click();
    });
    await vi.waitFor(() => expect(document.querySelector('[data-testid="naming-engine-row"]')).not.toBeNull());
    await vi.waitFor(() => expect(document.querySelector('[data-testid="molscribe-engine-install-error"]')?.textContent)
      .toBe("The naming engine could not be installed: The download connection was lost."));

    // The status request that began while the catalog review was open must not put a stopped run
    // back into its final progress phase.
    await act(async () => resolveStaleStatus({ ...notInstalled, state: "installing" }));
    expect(document.querySelector('[data-testid="molscribe-engine-install-error"]')?.textContent)
      .toBe("The naming engine could not be installed: The download connection was lost.");
    expect(document.querySelector('[data-testid="recognition-install-progress"]')).toBeNull();
  });

  it("settles a catalog-started naming cancellation live when its row refreshed while installing", async () => {
    const notInstalled = { state: "notInstalled" as const, requiredDiskBytes: 1e9, freeDiskBytes: 8e9 };
    const installing = { ...notInstalled, state: "installing" as const };
    const engine = fakeNamingEngine(notInstalled);
    let status: Awaited<ReturnType<typeof engine.status>> = notInstalled;
    let failInstall!: (error: unknown) => void;
    let reportProgress!: Parameters<typeof engine.install>[0];
    vi.mocked(engine.status).mockImplementation(async () => status);
    vi.mocked(engine.install).mockImplementation((progress) => {
      status = installing;
      reportProgress = progress;
      return new Promise((_resolve, reject) => { failInstall = reject; });
    });
    vi.mocked(engine.cancelInstall).mockImplementation(async () => {
      status = notInstalled;
      failInstall({ code: "cancelled", message: "Naming engine installation cancelled." });
    });
    const runtime = createPluginRuntime({ getActiveDocument: () => undefined, structureNamingEngine: engine });
    const official = { ...namingManifest, id: "org.chemdraft.naming.orthonym" };
    const prepared: PreparedOfficialPluginInstall = {
      ...pickedPackage(official), pluginId: official.id, checksumVerified: true
    };
    mount(createElement(OfficialCatalogHarness, { runtime, prepare: async () => prepared }));

    await act(async () => {
      document.querySelector<HTMLButtonElement>(`[data-action="install-official-plugin"][data-plugin-id="${official.id}"]`)!.click();
    });
    await act(async () => {
      document.querySelector<HTMLButtonElement>("[data-action=confirm-install-package]")!.click();
    });
    await vi.waitFor(() => expect(document.querySelector('[data-action="cancel-naming-engine-install"]')).not.toBeNull());
    act(() => reportProgress({ phase: "installingPython", message: "Installing Python", bytesDone: 46e6, bytesTotal: 75e6 }));
    expect(document.querySelector('[data-testid="recognition-install-progress"]')).not.toBeNull();

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="cancel-naming-engine-install"]')!.click();
    });

    expect(document.querySelector('[data-testid="naming-engine-row"]')?.textContent).toContain(
      "Naming engine: not installed"
    );
    expect(document.querySelector('[data-testid="molscribe-engine-install-error"]')?.textContent).toBe(
      "Installation was canceled."
    );
    // Unmounting this component clears its elapsed-time interval, so the display cannot keep ticking.
    expect(document.querySelector('[data-testid="recognition-install-progress"]')).toBeNull();
  });

  it("reports a cancelled naming install neutrally in the installed plugin row", async () => {
    const engine = fakeNamingEngine({ state: "notInstalled", requiredDiskBytes: 1e9, freeDiskBytes: 8e9 });
    let failInstall!: (error: unknown) => void;
    vi.mocked(engine.install).mockImplementation(() => new Promise((_resolve, reject) => { failInstall = reject; }));
    vi.mocked(engine.cancelInstall).mockImplementation(async () => {
      failInstall({ code: "cancelled", message: "Naming engine installation cancelled." });
    });
    const runtime = createPluginRuntime({ getActiveDocument: () => undefined, structureNamingEngine: engine });
    const official = { ...namingManifest, id: "org.chemdraft.naming.orthonym" };
    mount(createElement(Harness, {
      runtime,
      installedPlugins: [installedEntry(official)],
      onClose: vi.fn(),
      onPluginsChanged: vi.fn()
    }));
    await vi.waitFor(() => expect(document.querySelector('[data-action="install-naming-engine"]')).not.toBeNull());
    await act(async () => document.querySelector<HTMLButtonElement>('[data-action="install-naming-engine"]')!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('[data-action="cancel-naming-engine-install"]')!.click());
    const message = document.querySelector('[data-testid="molscribe-engine-install-error"]')!;
    expect(message.textContent).toBe("Installation was canceled.");
    expect(message.className).not.toContain("is-error");
    expect(message.getAttribute("role")).toBe("status");
  });

  it("chooses the Naming engine row by requiresEngine, including another catalog id", async () => {
    const catalog = OFFICIAL_PLUGIN_CATALOG as OfficialPluginCatalogEntry[];
    const alias = { ...catalog.find(entry => entry.requiresEngine === "structureNaming")!, pluginId: "org.chemdraft.test.otherNaming" };
    catalog.push(alias);
    onTestFinished(() => { catalog.splice(catalog.indexOf(alias), 1); });
    const engine = fakeNamingEngine();
    const runtime = createPluginRuntime({ getActiveDocument: () => undefined, structureNamingEngine: engine });
    const manifest = { ...namingManifest, id: alias.pluginId };
    mount(createElement(Harness, { runtime, installedPlugins: [installedEntry(manifest)], onClose: vi.fn(), onPluginsChanged: vi.fn() }));
    await act(async () => { await Promise.resolve(); });
    const row = document.querySelector('[data-testid="naming-engine-row"]');
    expect(row?.textContent).toContain("Naming engine: installed");
    expect(row?.querySelector('[data-action="remove-naming-engine"]')).not.toBeNull();
    expect(row?.textContent).not.toContain("Recognition engine");
  });
});

let container: HTMLElement | undefined;
let root: Root | undefined;
const originalLocalStorage = Object.getOwnPropertyDescriptor(window, "localStorage");

beforeEach(() => {
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: new MemoryStorage()
  });
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  document.body.innerHTML = "";
  root = undefined;
  container = undefined;
  vi.restoreAllMocks();
  if (originalLocalStorage) {
    Object.defineProperty(window, "localStorage", originalLocalStorage);
  }
});

function createRuntime(): DesktopPluginRuntime {
  return createPluginRuntime({
    getActiveDocument: () => undefined,
    getSelection: () => ({ objectIds: [], molecules: [] })
  });
}

function Harness({ runtime, onClose, onPluginsChanged, ...installProps }: {
  runtime: DesktopPluginRuntime;
  onClose: () => void;
  onPluginsChanged: () => void;
  bundledPlugins?: readonly BundledPluginDescriptor[];
  installedPlugins?: readonly InstalledPluginCatalogEntry[];
  installedPluginCatalogReady?: boolean;
  onPickPackage?: () => Promise<PickedPluginPackage | undefined>;
  onInstallPackage?: (inspection: PluginPackageInspection) => Promise<void>;
  onPrepareOfficialPluginInstall?: (pluginId: string) => Promise<PreparedOfficialPluginInstall>;
  onUninstallPlugin?: (pluginId: string) => Promise<void>;
  cachedPluginUpdateResults?: readonly (PluginUpdateCheckResult & { checkedAt?: number })[];
  onCheckPluginUpdates?: () => Promise<readonly PluginUpdateCheckResult[]>;
  onPreparePluginUpdate?: (offer: PluginUpdateOffer) => Promise<PreparedPluginUpdate>;
  onUpdatePlugin?: (prepared: PreparedPluginUpdate) => Promise<void>;
  recognitionEngineStatus?: import("./structureRecognitionEngine").StructureRecognitionEngineStatus;
  onRefreshRecognitionEngineStatus?: () => Promise<void>;
  recognitionEngineInstall?: import("./StructureRecognitionController").StructureRecognitionInstallRun;
  onInstallRecognitionEngine?: () => Promise<boolean>;
  onCancelRecognitionEngineInstall?: () => Promise<void>;
  onUninstallRecognitionEngine?: () => Promise<void>;
  onShowRecognitionScreenCaptures?: () => Promise<void>;
}) {
  const [, refresh] = useReducer((version: number) => version + 1, 0);
  useEffect(() => runtime.host.subscribe(refresh), [runtime]);
  const menuItems = buildPluginMenuItems(runtime.host.listMenuContributions());

  return createElement(
    Fragment,
    null,
    createElement(
      "div",
      { "data-testid": "live-plugin-menu" },
      menuItems.map((item) =>
        createElement("span", { "data-command-id": item.command.commandId, key: item.command.id })
      )
    ),
    createElement(PluginManagerDialog, {
      runtime,
      bundledPlugins: descriptors,
      onClose,
      onPluginsChanged,
      ...installProps
    })
  );
}

const installedPluginId = "org.chemdraft.test.installed";
const installedCommandId = "plugin.installedTest.run";

const installedManifest: PluginManifest = {
  ...manifest,
  id: installedPluginId,
  name: "Installed Test Plugin",
  version: "2.0.1",
  description: "A packaged plugin installed at runtime.",
  permissions: ["ui.menu"],
  contributes: {
    ...manifest.contributes,
    commands: [{ id: installedCommandId, title: "Run Installed", requiredPermissions: [], enabled: true }],
    menus: [
      {
        id: "menu.installedTest.run",
        title: "Run Installed",
        commandId: installedCommandId,
        location: "analyze",
        requiredPermissions: ["ui.menu"]
      }
    ]
  }
};

const networkPluginManifest: PluginManifest = {
  ...installedManifest,
  permissions: ["ui.menu", "network.fetch"]
};

/** A catalog entry shaped like a real install, with a descriptor carrying real command handlers. */
function installedEntry(
  entryManifest: PluginManifest = installedManifest,
  loadable = true
): InstalledPluginCatalogEntry {
  return {
    record: {
      id: entryManifest.id,
      version: entryManifest.version,
      name: entryManifest.name,
      stagedPath: `installed-plugins/${entryManifest.id}`,
      sourceChecksum: "a".repeat(64),
      installedAt: "2026-07-16T00:00:00.000Z"
    },
    manifest: entryManifest,
    descriptor: loadable
      ? ({
          manifest: entryManifest,
          options: { commandHandlers: { [installedCommandId]: async () => ({ ok: true }) } },
          bridge: { terminate: () => {} } as never,
          entryUrl: new URL(`tauri://localhost/installed-plugins/${entryManifest.id}/entry.js`),
          provenance: {
            sdk: "@chemdraft/plugin-api",
            sdkVersion: "0.1.0",
            sourceCommit: "0fd3eceec674f207fe2651fe7a19f6438a55fb17",
            sourceTree: "clean",
            licenseFile: "LICENSE",
            packagedAt: "2026-07-16T14:07:19.768Z"
          }
        } as never)
      : undefined
  };
}

function pickedPackage(packageManifest: PluginManifest = installedManifest): PickedPluginPackage {
  const provenance = installedEntry().descriptor!.provenance;
  return {
    sourcePath: "/Users/someone/Downloads/installed-test-plugin-2.0.1.zip",
    checksumVerified: true,
    inspection: {
      manifest: packageManifest,
      provenance,
      sourceChecksum: "b".repeat(64),
      entries: [],
      unpackedBytes: 17_834_630
    }
  };
}

function updateOffer(): PluginUpdateOffer {
  return {
    pluginId: installedPluginId,
    pluginName: installedManifest.name,
    installedVersion: installedManifest.version,
    version: "2.1.0",
    releaseUrl: "https://github.com/example/plugin/releases/tag/v2.1.0",
    packageUrl: "https://github.com/example/plugin/releases/download/v2.1.0/plugin-2.1.0.zip",
    packageName: "plugin-2.1.0.zip",
    sourceChecksum: "b".repeat(64),
    compressedBytes: 3_100_000,
    publishedAt: "2026-07-25T12:00:00.000Z"
  };
}

function preparedUpdate(): PreparedPluginUpdate {
  const picked = pickedPackage({ ...installedManifest, version: "2.1.0" });
  return {
    offer: updateOffer(),
    inspection: picked.inspection,
    sourcePath: updateOffer().packageUrl,
    checksumVerified: true
  };
}

const officialNmrPluginId = "org.chemdraft.nmr.predictor";
const officialOpsinPluginId = "org.chemdraft.opsin.nameToStructure";
const officialNmrManifest: PluginManifest = {
  ...installedManifest,
  id: officialNmrPluginId,
  name: "NMR Shift Predictor",
  version: "0.1.0",
  description: "¹H/¹³C shift prediction from NMRShiftDB2-derived statistics."
};

function preparedOfficialInstall(): PreparedOfficialPluginInstall {
  const picked = pickedPackage(officialNmrManifest);
  return {
    pluginId: officialNmrPluginId,
    inspection: picked.inspection,
    sourcePath:
      "https://github.com/jgassens/ChemDraft-NMR-Plugin/releases/download/v0.1.0/" +
      "nmr-predictor-0.1.0.zip",
    checksumVerified: true
  };
}

function mount(element: ReturnType<typeof createElement>): void {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(element));
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

function OfficialCatalogHarness({
  runtime,
  initialInstalled = false,
  prepare,
  onInstall = async () => {},
  onUninstall = async () => {}
}: {
  runtime: DesktopPluginRuntime;
  initialInstalled?: boolean;
  prepare: (pluginId: string) => Promise<PreparedOfficialPluginInstall>;
  onInstall?: (inspection: PluginPackageInspection) => Promise<void>;
  onUninstall?: (pluginId: string) => Promise<void>;
}) {
  const [installed, setInstalled] = useState<readonly InstalledPluginCatalogEntry[]>(
    initialInstalled ? [installedEntry(officialNmrManifest, false)] : []
  );
  return createElement(Harness, {
    runtime,
    onClose: vi.fn(),
    onPluginsChanged: vi.fn(),
    installedPlugins: installed,
    onInstallPackage: async (inspection) => {
      await onInstall(inspection);
      setInstalled([installedEntry(inspection.manifest, false)]);
    },
    onPrepareOfficialPluginInstall: prepare,
    onUninstallPlugin: async (pluginId) => {
      await onUninstall(pluginId);
      setInstalled((current) => current.filter((entry) => entry.record.id !== pluginId));
    }
  });
}

describe("PluginManagerDialog", () => {
  it("says why installed plugins are missing when the installed-plugin list could not be read", async () => {
    const runtime = createRuntime();
    mount(createElement(Harness, { runtime, onClose: vi.fn(), onPluginsChanged: vi.fn() }));
    expect(document.querySelector('[data-testid="installed-plugin-catalog-unreadable"]')).toBeNull();

    // Reported after the dialog opened: the dialog must re-read, not only read at mount.
    await act(async () => {
      runtime.panels.reportDiagnostic(
        "installed-plugin-catalog-unreadable",
        "Cannot read the installed-plugin list: Permission denied (os error 13)"
      );
    });
    const notice = document.querySelector<HTMLElement>('[data-testid="installed-plugin-catalog-unreadable"]');
    expect(notice?.getAttribute("role")).toBe("alert");
    expect(notice?.textContent).toContain("Installed plugins could not be loaded");
    expect(notice?.textContent).toContain("Permission denied (os error 13)");
    expect(notice?.textContent).toContain("Nothing was changed");
    expect(notice?.textContent).toContain("restart ChemDraft");
  });

  it("shows the unreadable-list notice when the diagnostic was reported before the dialog opened", () => {
    const runtime = createRuntime();
    runtime.panels.reportDiagnostic("installed-plugin-catalog-unreadable", "Cannot read the installed-plugin list: disk error");
    mount(createElement(Harness, { runtime, onClose: vi.fn(), onPluginsChanged: vi.fn() }));
    expect(document.querySelector('[data-testid="installed-plugin-catalog-unreadable"]')?.textContent)
      .toContain("disk error");
  });

  it("shows no unreadable-list notice for other diagnostics", async () => {
    const runtime = createRuntime();
    runtime.panels.reportDiagnostic("installed-plugin-load-failed", "Installed plugin \"x\" could not be loaded: nope");
    mount(createElement(Harness, { runtime, onClose: vi.fn(), onPluginsChanged: vi.fn() }));
    expect(document.querySelector('[data-testid="installed-plugin-catalog-unreadable"]')).toBeNull();
  });

  it("lists an unloadable install whose staged manifest could not be read by its record name and raw message", async () => {
    const message =
      `The staged files for "${installedPluginId}" are missing or incomplete (no manifest.json). Uninstall and reinstall it.`;
    const record = { ...installedEntry().record, name: "Name From The Record", version: "4.5.6" };
    const onUninstallPlugin = vi.fn(async () => {});
    mount(createElement(PluginManagerDialog, {
      runtime: createRuntime(),
      bundledPlugins: [],
      installedPlugins: [{ record, manifest: undefined, descriptor: undefined, loadError: message }],
      onUninstallPlugin,
      onClose: () => {}
    }));

    const row = document.querySelector<HTMLElement>(`li[data-plugin-id="${installedPluginId}"]`);
    expect(row?.dataset.loadFailed).toBe("true");
    expect(row?.querySelector(".plugin-manager-name")?.textContent).toContain("Name From The Record");
    expect(row?.querySelector(".plugin-manager-name")?.textContent).toContain("v4.5.6");
    const error = row?.querySelector<HTMLElement>(`[data-load-error="${installedPluginId}"]`);
    expect(error?.textContent).toBe(`Could not load: ${message}`);
    expect(error?.className).toBe("plugin-manager-load-error");
    expect(row?.querySelector('input[type="checkbox"]')).toBeNull();
    const uninstall = row?.querySelector<HTMLButtonElement>('[data-action="uninstall-plugin"]');
    expect(uninstall?.disabled).toBe(false);
  });

  it("drops an unloadable plugin's handoff consent rows as soon as it is uninstalled", async () => {
    const record = { ...installedEntry().record, name: "Unloadable Handoff Plugin" };
    const unloadable = {
      record, manifest: undefined, descriptor: undefined, loadError: "The staged files are missing."
    };
    let stored: AppHandoffConsent[] = [{
      pluginId: record.id, consentId: "consent-1", appName: "Crystal Builder",
      appPath: "/Applications/Crystal Builder.app", pipeline: "mofBuild", at: "2026-11-23T12:00:00Z", status: "allowed"
    }];
    const list = vi.fn(async () => stored);
    const runtime = createPluginRuntime({
      getActiveDocument: () => undefined,
      appHandoffConsents: { list, revoke: async () => [], clearPlugin: async () => {} }
    });
    function UninstallHarness() {
      const [installed, setInstalled] = useState<readonly (typeof unloadable)[]>([unloadable]);
      return createElement(PluginManagerDialog, {
        runtime, bundledPlugins: [], installedPlugins: installed, onClose: () => {},
        // The real uninstall clears the plugin's saved consents before the record goes away.
        onUninstallPlugin: async (pluginId: string) => {
          stored = stored.filter((row) => row.pluginId !== pluginId);
          setInstalled((current) => current.filter((entry) => entry.record.id !== pluginId));
        }
      });
    }
    mount(createElement(UninstallHarness));
    await act(async () => {});
    const revokeButton = () =>
      document.querySelector<HTMLButtonElement>('button[aria-label^="Revoke app handoff from"]');
    const section = revokeButton()!.closest("section")!;
    expect(section.textContent).toContain("Unloadable Handoff Plugin");
    expect(section.textContent).toContain("Crystal Builder");
    const readsBefore = list.mock.calls.length;

    const uninstall = document.querySelector<HTMLButtonElement>(
      `li[data-plugin-id="${record.id}"] [data-action="uninstall-plugin"]`
    )!;
    await act(async () => uninstall.click());
    await act(async () => {});

    expect(document.querySelector(`li[data-plugin-id="${record.id}"]`)).toBeNull();
    expect(list.mock.calls.length).toBeGreaterThan(readsBefore);
    expect(revokeButton()).toBeNull();
    expect(section.isConnected).toBe(true);
    expect(section.textContent).not.toContain("Crystal Builder");
    expect(section.textContent).toContain("No app handoff consents.");
  });

  it("reports completion when explicit setup reuses a saved app without opening a chooser", async () => {
    const entry = installedEntry({
      ...installedManifest, id: "org.chemdraft.handoff.crystalBuilder", apiVersion: "^0.1.29", setup: true,
      permissions: ["ui.menu", "plugin.storage", "apps.handoff", "native.execute"]
    });
    const record = { ...entry.record, source: "catalog" as const, checksumVerified: true,
      repository: "jgassens/ChemDraft-CrystalBuilder-Plugin" };
    const chooseSetupApp = vi.fn(async () => ({ status: "chosen", app: { appId: "a".repeat(32), displayName: "App" } }));
    const runtime = createPluginRuntime({
      getActiveDocument: () => undefined, chooseSetupApp, readAppHandoffRecord: async () => record
    });
    const onSetup = vi.fn(async ({ storage, apps }: PluginSetupContext) => {
      if (await storage!.get("crystalBuilderAppId")) return;
      const choice = await apps!.chooseApp({ purpose: "Choose Crystal Builder." });
      if (choice.status === "chosen") await storage!.set("crystalBuilderAppId", choice.app.appId);
    });
    const { port1, port2 } = new MessageChannel();
    runPluginWorker({ manifest: entry.manifest, commandHandlers: {}, onSetup }, port2);
    const bridge = new PluginWorkerBridge({ pluginId: record.id, hostApiVersion: PluginApiVersion,
      createWorker: () => Object.assign(port1, { terminate: () => { port1.close(); port2.close(); } }) });
    onTestFinished(() => bridge.terminate());
    port1.start();
    port2.start();
    const options = createWorkerRoutedOptions(entry.manifest, bridge);
    runtime.registerPlugin(entry.manifest, options, record);
    // Installation runs the hook once with empty storage. A manual rerun reads what it saved.
    await runInstalledPluginSetup(runtime, { manifest: entry.manifest, options, installedRecord: record });
    expect(chooseSetupApp).toHaveBeenCalledOnce();
    mount(createElement(PluginManagerDialog, {
      runtime, bundledPlugins: [], installedPlugins: [{ ...entry, record }], onClose: () => {}
    }));
    const button = Array.from(document.querySelectorAll("button")).find(
      button => button.textContent === `Set Up ${entry.manifest.name}…`
    )!;
    const command = vi.spyOn(runtime, "invokeCommand");
    await act(async () => {
      button.click();
      await command.mock.results[0]!.value;
    });
    expect(document.querySelector('[data-testid="plugin-manager-status"]')?.textContent).toBe("Plugin setup completed.");
    expect(onSetup).toHaveBeenCalledTimes(2);
    expect(chooseSetupApp).toHaveBeenCalledOnce();
  });

  const molscribeManifest: PluginManifest = {
    ...manifest,
    id: "org.chemdraft.ocsr.molscribe",
    name: "MolScribe OCSR",
    apiVersion: "^0.1.6"
  };
  const molscribeInstalled = installedEntry(molscribeManifest);
  const installedEngineStatus = {
    state: "installed" as const,
    installed: {
      uvVersion: "0.8.0",
      pythonVersion: "3.12.8",
      molscribeCommit: "abc123",
      modelSha256: "a".repeat(64),
      installedAt: "2026-09-24T00:00:00.000Z",
      diskBytes: 2.5e9
    },
    requiredDiskBytes: 2.5e9,
    freeDiskBytes: 8e9
  };

  it("shows no engine row while the MolScribe plugin is not installed", () => {
    const runtime = createRuntime();
    mount(
      createElement(Harness, {
        runtime,
        // Even a descriptor carrying the id (a dev build, say) is not an install.
        bundledPlugins: [{ manifest: molscribeManifest, options: { commandHandlers: {} } }],
        recognitionEngineStatus: installedEngineStatus,
        onUninstallRecognitionEngine: vi.fn(async () => undefined),
        onClose: vi.fn(),
        onPluginsChanged: vi.fn()
      })
    );
    expect(document.querySelector('[data-testid="molscribe-engine-row"]')).toBeNull();
  });

  it.each([
    ["with the MolScribe plugin installed", [molscribeInstalled]],
    ["with no recognition plugin installed", []]
  ] as const)("lets the user open the saved screen captures %s", async (_label, installedPlugins) => {
    const onShowRecognitionScreenCaptures = vi.fn(async () => undefined);
    mount(
      createElement(Harness, {
        runtime: createRuntime(),
        installedPlugins,
        recognitionEngineStatus: installedEngineStatus,
        onShowRecognitionScreenCaptures,
        onClose: vi.fn(),
        onPluginsChanged: vi.fn()
      })
    );
    const buttons = document.querySelectorAll<HTMLButtonElement>('[data-action="show-recognition-screen-captures"]');
    // One place, outside any plugin's row: the captures outlive the plugin and its engine.
    expect(buttons).toHaveLength(1);
    expect(buttons[0]!.closest('[data-testid="molscribe-engine-row"]')).toBeNull();
    expect(buttons[0]!.textContent).toBe("Show saved screen captures");
    await act(async () => {
      buttons[0]!.click();
    });
    expect(onShowRecognitionScreenCaptures).toHaveBeenCalledOnce();
  });

  it("offers no saved screen captures where the build cannot show them (web)", () => {
    mount(createElement(Harness, { runtime: createRuntime(), onClose: vi.fn(), onPluginsChanged: vi.fn() }));
    expect(document.querySelector('[data-action="show-recognition-screen-captures"]')).toBeNull();
  });

  it("says the one-time engine check is running, with no Cancel that would break the engine", () => {
    mount(
      createElement(Harness, {
        runtime: createRuntime(),
        installedPlugins: [molscribeInstalled],
        recognitionEngineStatus: {
          ...installedEngineStatus,
          state: "installing",
          engineCheck: true,
          progress: { phase: "verifying", message: "Checking the installed recognition engine." }
        },
        recognitionEngineInstall: { running: true, startedAt: 0, phaseStartedAt: 0, engineCheck: true },
        onInstallRecognitionEngine: vi.fn(async () => true),
        onCancelRecognitionEngineInstall: vi.fn(async () => undefined),
        onClose: vi.fn(),
        onPluginsChanged: vi.fn()
      })
    );
    expect(document.querySelector('[data-testid="molscribe-engine-state"]')?.textContent).toBe(
      "Checking the recognition engine…"
    );
    expect(document.querySelector('[data-action="cancel-recognition-engine-install"]')).toBeNull();
    expect(document.querySelector('[data-action="install-recognition-engine"]')).toBeNull();
  });

  it("shows the host's reason when a followed engine check ends without an engine", () => {
    const detail = "The installed engine was made by an older ChemDraft and must be installed again.";
    mount(
      createElement(Harness, {
        runtime: createRuntime(),
        installedPlugins: [molscribeInstalled],
        recognitionEngineStatus: { ...installedEngineStatus, installed: undefined, state: "broken", detail },
        recognitionEngineInstall: {
          running: false,
          startedAt: 0,
          phaseStartedAt: 0,
          engineCheck: true,
          error: { code: "failed", message: detail }
        },
        onInstallRecognitionEngine: vi.fn(async () => true),
        onClose: vi.fn(),
        onPluginsChanged: vi.fn()
      })
    );
    expect(document.querySelector('[data-testid="molscribe-engine-install-error"]')?.textContent).toBe(detail);
    // Said once, not twice.
    expect(document.querySelector('[data-testid="molscribe-engine-detail"]')).toBeNull();
  });

  it.each([
    ["remove", 1],
    ["keep", 0],
    ["cancel", 0]
  ])(
    "asks once after uninstalling MolScribe whether to remove the engine too (%s)",
    async (choice, removals) => {
      let pending: { prompt: NativePromptOptions; resolve: (id: string) => void } | undefined;
      onTestFinished(setNativePromptProvider((prompt) => new Promise((resolve) => { pending = { prompt, resolve }; })));
      const runtime = createRuntime();
      const onUninstallRecognitionEngine = vi.fn(async () => undefined);
      const onUninstall = vi.fn(async (_pluginId: string) => {});
      function UninstallHarness() {
        const [installed, setInstalled] = useState<readonly InstalledPluginCatalogEntry[]>([molscribeInstalled]);
        return createElement(Harness, {
          runtime,
          installedPlugins: installed,
          recognitionEngineStatus: installedEngineStatus,
          onUninstallRecognitionEngine,
          onUninstallPlugin: async (pluginId) => {
            await onUninstall(pluginId);
            setInstalled((current) => current.filter((entry) => entry.record.id !== pluginId));
          },
          onClose: vi.fn(),
          onPluginsChanged: vi.fn()
        });
      }
      mount(createElement(UninstallHarness));
      expect(document.querySelector('[data-testid="molscribe-engine-row"]')).not.toBeNull();
      expect(document.querySelector('[data-testid="recognition-engine-removal-offer"]')).toBeNull();

      await act(async () => {
        document
          .querySelector<HTMLButtonElement>(
            `[data-action="uninstall-plugin"][data-plugin-id="${molscribeManifest.id}"]`
          )!
          .click();
      });
      expect(onUninstall).toHaveBeenCalledWith(molscribeManifest.id);
      // The plugin is gone, so its engine row is too; the engine itself is still on disk until asked.
      expect(document.querySelector('[data-testid="molscribe-engine-row"]')).toBeNull();
      expect(pending?.prompt.message).toContain("Also remove the recognition engine (2.5 GB)?");
      expect(pending?.prompt.choices).toEqual([
        { id: "keep", label: "Keep Engine" }, { id: "remove", label: "Remove Engine", destructive: true },
        { id: "cancel", label: "Cancel", cancel: true }
      ]);
      expect(onUninstallRecognitionEngine).not.toHaveBeenCalled();

      await act(async () => { pending!.resolve(choice); });
      expect(onUninstallRecognitionEngine).toHaveBeenCalledTimes(removals);
      expect(document.querySelector('[data-testid="recognition-engine-removal-offer"]')).toBeNull();
      expect(document.querySelector(".plugin-manager-error")).toBeNull();
      if (removals === 1) {
        expect(document.querySelector('[data-testid="plugin-manager-status"]')?.textContent).toBe(
          "Recognition engine removed."
        );
      }
    }
  );

  it("finishes uninstall follow-ups before showing a storage deletion failure", async () => {
    let pending: { prompt: NativePromptOptions; resolve: (id: string) => void } | undefined;
    onTestFinished(setNativePromptProvider((prompt) => new Promise((resolve) => { pending = { prompt, resolve }; })));
    const runtime = createRuntime();
    const onPluginsChanged = vi.fn();
    const error = new PluginInstallError(
      PluginInstallErrorCodes.UninstallStorageDeleteFailed,
      "Plugin was uninstalled, but its stored settings could not be deleted: storage.json: permission denied"
    );
    function UninstallHarness() {
      const [installed, setInstalled] = useState<readonly InstalledPluginCatalogEntry[]>([molscribeInstalled]);
      return createElement(Harness, {
        runtime,
        installedPlugins: installed,
        recognitionEngineStatus: installedEngineStatus,
        onUninstallRecognitionEngine: vi.fn(async () => undefined),
        onUninstallPlugin: async () => {
          setInstalled([]);
          throw error;
        },
        onClose: vi.fn(),
        onPluginsChanged
      });
    }
    mount(createElement(UninstallHarness));
    await act(async () => {
      document.querySelector<HTMLButtonElement>(
        `[data-action="uninstall-plugin"][data-plugin-id="${molscribeManifest.id}"]`
      )!.click();
    });
    expect(onPluginsChanged).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-testid="molscribe-engine-row"]')).toBeNull();
    expect(pending?.prompt.message).toContain("Also remove the recognition engine (2.5 GB)?");
    expect(document.querySelector(".plugin-manager-error")?.textContent).toContain(error.message);
    await act(async () => { pending!.resolve("keep"); });
    expect(document.querySelector(".plugin-manager-error")?.textContent).toContain(error.message);
  });

  it("shows an external-tool permission clearing failure after finishing the uninstall follow-ups", async () => {
    const runtime = createRuntime();
    const onPluginsChanged = vi.fn();
    const error = new PluginInstallError(
      PluginInstallErrorCodes.UninstallExternalToolConsentClearFailed,
      "Plugin was uninstalled, but its external-tool permissions could not be deleted: consents.json could not be written"
    );
    function UninstallHarness() {
      const [installed, setInstalled] = useState<readonly InstalledPluginCatalogEntry[]>([molscribeInstalled]);
      return createElement(Harness, {
        runtime,
        installedPlugins: installed,
        recognitionEngineStatus: { state: "notInstalled", requiredDiskBytes: 0, freeDiskBytes: 0 },
        onUninstallRecognitionEngine: vi.fn(async () => undefined),
        onUninstallPlugin: async () => {
          setInstalled([]);
          throw error;
        },
        onClose: vi.fn(),
        onPluginsChanged
      });
    }
    mount(createElement(UninstallHarness));
    await act(async () => {
      document.querySelector<HTMLButtonElement>(
        `[data-action="uninstall-plugin"][data-plugin-id="${molscribeManifest.id}"]`
      )!.click();
    });
    expect(onPluginsChanged).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-testid="molscribe-engine-row"]')).toBeNull();
    expect(document.querySelector(".plugin-manager-error")?.textContent).toContain(error.message);
  });

  it("does not offer engine removal after uninstalling MolScribe when no engine is installed", async () => {
    const runtime = createRuntime();
    const onUninstallRecognitionEngine = vi.fn(async () => undefined);
    mount(
      createElement(Harness, {
        runtime,
        installedPlugins: [molscribeInstalled],
        recognitionEngineStatus: { state: "notInstalled", requiredDiskBytes: 0, freeDiskBytes: 0 },
        onUninstallRecognitionEngine,
        onUninstallPlugin: vi.fn(async () => {}),
        onClose: vi.fn(),
        onPluginsChanged: vi.fn()
      })
    );
    await act(async () => {
      document
        .querySelector<HTMLButtonElement>(`[data-action="uninstall-plugin"][data-plugin-id="${molscribeManifest.id}"]`)!
        .click();
    });
    expect(document.querySelector('[data-testid="recognition-engine-removal-offer"]')).toBeNull();
    expect(onUninstallRecognitionEngine).not.toHaveBeenCalled();
  });

  it("offers host-owned recognition-engine installation from the MolScribe row", () => {
    const runtime = createRuntime();
    const onInstallRecognitionEngine = vi.fn(async () => true);
    mount(
      createElement(Harness, {
        runtime,
        installedPlugins: [molscribeInstalled],
        recognitionEngineStatus: {
          state: "notInstalled",
          requiredDiskBytes: 2e9,
          freeDiskBytes: 8e9
        },
        onInstallRecognitionEngine,
        onClose: vi.fn(),
        onPluginsChanged: vi.fn()
      })
    );

    expect(document.querySelector('[data-testid="molscribe-engine-state"]')?.textContent).toBe(
      "Recognition engine: not installed"
    );
    expect(document.querySelector('[data-testid="molscribe-engine-install-note"]')?.textContent).toContain(
      "Downloads about 1.5 GB and uses about 1.5 GB once installed. Needs about 2.0 GB free while installing. Free now: 8.0 GB. It runs entirely on this computer."
    );
    const install = document.querySelector<HTMLButtonElement>('[data-action="install-recognition-engine"]')!;
    // A full-size button, never a small text link.
    expect(install.className).toBe("plugin-manager-button");
    expect(install.textContent).toBe("Install engine");
    act(() => install.click());
    expect(onInstallRecognitionEngine).toHaveBeenCalledOnce();
  });

  it("says in plain words why a broken engine must be installed again", () => {
    const runtime = createRuntime();
    const onInstallRecognitionEngine = vi.fn(async () => true);
    mount(
      createElement(Harness, {
        runtime,
        installedPlugins: [molscribeInstalled],
        recognitionEngineStatus: {
          state: "broken",
          requiredDiskBytes: 3e9,
          freeDiskBytes: 8e9,
          detail: "The recognition engine needs to be updated. Install the engine again to update it."
        },
        onInstallRecognitionEngine,
        onClose: vi.fn(),
        onPluginsChanged: vi.fn()
      })
    );

    expect(document.querySelector('[data-testid="molscribe-engine-state"]')?.textContent).toBe(
      "Recognition engine: needs to be installed again"
    );
    expect(document.querySelector('[data-testid="molscribe-engine-detail"]')?.textContent).toBe(
      "The recognition engine needs to be updated. Install the engine again to update it."
    );
    const install = document.querySelector<HTMLButtonElement>('[data-action="install-recognition-engine"]')!;
    expect(install.textContent).toBe("Install engine again");
    act(() => install.click());
    expect(onInstallRecognitionEngine).toHaveBeenCalledOnce();
  });

  it("shows the host's check of an older engine as a running step, not an Install button", () => {
    const runtime = createRuntime();
    mount(
      createElement(Harness, {
        runtime,
        installedPlugins: [molscribeInstalled],
        recognitionEngineStatus: {
          state: "installing",
          requiredDiskBytes: 3e9,
          freeDiskBytes: 8e9,
          progress: {
            phase: "verifying",
            message: "Checking the installed recognition engine against this version of ChemDraft."
          },
          installElapsedMs: 1200
        },
        onInstallRecognitionEngine: vi.fn(async () => true),
        onClose: vi.fn(),
        onPluginsChanged: vi.fn()
      })
    );

    expect(document.querySelector('[data-testid="molscribe-engine-state"]')?.textContent).toBe(
      "Recognition engine: installing"
    );
    expect(document.querySelector('[data-testid="recognition-install-step"]')?.textContent).toBe(
      "Step 5 of 5: Checking the installation"
    );
    expect(document.querySelector('[data-action="install-recognition-engine"]')).toBeNull();
    expect(document.querySelector('[data-testid="molscribe-engine-detail"]')).toBeNull();
  });

  it("shows installed engine size and removal in the MolScribe row", () => {
    const runtime = createRuntime();
    const onUninstallRecognitionEngine = vi.fn(async () => undefined);
    mount(
      createElement(Harness, {
        runtime,
        installedPlugins: [molscribeInstalled],
        recognitionEngineStatus: {
          state: "installed",
          installed: {
            uvVersion: "0.8.0",
            pythonVersion: "3.12.8",
            molscribeCommit: "abc123",
            modelSha256: "a".repeat(64),
            installedAt: "2026-09-24T00:00:00.000Z",
            diskBytes: 2e9
          },
          requiredDiskBytes: 2e9,
          freeDiskBytes: 8e9
        },
        onUninstallRecognitionEngine,
        onClose: vi.fn(),
        onPluginsChanged: vi.fn()
      })
    );

    expect(document.querySelector('[data-testid="molscribe-engine-state"]')?.textContent).toBe(
      "Recognition engine: installed (2 GB)"
    );
    const remove = document.querySelector<HTMLButtonElement>('[data-action="remove-recognition-engine"]')!;
    expect(remove.className).toBe("plugin-manager-button");
    expect(remove.textContent).toBe("Remove engine");
    act(() => remove.click());
    expect(onUninstallRecognitionEngine).toHaveBeenCalledOnce();
  });

  it("reads the engine status when the dialog opens and reports a failed removal in plain words", async () => {
    const runtime = createRuntime();
    const onRefreshRecognitionEngineStatus = vi.fn(async () => undefined);
    const onUninstallRecognitionEngine = vi.fn(async () => {
      throw { code: "failed", message: "The engine folder is in use." };
    });
    mount(
      createElement(Harness, {
        runtime,
        installedPlugins: [molscribeInstalled],
        recognitionEngineStatus: {
          state: "installed",
          installed: {
            uvVersion: "0.8.0",
            pythonVersion: "3.12.8",
            molscribeCommit: "abc123",
            modelSha256: "a".repeat(64),
            installedAt: "2026-09-24T00:00:00.000Z",
            diskBytes: 2e9
          },
          requiredDiskBytes: 2e9,
          freeDiskBytes: 8e9
        },
        onRefreshRecognitionEngineStatus,
        onUninstallRecognitionEngine,
        onClose: vi.fn(),
        onPluginsChanged: vi.fn()
      })
    );
    expect(onRefreshRecognitionEngineStatus).toHaveBeenCalledOnce();

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="remove-recognition-engine"]')!.click();
      await Promise.resolve();
    });
    expect(document.querySelector('[data-testid="molscribe-engine-row"] [role="alert"]')?.textContent).toBe(
      "The engine could not be removed: The engine folder is in use."
    );
  });

  it("says the engine is unsupported without offering an install", () => {
    const runtime = createRuntime();
    mount(
      createElement(Harness, {
        runtime,
        installedPlugins: [molscribeInstalled],
        recognitionEngineStatus: { state: "unsupported", requiredDiskBytes: 0, freeDiskBytes: 0 },
        onInstallRecognitionEngine: vi.fn(async () => true),
        onClose: vi.fn(),
        onPluginsChanged: vi.fn()
      })
    );
    expect(document.querySelector('[data-testid="molscribe-engine-state"]')?.textContent).toBe(
      "Recognition engine: not supported on this computer"
    );
    expect(document.querySelector('[data-action="install-recognition-engine"]')).toBeNull();
  });

  // Every host dialog that can open over this one: the engine install dialog, a plugin's text prompt,
  // and a plugin's image request. Each marks its root the way the real one does.
  it.each([
    ["the engine install dialog", "div", "plugin-prompt-dialog recognition-install-dialog"],
    ["a plugin's text prompt", "form", "plugin-prompt-dialog"],
    ["a plugin's image request", "div", "plugin-prompt-dialog plugin-image-dialog"]
  ])("leaves Escape to %s opened over it", (_label, tag, className) => {
    const runtime = createRuntime();
    const onClose = vi.fn();
    mount(createElement(Harness, { runtime, onClose, onPluginsChanged: vi.fn() }));
    const dialog = document.createElement(tag);
    dialog.className = className;
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    const target = document.createElement("button");
    dialog.appendChild(target);
    document.body.appendChild(dialog);

    act(() => target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(onClose).not.toHaveBeenCalled();
    // Focus that fell to <body> while that dialog is open is still not an Escape for this one.
    act(() => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(onClose).not.toHaveBeenCalled();

    // Once it closes, Escape is this dialog's again.
    dialog.remove();
    act(() => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("still closes on Escape pressed inside itself", () => {
    const onClose = vi.fn();
    mount(createElement(Harness, { runtime: createRuntime(), onClose, onPluginsChanged: vi.fn() }));
    const button = document.querySelector<HTMLButtonElement>('[data-testid="plugin-manager-dialog"] button')!;
    act(() => button.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("disables and re-enables a bundled plugin live while persisting the preference", () => {
    const runtime = createRuntime();
    const onPluginsChanged = vi.fn();
    applyEnabledPlugins(runtime, new Set(), descriptors);
    mount(createElement(Harness, { runtime, onClose: vi.fn(), onPluginsChanged }));

    const rowSelector = `[data-plugin-id="${pluginId}"]`;
    expect(runtime.host.getPlugin(pluginId)).toBeDefined();
    expect(document.querySelector(`${rowSelector} input`)?.getAttribute("aria-label")).toBe("Enable Manager Test Plugin");
    expect((document.querySelector(`${rowSelector} input`) as HTMLInputElement).checked).toBe(true);
    expect(document.querySelector(`[data-command-id="${commandId}"]`)).not.toBeNull();

    act(() => {
      (document.querySelector(`${rowSelector} input`) as HTMLInputElement).click();
    });

    expect(runtime.host.getPlugin(pluginId)).toBeUndefined();
    expect(loadDisabledPluginIds()).toEqual(new Set([pluginId]));
    expect(document.querySelector(rowSelector)).not.toBeNull();
    expect((document.querySelector(`${rowSelector} input`) as HTMLInputElement).checked).toBe(false);
    expect(document.querySelector(rowSelector)?.textContent).toContain("Disabled");
    expect(document.querySelector(`[data-command-id="${commandId}"]`)).toBeNull();

    act(() => {
      (document.querySelector(`${rowSelector} input`) as HTMLInputElement).click();
    });

    expect(runtime.host.getPlugin(pluginId)).toBeDefined();
    expect(loadDisabledPluginIds()).toEqual(new Set());
    expect((document.querySelector(`${rowSelector} input`) as HTMLInputElement).checked).toBe(true);
    expect(document.querySelector(`[data-command-id="${commandId}"]`)).not.toBeNull();
    expect(onPluginsChanged).toHaveBeenCalledTimes(2);
  });

  it("disables the package control only where installing is unsupported, and closes explicitly, with Escape, or from the backdrop", () => {
    const runtime = createRuntime();
    const onClose = vi.fn();
    applyEnabledPlugins(runtime, new Set(), descriptors);
    mount(createElement(Harness, { runtime, onClose, onPluginsChanged: vi.fn() }));

    // No install actions supplied (the browser build / a non-Tauri host): honestly disabled rather than
    // offering an install that would fail on click.
    const addPackage = document.querySelector<HTMLButtonElement>('[data-action="add-plugin-package"]');
    expect(addPackage?.disabled).toBe(true);
    expect(document.querySelector<HTMLButtonElement>('[data-action="check-plugin-updates"]')?.disabled).toBe(true);
    expect(document.body.textContent).toContain(
      "Installing and updating plugins is only available in the ChemDraft desktop app."
    );

    act(() => {
      document.querySelector<HTMLButtonElement>('.plugin-manager-header .plugin-manager-button')!.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    onClose.mockClear();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    onClose.mockClear();
    act(() => {
      document.querySelector<HTMLElement>('[data-testid="plugin-manager-dialog"]')!.click();
    });
    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      const backdrop = document.querySelector<HTMLElement>('[data-testid="plugin-manager-backdrop"]')!;
      backdrop.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      backdrop.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not treat a text-selection drag that ends on the backdrop as a dismissal", () => {
    const runtime = createRuntime();
    const onClose = vi.fn();
    applyEnabledPlugins(runtime, new Set(), descriptors);
    mount(createElement(Harness, { runtime, onClose, onPluginsChanged: vi.fn() }));

    const dialog = document.querySelector<HTMLElement>('[data-testid="plugin-manager-dialog"]')!;
    const backdrop = document.querySelector<HTMLElement>('[data-testid="plugin-manager-backdrop"]')!;
    act(() => {
      dialog.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
      backdrop.click();
    });

    expect(onClose).not.toHaveBeenCalled();
  });

  it("stays closable but refuses a second operation while an install is in progress", async () => {
    const runtime = createRuntime();
    const onClose = vi.fn();
    let finishInstall: (() => void) | undefined;
    const install = vi.fn(
      () => new Promise<void>((resolve) => {
        finishInstall = resolve;
      })
    );
    applyEnabledPlugins(runtime, new Set(), descriptors);
    mount(
      createElement(Harness, {
        runtime,
        onClose,
        onPluginsChanged: vi.fn(),
        onPickPackage: vi.fn(async () => pickedPackage()),
        onInstallPackage: install
      })
    );

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="add-plugin-package"]')!.click();
    });
    act(() => {
      document.querySelector<HTMLButtonElement>('[data-action="confirm-install-package"]')!.click();
    });
    expect(install).toHaveBeenCalledOnce();
    // What must be locked while an operation runs is the ability to start a *second* one.
    expect(document.querySelector<HTMLInputElement>(`[data-plugin-id="${pluginId}"] input`)?.disabled).toBe(true);
    // Closing is not one of those. A trusted-update download is allowed two minutes, and the work
    // belongs to the install machinery rather than to this dialog, so refusing to close only traps
    // the user in front of a progress line they cannot leave.
    expect(document.querySelector<HTMLButtonElement>(".plugin-manager-header .plugin-manager-button")?.disabled).toBe(
      false
    );

    // An accidental backdrop click still must not dismiss mid-operation...
    act(() => {
      const backdrop = document.querySelector<HTMLElement>('[data-testid="plugin-manager-backdrop"]')!;
      backdrop.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      backdrop.click();
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(runtime.host.getPlugin(pluginId)).toBeDefined();

    // ...but a deliberate Escape does, and so does the Close button.
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(onClose).toHaveBeenCalledOnce();
    act(() => {
      document.querySelector<HTMLButtonElement>(".plugin-manager-header .plugin-manager-button")!.click();
    });
    expect(onClose).toHaveBeenCalledTimes(2);

    await act(async () => {
      finishInstall?.();
      await Promise.resolve();
    });
    expect(document.querySelector<HTMLInputElement>(`[data-plugin-id="${pluginId}"] input`)?.disabled).toBe(false);
  });

  it("preserves disabled ids that are absent from the visible catalog", () => {
    const runtime = createRuntime();
    const absentPluginId = "org.chemdraft.missing.install";
    saveDisabledPluginIds(new Set([absentPluginId]));
    applyEnabledPlugins(runtime, new Set(), descriptors);
    mount(createElement(Harness, { runtime, onClose: vi.fn(), onPluginsChanged: vi.fn() }));

    act(() => {
      (document.querySelector(`[data-plugin-id="${pluginId}"] input`) as HTMLInputElement).click();
    });
    expect(loadDisabledPluginIds()).toEqual(new Set([absentPluginId, pluginId]));

    act(() => {
      (document.querySelector(`[data-plugin-id="${pluginId}"] input`) as HTMLInputElement).click();
    });
    expect(loadDisabledPluginIds()).toEqual(new Set([absentPluginId]));
  });

  // Criterion 2: the UI discloses supported permissions, without adding a per-permission consent gate.
  it("displays a picked package's description and declared permissions, then installs it", async () => {
    const runtime = createRuntime();
    const onPickPackage = vi.fn(async () => pickedPackage());
    const onInstallPackage = vi.fn(async (_inspection: PluginPackageInspection) => {});
    applyEnabledPlugins(runtime, new Set(), descriptors);
    mount(
      createElement(Harness, {
        runtime,
        onClose: vi.fn(),
        onPluginsChanged: vi.fn(),
        onPickPackage,
        onInstallPackage
      })
    );

    expect(document.querySelector<HTMLButtonElement>('[data-action="add-plugin-package"]')?.disabled).toBe(false);
    expect(document.querySelector('[data-testid="plugin-package-review"]')).toBeNull();

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="add-plugin-package"]')!.click();
    });

    const review = document.querySelector('[data-testid="plugin-package-review"]');
    expect(review).not.toBeNull();
    expect(review?.textContent).toContain("Installed Test Plugin");
    expect(review?.textContent).toContain("v2.0.1");
    expect(document.querySelector('[data-testid="plugin-package-description"]')?.textContent).toBe(
      "A packaged plugin installed at runtime."
    );

    // Every declared permission is shown without calling a reserved capability "granted".
    const permissions = document.querySelector('[data-testid="plugin-package-permissions"]');
    expect(permissions?.querySelector('[data-permission="ui.menu"]')).not.toBeNull();
    expect(permissions?.textContent).toContain("Declared permissions:");

    // Provenance and integrity are disclosed too.
    expect(review?.textContent).toContain("checksum verified");
    expect(review?.textContent).toContain("17.01 MB unpacked");
    expect(review?.textContent).toContain("0fd3eceec674");

    // There is no allow/deny for permissions — only install or cancel.
    expect(review?.querySelector('[data-action="deny-permission"]')).toBeNull();

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="confirm-install-package"]')!.click();
    });

    expect(onInstallPackage).toHaveBeenCalledTimes(1);
    expect(onInstallPackage.mock.calls[0][0]).toMatchObject({ manifest: { id: installedPluginId } });
    expect(document.querySelector('[data-testid="plugin-package-review"]')).toBeNull();
  });

  it("lists every uninstalled official plugin in Available and hides installed entries there", () => {
    const runtime = createRuntime();
    applyEnabledPlugins(runtime, new Set(), descriptors);
    mount(
      createElement(OfficialCatalogHarness, {
        runtime,
        initialInstalled: true,
        prepare: vi.fn(async () => preparedOfficialInstall())
      })
    );

    const available = document.querySelector('[aria-label="Available official plugins"]');
    expect(available?.querySelector(`[data-plugin-id="${officialNmrPluginId}"]`)).toBeNull();
    expect(available?.querySelector(`[data-plugin-id="${officialOpsinPluginId}"]`)?.textContent).toContain(
      "Name to Structure (OPSIN)"
    );
    expect(available?.textContent).toContain("Type a systematic chemical name and insert its structure.");
    expect(
      available?.querySelector<HTMLButtonElement>(
        `[data-action="install-official-plugin"][data-plugin-id="${officialOpsinPluginId}"]`
      )?.textContent
    ).toBe("Install");
  });

  it("badges only the MolScribe catalog entry as Experimental, not NMR or OPSIN", () => {
    const runtime = createRuntime();
    applyEnabledPlugins(runtime, new Set(), descriptors);
    mount(
      createElement(OfficialCatalogHarness, {
        runtime,
        prepare: vi.fn(async () => preparedOfficialInstall())
      })
    );

    const available = document.querySelector('[aria-label="Available official plugins"]');
    const molscribeRow = available?.querySelector('[data-plugin-id="org.chemdraft.ocsr.molscribe"]');
    expect(molscribeRow?.querySelector('[data-testid="plugin-experimental-badge"]')).not.toBeNull();
    expect(molscribeRow?.querySelector('[data-testid="plugin-experimental-note"]')?.textContent).toContain(
      "Experimental"
    );

    const nmrRow = available?.querySelector(`[data-plugin-id="${officialNmrPluginId}"]`);
    const opsinRow = available?.querySelector(`[data-plugin-id="${officialOpsinPluginId}"]`);
    expect(nmrRow?.querySelector('[data-testid="plugin-experimental-badge"]')).toBeNull();
    expect(opsinRow?.querySelector('[data-testid="plugin-experimental-badge"]')).toBeNull();
  });

  it("downloads an official plugin, reviews it, installs it, and returns it to Available after uninstall", async () => {
    const runtime = createRuntime();
    const prepared = deferred<PreparedOfficialPluginInstall>();
    const onInstall = vi.fn(async () => {});
    const onUninstall = vi.fn(async () => {});
    applyEnabledPlugins(runtime, new Set(), descriptors);
    mount(
      createElement(OfficialCatalogHarness, {
        runtime,
        prepare: vi.fn(() => prepared.promise),
        onInstall,
        onUninstall
      })
    );

    const installSelector =
      `[data-action="install-official-plugin"][data-plugin-id="${officialNmrPluginId}"]`;
    act(() => {
      document.querySelector<HTMLButtonElement>(installSelector)!.click();
    });
    expect(document.querySelector<HTMLButtonElement>(installSelector)?.textContent).toBe("Downloading…");

    await act(async () => {
      prepared.resolve(preparedOfficialInstall());
      await prepared.promise;
    });
    const review = document.querySelector('[data-testid="plugin-package-review"]');
    expect(review?.textContent).toContain("NMR Shift Predictor");
    expect(review?.textContent).toContain("checksum verified");
    expect(review?.querySelector('[data-permission="ui.menu"]')).not.toBeNull();

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="confirm-install-package"]')!.click();
    });
    expect(onInstall).toHaveBeenCalledOnce();
    expect(
      document.querySelector(
        `[aria-label="Available official plugins"] [data-plugin-id="${officialNmrPluginId}"]`
      )
    ).toBeNull();

    await act(async () => {
      document
        .querySelector<HTMLButtonElement>(
          `[data-action="uninstall-plugin"][data-plugin-id="${officialNmrPluginId}"]`
        )!
        .click();
    });
    expect(onUninstall).toHaveBeenCalledWith(officialNmrPluginId);
    expect(document.querySelector<HTMLButtonElement>(installSelector)?.textContent).toBe("Install");
  });

  it.each([
    [officialOpsinPluginId, "No release published yet"],
    [officialNmrPluginId, "Couldn't reach release-assets.githubusercontent.com: the network refused the connection."],
    [officialNmrPluginId, "Couldn't reach github.com: the connection was interrupted during the download; try again."],
    [officialNmrPluginId, "The plugin package does not match its .sha256 checksum."]
  ])("shows an official install failure on its own row for %s", async (pluginId, message) => {
    const runtime = createRuntime();
    applyEnabledPlugins(runtime, new Set(), descriptors);
    mount(
      createElement(OfficialCatalogHarness, {
        runtime,
        prepare: vi.fn(async () => {
          throw new Error(message);
        })
      })
    );

    await act(async () => {
      document
        .querySelector<HTMLButtonElement>(
          `[data-action="install-official-plugin"][data-plugin-id="${pluginId}"]`
        )!
        .click();
    });

    expect(document.querySelector(`[data-official-install-error="${pluginId}"]`)?.textContent).toContain(message);
    const help = "You can also download the package and use Add plugin from package…";
    const row = document.querySelector(`[data-official-install-error="${pluginId}"]`)?.textContent;
    if (message.startsWith("Couldn't reach ")) expect(row).toContain(help);
    else expect(row).not.toContain(help);
    expect(document.querySelector(".plugin-manager-error")).toBeNull();
  });

  it("identifies network.fetch as unavailable and refuses to install the package", async () => {
    const runtime = createRuntime();
    const onInstallPackage = vi.fn(async (_inspection: PluginPackageInspection) => {});
    applyEnabledPlugins(runtime, new Set(), descriptors);
    mount(
      createElement(Harness, {
        runtime,
        onClose: vi.fn(),
        onPluginsChanged: vi.fn(),
        onPickPackage: vi.fn(async () => pickedPackage(networkPluginManifest)),
        onInstallPackage
      })
    );

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="add-plugin-package"]')!.click();
    });

    const permission = document.querySelector('[data-permission="network.fetch"]');
    expect(permission?.className).toContain("is-dangerous");
    expect(permission?.className).toContain("is-unavailable");
    expect(permission?.textContent).toContain("unavailable in this build");
    expect(document.querySelector('[data-testid="plugin-package-unavailable"]')?.textContent).toContain(
      "Cannot install this package"
    );

    const install = document.querySelector<HTMLButtonElement>('[data-action="confirm-install-package"]')!;
    expect(install.disabled).toBe(true);
    expect(install.textContent).toBe("Cannot install");
    install.click();
    expect(onInstallPackage).not.toHaveBeenCalled();
  });

  it("treats a cancelled picker as a no-op, not a failure", async () => {
    const runtime = createRuntime();
    applyEnabledPlugins(runtime, new Set(), descriptors);
    mount(
      createElement(Harness, {
        runtime,
        onClose: vi.fn(),
        onPluginsChanged: vi.fn(),
        onPickPackage: vi.fn(async () => undefined),
        onInstallPackage: vi.fn(async () => {})
      })
    );

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="add-plugin-package"]')!.click();
    });

    expect(document.querySelector('[data-testid="plugin-package-review"]')).toBeNull();
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it("surfaces a refused install as a clear message rather than failing silently", async () => {
    const runtime = createRuntime();
    applyEnabledPlugins(runtime, new Set(), descriptors);
    mount(
      createElement(Harness, {
        runtime,
        onClose: vi.fn(),
        onPluginsChanged: vi.fn(),
        onPickPackage: vi.fn(async () => {
          throw new Error("This plugin package does not match its .sha256 checksum.");
        }),
        onInstallPackage: vi.fn(async () => {})
      })
    );

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="add-plugin-package"]')!.click();
    });

    expect(document.querySelector('[role="alert"]')?.textContent).toContain("does not match its .sha256 checksum");
  });

  // Criteria 5 and 6: an installed plugin is listed, uninstallable, and manageable exactly like a bundled one.
  it("lists an installed plugin with its permissions, uninstalls it, and keeps it re-enableable while disabled", async () => {
    const runtime = createRuntime();
    const onUninstallPlugin = vi.fn(async () => {});
    const entry = installedEntry();
    applyEnabledPlugins(runtime, new Set(), [...descriptors, { manifest: entry.manifest, options: entry.descriptor!.options }]);
    mount(
      createElement(Harness, {
        runtime,
        onClose: vi.fn(),
        onPluginsChanged: vi.fn(),
        installedPlugins: [entry],
        onPickPackage: vi.fn(async () => undefined),
        onInstallPackage: vi.fn(async () => {}),
        onUninstallPlugin
      })
    );

    const row = document.querySelector(`[data-plugin-id="${installedPluginId}"]`);
    expect(row).not.toBeNull();
    expect(row?.textContent).toContain("Installed");
    expect(row?.querySelector('[data-permission="ui.menu"]')).not.toBeNull();
    expect(document.querySelector(`[data-command-id="${installedCommandId}"]`)).not.toBeNull();

    // Disabling an installed plugin keeps it listed and re-enableable — the bundled rule, inherited.
    act(() => {
      (document.querySelector(`[data-plugin-id="${installedPluginId}"] input`) as HTMLInputElement).click();
    });
    expect(runtime.host.getPlugin(installedPluginId)).toBeUndefined();
    expect(document.querySelector(`[data-plugin-id="${installedPluginId}"]`)).not.toBeNull();
    expect(document.querySelector(`[data-command-id="${installedCommandId}"]`)).toBeNull();

    act(() => {
      (document.querySelector(`[data-plugin-id="${installedPluginId}"] input`) as HTMLInputElement).click();
    });
    expect(runtime.host.getPlugin(installedPluginId)).toBeDefined();
    expect(document.querySelector(`[data-command-id="${installedCommandId}"]`)).not.toBeNull();

    await act(async () => {
      document.querySelector<HTMLButtonElement>(`[data-action="uninstall-plugin"][data-plugin-id="${installedPluginId}"]`)!.click();
    });
    expect(onUninstallPlugin).toHaveBeenCalledWith(installedPluginId);

    // A bundled plugin never offers Uninstall — it is not installed, it is compiled in.
    expect(document.querySelector(`[data-action="uninstall-plugin"][data-plugin-id="${pluginId}"]`)).toBeNull();
  });

  it("lists and revokes granted AI tool access for an installed plugin", async () => {
    const runtime = createRuntime();
    const list = vi.spyOn(runtime.externalTools, "consentList")
      .mockResolvedValueOnce([{ tool: "claude", pluginId: installedPluginId, granted: true, at: "2026-10-22T12:00:00Z" }])
      .mockResolvedValueOnce([]);
    const revoke = vi.spyOn(runtime.externalTools, "consentRevoke").mockResolvedValue();
    const entry = installedEntry();
    mount(createElement(Harness, {
      runtime,
      onClose: vi.fn(),
      onPluginsChanged: vi.fn(),
      installedPlugins: [entry]
    }));

    await vi.waitFor(() => expect(document.querySelector('[data-testid="plugin-external-tool-access"]')?.textContent)
      .toContain("AI tool access: Claude Code (Anthropic): allowed"));
    await act(async () => {
      document.querySelector<HTMLButtonElement>(`[data-action="revoke-external-tool-consent"][data-plugin-id="${installedPluginId}"]`)!.click();
    });
    await vi.waitFor(() => expect(revoke).toHaveBeenCalledWith("claude", installedPluginId));
    await vi.waitFor(() => expect(document.querySelector('[data-testid="plugin-external-tool-access"]')).toBeNull());
    expect(list).toHaveBeenCalledTimes(2);
  });

  it.each(["today", "yesterday"])("shows the saved check time from %s without checking and explains daily automatic checks", async day => {
    const checked = new Date();
    if (day === "yesterday") checked.setDate(checked.getDate() - 1);
    const check = vi.fn(async (): Promise<readonly PluginUpdateCheckResult[]> => []);
    const prepare = vi.fn(async () => preparedUpdate());
    const update = vi.fn(async () => {});
    mount(createElement(Harness, {
      runtime: createRuntime(), onClose: vi.fn(), onPluginsChanged: vi.fn(), installedPlugins: [installedEntry()],
      cachedPluginUpdateResults: [{
        status: "upToDate", pluginId: installedPluginId, installedVersion: installedManifest.version,
        latestVersion: installedManifest.version, checkedAt: checked.getTime()
      }],
      onCheckPluginUpdates: check, onPreparePluginUpdate: prepare, onUpdatePlugin: update,
      onPickPackage: vi.fn(async () => undefined), onInstallPackage: vi.fn(async () => {})
    }));
    await act(async () => {});
    const time = day === "today" ? checked.toLocaleTimeString() : checked.toLocaleString();
    expect(document.querySelector('[data-update-status="up-to-date"]')?.textContent).toContain(`Up to date (checked ${time})`);
    expect(document.body.textContent).toContain("ChemDraft checks its trusted catalog for updates once a day (you can turn this off in Preferences) and installs nothing without your confirmation.");
    expect(document.body.textContent).not.toContain("user-initiated");
    expect(check).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("shows cached results immediately and receives later automatic results after a manual result, keeping manual-only failures", async () => {
    const runtime = createRuntime();
    const offer = updateOffer();
    const failedPluginId = "org.chemdraft.test.failed";
    const check = vi.fn(async (): Promise<readonly PluginUpdateCheckResult[]> => [{
      status: "available", pluginId: installedPluginId, installedVersion: installedManifest.version,
      latestVersion: offer.version, offer
    }, {
      status: "failed", pluginId: failedPluginId, installedVersion: installedManifest.version,
      message: "Manual source is offline"
    }]);
    const prepare = vi.fn(async () => preparedUpdate());
    const renderDialog = (cachedPluginUpdateResults: readonly PluginUpdateCheckResult[]) =>
      createElement(Harness, {
        runtime, onClose: vi.fn(), onPluginsChanged: vi.fn(), installedPlugins: [
          installedEntry(), installedEntry({ ...installedManifest, id: failedPluginId, name: "Failed Test Plugin" })
        ],
        cachedPluginUpdateResults, onCheckPluginUpdates: check,
        onPreparePluginUpdate: prepare, onUpdatePlugin: vi.fn(async () => {})
      });
    mount(renderDialog([{
      status: "available", pluginId: installedPluginId, installedVersion: installedManifest.version,
      latestVersion: offer.version, offer
    }]));
    await act(async () => {});
    expect(document.querySelector('[data-update-status="available"]')?.textContent).toContain("Version 2.1.0 is available.");
    expect(document.querySelector<HTMLButtonElement>('[data-action="review-plugin-update"]')?.disabled).toBe(false);
    expect(check).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="check-plugin-updates"]')!.click();
    });
    expect(check).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-update-status="available"]')).not.toBeNull();
    expect(document.querySelector('[data-update-status="failed"]')?.textContent).toContain("Manual source is offline");
    await act(async () => {
      root!.render(renderDialog([{
        status: "upToDate", pluginId: installedPluginId, installedVersion: installedManifest.version,
        latestVersion: installedManifest.version
      }]));
    });
    expect(document.querySelector('[data-update-status="available"]')).toBeNull();
    expect(document.querySelector('[data-update-status="up-to-date"]')?.textContent).toContain("Up to date");
    expect(document.querySelector('[data-update-status="failed"]')?.textContent).toContain("Manual source is offline");
    expect(check).toHaveBeenCalledOnce();
  });

  it("waits for the installed-plugin catalog before enabling package and update actions", async () => {
    const runtime = createRuntime();
    const entry = installedEntry();
    const onCheckPluginUpdates = vi.fn(async (): Promise<readonly PluginUpdateCheckResult[]> => [
      {
        status: "upToDate",
        pluginId: installedPluginId,
        installedVersion: installedManifest.version,
        latestVersion: installedManifest.version
      }
    ]);
    const renderDialog = (ready: boolean, installedPlugins: readonly InstalledPluginCatalogEntry[]) =>
      createElement(Harness, {
        runtime,
        onClose: vi.fn(),
        onPluginsChanged: vi.fn(),
        installedPlugins,
        installedPluginCatalogReady: ready,
        onPickPackage: vi.fn(async () => undefined),
        onInstallPackage: vi.fn(async () => {}),
        onCheckPluginUpdates,
        onPreparePluginUpdate: vi.fn(async () => preparedUpdate()),
        onUpdatePlugin: vi.fn(async () => {})
      });

    applyEnabledPlugins(runtime, new Set(), descriptors);
    mount(renderDialog(false, []));

    expect(document.querySelector('[data-testid="plugin-manager-status"]')?.textContent).toContain(
      "Loading installed plugins"
    );
    expect(document.querySelector<HTMLButtonElement>('[data-action="add-plugin-package"]')?.disabled).toBe(true);
    expect(document.querySelector<HTMLButtonElement>('[data-action="check-plugin-updates"]')?.disabled).toBe(true);
    expect(onCheckPluginUpdates).not.toHaveBeenCalled();

    act(() => {
      root!.render(renderDialog(true, [entry]));
    });
    expect(document.querySelector('[data-testid="plugin-manager-status"]')).toBeNull();
    expect(document.querySelector<HTMLButtonElement>('[data-action="add-plugin-package"]')?.disabled).toBe(false);
    expect(document.querySelector<HTMLButtonElement>('[data-action="check-plugin-updates"]')?.disabled).toBe(false);

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="check-plugin-updates"]')!.click();
    });
    expect(onCheckPluginUpdates).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-testid="plugin-manager-status"]')?.textContent).toContain(
      "All supported installed plugins are up to date"
    );
  });

  it("announces progress while checking and downloading an update", async () => {
    const runtime = createRuntime();
    const entry = installedEntry();
    const offer = updateOffer();
    const check = deferred<readonly PluginUpdateCheckResult[]>();
    const prepare = deferred<PreparedPluginUpdate>();
    applyEnabledPlugins(runtime, new Set(), [
      ...descriptors,
      { manifest: entry.manifest, options: entry.descriptor!.options }
    ]);
    mount(
      createElement(Harness, {
        runtime,
        onClose: vi.fn(),
        onPluginsChanged: vi.fn(),
        installedPlugins: [entry],
        onCheckPluginUpdates: vi.fn(() => check.promise),
        onPreparePluginUpdate: vi.fn(() => prepare.promise),
        onUpdatePlugin: vi.fn(async () => {})
      })
    );

    act(() => {
      document.querySelector<HTMLButtonElement>('[data-action="check-plugin-updates"]')!.click();
    });
    expect(document.querySelector<HTMLButtonElement>('[data-action="check-plugin-updates"]')?.textContent).toBe(
      "Checking…"
    );
    expect(document.querySelector('[data-testid="plugin-manager-status"]')?.textContent).toContain(
      "Checking installed plugins for updates"
    );

    await act(async () => {
      check.resolve([
        {
          status: "available",
          pluginId: installedPluginId,
          installedVersion: installedManifest.version,
          latestVersion: offer.version,
          offer
        }
      ]);
      await check.promise;
    });

    act(() => {
      document
        .querySelector<HTMLButtonElement>(
          `[data-action="review-plugin-update"][data-plugin-id="${installedPluginId}"]`
        )!
        .click();
    });
    expect(
      document.querySelector<HTMLButtonElement>(
        `[data-action="review-plugin-update"][data-plugin-id="${installedPluginId}"]`
      )?.textContent
    ).toBe("Downloading update…");
    expect(document.querySelector('[data-testid="plugin-manager-status"]')?.textContent).toContain(
      "Downloading and verifying the Installed Test Plugin update"
    );

    await act(async () => {
      prepare.resolve(preparedUpdate());
      await prepare.promise;
    });
    expect(document.querySelector('[data-testid="plugin-package-review"]')).not.toBeNull();
  });

  it("invalidates checked and prepared updates when the installed catalog changes", async () => {
    const runtime = createRuntime();
    const entry = installedEntry();
    const offer = updateOffer();
    const onUpdatePlugin = vi.fn(async () => {});
    const onUninstallPlugin = vi.fn(async () => {});
    const renderDialog = (installedPlugins: readonly InstalledPluginCatalogEntry[]) =>
      createElement(Harness, {
        runtime,
        onClose: vi.fn(),
        onPluginsChanged: vi.fn(),
        installedPlugins,
        onUninstallPlugin,
        onCheckPluginUpdates: vi.fn(async (): Promise<readonly PluginUpdateCheckResult[]> => [
          {
            status: "available",
            pluginId: installedPluginId,
            installedVersion: installedManifest.version,
            latestVersion: offer.version,
            offer
          }
        ]),
        onPreparePluginUpdate: vi.fn(async () => preparedUpdate()),
        onUpdatePlugin
      });

    applyEnabledPlugins(runtime, new Set(), [
      ...descriptors,
      { manifest: entry.manifest, options: entry.descriptor!.options }
    ]);
    mount(renderDialog([entry]));

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="check-plugin-updates"]')!.click();
    });
    await act(async () => {
      document
        .querySelector<HTMLButtonElement>(
          `[data-action="review-plugin-update"][data-plugin-id="${installedPluginId}"]`
        )!
        .click();
    });
    expect(document.querySelector('[data-testid="plugin-package-review"]')).not.toBeNull();

    await act(async () => {
      document
        .querySelector<HTMLButtonElement>(
          `[data-action="uninstall-plugin"][data-plugin-id="${installedPluginId}"]`
        )!
        .click();
    });
    act(() => {
      root!.render(renderDialog([]));
    });
    expect(document.querySelector('[data-testid="plugin-package-review"]')).toBeNull();
    expect(document.querySelector('[data-action="confirm-plugin-update"]')).toBeNull();

    const reinstalled = installedEntry();
    reinstalled.record = {
      ...reinstalled.record,
      sourceChecksum: "c".repeat(64),
      installedAt: "2026-07-25T12:00:00.000Z"
    };
    act(() => {
      root!.render(renderDialog([reinstalled]));
    });
    expect(document.querySelector('[data-action="review-plugin-update"]')).toBeNull();
    expect(onUpdatePlugin).not.toHaveBeenCalled();
  });

  it("summarizes available updates and failed checks together", async () => {
    const runtime = createRuntime();
    const entry = installedEntry();
    const failedManifest: PluginManifest = {
      ...installedManifest,
      id: "org.chemdraft.test.failed-update",
      name: "Failed Update Test Plugin"
    };
    const failedEntry = installedEntry(failedManifest, false);
    const offer = updateOffer();
    applyEnabledPlugins(runtime, new Set(), [
      ...descriptors,
      { manifest: entry.manifest, options: entry.descriptor!.options }
    ]);
    mount(
      createElement(Harness, {
        runtime,
        onClose: vi.fn(),
        onPluginsChanged: vi.fn(),
        installedPlugins: [entry, failedEntry],
        onCheckPluginUpdates: vi.fn(async (): Promise<readonly PluginUpdateCheckResult[]> => [
          {
            status: "available",
            pluginId: installedPluginId,
            installedVersion: installedManifest.version,
            latestVersion: offer.version,
            offer
          },
          {
            status: "failed",
            pluginId: failedManifest.id,
            installedVersion: failedManifest.version,
            message: "The release service is unavailable."
          }
        ]),
        onPreparePluginUpdate: vi.fn(async () => preparedUpdate()),
        onUpdatePlugin: vi.fn(async () => {})
      })
    );

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="check-plugin-updates"]')!.click();
    });
    const summary = document.querySelector('[data-testid="plugin-manager-status"]')?.textContent;
    expect(summary).toContain("1 plugin update is available");
    expect(summary).toContain("1 update check failed");
    expect(summary).toContain("See the plugin list for details");
  });

  it("checks, reviews, and explicitly applies an available plugin update", async () => {
    const runtime = createRuntime();
    const entry = installedEntry();
    const offer = updateOffer();
    const prepared = preparedUpdate();
    const onPluginsChanged = vi.fn();
    const onCheckPluginUpdates = vi.fn(async (): Promise<readonly PluginUpdateCheckResult[]> => [
      {
        status: "available",
        pluginId: installedPluginId,
        installedVersion: installedManifest.version,
        latestVersion: offer.version,
        offer
      }
    ]);
    const onPreparePluginUpdate = vi.fn(async () => prepared);
    const onUpdatePlugin = vi.fn(async () => {});
    applyEnabledPlugins(runtime, new Set(), [
      ...descriptors,
      { manifest: entry.manifest, options: entry.descriptor!.options }
    ]);
    mount(
      createElement(Harness, {
        runtime,
        onClose: vi.fn(),
        onPluginsChanged,
        installedPlugins: [entry],
        onPickPackage: vi.fn(async () => undefined),
        onInstallPackage: vi.fn(async () => {}),
        onUninstallPlugin: vi.fn(async () => {}),
        onCheckPluginUpdates,
        onPreparePluginUpdate,
        onUpdatePlugin
      })
    );

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="check-plugin-updates"]')!.click();
    });

    const rowSelector = `[data-plugin-id="${installedPluginId}"]`;
    expect(onCheckPluginUpdates).toHaveBeenCalledOnce();
    expect(document.querySelector(rowSelector)?.textContent).toContain("Update available");
    expect(document.querySelector(rowSelector)?.textContent).toContain("Version 2.1.0 is available");
    expect(onPreparePluginUpdate).not.toHaveBeenCalled();
    expect(onUpdatePlugin).not.toHaveBeenCalled();

    await act(async () => {
      document
        .querySelector<HTMLButtonElement>(
          `[data-action="review-plugin-update"][data-plugin-id="${installedPluginId}"]`
        )!
        .click();
    });

    const review = document.querySelector('[data-testid="plugin-package-review"]');
    expect(onPreparePluginUpdate).toHaveBeenCalledWith(offer);
    expect(review?.textContent).toContain("Updating v2.0.1 → v2.1.0");
    expect(review?.textContent).toContain("checksum verified");
    expect(review?.textContent).toContain("not a cryptographic publisher signature");
    expect(review?.querySelector('[data-permission="ui.menu"]')).not.toBeNull();
    expect(onUpdatePlugin).not.toHaveBeenCalled();

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="confirm-plugin-update"]')!.click();
    });

    expect(onUpdatePlugin).toHaveBeenCalledWith(prepared);
    expect(document.querySelector('[data-testid="plugin-package-review"]')).toBeNull();
    expect(document.querySelector('[role="status"]')?.textContent).toContain(
      "Installed Test Plugin updated to version 2.1.0"
    );
    expect(onPluginsChanged).toHaveBeenCalledOnce();
  });

  it("reports up-to-date and failed checks without inventing an available update", async () => {
    const runtime = createRuntime();
    const entry = installedEntry();
    const onCheckPluginUpdates = vi
      .fn<() => Promise<readonly PluginUpdateCheckResult[]>>()
      .mockResolvedValueOnce([
        {
          status: "upToDate",
          pluginId: installedPluginId,
          installedVersion: installedManifest.version,
          latestVersion: installedManifest.version
        }
      ])
      .mockResolvedValueOnce([
        {
          status: "failed",
          pluginId: installedPluginId,
          installedVersion: installedManifest.version,
          message: "GitHub release service is unavailable."
        }
      ]);
    applyEnabledPlugins(runtime, new Set(), [
      ...descriptors,
      { manifest: entry.manifest, options: entry.descriptor!.options }
    ]);
    mount(
      createElement(Harness, {
        runtime,
        onClose: vi.fn(),
        onPluginsChanged: vi.fn(),
        installedPlugins: [entry],
        onCheckPluginUpdates,
        onPreparePluginUpdate: vi.fn(async () => preparedUpdate()),
        onUpdatePlugin: vi.fn(async () => {})
      })
    );

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="check-plugin-updates"]')!.click();
    });
    expect(document.querySelector('[data-update-status="up-to-date"]')?.textContent).toContain("Up to date");
    expect(document.querySelector('[data-action="review-plugin-update"]')).toBeNull();

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="check-plugin-updates"]')!.click();
    });
    expect(document.querySelector('[data-update-status="failed"]')?.textContent).toContain(
      "GitHub release service is unavailable"
    );
    expect(document.querySelector('[data-action="review-plugin-update"]')).toBeNull();
  });

  it("keeps an older install with an unavailable permission visible and uninstallable, but not enableable", async () => {
    const runtime = createRuntime();
    const onUninstallPlugin = vi.fn(async () => {});
    const entry = installedEntry(networkPluginManifest, false);
    applyEnabledPlugins(runtime, new Set(), descriptors);
    mount(
      createElement(Harness, {
        runtime,
        onClose: vi.fn(),
        onPluginsChanged: vi.fn(),
        installedPlugins: [entry],
        onPickPackage: vi.fn(async () => undefined),
        onInstallPackage: vi.fn(async () => {}),
        onUninstallPlugin
      })
    );

    const rowSelector = `[data-plugin-id="${installedPluginId}"]`;
    const toggle = document.querySelector<HTMLInputElement>(`${rowSelector} input`)!;
    expect(toggle.disabled).toBe(true);
    expect(document.querySelector(rowSelector)?.textContent).toContain("Unavailable");
    expect(document.querySelector(`${rowSelector} [data-permission="network.fetch"]`)?.textContent).toContain(
      "unavailable in this build"
    );
    expect(runtime.host.getPlugin(installedPluginId)).toBeUndefined();

    await act(async () => {
      document
        .querySelector<HTMLButtonElement>(
          `[data-action="uninstall-plugin"][data-plugin-id="${installedPluginId}"]`
        )!
        .click();
    });
    expect(onUninstallPlugin).toHaveBeenCalledWith(installedPluginId);
  });

  it("keeps the keyboard on the dialog when a row's Uninstall button becomes disabled mid-operation", async () => {
    const runtime = createRuntime();
    // Never resolves during the test: the button stays disabled and "Uninstalling…" for the assertions.
    const onUninstallPlugin = vi.fn(() => new Promise<void>(() => {}));
    const entry = installedEntry();
    mount(
      createElement(Harness, {
        runtime,
        onClose: vi.fn(),
        onPluginsChanged: vi.fn(),
        installedPlugins: [entry],
        onUninstallPlugin
      })
    );

    const uninstallButton = document.querySelector<HTMLButtonElement>(
      `[data-action="uninstall-plugin"][data-plugin-id="${installedPluginId}"]`
    )!;
    act(() => uninstallButton.focus());
    expect(document.activeElement).toBe(uninstallButton);

    await act(async () => {
      uninstallButton.click();
    });

    // The button itself stays in the tree but turns disabled — jsdom, like the browser, does not move
    // focus off it on its own, so without keepFocusInsideDialog the keyboard would stay stranded there.
    expect(uninstallButton.textContent).toBe("Uninstalling…");
    expect(uninstallButton.disabled).toBe(true);
    expect(document.activeElement).not.toBe(uninstallButton);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.querySelector('[data-testid="plugin-manager-dialog"]')!.contains(document.activeElement)).toBe(
      true
    );
  });
});

describe("PluginManagerDialog one-click engine install", () => {
  const molscribeId = "org.chemdraft.ocsr.molscribe";
  const molscribeManifest: PluginManifest = {
    ...installedManifest,
    id: molscribeId,
    name: "MolScribe OCSR",
    version: "0.1.0",
    description: "Recognize a drawn structure from an image."
  };
  // Disk sizes are decimal gigabytes throughout the install flow.
  const gb = 1e9;
  const notInstalled: StructureRecognitionEngineStatus = {
    state: "notInstalled",
    requiredDiskBytes: 3e9,
    freeDiskBytes: 8 * gb
  };
  const installedStatus: StructureRecognitionEngineStatus = {
    state: "installed",
    installed: {
      uvVersion: "0.12.18",
      pythonVersion: "3.10",
      molscribeCommit: "abc123",
      modelSha256: "a".repeat(64),
      installedAt: "2026-09-24T00:00:00.000Z",
      diskBytes: 2.5 * gb
    },
    requiredDiskBytes: 3e9,
    freeDiskBytes: 5 * gb
  };

  /** A native engine whose install the test drives by hand: progress events, then success or failure. */
  function fakeEngine(initial: StructureRecognitionEngineStatus = notInstalled) {
    let status = initial;
    let report: ((progress: StructureRecognitionInstallProgress) => void) | undefined;
    let finish: ((status: StructureRecognitionEngineStatus) => void) | undefined;
    let fail: ((error: unknown) => void) | undefined;
    const engine: StructureRecognitionEngine = {
      status: vi.fn(async () => status),
      install: vi.fn(
        (onProgress) =>
          new Promise<StructureRecognitionEngineStatus>((resolve, reject) => {
            report = onProgress;
            finish = resolve;
            fail = reject;
          })
      ),
      // Like Rust's `ocsr_engine_cancel_install`: it returns nothing; the install's rejection reports it.
      cancelInstall: vi.fn(async () => {
        fail?.({ code: "cancelled", message: "MolScribe installation was canceled." });
      }),
      uninstall: vi.fn(async () => notInstalled),
      recognizeImage: vi.fn(async () => ({ status: "notInstalled" as const }))
    };
    return {
      engine,
      setStatus: (next: StructureRecognitionEngineStatus) => {
        status = next;
      },
      progress: (event: StructureRecognitionInstallProgress) => act(() => report!(event)),
      succeed: async () => {
        status = installedStatus;
        await act(async () => finish!(installedStatus));
      },
      fail: async (error: unknown) => {
        await act(async () => fail!(error));
      }
    };
  }

  function preparedMolscribe(): PreparedOfficialPluginInstall {
    return {
      pluginId: molscribeId,
      inspection: pickedPackage(molscribeManifest).inspection,
      sourcePath:
        "https://github.com/jgassens/ChemDraft-MolScribe-Plugin/releases/download/v0.1.0/molscribe-ocsr-0.1.0.zip",
      checksumVerified: true
    };
  }

  /** Wires the dialog to the runtime's real recognition controller, the way MainWindow does. */
  function WiredHarness({
    runtime,
    installed,
    onInstallPackage
  }: {
    runtime: DesktopPluginRuntime;
    installed: readonly InstalledPluginCatalogEntry[];
    onInstallPackage: (inspection: PluginPackageInspection) => Promise<void>;
  }) {
    const [, bump] = useReducer((version: number) => version + 1, 0);
    useEffect(() => runtime.recognition.subscribe(bump), [runtime]);
    return createElement(Harness, {
      runtime,
      onClose: vi.fn(),
      onPluginsChanged: vi.fn(),
      installedPlugins: installed,
      onInstallPackage,
      onPrepareOfficialPluginInstall: async () => preparedMolscribe(),
      onUninstallPlugin: async () => {},
      recognitionEngineStatus: runtime.recognition.getStatus(),
      recognitionEngineInstall: runtime.recognition.getInstallRun(),
      onRefreshRecognitionEngineStatus: async () => {
        await runtime.recognition.refreshStatus();
      },
      onInstallRecognitionEngine: () => runtime.recognition.installEngine(),
      onCancelRecognitionEngineInstall: () => runtime.recognition.cancelEngineInstall(),
      onUninstallRecognitionEngine: async () => {
        await runtime.recognition.uninstall();
      }
    });
  }

  function CatalogFlow({ runtime, onInstall }: { runtime: DesktopPluginRuntime; onInstall: () => void }) {
    const [installed, setInstalled] = useState<readonly InstalledPluginCatalogEntry[]>([]);
    return createElement(WiredHarness, {
      runtime,
      installed,
      onInstallPackage: async (inspection) => {
        onInstall();
        setInstalled([installedEntry(inspection.manifest)]);
      }
    });
  }

  function runtimeWith(engine: StructureRecognitionEngine): DesktopPluginRuntime {
    return createPluginRuntime({
      getActiveDocument: () => undefined,
      getSelection: () => ({ objectIds: [], molecules: [] }),
      structureRecognitionEngine: engine
    });
  }

  async function reviewAndConfirmMolscribe(): Promise<void> {
    await act(async () => {
      document
        .querySelector<HTMLButtonElement>(`[data-action="install-official-plugin"][data-plugin-id="${molscribeId}"]`)!
        .click();
    });
  }

  const stepText = () => document.querySelector('[data-testid="recognition-install-step"]')?.textContent;
  const engineRow = () => document.querySelector('[data-testid="molscribe-engine-row"]');

  it("shows the Experimental badge and caveat in the MolScribe install review", async () => {
    const fake = fakeEngine();
    const runtime = runtimeWith(fake.engine);
    mount(createElement(CatalogFlow, { runtime, onInstall: vi.fn() }));

    await reviewAndConfirmMolscribe();
    const review = document.querySelector('[data-testid="plugin-package-review"]');
    expect(review?.querySelector('[data-testid="plugin-experimental-badge"]')).not.toBeNull();
    expect(review?.querySelector('[data-testid="plugin-experimental-note"]')?.textContent).toContain(
      "Experimental"
    );
  });

  it("states the engine in the review, then installs the plugin and the engine from one Install", async () => {
    const fake = fakeEngine();
    const runtime = runtimeWith(fake.engine);
    const onInstall = vi.fn();
    mount(createElement(CatalogFlow, { runtime, onInstall }));

    await reviewAndConfirmMolscribe();
    const disclosure = document.querySelector('[data-testid="plugin-package-engine-disclosure"]');
    expect(disclosure?.textContent).toContain("Also installs the local recognition engine");
    expect(disclosure?.textContent).toContain("downloads about 1.5 GB and uses about 1.5 GB once installed");
    // 3,000,000,000 bytes is 3 GB, as every other size in the flow is stated (not 2.8 "GB" of 1024³).
    expect(disclosure?.textContent).toContain("Needs about 3.0 GB free while installing. Free now: 8.0 GB.");
    expect(fake.engine.install).not.toHaveBeenCalled();

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="confirm-install-package"]')!.click();
    });
    expect(onInstall).toHaveBeenCalledOnce();
    expect(fake.engine.install).toHaveBeenCalledOnce();

    // The plugin is installed and its row carries the engine install in progress — no second click.
    expect(engineRow()).not.toBeNull();
    expect(document.querySelector('[data-testid="molscribe-engine-state"]')?.textContent).toBe(
      "Recognition engine: installing"
    );
    expect(document.querySelector('[data-action="install-recognition-engine"]')).toBeNull();
    expect(stepText()).toBe("Step 1 of 5: Checking free disk space");

    fake.progress({ phase: "downloadingUv", message: "m", bytesDone: 4e6, bytesTotal: 17e6 });
    expect(stepText()).toBe("Step 1 of 5: Downloading the installer");
    expect(document.querySelector('[data-testid="recognition-install-phase-text"]')?.textContent).toBe(
      "4 MB of 17 MB"
    );

    // uv sends no byte counts here; the step and the overall bar must not disappear.
    fake.progress({ phase: "installingPackages", message: "Installing pinned MolScribe dependencies." });
    expect(stepText()).toBe("Step 3 of 5: Installing PyTorch and MolScribe");
    expect(document.querySelector('[data-testid="recognition-install-overall"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="recognition-install-phase-text"]')?.textContent).toContain(
      "usually takes"
    );

    fake.progress({ phase: "installingPackages", message: "m", bytesDone: 300e6, bytesTotal: 1200e6, estimated: true });
    expect(document.querySelector('[data-testid="recognition-install-phase-text"]')?.textContent).toBe(
      "About 300 MB of 1,200 MB (estimated)"
    );

    await fake.succeed();
    expect(document.querySelector('[data-testid="molscribe-engine-state"]')?.textContent).toBe(
      "Recognition engine: installed (2.5 GB)"
    );
    expect(document.querySelector('[data-testid="recognition-install-progress"]')).toBeNull();
  });

  it("keeps the plugin installed and offers an Install engine button when the engine install fails", async () => {
    const fake = fakeEngine();
    const runtime = runtimeWith(fake.engine);
    mount(createElement(CatalogFlow, { runtime, onInstall: vi.fn() }));
    await reviewAndConfirmMolscribe();
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="confirm-install-package"]')!.click();
    });
    fake.progress({ phase: "downloadingModel", message: "m", bytesDone: 10e6, bytesTotal: 194_273_060 });

    await fake.fail({ code: "network", message: "Download interrupted for https://huggingface.co/…" });

    const row = document.querySelector(`li[data-plugin-id="${molscribeId}"]`)!;
    expect(row.querySelector(".plugin-manager-badge")?.textContent).toBe("Installed");
    expect(row.querySelector('[data-action="uninstall-plugin"]')).not.toBeNull();
    expect(row.querySelector('[data-testid="molscribe-engine-install-error"]')?.textContent).toBe(
      "The recognition engine could not be downloaded. Check your connection and try again."
    );
    const retry = row.querySelector<HTMLButtonElement>('[data-action="install-recognition-engine"]')!;
    expect(retry.className).toBe("plugin-manager-button");
    expect(retry.textContent).toBe("Install engine again");
    expect(retry.disabled).toBe(false);

    await act(async () => retry.click());
    expect(fake.engine.install).toHaveBeenCalledTimes(2);
    expect(stepText()).toBe("Step 1 of 5: Checking free disk space");
  });

  it("reports a cancelled engine install in plain words and keeps the plugin", async () => {
    const fake = fakeEngine();
    const runtime = runtimeWith(fake.engine);
    mount(createElement(CatalogFlow, { runtime, onInstall: vi.fn() }));
    await reviewAndConfirmMolscribe();
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="confirm-install-package"]')!.click();
    });
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="cancel-recognition-engine-install"]')!.click();
    });
    expect(fake.engine.cancelInstall).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-testid="molscribe-engine-install-error"]')?.textContent).toBe(
      "Installation was canceled."
    );
    expect(document.querySelector('[data-action="install-recognition-engine"]')?.textContent).toBe(
      "Install engine again"
    );
  });

  it("reattaches to the running install when Add or Remove Plugins is closed and reopened", async () => {
    const fake = fakeEngine();
    const runtime = runtimeWith(fake.engine);
    const molscribeInstalled = [installedEntry(molscribeManifest)];
    const open = (): void =>
      mount(createElement(WiredHarness, { runtime, installed: molscribeInstalled, onInstallPackage: async () => {} }));

    open();
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="install-recognition-engine"]')!.click();
    });
    fake.progress({ phase: "installingPackages", message: "m", bytesDone: 480e6, bytesTotal: 1200e6, estimated: true });
    // The host now reports the install in progress to anyone who asks.
    fake.setStatus({ ...notInstalled, state: "installing" });

    // Close the manager while uv is still working…
    act(() => root!.unmount());
    container!.remove();
    expect(document.querySelector('[data-testid="plugin-manager-dialog"]')).toBeNull();

    // …and open it again: the same install, still in progress, and no second Install offered.
    open();
    await act(async () => {
      await Promise.resolve();
    });
    expect(stepText()).toBe("Step 3 of 5: Installing PyTorch and MolScribe");
    expect(document.querySelector('[data-testid="recognition-install-phase-text"]')?.textContent).toBe(
      "About 480 MB of 1,200 MB (estimated)"
    );
    expect(document.querySelector('[data-action="install-recognition-engine"]')).toBeNull();
    expect(document.querySelector('[data-action="cancel-recognition-engine-install"]')).not.toBeNull();
    expect(fake.engine.install).toHaveBeenCalledOnce();

    fake.progress({ phase: "downloadingModel", message: "m", bytesDone: 100e6, bytesTotal: 194_273_060 });
    expect(stepText()).toBe("Step 4 of 5: Downloading the recognition model");
  });

  it("keeps Cancel install available for the whole install started from the row, and cancels it", async () => {
    const fake = fakeEngine();
    const runtime = runtimeWith(fake.engine);
    mount(
      createElement(WiredHarness, {
        runtime,
        installed: [installedEntry(molscribeManifest)],
        onInstallPackage: async () => {}
      })
    );
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="install-recognition-engine"]')!.click();
    });
    // The install's promise is still pending (it settles only when the whole install ends)…
    fake.progress({ phase: "installingPackages", message: "m", bytesDone: 100e6, bytesTotal: 1200e6, estimated: true });
    const cancel = document.querySelector<HTMLButtonElement>('[data-action="cancel-recognition-engine-install"]')!;
    // …and Cancel install is usable throughout.
    expect(cancel.disabled).toBe(false);

    await act(async () => cancel.click());
    expect(fake.engine.cancelInstall).toHaveBeenCalledOnce();
    expect(document.querySelector('[data-testid="molscribe-engine-install-error"]')?.textContent).toBe(
      "Installation was canceled."
    );
    const retry = document.querySelector<HTMLButtonElement>('[data-action="install-recognition-engine"]')!;
    expect(retry.textContent).toBe("Install engine again");
    expect(retry.disabled).toBe(false);

    // Starting again from "Install engine again" leaves Cancel install enabled too.
    await act(async () => retry.click());
    expect(
      document.querySelector<HTMLButtonElement>('[data-action="cancel-recognition-engine-install"]')?.disabled
    ).toBe(false);
  });

  it("keeps the keyboard on the dialog when Install engine unmounts and Cancel install takes its place", async () => {
    const fake = fakeEngine();
    const runtime = runtimeWith(fake.engine);
    mount(
      createElement(WiredHarness, {
        runtime,
        installed: [installedEntry(molscribeManifest)],
        onInstallPackage: async () => {}
      })
    );
    await act(async () => {
      await Promise.resolve();
    });

    const install = document.querySelector<HTMLButtonElement>('[data-action="install-recognition-engine"]')!;
    act(() => install.focus());
    expect(document.activeElement).toBe(install);

    await act(async () => {
      install.click();
    });
    fake.progress({ phase: "installingPackages", message: "m", bytesDone: 100e6, bytesTotal: 1200e6, estimated: true });

    // The row swaps from an Install engine button to a distinct Cancel install button: the focused
    // element is unmounted, not merely disabled.
    expect(install.isConnected).toBe(false);
    expect(document.querySelector('[data-action="cancel-recognition-engine-install"]')).not.toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.querySelector('[data-testid="plugin-manager-dialog"]')!.contains(document.activeElement)).toBe(
      true
    );
  });

  it("renders a null engine status as still checking instead of crashing", async () => {
    const runtime = createRuntime();
    // What the old cancelInstall contract stored: Tauri's null for Rust's `()`.
    const nullStatus = null as unknown as StructureRecognitionEngineStatus;
    mount(
      createElement(Harness, {
        runtime,
        onClose: vi.fn(),
        onPluginsChanged: vi.fn(),
        installedPlugins: [installedEntry(molscribeManifest)],
        recognitionEngineStatus: nullStatus,
        onInstallRecognitionEngine: vi.fn(async () => true),
        onUninstallRecognitionEngine: vi.fn(async () => undefined)
      })
    );
    expect(document.querySelector('[data-testid="molscribe-engine-state"]')?.textContent).toBe(
      "Recognition engine: checking…"
    );
    expect(document.querySelector('[data-action="install-recognition-engine"]')).toBeNull();
  });
});

describe("PluginManagerDialog releases a held package review", () => {
  const hasTransfer = typeof (ArrayBuffer.prototype as { transfer?: unknown }).transfer === "function";

  /** A reviewed package whose files are real buffers, so "released" can be seen as byteLength 0. */
  function heldPackage(packageManifest: PluginManifest = installedManifest): PickedPluginPackage {
    const picked = pickedPackage(packageManifest);
    return {
      ...picked,
      inspection: {
        ...picked.inspection,
        entries: [
          { path: "manifest.json", bytes: new Uint8Array(2048).fill(1) },
          { path: "entry.js", bytes: new Uint8Array(4096).fill(2) }
        ]
      }
    };
  }
  const heldBytes = (inspection: PluginPackageInspection): number =>
    inspection.entries.reduce((total, entry) => total + entry.bytes.byteLength, 0);

  function mountPicker(options: {
    pick: () => Promise<PickedPluginPackage | undefined>;
    install?: (inspection: PluginPackageInspection) => Promise<void>;
    extra?: Record<string, unknown>;
  }): DesktopPluginRuntime {
    const runtime = createRuntime();
    applyEnabledPlugins(runtime, new Set(), descriptors);
    mount(
      createElement(Harness, {
        runtime,
        onClose: vi.fn(),
        onPluginsChanged: vi.fn(),
        onPickPackage: options.pick,
        onInstallPackage: options.install ?? (async () => {}),
        ...options.extra
      })
    );
    return runtime;
  }

  const click = async (selector: string): Promise<void> => {
    await act(async () => {
      document.querySelector<HTMLButtonElement>(selector)!.click();
    });
  };
  const unmountDialog = (): void => act(() => root!.render(null));

  it.skipIf(!hasTransfer)("empties the package on Cancel", async () => {
    const held = heldPackage();
    mountPicker({ pick: async () => held });
    await click('[data-action="add-plugin-package"]');
    expect(heldBytes(held.inspection)).toBe(6144);
    await click('[data-action="cancel-install-package"]');
    expect(heldBytes(held.inspection)).toBe(0);
    expect(document.querySelector('[data-testid="plugin-package-review"]')).toBeNull();
  });

  it.skipIf(!hasTransfer)("empties the package after an install, even if the installer did not", async () => {
    const held = heldPackage();
    const install = vi.fn(async (inspection: PluginPackageInspection) => {
      // Still whole while the install is using it.
      expect(heldBytes(inspection)).toBe(6144);
    });
    mountPicker({ pick: async () => held, install });
    await click('[data-action="add-plugin-package"]');
    await click('[data-action="confirm-install-package"]');
    expect(install).toHaveBeenCalledOnce();
    expect(heldBytes(held.inspection)).toBe(0);
    expect(document.querySelector('[data-testid="plugin-package-review"]')).toBeNull();
  });

  it.skipIf(!hasTransfer)("empties the package and drops the review when the install fails or is refused", async () => {
    const held = heldPackage();
    mountPicker({
      pick: async () => held,
      install: async () => {
        throw new PluginInstallError(PluginInstallErrorCodes.DuplicateId, "already installed");
      }
    });
    await click('[data-action="add-plugin-package"]');
    await click('[data-action="confirm-install-package"]');
    expect(heldBytes(held.inspection)).toBe(0);
    expect(document.querySelector('[data-testid="plugin-package-review"]')).toBeNull();
    expect(document.body.textContent).toContain("already installed");
  });

  it.skipIf(!hasTransfer)("empties the package when the dialog closes while it is under review", async () => {
    const held = heldPackage();
    mountPicker({ pick: async () => held });
    await click('[data-action="add-plugin-package"]');
    expect(heldBytes(held.inspection)).toBe(6144);
    unmountDialog();
    expect(heldBytes(held.inspection)).toBe(0);
  });

  it.skipIf(!hasTransfer)("leaves the package whole while an install is using it, even if the dialog closes", async () => {
    const held = heldPackage();
    const finish = deferred<void>();
    mountPicker({ pick: async () => held, install: () => finish.promise });
    await click('[data-action="add-plugin-package"]');
    await click('[data-action="confirm-install-package"]');
    unmountDialog();
    expect(heldBytes(held.inspection)).toBe(6144);
    await act(async () => {
      finish.resolve();
      await finish.promise;
    });
    expect(heldBytes(held.inspection)).toBe(0);
  });

  it.skipIf(!hasTransfer)("empties a package that arrives after the dialog closed", async () => {
    const held = heldPackage();
    const picking = deferred<PickedPluginPackage | undefined>();
    mountPicker({ pick: () => picking.promise });
    await click('[data-action="add-plugin-package"]');
    unmountDialog();
    await act(async () => {
      picking.resolve(held);
      await picking.promise;
    });
    expect(heldBytes(held.inspection)).toBe(0);
  });

  it.skipIf(!hasTransfer)("empties a prepared update on Cancel, and when the installed catalog changes under it", async () => {
    const entry = installedEntry();
    const offer = updateOffer();
    const runtime = createRuntime();
    applyEnabledPlugins(runtime, new Set(), [
      ...descriptors,
      { manifest: entry.manifest, options: entry.descriptor!.options }
    ]);
    const prepared = (): PreparedPluginUpdate => {
      const held = heldPackage({ ...installedManifest, version: "2.1.0" });
      return { offer, inspection: held.inspection, sourcePath: offer.packageUrl, checksumVerified: true };
    };
    const first = prepared();
    const second = prepared();
    const queue = [first, second];
    const renderDialog = (installedPlugins: readonly InstalledPluginCatalogEntry[]) =>
      createElement(Harness, {
        runtime,
        onClose: vi.fn(),
        onPluginsChanged: vi.fn(),
        installedPlugins,
        onUninstallPlugin: vi.fn(async () => {}),
        onCheckPluginUpdates: vi.fn(async (): Promise<readonly PluginUpdateCheckResult[]> => [
          { status: "available", pluginId: installedPluginId, installedVersion: installedManifest.version,
            latestVersion: offer.version, offer }
        ]),
        onPreparePluginUpdate: vi.fn(async () => queue.shift()!),
        onUpdatePlugin: vi.fn(async () => {})
      });
    mount(renderDialog([entry]));
    await click('[data-action="check-plugin-updates"]');
    await click(`[data-action="review-plugin-update"][data-plugin-id="${installedPluginId}"]`);
    expect(heldBytes(first.inspection)).toBe(6144);
    await click('[data-action="cancel-plugin-update"]');
    expect(heldBytes(first.inspection)).toBe(0);

    await click(`[data-action="review-plugin-update"][data-plugin-id="${installedPluginId}"]`);
    expect(heldBytes(second.inspection)).toBe(6144);
    act(() => root!.render(renderDialog([])));
    expect(heldBytes(second.inspection)).toBe(0);
  });

  it("still installs and cancels where ArrayBuffer.prototype.transfer is missing", async () => {
    const original = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, "transfer");
    Object.defineProperty(ArrayBuffer.prototype, "transfer", { value: undefined, configurable: true, writable: true });
    try {
      const held = heldPackage();
      const install = vi.fn(async () => {});
      mountPicker({ pick: async () => held, install });
      await click('[data-action="add-plugin-package"]');
      await click('[data-action="cancel-install-package"]');
      expect(heldBytes(held.inspection)).toBe(6144);
      expect(document.querySelector('[data-testid="plugin-package-review"]')).toBeNull();
      await click('[data-action="add-plugin-package"]');
      await click('[data-action="confirm-install-package"]');
      expect(install).toHaveBeenCalledOnce();
      expect(document.querySelector('[data-testid="plugin-package-review"]')).toBeNull();
    } finally {
      if (original) Object.defineProperty(ArrayBuffer.prototype, "transfer", original);
      else delete (ArrayBuffer.prototype as { transfer?: unknown }).transfer;
    }
  });
});
