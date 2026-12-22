import type { PluginHostOptions } from "@chemdraft/plugin-host";
import { nameToStructureForPlugin } from "./pluginChemistry";
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { boundedHandoffText } from "@chemdraft/plugin-api";
import type {
  AppliedPatchReceipt,
  PluginImageSource,
  PluginManifest,
  PluginSelectionSnapshot,
  PluginStorage
} from "@chemdraft/plugin-api";
import type { CommandRegistry, PluginPatchApplicationRequest } from "@chemdraft/plugin-host";
import type { RegisteredCanvasOverlay } from "./types";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";

import type { PluginAppMenuItem } from "../appMenu";
import { safeLocalStorage } from "../appUpdates";
import { loadAutomaticPluginUpdates, listenForPluginUpdateSettings } from "../pluginUpdateSettings";
import {
  createPluginUpdateChecker, hasOfficialInstalledPlugin, installedPluginCatalogKey,
  schedulePluginUpdateAutoCheck, type CachedPluginUpdateResults, type TimedPluginUpdateCheckResult
} from "./pluginUpdateAutoCheck";
import { appHandoffFeedbackMessages, appHandoffSentMolfile, createPluginRuntime, type AppHandoffMenuFeedback, type DesktopPluginRuntime, type DesktopPluginRuntimeOptions, type ProposalDocumentTab } from "./createPluginRuntime";
import {
  PluginInstallError,
  PluginInstallErrorCodes,
  isCommittedUninstallError,
  isUnloadableInstalledPlugin,
  installPluginPackage,
  loadInstalledPlugins,
  uninstallPlugin,
  updateInstalledPluginPackage,
  type InstalledPluginCatalogEntry,
  type InstalledPluginListEntry,
  type PluginPackageInspection
} from "./installPluginPackage";
import { pickPluginPackage, type FlushSessionBeforeLargePackage, type PickedPluginPackage } from "./pickPluginPackage";
import { buildPluginMenuItems } from "./pluginMenuModel";
import { buildOfficialPluginMenuItems } from "./officialPluginMenus";
import { loadDisabledPluginIds, saveDisabledPluginIds } from "./pluginPreferences";
import { runInstalledPluginSetup } from "./pluginSetup";
import { createTauriPluginStagingFs, isTauriHost, type PluginStagingFs } from "./pluginStagingFs";
import {
  checkForPluginUpdates,
  installedPackageProvenance,
  prepareOfficialPluginInstall,
  preparePluginUpdate,
  type PreparedOfficialPluginInstall,
  type PluginUpdateCheckResult,
  type PluginUpdateOffer,
  type PreparedPluginUpdate
} from "./pluginUpdates";
import { readInstalledPluginCatalog } from "./installedPluginStore";
import { registerBundledPlugins, type BundledPluginDescriptor } from "./registerBundledPlugins";
import type { OpenPluginPanel, PluginDiagnostic } from "./types";
import type { OpenPluginTextPrompt } from "./PluginPromptTextController";
import type { OpenPluginImageRequest } from "./PluginImageRequestController";
import type {
  OpenStructureRecognitionInstall,
  StructureRecognitionController,
  StructureRecognitionInstallRun
} from "./StructureRecognitionController";
import type { StructureRecognitionEngineStatus } from "./structureRecognitionEngine";
import { recognitionInstallProgressStore } from "./structureRecognitionInstallProgress";
import { mountStructureNamingHost } from "./StructureNamingInstallDialog";
import { presentExternalToolInstall } from "../externalTools/presentExternalToolInstall";
import type { DialogCoordinator } from "../dialogs/DialogCoordinator";
import type { ListenForAppHandoff } from "../appHandoff/nativeMenu";
import { appHandoffCommandStatus, attributedHandoffText } from "../appHandoff/transport";

/**
 * Extract a user-facing message from a resolved plugin-command value that is a `{ ok: false }`
 * PluginCommandResult (ADR-0010). Returns undefined for success/void results.
 */
export function pluginCommandFailure(result: unknown): string | undefined {
  if (result !== null && typeof result === "object" && "ok" in result && (result as { ok: unknown }).ok === false) {
    const error = (result as { error?: { message?: string; code?: string } }).error;
    return error?.message ?? error?.code ?? "unknown error";
  }
  return undefined;
}

export interface PluginRuntimeProviders {
  listenForAppHandoff?: ListenForAppHandoff;
  assistantMcpEngine?: import("../assistant/assistantMcpEngine").AssistantMcpEngine;
  appHandoffProvenance?: PluginHostOptions["appHandoffProvenance"];
  getActiveDocument: () => ChemDraftDocument | undefined;
  /** Identifies the working document for a plugin's `documents.applyPatch` (see
   *  `DesktopPluginRuntimeOptions.getActiveDocumentKey`). Without one, two documents created by
   *  File > New in one session are indistinguishable to the write-binding check. */
  getActiveDocumentKey?: () => string | undefined;
  /** See `DesktopPluginRuntimeOptions.atomLabelEditBlocksWrite`. */
  atomLabelEditBlocksWrite?: () => boolean;
  onWriteRefused?: (message: string) => void;
  captureRequestDocument?: PluginHostOptions["captureRequestDocument"];
  openRequestHistory?: PluginHostOptions["openRequestHistory"];
  requestPageSpace?: PluginHostOptions["requestPageSpace"];
  getActiveDocumentTab?: () => Pick<ProposalDocumentTab, "id">;
  getDocumentForTab?: DesktopPluginRuntimeOptions["getDocumentForTab"];
  /** MainWindow's native dialog authority, when this is a desktop document window. */
  getDialogCoordinator?: () => DialogCoordinator | undefined;
  getDocumentTabTitle?: (tabId: string) => string | undefined;
  /** `warnings`: the asking invocation's collector, or undefined for a read that should stay silent. */
  getSelection: (warnings?: string[]) => PluginSelectionSnapshot;
  captureSelection?: DesktopPluginRuntimeOptions["captureSelection"];
  /** The app's stable CommandRegistry: plugin commands register into the SAME registry core commands
   *  use (commands/coreCommandRegistrar), so one dispatch serves both. Must be referentially stable
   *  for the component's lifetime — the runtime is created exactly once from the first render. */
  commandRegistry?: CommandRegistry;
  /** Storage backend factory (the desktop passes the disk-backed one); defaults to in-memory. */
  createStorage?: (pluginId: string) => PluginStorage;
  /** Names the source of a successful name conversion in the document status line. */
  onNameResolutionStatus?: (text: string | undefined) => void;
  onPluginUpdateStatus?: (text: string) => void;
  /** Writes the open-document session strictly (rejects on failure). Called before a package of 100 MiB
   *  or more is read from disk or downloaded, because a large install can exhaust the webview's memory.
   *  When it rejects the install is refused and nothing is read, downloaded or staged. Absent: no write. */
  flushSessionBeforeLargePackage?: FlushSessionBeforeLargePackage;
  /** Native relay results and menu refusals use the document window status line. */
  onAppHandoffStatus?: DesktopPluginRuntimeOptions["onAppHandoffStatus"];
  /** Fired whenever the proposed-patch queue changes (new, accepted, rejected). */
  onProposedPatchesChanged?: () => void;
  /** Commits a command-scoped `document.write` patch through the desktop document/history path. */
  applyDocumentPatch?: (
    request: PluginPatchApplicationRequest
  ) => AppliedPatchReceipt | Promise<AppliedPatchReceipt>;
}

export interface PluginRuntimeView {
  runtime: DesktopPluginRuntime;
  bundledPlugins: readonly BundledPluginDescriptor[];
  /** Plugins installed from a package (M36), including records that could not load (each with its
   *  `loadError`, never registered). Empty until the startup reload resolves, and always empty where
   *  installing is unsupported (no Tauri host). */
  installedPlugins: readonly InstalledPluginListEntry[];
  /** True once the desktop's on-disk install catalog has finished its startup reload. Non-Tauri builds
   *  have no on-disk catalog and are ready immediately. */
  installedPluginCatalogReady: boolean;
  /** Show the native picker and describe the chosen package; `undefined` when this build cannot install. */
  pickPackage: (() => Promise<PickedPluginPackage | undefined>) | undefined;
  installPackage: ((inspection: PluginPackageInspection) => Promise<void>) | undefined;
  prepareOfficialPluginInstall: ((pluginId: string) => Promise<PreparedOfficialPluginInstall>) | undefined;
  uninstallInstalledPlugin: ((pluginId: string) => Promise<void>) | undefined;
  cachedPluginUpdateResults: readonly TimedPluginUpdateCheckResult[];
  checkInstalledPluginUpdates: (() => Promise<readonly PluginUpdateCheckResult[]>) | undefined;
  prepareInstalledPluginUpdate: ((offer: PluginUpdateOffer) => Promise<PreparedPluginUpdate>) | undefined;
  updateInstalledPlugin: ((prepared: PreparedPluginUpdate) => Promise<void>) | undefined;
  plugins: readonly PluginManifest[];
  pluginMenuItems: readonly PluginAppMenuItem[];
  canvasOverlays: readonly RegisteredCanvasOverlay[];
  openPanel: OpenPluginPanel | undefined;
  /** Desktop-native report windows: per plugin+panel id, several may float at once. */
  detachedPanels: readonly OpenPluginPanel[];
  openTextPrompt: OpenPluginTextPrompt | undefined;
  openImageRequest: OpenPluginImageRequest | undefined;
  openRecognitionInstall: OpenStructureRecognitionInstall | undefined;
  recognitionEngineStatus: StructureRecognitionEngineStatus | undefined;
  /** The running engine install, or the last one that stopped without installing. */
  recognitionEngineInstall: StructureRecognitionInstallRun | undefined;
  diagnostics: readonly PluginDiagnostic[];
  isPluginCommand: (commandId: string) => boolean;
  /** `selectionWarnings` collects the selection warnings of this invocation alone. */
  invokePluginCommand: DesktopPluginRuntime["invokeCommand"];
  closePanel: () => void;
  submitTextPrompt: (id: number, value: string) => void;
  cancelTextPrompt: (id: number) => void;
  acquireImage: (id: number, source: PluginImageSource) => void;
  openImagePermissionSettings: (id: number) => void;
  refreshImagePermission: (id: number) => void;
  relaunchForImagePermission: (id: number) => void;
  cancelImageRequest: (id: number) => void;
  installRecognitionEngine: (id: number) => void;
  cancelRecognitionEngineInstall: (id: number) => void;
  declineRecognitionEngineInstall: (id: number) => void;
  refreshRecognitionEngineStatus: () => Promise<void>;
  /** Installs the engine in place, with progress in the plugin manager (no separate dialog). */
  startRecognitionEngineInstall: () => Promise<boolean>;
  cancelRunningRecognitionEngineInstall: () => Promise<void>;
  uninstallRecognitionEngine: () => Promise<void>;
  /** Cancel on the recognition progress indicator, which reads `runtime.recognition` itself. */
  cancelRecognition: (id: number) => void;
}

/**
 * Owns the one persistent {@link DesktopPluginRuntime} for the desktop. The host is created (and its
 * bundled plugins registered) exactly once via a lazy ref; document/selection reach it through the
 * provider callbacks, so it is never rebuilt when the document, selection, page, viewport, or undo
 * history changes. React re-renders on host/panel changes via a subscription.
 */
export function usePluginRuntime(providers: PluginRuntimeProviders): PluginRuntimeView {
  const providersRef = useRef(providers);
  providersRef.current = providers;
  const stagingFs = useMemo<PluginStagingFs | undefined>(
    () => (isTauriHost() ? createTauriPluginStagingFs() : undefined),
    []
  );

  const ownerRef = useRef<{
    runtime: DesktopPluginRuntime;
    bundledPlugins: readonly BundledPluginDescriptor[];
  } | null>(null);
  if (ownerRef.current === null) {
    const runtime = createPluginRuntime({
      convertNameToStructure: async request => {
        const result = await nameToStructureForPlugin(request);
        if (result.available && result.parsed) {
          const match = result.matchedName ?? result.matchedCas;
          providersRef.current.onNameResolutionStatus?.(`Name to Structure: ${result.source === "dictionary" ? `Wikidata dictionary (${match})` : result.engine.id === "chemdraft-templates" ? "built-in template" : "OPSIN"}.`);
        } else providersRef.current.onNameResolutionStatus?.(`Name to Structure failed: ${result.reason}`);
        return result;
      },
      getActiveDocument: () => providersRef.current.getActiveDocument(),
      getActiveDocumentKey: providers.getActiveDocumentKey
        ? () => providersRef.current.getActiveDocumentKey?.()
        : undefined,
      getActiveDocumentTab: providers.getActiveDocumentTab
        ? () => providersRef.current.getActiveDocumentTab!()
        : undefined,
      atomLabelEditBlocksWrite: () => providersRef.current.atomLabelEditBlocksWrite?.() ?? false,
      onWriteRefused: message => providersRef.current.onWriteRefused?.(message),
      captureRequestDocument: providers.captureRequestDocument && (() => providersRef.current.captureRequestDocument?.()),
      openRequestHistory: providers.openRequestHistory && ((document, label) => providersRef.current.openRequestHistory!(document, label)),
      requestPageSpace: providers.requestPageSpace && {
        plan: (...args) => providersRef.current.requestPageSpace!.plan(...args),
        confirm: (signal, documentKey) => providersRef.current.requestPageSpace!.confirm(signal, documentKey)
      },
      getDocumentTabTitle: (tabId) => providersRef.current.getDocumentTabTitle?.(tabId),
      getDocumentForTab: (tabId) => providersRef.current.getDocumentForTab?.(tabId),
      getSelection: (warnings) => providersRef.current.getSelection(warnings),
      captureSelection: providers.captureSelection && (document => providersRef.current.captureSelection!(document)),
      // Read once at creation: the registry (and the other integration options) must be stable —
      // MainWindow creates the registry in a one-time memo, matching the runtime's lifetime.
      commandRegistry: providers.commandRegistry,
      createStorage: providers.createStorage,
      onProposedPatchesChanged: () => providersRef.current.onProposedPatchesChanged?.(),
      applyDocumentPatch: (request) => {
        const apply = providersRef.current.applyDocumentPatch;
        if (!apply) {
          throw new Error("This desktop provides no direct plugin document-write path.");
        }
        return apply(request);
      },
      defaultPanelSurface: isTauriHost() ? "window" : "inApp",
      assistantMcpEngine: providers.assistantMcpEngine,
      appHandoffProvenance: providers.appHandoffProvenance,
      readAppHandoffRecord: stagingFs ? async (pluginId, version) => {
        const catalog = await readInstalledPluginCatalog(stagingFs);
        if (catalog.status !== "loaded") return undefined;
        const matches = catalog.records.filter(record => record.id === pluginId);
        return matches.length === 1 && matches[0].version === version ? matches[0] : undefined;
      } : undefined,
      onAppHandoffStatus: (...args) => providersRef.current.onAppHandoffStatus?.(...args)
    });
    const bundledPlugins = registerBundledPlugins(runtime);
    ownerRef.current = { runtime, bundledPlugins };
  }
  const { runtime, bundledPlugins } = ownerRef.current;

  const [version, bumpVersion] = useReducer((value: number) => value + 1, 0);
  const { listenForAppHandoff } = providers;
  useEffect(() => {
    if (!listenForAppHandoff) return;
    let active = true;
    const unlisten = listenForAppHandoff(invocation => {
      const warnings: string[] = [];
      const feedback: AppHandoffMenuFeedback = { pending: 0, problems: new Map() };
      const name = runtime.host.getPlugin(invocation.pluginId)?.manifest.name ?? invocation.pluginId;
      const report = (result: unknown, failure?: unknown) => {
        if (!active) return;
        const messages = appHandoffFeedbackMessages(feedback);
        if (feedback.pending) messages.push("The plugin command ended before app handoff completed.");
        const detail = failure !== undefined
          ? attributedHandoffText(failure, name) ?? attributedHandoffText("Command failed.", name)
          : feedback.confirmed || (!feedback.pending && !feedback.problems.size)
            ? appHandoffCommandStatus(result, name) : undefined;
        if (detail) messages.push(detail);
        // Selection warnings describe the snapshot's molfile; a handoff that sent another format
        // (a CIF or XYZ built by the 3D route) did not lose anything to the molfile writer.
        const selection = appHandoffSentMolfile(feedback) && boundedHandoffText(Array.from(new Set(warnings)).join(" "));
        if (selection) messages.push(`Selection warning: ${selection}`);
        const text = messages.join("\n");
        if (text) providersRef.current.onAppHandoffStatus?.(text, feedback);
      };
      return runtime.invokeAppHandoffMenuCommand(invocation, warnings, feedback).then(
        result => report(result, pluginCommandFailure(result)),
        (error: unknown) => report(undefined, error instanceof Error ? error.message :
          typeof error === "string" ? error : "Command failed.")
      );
    });
    return () => {
      active = false;
      unlisten();
    };
  }, [runtime, listenForAppHandoff]);
  useEffect(() => mountStructureNamingHost(runtime.naming, {
    coordinator: () => providersRef.current.getDialogCoordinator?.(),
    documentTabId: () => providersRef.current.getActiveDocumentTab?.().id
  }), [runtime]);
  useEffect(() => presentExternalToolInstall(runtime.externalTools, {
    coordinator: () => providersRef.current.getDialogCoordinator?.(),
    documentTabId: () => providersRef.current.getActiveDocumentTab?.().id
  }), [runtime]);
  useEffect(() => {
    const unsubscribeHost = runtime.host.subscribe(bumpVersion);
    const unsubscribeRuntime = runtime.onDidChange(bumpVersion);
    const unsubscribePanels = runtime.panels.subscribe(bumpVersion);
    const unsubscribePrompts = runtime.prompts.subscribe(bumpVersion);
    const unsubscribeImages = runtime.images.subscribe(bumpVersion);
    // No engine status call at startup (§15): the plugin manager and the recognition command each
    // ask when they need it.
    //
    // Install progress arrives several times a second for the whole install. It reaches the progress
    // display through its own store; here only a change the rest of the UI shows (a dialog opening,
    // an install starting or stopping, a new engine state) bumps the shared version — otherwise every
    // event re-rendered MainWindow and rebuilt the native menu bar.
    let recognitionKey = recognitionViewKey(runtime.recognition);
    const unsubscribeRecognition = runtime.recognition.subscribe(() => {
      const next = recognitionViewKey(runtime.recognition);
      if (next === recognitionKey) return;
      recognitionKey = next;
      bumpVersion();
    });
    const disconnectProgress = recognitionInstallProgressStore.connect(runtime.recognition);
    // MainWindow renders the install dialog from this hook's `openRecognitionInstall`. Recognition
    // progress never passes through here: the indicator subscribes to the controller's activity
    // itself, so a reading does not re-render MainWindow.
    const detachInstallPresenter = runtime.recognition.attachInstallPresenter();
    return () => {
      detachInstallPresenter();
      unsubscribeHost();
      unsubscribeRuntime();
      unsubscribePanels();
      unsubscribePrompts();
      unsubscribeImages();
      unsubscribeRecognition();
      disconnectProgress();
    };
  }, [runtime]);

  // Installed plugins (M36). Staging is only reachable inside the Tauri webview, so a non-Tauri host
  // (the browser build, tests) simply has no staging filesystem and no install actions — which is what
  // leaves the manager's package control honestly disabled rather than failing when pressed.
  const [installedPlugins, setInstalledPlugins] = useState<readonly InstalledPluginListEntry[]>([]);
  /** The installs that loaded. Update checks and updates only ever see these: an unloadable record has
   *  no descriptor to replace, and before it was listed at all it was never offered an update. */
  const loadedPlugins = useStableValue(
    installedPlugins.filter((entry): entry is InstalledPluginCatalogEntry => !isUnloadableInstalledPlugin(entry)),
    sameElements
  );
  const [installedPluginCatalogReady, setInstalledPluginCatalogReady] = useState(stagingFs === undefined);
  /** Which effect invocation currently owns the installed-plugin registrations in the shared host.
   *  The host and runtime are created once and outlive every invocation, so under StrictMode two
   *  invocations register the *same ids* into the *same* host. Ownership is tracked explicitly
   *  because the registered plugin cannot be compared by identity (the host re-parses the manifest). */
  const installOwnerGenerationRef = useRef(0);

  useEffect(() => {
    if (!stagingFs) {
      return;
    }
    const generation = ++installOwnerGenerationRef.current;
    let cancelled = false;
    const abortController = new AbortController();
    let loaded: readonly InstalledPluginCatalogEntry[] = [];
    void (async () => {
      try {
        // Installs are reloaded asynchronously *after* the bundled plugins are already registered, so a
        // slow or broken install can never delay or block app startup.
        const { installed, failures, catalogFailure } = await loadInstalledPlugins({
          runtime,
          fs: stagingFs,
          disabledIds: loadDisabledPluginIds(),
          replacements: bundledPlugins,
          signal: abortController.signal
        });
        loaded = installed;
        if (cancelled) {
          // Unregister by id ONLY while this invocation is still the owner. A later invocation
          // (StrictMode's second mount) registers the same ids into the same host, so an id match
          // alone would tear down *its* live registration and leave the plugin silently missing.
          // The worker this invocation started is always ours, so it is always deactivated.
          const superseded = installOwnerGenerationRef.current !== generation;
          for (const entry of installed) {
            if (!superseded && runtime.host.getPlugin(entry.record.id)) {
              runtime.unregisterPlugin(entry.record.id);
            }
            entry.descriptor?.deactivate?.();
          }
          return;
        }
        if (catalogFailure) {
          // The list itself could not be read, so plugins it names may be missing from the manager.
          // Say so, like any other install that did not load; nothing was written to the list.
          runtime.panels.reportDiagnostic("installed-plugin-catalog-unreadable", catalogFailure.message);
        }
        for (const failure of failures) {
          runtime.panels.reportDiagnostic(
            "installed-plugin-load-failed",
            `Installed plugin "${failure.record.id}" could not be loaded: ${failure.message}`
          );
        }
        // Records that failed to load stay listed, with their reason, so the manager can uninstall them.
        // Nothing of theirs was registered: the loader only registers after a passing handshake.
        // (A record refused for an unavailable permission is already in `installed`.)
        const listedIds = new Set(installed.map((entry) => entry.record.id));
        setInstalledPlugins([
          ...installed,
          ...failures
            .filter((failure) => !listedIds.has(failure.record.id))
            .map((failure): InstalledPluginListEntry => ({
              record: failure.record,
              manifest: failure.manifest,
              descriptor: undefined,
              loadError: failure.reason ?? failure.message
            }))
        ]);
      } catch (cause: unknown) {
        if (cancelled) return;
        runtime.panels.reportDiagnostic(
          "installed-plugin-catalog-load-failed",
          `The installed-plugin catalog could not be loaded: ${
            cause instanceof Error ? cause.message : String(cause)
          }`
        );
        setInstalledPlugins([]);
      } finally {
        if (!cancelled) {
          setInstalledPluginCatalogReady(true);
        }
      }
    })();
    return () => {
      cancelled = true;
      abortController.abort();
      // Workers that completed startup before the cancellation are owned by this effect. Tear them
      // down so StrictMode cleanup or a real unmount cannot leave an orphan plugin running.
      for (const entry of loaded) {
        entry.descriptor?.deactivate?.();
      }
    };
  }, [bundledPlugins, runtime, stagingFs]);

  const pickPackage = useCallback(() => pickPluginPackage({
    flushSessionBeforeLargePackage: providersRef.current.flushSessionBeforeLargePackage
  }), []);

  const installPackage = useCallback(
    async (inspection: PluginPackageInspection): Promise<void> => {
      if (!stagingFs) return;
      let installed;
      try {
        installed = await installPluginPackage({
          runtime,
          fs: stagingFs,
          inspection,
          provenance: installedPackageProvenance(inspection),
          replaces: bundledPlugins.find((candidate) => candidate.manifest.id === inspection.manifest.id)
        });
      } catch (error) {
        const unloadable = installedPlugins.find(
          (entry) => entry.record.id === inspection.manifest.id && isUnloadableInstalledPlugin(entry)
        );
        if (error instanceof PluginInstallError && error.code === PluginInstallErrorCodes.DuplicateId && unloadable) {
          throw new PluginInstallError(
            PluginInstallErrorCodes.DuplicateId,
            `"${unloadable.record.id}" is already installed (version ${unloadable.record.version}) but could ` +
              "not load. Uninstall it in Plugin Manager, then install this package."
          );
        }
        throw error;
      }
      const { record, descriptor } = installed;
      // A fresh install (from the catalog or a package) is the user asking for this plugin, so it must
      // not inherit a disabled preference left by something that once had its id — the removed bundled
      // MolScribe canary shared org.chemdraft.ocsr.molscribe with the catalog plugin, and a user who had
      // disabled the canary got the new plugin back disabled after restart. Uninstall already clears it.
      // An update is different: that plugin is installed and its toggle is on screen, so its disabled
      // state is the user's current choice and `updateInstalledPlugin` preserves it.
      const disabled = loadDisabledPluginIds();
      if (disabled.delete(record.id)) {
        saveDisabledPluginIds(disabled);
      }
      setInstalledPlugins((current) => [
        ...current.filter((entry) => entry.record.id !== record.id),
        { record, manifest: descriptor.manifest, descriptor }
      ]);
      void runInstalledPluginSetup(runtime, descriptor);
    },
    [bundledPlugins, installedPlugins, runtime, stagingFs]
  );

  const uninstallInstalledPlugin = useCallback(
    async (pluginId: string): Promise<void> => {
      if (!stagingFs) return;
      const entry = installedPlugins.find((candidate) => candidate.record.id === pluginId);
      // A record that could not load never registered, so it never took its id from a bundled plugin: a
      // bundled copy with the same id is still the live plugin, and owns the id's disabled preference.
      const neverRegistered = entry !== undefined && isUnloadableInstalledPlugin(entry);
      const bundled = bundledPlugins.find((candidate) => candidate.manifest.id === pluginId);
      let cleanupError: PluginInstallError | undefined;
      try {
        await uninstallPlugin({
          runtime,
          fs: stagingFs,
          pluginId,
          record: entry?.record,
          descriptor: entry?.descriptor,
          // If this install had taken its id from a bundled plugin, give it back.
          restores: neverRegistered ? undefined : bundled,
          bundledPlugins,
          disabledIds: loadDisabledPluginIds(),
          neverRegistered
        });
      } catch (error) {
        if (!isCommittedUninstallError(error)) {
          throw error;
        }
        // The runtime and disk catalog are already uninstalled; finish the UI cleanup as well.
        cleanupError = error;
      }
      // A plugin can be uninstalled while disabled; clear its preference too, so a later reinstall does
      // not silently arrive already-disabled from a stale id.
      const disabled = loadDisabledPluginIds();
      if (!(neverRegistered && bundled) && disabled.delete(pluginId)) {
        saveDisabledPluginIds(disabled);
      }
      setInstalledPlugins((current) => current.filter((candidate) => candidate.record.id !== pluginId));
      if (cleanupError) throw cleanupError;
    },
    [bundledPlugins, installedPlugins, runtime, stagingFs]
  );

  const [updateCache, setUpdateCache] = useState<CachedPluginUpdateResults>();
  const [automaticUpdates, setAutomaticUpdates] = useState(loadAutomaticPluginUpdates);
  const updateCheckerRef = useRef<ReturnType<typeof createPluginUpdateChecker> | null>(null);
  if (!updateCheckerRef.current) {
    updateCheckerRef.current = createPluginUpdateChecker({
      check: checkForPluginUpdates,
      storage: safeLocalStorage(),
      onResults: setUpdateCache,
      setStatus: text => providersRef.current.onPluginUpdateStatus?.(text)
    });
  }
  const updateChecker = updateCheckerRef.current;
  useEffect(() => {
    if (installedPluginCatalogReady) updateChecker.restore(loadedPlugins);
  }, [installedPluginCatalogReady, loadedPlugins, updateChecker]);
  const automaticUpdateContextRef = useRef({ automaticUpdates, installedPluginCatalogReady, loadedPlugins, stagingFs });
  automaticUpdateContextRef.current = { automaticUpdates, installedPluginCatalogReady, loadedPlugins, stagingFs };
  useEffect(() => {
    let stopped = false;
    let unlisten: (() => void) | undefined;
    void listenForPluginUpdateSettings(enabled => {
      if (!stopped) setAutomaticUpdates(enabled);
    }).then(stop => {
      if (stopped) stop();
      else unlisten = stop;
    }).catch(error => console.warn("Could not listen for plugin update preferences:", error));
    return () => { stopped = true; unlisten?.(); };
  }, []);

  useEffect(() => {
    if (!isTauriHost() || !stagingFs || !installedPluginCatalogReady || !automaticUpdates ||
        !hasOfficialInstalledPlugin(loadedPlugins)) return;
    return schedulePluginUpdateAutoCheck(() => updateChecker.automatic({
      isDesktop: isTauriHost(),
      // Read again at the request boundary, including when the preference event is still in transit.
      enabled: automaticUpdates && loadAutomaticPluginUpdates(),
      catalogReady: installedPluginCatalogReady,
      installed: loadedPlugins
    }, () => {
      const current = automaticUpdateContextRef.current;
      return isTauriHost() && !!current.stagingFs && current.automaticUpdates && loadAutomaticPluginUpdates() &&
        current.installedPluginCatalogReady &&
        installedPluginCatalogKey(current.loadedPlugins) === installedPluginCatalogKey(loadedPlugins);
    }), () => updateChecker.nextAutomaticCheckDelay(loadedPlugins));
  }, [automaticUpdates, installedPluginCatalogReady, loadedPlugins, stagingFs, updateChecker]);

  const cachedPluginUpdateResults = useMemo(() =>
    updateCache?.catalogKey === installedPluginCatalogKey(loadedPlugins)
      ? updateCache.results.map(result => ({ ...result, checkedAt: updateCache.checkedAt })) : [],
    [loadedPlugins, updateCache]);
  const checkInstalledPluginUpdates = useCallback(
    (): Promise<readonly PluginUpdateCheckResult[]> => updateChecker.check(loadedPlugins),
    [loadedPlugins, updateChecker]
  );

  const prepareInstalledPluginUpdate = useCallback(
    (offer: PluginUpdateOffer): Promise<PreparedPluginUpdate> => preparePluginUpdate(offer, {
      flushSessionBeforeLargePackage: providersRef.current.flushSessionBeforeLargePackage
    }),
    []
  );

  const prepareCatalogPluginInstall = useCallback(
    (pluginId: string): Promise<PreparedOfficialPluginInstall> => prepareOfficialPluginInstall(pluginId, {
      flushSessionBeforeLargePackage: providersRef.current.flushSessionBeforeLargePackage
    }),
    []
  );

  const updateInstalledPlugin = useCallback(
    async (prepared: PreparedPluginUpdate): Promise<void> => {
      if (!stagingFs) return;
      const current = loadedPlugins.find((entry) => entry.record.id === prepared.offer.pluginId);
      if (!current) {
        throw new Error(`Plugin "${prepared.offer.pluginId}" is no longer installed. Check for updates again.`);
      }
      if (current.record.version !== prepared.offer.installedVersion) {
        throw new Error(
          `Plugin "${prepared.offer.pluginId}" changed from version ${prepared.offer.installedVersion} to ` +
            `${current.record.version}. Check for updates again.`
        );
      }
      const disabled = loadDisabledPluginIds().has(current.record.id);
      const { record, descriptor } = await updateInstalledPluginPackage({
        runtime,
        fs: stagingFs,
        current,
        inspection: prepared.inspection,
        provenance: installedPackageProvenance(prepared.inspection),
        disabled,
        replaces: bundledPlugins.find((candidate) => candidate.manifest.id === current.record.id)
      });
      setInstalledPlugins((catalog) => [
        ...catalog.filter((entry) => entry.record.id !== record.id),
        { record, manifest: descriptor.manifest, descriptor }
      ]);
      if (!disabled) void runInstalledPluginSetup(runtime, descriptor);
    },
    [bundledPlugins, loadedPlugins, runtime, stagingFs]
  );

  // These three keep their identity until their content changes: MainWindow re-syncs the native menu
  // bar whenever `pluginMenuItems` is a new array, and an unrelated host or panel notification must
  // not rebuild it.
  const plugins = useStableValue(
    useMemo(() => runtime.host.listPlugins(), [runtime, version]),
    sameElements
  );
  const pluginMenuItems = useStableValue(
    useMemo(
      () => [
        ...buildPluginMenuItems(
          runtime.host.listMenuContributions(),
          (commandId) => runtime.host.commands.get(commandId)?.enabled === true
        ),
        ...buildOfficialPluginMenuItems((commandId) => runtime.host.commands.get(commandId))
      ],
      [runtime, version]
    ),
    sameJson
  );
  const openPanel = useMemo(() => runtime.panels.getOpenPanel(), [runtime, version]);
  const detachedPanels = useStableValue(
    useMemo(() => runtime.panels.getDetachedPanels(), [runtime, version]),
    sameElements
  );
  const diagnostics = useMemo(() => runtime.panels.getDiagnostics(), [runtime, version]);
  const openTextPrompt = useMemo(() => runtime.prompts.getOpenPrompt(), [runtime, version]);
  const openImageRequest = useMemo(() => runtime.images.getOpenRequest(), [runtime, version]);
  const openRecognitionInstall = useMemo(() => runtime.recognition.getOpenInstall(), [runtime, version]);
  const recognitionEngineStatus = useMemo(() => runtime.recognition.getStatus(), [runtime, version]);
  const recognitionEngineInstall = useMemo(() => runtime.recognition.getInstallRun(), [runtime, version]);

  // Ownership, not mere presence: the registry is SHARED with core commands now, so `has(id)` would
  // claim every core command too. A command is a plugin command iff a plugin registered it (the host
  // stamps `pluginId` onto definitions it registers from manifests).
  const isPluginCommand = useCallback(
    (commandId: string) => runtime.host.commands.get(commandId)?.pluginId !== undefined,
    [runtime]
  );
  const invokePluginCommand = useCallback(
    (...args: Parameters<DesktopPluginRuntime["invokeCommand"]>) => runtime.invokeCommand(...args),
    [runtime]
  );
  const closePanel = useCallback(() => runtime.panels.closePanel(), [runtime]);
  const submitTextPrompt = useCallback((id: number, value: string) => runtime.prompts.submit(id, value), [runtime]);
  const cancelTextPrompt = useCallback((id: number) => runtime.prompts.cancel(id), [runtime]);
  const acquireImage = useCallback(
    (id: number, source: PluginImageSource) => void runtime.images.acquire(id, source),
    [runtime]
  );
  const openImagePermissionSettings = useCallback(
    (id: number) => void runtime.images.openPermissionSettings(id),
    [runtime]
  );
  const refreshImagePermission = useCallback(
    (id: number) => void runtime.images.refreshPermission(id),
    [runtime]
  );
  const relaunchForImagePermission = useCallback(
    (id: number) => void runtime.images.relaunch(id),
    [runtime]
  );
  const cancelImageRequest = useCallback((id: number) => runtime.images.cancel(id), [runtime]);
  const installRecognitionEngine = useCallback(
    (id: number) => void runtime.recognition.install(id),
    [runtime]
  );
  const cancelRecognitionEngineInstall = useCallback(
    (id: number) => void runtime.recognition.cancel(id),
    [runtime]
  );
  const declineRecognitionEngineInstall = useCallback(
    (id: number) => runtime.recognition.decline(id),
    [runtime]
  );
  const refreshRecognitionEngineStatus = useCallback(async () => {
    await runtime.recognition.refreshStatus();
  }, [runtime]);
  const startRecognitionEngineInstall = useCallback(() => runtime.recognition.installEngine(), [runtime]);
  const cancelRunningRecognitionEngineInstall = useCallback(
    () => runtime.recognition.cancelEngineInstall(),
    [runtime]
  );
  const uninstallRecognitionEngine = useCallback(async () => {
    await runtime.recognition.uninstall();
  }, [runtime]);
  const cancelRecognition = useCallback((id: number) => runtime.recognition.cancelRecognition(id), [runtime]);

  return {
    runtime,
    bundledPlugins,
    installedPlugins,
    installedPluginCatalogReady,
    // Absent (not merely inert) where staging is unsupported, so the manager can disable its control
    // rather than offer an install that would fail on click.
    pickPackage: stagingFs ? pickPackage : undefined,
    installPackage: stagingFs ? installPackage : undefined,
    prepareOfficialPluginInstall:
      stagingFs && installedPluginCatalogReady ? prepareCatalogPluginInstall : undefined,
    uninstallInstalledPlugin: stagingFs ? uninstallInstalledPlugin : undefined,
    cachedPluginUpdateResults,
    checkInstalledPluginUpdates:
      stagingFs && installedPluginCatalogReady ? checkInstalledPluginUpdates : undefined,
    prepareInstalledPluginUpdate:
      stagingFs && installedPluginCatalogReady ? prepareInstalledPluginUpdate : undefined,
    updateInstalledPlugin:
      stagingFs && installedPluginCatalogReady ? updateInstalledPlugin : undefined,
    plugins,
    pluginMenuItems,
    canvasOverlays: runtime.listCanvasOverlays(),
    openPanel,
    detachedPanels,
    openTextPrompt,
    openImageRequest,
    openRecognitionInstall,
    recognitionEngineStatus,
    recognitionEngineInstall,
    diagnostics,
    isPluginCommand,
    invokePluginCommand,
    closePanel,
    submitTextPrompt,
    cancelTextPrompt,
    acquireImage,
    openImagePermissionSettings,
    refreshImagePermission,
    relaunchForImagePermission,
    cancelImageRequest,
    installRecognitionEngine,
    cancelRecognitionEngineInstall,
    declineRecognitionEngineInstall,
    refreshRecognitionEngineStatus,
    startRecognitionEngineInstall,
    cancelRunningRecognitionEngineInstall,
    uninstallRecognitionEngine,
    cancelRecognition
  };
}

/** The last value, kept while `same` says the new one carries the same content. */
function useStableValue<T>(next: T, same: (previous: T, next: T) => boolean): T {
  const ref = useRef(next);
  if (ref.current !== next && !same(ref.current, next)) ref.current = next;
  return ref.current;
}

function sameElements<T>(previous: readonly T[], next: readonly T[]): boolean {
  return previous.length === next.length && previous.every((value, index) => value === next[index]);
}

/** Plain-data comparison for menu items (strings, booleans, and nested plain objects only). */
function sameJson<T>(previous: T, next: T): boolean {
  return JSON.stringify(previous) === JSON.stringify(next);
}

/**
 * Everything about recognition the UI renders from the shared version, minus what changes with every
 * progress event: the progress itself, phase timings, and the host's elapsed time and free-space
 * reading while it installs (the install is what consumes that space).
 */
function recognitionViewKey(recognition: StructureRecognitionController): string {
  const open = recognition.getOpenInstall();
  const status = recognition.getStatus();
  const run = recognition.getInstallRun();
  return JSON.stringify([
    open && {
      ...open,
      progress: undefined,
      startedAt: undefined,
      phaseStartedAt: undefined,
      status: statusKey(open.status)
    },
    status && statusKey(status),
    run && { running: run.running, startedAt: run.startedAt, error: run.error }
  ]);
}

function statusKey(status: StructureRecognitionEngineStatus): Partial<StructureRecognitionEngineStatus> {
  const { progress: _progress, installElapsedMs: _elapsed, ...rest } = status;
  return rest.state === "installing" ? { ...rest, freeDiskBytes: undefined } : rest;
}
