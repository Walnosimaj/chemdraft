import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import { detectDesktopShortcutPlatform } from "./keyboardShortcuts";
import { nativePrompt, type NativePromptOptions } from "./nativePrompt";

/**
 * A one-time heads-up on a Mac older than macOS 14: ChemDraft 1.3 and later need macOS 14 for some
 * features. The Mac's version is read locally (the `macos_product_version` command); nothing is sent
 * anywhere. The notice is native, owned by the document window, and never raises or focuses a window.
 */
export const MACOS_NOTICE_MINIMUM_MAJOR = 14;
/** Holds the APP version the notice was last shown for (a string, not a flag). */
export const MACOS14_NOTICE_STORAGE_KEY = "chemdraft.macos14-notice.last-shown-version.v1";

export interface MacosVersion { major: number; minor: number }

export const MACOS14_NOTICE_PROMPT: NativePromptOptions = {
  title: "Some ChemDraft 1.3 Features Will Need macOS 14",
  message: "ChemDraft 1.3 and later will need macOS 14 (Sonoma) or newer for some features, "
    + "Interactive 3D included. This Mac has an earlier version of macOS. "
    + "This version of ChemDraft keeps working on this Mac.",
  kind: "info",
  choices: [{ id: "ok", label: "OK", cancel: true }],
  owner: "document"
};

/** The one place that says whether the notice was already shown. For "once ever", change this to
 * `lastShownForVersion !== null`. */
function alreadyShown(appVersion: string, lastShownForVersion: string | null): boolean {
  return lastShownForVersion === appVersion;
}

function readableVersion(version: MacosVersion | null | undefined): version is MacosVersion {
  return !!version && Number.isInteger(version.major) && Number.isInteger(version.minor)
    && version.major > 0 && version.minor >= 0;
}

/** Pure decision. A missing or unreadable version never shows the notice; neither does any platform
 * other than macOS, whatever number it is given. */
export function shouldShowMacos14Notice(
  platform: ShortcutPlatform,
  osVersion: MacosVersion | null,
  appVersion: string,
  lastShownForVersion: string | null
): boolean {
  if (platform !== "macos" || !readableVersion(osVersion) || !appVersion) return false;
  if (osVersion.major >= MACOS_NOTICE_MINIMUM_MAJOR) return false;
  return !alreadyShown(appVersion, lastShownForVersion);
}

export interface Macos14NoticeDeps {
  platform: ShortcutPlatform;
  /** True only in the desktop app's document window; false in the web build and other windows. */
  isDocumentWindow: () => boolean | Promise<boolean>;
  readOsVersion: () => Promise<MacosVersion | null>;
  readAppVersion: () => Promise<string>;
  storage: Pick<Storage, "getItem" | "setItem"> | undefined;
}

async function defaultIsDocumentWindow(): Promise<boolean> {
  const { isTauri } = await import("@tauri-apps/api/core");
  if (!isTauri()) return false;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow().label === "main";
}

function defaultDeps(): Macos14NoticeDeps {
  return {
    platform: detectDesktopShortcutPlatform(),
    isDocumentWindow: defaultIsDocumentWindow,
    readOsVersion: async () => {
      const { invoke } = await import("@tauri-apps/api/core");
      return (await invoke<MacosVersion | null>("macos_product_version")) ?? null;
    },
    readAppVersion: async () => (await import("@tauri-apps/api/app")).getVersion(),
    storage: (() => { try { return globalThis.localStorage; } catch { return undefined; } })()
  };
}

/** Shows the notice if due. Resolves true when it was shown (and closed). Never throws: any failure
 * means no notice. The app version is stored before the box opens, so a quit or crash while it is
 * open does not show it again within the same version. */
export async function maybeShowMacos14Notice(overrides: Partial<Macos14NoticeDeps> = {}): Promise<boolean> {
  const deps = { ...defaultDeps(), ...overrides };
  try {
    // Platform first: Windows, Linux and the web build never read a version or touch storage.
    if (deps.platform !== "macos") return false;
    if (!(await deps.isDocumentWindow())) return false;
    const { storage } = deps;
    if (!storage) return false;
    const [osVersion, appVersion] = await Promise.all([deps.readOsVersion(), deps.readAppVersion()]);
    const lastShown = storage.getItem(MACOS14_NOTICE_STORAGE_KEY);
    if (!shouldShowMacos14Notice(deps.platform, osVersion, appVersion, lastShown)) return false;
    // If the mark cannot be saved, skip rather than ask again on every launch.
    storage.setItem(MACOS14_NOTICE_STORAGE_KEY, appVersion);
    // No in-window fallback: this notice is native-only.
    await nativePrompt(MACOS14_NOTICE_PROMPT, async () => "ok", undefined, undefined, deps.platform);
    return true;
  } catch (error) {
    console.warn("macOS 14 notice skipped", error);
    return false;
  }
}

let scheduled = false;
/** Called once from the document window's startup, after the first document is shown. Deferred and
 * never awaited, so it cannot delay startup; repeated calls (React StrictMode, reloads of the
 * effect) schedule it only once per page load. */
export function scheduleMacos14Notice(delayMs = 2000, overrides: Partial<Macos14NoticeDeps> = {}): void {
  if (scheduled) return;
  scheduled = true;
  setTimeout(() => { void maybeShowMacos14Notice(overrides); }, delayMs);
}

/** Test hook: forget that the notice was scheduled in this page load. */
export function resetMacos14NoticeScheduleForTests(): void {
  scheduled = false;
}
