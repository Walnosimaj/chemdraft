import { describe, expect, it } from "vitest";
import { captureScreenColor, detectEyeDropper } from "./eyedropper";

describe("eyedropper", () => {
  it("detects absence gracefully", () => {
    expect(detectEyeDropper({})).toBeNull();
  });
  it("normalizes a captured color", async () => {
    class Fake { async open() { return { sRGBHex: "#A1B2C3" }; } }
    await expect(captureScreenColor(Fake)).resolves.toBe("#a1b2c3");
  });
  it("resolves null on cancel", async () => {
    class Fake { async open(): Promise<{ sRGBHex: string }> { throw new DOMException("cancel", "AbortError"); } }
    await expect(captureScreenColor(Fake)).resolves.toBeNull();
  });
  it("resolves null without a constructor", async () => {
    await expect(captureScreenColor(null)).resolves.toBeNull();
  });
});
