// The detection keyboardShortcuts.ts wraps as detectDesktopShortcutPlatform(), taken from the engine
// directly so the About window does not load the whole command registry.
import { detectShortcutPlatform, type ShortcutPlatform } from "@chemdraft/shortcut-engine";

/**
 * The plain version as the running build shows it on every platform. The platform defaults to
 * detection so one test host can check every platform. Mirrors `display_version` in src-tauri/src/lib.rs.
 */
export function versionLabel(version: string, _platform: ShortcutPlatform = detectShortcutPlatform()): string {
  return version;
}

/**
 * The document window title. macOS, Windows and the browser keep "Name — ChemDraft"; the Linux
 * desktop build names its plain version ("Name — ChemDraft 1.2.3"), as Rust's main_window_title
 * does before a document is open. Pass "web" for the browser build.
 */
export function documentWindowTitle(
  documentName: string,
  dirty: boolean,
  worktreeLabel: string,
  version: string,
  platform: ShortcutPlatform | "web" = detectShortcutPlatform()
): string {
  const product = platform === "linux" ? "ChemDraft " + versionLabel(version, platform) : "ChemDraft";
  return `${documentName}${dirty ? " •" : ""} — ${product}${worktreeLabel ? ` — ${worktreeLabel}` : ""}`;
}
