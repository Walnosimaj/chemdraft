import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PluginApiVersion } from "@chemdraft/plugin-api";

import { createZipFixture, sidecarFor } from "../testSupport/zipFixture";
import { strictSessionFlushRefusal } from "../documentSession";
import { LARGE_PLUGIN_PACKAGE_BYTES, pickPluginPackage } from "./pickPluginPackage";

const mocks = vi.hoisted(() => ({ open: vi.fn(), invoke: vi.fn(), fs: vi.fn(), stat: vi.fn() }));
vi.mock("../nativeFileDialog", () => ({ open: mocks.open }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
// Regression: sibling existence/read attempts via the webview are forbidden, even when the ZIP was
// chosen. The native command must read both files without extending those filesystem permissions.
vi.mock("@tauri-apps/plugin-fs", async (importOriginal) => ({
  ...await importOriginal<typeof import("@tauri-apps/plugin-fs")>(),
  readFile: mocks.fs,
  readTextFile: mocks.fs,
  exists: mocks.fs,
  stat: mocks.stat
}));

/** The refusal the strict session write throws (MainWindow wraps `strictSessionFlushRefusal` in an Error). */
function strictRefusal(hydrated: boolean): Error {
  const reason = strictSessionFlushRefusal({ hydrated, saveEnabled: false, blank: false, fileState: { dirty: true } });
  if (!reason) throw new Error("the fixture state must be refused");
  return new Error(reason);
}
const AUTOSAVE_OFF = "autosave is off for this session, so the drawing could not be saved automatically. Save it with File ▸ Save";

async function packageBytes() {
  return createZipFixture([
    { path: "manifest.json", content: JSON.stringify({
      id: "org.chemdraft.mass-fragment-demo",
      name: "Mass Fragment Demo",
      version: "0.0.0",
      apiVersion: `^${PluginApiVersion}`,
      entry: "entry.js",
      permissions: [],
      chemdraftPackage: {
        sdk: "@chemdraft/plugin-api",
        sdkVersion: PluginApiVersion,
        sourceCommit: "0fd3eceec674f207fe2651fe7a19f6438a55fb17",
        sourceTree: "clean",
        licenseFile: "LICENSE",
        packagedAt: "2026-10-14T12:00:00.000Z"
      }
    }) },
    { path: "entry.js", content: "export const plugin = {};" }
  ]);
}

function binaryResponse(zip: Uint8Array, sidecar?: string): ArrayBuffer {
  const checksum = new TextEncoder().encode(sidecar ?? "");
  const bytes = new Uint8Array(4 + checksum.length + zip.length);
  new DataView(bytes.buffer).setUint32(0, checksum.length, true);
  bytes.set(checksum, 4);
  bytes.set(zip, 4 + checksum.length);
  return bytes.buffer;
}

describe("pickPluginPackage native sibling checksum flow", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.fs.mockRejectedValue(new Error("forbidden path: mass-fragment-demo-0.0.0.zip.sha256"));
  });

  it.each([
    "C:\\Users\\chemist\\Downloads\\mass-fragment-demo-0.0.0.zip",
    "/Volumes/Plugins/mass-fragment-demo-0.0.0.zip"
  ])("inspects a chosen package with sibling checksum and no webview sibling access: %s", async (path) => {
    const zip = await packageBytes();
    mocks.open.mockResolvedValue(path);
    mocks.invoke.mockResolvedValue(binaryResponse(zip, await sidecarFor(zip)));

    const picked = await pickPluginPackage();

    expect(picked).toMatchObject({ sourcePath: path, checksumVerified: true,
      inspection: { manifest: { name: "Mass Fragment Demo", version: "0.0.0" } } });
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith("read_plugin_package", { zipPath: path });
    expect(mocks.fs).not.toHaveBeenCalled();
    expect(mocks.open).toHaveBeenCalledWith(expect.objectContaining({ multiple: false, directory: false,
      filters: [{ name: "ChemDraft plugin package", extensions: ["zip"] }] }));
  });

  it("installs a package without a sibling checksum and reports it unverified", async () => {
    mocks.open.mockResolvedValue("/chosen/plugin.zip");
    mocks.invoke.mockResolvedValue(binaryResponse(await packageBytes()));
    expect(await pickPluginPackage()).toMatchObject({ checksumVerified: false,
      inspection: { manifest: { name: "Mass Fragment Demo" } } });
    expect(mocks.fs).not.toHaveBeenCalled();
  });

  it.each([new ArrayBuffer(3), new Uint8Array([1, 16, 0, 0]).buffer])(
    "refuses malformed binary framing", async (response) => {
      mocks.open.mockResolvedValue("/chosen/plugin.zip");
      mocks.invoke.mockResolvedValue(response);
      await expect(pickPluginPackage()).rejects.toThrow(/binary response/);
    }
  );

  it("cancellation reads nothing", async () => {
    mocks.open.mockResolvedValue(null);
    expect(await pickPluginPackage()).toBeUndefined();
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(mocks.fs).not.toHaveBeenCalled();
  });

  it.each([
    "Cannot open Plugin package checksum: Permission denied",
    "Plugin package checksum does not contain a SHA-256 digest",
    "Plugin package checksum exceeds the 4096-byte limit",
    "Plugin package does not match its .sha256 checksum",
    "Plugin package checksum must be a regular file, not a symlink or reparse point",
    "Plugin package checksum names a different file",
    "Plugin package path was not granted by the native file dialog"
  ])("propagates native refusal: %s", async (message) => {
    mocks.open.mockResolvedValue("/chosen/plugin.zip");
    mocks.invoke.mockRejectedValue(message);
    await expect(pickPluginPackage()).rejects.toBe(message);
    expect(mocks.fs).not.toHaveBeenCalled();
  });

  it("still independently rejects mismatched checksums returned by native code", async () => {
    mocks.open.mockResolvedValue("/chosen/plugin.zip");
    mocks.invoke.mockResolvedValue(binaryResponse(await packageBytes(), "0".repeat(64)));
    await expect(pickPluginPackage()).rejects.toThrow(/does not match its .sha256 checksum/);
  });

  it("still independently rejects malformed checksums returned by native code", async () => {
    mocks.open.mockResolvedValue("/chosen/plugin.zip");
    mocks.invoke.mockResolvedValue(binaryResponse(await packageBytes(), "not a digest"));
    await expect(pickPluginPackage()).rejects.toThrow(/SHA-256/);
  });

  it("keeps manifest and API validation after native reading", async () => {
    mocks.open.mockResolvedValue("/chosen/plugin.zip");
    const zip = await packageBytes();
    mocks.invoke.mockResolvedValue(binaryResponse(zip, await sidecarFor(zip)));
    await expect(pickPluginPackage({ hostApiVersion: "0.2.0" })).rejects.toThrow(/requires ChemDraft plugin API/);
  });
});

describe("pickPluginPackage releases the response buffer on every exit", () => {
  const hasTransfer = typeof (ArrayBuffer.prototype as { transfer?: unknown }).transfer === "function";
  const originalTransfer = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, "transfer");

  beforeEach(() => {
    vi.resetAllMocks();
    mocks.open.mockResolvedValue("/chosen/plugin.zip");
  });
  afterEach(() => {
    if (originalTransfer) Object.defineProperty(ArrayBuffer.prototype, "transfer", originalTransfer);
    else delete (ArrayBuffer.prototype as { transfer?: unknown }).transfer;
  });

  it.skipIf(!hasTransfer)("empties the response after a reviewed package, which keeps its own files", async () => {
    const response = binaryResponse(await packageBytes());
    mocks.invoke.mockResolvedValue(response);
    const picked = await pickPluginPackage();
    expect(response.byteLength).toBe(0);
    expect(picked?.inspection.manifest.name).toBe("Mass Fragment Demo");
    expect(picked?.inspection.entries.map((entry) => entry.path)).toEqual(["manifest.json", "entry.js"]);
    expect(new TextDecoder().decode(picked!.inspection.entries[1]!.bytes)).toBe("export const plugin = {};");
  });

  it.skipIf(!hasTransfer)("empties the response when the review refuses the package", async () => {
    const mismatched = binaryResponse(await packageBytes(), "0".repeat(64));
    mocks.invoke.mockResolvedValue(mismatched);
    await expect(pickPluginPackage()).rejects.toThrow(/does not match its .sha256 checksum/);
    expect(mismatched.byteLength).toBe(0);

    const zip = await packageBytes();
    const incompatible = binaryResponse(zip, await sidecarFor(zip));
    mocks.invoke.mockResolvedValue(incompatible);
    await expect(pickPluginPackage({ hostApiVersion: "0.2.0" })).rejects.toThrow(/requires ChemDraft plugin API/);
    expect(incompatible.byteLength).toBe(0);
  });

  it.skipIf(!hasTransfer)("empties a response with a bad header", async () => {
    const bad = new Uint8Array([1, 16, 0, 0]).buffer;
    mocks.invoke.mockResolvedValue(bad);
    await expect(pickPluginPackage()).rejects.toThrow(/binary response/);
    expect(bad.byteLength).toBe(0);
  });

  it("still works, and reports the same refusals, where ArrayBuffer.prototype.transfer is missing", async () => {
    Object.defineProperty(ArrayBuffer.prototype, "transfer", { value: undefined, configurable: true, writable: true });
    const response = binaryResponse(await packageBytes());
    mocks.invoke.mockResolvedValue(response);
    const picked = await pickPluginPackage();
    expect(picked?.inspection.manifest.name).toBe("Mass Fragment Demo");
    expect(response.byteLength).toBeGreaterThan(0);

    mocks.invoke.mockResolvedValue(binaryResponse(await packageBytes(), "0".repeat(64)));
    await expect(pickPluginPackage()).rejects.toThrow(/does not match its .sha256 checksum/);
  });
});

describe("pickPluginPackage saves the open documents before a large package is read", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.open.mockResolvedValue("/chosen/big-model-plugin.zip");
  });

  it("is 100 MiB", () => {
    expect(LARGE_PLUGIN_PACKAGE_BYTES).toBe(100 * 1024 * 1024);
  });

  it("writes the session before reading a package of 100 MiB or more", async () => {
    const order: string[] = [];
    const flush = vi.fn(async () => { order.push("flush"); });
    mocks.stat.mockResolvedValue({ size: LARGE_PLUGIN_PACKAGE_BYTES });
    mocks.invoke.mockImplementation(async () => { order.push("read"); return binaryResponse(await packageBytes()); });

    await pickPluginPackage({ flushSessionBeforeLargePackage: flush });

    expect(mocks.stat).toHaveBeenCalledExactlyOnceWith("/chosen/big-model-plugin.zip");
    expect(flush).toHaveBeenCalledOnce();
    expect(order).toEqual(["flush", "read"]);
  });

  it("does not write the session for a package under 100 MiB", async () => {
    const flush = vi.fn();
    mocks.stat.mockResolvedValue({ size: LARGE_PLUGIN_PACKAGE_BYTES - 1 });
    mocks.invoke.mockResolvedValue(binaryResponse(await packageBytes()));

    await pickPluginPackage({ flushSessionBeforeLargePackage: flush });

    expect(flush).not.toHaveBeenCalled();
    expect(mocks.invoke).toHaveBeenCalledOnce();
  });

  it("writes the session when the size cannot be read", async () => {
    const flush = vi.fn();
    mocks.stat.mockRejectedValue(new Error("forbidden path: /chosen/big-model-plugin.zip"));
    mocks.invoke.mockResolvedValue(binaryResponse(await packageBytes()));

    await pickPluginPackage({ flushSessionBeforeLargePackage: flush });

    expect(flush).toHaveBeenCalledOnce();
    expect(mocks.invoke).toHaveBeenCalledOnce();
  });

  it.each([
    ["a large file", { size: 300 * 1024 * 1024 }],
    ["an unreadable size", undefined]
  ])("reads nothing and names the file when the session write fails for %s", async (_label, stat) => {
    if (stat) mocks.stat.mockResolvedValue(stat);
    else mocks.stat.mockRejectedValue(new Error("outside scope"));
    const flush = vi.fn().mockRejectedValue(new Error("disk is full"));

    await expect(pickPluginPackage({ flushSessionBeforeLargePackage: flush })).rejects.toThrow(
      "Could not save your open documents before installing big-model-plugin.zip: disk is full. Nothing was installed."
    );
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(mocks.fs).not.toHaveBeenCalled();
  });

  it.each([
    [true, `${AUTOSAVE_OFF}. Nothing was installed.`],
    [false, "the last session is still loading. Try again in a moment. Nothing was installed."]
  ])("words the real strict-write refusal (hydrated %s) for a plugin install, without updater advice", async (hydrated, tail) => {
    mocks.stat.mockResolvedValue({ size: 300 * 1024 * 1024 });
    const flush = vi.fn().mockRejectedValue(strictRefusal(hydrated));
    const failure = await pickPluginPackage({ flushSessionBeforeLargePackage: flush }).then(() => undefined, (error: Error) => error);
    expect(failure?.message).toBe(`Could not save your open documents before installing big-model-plugin.zip: ${tail}`);
    expect(failure?.message).not.toMatch(/updates|\)\.|\.\./);
  });

  it("names a Windows file by its file name only", async () => {
    mocks.open.mockResolvedValue("C:\\Users\\chemist\\Downloads\\models.zip");
    mocks.stat.mockRejectedValue(new Error("outside scope"));
    await expect(pickPluginPackage({ flushSessionBeforeLargePackage: vi.fn().mockRejectedValue("no space") }))
      .rejects.toThrow("before installing models.zip: no space. Nothing was installed.");
  });

  it("proceeds without a hook and without asking for the size", async () => {
    mocks.invoke.mockResolvedValue(binaryResponse(await packageBytes()));
    await pickPluginPackage();
    expect(mocks.stat).not.toHaveBeenCalled();
    expect(mocks.invoke).toHaveBeenCalledOnce();
  });

  it("cancellation neither stats nor writes the session", async () => {
    mocks.open.mockResolvedValue(null);
    const flush = vi.fn();
    expect(await pickPluginPackage({ flushSessionBeforeLargePackage: flush })).toBeUndefined();
    expect(mocks.stat).not.toHaveBeenCalled();
    expect(flush).not.toHaveBeenCalled();
  });
});
