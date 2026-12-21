import { NAMING_ENGINE_DISCLOSURE, NAMING_INSTALL_PROFILE } from "./StructureNamingInstallDialog";
import { useNativePrompt } from "../nativePrompt";
import { useEffect, useId, useLayoutEffect, useReducer, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { OPEN_MODAL_DIALOG_SELECTOR } from "@chemdraft/shortcut-engine";

import { dangerousPluginPermissions, type PluginPermission } from "@chemdraft/plugin-api";

import {
  getUnavailableDesktopPluginPermissions,
  unavailableDesktopPluginPermissions,
  type DesktopPluginRuntime
} from "./createPluginRuntime";
import type { ExternalToolConsent } from "../externalTools/externalToolsEngine";
import { AppHandoffConsentSection } from "../appHandoff/AppHandoffConsentSection";
import {
  type PluginInstallError,
  discardPluginPackageInspection,
  isCommittedUninstallError,
  isUnloadableInstalledPlugin,
  type InstalledPluginCatalogEntry,
  type InstalledPluginListEntry,
  type UnloadableInstalledPluginEntry,
  type PluginPackageInspection
} from "./installPluginPackage";
import { keepFocusInsideDialog } from "./PluginImageRequestDialog";
import type { PickedPluginPackage } from "./pickPluginPackage";
import { loadDisabledPluginIds, saveDisabledPluginIds } from "./pluginPreferences";
import type {
  PreparedOfficialPluginInstall,
  PluginUpdateCheckResult,
  PluginUpdateOffer,
  PreparedPluginUpdate
} from "./pluginUpdates";
import { EXPERIMENTAL_PLUGIN_NOTICE, isNetworkDownloadFailure, isOfficialPluginExperimental, OFFICIAL_PLUGIN_CATALOG, PLUGIN_INSTALL_METADATA_UNAVAILABLE_MESSAGE, PLUGIN_METADATA_UNAVAILABLE_MESSAGE, PluginReleaseMetadataUnavailableError } from "./pluginUpdates";
import { installedPluginCatalogKey, type TimedPluginUpdateCheckResult } from "./pluginUpdateAutoCheck";
import { installSpaceStatement } from "../dialogs/engineInstallText";
import { RecognitionInstallProgress } from "./RecognitionInstallProgress";
import { applyEnabledPlugins, type BundledPluginDescriptor } from "./registerBundledPlugins";
import { pluginSetupCommandId } from "./pluginSetup";
import type { StructureRecognitionInstallRun } from "./StructureRecognitionController";
import { formatDiskBytes, recognitionInstallErrorMessage } from "./StructureRecognitionInstallDialog";
import type { StructureRecognitionEngineStatus } from "./structureRecognitionEngine";
import "./PluginManagerDialog.css";

/**
 * True when an Escape belongs to another modal dialog: it was pressed inside one, or one is open over
 * this dialog (focus can fall to `<body>` when a dialog's focused button disables itself). Every host
 * dialog marks its root `aria-modal="true"`, so this does not need to know which dialogs exist.
 */
export function escapeBelongsToAnotherDialog(event: Pick<KeyboardEvent, "target">, own: Element | null): boolean {
  const target = event.target instanceof Element ? event.target : null;
  const targetDialog = target?.closest(OPEN_MODAL_DIALOG_SELECTOR) ?? null;
  if (targetDialog && targetDialog !== own) return true;
  const root = own?.ownerDocument ?? (typeof document === "undefined" ? undefined : document);
  return Array.from(root?.querySelectorAll(OPEN_MODAL_DIALOG_SELECTOR) ?? []).some(
    (dialog) => dialog !== own && !own?.contains(dialog)
  );
}

/** Whether the official catalog says this plugin needs the host-managed recognition engine. The
 *  catalog entry is the only authority; nothing here keys on a particular plugin id. */
function requiredEngine(pluginId: string | undefined) {
  return OFFICIAL_PLUGIN_CATALOG.find(entry => entry.pluginId === pluginId)?.requiresEngine;
}

function requiresRecognitionEngine(pluginId: string | undefined): boolean {
  return requiredEngine(pluginId) === "structureRecognition";
}

export interface PluginManagerDialogProps {
  onShown?: () => void;
  runtime: DesktopPluginRuntime;
  bundledPlugins: readonly BundledPluginDescriptor[];
  /** Plugins installed from a package (M36), including records that could not load (listed with their
   *  reason and Uninstall only). Empty where installing is unsupported (browser build, tests). */
  installedPlugins?: readonly InstalledPluginListEntry[];
  /** False only while the desktop is still reading its on-disk install catalog. */
  installedPluginCatalogReady?: boolean;
  /** Show the native picker and describe the chosen package. `undefined` means the user cancelled.
   *  Absent when this build cannot install packages, which is what disables the control. */
  onPickPackage?: () => Promise<PickedPluginPackage | undefined>;
  /** Stage, load and register a described package. */
  onInstallPackage?: (inspection: PluginPackageInspection) => Promise<void>;
  /** Download and inspect one entry from the host-owned official catalog. */
  onPrepareOfficialPluginInstall?: (pluginId: string) => Promise<PreparedOfficialPluginInstall>;
  onUninstallPlugin?: (pluginId: string) => Promise<void>;
  /** Successful cached checks appear without starting another request. */
  cachedPluginUpdateResults?: readonly TimedPluginUpdateCheckResult[];
  /** Host-owned update operations. All are absent outside the Tauri desktop. */
  onCheckPluginUpdates?: () => Promise<readonly PluginUpdateCheckResult[]>;
  onPreparePluginUpdate?: (offer: PluginUpdateOffer) => Promise<PreparedPluginUpdate>;
  onUpdatePlugin?: (prepared: PreparedPluginUpdate) => Promise<void>;
  recognitionEngineStatus?: StructureRecognitionEngineStatus;
  /** The engine install in progress, or the last one that stopped without installing. It outlives
   *  this dialog, so reopening the dialog shows the same install rather than offering another. */
  recognitionEngineInstall?: StructureRecognitionInstallRun;
  /** Asked once when the dialog opens; the engine status is never read at app startup. */
  onRefreshRecognitionEngineStatus?: () => Promise<void>;
  /** Installs the engine in place; progress arrives through `recognitionEngineInstall`. */
  onInstallRecognitionEngine?: () => Promise<boolean>;
  onCancelRecognitionEngineInstall?: () => Promise<void>;
  onUninstallRecognitionEngine?: () => Promise<void>;
  /** Opens the folder of screen captures kept behind accepted recognitions (AGENTS.md §8). */
  onShowRecognitionScreenCaptures?: () => Promise<void>;
  onClose: () => void;
  onPluginsChanged?: () => void;
}

type PluginManagerBusyOperation =
  | { kind: "pickPackage" }
  | { kind: "installPackage" }
  | { kind: "prepareOfficialInstall"; pluginId: string; pluginName: string }
  | { kind: "uninstallPlugin"; pluginId: string; pluginName: string }
  | { kind: "removeRecognitionEngine" }
  | { kind: "checkUpdates" }
  | { kind: "prepareUpdate"; pluginId: string; pluginName: string }
  | { kind: "applyUpdate"; pluginName: string };

interface CatalogBoundUpdateResults {
  catalogKey: string;
  /** Each shared cache publication has a new array identity, including a manual check's cache. */
  cacheAtCheck: readonly PluginUpdateCheckResult[] | undefined;
  results: ReadonlyMap<string, TimedPluginUpdateCheckResult>;
}

interface CatalogBoundPreparedUpdate {
  catalogKey: string;
  prepared: PreparedPluginUpdate;
}

interface PluginManagerNotice {
  text: string;
  /** Check summaries become stale whenever the installed bytes change. Operation-completion notices do not. */
  catalogKey?: string;
}

const NO_PLUGIN_UPDATE_RESULTS: ReadonlyMap<string, TimedPluginUpdateCheckResult> = new Map();

/**
 * Core-owned manager (ADR-0027) for both the plugins compiled into this build and those installed from a
 * package (M36).
 *
 * A disabled plugin — bundled or installed — stays in the catalog so it can be enabled again; only its
 * live host registration is removed. That rule predates installs (M32) and is why the catalog, not
 * `PluginHost.listPlugins()`, drives this list: the host only knows what is *currently registered*.
 *
 * ## The permissions panel is a disclosure, with a fail-closed availability check
 *
 * ADR-0029 §3 remains permissive for capabilities this build implements: available declared permissions
 * are auto-granted, without a per-permission prompt. A reserved permission whose capability broker does
 * not exist yet is different: the review names it as unavailable and refuses the whole package rather
 * than claiming a grant the worker cannot exercise. Dangerous permissions are still marked because a
 * user deserves to see them, not because marking them adds a consent prompt.
 */
export function PluginManagerDialog({
  runtime,
  bundledPlugins,
  installedPlugins: installedRecords = NO_INSTALLED_PLUGINS,
  installedPluginCatalogReady = true,
  onPickPackage,
  onInstallPackage,
  onPrepareOfficialPluginInstall,
  onUninstallPlugin,
  onCheckPluginUpdates,
  cachedPluginUpdateResults,
  onPreparePluginUpdate,
  onUpdatePlugin,
  recognitionEngineStatus,
  recognitionEngineInstall,
  onRefreshRecognitionEngineStatus,
  onInstallRecognitionEngine,
  onCancelRecognitionEngineInstall,
  onUninstallRecognitionEngine,
  onShowRecognitionScreenCaptures,
  onClose,
  onShown,
  onPluginsChanged
}: PluginManagerDialogProps) {
  const titleId = useId();
  const packageNoteId = useId();
  const [, refreshFromHost] = useReducer((version: number) => version + 1, 0);
  const [error, setError] = useState<string | undefined>(undefined);
  const [pending, setPending] = useState<PickedPluginPackage | PreparedOfficialPluginInstall | undefined>(undefined);
  const [pendingOfficialPluginId, setPendingOfficialPluginId] = useState<string | undefined>(undefined);
  const [officialInstallErrors, setOfficialInstallErrors] = useState<ReadonlyMap<string, string>>(new Map());
  const [pendingUpdateState, setPendingUpdateState] = useState<CatalogBoundPreparedUpdate | undefined>(undefined);
  const [updateResultsState, setUpdateResultsState] = useState<CatalogBoundUpdateResults | undefined>(undefined);
  const [noticeState, setNoticeState] = useState<PluginManagerNotice | undefined>(undefined);
  const [busyOperation, setBusyOperation] = useState<PluginManagerBusyOperation | undefined>(undefined);
  const [externalToolConsents, setExternalToolConsents] = useState<readonly ExternalToolConsent[]>([]);
  const [revokingExternalToolConsent, setRevokingExternalToolConsent] = useState<string | undefined>(undefined);
  /** Disk size of the recognition engine the user may also want gone, asked once after MolScribe's
   *  plugin is uninstalled. The engine is host-owned and outlives the plugin unless the user says so. */
  const [engineRemovalOfferBytes, setEngineRemovalOfferBytes] = useState<number | undefined>(undefined);
  const busy = busyOperation !== undefined;
  const backdropPressStartedRef = useRef(false);
  const dialogRef = useRef<HTMLElement>(null);
  const shownRef = useRef(false);
  useEffect(() => {
    if (shownRef.current) return;
    shownRef.current = true;
    onShown?.();
  }, [onShown]);

  // A reviewed package holds every unpacked file in memory (up to 256 MiB) until it is installed or
  // dropped, so every way a review ends must give it back: Cancel, picking or preparing another, the
  // installed catalog changing under a prepared update, closing the dialog, and a download that
  // finishes after the dialog closed. `latestReviews` is what the dialog holds right now, readable from
  // an unmount cleanup; `takenByOperation` is what an install or update is using at this moment, which
  // a close, a replacement or a catalog change must never empty from under it.
  const latestReviews = useRef<{ pending?: PluginPackageInspection; update?: PluginPackageInspection }>({});
  const takenByOperation = useRef(new Set<PluginPackageInspection>());
  const mountedRef = useRef(false);
  const discardReview = (inspection: PluginPackageInspection | undefined): void => {
    if (inspection && !takenByOperation.current.has(inspection)) discardPluginPackageInspection(inspection);
  };
  const discardHeldReviews = (): void => {
    discardReview(latestReviews.current.pending);
    discardReview(latestReviews.current.update);
  };
  useEffect(() => {
    latestReviews.current = { pending: pending?.inspection, update: pendingUpdateState?.prepared.inspection };
  });
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      discardHeldReviews();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads refs only, and must run once.
  }, []);

  // Unloadable records are listed on their own (reason and Uninstall): they have no descriptor to toggle,
  // update, or shadow a bundled copy with, so everything else below works on the installs that loaded.
  const installedPlugins = installedRecords.filter(
    (entry): entry is InstalledPluginCatalogEntry => !isUnloadableInstalledPlugin(entry)
  );
  const unloadablePlugins = installedRecords.filter(isUnloadableInstalledPlugin);
  const installedCatalogKey = installedPluginCatalogKey(installedPlugins);
  useEffect(() => {
    // A prepared update is only shown while the installed catalog is the one it was prepared against.
    // Once that stops being true it can never be shown again, so its files go back now.
    if (pendingUpdateState && pendingUpdateState.catalogKey !== installedCatalogKey) {
      discardReview(pendingUpdateState.prepared.inspection);
      setPendingUpdateState(undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- discardReview reads refs only.
  }, [pendingUpdateState, installedCatalogKey]);
  // The update checks above key on the loaded installs only. The consent list also covers unloadable
  // installs, so it reloads whenever any installed record, loaded or not, is added or removed.
  const consentCatalogKey = JSON.stringify([
    installedCatalogKey,
    unloadablePlugins.map(({ record }) => [record.id, record.installedAt]).sort()
  ]);
  const pendingUpdate =
    pendingUpdateState?.catalogKey === installedCatalogKey ? pendingUpdateState.prepared : undefined;
  const manualResults = updateResultsState?.catalogKey === installedCatalogKey ? updateResultsState : undefined;
  const updateResults = new Map(
    manualResults && manualResults.cacheAtCheck === cachedPluginUpdateResults
      ? manualResults.results
      : [
          // Automatic failures are filtered from the shared cache. Keep manual-only failure rows.
          ...[...(manualResults?.results ?? NO_PLUGIN_UPDATE_RESULTS)].filter(([, result]) => result.status === "failed"),
          ...(cachedPluginUpdateResults ?? []).map(result => [result.pluginId, result] as const)
        ]
  );
  const notice =
    noticeState &&
    (noticeState.catalogKey === undefined || noticeState.catalogKey === installedCatalogKey)
      ? noticeState.text
      : undefined;
  const progressMessage = pluginManagerProgressMessage(busyOperation);

  // Keep the checkboxes truthful even when a registration changes outside this dialog.
  useEffect(() => runtime.host.subscribe(refreshFromHost), [runtime]);
  useEffect(() => runtime.naming.subscribe(refreshFromHost), [runtime]);
  // The startup load reports an unreadable installed-plugin list as a diagnostic; it may arrive
  // after this dialog opened, so re-read when the runtime's panel controller changes.
  useEffect(() => runtime.panels.subscribe(refreshFromHost), [runtime]);
  const catalogUnreadable = runtime.panels
    .getDiagnostics()
    .filter((diagnostic) => diagnostic.code === "installed-plugin-catalog-unreadable")
    .at(-1);
  useEffect(() => {
    let current = true;
    void runtime.externalTools.consentList().then(
      (consents) => { if (current) setExternalToolConsents(consents); },
      () => { if (current) setExternalToolConsents([]); }
    );
    return () => { current = false; };
  }, [runtime, installedCatalogKey]);

  // A row's button swaps label mid-operation (Install -> Downloading…, Install engine -> Cancel
  // install, Uninstall -> Removing…) by becoming disabled; keep the keyboard on this dialog instead
  // of letting it drop to <body>, from where Escape and the canvas shortcuts behind the modal take over.
  useLayoutEffect(() => keepFocusInsideDialog(dialogRef.current));

  useEffect(() => {
    // Escape works even while an operation runs. A trusted-update download is allowed two minutes,
    // and the operation is owned by the install machinery rather than by this dialog — closing does
    // not abandon it, it just stops holding the user hostage to a progress line.
    const closeOnEscape = (event: KeyboardEvent): void => {
      // A dialog opened over this one — the engine install dialog, a plugin's text prompt or image
      // request — owns its own Escape (decline or cancel), and must not also close this one.
      if (event.key === "Escape" && !escapeBelongsToAnotherDialog(event, dialogRef.current)) {
        onClose();
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  const engineRemovalPrompt = useNativePrompt({
    title: "Remove recognition engine?",
    message: `Also remove the recognition engine (${formatDiskBytes(engineRemovalOfferBytes ?? 0)})?`,
    kind: "warning",
    choices: [
      { id: "keep", label: "Keep Engine" },
      { id: "remove", label: "Remove Engine", destructive: true },
      { id: "cancel", label: "Cancel", cancel: true }
    ]
  }, async (choice) => {
    if (choice === "remove") await removeRecognitionEngineAfterUninstall();
    else setEngineRemovalOfferBytes(undefined);
  }, engineRemovalOfferBytes);

  if (typeof document === "undefined") {
    return null;
  }

  // The catalog is bundled + installed, and an installed plugin is managed exactly like a compiled-in
  // one. Where both carry the same id — a package built from a plugin this build also bundles, which is
  // the ordinary case — the **installed copy shadows the bundled one**, matching what the host actually
  // has registered. Listing both would show two rows for one live plugin and let the toggle fight itself.
  const installedIds = new Set(installedPlugins.map((entry) => entry.record.id));
  // An official plugin installed but unable to load is not offered again: its install would be refused
  // as a duplicate until the record is uninstalled.
  const recordedIds = new Set(installedRecords.map((entry) => entry.record.id));
  const availableOfficialPlugins = OFFICIAL_PLUGIN_CATALOG.filter((entry) => !recordedIds.has(entry.pluginId));
  const catalog: readonly BundledPluginDescriptor[] = [
    ...bundledPlugins.filter((descriptor) => !installedIds.has(descriptor.manifest.id)),
    ...installedPlugins.map(
      (entry): BundledPluginDescriptor =>
        entry.descriptor ?? { manifest: entry.manifest, options: { commandHandlers: {} } }
    )
  ];
  const enabledIds = new Set(runtime.host.listPlugins().map((manifest) => manifest.id));
  const installSupported = onPickPackage !== undefined && onInstallPackage !== undefined;
  const officialInstallSupported =
    onPrepareOfficialPluginInstall !== undefined && onInstallPackage !== undefined;
  const updateSupported =
    onCheckPluginUpdates !== undefined &&
    onPreparePluginUpdate !== undefined &&
    onUpdatePlugin !== undefined;
  const canInstall = installedPluginCatalogReady && installSupported;
  const canInstallOfficial = installedPluginCatalogReady && officialInstallSupported;
  const canUpdate = installedPluginCatalogReady && updateSupported;

  const togglePlugin = (pluginId: string): void => {
    if (busy) {
      return;
    }

    // Preserve preferences for catalog entries that failed to load or are temporarily absent. A
    // toggle may update the visible catalog, but it must never silently re-enable an unseen plugin.
    const disabledIds = loadDisabledPluginIds();
    for (const descriptor of catalog) {
      const candidate = descriptor.manifest.id;
      if (enabledIds.has(candidate)) {
        disabledIds.delete(candidate);
      } else {
        disabledIds.add(candidate);
      }
    }

    if (enabledIds.has(pluginId)) {
      disabledIds.add(pluginId);
    } else {
      disabledIds.delete(pluginId);
    }

    try {
      applyEnabledPlugins(runtime, disabledIds, catalog);
      saveDisabledPluginIds(disabledIds);
      setError(undefined);
      onPluginsChanged?.();
    } catch (cause: unknown) {
      setError(messageOf(cause));
    }
  };

  const run = async (
    operation: PluginManagerBusyOperation,
    action: () => Promise<void>
  ): Promise<void> => {
    setBusyOperation(operation);
    setError(undefined);
    setNoticeState(undefined);
    try {
      await action();
      setError(undefined);
    } catch (cause: unknown) {
      if (cause instanceof PluginReleaseMetadataUnavailableError) {
        setNoticeState({ text: PLUGIN_METADATA_UNAVAILABLE_MESSAGE });
      } else setError(messageOf(cause));
    } finally {
      setBusyOperation(undefined);
    }
  };

  const pickPackage = (): Promise<void> =>
    run({ kind: "pickPackage" }, async () => {
      const picked = await onPickPackage!();
      // A cancelled picker is not a failure; leave the dialog exactly as it was.
      if (picked) {
        if (!mountedRef.current) {
          // The dialog was closed while the package was being read: nothing will ever show it.
          discardPluginPackageInspection(picked.inspection);
          return;
        }
        discardHeldReviews();
        setPendingUpdateState(undefined);
        setPendingOfficialPluginId(undefined);
        setPending(picked);
        setNoticeState(undefined);
      }
    });

  const setUpPlugin = async (pluginId: string): Promise<void> => {
    setError(undefined);
    setNoticeState(undefined);
    try {
      const result = await runtime.invokeCommand(pluginSetupCommandId(pluginId));
      if (result === "cancelled") setNoticeState({ text: "Plugin setup was cancelled." });
      else if (result === "complete") setNoticeState({ text: "Plugin setup completed." });
    } catch (cause) {
      setError(messageOf(cause));
    }
  };

  const engineInstalling =
    recognitionEngineInstall?.running === true || recognitionEngineStatus?.state === "installing";
  const pendingEngine = requiredEngine(pendingOfficialPluginId);
  const pendingNeedsEngine = pendingEngine !== undefined;
  const namingStatus = runtime.naming.getStatus();
  const namingRun = runtime.naming.getInstallRun();

  const installPending = (): Promise<void> =>
    run({ kind: "installPackage" }, async () => {
      if (!pending) return;
      const { inspection } = pending;
      // The install is using the package from here and empties it on every outcome. Closing the dialog
      // while it runs must not take the files out from under it.
      takenByOperation.current.add(inspection);
      try {
        await onInstallPackage!(inspection);
      } finally {
        takenByOperation.current.delete(inspection);
        // Installed, refused or failed, the review is over: a consumed package cannot be installed
        // again, so the card goes either way (a failure still shows its error in the dialog).
        discardPluginPackageInspection(inspection);
        setPending(undefined);
        setPendingOfficialPluginId(undefined);
      }
      if (pendingOfficialPluginId) {
        setOfficialInstallErrors((current) => withoutMapKey(current, pendingOfficialPluginId));
      }
      onPluginsChanged?.();
      // One click: the review already said the engine comes too, so start it now. Its progress
      // shows in the plugin's row; a failure leaves the plugin installed with an Install engine
      // button, because the plugin itself installed fine.
      if (
        pendingEngine === "structureRecognition" &&
        onInstallRecognitionEngine &&
        recognitionEngineStatus?.state !== "installed" &&
        recognitionEngineStatus?.state !== "unsupported"
      ) {
        void onInstallRecognitionEngine();
      }
      if (pendingEngine === "structureNaming" && namingStatus?.state !== "installed" && namingStatus?.state !== "unsupported") void runtime.naming.installEngine();
    });

  const prepareOfficialInstall = (pluginId: string, pluginName: string): Promise<void> => {
    setBusyOperation({ kind: "prepareOfficialInstall", pluginId, pluginName });
    setError(undefined);
    setNoticeState(undefined);
    setOfficialInstallErrors((current) => withoutMapKey(current, pluginId));
    return onPrepareOfficialPluginInstall!(pluginId)
      .then((prepared) => {
        if (!mountedRef.current) {
          // The dialog was closed during the download: nothing will ever show this review.
          discardPluginPackageInspection(prepared.inspection);
          return;
        }
        discardHeldReviews();
        setPendingUpdateState(undefined);
        setPendingOfficialPluginId(pluginId);
        setPending(prepared);
        // The review states the engine's size against the free space now, so read it fresh.
        if (requiredEngine(pluginId) === "structureRecognition") onRefreshRecognitionEngineStatus?.().catch(() => undefined);
        if (requiredEngine(pluginId) === "structureNaming") void runtime.naming.refreshStatus().catch(() => undefined);
      })
      .catch((cause: unknown) => {
        if (cause instanceof PluginReleaseMetadataUnavailableError) {
          setNoticeState({ text: PLUGIN_INSTALL_METADATA_UNAVAILABLE_MESSAGE });
          return;
        }
        setOfficialInstallErrors((current) => new Map(current).set(pluginId, messageOf(cause)));
      })
      .finally(() => setBusyOperation(undefined));
  };

  const uninstall = (pluginId: string): Promise<void> =>
    run(
      {
        kind: "uninstallPlugin",
        pluginId,
        pluginName: installedRecordName(installedRecords.find((entry) => entry.record.id === pluginId)) ?? pluginId
      },
      async () => {
        let cleanupError: PluginInstallError | undefined;
        try {
          await onUninstallPlugin!(pluginId);
        } catch (error) {
          if (!isCommittedUninstallError(error)) {
            throw error;
          }
          // Uninstall already committed; finish the same follow-ups as a successful removal.
          cleanupError = error;
        }
        onPluginsChanged?.();
        if (
          requiresRecognitionEngine(pluginId) &&
          recognitionEngineStatus?.state === "installed" &&
          onUninstallRecognitionEngine
        ) {
          setEngineRemovalOfferBytes(recognitionEngineStatus.installed?.diskBytes ?? 0);
        }
        if (cleanupError) throw cleanupError;
      }
    );

  const revokeExternalToolConsent = (tool: "claude" | "codex", pluginId: string): void => {
    const key = `${pluginId}\0${tool}`;
    setRevokingExternalToolConsent(key);
    setError(undefined);
    void runtime.externalTools.consentRevoke(tool, pluginId)
      .then(() => runtime.externalTools.consentList())
      .then((consents) => setExternalToolConsents(consents))
      .catch((cause: unknown) => setError(`Could not revoke AI tool access: ${messageOf(cause)}`))
      .finally(() => setRevokingExternalToolConsent(undefined));
  };

  const removeRecognitionEngineAfterUninstall = (): Promise<void> =>
    run({ kind: "removeRecognitionEngine" }, async () => {
      setEngineRemovalOfferBytes(undefined);
      await onUninstallRecognitionEngine!();
      setNoticeState({ text: "Recognition engine removed." });
    });

  const checkForUpdates = (): Promise<void> =>
    run({ kind: "checkUpdates" }, async () => {
      const results = await onCheckPluginUpdates!();
      const checkedAt = Date.now();
      setUpdateResultsState({
        catalogKey: installedCatalogKey,
        cacheAtCheck: cachedPluginUpdateResults,
        results: new Map(results.flatMap((result) => {
          // An optional metadata outage neither clears an offer nor refreshes its check time.
          const previous = updateResults.get(result.pluginId);
          return result.status === "unavailable"
            ? previous ? [[result.pluginId, previous] as const] : []
            : [[result.pluginId, { ...result, checkedAt }] as const];
        }))
      });
      setNoticeState({
        catalogKey: installedCatalogKey,
        text: pluginUpdateCheckSummary(results, installedPlugins.length)
      });
    });

  const reviewUpdate = (offer: PluginUpdateOffer): Promise<void> =>
    run(
      { kind: "prepareUpdate", pluginId: offer.pluginId, pluginName: offer.pluginName },
      async () => {
        const prepared = await onPreparePluginUpdate!(offer);
        if (!mountedRef.current) {
          discardPluginPackageInspection(prepared.inspection);
          return;
        }
        discardHeldReviews();
        setPending(undefined);
        setPendingUpdateState({ catalogKey: installedCatalogKey, prepared });
        setNoticeState(undefined);
      }
    );

  const applyPendingUpdate = (): Promise<void> =>
    run({ kind: "applyUpdate", pluginName: pendingUpdate?.offer.pluginName ?? "plugin" }, async () => {
      if (!pendingUpdate) return;
      const { inspection } = pendingUpdate;
      // As for an install: the update is using the package and empties it on every outcome.
      takenByOperation.current.add(inspection);
      try {
        await onUpdatePlugin!(pendingUpdate);
      } catch (error) {
        // A failed update consumed its package too, so the review cannot be offered again.
        setPendingUpdateState(undefined);
        throw error;
      } finally {
        takenByOperation.current.delete(inspection);
        discardPluginPackageInspection(inspection);
      }
      const { offer } = pendingUpdate;
      // The parent replaces the catalog entry. Discard the old catalog-bound offer immediately instead
      // of synthesizing a result for state whose new checksum/path has not reached this render yet.
      setUpdateResultsState(undefined);
      setPendingUpdateState(undefined);
      setNoticeState({ text: `${offer.pluginName} updated to version ${offer.version}.` });
      onPluginsChanged?.();
    });

  return createPortal(
    <div
      className="plugin-manager-backdrop"
      data-testid="plugin-manager-backdrop"
      role="presentation"
      onPointerDown={(event) => {
        backdropPressStartedRef.current = event.target === event.currentTarget;
      }}
      onPointerCancel={() => {
        backdropPressStartedRef.current = false;
      }}
      onClick={(event) => {
        const directBackdropClick = event.target === event.currentTarget && backdropPressStartedRef.current;
        backdropPressStartedRef.current = false;
        if (directBackdropClick && !busy) {
          onClose();
        }
      }}
    >
      <section
        ref={dialogRef}
        aria-busy={busy}
        aria-labelledby={titleId}
        aria-modal="true"
        className="plugin-manager-dialog"
        data-testid="plugin-manager-dialog"
        role="dialog"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="plugin-manager-header">
          <div>
            <h2 id={titleId}>Add or Remove Plugins</h2>
            <p>
              Enable or disable plugins, install a package, or check installed plugins for trusted updates.
            </p>
          </div>
          {/* Never disabled — see the Escape handler. The row buttons below stay disabled while
              busy, which is what actually prevents a second concurrent operation. */}
          <button type="button" className="plugin-manager-button" onClick={onClose} autoFocus>
            Close
          </button>
        </header>

        {error ? (
          <div className="plugin-manager-error" role="alert">
            Plugin operation failed: {error}
            <NetworkPackageHelp message={error} />
          </div>
        ) : null}

        {progressMessage || !installedPluginCatalogReady || notice ? (
          <div
            className="plugin-manager-notice"
            aria-live="polite"
            data-testid="plugin-manager-status"
            role="status"
          >
            {progressMessage ??
              (!installedPluginCatalogReady ? "Loading installed plugins…" : notice)}
          </div>
        ) : null}

        {engineRemovalOfferBytes !== undefined && engineRemovalPrompt.visible ? (
          <div
            aria-labelledby={`${titleId}-engine-offer`}
            className="plugin-manager-notice"
            data-testid="recognition-engine-removal-offer"
            role="group"
          >
            <p id={`${titleId}-engine-offer`}>
              Also remove the recognition engine ({formatDiskBytes(engineRemovalOfferBytes)})?
            </p>
            <div className="plugin-manager-package-actions">
              <button
                className="plugin-manager-button"
                data-action="keep-recognition-engine"
                disabled={busy}
                onClick={() => engineRemovalPrompt.choose("keep")}
                type="button"
              >
                Keep Engine
              </button>
              <button
                className="plugin-manager-button"
                data-action="confirm-remove-recognition-engine"
                disabled={busy}
                onClick={() => engineRemovalPrompt.choose("remove")}
                type="button"
              >
                Remove Engine
              </button>
              <button
                className="plugin-manager-button"
                data-action="cancel-recognition-engine-removal"
                disabled={busy}
                onClick={() => engineRemovalPrompt.choose("cancel")}
                type="button"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : null}

        {catalogUnreadable ? (
          <div className="plugin-manager-error" data-testid="installed-plugin-catalog-unreadable" role="alert">
            Installed plugins could not be loaded: {catalogUnreadable.message} Nothing was changed. Fix the
            file’s permissions or the disk problem and restart ChemDraft.
          </div>
        ) : null}

        <div className="plugin-manager-catalog">
          <ul className="plugin-manager-list" aria-label="Plugins">
            {catalog.map((descriptor) => {
              const manifest = descriptor.manifest;
              const enabled = enabledIds.has(manifest.id);
              const installed = installedIds.has(manifest.id);
              const installedEntry = installedPlugins.find((entry) => entry.record.id === manifest.id);
              const unavailablePermissions = getUnavailableDesktopPluginPermissions(manifest);
              const unavailable =
                installed && (installedEntry?.descriptor === undefined || unavailablePermissions.length > 0);
              const updateResult = updateResults.get(manifest.id);
              const settingUp = enabled && runtime.host.isPluginSetupRunning(manifest.id);
              return (
                <li className="plugin-manager-item" data-plugin-id={manifest.id} key={manifest.id}>
                  <div className="plugin-manager-details">
                    <div className="plugin-manager-name">
                      {manifest.name} <span>v{manifest.version}</span>
                      {installed ? <span className="plugin-manager-badge">Installed</span> : null}
                      {updateResult?.status === "available" ? (
                        <span className="plugin-manager-badge is-update">Update available</span>
                      ) : null}
                      {isOfficialPluginExperimental(manifest.id) ? (
                        <span className="plugin-manager-badge is-experimental" data-testid="plugin-experimental-badge">
                          Experimental
                        </span>
                      ) : null}
                    </div>
                    <div className="plugin-manager-id">{manifest.id}</div>
                    {settingUp ? <p role="status">Setting up {manifest.name}…</p> : null}
                    {manifest.description ? <p>{manifest.description}</p> : null}
                    {isOfficialPluginExperimental(manifest.id) ? (
                      <p className="plugin-manager-experimental-note" data-testid="plugin-experimental-note">
                        {EXPERIMENTAL_PLUGIN_NOTICE}
                      </p>
                    ) : null}
                    {installed ? <PermissionList permissions={manifest.permissions} /> : null}
                    {installed ? (
                      <ExternalToolConsentRows
                        consents={externalToolConsents}
                        pluginId={manifest.id}
                        revoking={revokingExternalToolConsent}
                        onRevoke={revokeExternalToolConsent}
                      />
                    ) : null}
                    {!installed ? (
                      <p className="plugin-manager-update-status">Included with ChemDraft — updated with the app.</p>
                    ) : null}
                    {installed && updateResult ? <PluginUpdateStatus result={updateResult} /> : null}
                    {installed && requiredEngine(manifest.id) === "structureNaming" ? (
                      <RecognitionEngineRow naming status={namingStatus} run={namingRun}
                        disabled={busy}
                        onRefresh={async () => { await runtime.naming.refreshStatus(); }}
                        onInstall={() => runtime.naming.installEngine()}
                        onCancel={() => runtime.naming.cancelEngineInstall()}
                        onUninstall={() => runtime.naming.uninstall()} />
                    ) : null}
                    {installed && requiresRecognitionEngine(manifest.id) ? (
                      <RecognitionEngineRow
                        status={recognitionEngineStatus}
                        run={recognitionEngineInstall}
                        onRefresh={onRefreshRecognitionEngineStatus}
                        disabled={busy}
                        onInstall={onInstallRecognitionEngine}
                        onCancel={onCancelRecognitionEngineInstall}
                        onUninstall={onUninstallRecognitionEngine}
                      />
                    ) : null}
                  </div>
                  <div className="plugin-manager-actions">
                    <label className="plugin-manager-toggle">
                      <input
                        type="checkbox"
                        aria-label={`Enable ${manifest.name}`}
                        checked={enabled}
                        disabled={busy || unavailable}
                        onChange={() => togglePlugin(manifest.id)}
                      />
                      <span>{unavailable ? "Unavailable" : enabled ? "Enabled" : "Disabled"}</span>
                    </label>
                    {enabled && runtime.host.commands.get(pluginSetupCommandId(manifest.id)) ? (
                      <button
                        className="plugin-manager-button"
                        disabled={busy || settingUp}
                        onClick={() => void setUpPlugin(manifest.id)}
                        type="button"
                      >
                        Set Up {manifest.name}…
                      </button>
                    ) : null}
                    {installed && updateResult?.status === "available" ? (
                      <button
                        className="plugin-manager-button"
                        data-action="review-plugin-update"
                        data-plugin-id={manifest.id}
                        disabled={busy || !canUpdate}
                        onClick={() => void reviewUpdate(updateResult.offer)}
                        type="button"
                      >
                        {busyOperation?.kind === "prepareUpdate" &&
                        busyOperation.pluginId === manifest.id
                          ? "Downloading update…"
                          : "Review update…"}
                      </button>
                    ) : null}
                    {installed && onUninstallPlugin ? (
                      <button
                        className="plugin-manager-button"
                        data-action="uninstall-plugin"
                        data-plugin-id={manifest.id}
                        disabled={busy || (engineInstalling && requiresRecognitionEngine(manifest.id))}
                        onClick={() => void uninstall(manifest.id)}
                        type="button"
                      >
                        {busyOperation?.kind === "uninstallPlugin" &&
                        busyOperation.pluginId === manifest.id
                          ? "Uninstalling…"
                          : "Uninstall"}
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
            {unloadablePlugins.map((entry) => (
              <UnloadablePluginRow
                key={`unloadable:${entry.record.id}`}
                entry={entry}
                busyOperation={busyOperation}
                onUninstall={onUninstallPlugin ? () => void uninstall(entry.record.id) : undefined}
              />
            ))}
          </ul>

          {runtime.appHandoffConsents && <AppHandoffConsentSection consents={runtime.appHandoffConsents}
            pluginNames={new Map(installedRecords.map(({ record }) => [record.id, record.name]))}
            catalogKey={consentCatalogKey} disabled={busy} />}

          <section className="plugin-manager-available" aria-labelledby={`${titleId}-available`}>
            <h3 id={`${titleId}-available`}>Available</h3>
            {availableOfficialPlugins.length > 0 ? (
              <ul className="plugin-manager-list" aria-label="Available official plugins">
                {availableOfficialPlugins.map((entry) => {
                  const rowError = officialInstallErrors.get(entry.pluginId);
                  const downloading =
                    busyOperation?.kind === "prepareOfficialInstall" &&
                    busyOperation.pluginId === entry.pluginId;
                  return (
                    <li className="plugin-manager-item" data-plugin-id={entry.pluginId} key={entry.pluginId}>
                      <div className="plugin-manager-details">
                        <div className="plugin-manager-name">
                          {entry.displayName}
                          {entry.experimental ? (
                            <span className="plugin-manager-badge is-experimental" data-testid="plugin-experimental-badge">
                              Experimental
                            </span>
                          ) : null}
                        </div>
                        <div className="plugin-manager-id">{entry.pluginId}</div>
                        <p>{entry.description}</p>
                        {entry.experimental ? (
                          <p className="plugin-manager-experimental-note" data-testid="plugin-experimental-note">
                            {EXPERIMENTAL_PLUGIN_NOTICE}
                          </p>
                        ) : null}
                        {rowError ? (
                          <p
                            className="plugin-manager-update-status is-error"
                            data-official-install-error={entry.pluginId}
                            role="alert"
                          >
                            {rowError}
                            <NetworkPackageHelp message={rowError} />
                          </p>
                        ) : null}
                      </div>
                      <div className="plugin-manager-actions">
                        <button
                          className="plugin-manager-button"
                          data-action="install-official-plugin"
                          data-plugin-id={entry.pluginId}
                          disabled={busy || !canInstallOfficial}
                          onClick={() => void prepareOfficialInstall(entry.pluginId, entry.displayName)}
                          type="button"
                        >
                          {downloading ? "Downloading…" : "Install"}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="plugin-manager-available-empty">All official plugins are installed.</p>
            )}
          </section>

          {onShowRecognitionScreenCaptures ? (
            <RecognitionScreenCapturesRow onShow={onShowRecognitionScreenCaptures} />
          ) : null}
        </div>

        {pendingUpdate ? (
          <PackageReview
            busy={busy}
            currentVersion={pendingUpdate.offer.installedVersion}
            mode="update"
            subject={pendingUpdate}
            onCancel={() => {
              discardHeldReviews();
              setPendingUpdateState(undefined);
            }}
            onConfirm={() => void applyPendingUpdate()}
          />
        ) : pending ? (
          <PackageReview
            busy={busy}
            engine={pendingNeedsEngine ? { kind: pendingEngine, status: pendingEngine === "structureNaming" ? namingStatus : recognitionEngineStatus } : undefined}
            mode="install"
            subject={pending}
            onCancel={() => {
              discardHeldReviews();
              setPending(undefined);
              setPendingOfficialPluginId(undefined);
            }}
            onConfirm={() => void installPending()}
          />
        ) : (
          <footer className="plugin-manager-package">
            <div className="plugin-manager-package-actions">
              <button
                aria-describedby={packageNoteId}
                className="plugin-manager-button"
                data-action="add-plugin-package"
                disabled={!canInstall || busy}
                onClick={() => void pickPackage()}
                type="button"
              >
                {busyOperation?.kind === "pickPackage"
                  ? "Choosing package…"
                  : "Add plugin from package…"}
              </button>
              <button
                aria-describedby={packageNoteId}
                className="plugin-manager-button"
                data-action="check-plugin-updates"
                disabled={!canUpdate || busy}
                onClick={() => void checkForUpdates()}
                type="button"
              >
                {busyOperation?.kind === "checkUpdates"
                  ? "Checking…"
                  : "Check for plugin updates"}
              </button>
            </div>
            <p id={packageNoteId}>
              {!installedPluginCatalogReady
                ? "Installed plugins are still loading. Package and update actions will be available shortly."
                : canInstall && canUpdate
                ? "Install plugins you trust. ChemDraft checks its trusted catalog for updates once a day (you can turn this off in Preferences) and installs nothing without your confirmation."
                : "Installing and updating plugins is only available in the ChemDraft desktop app."}
            </p>
          </footer>
        )}
      </section>
    </div>,
    document.body
  );
}

type EngineRowStatus = Omit<StructureRecognitionEngineStatus, "installed"> & { installed?: { diskBytes: number } };

function RecognitionEngineRow({
  naming = false,
  status,
  run,
  disabled,
  onRefresh,
  onInstall,
  onCancel,
  onUninstall
}: {
  naming?: boolean;
  status?: EngineRowStatus | null;
  run?: Omit<StructureRecognitionInstallRun, "phaseStartedAt"> & { phaseStartedAt?: number };
  disabled: boolean;
  onRefresh?: () => Promise<void>;
  onInstall?: () => Promise<boolean>;
  onCancel?: () => Promise<void>;
  onUninstall?: () => Promise<void>;
}) {
  const [working, setWorking] = useState(false);
  /** Install was clicked and the run has not shown up yet. Only this — never the whole install — keeps
   *  the buttons busy, so Cancel install is available for as long as the install runs. */
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    if (!onRefresh) return;
    onRefresh().catch((cause: unknown) => setError(`The engine status could not be read: ${messageOf(cause)}`));
    // Once per dialog opening; a changed callback identity is not a reason to ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const perform = (action: () => Promise<unknown>, failure: string): void => {
    setWorking(true);
    setError(undefined);
    action()
      .catch((cause: unknown) => setError(`${failure}: ${messageOf(cause)}`))
      .finally(() => setWorking(false));
  };

  // A run this window did not start (or started before it was reopened) is still this install.
  // `status` is checked with `!= null` throughout: a status must never be null, but a null one must
  // degrade to "checking…" rather than take the whole window down in render.
  // A stopped run is the authoritative outcome for an install the runtime observed. In particular,
  // the catalog path mounts this row only after it starts the engine, so its first status refresh can
  // legitimately report `installing`; that response must not keep the progress timer alive after a
  // later cancellation, failure, or success settles the run.
  const installing = run ? run.running : status?.state === "installing";
  const installed = !installing && status?.state === "installed";
  // The one-time check of an engine already on disk after an app update. It is not an install: there
  // is nothing to cancel (cancelling it marked the engine broken and offered a 1.5 GB download), and it
  // ends by itself in about a minute.
  const engineCheck = installing && status?.engineCheck === true;

  useEffect(() => {
    if (installing) setStarting(false);
  }, [installing]);

  const startInstall = (install: () => Promise<boolean>): void => {
    setStarting(true);
    setError(undefined);
    // The promise settles only when the whole install ends; the run itself reports failures, so all
    // that is caught here is a call that could not start.
    install()
      .catch((cause: unknown) => setError(`The engine install could not start: ${messageOf(cause)}`))
      .finally(() => setStarting(false));
  };
  const stateText = installing
    ? "installing"
    : status == null
      ? error ? "status unavailable" : "checking…"
      : installed
        ? `installed (${formatDiskBytes(status.installed?.diskBytes ?? 0)})`
        : status.state === "unsupported"
          ? "not supported on this computer"
          : status.state === "broken"
            ? "needs to be installed again"
            : "not installed";
  const canInstall = !installing && status != null && status.state !== "unsupported" && !installed;
  const runError = !installing ? run?.error : undefined;
  // A followed check that did not pass already says why in the host's words; "could not be installed"
  // would misname it, since nothing was being installed.
  const cancelled = runError?.code === "cancelled";
  const runErrorText =
    runError && status
      ? run?.engineCheck && runError.code === "failed"
        ? runError.message
        : cancelled
          ? "Installation was canceled."
          : naming
            ? `The naming engine could not be installed: ${runError.message}`
            : recognitionInstallErrorMessage(runError, status)
      : undefined;
  // The host's plain reason, such as an engine from an older ChemDraft that no longer matches — unless
  // the run error above already says exactly that.
  const hostDetail = !installing && status?.state === "broken" ? status.detail?.trim() : undefined;
  const brokenDetail = hostDetail && hostDetail !== runError?.message ? hostDetail : undefined;
  return (
    <div className="plugin-manager-engine" data-testid={naming ? "naming-engine-row" : "molscribe-engine-row"}>
      <p className="plugin-manager-update-status" data-testid="molscribe-engine-state">
        {engineCheck ? "Checking the recognition engine…" : `${naming ? "Naming" : "Recognition"} engine: ${stateText}`}
      </p>
      {installing && !engineCheck ? (
        <RecognitionInstallProgress
          progress={run?.progress ?? status?.progress}
          startedAt={run?.startedAt}
          phaseStartedAt={run?.phaseStartedAt}
          profile={naming ? NAMING_INSTALL_PROFILE : undefined}
        />
      ) : null}
      {brokenDetail ? (
        <p className="plugin-manager-update-status" data-testid="molscribe-engine-detail">
          {brokenDetail}
        </p>
      ) : null}
      {runErrorText ? (
        <p className={`plugin-manager-update-status${cancelled ? "" : " is-error"}`} data-testid="molscribe-engine-install-error" role={cancelled ? "status" : "alert"}>
          {runErrorText}
        </p>
      ) : null}
      {canInstall && status && onInstall ? (
        <p className="plugin-manager-update-status" data-testid="molscribe-engine-install-note">
          Downloads about {naming ? "100 MB" : "1.5 GB"} and uses about {naming ? "0.3 GB" : "1.5 GB"} once installed. {installSpaceStatement(status.requiredDiskBytes, status.freeDiskBytes)} It runs entirely on this computer.
        </p>
      ) : null}
      <div className="plugin-manager-package-actions">
        {installing && !engineCheck && onCancel ? (
          <button
            className="plugin-manager-button"
            data-action={naming ? "cancel-naming-engine-install" : "cancel-recognition-engine-install"}
            disabled={working}
            onClick={() => perform(onCancel, "The install could not be canceled")}
            type="button"
          >
            Cancel install
          </button>
        ) : null}
        {installed && onUninstall ? (
          <button
            className="plugin-manager-button"
            data-action={naming ? "remove-naming-engine" : "remove-recognition-engine"}
            disabled={disabled || working}
            onClick={() => perform(onUninstall, "The engine could not be removed")}
            type="button"
          >
            {working ? "Removing…" : "Remove engine"}
          </button>
        ) : null}
        {canInstall && onInstall ? (
          <button
            className="plugin-manager-button"
            data-action={naming ? "install-naming-engine" : "install-recognition-engine"}
            disabled={disabled || working || starting}
            onClick={() => startInstall(onInstall)}
            type="button"
          >
            {runError || status?.state === "broken" ? "Install engine again" : "Install engine"}
          </button>
        ) : null}
      </div>
      {error ? (
        <p className="plugin-manager-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The screen captures behind recognitions (AGENTS.md §8: the source image stays available until the
 * user deletes it). They belong to the user, not to a plugin or its engine, so this row is shown on
 * desktop whether or not a recognition plugin is installed — captures made before the plugin or its
 * engine was removed stay reachable until the user deletes them.
 */
function RecognitionScreenCapturesRow({ onShow }: { onShow: () => Promise<void> }) {
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const show = (): void => {
    setWorking(true);
    setError(undefined);
    onShow()
      .catch((cause: unknown) => setError(`The saved screen captures could not be shown: ${messageOf(cause)}`))
      .finally(() => setWorking(false));
  };
  return (
    <section className="plugin-manager-screen-captures" data-testid="recognition-screen-captures">
      <p className="plugin-manager-update-status">
        Screen captures used for structure recognition are saved on this computer until you delete them.
      </p>
      <div className="plugin-manager-package-actions">
        <button
          className="plugin-manager-button"
          data-action="show-recognition-screen-captures"
          disabled={working}
          onClick={show}
          type="button"
        >
          Show saved screen captures
        </button>
      </div>
      {error ? (
        <p className="plugin-manager-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

/** What installing an engine-requiring plugin also downloads, stated before the user confirms. */
function NamingEngineDisclosure({ status }: { status?: EngineRowStatus }) {
  return <div className="plugin-manager-engine-disclosure" data-testid="plugin-package-engine-disclosure">
    {status?.state === "installed" ? <p>Its naming engine is already installed on this computer.</p> :
      status?.state === "unsupported" ? <p role="alert">This computer cannot run the local naming engine. The plugin will install, but it cannot name structures here.</p> :
      <><strong>Also installs the local naming engine.</strong>
        <p>{NAMING_ENGINE_DISCLOSURE}</p>
        <p>{status ? installSpaceStatement(status.requiredDiskBytes, status.freeDiskBytes) : "Free space: checking…"}</p>
        {status && status.freeDiskBytes < status.requiredDiskBytes ? <p role="alert">There isn’t enough free space for the engine. Free up space, then use Install engine.</p> : null}
      </>}
    {status?.detail ? <p>{status.detail}</p> : null}
  </div>;
}

function RecognitionEngineDisclosure({ status }: { status?: EngineRowStatus | null }) {
  if (status?.state === "installed") {
    return (
      <p className="plugin-manager-engine-disclosure" data-testid="plugin-package-engine-disclosure">
        Its recognition engine is already installed on this computer.
      </p>
    );
  }
  if (status?.state === "unsupported") {
    return (
      <p className="plugin-manager-engine-disclosure" data-testid="plugin-package-engine-disclosure" role="alert">
        This plugin needs a local recognition engine, which this computer doesn’t support yet. The plugin will
        install, but it cannot recognize images here.
      </p>
    );
  }
  const shortOfSpace = status != null && status.freeDiskBytes < status.requiredDiskBytes;
  return (
    <div className="plugin-manager-engine-disclosure" data-testid="plugin-package-engine-disclosure">
      {/* Measured 2026-10-21 on macOS arm64: du of the installed ocsr-engine directory was 2.4 GB with the
          float32 model. Since the float16 model the installed figure is derived, not measured: 2.4 GB minus
          the 0.95 GB the smaller model saves ≈ 1.5 GB. Download: uv 20 MB + Python 40 MB + packages ≈ 1.2 GB
          + model 0.19 GB ≈ 1.5 GB. Re-measure both on the next install. */}
      <p>
        <strong>Also installs the local recognition engine:</strong> a private Python, PyTorch and the MolScribe
        model — downloads about 1.5 GB and uses about 1.5 GB once installed. It runs entirely on this computer; images
        never leave it.
      </p>
      <p>{status != null ? installSpaceStatement(status.requiredDiskBytes, status.freeDiskBytes) : "Free space: checking…"}</p>
      {shortOfSpace ? (
        <p className="plugin-manager-unavailable" role="alert">
          There isn’t enough free space for the engine. The plugin will still install; free up space, then use
          Install engine.
        </p>
      ) : null}
    </div>
  );
}

/**
 * What the package declares, shown before it is staged.
 *
 * Everything here is disclosure. There is no permission-by-permission choice: supported permissions
 * take effect together, while a package containing a reserved/unavailable permission is refused whole.
 */
function PackageReview({
  busy,
  currentVersion,
  engine,
  mode,
  subject,
  onCancel,
  onConfirm
}: {
  busy: boolean;
  currentVersion?: string;
  /** Present when installing this plugin also installs the recognition engine. */
  engine?: { kind?: "structureRecognition" | "structureNaming"; status?: EngineRowStatus };
  mode: "install" | "update";
  subject: Pick<PickedPluginPackage, "inspection" | "checksumVerified"> & { selectionMessage?: string };
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { manifest, provenance, unpackedBytes, sourceChecksum } = subject.inspection;
  const unavailablePermissions = getUnavailableDesktopPluginPermissions(manifest);
  const experimental = isOfficialPluginExperimental(manifest.id);
  return (
    <footer className="plugin-manager-review" data-testid="plugin-package-review">
      <div className="plugin-manager-review-body">
        <div className="plugin-manager-name">
          {manifest.name} <span>v{manifest.version}</span>
          {experimental ? (
            <span className="plugin-manager-badge is-experimental" data-testid="plugin-experimental-badge">
              Experimental
            </span>
          ) : null}
        </div>
        {mode === "update" && currentVersion ? (
          <p className="plugin-manager-update-version" data-testid="plugin-update-version">
            Updating v{currentVersion} → v{manifest.version}
          </p>
        ) : null}
        <div className="plugin-manager-id">{manifest.id}</div>
        {subject.selectionMessage ? <p data-testid="plugin-release-selection">{subject.selectionMessage}</p> : null}
        {manifest.description ? <p data-testid="plugin-package-description">{manifest.description}</p> : null}
        {experimental ? (
          <p className="plugin-manager-experimental-note" data-testid="plugin-experimental-note">
            {EXPERIMENTAL_PLUGIN_NOTICE}
          </p>
        ) : null}

        <PermissionList permissions={manifest.permissions} />

        {engine?.kind === "structureNaming" ? <NamingEngineDisclosure status={engine.status} /> : engine ? <RecognitionEngineDisclosure status={engine.status} /> : null}

        {unavailablePermissions.length > 0 ? (
          <p className="plugin-manager-unavailable" data-testid="plugin-package-unavailable" role="alert">
            Cannot install this package: {unavailablePermissions.join(", ")} is reserved for a future
            capability broker and is unavailable in this build.
          </p>
        ) : null}

        <dl className="plugin-manager-provenance">
          <div>
            <dt>Package</dt>
            <dd>
              {formatBytes(unpackedBytes)} unpacked ·{" "}
              {subject.checksumVerified ? "checksum verified" : "no .sha256 sidecar found"}
            </dd>
          </div>
          <div>
            <dt>Built from</dt>
            <dd>
              {provenance.sourceCommit.slice(0, 12)} ({provenance.sourceTree}) · SDK {provenance.sdkVersion}
            </dd>
          </div>
          <div>
            <dt>SHA-256</dt>
            <dd className="plugin-manager-digest">{sourceChecksum}</dd>
          </div>
        </dl>
        {mode === "update" ? (
          <p className="plugin-manager-integrity-note" data-testid="plugin-update-integrity-note">
            The release SHA-256 verifies package integrity; it is not a cryptographic publisher signature.
          </p>
        ) : null}
      </div>
      <div className="plugin-manager-actions">
        <button
          className="plugin-manager-button"
          data-action={mode === "update" ? "cancel-plugin-update" : "cancel-install-package"}
          disabled={busy}
          onClick={onCancel}
          type="button"
        >
          Cancel
        </button>
        <button
          className="plugin-manager-button"
          data-action={mode === "update" ? "confirm-plugin-update" : "confirm-install-package"}
          disabled={busy || unavailablePermissions.length > 0}
          onClick={onConfirm}
          type="button"
        >
          {busy
            ? mode === "update"
              ? "Updating…"
              : "Installing…"
            : unavailablePermissions.length > 0
              ? mode === "update"
                ? "Cannot update"
                : "Cannot install"
              : mode === "update"
                ? "Update"
                : "Install"}
        </button>
      </div>
    </footer>
  );
}

function PluginUpdateStatus({ result }: { result: TimedPluginUpdateCheckResult }) {
  if (result.status === "unavailable") return <p className="plugin-manager-update-status">{PLUGIN_METADATA_UNAVAILABLE_MESSAGE}</p>;
  if (result.status === "incompatible") {
    return <p className="plugin-manager-update-status" data-update-status="incompatible">{result.message}</p>;
  }
  if (result.status === "available") {
    return (
      <p className="plugin-manager-update-status" data-update-status="available">
        Version {result.latestVersion} is available.
      </p>
    );
  }
  if (result.status === "upToDate") {
    const checked = result.checkedAt === undefined ? undefined : new Date(result.checkedAt);
    const time = checked?.toDateString() === new Date().toDateString()
      ? checked.toLocaleTimeString() : checked?.toLocaleString();
    return (
      <p className="plugin-manager-update-status" data-update-status="up-to-date">
        Up to date ({time ? `checked ${time}` : `latest trusted release: v${result.latestVersion}`}).
      </p>
    );
  }
  if (result.status === "failed") {
    return (
      <p className="plugin-manager-update-status is-error" data-update-status="failed" role="alert">
        Update check failed: {result.message}
        <NetworkPackageHelp message={result.message} />
      </p>
    );
  }
  return (
    <p className="plugin-manager-update-status" data-update-status="unsupported">
      No trusted ChemDraft update source is configured for this plugin.
    </p>
  );
}

function NetworkPackageHelp({ message }: { message: string }) {
  return isNetworkDownloadFailure(message)
    ? <span style={{ display: "block" }}>You can also download the package and use Add plugin from package…</span>
    : null;
}

const NO_INSTALLED_PLUGINS: readonly InstalledPluginListEntry[] = [];

function installedRecordName(entry: InstalledPluginListEntry | undefined): string | undefined {
  return entry ? entry.manifest?.name ?? entry.record.name : undefined;
}

/**
 * An installed record that could not load. It is never registered, so it has no Enable toggle, setup or
 * update; the row says why it did not load and offers the same Uninstall as any installed plugin.
 */
function UnloadablePluginRow({
  entry,
  busyOperation,
  onUninstall
}: {
  entry: UnloadableInstalledPluginEntry;
  busyOperation: PluginManagerBusyOperation | undefined;
  onUninstall: (() => void) | undefined;
}) {
  const { record } = entry;
  const uninstalling = busyOperation?.kind === "uninstallPlugin" && busyOperation.pluginId === record.id;
  return (
    <li className="plugin-manager-item" data-plugin-id={record.id} data-load-failed="true">
      <div className="plugin-manager-details">
        <div className="plugin-manager-name">
          {installedRecordName(entry)} <span>v{record.version}</span>
          <span className="plugin-manager-badge">Installed</span>
        </div>
        <div className="plugin-manager-id">{record.id}</div>
        <p className="plugin-manager-load-error" data-load-error={record.id}>
          Could not load: {entry.loadError}
        </p>
      </div>
      <div className="plugin-manager-actions">
        {onUninstall ? (
          <button
            className="plugin-manager-button"
            data-action="uninstall-plugin"
            data-plugin-id={record.id}
            disabled={busyOperation !== undefined}
            onClick={onUninstall}
            type="button"
          >
            {uninstalling ? "Uninstalling…" : "Uninstall"}
          </button>
        ) : null}
      </div>
    </li>
  );
}

function pluginUpdateCheckSummary(
  results: readonly PluginUpdateCheckResult[],
  installedPluginCount: number
): string {
  if (installedPluginCount === 0) {
    return "No installed plugins to check.";
  }

  const metadataNotice = results.some(result => result.status === "unavailable" ||
    (result.status === "available" && result.metadataUnavailable)) ? PLUGIN_METADATA_UNAVAILABLE_MESSAGE : "";

  const available = results.filter((result) => result.status === "available").length;
  const failed = results.filter((result) => result.status === "failed").length;
  const incompatible = results.filter((result) => result.status === "incompatible").length;
  if (available > 0 || failed > 0 || incompatible > 0) {
    const parts: string[] = [];
    if (metadataNotice) parts.push(metadataNotice);
    if (available > 0) {
      parts.push(
        available === 1
          ? "1 plugin update is available."
          : `${available} plugin updates are available.`
      );
    }
    if (failed > 0) {
      parts.push(
        failed === 1
          ? "1 update check failed."
          : `${failed} update checks failed.`
      );
      parts.push("See the plugin list for details.");
    }
    if (incompatible > 0) {
      parts.push(incompatible === 1 ? "1 plugin release is not compatible with this ChemDraft version." : `${incompatible} plugin releases are not compatible with this ChemDraft version.`);
    }
    return parts.join(" ");
  }

  if (metadataNotice) return metadataNotice;
  const supported = results.some((result) => result.status !== "unsupported");
  return supported
    ? "All supported installed plugins are up to date."
    : "No installed plugins have a trusted ChemDraft update source.";
}

function pluginManagerProgressMessage(
  operation: PluginManagerBusyOperation | undefined
): string | undefined {
  if (!operation) return undefined;
  switch (operation.kind) {
    case "pickPackage":
      return "Waiting for plugin package selection…";
    case "installPackage":
      return "Installing and verifying the plugin package…";
    case "prepareOfficialInstall":
      return `Downloading and verifying ${operation.pluginName}…`;
    case "uninstallPlugin":
      return `Uninstalling ${operation.pluginName}…`;
    case "removeRecognitionEngine":
      return "Removing the recognition engine…";
    case "checkUpdates":
      return "Checking installed plugins for updates…";
    case "prepareUpdate":
      return `Downloading and verifying the ${operation.pluginName} update…`;
    case "applyUpdate":
      return `Updating ${operation.pluginName}…`;
  }
}

function withoutMapKey<K, V>(source: ReadonlyMap<K, V>, key: K): ReadonlyMap<K, V> {
  if (!source.has(key)) return source;
  const next = new Map(source);
  next.delete(key);
  return next;
}

/** Declared permissions, displayed without implying that reserved capabilities are currently granted. */
function PermissionList({ permissions }: { permissions: readonly PluginPermission[] }) {
  if (permissions.length === 0) {
    return (
      <p className="plugin-manager-permissions" data-testid="plugin-package-permissions">
        Declares no permissions.
      </p>
    );
  }
  const dangerous = new Set<string>(dangerousPluginPermissions);
  const unavailable = new Set<string>(unavailableDesktopPluginPermissions);
  return (
    <div className="plugin-manager-permissions" data-testid="plugin-package-permissions">
      <span>Declared permissions:</span>
      <ul>
        {permissions.map((permission) => {
          const className = [
            "plugin-manager-permission",
            dangerous.has(permission) ? "is-dangerous" : undefined,
            unavailable.has(permission) ? "is-unavailable" : undefined
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <li className={className} data-permission={permission} key={permission}>
              {permission}
              {unavailable.has(permission) ? " — unavailable in this build" : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ExternalToolConsentRows({
  consents,
  pluginId,
  revoking,
  onRevoke
}: {
  consents: readonly ExternalToolConsent[];
  pluginId: string;
  revoking: string | undefined;
  onRevoke: (tool: "claude" | "codex", pluginId: string) => void;
}) {
  const granted = consents.filter((consent) => consent.pluginId === pluginId && consent.granted);
  if (granted.length === 0) return null;
  return (
    <div className="plugin-manager-external-tool-access" data-testid="plugin-external-tool-access">
      {granted.map((consent) => {
        const label = consent.tool === "claude" ? "Claude Code (Anthropic)" : "Codex (OpenAI)";
        const key = `${pluginId}\0${consent.tool}`;
        return (
          <div className="plugin-manager-package-actions" data-tool={consent.tool} key={consent.tool}>
            <p className="plugin-manager-update-status">AI tool access: {label}: allowed</p>
            <button
              className="plugin-manager-button"
              data-action="revoke-external-tool-consent"
              data-plugin-id={pluginId}
              data-tool={consent.tool}
              disabled={revoking === key}
              onClick={() => onRevoke(consent.tool, pluginId)}
              type="button"
            >
              {revoking === key ? "Revoking…" : "Revoke"}
            </button>
          </div>
        );
      })}
    </div>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function messageOf(cause: unknown): string {
  if (cause instanceof Error) return cause.message;
  // Tauri command rejections arrive as plain `{ code, message }` objects, not Error instances.
  if (typeof cause === "object" && cause !== null && typeof (cause as { message?: unknown }).message === "string") {
    return (cause as { message: string }).message;
  }
  return String(cause);
}
