/**
 * The record of what is installed (M36, ADR-0029 §6).
 *
 * One JSON file in the app-data directory, alongside the staging root, listing every installed plugin:
 * id, version, staged path, and the source archive's checksum.
 *
 * ## Why a file and not localStorage
 *
 * M32's *disabled-plugin* preference lives in localStorage, and this could have too. It does not, for a
 * reason worth stating: localStorage is **origin-keyed**, while the thing these records describe — the
 * staged bytes — lives on **disk**. Keeping the index next to the bytes means the two cannot be
 * separated by anything that happens to the origin, and it keeps "what is installed" answerable from the
 * filesystem alone. The two stores coexist by design and are read independently: an installed plugin can
 * be disabled exactly like a bundled one, and the disabled-id set is the only thing that decides it.
 *
 * The store is deliberately tolerant on read and strict on write. A malformed or partially-written
 * records file must never prevent the app from starting, so unreadable records are dropped rather than
 * thrown; a plugin whose record survives but whose staged directory does not is reported as missing so
 * the manager can say so honestly rather than failing to load it in the background.
 */

import { INSTALLED_PLUGINS_RECORD_FILE, installedPluginStagingDir } from "./installedPluginPaths";
import type { PluginStagingFs } from "./pluginStagingFs";
import type { PluginAppHandoffProvenance } from "@chemdraft/plugin-host";

/** What was installed, and where its bytes went. */
export interface InstalledPluginRecord extends PluginAppHandoffProvenance {
  /** Manifest id. Also the staging directory name and the URL segment it is served from. */
  id: string;
  /** Manifest version at install time — the installed bytes' version, not the latest available. */
  version: string;
  /** Display name at install time, so the manager can list a plugin without unpacking it. */
  name: string;
  /** App-data-relative staging directory. Derivable from `id`, but recorded so a future layout change
   *  can relocate packages without orphaning the ones already installed. */
  stagedPath: string;
  /** SHA-256 of the source archive. Provenance/integrity only, never a trust gate (ADR-0029 §4). */
  sourceChecksum: string;
  /** ISO-8601 install time. */
  installedAt: string;
  /** Changes on reinstall and stays stable across updates retaining app handoff. */
  handoffInstallId?: string;
}

interface RecordsDocument {
  version: 1;
  plugins: InstalledPluginRecord[];
}

const RECORDS_VERSION = 1;
const INSTALLED_PLUGINS_RECORD_TEMP_FILE = `${INSTALLED_PLUGINS_RECORD_FILE}.tmp`;

/**
 * Outcome of reading the catalog, which "no records" alone cannot express.
 *
 * `absent` means there is genuinely nothing installed. `unreadable` means the file exists but could
 * not be trusted — an IO error, a denied scope, a truncated write, malformed JSON, or a record that
 * failed its shape check. Both yield an empty or partial record list, so any caller that treats
 * "not in the records" as "safe to delete" must tell them apart first.
 */
export type InstalledPluginCatalogStatus = "absent" | "loaded" | "unreadable";

export interface InstalledPluginCatalog {
  status: InstalledPluginCatalogStatus;
  records: readonly InstalledPluginRecord[];
  /** Why the list could not be trusted. Present only when `status` is `unreadable`. */
  reason?: string;
}

export async function readInstalledPluginCatalog(fs: PluginStagingFs): Promise<InstalledPluginCatalog> {
  let raw: string | undefined;
  try {
    // The port returns `undefined` only when the read itself failed with a not-found error (never
    // from an `exists()` check, which is false on any metadata error). Every other failure throws and
    // is "unreadable", never "absent": absent would let the next save rewrite the list without every
    // plugin it could not see.
    raw = await fs.readTextFile(INSTALLED_PLUGINS_RECORD_FILE);
  } catch (cause: unknown) {
    // No app-data dir, an unreadable file, a denied scope: startup must survive all of it.
    return unreadable([], `the file could not be read (${messageOf(cause)})`);
  }
  if (raw === undefined) {
    return { status: "absent", records: [] };
  }
  if (raw.length === 0) {
    // A zero-byte file is a torn write, not an empty catalog.
    return unreadable([], "the file is empty");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (cause: unknown) {
    return unreadable([], `the file is not valid JSON (${messageOf(cause)})`);
  }
  if (parsed === null || typeof parsed !== "object") {
    return unreadable([], "the file does not hold a list of installed plugins");
  }
  const { version, plugins } = parsed as Partial<RecordsDocument>;
  if (version !== RECORDS_VERSION) {
    return unreadable([], `the file has version ${JSON.stringify(version)}, expected ${RECORDS_VERSION}`);
  }
  if (!Array.isArray(plugins)) {
    return unreadable([], "the file has no plugins list");
  }
  const records = plugins.filter(isInstalledPluginRecord);
  // Dropping even one record loses the only pointer to that plugin's files.
  if (records.length !== plugins.length) {
    return unreadable(records, `${plugins.length - records.length} of ${plugins.length} entries are malformed`);
  }
  return { status: "loaded", records };
}

function unreadable(records: readonly InstalledPluginRecord[], reason: string): InstalledPluginCatalog {
  return { status: "unreadable", records, reason };
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/**
 * Thrown by every writer when the installed-plugin list exists but cannot be trusted. Writers read the
 * list strictly before they change anything, and never again afterwards, so nothing has been written
 * or torn down when it is thrown: the list, the staged files and the runtime are exactly as they were.
 */
export class InstalledPluginCatalogUnreadableError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(`Cannot read the installed-plugin list: ${reason}; nothing was changed.`);
    this.name = "InstalledPluginCatalogUnreadableError";
    this.reason = reason;
  }
}

/**
 * Read the install records for display. Never throws: a broken file is treated as "nothing installed".
 * Never use this to decide what to write back; use {@link readInstalledPluginRecordsForWrite}.
 */
export async function loadInstalledPluginRecords(fs: PluginStagingFs): Promise<readonly InstalledPluginRecord[]> {
  return (await readInstalledPluginCatalog(fs)).records;
}

/** Persist the records, ordered by id so the file stays stable and diffable. */
export async function saveInstalledPluginRecords(
  fs: PluginStagingFs,
  records: readonly InstalledPluginRecord[]
): Promise<void> {
  const document: RecordsDocument = {
    version: RECORDS_VERSION,
    plugins: [...records].sort((left, right) => left.id.localeCompare(right.id))
  };
  // A crash during a direct overwrite could truncate the only catalog that points at the immutable
  // package directories. Write a complete sibling first, then commit it with one rename.
  await fs.writeTextFile(INSTALLED_PLUGINS_RECORD_TEMP_FILE, `${JSON.stringify(document, null, 2)}\n`);
  await fs.rename(INSTALLED_PLUGINS_RECORD_TEMP_FILE, INSTALLED_PLUGINS_RECORD_FILE);
}

/**
 * Read the records for a caller that is about to write them back.
 *
 * `loadInstalledPluginRecords` is deliberately lossy so startup survives a broken file, but a writer
 * that reads a partial list and saves it has just deleted every record it could not parse — and
 * those records are the only pointers to their package directories. Only a list that is genuinely
 * absent (an empty list) or fully loaded is returned; anything else throws
 * {@link InstalledPluginCatalogUnreadableError} before any write. Callers that change other state
 * (staged files, the runtime) call this first, so a refusal leaves everything as it was.
 */
export async function readInstalledPluginRecordsForWrite(
  fs: PluginStagingFs
): Promise<readonly InstalledPluginRecord[]> {
  const catalog = await readInstalledPluginCatalog(fs);
  if (catalog.status === "unreadable") {
    throw new InstalledPluginCatalogUnreadableError(catalog.reason ?? "the file could not be trusted");
  }
  return catalog.records;
}

/**
 * The tail of the in-process queue every read-modify-write of the list runs on. Two overlapping
 * operations that each read the list, then save it with their own change, would otherwise both
 * succeed with one change lost. One queue for the whole app: every staging port points at the same
 * app-data directory.
 */
let catalogQueue: Promise<void> = Promise.resolve();

/**
 * Run `task` once every earlier list read-modify-write has settled, and hold the queue until it does.
 *
 * Wrap the whole operation (strict read, staging and runtime changes, final save), not just the save:
 * a save under the lock that writes a list read outside it still loses the other writer's change.
 * Not re-entrant: a task must never call another locked function, or it waits on itself.
 */
export function withInstalledPluginCatalogLock<T>(task: () => Promise<T>): Promise<T> {
  const run = catalogQueue.then(task);
  catalogQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

/** `records` with `record` added, replacing any record of the same id. */
export function withInstalledPluginRecord(
  records: readonly InstalledPluginRecord[],
  record: InstalledPluginRecord
): readonly InstalledPluginRecord[] {
  return [...records.filter((candidate) => candidate.id !== record.id), record];
}

/** `records` without the record of `pluginId`. */
export function withoutInstalledPluginRecord(
  records: readonly InstalledPluginRecord[],
  pluginId: string
): readonly InstalledPluginRecord[] {
  return records.filter((candidate) => candidate.id !== pluginId);
}

/** Add or replace a record, keyed by id, as one locked read-modify-write. */
export async function upsertInstalledPluginRecord(
  fs: PluginStagingFs,
  record: InstalledPluginRecord
): Promise<readonly InstalledPluginRecord[]> {
  return withInstalledPluginCatalogLock(async () => {
    const next = withInstalledPluginRecord(await readInstalledPluginRecordsForWrite(fs), record);
    await saveInstalledPluginRecords(fs, next);
    return next;
  });
}

/** Forget a record, as one locked read-modify-write. Returns the remaining records. */
export async function removeInstalledPluginRecord(
  fs: PluginStagingFs,
  pluginId: string
): Promise<readonly InstalledPluginRecord[]> {
  return withInstalledPluginCatalogLock(async () => {
    const next = withoutInstalledPluginRecord(await readInstalledPluginRecordsForWrite(fs), pluginId);
    await saveInstalledPluginRecords(fs, next);
    return next;
  });
}

/** Build the record for a freshly staged package. */
export function createInstalledPluginRecord(options: {
  id: string;
  version: string;
  name: string;
  sourceChecksum: string;
  stagedPath?: string;
  installedAt?: Date;
  provenance?: PluginAppHandoffProvenance;
  handoffInstallId?: string;
}): InstalledPluginRecord {
  return {
    id: options.id,
    version: options.version,
    name: options.name,
    stagedPath: options.stagedPath ?? installedPluginStagingDir(options.id),
    sourceChecksum: options.sourceChecksum,
    installedAt: (options.installedAt ?? new Date()).toISOString(),
    ...options.provenance,
    handoffInstallId: options.handoffInstallId
  };
}

function isInstalledPluginRecord(candidate: unknown): candidate is InstalledPluginRecord {
  if (candidate === null || typeof candidate !== "object") {
    return false;
  }
  const record = candidate as Partial<InstalledPluginRecord>;
  return (
    isNonEmptyString(record.id) &&
    isNonEmptyString(record.version) &&
    isNonEmptyString(record.name) &&
    isNonEmptyString(record.stagedPath) &&
    isNonEmptyString(record.sourceChecksum) &&
    isNonEmptyString(record.installedAt) &&
    (record.handoffInstallId === undefined || isNonEmptyString(record.handoffInstallId)) &&
    (record.source === undefined || record.source === "catalog" || record.source === "sideload") &&
    (record.repository === undefined || typeof record.repository === "string") &&
    (record.checksumVerified === undefined || typeof record.checksumVerified === "boolean")
  );
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}
