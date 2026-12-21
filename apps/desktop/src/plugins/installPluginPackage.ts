/**
 * Install and uninstall a built plugin package (M36, ADR-0029 §6 as amended).
 *
 * ```text
 * pick zip ─▶ verify .sha256 + every entry's CRC ─▶ parse manifest ─▶ (UI displays permissions)
 *          ─▶ stage into app data ─▶ load from the app's OWN origin ─▶ handshake ─▶ register ─▶ record
 * ```
 *
 * ## Two ideas carry this module
 *
 * **1. Install proves the plugin runs before claiming it is installed.** Staging bytes is not installing:
 * a package can be perfectly well-formed on disk and still be unloadable (an incompatible `apiVersion`,
 * a protocol mismatch, an entry that throws on import). So install *awaits the worker handshake* and
 * rolls the staging directory back if anything fails. "Never half-loading" (the M36 acceptance
 * criterion) is not a promise about care; it is this rollback.
 *
 * **2. Every failure is fail-closed and loud.** Checksum mismatch, malformed/missing manifest, version
 * incompatibility, duplicate id, and traversal entries each refuse the install with a message that says
 * what was wrong. None of them leaves state behind.
 *
 * ## Permissive for capabilities this build actually implements, per ADR-0029 §3
 *
 * Available declared permissions are **auto-granted and merely displayed**. There is no consent gate here
 * and no signature check anywhere: the checksum is integrity only. A reserved permission with no safe
 * desktop broker is rejected rather than advertised as granted. The host still builds the capability
 * context strictly from the manifest, so an undeclared capability is simply never available to the worker
 * — that is enforcement by construction rather than by prompting.
 */

import {
  PluginApiVersion,
  isPluginApiVersionCompatible,
  parsePackagedPluginManifest,
  type PackagedPluginProvenance,
  type PluginManifest
} from "@chemdraft/plugin-api";
import type { PluginAppHandoffProvenance } from "@chemdraft/plugin-host";

import {
  getUnavailableDesktopPluginPermissions,
  type DesktopPluginRuntime
} from "./createPluginRuntime";
import {
  assertInstalledPluginStagedPath,
  installedPluginPackagesRoot,
  installedPluginStagedBaseUrl,
  installedPluginStagingDir,
  installedPluginUpdateStagingDir
} from "./installedPluginPaths";
import {
  InstalledPluginCatalogUnreadableError,
  createInstalledPluginRecord,
  readInstalledPluginCatalog,
  readInstalledPluginRecordsForWrite,
  saveInstalledPluginRecords,
  withInstalledPluginCatalogLock,
  withInstalledPluginRecord,
  withoutInstalledPluginRecord,
  type InstalledPluginCatalog,
  type InstalledPluginRecord
} from "./installedPluginStore";
import { loadPackagedPlugin, type PackagedPluginDescriptor } from "./loadPackagedPlugin";
import type { BundledPluginDescriptor } from "./registerBundledPlugins";
import {
  PluginPackageError,
  PluginPackageErrorCodes,
  assertDigestMatchesChecksum,
  parseChecksumSidecar,
  readPluginPackageArchive,
  sha256Hex,
  tightenPluginPackageLimits,
  type PluginPackageArchiveLimits,
  type PluginPackageEntry
} from "./pluginPackageArchive";
import { writeFileInPieces, type PluginStagingFs } from "./pluginStagingFs";
import { comparePluginVersions } from "./pluginVersion";
import { releaseBytes } from "./releasePackageBuffers";
import { deletePersistentPluginStorage } from "./pluginStorage";
import { runInstalledPluginSetup } from "./pluginSetup";

/** Stable codes for the install-level failures (the archive's own codes live in the archive module). */
export const PluginInstallErrorCodes = {
  ManifestMissing: "PLUGIN_INSTALL_MANIFEST_MISSING",
  ManifestInvalid: "PLUGIN_INSTALL_MANIFEST_INVALID",
  ManifestTooLarge: "PLUGIN_INSTALL_MANIFEST_TOO_LARGE",
  EntryMissing: "PLUGIN_INSTALL_ENTRY_MISSING",
  IncompatibleApiVersion: "PLUGIN_INSTALL_INCOMPATIBLE_API_VERSION",
  DuplicateId: "PLUGIN_INSTALL_DUPLICATE_ID",
  LoadFailed: "PLUGIN_INSTALL_LOAD_FAILED",
  UpdateIdMismatch: "PLUGIN_UPDATE_ID_MISMATCH",
  UpdateVersionNotNewer: "PLUGIN_UPDATE_VERSION_NOT_NEWER",
  UpdateStateChanged: "PLUGIN_UPDATE_STATE_CHANGED",
  UpdateFailed: "PLUGIN_UPDATE_FAILED",
  /** The installed-plugin list exists but could not be read or trusted; nothing was written. */
  CatalogUnreadable: "PLUGIN_CATALOG_UNREADABLE",
  UninstallHandoffConsentClearFailed: "PLUGIN_UNINSTALL_HANDOFF_CONSENT_CLEAR_FAILED",
  UninstallExternalToolConsentClearFailed: "PLUGIN_UNINSTALL_EXTERNAL_TOOL_CONSENT_CLEAR_FAILED",
  UninstallStorageDeleteFailed: "PLUGIN_UNINSTALL_STORAGE_DELETE_FAILED",
  Unsupported: "PLUGIN_INSTALL_UNSUPPORTED"
} as const;

export type PluginInstallErrorCode = (typeof PluginInstallErrorCodes)[keyof typeof PluginInstallErrorCodes];

export class PluginInstallError extends Error {
  readonly code: PluginInstallErrorCode;

  constructor(code: PluginInstallErrorCode, message: string) {
    super(message);
    this.name = "PluginInstallError";
    this.code = code;
  }
}

export function isCommittedUninstallError(error: unknown): error is PluginInstallError {
  return error instanceof PluginInstallError && (
    error.code === PluginInstallErrorCodes.UninstallStorageDeleteFailed ||
    error.code === PluginInstallErrorCodes.UninstallHandoffConsentClearFailed ||
    error.code === PluginInstallErrorCodes.UninstallExternalToolConsentClearFailed
  );
}

/**
 * Whether a package's saved permissions (app handoff, external tools) are bound to one install. The
 * install ID that carries that binding is shared by both: it is recorded as `handoffInstallId`. An
 * update that drops either permission takes a new ID, so a saved decision for the dropped one can
 * never apply again, whether or not deleting its rows succeeded.
 */
function bindsPermissionsToInstall(manifest: PluginManifest): boolean {
  return manifest.permissions.includes("apps.handoff") || manifest.permissions.includes("assistant.run");
}

/**
 * What a package says about itself, proven readable but not yet staged.
 *
 * This is the value the install UI renders: it exists as a distinct step so the user can be *shown* the
 * plugin's name, version, description and declared permissions. Displaying them is the whole of ADR-0029
 * §3's transparency requirement — there is no accept/deny gate to attach to it.
 */
export interface PluginPackageInspection {
  manifest: PluginManifest;
  provenance: PackagedPluginProvenance;
  /** SHA-256 of the archive itself. */
  sourceChecksum: string;
  entries: readonly PluginPackageEntry[];
  /** Total unpacked size, for display. */
  unpackedBytes: number;
}

const discardedInspections = new WeakSet<PluginPackageInspection>();

/**
 * Give back the memory a package inspection holds: every unpacked file, emptied at once where the
 * engine can (`releasePackageBuffers.ts`), and the inspection marked used up. Idempotent and never
 * throws. Call it on every way a review can end: Cancel, a replaced or closed dialog, a refusal, a
 * failure and a finished install. Install and update call it themselves when they return or throw, so
 * a caller that handed a package to one of them need not.
 *
 * A discarded inspection can no longer be installed: its files are gone, and writing the emptied
 * buffers would stage empty files, so install refuses it by name instead. Where the engine cannot
 * empty buffers the inspection is still marked used, so the behavior does not depend on the webview.
 */
export function discardPluginPackageInspection(inspection: PluginPackageInspection | null | undefined): void {
  if (!inspection) return;
  discardedInspections.add(inspection);
  for (const entry of inspection.entries) releaseBytes(entry.bytes);
}

function assertInspectionUsable(inspection: PluginPackageInspection): void {
  if (discardedInspections.has(inspection)) {
    throw new PluginInstallError(
      PluginInstallErrorCodes.Unsupported,
      `The package for "${inspection.manifest.id}" was already used or closed, so its files are no longer held. ` +
        "Choose the package again."
    );
  }
}

export const PACKAGE_MANIFEST_FILE = "manifest.json";

/**
 * The largest `manifest.json` a package may carry, in bytes. The native side reads an installed
 * manifest only up to this size (`MAX_MANIFEST_BYTES` in `src-tauri/src/app_handoff/catalog.rs`); the
 * two values must stay equal.
 */
export const MAX_PLUGIN_MANIFEST_BYTES = 1024 * 1024;

/**
 * Read, verify and describe a package without touching disk.
 *
 * Ordering matters and is deliberate: integrity is proven **before** the manifest is believed, and the
 * manifest is validated **before** anything is staged. A package that fails here has cost nothing.
 */
export async function inspectPluginPackage(options: {
  zipBytes: Uint8Array;
  /** Contents of the adjacent `.sha256`, when the picker found one. Integrity only (ADR-0029 §4). */
  sidecar?: string;
  hostApiVersion?: string;
  /** Tests only: small injected archive limits. They can only tighten the defaults, never loosen them. */
  limits?: Readonly<PluginPackageArchiveLimits>;
}): Promise<PluginPackageInspection> {
  const { zipBytes, sidecar, hostApiVersion = PluginApiVersion } = options;
  const limits = tightenPluginPackageLimits(options.limits);

  // 1. Integrity. The sidecar covers the whole archive when present; `readPluginPackageArchive` then
  //    proves every entry against the archive's own CRC-32 regardless of whether a sidecar existed.
  //    The package is hashed once; that digest is both compared with the sidecar and recorded.
  const expectedChecksum = sidecar === undefined ? undefined : parseChecksumSidecar(sidecar);
  const sourceChecksum = await sha256Hex(zipBytes);
  if (expectedChecksum !== undefined) {
    assertDigestMatchesChecksum(sourceChecksum, expectedChecksum);
  }
  const entries = await readPluginPackageArchive(zipBytes, limits);
  try {
    return reviewUnpackedPackage(entries, sourceChecksum, hostApiVersion);
  } catch (error: unknown) {
    // Refused after unpacking (no manifest, bad manifest, missing entry, incompatible API): nothing
    // will ever stage these files, so give them back now.
    for (const entry of entries) releaseBytes(entry.bytes);
    throw error;
  }
}

function reviewUnpackedPackage(
  entries: readonly PluginPackageEntry[],
  sourceChecksum: string,
  hostApiVersion: string
): PluginPackageInspection {
  // 2. The manifest, held to exactly the schema a bundled plugin faces.
  const manifestEntry = entries.find((entry) => entry.path === PACKAGE_MANIFEST_FILE);
  if (!manifestEntry) {
    throw new PluginInstallError(
      PluginInstallErrorCodes.ManifestMissing,
      `This package contains no ${PACKAGE_MANIFEST_FILE}, so it is not a ChemDraft plugin package.`
    );
  }

  if (manifestEntry.bytes.byteLength > MAX_PLUGIN_MANIFEST_BYTES) {
    throw new PluginInstallError(
      PluginInstallErrorCodes.ManifestTooLarge,
      `This package's ${PACKAGE_MANIFEST_FILE} is ${manifestEntry.bytes.byteLength} bytes; ChemDraft accepts at most ` +
        `${MAX_PLUGIN_MANIFEST_BYTES} bytes.`
    );
  }

  let packaged;
  try {
    packaged = parsePackagedPluginManifest(JSON.parse(new TextDecoder().decode(manifestEntry.bytes)));
  } catch (cause: unknown) {
    throw new PluginInstallError(
      PluginInstallErrorCodes.ManifestInvalid,
      `This package's ${PACKAGE_MANIFEST_FILE} is not valid: ${cause instanceof Error ? cause.message : String(cause)}`
    );
  }

  // 3. The entry the manifest points at must actually be in the package.
  if (!entries.some((entry) => entry.path === packaged.manifest.entry)) {
    throw new PluginInstallError(
      PluginInstallErrorCodes.EntryMissing,
      `This package's manifest names "${packaged.manifest.entry}" as its entry point, but the package does ` +
        "not contain that file."
    );
  }

  // 4. Version compatibility, checked up front for a clear message and to avoid staging megabytes we are
  //    going to reject. The worker handshake re-checks this at load and is the authority — a manifest
  //    can claim anything, so this is the courtesy, not the guarantee.
  if (!isPluginApiVersionCompatible(packaged.manifest.apiVersion, hostApiVersion)) {
    throw new PluginInstallError(
      PluginInstallErrorCodes.IncompatibleApiVersion,
      `This plugin requires ChemDraft plugin API "${packaged.manifest.apiVersion}", but this build provides ` +
        `${hostApiVersion}. Refusing to install it.`
    );
  }

  return {
    manifest: packaged.manifest,
    provenance: packaged.provenance,
    sourceChecksum,
    entries,
    unpackedBytes: entries.reduce((total, entry) => total + entry.bytes.byteLength, 0)
  };
}

export interface InstallPluginPackageOptions {
  runtime: DesktopPluginRuntime;
  fs: PluginStagingFs;
  inspection: PluginPackageInspection;
  provenance?: PluginAppHandoffProvenance;
  /** Origin the staged package is served from — the app's own. Defaults to the document's origin. */
  origin?: string;
  hostApiVersion?: string;
  /** Injectable for tests; production uses `loadPackagedPlugin`'s real module Worker. */
  createWorker?: (entryUrl: URL) => import("@chemdraft/plugin-api").PluginWorkerHandle;
  installedAt?: Date;
  /** Existing bundled descriptor with the same id, restored if the replacement transaction fails. */
  replaces?: BundledPluginDescriptor;
}

export interface InstalledPlugin {
  record: InstalledPluginRecord;
  descriptor: PackagedPluginDescriptor;
}

export interface UpdateInstalledPluginPackageOptions {
  runtime: DesktopPluginRuntime;
  fs: PluginStagingFs;
  current: InstalledPluginCatalogEntry;
  inspection: PluginPackageInspection;
  provenance?: PluginAppHandoffProvenance;
  /** The disabled preference is independent of the install record and must survive unchanged. */
  disabled: boolean;
  origin?: string;
  hostApiVersion?: string;
  createWorker?: (entryUrl: URL) => import("@chemdraft/plugin-api").PluginWorkerHandle;
  installedAt?: Date;
  /** Bundled copy currently shadowed by the install, used only for an exceptional rollback. */
  replaces?: BundledPluginDescriptor;
}

/**
 * Stage, load, register and record a package.
 *
 * Every step after staging is guarded by a rollback: if the plugin cannot load, the staging directory is
 * removed and no record is written, so a failed install is indistinguishable from one that never
 * happened.
 */
export async function installPluginPackage(options: InstallPluginPackageOptions): Promise<InstalledPlugin> {
  assertInspectionUsable(options.inspection);
  try {
    // The whole install is one read-modify-write of the list: an overlapping install, update or
    // uninstall that read the list before this one saved would otherwise drop this record.
    return await withInstalledPluginCatalogLock(() => installInspectedPackage(options));
  } finally {
    // Installed, refused or failed, the package's files are not needed again: a retry picks it again.
    discardPluginPackageInspection(options.inspection);
  }
}

async function installInspectedPackage(options: InstallPluginPackageOptions): Promise<InstalledPlugin> {
  const { runtime, fs, inspection, hostApiVersion = PluginApiVersion, createWorker, installedAt } = options;
  const pluginId = inspection.manifest.id;

  assertInstallPermissionsAvailable(inspection.manifest);
  // The only read of the list. The final save writes this snapshot plus the new record, so nothing
  // after staging can fail on a list read and leave staged files or a live registration behind.
  const records = await assertInstallable(fs, pluginId);

  const stagingDir = installedPluginStagingDir(pluginId);
  // A reinstall of a *failed* install could leave a partial directory behind; start from nothing so the
  // staged tree always corresponds to exactly one package.
  await fs.removeDir(stagingDir);

  let descriptor: PackagedPluginDescriptor | undefined;
  let record: InstalledPluginRecord;
  let replacementRegistered = false;
  try {
    await stagePluginEntries(fs, stagingDir, inspection.entries);

    record = createInstalledPluginRecord({
      id: pluginId,
      version: inspection.manifest.version,
      name: inspection.manifest.name,
      sourceChecksum: inspection.sourceChecksum,
      installedAt,
      provenance: options.provenance,
      handoffInstallId: bindsPermissionsToInstall(inspection.manifest) ? crypto.randomUUID() : undefined
    });
    descriptor = await loadAndRegisterInstalledPlugin({
      runtime,
      manifest: inspection.manifest,
      record,
      origin: options.origin,
      hostApiVersion,
      createWorker,
      replaces: options.replaces
    });
    replacementRegistered = true;

    await saveInstalledPluginRecords(fs, withInstalledPluginRecord(records, record));
    trackInstalledDescriptor(runtime, descriptor);
  } catch (cause: unknown) {
    // Roll back to "never installed": drop the staged bytes and any registration we managed to make.
    await safelyRemove(fs, stagingDir);
    descriptor?.deactivate?.();
    try {
      if (replacementRegistered && runtime.host.getPlugin(pluginId)) {
        runtime.unregisterPlugin(pluginId);
      }
      if (replacementRegistered && options.replaces) {
        options.replaces.activate?.();
        runtime.registerPlugin(options.replaces.manifest, options.replaces.options);
      }
    } catch (rollbackFailure: unknown) {
      // Rollback itself failed, so the bundled plugin this install replaced is now registered
      // nowhere and silently disappears until the next reload. Nothing here can repair that, but it
      // must not be invisible: surface it alongside the install error being thrown below.
      runtime.panels.reportDiagnostic(
        "installed-plugin-rollback-failed",
        `Restoring the bundled plugin "${pluginId}" after a failed install did not succeed; it is unavailable until the app is reloaded: ${
          rollbackFailure instanceof Error ? rollbackFailure.message : String(rollbackFailure)
        }`
      );
    }
    throw asInstallError(cause, pluginId);
  }
  return { record, descriptor };
}

/**
 * Replace an installed package without ever overwriting its active files in place.
 *
 * The candidate is written to its final checksum-addressed directory and handshaken there. The old
 * directory, descriptor, and record remain authoritative until both the runtime replacement and the
 * atomic record write succeed. A failed commit restores the still-live old registration.
 */
export async function updateInstalledPluginPackage(
  options: UpdateInstalledPluginPackageOptions
): Promise<InstalledPlugin> {
  assertInspectionUsable(options.inspection);
  try {
    return await withInstalledPluginCatalogLock(() => updateInspectedPackage(options));
  } finally {
    discardPluginPackageInspection(options.inspection);
  }
}

async function updateInspectedPackage(options: UpdateInstalledPluginPackageOptions): Promise<InstalledPlugin> {
  const {
    runtime,
    fs,
    current,
    inspection,
    disabled,
    hostApiVersion = PluginApiVersion,
    createWorker,
    installedAt
  } = options;
  const pluginId = current.record.id;

  assertInstallPermissionsAvailable(inspection.manifest);
  assertInstalledPluginStagedPath(current.record.stagedPath);
  if (current.manifest.id !== pluginId || inspection.manifest.id !== pluginId) {
    throw new PluginInstallError(
      PluginInstallErrorCodes.UpdateIdMismatch,
      `The update package is for "${inspection.manifest.id}", but the installed plugin is "${pluginId}". ` +
        "Refusing to replace a different plugin."
    );
  }
  let comparison: number;
  try {
    comparison = comparePluginVersions(inspection.manifest.version, current.record.version);
  } catch (cause: unknown) {
    throw new PluginInstallError(
      PluginInstallErrorCodes.UpdateVersionNotNewer,
      `ChemDraft could not compare plugin versions "${current.record.version}" and ` +
        `"${inspection.manifest.version}": ${cause instanceof Error ? cause.message : String(cause)}`
    );
  }
  if (comparison <= 0) {
    throw new PluginInstallError(
      PluginInstallErrorCodes.UpdateVersionNotNewer,
      `Plugin version ${inspection.manifest.version} is not newer than installed version ` +
        `${current.record.version}.`
    );
  }

  // The commit step rewrites the list. Refuse now rather than after staging and swapping the
  // runtime, when the failure would leave a live plugin with no record pointing at its files. This is
  // the only read: the commit saves this snapshot with the new record, under the same lock.
  const records = await readCatalogForWrite(fs);
  const persisted = records.find((record) => record.id === pluginId);
  if (
    !persisted ||
    persisted.version !== current.record.version ||
    persisted.stagedPath !== current.record.stagedPath ||
    persisted.sourceChecksum !== current.record.sourceChecksum ||
    persisted.handoffInstallId !== current.record.handoffInstallId
  ) {
    throw new PluginInstallError(
      PluginInstallErrorCodes.UpdateStateChanged,
      `The installed record for "${pluginId}" changed after the update check. Check again before updating.`
    );
  }

  const candidatePath = installedPluginUpdateStagingDir(inspection.sourceChecksum);
  const conflictsWithInstalledPath = records.some((record) => {
    try {
      const installedPath = assertInstalledPluginStagedPath(record.stagedPath).toLowerCase();
      const normalizedCandidatePath = candidatePath.toLowerCase();
      return (
        normalizedCandidatePath === installedPath ||
        normalizedCandidatePath.startsWith(`${installedPath}/`) ||
        installedPath.startsWith(`${normalizedCandidatePath}/`)
      );
    } catch {
      // A malformed or legacy reserved-path record makes the ownership of this namespace ambiguous.
      // Fail closed rather than staging bytes where another uninstall could recursively remove them.
      return true;
    }
  });
  if (conflictsWithInstalledPath) {
    throw new PluginInstallError(
      PluginInstallErrorCodes.UpdateStateChanged,
      `The update staging path for "${pluginId}" conflicts with an installed package. Refusing to overwrite it.`
    );
  }

  // Debris from a failed pre-commit attempt is never authoritative; the catalog proves that no
  // installed plugin owns this content-addressed directory.
  await fs.removeDir(candidatePath);

  let candidate: PackagedPluginDescriptor | undefined;
  let candidateRegistered = false;
  // Whether the superseded descriptor has been deactivated yet; rollback must not re-activate a
  // descriptor that is still live.
  let oldDescriptorTornDown = false;
  // Whether the catalog now names `candidatePath`. Once it does the update has succeeded, and the
  // failure path must not delete that directory — the record would be left pointing at nothing.
  let committed = false;
  try {
    await stagePluginEntries(fs, candidatePath, inspection.entries);
    const dropsHandoff = current.manifest.permissions.includes("apps.handoff") &&
      !inspection.manifest.permissions.includes("apps.handoff");
    // External tools need assistant.run and native.execute, and the manifest schema refuses
    // assistant.run without native.execute: dropping either drops assistant.run.
    const dropsExternalTools = current.manifest.permissions.includes("assistant.run") &&
      !inspection.manifest.permissions.includes("assistant.run");
    let handoffInstallId: string | undefined;
    if (bindsPermissionsToInstall(inspection.manifest)) {
      // Match the native fallback for records written before the install ID was introduced.
      handoffInstallId =
        bindsPermissionsToInstall(current.manifest) && !dropsHandoff && !dropsExternalTools
          ? persisted.handoffInstallId ?? `legacy:${persisted.installedAt}:${persisted.sourceChecksum}`
          : crypto.randomUUID();
    }
    const record = createInstalledPluginRecord({
      id: pluginId,
      version: inspection.manifest.version,
      name: inspection.manifest.name,
      sourceChecksum: inspection.sourceChecksum,
      stagedPath: candidatePath,
      installedAt,
      provenance: options.provenance,
      handoffInstallId
    });
    candidate = buildInstalledDescriptor({
      manifest: inspection.manifest,
      record,
      origin: options.origin,
      hostApiVersion,
      createWorker
    });
    await candidate.bridge.whenReady();

    // Consent rows are cleared only after the catalog names the replacement (below): a failed
    // commit keeps the installed version, so it must keep that version's remembered choices too.
    if (!disabled) {
      closePluginPanels(runtime, pluginId);
      runtime.replacePlugin(pluginId, candidate.manifest, candidate.options, record);
      candidateRegistered = true;
    }

    await saveInstalledPluginRecords(fs, withInstalledPluginRecord(records, record));
    committed = true;
    // From here the candidate is the install: an uninstall queued behind this update must tear down
    // its worker and directory, not the superseded ones its caller saw.
    trackInstalledDescriptor(runtime, candidate);

    // Everything below is post-commit bookkeeping on an update that has already succeeded. It is
    // fenced off from the failure path because that path deletes `candidatePath` and rolls the
    // runtime back to a directory this function is about to delete — both wrong once the catalog
    // names the new one. Even `reportDiagnostic` can throw, so the fence wraps the handlers too.
    try {
      try {
        current.descriptor?.deactivate?.();
        if (!current.descriptor) options.replaces?.deactivate?.();
        oldDescriptorTornDown = true;
      } catch (teardownFailure: unknown) {
        runtime.panels.reportDiagnostic(
          "installed-plugin-update-old-worker-teardown-failed",
          `Plugin "${pluginId}" updated to ${record.version}, but the previous worker did not tear down ` +
            `cleanly: ${teardownFailure instanceof Error ? teardownFailure.message : String(teardownFailure)}`
        );
      }

      // The new install ID already stops any leftover row from applying, so a failed clear is only
      // reported: the update stands, and the rows are deleted to keep the saved list tidy.
      if (dropsHandoff || dropsExternalTools) {
        try {
          await runtime.appHandoffConsents?.clearPlugin(pluginId);
        } catch (clearFailure: unknown) {
          runtime.panels.reportDiagnostic(
            "installed-plugin-update-handoff-consent-clear-failed",
            `Plugin "${pluginId}" updated to ${record.version}${dropsHandoff ? " without app handoff" : ""}, but its saved app handoff ` +
              `choices could not be deleted: ${clearFailure instanceof Error ? clearFailure.message : String(clearFailure)}`
          );
        }
      }
      if (dropsExternalTools) {
        try {
          await runtime.externalTools.consentClearPlugin(pluginId);
        } catch (clearFailure: unknown) {
          runtime.panels.reportDiagnostic(
            "installed-plugin-update-external-tool-consent-clear-failed",
            `Plugin "${pluginId}" updated to ${record.version} without external tools, but its saved ` +
              `external-tool choices could not be deleted: ${clearFailure instanceof Error ? clearFailure.message : String(clearFailure)}`
          );
        }
      }

      try {
        await fs.removeDir(current.record.stagedPath);
      } catch (cleanupFailure: unknown) {
        runtime.panels.reportDiagnostic(
          "installed-plugin-update-cleanup-failed",
          `Plugin "${pluginId}" updated to ${record.version}, but its previous package directory could not be ` +
            `removed: ${cleanupFailure instanceof Error ? cleanupFailure.message : String(cleanupFailure)}`
        );
      }
    } catch {
      // The diagnostic channel itself failed. The update stands; there is nowhere left to report to.
    }
    if (disabled) {
      try {
        candidate.deactivate?.();
      } catch (error) {
        console.error(`Plugin "${pluginId}" updated, but its disabled worker did not tear down.`, error);
      }
    }
    return { record, descriptor: candidate };
  } catch (cause: unknown) {
    if (candidateRegistered && candidate) {
      try {
        if (current.descriptor) {
          // Only re-activate what was actually torn down. Before the teardown step the old
          // descriptor is still live, and activating it twice can throw — which would abort the
          // rollback and leave the host registered against a candidate whose directory is about to
          // be deleted.
          if (oldDescriptorTornDown) {
            current.descriptor.activate?.();
          }
          runtime.replacePlugin(pluginId, current.manifest, current.descriptor.options, persisted);
        } else if (options.replaces) {
          if (oldDescriptorTornDown) {
            options.replaces.activate?.();
          }
          runtime.replacePlugin(pluginId, options.replaces.manifest, options.replaces.options);
        } else if (runtime.host.getPlugin(pluginId)) {
          runtime.unregisterPlugin(pluginId);
        }
      } catch (rollbackFailure: unknown) {
        // The restore failed, so the host is still registered against the candidate — whose
        // directory is deleted a few lines below. Leaving that registration in place gives the
        // session a plugin backed by no files; dropping it degrades to "absent until reload".
        try {
          if (runtime.host.getPlugin(pluginId)) {
            runtime.unregisterPlugin(pluginId);
          }
        } catch {
          // Nothing further to try; the diagnostic below is the user's signal to reload.
        }
        runtime.panels.reportDiagnostic(
          "installed-plugin-update-rollback-failed",
          `Restoring plugin "${pluginId}" after a failed update did not succeed; reload ChemDraft before ` +
            `using it: ${rollbackFailure instanceof Error ? rollbackFailure.message : String(rollbackFailure)}`
        );
      }
    }
    candidate?.deactivate?.();
    if (!committed) {
      // Guarded: after the commit this directory is the live payload the catalog names.
      await safelyRemove(fs, candidatePath);
    }
    throw asUpdateError(cause, pluginId);
  }
}

/**
 * The descriptor of each id's current install, per runtime: the one the last committed install,
 * update or startup load produced. An uninstall resolves its worker here, inside the list queue,
 * rather than trusting the descriptor its caller captured before waiting: an update of the same id
 * that ran first replaced that descriptor, and tearing down the old one would leave the new worker
 * running.
 */
const currentInstalledDescriptors = new WeakMap<DesktopPluginRuntime, Map<string, PackagedPluginDescriptor>>();

function trackInstalledDescriptor(
  runtime: DesktopPluginRuntime,
  descriptor: PackagedPluginDescriptor,
  options: { unlessSuperseded?: boolean } = {}
): void {
  let byId = currentInstalledDescriptors.get(runtime);
  if (!byId) {
    byId = new Map();
    currentInstalledDescriptors.set(runtime, byId);
  }
  const id = descriptor.manifest.id;
  const existing = byId.get(id);
  // A startup load runs outside the queue; it must not displace a descriptor that a later update
  // committed for a different package directory. A reload of the same directory (StrictMode's second
  // effect run) does replace it.
  if (
    options.unlessSuperseded &&
    existing &&
    existing.installedRecord?.stagedPath !== descriptor.installedRecord?.stagedPath
  ) {
    return;
  }
  byId.set(id, descriptor);
}

function currentInstalledDescriptor(
  runtime: DesktopPluginRuntime,
  pluginId: string
): PackagedPluginDescriptor | undefined {
  return currentInstalledDescriptors.get(runtime)?.get(pluginId);
}

function forgetInstalledDescriptor(runtime: DesktopPluginRuntime, pluginId: string): void {
  currentInstalledDescriptors.get(runtime)?.delete(pluginId);
}

/**
 * Build a descriptor for an already-staged package, pointed at the app's own origin.
 *
 * Cheap and synchronous: the bridge creates its worker lazily, so a plugin that is merely *listed* — or
 * installed but disabled — costs nothing until something actually runs it. This is why a disabled
 * install can still be re-enabled: its descriptor (and therefore its real command handlers) exists all
 * along, and only the host registration comes and goes.
 */
function buildInstalledDescriptor(options: {
  manifest: PluginManifest;
  record: InstalledPluginRecord;
  origin?: string;
  hostApiVersion: string;
  createWorker?: (entryUrl: URL) => import("@chemdraft/plugin-api").PluginWorkerHandle;
}): PackagedPluginDescriptor {
  const { manifest, hostApiVersion, createWorker } = options;
  const origin = options.origin ?? defaultOrigin();
  if (!origin) {
    throw new PluginInstallError(
      PluginInstallErrorCodes.Unsupported,
      "This environment has no document origin, so a staged plugin package cannot be served to a worker."
    );
  }

  const descriptor = loadPackagedPlugin(
    {
      baseUrl: installedPluginStagedBaseUrl(options.record.stagedPath, origin),
      // Re-serialized rather than passed through: `loadPackagedPlugin` re-parses, so the manifest that
      // governs the load is the package's own document, not a value this module could have edited.
      manifest: JSON.parse(JSON.stringify(toPackagedDocument(manifest, options)))
    },
    { hostApiVersion, createWorker }
  );
  descriptor.installedRecord = options.record;
  return descriptor;
}

/**
 * Load an already-staged package from the app's own origin and register it.
 *
 * The `whenReady()` await is the load-bearing line: it forces M34's `ready` handshake now, so an
 * `apiVersion`/protocol-incompatible package fails *here* — before the plugin is registered and before
 * its commands ever reach a menu — instead of at first invocation.
 */
async function loadAndRegisterInstalledPlugin(options: {
  runtime: DesktopPluginRuntime;
  manifest: PluginManifest;
  record: InstalledPluginRecord;
  origin?: string;
  hostApiVersion: string;
  createWorker?: (entryUrl: URL) => import("@chemdraft/plugin-api").PluginWorkerHandle;
  replaces?: BundledPluginDescriptor;
}): Promise<PackagedPluginDescriptor> {
  const descriptor = buildInstalledDescriptor(options);
  try {
    await descriptor.bridge.whenReady();
    registerReplacing(options.runtime, descriptor, options.replaces);
    return descriptor;
  } catch (error) {
    descriptor.deactivate?.();
    throw error;
  }
}

/**
 * Register a plugin, replacing any existing registration of the same id.
 *
 * That existing registration is the **bundled** copy: a package is built from a plugin whose id it
 * keeps, so installing `mass-fragment-demo-0.0.0.zip` on a build that already bundles the mass
 * analyzer is the normal case, not an error. The host keys plugins by id and refuses a duplicate
 * registration, so the installed copy takes the id over — and {@link uninstallPlugin} hands it back.
 *
 * The handshake has already passed by the time this runs, so the bundled copy is only dropped once the
 * replacement is known to work.
 */
function registerReplacing(
  runtime: DesktopPluginRuntime,
  descriptor: PackagedPluginDescriptor,
  replaces?: BundledPluginDescriptor
): void {
  // Through the runtime (not the bare host), so an installed plugin's toolset contributions are
  // staged — ui.toolbar gate, duplicate rejection, whole-plugin rollback — like any other plugin's.
  runtime.replacePlugin(descriptor.manifest.id, descriptor.manifest, descriptor.options, descriptor.installedRecord);
  // Only tear the old worker down after the new registration has committed. `replacePlugin` restores
  // the previous registration if staging the replacement throws, so this ordering is the transaction.
  replaces?.deactivate?.();
}

/** Reload every recorded install at startup. */
export async function loadInstalledPlugins(options: {
  runtime: DesktopPluginRuntime;
  fs: PluginStagingFs;
  origin?: string;
  hostApiVersion?: string;
  disabledIds?: ReadonlySet<string>;
  createWorker?: (entryUrl: URL) => import("@chemdraft/plugin-api").PluginWorkerHandle;
  replacements?: readonly BundledPluginDescriptor[];
  signal?: AbortSignal;
}): Promise<{
  installed: readonly InstalledPluginCatalogEntry[];
  failures: readonly InstalledPluginFailure[];
  /** Present when the installed-plugin list could not be read or trusted. Nothing was written. */
  catalogFailure?: InstalledPluginCatalogFailure;
}> {
  const { runtime, fs, hostApiVersion = PluginApiVersion, disabledIds = new Set<string>(), createWorker } = options;
  // Read and sweep under the list lock, so the sweep never runs between an update staging its
  // candidate directory and saving the record that names it.
  const catalog = await withInstalledPluginCatalogLock(async () => {
    const read = await readInstalledPluginCatalog(fs);
    // Reclaim directories left by a failed update or an incomplete cleanup. Safe before loading: the
    // catalog just read is what defines "live", and the sweep declines to act on an untrusted one.
    await pruneOrphanedPluginPackages(fs, read);
    return read;
  });
  const records = catalog.records;
  // An unreadable list would otherwise make every installed plugin silently look absent. Report why;
  // whatever records did parse still load below, and nothing is written.
  const catalogFailure: InstalledPluginCatalogFailure | undefined =
    catalog.status === "unreadable"
      ? {
          reason: catalog.reason ?? "the file could not be trusted",
          message:
            `Cannot read the installed-plugin list: ${catalog.reason ?? "the file could not be trusted"}. ` +
            "Installed plugins it names may be missing until it can be read; it was left as it is."
        }
      : undefined;

  const installed: InstalledPluginCatalogEntry[] = [];
  const failures: InstalledPluginFailure[] = [];

  for (const record of records) {
    if (options.signal?.aborted) break;
    let descriptor: PackagedPluginDescriptor | undefined;
    let manifest: PluginManifest | undefined;
    try {
      manifest = await readStagedManifest(fs, record);
      const unavailablePermissions = getUnavailableDesktopPluginPermissions(manifest);
      if (unavailablePermissions.length > 0) {
        // Keep an older install visible and uninstallable, but never spawn or register its worker. This
        // is the migration-safe form of fail-closed: the package is not silently orphaned on disk.
        installed.push({ record, manifest, descriptor: undefined });
        failures.push({ record, message: unavailablePermissionMessage(manifest.id, unavailablePermissions) });
        continue;
      }
      // The descriptor is always built — it is lazy, so this spawns no worker — and only the *enabled*
      // ones are registered and handshaken. That is what keeps a disabled install listed and genuinely
      // re-enableable (the M32 rule, which installs inherit): re-enabling registers the descriptor's
      // real command handlers rather than an empty set.
      descriptor = buildInstalledDescriptor({
        manifest,
        record,
        origin: options.origin,
        hostApiVersion,
        createWorker
      });
      if (!disabledIds.has(record.id)) {
        await descriptor.bridge.whenReady();
        if (options.signal?.aborted) {
          descriptor.deactivate?.();
          break;
        }
        // Replaces the bundled copy of the same id, which `registerBundledPlugins` already registered
        // during synchronous startup — installs are reloaded afterwards and win.
        registerReplacing(
          runtime,
          descriptor,
          options.replacements?.find((candidate) => candidate.manifest.id === record.id)
        );
        void runInstalledPluginSetup(runtime, descriptor, options.signal);
      }
      installed.push({ record, manifest, descriptor });
      trackInstalledDescriptor(runtime, descriptor, { unlessSuperseded: true });
    } catch (cause: unknown) {
      descriptor?.deactivate?.();
      // One broken install must not stop the others, or the app, from starting. The failure keeps the
      // manifest when one was read, so the manager can list the record by name, say why it did not load,
      // and offer Uninstall; nothing about it was registered.
      const message = cause instanceof Error ? cause.message : String(cause);
      failures.push({
        record,
        message,
        manifest,
        reason: unloadableInstallReason(manifest, hostApiVersion) ?? message
      });
    }
  }

  return catalogFailure ? { installed, failures, catalogFailure } : { installed, failures };
}

/**
 * The short reason the manager shows for an install whose manifest names a plugin API this build does
 * not provide. The worker handshake is what actually refused it; this only words it for a person.
 */
function unloadableInstallReason(manifest: PluginManifest | undefined, hostApiVersion: string): string | undefined {
  if (!manifest || isPluginApiVersionCompatible(manifest.apiVersion, hostApiVersion)) return undefined;
  const declared = manifest.apiVersion.trim().replace(/^[\^~=]/, "");
  let newer: boolean | undefined;
  try {
    newer = comparePluginVersions(declared, hostApiVersion) > 0;
  } catch {
    // Not a version this build can read; name it as declared.
  }
  if (newer === undefined) {
    return `Declares plugin API "${manifest.apiVersion}"; this ChemDraft supports ${hostApiVersion}.`;
  }
  return newer
    ? `Needs plugin API ${declared}; this ChemDraft supports ${hostApiVersion}.`
    : `Built for plugin API ${declared}; this ChemDraft supports ${hostApiVersion}.`;
}

/**
 * Delete checksum-addressed package directories that no install record points at.
 *
 * A failed update leaves its staged candidate behind, and a post-commit cleanup that cannot remove
 * the superseded directory leaves that behind too; neither is reachable, because the catalog is the
 * only thing that makes a directory live.
 *
 * The catalog's *status* is the safety gate, not its emptiness. `loadInstalledPluginRecords` reports
 * an unreadable, truncated, or partially-invalid file as "no records", and deleting on that signal
 * would destroy the payload of a perfectly good install the moment its catalog hiccuped. Only an
 * `absent` or fully `loaded` catalog authorises removal. Confined to the packages subtree, so the
 * legacy per-id directories are never candidates. Never throws.
 */
export async function pruneOrphanedPluginPackages(
  fs: PluginStagingFs,
  catalog: InstalledPluginCatalog
): Promise<readonly string[]> {
  if (catalog.status === "unreadable") {
    return [];
  }

  const root = installedPluginPackagesRoot();
  const rootKey = root.replace(/\/+$/, "").toLowerCase();
  const referenced = new Set<string>();
  for (const record of catalog.records) {
    // Normalise before comparing: stored-path drift must not make a live directory look orphaned.
    // Case-fold too — the record and the directory listing can disagree in case on the
    // case-insensitive filesystems this ships on, and a missed match here deletes a live payload.
    const recorded = record.stagedPath.replace(/\/+$/, "").toLowerCase();
    if (!recorded.startsWith(`${rootKey}/`)) {
      // A record that points at the root itself, at an ancestor of it, or outside the subtree
      // entirely (a legacy per-id install) tells us nothing about which children are live. Deleting
      // on that basis would take a working plugin's files with it, so sweep nothing this launch.
      if (recorded === rootKey || rootKey.startsWith(`${recorded}/`)) {
        return [];
      }
      continue;
    }
    // Mark the child-of-root ancestor, not just the exact path: a record nested deeper than one
    // level still keeps its top-level directory alive.
    const [child] = recorded.slice(rootKey.length + 1).split("/");
    if (child) {
      referenced.add(`${rootKey}/${child}`);
    }
  }

  const removed: string[] = [];
  try {
    for (const name of await fs.readDirNames(root)) {
      const path = `${root}/${name}`;
      if (referenced.has(path.toLowerCase())) {
        continue;
      }
      try {
        await fs.removeDir(path);
        removed.push(path);
      } catch {
        // A directory that resists removal is retried on the next launch.
      }
    }
  } catch {
    return removed;
  }
  return removed;
}

function assertInstallPermissionsAvailable(manifest: PluginManifest): void {
  const unavailablePermissions = getUnavailableDesktopPluginPermissions(manifest);
  if (unavailablePermissions.length === 0) return;
  throw new PluginInstallError(
    PluginInstallErrorCodes.Unsupported,
    unavailablePermissionMessage(manifest.id, unavailablePermissions)
  );
}

function unavailablePermissionMessage(pluginId: string, permissions: readonly string[]): string {
  return (
    `Plugin "${pluginId}" declares ${permissions.join(", ")}, but ${
      permissions.length === 1 ? "that permission is" : "those permissions are"
    } reserved and unavailable in this ChemDraft build. The package was not loaded.`
  );
}

/** An installed plugin in the manager's catalog, whether currently enabled or not. */
export interface InstalledPluginCatalogEntry {
  record: InstalledPluginRecord;
  manifest: PluginManifest;
  /** Always present for a loadable install; its worker is spawned lazily on first use. */
  descriptor: PackagedPluginDescriptor | undefined;
}

/**
 * An installed record that did not load (a newer `apiVersion`, a failed handshake, missing files). It
 * is listed so it can be uninstalled; it never has a descriptor, so it has nothing to enable or update.
 */
export interface UnloadableInstalledPluginEntry {
  record: InstalledPluginRecord;
  /** Absent when the staged manifest itself could not be read. */
  manifest: PluginManifest | undefined;
  descriptor: undefined;
  /** Short, specific reason shown in the manager. */
  loadError: string;
}

/** Every installed record the manager lists: loaded (enabled or not) or unloadable. */
export type InstalledPluginListEntry = InstalledPluginCatalogEntry | UnloadableInstalledPluginEntry;

export function isUnloadableInstalledPlugin(entry: InstalledPluginListEntry): entry is UnloadableInstalledPluginEntry {
  return "loadError" in entry && typeof entry.loadError === "string";
}

/** Why the installed-plugin list itself could not be read at startup. */
export interface InstalledPluginCatalogFailure {
  /** The specific cause, e.g. the read error or the parse failure. */
  reason: string;
  /** Full message for diagnostics. */
  message: string;
}

export interface InstalledPluginFailure {
  record: InstalledPluginRecord;
  /** Full message for diagnostics. */
  message: string;
  /** The staged manifest, when it was read before the failure. */
  manifest?: PluginManifest;
  /** Short reason for the manager row. */
  reason?: string;
}

/**
 * Uninstall: forget, then terminate, unregister and remove.
 *
 * The record is removed from the list first, from the one strict read the uninstall makes, so a list
 * that cannot be read or saved stops the uninstall before anything irreversible happens.
 *
 * `bridge.terminate()` is M34's teardown, used rather than reinvented — it stops the worker thread
 * outright, so no capability call, panel push or late command result can arrive afterwards. The panel is
 * closed first, while the plugin is still registered, so its `onPanelClosed` hook can abort in-flight
 * work (the same ordering `applyEnabledPlugins` relies on for disable).
 */
export async function uninstallPlugin(options: UninstallPluginOptions): Promise<void> {
  // The whole uninstall holds the list lock: an install of the same id that ran between this save and
  // the teardown below would otherwise have its fresh files removed and its registration dropped.
  return withInstalledPluginCatalogLock(() => uninstallPluginLocked(options));
}

export interface UninstallPluginOptions {
  runtime: DesktopPluginRuntime;
  fs: PluginStagingFs;
  pluginId: string;
  /** Exact immutable directory recorded for this install. Legacy callers fall back to the id path. */
  record?: Pick<InstalledPluginRecord, "stagedPath">;
  descriptor?: PackagedPluginDescriptor;
  /** The bundled plugin this install replaced, if any — re-registered once the install is gone. */
  restores?: BundledPluginDescriptor;
  /** Include disabled bundled plugins: they still own their stored settings. */
  bundledPlugins?: readonly BundledPluginDescriptor[];
  /** Honored when restoring: a bundled plugin the user disabled must not come back enabled. */
  disabledIds?: ReadonlySet<string>;
  /**
   * True for a record that could not load, so it never registered and never replaced anything. Uninstall
   * then leaves the host alone: whatever is registered under this id (a bundled copy of the same id) is
   * not this install, so it is neither torn down nor re-registered. The id's external-tool and app
   * handoff permissions are cleared as for any uninstall, so whatever next runs under this id asks to be
   * allowed again. When a bundled plugin shares the id, that plugin keeps its setup receipt and stored
   * settings (the receipt only records that setup saved those settings); with no such plugin those are
   * cleared as usual.
   */
  neverRegistered?: boolean;
}

async function uninstallPluginLocked(options: UninstallPluginOptions): Promise<void> {
  const { runtime, fs, pluginId, disabledIds, neverRegistered = false } = options;
  // The only read of the list. If it cannot be read, refuse before tearing anything down or deleting
  // files, so a refused uninstall leaves the plugin, its files, and its record as they were.
  const records = await readCatalogForWrite(fs);
  // Re-resolve what to remove now, inside the queue. The caller captured its record and descriptor
  // before waiting, and an update of this id that ran in between replaced both: the list now names the
  // new directory, and the current descriptor owns the new worker. The caller's values are only a
  // fallback for an install this list or runtime no longer knows.
  const currentRecord = records.find((record) => record.id === pluginId) ?? options.record;
  const descriptor = currentInstalledDescriptor(runtime, pluginId) ?? options.descriptor;
  // A record that never registered took nothing from a bundled plugin, so there is nothing to hand back.
  const restores = neverRegistered ? undefined : options.restores;
  const bundledOwner = neverRegistered
    ? options.restores ?? options.bundledPlugins?.find((plugin) => plugin.manifest.id === pluginId)
    : undefined;

  // Validate before touching runtime state, but do not let a rejected path abort the uninstall. A
  // path this validator refuses — an id like "packages" that an older build was able to install —
  // is exactly the case where the user most needs the entry gone: throwing here would leave an
  // unremovable ghost that returns on the next launch with no way out from the UI. Skip the file
  // removal in that case (the sweep is not allowed to guess at it either) and still forget the
  // record, so the catalog stops resurrecting a plugin the user asked to remove.
  let stagedPath: string | undefined;
  try {
    stagedPath = assertInstalledPluginStagedPath(
      currentRecord?.stagedPath ?? installedPluginStagingDir(pluginId)
    );
  } catch (error) {
    console.warn(
      `Uninstalling "${pluginId}": its recorded package directory is not a path this build will ` +
        `delete, so the files are left in place and only the record is removed.`,
      error
    );
  }

  // Forget the record before any irreversible teardown. If this save fails, nothing else has
  // happened: the worker, the registration, the staged files and the list are all as they were. Once
  // it succeeds, a teardown step that fails leaves files the next launch's orphan sweep reclaims,
  // never a record pointing at deleted files.
  const remainingInstalls = withoutInstalledPluginRecord(records, pluginId);
  try {
    await saveInstalledPluginRecords(fs, remainingInstalls);
  } catch (cause: unknown) {
    throw new Error(
      `Plugin "${pluginId}" was not uninstalled: the installed-plugin list could not be saved, so the ` +
        `plugin and its files were left as they were (${cause instanceof Error ? cause.message : String(cause)}).`
    );
  }

  if (!neverRegistered) {
    const registered = runtime.host.getPlugin(pluginId);
    runtime.host.cancelPluginSetup(pluginId);

    closePluginPanels(runtime, pluginId);
    descriptor?.deactivate?.();
    // A superseded descriptor the caller still held was already torn down by the update; deactivating
    // again is a no-op, and covers a descriptor this runtime never tracked.
    if (options.descriptor !== descriptor) options.descriptor?.deactivate?.();
    runtime.externalTools.cancelAllForPlugin(pluginId);
    if (registered) {
      runtime.unregisterPlugin(pluginId);
    }
  }
  forgetInstalledDescriptor(runtime, pluginId);
  if (stagedPath !== undefined) {
    try {
      await fs.removeDir(stagedPath);
    } catch (error) {
      // A directory that resists removal (a locked file, a denied scope) does not undo the uninstall:
      // the record is already gone, so the next launch's orphan sweep retries it.
      console.warn(`Uninstalling "${pluginId}": could not remove ${stagedPath}.`, error);
    }
  }

  // Clear consent after the host and catalog stop exposing the plugin, for every install record —
  // including one that never loaded beside a bundled plugin of the same id. Each grant also names the
  // install it was given to, so a later package with this id does not inherit it even if deleting
  // the rows fails; clearing keeps the saved list free of rows nothing can use. A failed clear is
  // reported, with its own code, once the uninstall is otherwise complete.
  let externalToolCleanupError: PluginInstallError | undefined;
  try {
    await runtime.externalTools.consentClearPlugin(pluginId);
  } catch (error) {
    externalToolCleanupError = new PluginInstallError(
      PluginInstallErrorCodes.UninstallExternalToolConsentClearFailed,
      `Plugin "${pluginId}" was uninstalled, but its external-tool permissions could not be deleted: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  let handoffCleanupError: PluginInstallError | undefined;
  try {
    await runtime.appHandoffConsents?.clearPlugin(pluginId);
  } catch (error) {
    handoffCleanupError = new PluginInstallError(
      PluginInstallErrorCodes.UninstallHandoffConsentClearFailed,
      `Plugin "${pluginId}" was uninstalled, but its app handoff consents could not be deleted: ${error instanceof Error ? error.message : String(error)}`
    );
  }
  const consentCleanupError =
    externalToolCleanupError && handoffCleanupError
      ? new PluginInstallError(
          externalToolCleanupError.code,
          `${externalToolCleanupError.message} ${handoffCleanupError.message}`
        )
      : externalToolCleanupError ?? handoffCleanupError;
  if (bundledOwner) {
    // The bundled copy is still the live plugin for this id; its setup receipt and settings are its own.
    if (consentCleanupError) throw consentCleanupError;
    return;
  }

  // Hand the id back to the bundled copy the install had taken it from, so uninstalling a package
  // built from a bundled plugin returns the build to its shipped state rather than losing the plugin.
  if (restores && !disabledIds?.has(pluginId)) {
    restores.activate?.();
    runtime.registerPlugin(restores.manifest, restores.options);
  }

  try {
    runtime.host.forgetPluginSetup(pluginId);
  } catch (error) {
    console.warn(`Uninstalling "${pluginId}": could not clear its setup receipt.`, error);
  }
  // A bundled/installed handover keeps the same plugin id and its settings. Otherwise, delete
  // only after teardown and the catalog commit: no live worker or pending save may recreate them.
  // Failure reports that uninstall completed but settings remain; the hook still removes its UI
  // entry and disabled preference before surfacing this specific cleanup error.
  if (!restores) {
    const otherId = [
      ...remainingInstalls.map((record) => record.id),
      ...(options.bundledPlugins ?? []).map((plugin) => plugin.manifest.id),
      ...runtime.host.listPlugins().map((plugin) => plugin.id)
    ].find((id) => id !== pluginId && id.toLowerCase() === pluginId.toLowerCase());
    if (otherId) {
      console.warn(
        `Uninstalling "${pluginId}": stored settings are left in place because plugin "${otherId}" ` +
          "has the same case-insensitive storage path."
      );
      if (consentCleanupError) throw consentCleanupError;
      return;
    }
    try {
      await deletePersistentPluginStorage(pluginId);
    } catch (error) {
      const storageMessage = `Plugin "${pluginId}" was uninstalled, but its stored settings could not be deleted: ${error instanceof Error ? error.message : String(error)}`;
      // Whenever the external-tool permissions could not be cleared, that is the reported code; the
      // other cleanup failures ride along in the message.
      throw externalToolCleanupError && consentCleanupError
        ? new PluginInstallError(externalToolCleanupError.code, `${consentCleanupError.message} ${storageMessage}`)
        : new PluginInstallError(
            PluginInstallErrorCodes.UninstallStorageDeleteFailed,
            storageMessage + (consentCleanupError ? ` ${consentCleanupError.message}` : "")
          );
    }
  }
  if (consentCleanupError) throw consentCleanupError;
}

/**
 * Refuse a second copy of an id that is already installed.
 *
 * Note what this deliberately does *not* refuse: an id that is also **bundled**. A packaged plugin
 * legitimately shares its id with the compiled-in copy it was built from — `mass-fragment-demo-0.0.0.zip`
 * and this build's bundled mass analyzer are both `org.chemdraft.mass.fragment` — so refusing that
 * would make a package built from a bundled plugin uninstallable. Instead the install **replaces** the
 * bundled registration for as long as it is installed (see {@link installPluginPackage}), and uninstall
 * restores it.
 */
async function assertInstallable(fs: PluginStagingFs, pluginId: string): Promise<readonly InstalledPluginRecord[]> {
  // Strict, not the display read: the install ends by rewriting the list, and it first clears this
  // id's staging directory, which belongs to an existing install that an unreadable list would hide.
  const records = await readCatalogForWrite(fs);
  const existing = records.find((record) => record.id === pluginId);
  if (existing) {
    throw new PluginInstallError(
      PluginInstallErrorCodes.DuplicateId,
      `"${pluginId}" is already installed (version ${existing.version}). Uninstall it first, then install ` +
        "this package."
    );
  }
  return records;
}

async function readStagedManifest(fs: PluginStagingFs, record: InstalledPluginRecord): Promise<PluginManifest> {
  const stagedPath = assertInstalledPluginStagedPath(record.stagedPath);
  const raw = await fs.readTextFile(`${stagedPath}/${PACKAGE_MANIFEST_FILE}`);
  if (!raw) {
    throw new PluginInstallError(
      PluginInstallErrorCodes.ManifestMissing,
      `The staged files for "${record.id}" are missing or incomplete (no ${PACKAGE_MANIFEST_FILE}). ` +
        "Uninstall and reinstall it."
    );
  }
  return parsePackagedPluginManifest(JSON.parse(raw)).manifest;
}

/**
 * The manifest document `loadPackagedPlugin` re-parses.
 *
 * `PluginManifest` alone would fail its schema — a packaged manifest must carry a `chemdraftPackage`
 * block — so provenance is reattached here. It is descriptive only; nothing gates on it (ADR-0029 §4).
 */
function toPackagedDocument(manifest: PluginManifest, options: { hostApiVersion: string }): unknown {
  return {
    ...manifest,
    chemdraftPackage: {
      sdk: "@chemdraft/plugin-api",
      sdkVersion: options.hostApiVersion,
      sourceCommit: "staged",
      sourceTree: "clean",
      licenseFile: "LICENSE",
      packagedAt: new Date(0).toISOString()
    }
  };
}

/** Restate the traversal guarantee at the boundary that writes. */
function assertStagedPath(path: string): string {
  const segments = path.split("/");
  if (path.startsWith("/") || segments.some((segment) => segment === ".." || segment === "")) {
    throw new PluginPackageError(
      PluginPackageErrorCodes.UnsafeEntryPath,
      `Refusing to stage "${path}": it would write outside the plugin's directory.`
    );
  }
  return path;
}

/** Write every unpacked entry under `stagingDir`. Exported so the memory test can run staging alone. */
export async function stagePluginEntries(
  fs: PluginStagingFs,
  stagingDir: string,
  entries: readonly PluginPackageEntry[],
  pieceBytes?: number
): Promise<void> {
  for (const entry of entries) {
    // The archive reader already refused traversal. Restate it at the write boundary so a future
    // inspection source cannot quietly bypass the invariant.
    // Written in 8 MiB pieces so a large file never crosses the webview boundary as one payload.
    await writeFileInPieces(fs, `${stagingDir}/${assertStagedPath(entry.path)}`, entry.bytes, pieceBytes);
  }
}

function closePluginPanels(runtime: DesktopPluginRuntime, pluginId: string): void {
  if (runtime.panels.getOpenPanel()?.pluginId === pluginId) {
    runtime.panels.closePanel();
  }
  for (const detached of runtime.panels.getDetachedPanels()) {
    if (detached.pluginId === pluginId) {
      runtime.panels.closeDetachedPanel(detached.pluginId, detached.panelId);
    }
  }
}

async function safelyRemove(fs: PluginStagingFs, path: string): Promise<void> {
  try {
    await fs.removeDir(path);
  } catch {
    // The install already failed; a cleanup failure must not mask the real cause.
  }
}

/** Read the installed-plugin list for a caller that will rewrite it; refuse if it cannot be trusted. */
async function readCatalogForWrite(fs: PluginStagingFs): Promise<readonly InstalledPluginRecord[]> {
  try {
    return await readInstalledPluginRecordsForWrite(fs);
  } catch (cause: unknown) {
    throw asCatalogError(cause);
  }
}

/** Give an unreadable-list refusal its own install error code, keeping its specific message. */
function asCatalogError(cause: unknown): unknown {
  return cause instanceof InstalledPluginCatalogUnreadableError
    ? new PluginInstallError(PluginInstallErrorCodes.CatalogUnreadable, cause.message)
    : cause;
}

function asUpdateError(cause: unknown, pluginId: string): Error {
  cause = asCatalogError(cause);
  if (cause instanceof PluginInstallError || cause instanceof PluginPackageError) {
    return cause;
  }
  return new PluginInstallError(
    PluginInstallErrorCodes.UpdateFailed,
    `"${pluginId}" could not be updated, so ChemDraft kept the installed version: ` +
      `${cause instanceof Error ? cause.message : String(cause)}`
  );
}

function asInstallError(cause: unknown, pluginId: string): Error {
  cause = asCatalogError(cause);
  if (cause instanceof PluginInstallError || cause instanceof PluginPackageError) {
    return cause;
  }
  return new PluginInstallError(
    PluginInstallErrorCodes.LoadFailed,
    `"${pluginId}" could not be loaded from its package, so it was not installed: ` +
      `${cause instanceof Error ? cause.message : String(cause)}`
  );
}

function defaultOrigin(): string | undefined {
  if (typeof window === "undefined" || !window.location?.origin || window.location.origin === "null") {
    return undefined;
  }
  return window.location.origin;
}
