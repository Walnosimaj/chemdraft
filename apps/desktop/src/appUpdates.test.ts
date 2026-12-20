import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// These tests exercise update policy and injected flow dependencies without loading native UI.
vi.mock("./nativePrompt", () => ({ nativePrompt: vi.fn() }));

import {
  AUTO_CHECK_INTERVAL_MS,
  LAST_AUTO_CHECK_STORAGE_KEY,
  LINUX_RELEASES_PAGE_URL,
  LINUX_UNSUPPORTED_UPDATE_MESSAGE,
  SIGNED_VERSION_MESSAGE,
  STABLE_APP_IDENTIFIER,
  UPDATE_CANCELED_MESSAGE,
  appUpdateChannelNotice,
  appUpdateChecksAllowed,
  appUpdatesSupported,
  autoCheckDue,
  downloadProgressLabel,
  planUpdateCheck,
  readLastAutoCheck,
  runPlannedUpdateCheck,
  runUpdateFlow,
  showWindowIfHidden,
  signedVersionFailure,
  updateFailureText,
  updatePromptText,
  writeLastAutoCheck,
  type AvailableUpdate,
  type UpdateDownloadEvent,
  type UpdateFlowDeps
} from "./appUpdates";

const released = { isDesktop: true, platform: "windows", identifier: STABLE_APP_IDENTIFIER, isDevServer: false };

describe("which builds check for updates", () => {
  it("shows the development notice for dev identifiers and the dev server, but not the stable build", () => {
    const notice = "Updates are off in development builds. Install the released ChemDraft to get updates.";
    expect(appUpdateChannelNotice({ ...released, identifier: "org.chemdraft.desktop.dev" })).toBe(notice);
    expect(appUpdateChannelNotice({ ...released, identifier: undefined })).toBe(notice);
    expect(appUpdateChannelNotice({ ...released, isDevServer: true })).toBe(notice);
    expect(appUpdateChannelNotice(released)).toBeUndefined();
  });

  it("keeps the webview status-line notice equal to the native message", () => {
    const nativeSource = readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8");
    const nativeMessage = nativeSource.match(/const DEVELOPMENT_UPDATES_MESSAGE: &str =\s*"([^"]+)";/)?.[1];
    expect(nativeMessage).toBeDefined();
    expect(appUpdateChannelNotice({ ...released, identifier: "org.chemdraft.desktop.dev" })).toBe(nativeMessage);
  });

  it("offers the channel on Windows and Linux desktop only", () => {
    expect(appUpdatesSupported({ isDesktop: true, platform: "windows" })).toBe(true);
    expect(appUpdatesSupported({ isDesktop: true, platform: "linux" })).toBe(true);
    expect(appUpdatesSupported({ isDesktop: true, platform: "macos" })).toBe(false); // Sparkle's job
    expect(appUpdatesSupported({ isDesktop: false, platform: "windows" })).toBe(false);
    expect(appUpdatesSupported({ isDesktop: false, platform: "linux" })).toBe(false);
  });

  it("lets only the released build check — never a branch build or a dev session", () => {
    expect(appUpdateChecksAllowed(released)).toBe(true);
    expect(appUpdateChecksAllowed({ ...released, identifier: "org.chemdraft.desktop.dev.chemdraft" })).toBe(false);
    expect(appUpdateChecksAllowed({ ...released, identifier: undefined })).toBe(false);
    expect(appUpdateChecksAllowed({ ...released, isDevServer: true })).toBe(false);
    expect(appUpdateChecksAllowed({ ...released, platform: "macos" })).toBe(false);
  });
});

describe("automatic check cadence", () => {
  const now = 1_800_000_000_000;

  it("checks when never checked, and again once the interval has passed", () => {
    expect(autoCheckDue(undefined, now)).toBe(true);
    expect(autoCheckDue(now - AUTO_CHECK_INTERVAL_MS + 1, now)).toBe(false);
    expect(autoCheckDue(now - AUTO_CHECK_INTERVAL_MS, now)).toBe(true);
  });

  it("does not let a future or corrupt timestamp suppress checks", () => {
    expect(autoCheckDue(now + 60_000, now)).toBe(true);
    expect(autoCheckDue(Number.NaN, now)).toBe(true);
  });

  it("round-trips the last check through storage and survives storage that throws", () => {
    const values = new Map<string, string>();
    const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) };
    writeLastAutoCheck(storage, now);
    expect(values.get(LAST_AUTO_CHECK_STORAGE_KEY)).toBe(String(now));
    expect(readLastAutoCheck(storage)).toBe(now);

    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      }
    };
    expect(readLastAutoCheck(broken)).toBeUndefined();
    expect(() => writeLastAutoCheck(broken, now)).not.toThrow();
    expect(readLastAutoCheck(undefined)).toBeUndefined();
  });
});

describe("prompt and progress text", () => {
  it("names both versions and includes release notes when present", () => {
    const text = updatePromptText({ version: "0.3.6", currentVersion: "0.3.5", body: "Faster export." });
    expect(text).toContain("ChemDraft 0.3.6 is available — you have 0.3.5.");
    expect(text).toContain("Faster export.");
    expect(text).toContain("saves your document");
    expect(updatePromptText({ version: "0.3.6", currentVersion: "0.3.5", body: "  " })).not.toContain("\n\n\n");
    expect(updatePromptText({ version: "0.3.6", currentVersion: "0.3.5", body: "**Important.**" })).not.toContain("**");
  });

  it("reports percent when the size is known, and megabytes when it is not", () => {
    expect(downloadProgressLabel("0.3.6", 5 * 1024 * 1024, 20 * 1024 * 1024)).toBe(
      "Downloading ChemDraft 0.3.6: 25% (5.0 of 20.0 MB)"
    );
    expect(downloadProgressLabel("0.3.6", 3 * 1024 * 1024, undefined)).toBe("Downloading ChemDraft 0.3.6: 3.0 MB");
    expect(downloadProgressLabel("0.3.6", 30, 20)).toContain("100%");
  });
});

function fakeUpdate(overrides: Partial<AvailableUpdate> = {}): AvailableUpdate & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    version: "0.3.6",
    currentVersion: "0.3.5",
    body: "Notes",
    download: vi.fn(async (onEvent?: (event: UpdateDownloadEvent) => void) => {
      calls.push("download");
      onEvent?.({ event: "Started", data: { contentLength: 200 } });
      onEvent?.({ event: "Progress", data: { chunkLength: 100 } });
      onEvent?.({ event: "Progress", data: { chunkLength: 100 } });
      onEvent?.({ event: "Finished" });
    }),
    install: vi.fn(async () => {
      calls.push("install");
    }),
    close: vi.fn(async () => {
      calls.push("close");
    }),
    ...overrides
  };
}

function deps(overrides: Partial<UpdateFlowDeps> = {}, order: string[] = []): UpdateFlowDeps {
  return {
    check: vi.fn(async () => null),
    confirm: vi.fn(async () => true),
    message: vi.fn(async () => undefined),
    setStatus: vi.fn(),
    flushSession: vi.fn(async () => {
      order.push("flush");
    }),
    showDocumentWindow: vi.fn(async () => {
      order.push("show-window");
    }),
    restart: vi.fn(async () => {
      order.push("restart");
    }),
    ...overrides
  };
}

describe("runUpdateFlow", () => {
  it("says so on a manual check with nothing new, and stays silent on an automatic one", async () => {
    const manual = deps();
    expect(await runUpdateFlow("manual", manual)).toBe("up-to-date");
    expect(manual.message).toHaveBeenCalledWith("You're running the latest version of ChemDraft.", expect.anything());

    const automatic = deps();
    expect(await runUpdateFlow("automatic", automatic)).toBe("up-to-date");
    expect(automatic.message).not.toHaveBeenCalled();
  });

  it("reports a failed manual check, and keeps an offline launch check quiet", async () => {
    const offline = () => Promise.reject(new Error("offline"));
    const manual = deps({ check: vi.fn(offline) });
    expect(await runUpdateFlow("manual", manual)).toBe("check-failed");
    expect(manual.message).toHaveBeenCalledWith("Could not check for updates: offline", expect.objectContaining({ kind: "error" }));

    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const automatic = deps({ check: vi.fn(offline) });
    expect(await runUpdateFlow("automatic", automatic)).toBe("check-failed");
    expect(automatic.message).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("never installs without asking, and releases the update when declined", async () => {
    const update = fakeUpdate();
    const declined = deps({ check: vi.fn(async () => update), confirm: vi.fn(async () => false) });
    expect(await runUpdateFlow("automatic", declined)).toBe("declined");
    expect(update.calls).toEqual(["close"]);
    expect(declined.flushSession).not.toHaveBeenCalled();
  });

  it("releases the update and installs nothing when the prompt itself fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const update = fakeUpdate();
    const flow = deps({
      check: vi.fn(async () => update),
      confirm: vi.fn(() => Promise.reject(new Error("dialog unavailable")))
    });
    expect(await runUpdateFlow("automatic", flow)).toBe("check-failed");
    expect(update.calls).toEqual(["close"]);
    expect(flow.flushSession).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("downloads, then saves the document, then installs — in that order", async () => {
    const order: string[] = [];
    const update = fakeUpdate();
    update.download = vi.fn(async (onEvent) => {
      order.push("download");
      onEvent?.({ event: "Started", data: { contentLength: 200 } });
      onEvent?.({ event: "Progress", data: { chunkLength: 100 } });
    });
    update.install = vi.fn(async () => {
      order.push("install");
    });
    const flow = deps({ check: vi.fn(async () => update) }, order);
    expect(await runUpdateFlow("manual", flow)).toBe("installing");
    expect(order).toEqual(["download", "flush", "install"]);
    expect(flow.setStatus).toHaveBeenCalledWith("Downloading ChemDraft 0.3.6: 50% (0.0 of 0.0 MB)");
  });

  it("does not install when the document could not be saved", async () => {
    const update = fakeUpdate();
    const flow = deps({
      check: vi.fn(async () => update),
      flushSession: vi.fn(() => Promise.reject(new Error("disk full")))
    });
    expect(await runUpdateFlow("manual", flow)).toBe("install-failed");
    expect(update.install).not.toHaveBeenCalled();
    expect(flow.message).toHaveBeenCalledWith(
      "ChemDraft 0.3.6 could not be installed: disk full",
      expect.objectContaining({ kind: "error" })
    );
  });

  it("reports a failed download or signature check and leaves the app running", async () => {
    const update = fakeUpdate({
      download: vi.fn(() => Promise.reject(new Error("signature verification failed")))
    });
    const flow = deps({ check: vi.fn(async () => update) });
    expect(await runUpdateFlow("automatic", flow)).toBe("install-failed");
    expect(flow.flushSession).not.toHaveBeenCalled();
    expect(update.install).not.toHaveBeenCalled();
    expect(flow.message).toHaveBeenCalledWith(expect.stringContaining("signature verification failed"), expect.anything());
  });

  it("after a cancelled UAC prompt, shows the window, reports the error, closes the update handle and returns install-failed", async () => {
    const order: string[] = [];
    const cancelled = "The operation was canceled by the user. (os error 1223)";
    const update = fakeUpdate({
      install: vi.fn(() => Promise.reject(new Error(cancelled))),
      close: vi.fn(async () => {
        order.push("close");
      })
    });
    const flow = deps(
      {
        check: vi.fn(async () => update),
        message: vi.fn(async () => {
          order.push("message");
        })
      },
      order
    );
    expect(await runUpdateFlow("manual", flow)).toBe("install-failed");
    expect(order).toEqual(["flush", "show-window", "message", "close"]);
    expect(flow.message).toHaveBeenCalledWith(
      `ChemDraft 0.3.6 could not be installed: ${cancelled}`,
      expect.objectContaining({ kind: "error" })
    );
    expect(flow.setStatus).toHaveBeenLastCalledWith("ChemDraft 0.3.6 was not installed");
    // The native handle is released once, after the error was reported; the plugin's own check
    // decides whether the next check offers the version again.
    expect(update.install).toHaveBeenCalledTimes(1);
    expect(update.close).toHaveBeenCalledTimes(1);
  });

  it("still reports the failed install when the window cannot be shown", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const update = fakeUpdate({ install: vi.fn(() => Promise.reject(new Error("installer missing"))) });
    const flow = deps({
      check: vi.fn(async () => update),
      showDocumentWindow: vi.fn(() => Promise.reject(new Error("window gone")))
    });
    expect(await runUpdateFlow("automatic", flow)).toBe("install-failed");
    expect(flow.message).toHaveBeenCalledWith(
      "ChemDraft 0.3.6 could not be installed: installer missing",
      expect.objectContaining({ kind: "error" })
    );
    expect(update.close).toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("leaves the window alone when nothing failed or nothing was installed", async () => {
    const installed = deps({ check: vi.fn(async () => fakeUpdate()) });
    expect(await runUpdateFlow("manual", installed)).toBe("installing");
    expect(installed.showDocumentWindow).not.toHaveBeenCalled();

    const declined = deps({ check: vi.fn(async () => fakeUpdate()), confirm: vi.fn(async () => false) });
    expect(await runUpdateFlow("manual", declined)).toBe("declined");
    expect(declined.showDocumentWindow).not.toHaveBeenCalled();
  });
});

describe("showWindowIfHidden", () => {
  function fakeWindow(visible: boolean) {
    const calls: string[] = [];
    return {
      calls,
      isVisible: vi.fn(async () => visible),
      show: vi.fn(async () => {
        calls.push("show");
      }),
      setFocus: vi.fn(async () => {
        calls.push("focus");
      })
    };
  }

  it("shows, then focuses, a hidden window", async () => {
    const hidden = fakeWindow(false);
    await showWindowIfHidden(hidden);
    expect(hidden.calls).toEqual(["show", "focus"]);
  });

  it("leaves a visible window as it is", async () => {
    const visible = fakeWindow(true);
    await showWindowIfHidden(visible);
    expect(visible.calls).toEqual([]);
  });
});

// ---- Linux ------------------------------------------------------------------------------------

const linux = { ...released, platform: "linux" };
const LINUX = { platform: "linux" } as const;

describe("which Linux builds check for updates", () => {
  it("runs the Linux flow on a released Linux desktop, and Windows as before", () => {
    expect(planUpdateCheck("manual", linux)).toEqual({ kind: "run", target: LINUX });
    expect(planUpdateCheck("automatic", linux)).toEqual({ kind: "run", target: LINUX });
    expect(planUpdateCheck("manual", released)).toEqual({ kind: "run", target: { platform: "windows" } });
    expect(appUpdateChecksAllowed(linux)).toBe(true);
  });

  it("gives a dev or branch build the development notice, on Linux as on Windows, and never checks", () => {
    const notice = appUpdateChannelNotice({ identifier: "org.chemdraft.desktop.dev", isDevServer: false });
    for (const platform of ["windows", "linux"]) {
      const dev = { ...released, platform, identifier: "org.chemdraft.desktop.dev" };
      expect(planUpdateCheck("manual", dev)).toEqual({ kind: "status", text: notice });
      expect(planUpdateCheck("automatic", dev)).toEqual({ kind: "skip" });
      expect(appUpdateChecksAllowed(dev)).toBe(false);
    }
  });

  it("leaves macOS to Sparkle and the web build alone", () => {
    expect(planUpdateCheck("manual", { ...released, platform: "macos" })).toEqual({ kind: "skip" });
    expect(planUpdateCheck("manual", { ...linux, isDesktop: false })).toEqual({ kind: "skip" });
  });

  it("points an unsupported run at the releases page", () => {
    expect(LINUX_RELEASES_PAGE_URL).toBe("https://github.com/jgassens/ChemDraft/releases");
    expect(LINUX_UNSUPPORTED_UPDATE_MESSAGE.endsWith(LINUX_RELEASES_PAGE_URL)).toBe(true);
  });

  it("keeps the webview texts equal to the native ones", () => {
    const nativeSource = readFileSync(new URL("../src-tauri/src/app_update_install.rs", import.meta.url), "utf8");
    expect(nativeSource.match(/const UNSUPPORTED_RUN_MESSAGE: &str = "([^"]+)";/)?.[1]).toBe(LINUX_UNSUPPORTED_UPDATE_MESSAGE);
    expect(nativeSource.match(/const UPDATE_CANCELED_MESSAGE: &str = "([^"]+)";/)?.[1]).toBe(UPDATE_CANCELED_MESSAGE);
    expect(nativeSource.match(/const SIGNED_VERSION_MESSAGE: &str =\s+"([^"]+)";/)?.[1]).toBe(SIGNED_VERSION_MESSAGE);
    expect(nativeSource.match(/const STABLE_APP_IDENTIFIER: &str = "([^"]+)";/)?.[1]).toBe(STABLE_APP_IDENTIFIER);
  });
});

// How tauri-plugin-updater 2.12.0's MissingSignedVersion and SignedVersionMismatch read when its Windows
// download rejects (error.rs; their first sentences). A Rust test checks the starts against the plugin.
const PLUGIN_MISSING_SIGNED_VERSION =
  "The update signature does not specify the version it was signed for, which `requireSignedVersion` requires.";
const pluginSignedVersionMismatch = (signed: string, announced: string) =>
  `The update was signed for version ${signed} but the update endpoint announced version ${announced}.`;

describe("a signature without the feed's version", () => {
  it("is recognized from the plugin's two errors and nothing else", () => {
    expect(SIGNED_VERSION_MESSAGE).toBe("This update's signature doesn't match its version. Nothing was installed.");
    for (const error of [
      PLUGIN_MISSING_SIGNED_VERSION,
      pluginSignedVersionMismatch("1.2.5", "1.2.6"),
      pluginSignedVersionMismatch("1.2.7", "1.2.6"),
      new Error(pluginSignedVersionMismatch("1.2.5", "1.2.6"))
    ]) {
      expect(signedVersionFailure(error), String(error)).toBe(true);
    }
    for (const error of ["signature verification failed", "Download request failed with status: 404 Not Found", "", undefined, new Error("os error 1223")]) {
      expect(signedVersionFailure(error), String(error)).toBe(false);
    }
  });

  it("reads one plain message on Windows and Linux, from the download or the install", () => {
    for (const target of [{ platform: "windows" }, { platform: "linux" }] as const) {
      for (const step of ["download", "install"] as const) {
        expect(updateFailureText(PLUGIN_MISSING_SIGNED_VERSION, step, "1.2.6", target)).toBe(SIGNED_VERSION_MESSAGE);
        expect(updateFailureText(pluginSignedVersionMismatch("1.2.5", "1.2.6"), step, "1.2.6", target)).toBe(SIGNED_VERSION_MESSAGE);
      }
    }
    // Linux's native download already words it so; shown as it comes.
    expect(updateFailureText(SIGNED_VERSION_MESSAGE, "download", "1.2.6", { platform: "linux" })).toBe(SIGNED_VERSION_MESSAGE);
  });

  it("leaves every other failure worded as before", () => {
    expect(updateFailureText(new Error("installer missing"), "install", "0.3.6")).toBe("ChemDraft 0.3.6 could not be installed: installer missing");
    expect(updateFailureText("signature verification failed", "download", "0.3.6", { platform: "windows" }))
      .toBe("ChemDraft 0.3.6 could not be installed: signature verification failed");
    expect(updateFailureText("Couldn't download ChemDraft 0.3.6: offline. Nothing was installed.", "download", "0.3.6", { platform: "linux" }))
      .toBe("Couldn't download ChemDraft 0.3.6: offline. Nothing was installed.");
    expect(updateFailureText(new Error("disk full"), "save", "0.3.6", { platform: "linux" })).toBe("ChemDraft 0.3.6 could not be installed: disk full");
  });

  it("on Windows, shows the plain message for the plugin's refusal, installs nothing and keeps ChemDraft running", async () => {
    const update = fakeUpdate({ download: vi.fn(() => Promise.reject(pluginSignedVersionMismatch("0.3.5", "0.3.6"))) });
    const flow = deps({ check: vi.fn(async () => update) });
    expect(await runUpdateFlow("manual", flow)).toBe("install-failed");
    expect(flow.message).toHaveBeenCalledWith(SIGNED_VERSION_MESSAGE, expect.objectContaining({ kind: "error" }));
    expect(flow.flushSession).not.toHaveBeenCalled();
    expect(update.install).not.toHaveBeenCalled();
    expect(update.close).toHaveBeenCalled();
    expect(flow.setStatus).toHaveBeenLastCalledWith("ChemDraft 0.3.6 was not installed");
  });

  it("on Linux, shows the native message as an error, installs nothing and keeps ChemDraft running", async () => {
    const update = fakeUpdate({ download: vi.fn(() => Promise.reject(SIGNED_VERSION_MESSAGE)) });
    const flow = deps({ check: vi.fn(async () => update) });
    expect(await runUpdateFlow("automatic", flow, { platform: "linux" })).toBe("install-failed");
    expect(flow.message).toHaveBeenCalledWith(SIGNED_VERSION_MESSAGE, expect.objectContaining({ kind: "error" }));
    expect(flow.restart).not.toHaveBeenCalled();
    expect(update.install).not.toHaveBeenCalled();
  });
});

describe("runPlannedUpdateCheck", () => {
  it("shows the development notice on the status line without checking", async () => {
    const flow = deps();
    expect(await runPlannedUpdateCheck("manual", { ...linux, isDevServer: true }, flow)).toBe("skipped");
    expect(flow.check).not.toHaveBeenCalled();
    expect(flow.setStatus).toHaveBeenCalledWith(expect.stringContaining("Updates are off in development builds"));
  });

  it("does nothing on macOS (Sparkle) or the web build", async () => {
    for (const info of [{ ...released, platform: "macos" }, { ...linux, isDesktop: false }]) {
      const flow = deps();
      expect(await runPlannedUpdateCheck("manual", info, flow)).toBe("skipped");
      expect(flow.check).not.toHaveBeenCalled();
      expect(flow.message).not.toHaveBeenCalled();
    }
  });

  it("runs the flow on Linux and Windows", async () => {
    for (const info of [linux, released]) {
      const flow = deps();
      expect(await runPlannedUpdateCheck("manual", info, flow)).toBe("up-to-date");
      expect(flow.check).toHaveBeenCalledTimes(1);
    }
  });

  it("on an unsupported Linux run (refused natively), shows the releases page and never downloads", async () => {
    const refused = vi.fn(() => Promise.reject(LINUX_UNSUPPORTED_UPDATE_MESSAGE));
    const manual = deps({ check: refused });
    expect(await runPlannedUpdateCheck("manual", linux, manual)).toBe("unsupported");
    expect(manual.message).toHaveBeenCalledWith(LINUX_UNSUPPORTED_UPDATE_MESSAGE, expect.objectContaining({ kind: "info" }));
    expect(manual.confirm).not.toHaveBeenCalled();

    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const automatic = deps({ check: vi.fn(() => Promise.reject(LINUX_UNSUPPORTED_UPDATE_MESSAGE)) });
    expect(await runPlannedUpdateCheck("automatic", linux, automatic)).toBe("unsupported");
    expect(automatic.message).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("does not treat the releases-page text as special on Windows", async () => {
    const flow = deps({ check: vi.fn(() => Promise.reject(LINUX_UNSUPPORTED_UPDATE_MESSAGE)) });
    expect(await runPlannedUpdateCheck("manual", released, flow)).toBe("check-failed");
    expect(flow.message).toHaveBeenCalledWith(
      `Could not check for updates: ${LINUX_UNSUPPORTED_UPDATE_MESSAGE}`,
      expect.objectContaining({ kind: "error" })
    );
  });
});

describe("runUpdateFlow on Linux", () => {
  it("says it restarts, and that the .deb asks for the administrator password", () => {
    const update = { version: "1.2.6", currentVersion: "1.2.5" };
    expect(updatePromptText(update, LINUX)).toContain("saves your document, and restarts");
    expect(updatePromptText(update, LINUX)).toContain("asks for the administrator password");
    expect(updatePromptText(update)).toContain("closes, and reopens when the update finishes");
  });

  it("downloads, saves, installs, saves again, then restarts", async () => {
    const order: string[] = [];
    const update = fakeUpdate({
      download: vi.fn(async () => {
        order.push("download");
      }),
      install: vi.fn(async () => {
        order.push("install");
      }),
      close: vi.fn(async () => {
        order.push("close");
      })
    });
    const flow = deps({ check: vi.fn(async () => update) }, order);
    expect(await runUpdateFlow("manual", flow, LINUX)).toBe("restarting");
    expect(order).toEqual(["download", "flush", "install", "close", "flush", "restart"]);
    expect(flow.message).not.toHaveBeenCalled();
  });

  it("never restarts Windows itself: the installer does", async () => {
    const flow = deps({ check: vi.fn(async () => fakeUpdate()) });
    expect(await runUpdateFlow("manual", flow)).toBe("installing");
    expect(flow.restart).not.toHaveBeenCalled();
  });

  it("does not restart when the session could not be saved after the install", async () => {
    let flushes = 0;
    const flow = deps({
      check: vi.fn(async () => fakeUpdate()),
      flushSession: vi.fn(async () => {
        flushes += 1;
        if (flushes === 2) throw new Error("disk full");
      })
    });
    expect(await runUpdateFlow("manual", flow, LINUX)).toBe("installed");
    expect(flow.restart).not.toHaveBeenCalled();
    expect(flow.message).toHaveBeenCalledWith(
      "ChemDraft 0.3.6 is installed, but your document couldn't be saved (disk full), so ChemDraft didn't restart. Save your work, then quit and reopen ChemDraft.",
      expect.objectContaining({ kind: "error" })
    );
  });

  it("says how to finish when the restart itself fails", async () => {
    const flow = deps({
      check: vi.fn(async () => fakeUpdate()),
      restart: vi.fn(() => Promise.reject(new Error("not allowed")))
    });
    expect(await runUpdateFlow("manual", flow, LINUX)).toBe("installed");
    expect(flow.message).toHaveBeenCalledWith(
      "ChemDraft 0.3.6 is installed, but ChemDraft couldn't restart itself (not allowed). Quit and reopen ChemDraft to use it.",
      expect.objectContaining({ kind: "error" })
    );
  });

  it("shows a cancelled password prompt as information and keeps ChemDraft running", async () => {
    const update = fakeUpdate({ install: vi.fn(() => Promise.reject(UPDATE_CANCELED_MESSAGE)) });
    const flow = deps({ check: vi.fn(async () => update) });
    expect(await runUpdateFlow("manual", flow, LINUX)).toBe("install-failed");
    expect(flow.message).toHaveBeenCalledWith("Update canceled.", expect.objectContaining({ kind: "info" }));
    expect(flow.setStatus).toHaveBeenLastCalledWith("Update canceled");
    expect(flow.restart).not.toHaveBeenCalled();
    expect(update.close).toHaveBeenCalledTimes(1);
  });

  it("shows each native install failure as it comes, as an error", async () => {
    // The native side (app_update_install.rs) words these; the plugin rejects with the plain string.
    for (const text of [
      "ChemDraft couldn't ask for the administrator password on this desktop, so ChemDraft 0.3.6 wasn't installed. Install the .deb by hand from the releases page: https://github.com/jgassens/ChemDraft/releases/tag/v0.3.6",
      "ChemDraft couldn't replace /home/ada/Applications/ChemDraft.AppImage: the folder isn't writable. Download 0.3.6 from the releases page: https://github.com/jgassens/ChemDraft/releases/tag/v0.3.6",
      "dpkg couldn't install ChemDraft 0.3.6 (it exited with code 1). Install the .deb by hand from the releases page: https://github.com/jgassens/ChemDraft/releases/tag/v0.3.6"
    ]) {
      const update = fakeUpdate({ install: vi.fn(() => Promise.reject(text)) });
      const flow = deps({ check: vi.fn(async () => update) });
      expect(await runUpdateFlow("manual", flow, LINUX)).toBe("install-failed");
      expect(flow.message).toHaveBeenCalledWith(text, expect.objectContaining({ kind: "error" }));
      expect(flow.restart).not.toHaveBeenCalled();
    }
  });

  it("shows a failed signature check as it comes, and installs nothing", async () => {
    const text = "ChemDraft 0.3.6 wasn't installed: the download failed its signature check, so it may be damaged or not from ChemDraft. Nothing was installed.";
    const update = fakeUpdate({ download: vi.fn(() => Promise.reject(text)) });
    const flow = deps({ check: vi.fn(async () => update) });
    expect(await runUpdateFlow("automatic", flow, LINUX)).toBe("install-failed");
    expect(flow.message).toHaveBeenCalledWith(text, expect.objectContaining({ kind: "error" }));
    expect(update.install).not.toHaveBeenCalled();
    expect(flow.flushSession).not.toHaveBeenCalled();
  });

  it("shows an AppImage folder that isn't writable at the download, with the release link, and saves or installs nothing", async () => {
    // The native download refuses before fetching anything (check_before_download in app_update_install.rs).
    const text = "ChemDraft couldn't replace /home/ada/Applications/ChemDraft.AppImage: the folder isn't writable. Download 0.3.6 from the releases page: https://github.com/jgassens/ChemDraft/releases/tag/v0.3.6";
    const update = fakeUpdate({ download: vi.fn(() => Promise.reject(text)) });
    const flow = deps({ check: vi.fn(async () => update) });
    expect(await runUpdateFlow("manual", flow, LINUX)).toBe("install-failed");
    expect(flow.message).toHaveBeenCalledWith(text, expect.objectContaining({ kind: "error" }));
    expect(flow.setStatus).toHaveBeenLastCalledWith("ChemDraft 0.3.6 was not installed");
    expect(flow.flushSession).not.toHaveBeenCalled();
    expect(update.install).not.toHaveBeenCalled();
    expect(flow.restart).not.toHaveBeenCalled();
    expect(update.close).toHaveBeenCalledTimes(1);
  });

  it("words a failed save before the install itself, since it is the webview's own step", async () => {
    const update = fakeUpdate();
    const flow = deps({ check: vi.fn(async () => update), flushSession: vi.fn(() => Promise.reject(new Error("disk full"))) });
    expect(await runUpdateFlow("manual", flow, LINUX)).toBe("install-failed");
    expect(update.install).not.toHaveBeenCalled();
    expect(flow.message).toHaveBeenCalledWith("ChemDraft 0.3.6 could not be installed: disk full", expect.objectContaining({ kind: "error" }));
  });

  it("shows a failed manual check as it comes (network, missing feed), and stays quiet at launch", async () => {
    for (const text of [
      "Couldn't check for updates: couldn't connect to the update server.",
      "Couldn't check for updates: the update feed wasn't found on the server."
    ]) {
      const manual = deps({ check: vi.fn(() => Promise.reject(text)) });
      expect(await runUpdateFlow("manual", manual, LINUX)).toBe("check-failed");
      expect(manual.message).toHaveBeenCalledWith(text, expect.objectContaining({ kind: "error" }));
    }
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const automatic = deps({ check: vi.fn(() => Promise.reject("Couldn't check for updates: offline.")) });
    expect(await runUpdateFlow("automatic", automatic, LINUX)).toBe("check-failed");
    expect(automatic.message).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

// The plugin's real JS `Update` (@tauri-apps/plugin-updater 2.12.0) over a mocked IPC: `close()`
// closes the downloaded bytes first, then the update, and stops at the first rejection. So the
// native side must leave the bytes in its table after a failed install (as the plugin's own install
// does, and app_update_install.rs's Linux install now does) for the flow's cleanup to free both.
describe("Linux update resources with the plugin's real Update", () => {
  type NativeArgs = { rid?: number; bytesRid?: number; updateRid?: number };

  /** The webview's resource table as the native updater keeps it. `install` fails with `failure`
   *  (or succeeds when it is undefined); `closeBytesOnFailure` is the old native behaviour. */
  function nativeUpdater(options: { failure?: string; closeBytesOnFailure?: boolean }) {
    const table = new Map<number, "update" | "bytes">();
    let next = 1;
    const handler = (cmd: string, args: unknown) => {
      const { rid, bytesRid } = (args ?? {}) as NativeArgs;
      switch (cmd) {
        case "plugin:updater|check": {
          const id = next++;
          table.set(id, "update");
          return { rid: id, currentVersion: "1.2.5", version: "1.2.6", body: "" };
        }
        case "plugin:updater|download": {
          if (table.get(rid!) !== "update") throw new Error(`no update ${rid}`);
          const id = next++;
          table.set(id, "bytes");
          return id;
        }
        case "plugin:updater|install": {
          if (table.get(bytesRid!) !== "bytes") throw new Error(`no bytes ${bytesRid}`);
          if (options.failure === undefined) {
            table.delete(bytesRid!); // closed natively on success only
            return null;
          }
          if (options.closeBytesOnFailure) table.delete(bytesRid!);
          throw options.failure;
        }
        case "plugin:resources|close": {
          if (!table.delete(rid!)) throw new Error(`resource id ${rid} is invalid`);
          return null;
        }
        default:
          throw new Error(`unexpected command ${cmd}`);
      }
    };
    return { table, handler };
  }

  const globals = globalThis as unknown as { window?: unknown };

  beforeEach(() => {
    globals.window = globalThis;
  });

  afterEach(async () => {
    const { clearMocks } = await import("@tauri-apps/api/mocks");
    clearMocks();
    delete globals.window;
  });

  /** One Linux flow with the real `check()`, recording every rejection of `Update.close()`. */
  async function runWithRealUpdate(native: ReturnType<typeof nativeUpdater>) {
    const { mockIPC } = await import("@tauri-apps/api/mocks");
    const { check } = await import("@tauri-apps/plugin-updater");
    mockIPC(native.handler);
    const closeRejections: unknown[] = [];
    const flow = deps({
      check: vi.fn(async () => {
        const update = await check();
        if (!update) return null;
        const close = update.close.bind(update);
        update.close = async () => {
          try {
            await close();
          } catch (error) {
            closeRejections.push(error);
            throw error;
          }
        };
        return update as unknown as AvailableUpdate;
      })
    });
    const outcome = await runUpdateFlow("manual", flow, LINUX);
    return { outcome, closeRejections, flow };
  }

  it("frees the update and its download after every failed install, attempt after attempt", async () => {
    const native = nativeUpdater({ failure: UPDATE_CANCELED_MESSAGE });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const { outcome, closeRejections, flow } = await runWithRealUpdate(native);
      expect(outcome).toBe("install-failed");
      expect(flow.message).toHaveBeenCalledWith(UPDATE_CANCELED_MESSAGE, expect.objectContaining({ kind: "info" }));
      expect(closeRejections).toEqual([]);
      expect([...native.table.keys()]).toEqual([]);
    }
  });

  it("frees the update after a successful install, whose download the native side already closed", async () => {
    const native = nativeUpdater({});
    const { outcome, closeRejections } = await runWithRealUpdate(native);
    expect(outcome).toBe("restarting");
    expect(closeRejections).toEqual([]);
    expect([...native.table.keys()]).toEqual([]);
  });

  it("would leak the update if the native side closed the download after a failure (the old behaviour)", async () => {
    const native = nativeUpdater({ failure: UPDATE_CANCELED_MESSAGE, closeBytesOnFailure: true });
    const { outcome, closeRejections } = await runWithRealUpdate(native);
    expect(outcome).toBe("install-failed");
    expect(closeRejections).toHaveLength(1);
    expect([...native.table.values()]).toEqual(["update"]);
  });
});
