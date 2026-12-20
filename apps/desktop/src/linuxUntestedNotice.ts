import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import { detectDesktopShortcutPlatform } from "./keyboardShortcuts";

/**
 * A one-time heads-up on the Linux desktop build: ChemDraft is tested on two Linux releases, and
 * this setup may be neither. The notice is a native message box, shown once ever (never on macOS,
 * Windows or the web build). The app requests the document window as its owner; on Linux the box is
 * shown free-standing, because the GTK3 backend of the dialog library ignores the owner (true of
 * every native message box there, and not worked around here). "Report an
 * issue…" opens ChemDraft's GitHub issues page through the fixed `open_issue_tracker` command,
 * which takes no URL. Nothing is sent anywhere.
 */
export const LINUX_UNTESTED_NOTICE_STORAGE_KEY = "chemdraft.linux-untested-notice.shown.v1";
export const LINUX_UNTESTED_NOTICE_TITLE = "ChemDraft on Linux";
export const LINUX_UNTESTED_NOTICE_MESSAGE =
  "ChemDraft is tested on Ubuntu 24.04 LTS and Fedora 45, with X11 and Wayland. "
  + "It hasn't been tested on your Linux setup. If something doesn't work, "
  + "please report it on GitHub so we can fix it.";
export const LINUX_UNTESTED_NOTICE_REPORT_LABEL = "Report an issue…";
export const LINUX_UNTESTED_NOTICE_OK_LABEL = "OK";
export const OPEN_ISSUE_TRACKER_COMMAND = "open_issue_tracker";

export interface LinuxUntestedNoticeBox {
  title: string;
  message: string;
  /** The button that acts (the default) and the button that only closes the box. */
  reportLabel: string;
  okLabel: string;
}

export interface LinuxUntestedNoticeDeps {
  platform: ShortcutPlatform;
  /** True only in the desktop app's document window; false in the web build and other windows. */
  isDocumentWindow: () => boolean | Promise<boolean>;
  storage: Pick<Storage, "getItem" | "setItem"> | undefined;
  /** Shows the native box and resolves with the label of the button that was pressed. */
  showBox: (box: LinuxUntestedNoticeBox) => Promise<string>;
  /** Calls a native command by name. Called with the command name only, never with arguments. */
  invoke: (command: string) => Promise<unknown>;
}

async function defaultIsDocumentWindow(): Promise<boolean> {
  const { isTauri } = await import("@tauri-apps/api/core");
  if (!isTauri()) return false;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow().label === "main";
}

/** Native message box through `nativeMessageBox` (the one module that reaches the dialog runtime),
 * held open through the shared utility suspension like every other native notice. The buttons keep
 * this notice's own layout: Enter picks the first slot, "Report an issue…", and Escape or closing the
 * box gives the cancel slot, "OK". The dialog plugin asks for the document window as owner; on Linux
 * the GTK3 backend ignores it, so the box is free-standing there. There is no in-window fallback. */
async function defaultShowBox(box: LinuxUntestedNoticeBox): Promise<string> {
  const { nativeMessageBox } = await import("./nativePrompt");
  return nativeMessageBox(box.message, {
    title: box.title, kind: "info", buttons: { ok: box.reportLabel, cancel: box.okLabel }
  });
}

function defaultDeps(): LinuxUntestedNoticeDeps {
  return {
    platform: detectDesktopShortcutPlatform(),
    isDocumentWindow: defaultIsDocumentWindow,
    storage: (() => { try { return globalThis.localStorage; } catch { return undefined; } })(),
    showBox: defaultShowBox,
    invoke: async (command) => (await import("@tauri-apps/api/core")).invoke(command)
  };
}

/** Shows the notice if due. Resolves true when it was shown (and closed). Never throws: any failure,
 * above all of storage, means no notice. The mark is stored before the box opens, so a quit or crash
 * while it is open does not show it again. */
export async function maybeShowLinuxUntestedNotice(
  overrides: Partial<LinuxUntestedNoticeDeps> = {}
): Promise<boolean> {
  const deps = { ...defaultDeps(), ...overrides };
  try {
    // Platform first: macOS, Windows and the web build never touch storage.
    if (deps.platform !== "linux") return false;
    if (!(await deps.isDocumentWindow())) return false;
    const { storage } = deps;
    if (!storage) return false;
    if (storage.getItem(LINUX_UNTESTED_NOTICE_STORAGE_KEY) !== null) return false;
    // If the mark cannot be saved, skip rather than ask again on every launch.
    storage.setItem(LINUX_UNTESTED_NOTICE_STORAGE_KEY, "1");
    const pressed = await deps.showBox({
      title: LINUX_UNTESTED_NOTICE_TITLE,
      message: LINUX_UNTESTED_NOTICE_MESSAGE,
      reportLabel: LINUX_UNTESTED_NOTICE_REPORT_LABEL,
      okLabel: LINUX_UNTESTED_NOTICE_OK_LABEL
    });
    if (pressed === LINUX_UNTESTED_NOTICE_REPORT_LABEL) {
      try {
        await deps.invoke(OPEN_ISSUE_TRACKER_COMMAND);
      } catch (error) {
        console.warn("Could not open the ChemDraft issue tracker", error);
      }
    }
    return true;
  } catch (error) {
    console.warn("Linux untested notice skipped", error);
    return false;
  }
}

let scheduled = false;
/** Called once from the document window's startup, after the first document is shown. Deferred and
 * never awaited, so it cannot delay startup; repeated calls schedule it only once per page load. */
export function scheduleLinuxUntestedNotice(
  delayMs = 2000,
  overrides: Partial<LinuxUntestedNoticeDeps> = {}
): void {
  if (scheduled) return;
  scheduled = true;
  setTimeout(() => { void maybeShowLinuxUntestedNotice(overrides); }, delayMs);
}

/** Test hook: forget that the notice was scheduled in this page load. */
export function resetLinuxUntestedNoticeScheduleForTests(): void {
  scheduled = false;
}
