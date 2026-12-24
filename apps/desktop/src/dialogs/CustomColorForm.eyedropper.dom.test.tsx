// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { CustomColorForm } from "./CustomColorForm";
import type { PickColorOutcome } from "./eyedropper";

describe("CustomColorForm eyedropper", () => {
  it("applies a pick straight into the form; Esc leaves it unchanged; failures show", async () => {
    const element = document.createElement("div"); document.body.append(element);
    const root = createRoot(element);
    const submit = vi.fn();
    let outcome: PickColorOutcome = { status: "picked", hex: "#336699" };
    const render = () => act(async () => root.render(
      <CustomColorForm initial={{ title: "Color", swatch: 1, slot: 1, color: "#111111" }}
        platform="macos" pickColor={async () => outcome}
        onSubmit={submit} onCancel={() => {}} onClear={() => {}} />));
    const button = (text: string) => [...element.querySelectorAll("button")].find(b => b.textContent === text)!;
    const hexInput = () => element.querySelector<HTMLInputElement>("input")!.value;

    await render();
    await act(async () => button("Eyedropper").click());
    // No "Use this color" step: the pick is already in the form.
    expect(hexInput()).toBe("#336699");
    expect([...element.querySelectorAll("button")].some(b => b.textContent === "Use this color")).toBe(false);
    expect(submit).not.toHaveBeenCalled();

    outcome = { status: "cancelled" };
    await act(async () => button("Eyedropper").click());
    expect(hexInput()).toBe("#336699");
    expect(element.querySelector('[role="alert"]')).toBeNull();

    outcome = { status: "failed", message: "The system color picker could not be opened." };
    await act(async () => button("Eyedropper").click());
    expect(hexInput()).toBe("#336699");
    expect(element.querySelector('[role="alert"]')?.textContent).toContain("could not be opened");
    await act(async () => root.unmount());
  });

  it("locks the form while picking and survives a rejecting picker", async () => {
    const element = document.createElement("div"); document.body.append(element);
    const root = createRoot(element);
    let reject!: (error: Error) => void;
    const pending = new Promise<PickColorOutcome>((_resolve, rej) => { reject = rej; });
    await act(async () => root.render(
      <CustomColorForm initial={{ title: "Color", swatch: 1, slot: 1, color: "#111111" }}
        platform="linux" pickColor={() => pending}
        onSubmit={() => {}} onCancel={() => {}} onClear={() => {}} />));
    const button = (text: string) => [...element.querySelectorAll("button")].find(b => b.textContent === text)!;
    await act(async () => button("Eyedropper").click());
    // Mid-pick: mode, value, Cancel and OK are locked so the pick cannot land
    // in a changed form or outlive its dialog.
    expect(element.querySelector("select")!.disabled).toBe(true);
    expect(element.querySelector("input")!.disabled).toBe(true);
    expect(button("Cancel").disabled).toBe(true);
    expect(button("OK").disabled).toBe(true);
    await act(async () => reject(new Error("boom")));
    expect(element.querySelector('[role="alert"]')?.textContent).toContain("could not be opened");
    expect(button("Eyedropper").disabled).toBe(false);
    await act(async () => root.unmount());
  });
});
