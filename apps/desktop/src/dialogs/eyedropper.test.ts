import { describe, expect, it, vi } from "vitest";
import { detectEyeDropper, pickScreenColor, pickWithNativePicker, pickWithWebEyeDropper, pickerAvailable } from "./eyedropper";

describe("eyedropper", () => {
  it("detects absence gracefully", () => {
    expect(detectEyeDropper({})).toBeNull();
  });

  it("web picker: normalizes a picked color", async () => {
    class Fake { async open() { return { sRGBHex: "#A1B2C3" }; } }
    await expect(pickWithWebEyeDropper(Fake)).resolves.toEqual({ status: "picked", hex: "#a1b2c3" });
  });

  it("web picker: Esc is a cancellation, not a failure", async () => {
    class Fake { async open(): Promise<{ sRGBHex: string }> { throw new DOMException("cancel", "AbortError"); } }
    await expect(pickWithWebEyeDropper(Fake)).resolves.toEqual({ status: "cancelled" });
  });

  it("web picker: other errors are failures with a message", async () => {
    class Fake { async open(): Promise<{ sRGBHex: string }> { throw new DOMException("nope", "NotAllowedError"); } }
    const outcome = await pickWithWebEyeDropper(Fake);
    expect(outcome.status).toBe("failed");
    if (outcome.status === "failed") expect(outcome.message).toContain("nope");
  });

  it("web picker: missing API is a failure, not a cancellation", async () => {
    const outcome = await pickWithWebEyeDropper(null);
    expect(outcome.status).toBe("failed");
  });

  it("native picker: passes picked and cancelled through, normalizing hex", async () => {
    await expect(pickWithNativePicker(async () => ({ status: "picked", hex: "#336699" })))
      .resolves.toEqual({ status: "picked", hex: "#336699" });
    await expect(pickWithNativePicker(async () => ({ status: "cancelled" })))
      .resolves.toEqual({ status: "cancelled" });
  });

  it("native picker: command errors are failures carrying the native message", async () => {
    const outcome = await pickWithNativePicker(async () => {
      throw { kind: "failed", message: "The desktop portal refused the color pick." };
    });
    expect(outcome).toEqual({ status: "failed", message: "The desktop portal refused the color pick." });
  });

  it("native picker: malformed results are failures", async () => {
    expect((await pickWithNativePicker(async () => ({ status: "picked", hex: "red" }))).status).toBe("failed");
    expect((await pickWithNativePicker(async () => null)).status).toBe("failed");
  });

  it("routes by platform: native on macOS/Linux, web EyeDropper on Windows", async () => {
    const nativeInvoke = vi.fn(async () => ({ status: "cancelled" }));
    class Fake { async open() { return { sRGBHex: "#010203" }; } }
    await pickScreenColor({ platform: "macos", nativeAvailable: true, nativeInvoke, eyeDropper: Fake });
    await pickScreenColor({ platform: "linux", nativeAvailable: true, nativeInvoke, eyeDropper: Fake });
    expect(nativeInvoke).toHaveBeenCalledTimes(2);
    expect(nativeInvoke).toHaveBeenCalledWith("pick_screen_color");
    await expect(pickScreenColor({ platform: "windows", nativeAvailable: true, nativeInvoke, eyeDropper: Fake }))
      .resolves.toEqual({ status: "picked", hex: "#010203" });
    expect(nativeInvoke).toHaveBeenCalledTimes(2);
  });

  it("windows: an explicit null EyeDropper is a failure, not a re-detect", async () => {
    const outcome = await pickScreenColor({ platform: "windows", eyeDropper: null, nativeAvailable: true });
    expect(outcome.status).toBe("failed");
  });

  it("availability follows the platform picker", () => {
    class Fake { async open() { return { sRGBHex: "#010203" }; } }
    expect(pickerAvailable({ platform: "windows", eyeDropper: Fake, nativeAvailable: false })).toBe(true);
    expect(pickerAvailable({ platform: "windows", eyeDropper: null, nativeAvailable: true })).toBe(false);
    expect(pickerAvailable({ platform: "macos", eyeDropper: null, nativeAvailable: true })).toBe(true);
    expect(pickerAvailable({ platform: "linux", eyeDropper: null, nativeAvailable: false })).toBe(false);
  });
});
