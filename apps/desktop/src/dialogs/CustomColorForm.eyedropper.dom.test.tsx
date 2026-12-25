// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CustomColorForm } from "./CustomColorForm";

const native = vi.hoisted(() => ({ tauri: false, invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => native.tauri,
  invoke: (...args: unknown[]) => native.invoke(...args)
}));
import type { PickColorOutcome } from "./eyedropper";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("CustomColorForm eyedropper", () => {
  let element: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    element = document.createElement("div");
    document.body.append(element);
    root = createRoot(element);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    element.remove();
  });
  const button = (text: string) => [...element.querySelectorAll("button")].find(b => b.textContent === text)!;
  const inputs = () => [...element.querySelectorAll<HTMLInputElement>("input")].map(input => input.value);
  const render = (props: Partial<Parameters<typeof CustomColorForm>[0]> = {}) => act(async () => root.render(
    <CustomColorForm initial={{ title: "Color", swatch: 1, slot: 1, color: "#111111" }}
      platform="macos" pickColor={async () => ({ status: "picked", hex: "#336699" })}
      onSubmit={() => {}} onCancel={() => {}} onClear={() => {}} {...props} />));

  it("applies a pick straight into the form; Esc leaves it unchanged; failures show", async () => {
    const submit = vi.fn();
    let outcome: PickColorOutcome = { status: "picked", hex: "#336699" };
    await render({ onSubmit: submit, pickColor: async () => outcome });

    button("Eyedropper").focus();
    // Browsers drop focus to <body> when the button disables mid-pick; jsdom
    // keeps it, so move it explicitly to pin the restore branch.
    document.body.tabIndex = -1;
    await act(async () => { const click = button("Eyedropper").click(); document.body.focus(); return click; });
    // No "Use this color" step: the pick is already in the form.
    expect(inputs()).toEqual(["#336699"]);
    expect([...element.querySelectorAll("button")].some(b => b.textContent === "Use this color")).toBe(false);
    expect(submit).not.toHaveBeenCalled();
    expect(element.querySelector('[role="status"]')?.textContent).toContain("Picked #336699");
    // Focus returns to the Eyedropper button, not <body>.
    expect(document.activeElement).toBe(button("Eyedropper"));

    outcome = { status: "cancelled" };
    await act(async () => button("Eyedropper").click());
    expect(inputs()).toEqual(["#336699"]);
    expect(element.querySelector('[role="alert"]')).toBeNull();
    expect(element.querySelector('[role="status"]')?.textContent).toContain("Picking cancelled.");

    outcome = { status: "failed", message: "The system color picker could not be opened." };
    await act(async () => button("Eyedropper").click());
    expect(inputs()).toEqual(["#336699"]);
    expect(element.querySelector('[role="alert"]')?.textContent).toContain("could not be opened");

    // Manual edit clears the stale pick notice/error.
    const hex = element.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(hex, "#000000");
      hex.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(element.querySelector('[role="alert"]')).toBeNull();
    expect(element.querySelector('[role="status"]')?.textContent).toBe("");

    // OK submits the form's current color.
    await act(async () => button("OK").click());
    expect(submit).toHaveBeenCalledWith("#000000");
  });

  it("applies a pick in the current RGB and CMYK modes", async () => {
    await render();
    const select = element.querySelector("select")!;
    const setMode = (mode: string) => act(async () => {
      select.value = mode;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await setMode("RGB");
    await act(async () => button("Eyedropper").click());
    expect(inputs()).toEqual(["51", "102", "153"]);
    await setMode("CMYK");
    await act(async () => button("Eyedropper").click());
    expect(inputs()).toEqual(["66.7", "33.3", "0", "40"]);
  });

  it("same-task mode change then pick applies in the new mode", async () => {
    // Synthetic dispatch in one task: the mode change queues its update
    // and the click handler is still the pre-change render's closure.
    // The pick must land under the new mode's labels, not corrupt the
    // form with a 1-element Hex value under Red/Green/Blue.
    await render();
    const select = element.querySelector("select")!;
    await act(async () => {
      select.value = "RGB";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      button("Eyedropper").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(select.value).toBe("RGB");
    expect(inputs()).toEqual(["51", "102", "153"]);
  });

  it("same-task edit then submit/mode-change acts on the edit, not stale parsed", async () => {
    const submit = vi.fn();
    await render({ onSubmit: submit });
    const hex = element.querySelector<HTMLInputElement>("input")!;
    const setHex = (value: string) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(hex, value);
      hex.dispatchEvent(new Event("input", { bubbles: true }));
    };
    // Edit + mode change in one task: conversion uses the edited color.
    const select = element.querySelector("select")!;
    await act(async () => {
      setHex("#ff0000");
      select.value = "RGB";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(inputs()).toEqual(["255", "0", "0"]);
  });

  it("stale Hex input edit after a same-task mode change does not land in RGB", async () => {
    await render();
    const hex2 = element.querySelector<HTMLInputElement>("input")!;
    const select2 = element.querySelector("select")!;
    await act(async () => {
      select2.value = "RGB";
      select2.dispatchEvent(new Event("change", { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(hex2, "#000000");
      hex2.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(inputs()).toEqual(["17", "17", "17"]);
  });

  it("same-task edit then submit submits the edited color", async () => {
    const submit = vi.fn();
    await render({ onSubmit: submit });
    const hex3 = element.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(hex3, "#00ff00");
      hex3.dispatchEvent(new Event("input", { bubbles: true }));
      element.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(submit).toHaveBeenCalledWith("#00ff00");
  });

  it("locks the form while picking, swallows Esc/Cmd+W, and survives a rejecting picker", async () => {
    const cancel = vi.fn();
    const submit = vi.fn();
    const clear = vi.fn();
    let reject!: (error: Error) => void;
    const pending = new Promise<PickColorOutcome>((_resolve, rej) => { reject = rej; });
    await render({ platform: "linux", onCancel: cancel, onSubmit: submit, onClear: clear, pickColor: () => pending });

    button("Eyedropper").focus();
    await act(async () => button("Eyedropper").click());
    // Mid-pick: form controls are locked so the pick cannot land in a
    // changed form (window-chrome close is a manual-checklist item).
    expect(element.querySelector("select")!.disabled).toBe(true);
    expect(element.querySelector("input")!.disabled).toBe(true);
    for (const text of ["Clear", "Cancel", "OK"]) expect(button(text).disabled).toBe(true);
    expect(button("Picking…").disabled).toBe(true);
    expect(button("Picking…").getAttribute("aria-busy")).toBe("true");
    expect(element.querySelector("form")!.getAttribute("aria-busy")).toBe("true");
    // Focus fell to <body> when the controls disabled; the guard must still
    // intercept close keys there, not just inside the form.
    for (const init of [{ key: "Escape" }, { key: "w", ctrlKey: true }]) {
      const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
      await act(async () => { document.body.dispatchEvent(event); });
      expect(event.defaultPrevented).toBe(true);
    }
    expect(cancel).not.toHaveBeenCalled();
    // Same-task synthetic dispatch reaches handlers before disabled flushes;
    // the ref guards must hold mode/values and block Clear/OK/Cancel.
    const select = element.querySelector("select")!;
    const hex = element.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      select.value = "RGB";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(hex, "#000000");
      hex.dispatchEvent(new Event("input", { bubbles: true }));
      for (const text of ["Clear", "OK", "Cancel"]) {
        button(text).dispatchEvent(new MouseEvent("click", { bubbles: true }));
      }
      element.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(select.value).toBe("Hex");
    expect(inputs()).toEqual(["#111111"]);
    expect(clear).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();

    // Browsers drop focus to <body> when the focused button disables; jsdom
    // keeps it, so move it explicitly to pin the restore branch.
    document.body.tabIndex = -1; document.body.focus();
    expect(document.activeElement).toBe(document.body);
    await act(async () => reject(new Error("boom")));
    expect(element.querySelector('[role="alert"]')?.textContent).toContain("could not be opened");
    expect(button("Eyedropper").disabled).toBe(false);
    expect(button("Cancel").disabled).toBe(false);
    expect(document.activeElement).toBe(button("Eyedropper"));
    // Guard is gone once picking ends: Esc reaches the form and cancels.
    await act(async () => {
      button("Eyedropper").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("swallows Cmd+W while picking on macOS", async () => {
    let settle!: (outcome: PickColorOutcome) => void;
    const pending = new Promise<PickColorOutcome>(resolve => { settle = resolve; });
    await render({ platform: "macos", pickColor: () => pending });
    await act(async () => button("Eyedropper").click());
    const event = new KeyboardEvent("keydown", { key: "w", metaKey: true, bubbles: true, cancelable: true });
    await act(async () => { document.body.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
    await act(async () => settle({ status: "cancelled" }));
  });

  it("default wiring: windows uses the web EyeDropper and unmount aborts it", async () => {
    let seen: AbortSignal | undefined;
    class FakeEyeDropper {
      open(options?: { signal?: AbortSignal }) {
        seen = options?.signal;
        return new Promise<{ sRGBHex: string }>((_resolve, reject) =>
          seen?.addEventListener("abort", () => reject(new DOMException("abort", "AbortError"))));
      }
    }
    vi.stubGlobal("EyeDropper", FakeEyeDropper);
    try {
      await render({ platform: "windows", pickColor: undefined });
      await act(async () => button("Eyedropper").click());
      expect(seen).toBeDefined();
      expect(seen!.aborted).toBe(false);
      await act(async () => root.unmount());
      expect(seen!.aborted).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("survives a synchronously throwing picker and a double-click", async () => {
    await render({ pickColor: () => { throw new Error("sync boom"); } });
    await act(async () => button("Eyedropper").click());
    expect(element.querySelector('[role="alert"]')?.textContent).toContain("could not be opened");
    expect(button("Eyedropper").disabled).toBe(false);

    let settle!: (outcome: PickColorOutcome) => void;
    const pick = vi.fn(() => new Promise<PickColorOutcome>(resolve => { settle = resolve; }));
    await render({ pickColor: pick });
    // dispatchEvent, not click(): click() on a disabled button is a no-op
    // and would never exercise the same-task ref guard.
    await act(async () => {
      button("Eyedropper").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      button("Eyedropper").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(pick).toHaveBeenCalledTimes(1);
    await act(async () => settle({ status: "cancelled" }));
    expect(button("Eyedropper").disabled).toBe(false);
  });

  it("cannot launch a pick after cancel is requested; host error unlatches", async () => {
    const cancel = vi.fn();
    const pick = vi.fn(async (): Promise<PickColorOutcome> => ({ status: "picked", hex: "#336699" }));
    await render({ onCancel: cancel, pickColor: pick });
    button("Cancel").focus();
    await act(async () => button("Cancel").click());
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(button("Eyedropper").disabled).toBe(true);
    expect(button("Cancel").disabled).toBe(true);
    // Closing locks the whole form, not just Cancel/Eyedropper.
    expect(button("OK").disabled).toBe(true);
    expect(button("Clear").disabled).toBe(true);
    expect(element.querySelector("select")!.disabled).toBe(true);
    expect(element.querySelector("input")!.disabled).toBe(true);
    await act(async () => button("Eyedropper").dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(pick).not.toHaveBeenCalled();
    document.body.tabIndex = -1; document.body.focus();
    expect(document.activeElement).toBe(document.body);
    // Host could not close and reports an error: form is usable again.
    await render({ onCancel: cancel, pickColor: pick, error: "Could not close." });
    expect(button("Eyedropper").disabled).toBe(false);
    expect(button("Cancel").disabled).toBe(false);
    expect(document.activeElement).toBe(button("Cancel"));
    // Retry actually fires: the closing latch fully reset, not just disabled state.
    await act(async () => button("Cancel").click());
    expect(cancel).toHaveBeenCalledTimes(2);
  });

  it("default wiring: macOS and Linux invoke the native pick command", async () => {
    native.tauri = true;
    native.invoke.mockReset();
    native.invoke.mockResolvedValue({ status: "picked", hex: "#336699" });
    try {
      for (const platform of ["macos", "linux"] as const) {
        await render({ platform, pickColor: undefined });
        await act(async () => button("Eyedropper").click());
        expect(inputs()).toEqual(["#336699"]);
      }
      expect(native.invoke.mock.calls).toEqual([
        ["pick_screen_color"],
        ["pick_screen_color"]
      ]);
    } finally {
      native.tauri = false;
    }
  });

  it("default wiring: windows takes and releases the host lock by token", async () => {
    native.tauri = true;
    native.invoke.mockReset();
    native.invoke.mockResolvedValue(undefined);
    class FakeEyeDropper {
      async open() { return { sRGBHex: "#336699" }; }
    }
    vi.stubGlobal("EyeDropper", FakeEyeDropper);
    try {
      await render({ platform: "windows", pickColor: undefined });
      await act(async () => button("Eyedropper").click());
      expect(inputs()).toEqual(["#336699"]);
      // Default invoke forwarding must carry the same {token} to acquire
      // and release, or the lease leaks to its 900 s expiry.
      expect(native.invoke.mock.calls).toHaveLength(2);
      const [[acquire, acquireArgs], [release, releaseArgs]] = native.invoke.mock.calls;
      expect(acquire).toBe("acquire_color_pick_lock");
      expect(release).toBe("release_color_pick_lock");
      expect(typeof acquireArgs.token).toBe("string");
      expect(acquireArgs.token.length).toBeGreaterThan(0);
      expect(releaseArgs).toEqual(acquireArgs);
    } finally {
      native.tauri = false;
      vi.unstubAllGlobals();
    }
  });

  it("hides the button when no picker exists on the platform", async () => {
    // No injected pickColor: Windows without a web EyeDropper (jsdom has
    // none) and macOS outside Tauri both get no button, form unchanged.
    await render({ platform: "windows", pickColor: undefined });
    expect([...element.querySelectorAll("button")].some(b => b.textContent === "Eyedropper")).toBe(false);
    await render({ platform: "macos", pickColor: undefined });
    expect([...element.querySelectorAll("button")].some(b => b.textContent === "Eyedropper")).toBe(false);
    expect(inputs()).toEqual(["#111111"]);
  });
});
