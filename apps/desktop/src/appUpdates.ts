import { nativePrompt } from "./nativePrompt";
/**
 * Windows and Linux app updates (macOS uses Sparkle; see docs/releasing/windows-updates.md and
 * docs/releasing/linux.md).
 *
 * The native half is `tauri-plugin-updater`: it fetches the update manifest committed on `main`
 * (`latest.json`, the counterpart of the macOS `appcast.xml`), verifies the installer against the
 * public key in `tauri.windows.conf.json`, and runs the NSIS installer in passive mode, which
 * relaunches ChemDraft when it finishes. This module is the rest: when to check, what to ask, and —
 * the part that matters most — saving the open document before the installer takes over, because on
 * Windows `install()` ends the process with `exit(0)` and never reaches the normal quit flush.
 *
 * When the installer never starts (the all-users installer's UAC prompt cancelled, os error 1223),
 * `install()` rejects and ChemDraft keeps running. Native code keeps the window up in that case
 * (src-tauri/src/app_update_install.rs); this flow also shows and focuses the window it runs in if it
 * is hidden, before reporting the error, so a failed install never leaves ChemDraft without a window.
 *
 * Linux reads `latest-linux.json` and updates only the two packages it can replace: the `.deb`
 * (after the administrator password, ChemDraft's own binary re-verifies the package as root and runs
 * `dpkg -i`) and the AppImage (the file at `$APPIMAGE`, replaced in one atomic rename).
 * Which package is running is known only natively (src-tauri/src/app_update_install.rs). Any other
 * run (`cargo run`, a copied binary, an RPM) is refused by the native `check` itself, before the
 * updater is built or the network touched, with `LINUX_UNSUPPORTED_UPDATE_MESSAGE`; this flow shows
 * that text as information on a manual check, stays quiet on the launch check, and never downloads.
 * The Linux install returns instead of ending the process, so this flow then saves the session again
 * and restarts ChemDraft (`relaunch_app`). Native code words every Linux failure, so those messages
 * are shown as they come.
 *
 * Every updater signature carries the version it was released as, and `requireSignedVersion` is on
 * for both platforms: the plugin's download refuses a package whose signed version is missing or
 * differs from the feed's. That refusal reads `SIGNED_VERSION_MESSAGE` on both: Linux words it
 * natively; on Windows, where the download is the plugin's own, `signedVersionFailure` recognizes
 * the plugin's error here.
 *
 * Behaviour matches the macOS updater: at most one automatic check a day, never a silent install,
 * and File ▸ Check for Updates… for a check on demand.
 */

import { updateNotesPlainText } from "./updateNotesText";

/** Only the released app updates itself. A branch build ("ChemDraft (dev)", its own identifier) or a
 *  `pnpm dev` session must never replace itself with a release. The native updater commands refuse
 *  such a build too (Rust's STABLE_APP_IDENTIFIER in src-tauri/src/app_update_install.rs, which a
 *  Rust test checks against this line). */
export const STABLE_APP_IDENTIFIER = "org.chemdraft.desktop";
/** The native File-menu item's id; macOS answers it with Sparkle, Windows and Linux route it here. */
export const APP_CHECK_FOR_UPDATES_COMMAND_ID = "app.checkForUpdates";
export const AUTO_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** Delay before the launch check, so it never competes with startup work (session restore, plugins). */
export const AUTO_CHECK_DELAY_MS = 15_000;
export const LAST_AUTO_CHECK_STORAGE_KEY = "chemdraft.appUpdates.lastCheckedAt";

/** Where a Linux run that cannot update itself gets new versions. */
export const LINUX_RELEASES_PAGE_URL = "https://github.com/jgassens/ChemDraft/releases";
// These two texts and Rust's UNSUPPORTED_RUN_MESSAGE / UPDATE_CANCELED_MESSAGE in
// src-tauri/src/app_update_install.rs must match (a Rust test reads this file).
export const LINUX_UNSUPPORTED_UPDATE_MESSAGE =
  "This copy of ChemDraft can't update itself. Get new versions from the releases page: https://github.com/jgassens/ChemDraft/releases";
/** The Linux install's answer when the administrator password prompt was cancelled: information,
 *  not an error. */
export const UPDATE_CANCELED_MESSAGE = "Update canceled.";
// This text and Rust's SIGNED_VERSION_MESSAGE in src-tauri/src/app_update_install.rs must match.
/** A download whose signature carries no version, or another version than the feed's. */
export const SIGNED_VERSION_MESSAGE =
  "This update's signature doesn't match its version. Nothing was installed.";
/** How tauri-plugin-updater 2.12.0's `MissingSignedVersion` and `SignedVersionMismatch` errors begin
 *  when they reach the webview (a Rust test checks both against the plugin's own text). */
const PLUGIN_SIGNED_VERSION_ERRORS = [
  "The update signature does not specify the version it was signed for",
  "The update was signed for version "
];

/** Whether an updater error is the plugin refusing a download for its signed version. */
export function signedVersionFailure(error: unknown): boolean {
  const text = errorText(error);
  return PLUGIN_SIGNED_VERSION_ERRORS.some((start) => text.includes(start));
}

export interface UpdateBuildInfo {
  isDesktop: boolean;
  platform: string;
  identifier: string | undefined;
  /** Vite dev server (`pnpm dev`). */
  isDevServer: boolean;
}

/** Where an update flow runs, which decides its wording and what follows a successful install. */
export type UpdateTarget = { platform: "windows" } | { platform: "linux" };

const WINDOWS_TARGET: UpdateTarget = { platform: "windows" };
const LINUX_TARGET: UpdateTarget = { platform: "linux" };

/** Whether this build has an update channel at all (the menu item exists on Windows and Linux
 *  desktop; macOS has Sparkle's). */
export function appUpdatesSupported(info: Pick<UpdateBuildInfo, "isDesktop" | "platform">): boolean {
  return info.isDesktop && (info.platform === "windows" || info.platform === "linux");
}

/** Notice for the Windows webview's refused-check status line; also gates automatic checks by build identity. */
// This text and Rust's DEVELOPMENT_UPDATES_MESSAGE in src-tauri/src/lib.rs must match.
export function appUpdateChannelNotice(info: Pick<UpdateBuildInfo, "identifier" | "isDevServer">): string | undefined {
  if (!info.isDevServer && info.identifier === STABLE_APP_IDENTIFIER) {
    return undefined;
  }
  return "Updates are off in development builds. Install the released ChemDraft to get updates.";
}

/** What one check does on this build:
 *  - `run`: check, on Windows or Linux (where the native `check` refuses a run that is neither the
 *    `.deb` nor the AppImage);
 *  - `status`: a manual check on a dev or branch build shows the development notice on the status line;
 *  - `skip`: nothing at all (no update channel here, or an automatic check that may not run). */
export type UpdateCheckPlan =
  | { kind: "run"; target: UpdateTarget }
  | { kind: "status"; text: string }
  | { kind: "skip" };

export function planUpdateCheck(mode: "manual" | "automatic", info: UpdateBuildInfo): UpdateCheckPlan {
  if (!appUpdatesSupported(info)) {
    return { kind: "skip" };
  }
  const notice = appUpdateChannelNotice(info);
  if (notice !== undefined) {
    return mode === "manual" ? { kind: "status", text: notice } : { kind: "skip" };
  }
  return { kind: "run", target: info.platform === "linux" ? LINUX_TARGET : WINDOWS_TARGET };
}

/** Whether this particular build may check: supported, released, and not a dev or branch build. (On
 *  Linux the native side still refuses a run that is neither the `.deb` nor the AppImage.) */
export function appUpdateChecksAllowed(info: UpdateBuildInfo): boolean {
  return planUpdateCheck("automatic", info).kind === "run";
}

/** An automatic check is due when none has succeeded within the interval. A timestamp from the future
 *  (clock moved back) counts as due rather than suppressing checks until the clock catches up. */
export function autoCheckDue(lastCheckedAt: number | undefined, now: number, intervalMs = AUTO_CHECK_INTERVAL_MS): boolean {
  if (lastCheckedAt === undefined || !Number.isFinite(lastCheckedAt) || lastCheckedAt > now) {
    return true;
  }
  return now - lastCheckedAt >= intervalMs;
}

function installStepsText(target: UpdateTarget): string {
  if (target.platform === "linux") {
    return "Download and install it now? ChemDraft installs the update, saves your document, and restarts. Updating the .deb asks for the administrator password.";
  }
  return "Download and install it now? ChemDraft saves your document, closes, and reopens when the update finishes.";
}

export function updatePromptText(
  update: { version: string; currentVersion: string; body?: string },
  target: UpdateTarget = WINDOWS_TARGET
): string {
  const notes = update.body?.trim() ? updateNotesPlainText(update.body) : undefined;
  return [
    `ChemDraft ${update.version} is available — you have ${update.currentVersion}.`,
    notes ? `\n${notes}\n` : "",
    installStepsText(target)
  ]
    .filter((part) => part.length > 0)
    .join("\n");
}

export function downloadProgressLabel(version: string, received: number, total: number | undefined): string {
  const megabytes = (bytes: number) => (bytes / (1024 * 1024)).toFixed(1);
  if (total && total > 0) {
    const percent = Math.min(100, Math.floor((received / total) * 100));
    return `Downloading ChemDraft ${version}: ${percent}% (${megabytes(received)} of ${megabytes(total)} MB)`;
  }
  return `Downloading ChemDraft ${version}: ${megabytes(received)} MB`;
}

export type UpdateDownloadEvent =
  | { event: "Started"; data: { contentLength?: number } }
  | { event: "Progress"; data: { chunkLength: number } }
  | { event: "Finished" };

/** The slice of the plugin's `Update` this flow uses. */
export interface AvailableUpdate {
  version: string;
  currentVersion: string;
  body?: string;
  download(onEvent?: (event: UpdateDownloadEvent) => void): Promise<void>;
  install(): Promise<void>;
  close(): Promise<void>;
}

export interface UpdateFlowDeps {
  check(): Promise<AvailableUpdate | null>;
  /** Asks with the action button labelled `okLabel` beside Cancel. */
  confirm(text: string, options: { title: string; okLabel: string }): Promise<boolean>;
  message(text: string, options: { title: string; kind: "info" | "error" }): Promise<void>;
  setStatus(text: string): void;
  /** Write the document session to disk now. Rejects if it could not be saved. */
  flushSession(): Promise<void>;
  /** Show and focus the document window if it is hidden. Called after a failed install, before the
   *  error is reported; a rejection is logged and never stops the report. */
  showDocumentWindow(): Promise<void>;
  /** Linux only, after a successful install and a saved session: quit and start the new version. */
  restart(): Promise<void>;
}

/** `installing`: Windows, the installer took over. `restarting`: Linux, installed and restarting.
 *  `installed`: Linux, installed, but ChemDraft could not restart itself (the user was told).
 *  `unsupported`: Linux, this run cannot update itself (the native check refused it). */
export type UpdateFlowOutcome =
  | "up-to-date"
  | "declined"
  | "installing"
  | "restarting"
  | "installed"
  | "unsupported"
  | "check-failed"
  | "install-failed";

const DIALOG_TITLE = "ChemDraft Update";

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** What the user reads when an update stopped at `step`. On Linux the native download and install
 *  word their own failures, so they are shown as they come; a refused signed version reads
 *  `SIGNED_VERSION_MESSAGE` on both platforms. */
export function updateFailureText(
  error: unknown,
  step: "download" | "save" | "install",
  version: string,
  target: UpdateTarget = WINDOWS_TARGET
): string {
  if (step !== "save" && signedVersionFailure(error)) {
    return SIGNED_VERSION_MESSAGE;
  }
  if (target.platform === "linux" && step !== "save") {
    return errorText(error);
  }
  return `ChemDraft ${version} could not be installed: ${errorText(error)}`;
}

/**
 * One update check. `manual` (the menu) reports every result; `automatic` (the daily launch check)
 * speaks up only when there is an update, so an offline launch stays quiet. `target` is where it
 * runs (Windows by default); on Linux the native side words its failures, so they are shown as is.
 */
export async function runUpdateFlow(
  mode: "manual" | "automatic",
  deps: UpdateFlowDeps,
  target: UpdateTarget = WINDOWS_TARGET
): Promise<UpdateFlowOutcome> {
  const linux = target.platform === "linux";
  let update: AvailableUpdate | null;
  try {
    update = await deps.check();
  } catch (error) {
    if (linux && errorText(error) === LINUX_UNSUPPORTED_UPDATE_MESSAGE) {
      // Not a failure: this run (no .deb or AppImage) gets new versions from the releases page.
      if (mode === "manual") {
        await deps.message(LINUX_UNSUPPORTED_UPDATE_MESSAGE, { title: DIALOG_TITLE, kind: "info" });
      }
      return "unsupported";
    }
    if (mode === "manual") {
      const text = linux ? errorText(error) : `Could not check for updates: ${errorText(error)}`;
      await deps.message(text, { title: DIALOG_TITLE, kind: "error" });
    } else {
      console.warn("Automatic update check failed:", error);
    }
    return "check-failed";
  }

  if (!update) {
    if (mode === "manual") {
      await deps.message("You're running the latest version of ChemDraft.", { title: DIALOG_TITLE, kind: "info" });
    }
    return "up-to-date";
  }

  let accepted: boolean;
  try {
    accepted = await deps.confirm(updatePromptText(update, target), {
      title: DIALOG_TITLE,
      okLabel: "Install and Restart"
    });
  } catch (error) {
    // The prompt itself failed (dialog plugin error, window closing). Nothing was installed; release
    // the native update handle, which nothing else would, and let the next check ask again.
    console.warn("Update prompt failed:", error);
    await update.close().catch(() => undefined);
    return "check-failed";
  }
  if (!accepted) {
    await update.close().catch(() => undefined);
    return "declined";
  }

  // Which step failed decides the wording: on Linux the native download and install word their own
  // failures; saving the session is this flow's own step.
  let step: "download" | "save" | "install" = "download";
  try {
    let received = 0;
    let total: number | undefined;
    deps.setStatus(downloadProgressLabel(update.version, 0, undefined));
    await update.download((event) => {
      if (event.event === "Started") {
        total = event.data.contentLength;
      } else if (event.event === "Progress") {
        received += event.data.chunkLength;
        deps.setStatus(downloadProgressLabel(update.version, received, total));
      }
    });
    // The installer ends this process. Anything not on disk now is gone, so a failed save stops the
    // update rather than risking the document.
    step = "save";
    deps.setStatus(`Saving your document before installing ChemDraft ${update.version}…`);
    await deps.flushSession();
    step = "install";
    deps.setStatus(`Installing ChemDraft ${update.version}…`);
    await update.install();
  } catch (error) {
    // The installer did not take over, so this process carries on: make sure its window is there to
    // carry on in before saying why (a native hook used to hide every window before the launch).
    await deps.showDocumentWindow().catch((showError: unknown) => {
      console.warn("Could not show the document window after the failed update:", showError);
    });
    const text = updateFailureText(error, step, update.version, target);
    const canceled = linux && step !== "save" && text === UPDATE_CANCELED_MESSAGE;
    deps.setStatus(canceled ? "Update canceled" : `ChemDraft ${update.version} was not installed`);
    await deps.message(text, { title: DIALOG_TITLE, kind: canceled ? "info" : "error" });
    await update.close().catch(() => undefined);
    return "install-failed";
  }

  if (!linux) {
    // Windows: the installer has taken over and is ending this process.
    return "installing";
  }
  return finishLinuxInstall(update, deps);
}

/** Linux: the install returned with the new version on disk. Save the session again (edits made while
 *  the password prompt was up), then restart into the new version. Neither failure undoes the
 *  install; the user is told how to finish. */
async function finishLinuxInstall(update: AvailableUpdate, deps: UpdateFlowDeps): Promise<UpdateFlowOutcome> {
  const version = update.version;
  await update.close().catch(() => undefined);
  try {
    deps.setStatus(`Saving your document before restarting into ChemDraft ${version}…`);
    await deps.flushSession();
  } catch (error) {
    deps.setStatus(`ChemDraft ${version} is installed; restart ChemDraft to use it`);
    await deps.message(
      `ChemDraft ${version} is installed, but your document couldn't be saved (${errorText(error)}), so ChemDraft didn't restart. Save your work, then quit and reopen ChemDraft.`,
      { title: DIALOG_TITLE, kind: "error" }
    );
    return "installed";
  }
  try {
    deps.setStatus(`Restarting into ChemDraft ${version}…`);
    await deps.restart();
    return "restarting";
  } catch (error) {
    deps.setStatus(`ChemDraft ${version} is installed; restart ChemDraft to use it`);
    await deps.message(
      `ChemDraft ${version} is installed, but ChemDraft couldn't restart itself (${errorText(error)}). Quit and reopen ChemDraft to use it.`,
      { title: DIALOG_TITLE, kind: "error" }
    );
    return "installed";
  }
}

/** `skipped`: `runPlannedUpdateCheck` ran no check (nothing, or the development notice on the
 *  status line). */
export type PlannedUpdateOutcome = UpdateFlowOutcome | "skipped";

/** One check as `planUpdateCheck` decides it. Only `run` ever calls `deps.check()`. */
export async function runPlannedUpdateCheck(
  mode: "manual" | "automatic",
  info: UpdateBuildInfo,
  deps: UpdateFlowDeps
): Promise<PlannedUpdateOutcome> {
  const plan = planUpdateCheck(mode, info);
  switch (plan.kind) {
    case "skip":
      return "skipped";
    case "status":
      deps.setStatus(plan.text);
      return "skipped";
    case "run":
      return runUpdateFlow(mode, deps, plan.target);
  }
}

/** The slice of a Tauri window `showWindowIfHidden` uses. */
export interface ShowableWindow {
  isVisible(): Promise<boolean>;
  show(): Promise<void>;
  setFocus(): Promise<void>;
}

/** Shows and focuses `appWindow` when it is hidden; leaves a visible window alone. */
export async function showWindowIfHidden(appWindow: ShowableWindow): Promise<void> {
  if (await appWindow.isVisible()) {
    return;
  }
  await appWindow.show();
  await appWindow.setFocus();
}

/** Per-machine convenience state, so it lives in localStorage (and may be lost, which only means an
 *  extra check). */
export function readLastAutoCheck(storage: Pick<Storage, "getItem"> | undefined): number | undefined {
  try {
    const value = storage?.getItem(LAST_AUTO_CHECK_STORAGE_KEY);
    return value ? Number(value) : undefined;
  } catch {
    return undefined;
  }
}

export function writeLastAutoCheck(storage: Pick<Storage, "setItem"> | undefined, at: number): void {
  try {
    storage?.setItem(LAST_AUTO_CHECK_STORAGE_KEY, String(at));
  } catch {
    // Storage unavailable: the next launch simply checks again.
  }
}

/** `window.localStorage`, or undefined where reading it throws (private mode, blocked site data). */
export function safeLocalStorage(): Storage | undefined {
  try {
    return typeof window === "undefined" ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

/** This build's identity, read from the running app. The identifier is the bundle identifier Tauri
 *  was built with, which is how a branch build ("ChemDraft (dev)") is told apart from a release. */
export async function currentUpdateBuildInfo(isDesktop: boolean, platform: string): Promise<UpdateBuildInfo> {
  let identifier: string | undefined;
  if (isDesktop) {
    try {
      const { getIdentifier } = await import("@tauri-apps/api/app");
      identifier = await getIdentifier();
    } catch {
      identifier = undefined;
    }
  }
  return { isDesktop, platform, identifier, isDevServer: import.meta.env.DEV };
}

/** The real dependencies: the updater plugin, the dialog plugin, the window this flow runs in (the
 *  document window), the app's own status/session, and its relaunch (the same `relaunch_app` the
 *  image-permission restart uses; the caller has saved the session first). */
export function tauriUpdateFlowDeps(app: Pick<UpdateFlowDeps, "setStatus" | "flushSession">): UpdateFlowDeps {
  return {
    ...app,
    restart: async () => {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("relaunch_app");
    },
    showDocumentWindow: async () => {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      await showWindowIfHidden(getCurrentWindow());
    },
    check: async () => {
      const { check } = await import("@tauri-apps/plugin-updater");
      return check();
    },
    confirm: async (text, options) => {
      return await nativePrompt({
        title: options.title, message: text, kind: "info",
        choices: [{ id: "update", label: options.okLabel }, { id: "cancel", label: "Cancel", cancel: true }]
      }) === "update";
    },
    message: async (text, options) => {
      await nativePrompt({
        title: options.title, message: text, kind: options.kind ?? "info",
        choices: [{ id: "ok", label: "OK", cancel: true }]
      });
    }
  };
}
