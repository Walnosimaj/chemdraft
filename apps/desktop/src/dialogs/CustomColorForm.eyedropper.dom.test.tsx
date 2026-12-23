// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { CustomColorForm } from "./CustomColorForm";

describe("CustomColorForm eyedropper", () => {
  it("previews magnified before confirming, and hides without EyeDropper", async () => {
    const element = document.createElement("div"); document.body.append(element);
    const root = createRoot(element);
    class Fake { async open() { return { sRGBHex: "#336699" }; } }
    const submit = vi.fn();
    await act(async () => root.render(<CustomColorForm initial={{ title: "Color", swatch: 1, slot: 1, color: "#111111" }}
      eyedropper={Fake} onSubmit={submit} onCancel={() => {}} onClear={() => {}} />));
    const button = (text: string) => [...element.querySelectorAll("button")].find(b => b.textContent === text)!;
    await act(async () => button("Eyedropper").click());
    expect(element.querySelector('[aria-label="Magnified preview of #336699"]')).not.toBeNull();
    expect(element.querySelector<HTMLInputElement>("input")!.value).toBe("#111111");
    await act(async () => button("Use this color").click());
    expect(element.querySelector<HTMLInputElement>("input")!.value).toBe("#336699");
    expect(submit).not.toHaveBeenCalled();
    await act(async () => root.render(<CustomColorForm initial={{ title: "Color", swatch: 1, slot: 1, color: "#111111" }}
      eyedropper={null} onSubmit={submit} onCancel={() => {}} onClear={() => {}} />));
    expect([...element.querySelectorAll("button")].some(b => b.textContent === "Eyedropper")).toBe(false);
    await act(async () => root.unmount());
  });
});
