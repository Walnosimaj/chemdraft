import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import {
  MACOS14_NOTICE_PROMPT, MACOS14_NOTICE_STORAGE_KEY, maybeShowMacos14Notice,
  resetMacos14NoticeScheduleForTests, scheduleMacos14Notice, shouldShowMacos14Notice, type MacosVersion
} from "./macos14Notice";
import { setNativePromptProvider, type NativePromptOptions } from "./nativePrompt";
import { MemoryStorage } from "./testSupport/memoryStorage";

describe("shouldShowMacos14Notice", () => {
  it.each([
    [{ major: 10, minor: 15 }], [{ major: 11, minor: 0 }], [{ major: 12, minor: 7 }], [{ major: 13, minor: 6 }]
  ])("shows on macOS %j for a new app version", (version) => {
    expect(shouldShowMacos14Notice("macos", version, "1.2.5", null)).toBe(true);
  });

  it.each([[{ major: 14, minor: 0 }], [{ major: 14, minor: 8 }], [{ major: 15, minor: 1 }], [{ major: 26, minor: 0 }]])(
    "never shows on macOS %j", (version) => {
      expect(shouldShowMacos14Notice("macos", version, "1.2.5", null)).toBe(false);
    });

  it.each<ShortcutPlatform>(["windows", "linux"])("never shows on %s, even with a low number", (platform) => {
    expect(shouldShowMacos14Notice(platform, { major: 10, minor: 0 }, "1.2.5", null)).toBe(false);
    expect(shouldShowMacos14Notice(platform, { major: 13, minor: 6 }, "1.2.5", null)).toBe(false);
  });

  it.each<[string, MacosVersion | null]>([
    ["null", null], ["zero", { major: 0, minor: 0 }], ["negative", { major: -1, minor: 0 }],
    ["fractional", { major: 13.5, minor: 0 }], ["NaN", { major: Number.NaN, minor: 0 }]
  ])("never shows for an unreadable %s version", (_name, version) => {
    expect(shouldShowMacos14Notice("macos", version, "1.2.5", null)).toBe(false);
  });

  it("shows once per app version", () => {
    const old = { major: 13, minor: 6 };
    expect(shouldShowMacos14Notice("macos", old, "1.2.5", "1.2.5")).toBe(false);
    expect(shouldShowMacos14Notice("macos", old, "1.2.6", "1.2.5")).toBe(true);
  });
});

describe("maybeShowMacos14Notice", () => {
  let storage: MemoryStorage;
  let prompts: NativePromptOptions[];
  let restore: () => void;
  beforeEach(() => {
    storage = new MemoryStorage();
    prompts = [];
    restore = setNativePromptProvider(async (prompt) => { prompts.push(prompt); return "ok"; });
  });
  afterEach(() => restore());

  const run = (platform: ShortcutPlatform, version: MacosVersion | null, appVersion: string, extra = {}) =>
    maybeShowMacos14Notice({
      platform, isDocumentWindow: () => true, readOsVersion: async () => version,
      readAppVersion: async () => appVersion, storage, ...extra
    });

  it("shows on macOS 13.6 once for 1.2.5, not again for 1.2.5, and again for 1.2.6", async () => {
    const old = { major: 13, minor: 6 };
    expect(await run("macos", old, "1.2.5")).toBe(true);
    expect(prompts).toHaveLength(1);
    expect(storage.getItem(MACOS14_NOTICE_STORAGE_KEY)).toBe("1.2.5");
    expect(await run("macos", old, "1.2.5")).toBe(false);
    expect(prompts).toHaveLength(1);
    expect(await run("macos", old, "1.2.6")).toBe(true);
    expect(prompts).toHaveLength(2);
    expect(storage.getItem(MACOS14_NOTICE_STORAGE_KEY)).toBe("1.2.6");
  });

  it("shows macOS 10.15, 11 and 12", async () => {
    for (const version of [{ major: 10, minor: 15 }, { major: 11, minor: 0 }, { major: 12, minor: 7 }]) {
      storage = new MemoryStorage();
      expect(await run("macos", version, "1.2.5", { storage })).toBe(true);
    }
    expect(prompts).toHaveLength(3);
  });

  it("is a native info notice with one OK button owned by the document window", async () => {
    await run("macos", { major: 13, minor: 6 }, "1.2.5");
    expect(prompts[0]).toBe(MACOS14_NOTICE_PROMPT);
    expect(prompts[0]).toMatchObject({ kind: "info", owner: "document", choices: [{ label: "OK", cancel: true }] });
    expect(prompts[0]!.message).toContain("macOS 14");
    expect(prompts[0]!.message).toContain("Interactive 3D");
    expect(prompts[0]!.message).toContain("This version of ChemDraft keeps working");
  });

  it("stores the version before the box closes, so a quit with it open does not repeat it", async () => {
    let stored: string | null = null;
    restore();
    restore = setNativePromptProvider(async () => { stored = storage.getItem(MACOS14_NOTICE_STORAGE_KEY); return "ok"; });
    await run("macos", { major: 13, minor: 6 }, "1.2.5");
    expect(stored).toBe("1.2.5");
  });

  it.each([[{ major: 14, minor: 0 }], [{ major: 15, minor: 2 }]])("never shows or stores on macOS %j", async (version) => {
    expect(await run("macos", version, "1.2.5")).toBe(false);
    expect(prompts).toHaveLength(0);
    expect(storage.getItem(MACOS14_NOTICE_STORAGE_KEY)).toBeNull();
  });

  it.each<ShortcutPlatform>(["windows", "linux"])("never reads, shows or stores on %s", async (platform) => {
    const readOsVersion = vi.fn(async () => ({ major: 10, minor: 0 }));
    expect(await run(platform, { major: 10, minor: 0 }, "1.2.5", { readOsVersion })).toBe(false);
    expect(readOsVersion).not.toHaveBeenCalled();
    expect(prompts).toHaveLength(0);
    expect(storage.getItem(MACOS14_NOTICE_STORAGE_KEY)).toBeNull();
  });

  it("never shows when the version is null or the read fails", async () => {
    expect(await run("macos", null, "1.2.5")).toBe(false);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await run("macos", null, "1.2.5", { readOsVersion: async () => { throw new Error("no command"); } })).toBe(false);
    warn.mockRestore();
    expect(prompts).toHaveLength(0);
    expect(storage.getItem(MACOS14_NOTICE_STORAGE_KEY)).toBeNull();
  });

  it("never shows outside the desktop document window (web build, palettes)", async () => {
    const readOsVersion = vi.fn(async () => ({ major: 10, minor: 15 }));
    expect(await run("macos", { major: 10, minor: 15 }, "1.2.5", { isDocumentWindow: () => false, readOsVersion })).toBe(false);
    expect(readOsVersion).not.toHaveBeenCalled();
    expect(prompts).toHaveLength(0);
  });

  it("does not ask when storage is missing or cannot be written", async () => {
    expect(await run("macos", { major: 13, minor: 6 }, "1.2.5", { storage: undefined })).toBe(false);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const blocked = { getItem: () => null, setItem: () => { throw new Error("blocked"); } };
    expect(await run("macos", { major: 13, minor: 6 }, "1.2.5", { storage: blocked })).toBe(false);
    warn.mockRestore();
    expect(prompts).toHaveLength(0);
  });
});

describe("scheduleMacos14Notice", () => {
  beforeEach(() => { vi.useFakeTimers(); resetMacos14NoticeScheduleForTests(); });
  afterEach(() => { vi.useRealTimers(); resetMacos14NoticeScheduleForTests(); });

  it("defers the check and runs it at most once however often startup calls it", async () => {
    const prompts: NativePromptOptions[] = [];
    const restore = setNativePromptProvider(async (prompt) => { prompts.push(prompt); return "ok"; });
    const readOsVersion = vi.fn(async () => ({ major: 13, minor: 6 }));
    const overrides = {
      platform: "macos" as const, isDocumentWindow: () => true, readOsVersion,
      readAppVersion: async () => "1.2.5", storage: new MemoryStorage()
    };
    scheduleMacos14Notice(500, overrides);
    scheduleMacos14Notice(500, overrides);
    scheduleMacos14Notice(500, overrides);
    expect(readOsVersion).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    restore();
    expect(readOsVersion).toHaveBeenCalledTimes(1);
    expect(prompts).toHaveLength(1);
  });

  it("is started exactly once from the document window's startup", () => {
    const source = readFileSync(new URL("./MainWindow.tsx", import.meta.url), "utf8");
    expect(source.match(/scheduleMacos14Notice\(\)/g)).toHaveLength(1);
  });
});
