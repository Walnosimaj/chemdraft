import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import {
  LINUX_UNTESTED_NOTICE_MESSAGE, LINUX_UNTESTED_NOTICE_OK_LABEL, LINUX_UNTESTED_NOTICE_REPORT_LABEL,
  LINUX_UNTESTED_NOTICE_STORAGE_KEY, LINUX_UNTESTED_NOTICE_TITLE, maybeShowLinuxUntestedNotice,
  resetLinuxUntestedNoticeScheduleForTests, scheduleLinuxUntestedNotice,
  type LinuxUntestedNoticeBox
} from "./linuxUntestedNotice";
import { MemoryStorage } from "./testSupport/memoryStorage";
import { readMainWindowSources } from "./testSupport/mainWindowSources";

const plugin = vi.hoisted(() => ({ message: vi.fn(), invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke: plugin.invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ message: plugin.message }));

describe("Linux untested-setup notice text", () => {
  it("pins the approved wording and the storage key", () => {
    expect(LINUX_UNTESTED_NOTICE_STORAGE_KEY).toBe("chemdraft.linux-untested-notice.shown.v1");
    expect(LINUX_UNTESTED_NOTICE_TITLE).toBe("ChemDraft on Linux");
    expect(LINUX_UNTESTED_NOTICE_MESSAGE).toBe(
      "ChemDraft is tested on Ubuntu 24.04 LTS and Fedora 45, with X11 and Wayland. "
      + "It hasn't been tested on your Linux setup. If something doesn't work, "
      + "please report it on GitHub so we can fix it.");
    expect(LINUX_UNTESTED_NOTICE_REPORT_LABEL).toBe("Report an issue…");
    expect(LINUX_UNTESTED_NOTICE_REPORT_LABEL).toHaveLength("Report an issue".length + 1);
    expect(LINUX_UNTESTED_NOTICE_OK_LABEL).toBe("OK");
  });
});

describe("maybeShowLinuxUntestedNotice", () => {
  let storage: MemoryStorage;
  let boxes: LinuxUntestedNoticeBox[];
  let invoke: ReturnType<typeof vi.fn>;
  let answer: string;
  beforeEach(() => {
    storage = new MemoryStorage();
    boxes = [];
    invoke = vi.fn(async () => undefined);
    answer = LINUX_UNTESTED_NOTICE_OK_LABEL;
  });

  const run = (platform: ShortcutPlatform, extra = {}) => maybeShowLinuxUntestedNotice({
    platform, isDocumentWindow: () => true, storage, invoke,
    showBox: async (box) => { boxes.push(box); return answer; }, ...extra
  });

  it("shows once ever on the Linux desktop, with the approved text and both buttons", async () => {
    expect(await run("linux")).toBe(true);
    expect(boxes).toEqual([{
      title: "ChemDraft on Linux", message: LINUX_UNTESTED_NOTICE_MESSAGE,
      reportLabel: "Report an issue…", okLabel: "OK"
    }]);
    expect(storage.getItem(LINUX_UNTESTED_NOTICE_STORAGE_KEY)).not.toBeNull();
    expect(await run("linux")).toBe(false);
    expect(boxes).toHaveLength(1);
  });

  it("writes the key before the box opens", async () => {
    let seen: string | null = null;
    await run("linux", { showBox: async () => { seen = storage.getItem(LINUX_UNTESTED_NOTICE_STORAGE_KEY); return "OK"; } });
    expect(seen).not.toBeNull();
  });

  it("does not show when the key already exists", async () => {
    storage.setItem(LINUX_UNTESTED_NOTICE_STORAGE_KEY, "1");
    expect(await run("linux")).toBe(false);
    expect(boxes).toHaveLength(0);
  });

  it.each<ShortcutPlatform>(["macos", "windows"])("never reads, shows or stores on %s", async (platform) => {
    const getItem = vi.spyOn(storage, "getItem");
    expect(await run(platform)).toBe(false);
    expect(boxes).toHaveLength(0);
    expect(getItem).not.toHaveBeenCalled();
    expect(storage.getItem(LINUX_UNTESTED_NOTICE_STORAGE_KEY)).toBeNull();
  });

  it("never shows outside the desktop document window (web build, palettes)", async () => {
    expect(await run("linux", { isDocumentWindow: () => false })).toBe(false);
    expect(boxes).toHaveLength(0);
    expect(storage.getItem(LINUX_UNTESTED_NOTICE_STORAGE_KEY)).toBeNull();
  });

  describe("storage failure", () => {
    let warn: ReturnType<typeof vi.spyOn>;
    beforeEach(() => { warn = vi.spyOn(console, "warn").mockImplementation(() => undefined); });
    afterEach(() => warn.mockRestore());

    it("shows nothing and throws nothing when storage is missing", async () => {
      expect(await run("linux", { storage: undefined })).toBe(false);
      expect(boxes).toHaveLength(0);
    });

    it("shows nothing and throws nothing when reading fails", async () => {
      const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: vi.fn() };
      expect(await run("linux", { storage: blocked })).toBe(false);
      expect(boxes).toHaveLength(0);
      expect(blocked.setItem).not.toHaveBeenCalled();
    });

    it("shows nothing and throws nothing when writing fails, and does not loop", async () => {
      const setItem = vi.fn(() => { throw new Error("full"); });
      const blocked = { getItem: () => null, setItem };
      expect(await run("linux", { storage: blocked })).toBe(false);
      expect(boxes).toHaveLength(0);
      expect(setItem).toHaveBeenCalledTimes(1);
    });
  });

  it("\"Report an issue…\" invokes exactly open_issue_tracker with no arguments", async () => {
    answer = "Report an issue…";
    expect(await run("linux")).toBe(true);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls[0]).toEqual(["open_issue_tracker"]);
  });

  it("\"OK\" invokes nothing", async () => {
    answer = "OK";
    expect(await run("linux")).toBe(true);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("catches and logs a failed open instead of throwing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    answer = "Report an issue…";
    invoke = vi.fn(async () => { throw new Error("no browser"); });
    expect(await run("linux", { invoke })).toBe(true);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("a box that fails to open means no throw", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await run("linux", { showBox: async () => { throw new Error("no display"); } })).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("the real native message box call", () => {
  beforeEach(() => { plugin.message.mockReset(); plugin.invoke.mockReset(); plugin.invoke.mockResolvedValue(undefined); });

  const runReal = (pressed: string) => {
    plugin.message.mockResolvedValue(pressed);
    return maybeShowLinuxUntestedNotice({ platform: "linux", isDocumentWindow: () => true, storage: new MemoryStorage() });
  };

  it("passes the exact title, body, kind and the two button labels in their slots", async () => {
    expect(await runReal("OK")).toBe(true);
    expect(plugin.message).toHaveBeenCalledTimes(1);
    expect(plugin.message.mock.calls[0]).toEqual([
      "ChemDraft is tested on Ubuntu 24.04 LTS and Fedora 45, with X11 and Wayland. "
      + "It hasn't been tested on your Linux setup. If something doesn't work, "
      + "please report it on GitHub so we can fix it.",
      { title: "ChemDraft on Linux", kind: "info", buttons: { ok: "Report an issue…", cancel: "OK" } }
    ]);
  });

  it("opens the tracker only when the first button is pressed, and the box is held in a suspension", async () => {
    await runReal("Report an issue…");
    expect(plugin.invoke.mock.calls).toEqual([
      ["suspend_toolset_windows", { suspended: true }],
      ["suspend_toolset_windows", { suspended: false }],
      ["open_issue_tracker"]
    ]);
    plugin.invoke.mockClear();
    await runReal("OK");
    expect(plugin.invoke.mock.calls.map((call) => call[0])).toEqual(["suspend_toolset_windows", "suspend_toolset_windows"]);
  });
});

describe("scheduleLinuxUntestedNotice", () => {
  beforeEach(() => { vi.useFakeTimers(); resetLinuxUntestedNoticeScheduleForTests(); });
  afterEach(() => { vi.useRealTimers(); resetLinuxUntestedNoticeScheduleForTests(); });

  it("defers the check and runs it at most once however often startup calls it", async () => {
    const showBox = vi.fn(async () => "OK");
    const overrides = { platform: "linux" as const, isDocumentWindow: () => true, storage: new MemoryStorage(), showBox };
    scheduleLinuxUntestedNotice(500, overrides);
    scheduleLinuxUntestedNotice(500, overrides);
    expect(showBox).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(showBox).toHaveBeenCalledTimes(1);
  });

  it("is started exactly once from the document window's startup, beside the macOS 14 notice", () => {
    const source = readMainWindowSources();
    expect(source.match(/scheduleLinuxUntestedNotice\(\)/g)).toHaveLength(1);
    expect(source).toMatch(/scheduleMacos14Notice\(\);[^\n]*\n[^\n]*\n\s*scheduleLinuxUntestedNotice\(\);/);
  });
});

describe("open_issue_tracker wiring", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

  it("is allowed for the document window only, with one capability entry and no other permission", () => {
    const capability = JSON.parse(read("../src-tauri/capabilities/issue-tracker.json")) as Record<string, unknown>;
    expect(capability.windows).toEqual(["main"]);
    expect(capability.permissions).toEqual(["allow-open-issue-tracker"]);
    expect(capability.platforms).toBeUndefined();
    expect(capability).not.toHaveProperty("remote");
    expect(capability).not.toHaveProperty("webviews");
  });

  it("is granted by no other capability file, whatever its extension", async () => {
    const { readdirSync } = await import("node:fs");
    const directory = new URL("../src-tauri/capabilities/", import.meta.url);
    const names = readdirSync(directory);
    expect(names).toContain("issue-tracker.json");
    const granting = names.filter((name) => readFileSync(new URL(name, directory), "utf8").includes("open-issue-tracker")
      || readFileSync(new URL(name, directory), "utf8").includes("open_issue_tracker"));
    expect(granting).toEqual(["issue-tracker.json"]);
  });

  it("is registered, listed for permission generation, and takes no arguments", () => {
    expect(read("../src-tauri/src/lib.rs")).toContain("problem_reports::open_issue_tracker,");
    expect(read("../src-tauri/build.rs")).toContain("\"open_issue_tracker\"");
    const signatures = JSON.parse(read("./perf/commandSignatures.json")) as
      { file: string; name: string; parameters: string; returnType: string }[];
    const entries = signatures.filter((entry) => entry.name === "open_issue_tracker");
    expect(entries).toEqual([expect.objectContaining({
      file: "problem_reports.rs", parameters: "", returnType: "Result<(), String>"
    })]);
  });

  it("opens only the hard-coded issues URL", () => {
    const source = read("../src-tauri/src/problem_reports.rs");
    expect(source).toContain('pub(crate) const ISSUE_TRACKER_URL: &str = "https://github.com/jgassens/ChemDraft/issues";');
    expect(source).toContain("pub(crate) fn open_issue_tracker() -> Result<(), String>");
  });
});
