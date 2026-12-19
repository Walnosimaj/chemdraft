// @vitest-environment jsdom

import { setNativePromptProvider, type NativePromptOptions } from "../nativePrompt";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import type { OpenStructureRecognitionInstall } from "./StructureRecognitionController";
import { StructureRecognitionInstallDialog, formatDiskBytes } from "./StructureRecognitionInstallDialog";
import type { StructureRecognitionInstallProgress } from "./structureRecognitionEngine";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement | undefined;
let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  document.body.innerHTML = "";
  container = undefined;
  root = undefined;
  vi.restoreAllMocks();
});

const gib = 1024 ** 3;
// Disk sizes are decimal gigabytes throughout the install flow.
const gb = 1e9;

function request(overrides: Partial<OpenStructureRecognitionInstall> = {}): OpenStructureRecognitionInstall {
  return {
    id: 7,
    pluginId: "org.chemdraft.ocsr.molscribe",
    pluginName: "MolScribe OCSR",
    status: {
      state: "notInstalled",
      requiredDiskBytes: 2 * gb,
      freeDiskBytes: 3 * gb
    },
    installing: false,
    ownsInstall: false,
    ...overrides
  };
}

function renderDialog(open: OpenStructureRecognitionInstall, callbacks = {
  onInstall: vi.fn(),
  onCancel: vi.fn(),
  onDecline: vi.fn()
}) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(createElement(StructureRecognitionInstallDialog, { request: open, ...callbacks })));
  return callbacks;
}

function rerenderDialog(open: OpenStructureRecognitionInstall, callbacks: ReturnType<typeof renderDialog>) {
  act(() => root!.render(createElement(StructureRecognitionInstallDialog, { request: open, ...callbacks })));
}

function dialog(): HTMLElement {
  const element = document.querySelector<HTMLElement>(".recognition-install-dialog");
  if (!element) throw new Error("Missing install dialog");
  return element;
}

function button(label: string): HTMLButtonElement {
  const match = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (candidate) => candidate.textContent === label
  );
  if (!match) throw new Error(`Missing ${label} button`);
  return match;
}

function fakeConsent() {
  let pending: { prompt: NativePromptOptions; resolve: (id: string) => void } | undefined;
  const restore = setNativePromptProvider((prompt) => new Promise((resolve) => { pending = { prompt, resolve }; }));
  onTestFinished(restore);
  return {
    prompt: () => pending!.prompt,
    choose: async (id: string) => { await act(async () => pending!.resolve(id)); }
  };
}

describe("StructureRecognitionInstallDialog", () => {
  it("names the plugin, install contents, disk sizes, privacy boundary, and explicit choices", async () => {
    const consent = fakeConsent();
    const callbacks = renderDialog(request());

    const prompt = consent.prompt();
    expect(document.querySelector('[aria-modal="true"]')).toBeNull();
    expect(prompt.message).toContain("Requested by MolScribe OCSR");
    expect(prompt.message).toContain("a private Python, PyTorch and a 190 MB model");
    expect(prompt.message).toContain("Needs about 2.0 GB free while installing. Free now: 3.0 GB.");
    expect(prompt.message).toContain("Images never leave it.");
    expect(prompt.message).toContain("Experimental");
    expect(prompt.choices).toEqual([
      { id: "install", label: "Install" }, { id: "decline", label: "Cancel", cancel: true }
    ]);
    await consent.choose("install");
    expect(callbacks.onInstall).toHaveBeenCalledWith(7);
    await consent.choose("decline");
    expect(callbacks.onDecline).toHaveBeenCalledWith(7);
  });

  it("shows byte progress and allows the in-flight install to be cancelled", () => {
    const callbacks = renderDialog(
      request({
        installing: true,
        ownsInstall: true,
        progress: {
          phase: "downloadingModel",
          message: "Downloading the recognition model…",
          bytesDone: gib / 2,
          bytesTotal: gib
        }
      })
    );

    const progress = document.querySelector<HTMLProgressElement>('[data-testid="recognition-install-phase"]');
    expect(progress?.value).toBe(gib / 2);
    expect(progress?.max).toBe(gib);
    expect(document.querySelector('[data-testid="recognition-install-step"]')?.textContent).toBe(
      "Step 4 of 5: Downloading the recognition model"
    );
    expect(document.querySelector('[data-testid="recognition-install-phase-text"]')?.textContent).toBe(
      "537 MB of 1,074 MB"
    );
    expect(() => button("Install")).toThrow();
    act(() => button("Cancel").click());
    expect(callbacks.onCancel).toHaveBeenCalledWith(7);
  });

  it.each([
    ["insufficientDisk", "2 GB is needed; 3 GB is free."],
    ["network", "could not be downloaded"],
    ["checksumMismatch", "did not pass its integrity check"],
    ["cancelled", "Installation was canceled"],
    ["unsupported", "isn’t supported"],
    ["failed", "could not be installed: native setup failed"]
  ] as const)("explains the %s install error in plain words", (code, expected) => {
    renderDialog(request({ error: { code, message: code === "failed" ? "native setup failed" : "fixture" } }));
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(expected);
  });

  it.each([
    ["Couldn't reach github.com: the connection timed out.", "Couldn't reach github.com: the connection timed out."],
    ["", "The recognition engine could not be downloaded. Check your connection and try again."],
    ["offline", "The recognition engine could not be downloaded. Check your connection and try again."],
    ["Couldn't reach github.com: https://user:password@github.com/asset?sig=secret#fragment", "Couldn't reach github.com: https://github.com/asset"]
  ])("shows a safe native network diagnostic or fallback (%s)", (message, expected) => {
    renderDialog(request({ error: { code: "network", message } }));
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(expected);
  });

  it("withholds Install for an unsupported computer", () => {
    renderDialog(
      request({
        status: {
          state: "unsupported",
          requiredDiskBytes: 2 * gb,
          freeDiskBytes: 3 * gb
        }
      })
    );

    expect(document.body.textContent).toContain("isn’t supported");
    expect(document.querySelector("h2")?.textContent).toBe("Recognition engine unavailable");
    expect(() => button("Install")).toThrow();
    expect(button("OK")).toBeDefined();
  });

  it("shows the status detail for an unsupported computer, such as an Intel Mac", () => {
    renderDialog(
      request({
        status: {
          state: "unsupported",
          requiredDiskBytes: 2 * gb,
          freeDiskBytes: 3 * gb,
          detail: "The recognition engine needs a Mac with Apple silicon."
        }
      })
    );

    expect(document.body.textContent).toContain(
      "The recognition engine needs a Mac with Apple silicon."
    );
  });

  it("explains an engine that must be installed again in plain words and offers Install engine again", async () => {
    const consent = fakeConsent();
    const callbacks = renderDialog(
      request({
        status: {
          state: "broken",
          requiredDiskBytes: 2 * gb,
          freeDiskBytes: 3 * gb,
          detail: "The recognition engine needs to be updated. Install the engine again to update it."
        }
      })
    );

    expect(consent.prompt().message).toContain("The recognition engine needs to be updated.");
    expect(consent.prompt().message).not.toMatch(/missing field|line \d+ column|receipt/);
    expect(consent.prompt().choices[0].label).toBe("Install engine again");
    await consent.choose("install");
    expect(callbacks.onInstall).toHaveBeenCalledWith(7);
  });

  it("maps Escape to decline before install and cancel during install", async () => {
    const callbacks = renderDialog(request());
    await act(async () => button("Install").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(callbacks.onDecline).toHaveBeenCalledWith(7);
    expect(callbacks.onCancel).not.toHaveBeenCalled();
  });

  it("maps Escape to cancel while installing, and keeps Tab inside the dialog", () => {
    const callbacks = renderDialog(
      request({ installing: true, ownsInstall: true, progress: { phase: "installingPython", message: "Installing Python…" } })
    );
    expect(document.querySelector('[data-testid="recognition-install-step"]')?.textContent).toBe(
      "Step 2 of 5: Installing Python"
    );
    const cancel = button("Cancel");
    expect(document.activeElement).toBe(cancel);
    act(() => cancel.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })));
    expect(document.activeElement).toBe(cancel);
    act(() => cancel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(callbacks.onCancel).toHaveBeenCalledWith(7);
    expect(callbacks.onDecline).not.toHaveBeenCalled();
  });

  it("keeps the keyboard on the dialog when Install swaps the footer out from under the focused button", async () => {
    const callbacks = renderDialog(request());
    const install = button("Install");
    act(() => install.focus());
    await act(async () => install.click());
    expect(callbacks.onInstall).toHaveBeenCalledWith(7);

    // The controller marks the request installing: the focused Install button unmounts.
    rerenderDialog(
      request({ installing: true, ownsInstall: true, progress: { phase: "checkingDisk", message: "m" } }),
      callbacks
    );
    expect(install.isConnected).toBe(false);
    expect(document.activeElement).not.toBe(document.body);
    expect(dialog().contains(document.activeElement)).toBe(true);
    // The container, never the new Cancel button: a repeated Enter must not cancel the install.
    expect(document.activeElement).toBe(dialog());

    // Keys still target the dialog, so its own handler (and MainWindow's opt-out) see them.
    act(() => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })));
    expect(document.activeElement).toBe(button("Cancel"));
    act(() => dialog().focus());
    act(() => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(callbacks.onCancel).toHaveBeenCalledWith(7);
  });

  it("keeps focus when an install fails and the footer swaps back", async () => {
    const callbacks = renderDialog(
      request({ installing: true, ownsInstall: true, progress: { phase: "checkingDisk", message: "m" } })
    );
    expect(document.activeElement).toBe(button("Cancel"));
    rerenderDialog(request({ error: { code: "network", message: "offline" } }), callbacks);
    expect(dialog().contains(document.activeElement)).toBe(true);
    await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(callbacks.onDecline).toHaveBeenCalledWith(7);
  });

  it("offers Close, not Cancel, on an install it only joined, and says the install carries on", () => {
    const callbacks = renderDialog(
      request({ installing: true, ownsInstall: false, progress: { phase: "installingPython", message: "m" } })
    );
    expect(() => button("Cancel")).toThrow();
    act(() => button("Close").click());
    expect(callbacks.onCancel).toHaveBeenCalledWith(7);
    expect(document.querySelector('[data-testid="recognition-install-joined-note"]')?.textContent).toContain(
      "Closing this window does not stop it"
    );
  });

  it("states disk sizes in decimal gigabytes, like the rest of the install flow", () => {
    expect(formatDiskBytes(3_000_000_000)).toBe("3 GB");
    expect(formatDiskBytes(2_500_000_000)).toBe("2.5 GB");
    expect(formatDiskBytes(12_400_000_000)).toBe("12 GB");
    expect(formatDiskBytes(0)).toBe("0 GB");
    renderDialog(request({ status: { state: "notInstalled", requiredDiskBytes: 3e9, freeDiskBytes: 2.5e9 } }));
    expect(document.body.textContent).toContain("Needs about 3.0 GB free while installing; only 2.5 GB is free.");
  });

  it.each<[string, StructureRecognitionInstallProgress, string, string]>([
    ["checkingDisk", { phase: "checkingDisk", message: "m" }, "Step 1 of 5: Checking free disk space", "usually takes"],
    [
      "downloadingUv",
      { phase: "downloadingUv", message: "m", bytesDone: 5e6, bytesTotal: 17e6 },
      "Step 1 of 5: Downloading the installer",
      "5 MB of 17 MB"
    ],
    ["installingPython", { phase: "installingPython", message: "m" }, "Step 2 of 5: Installing Python", "usually takes"],
    [
      "installingPackages without bytes",
      { phase: "installingPackages", message: "Installing pinned MolScribe dependencies." },
      "Step 3 of 5: Installing PyTorch and MolScribe",
      "usually takes about 4 minutes"
    ],
    [
      "installingPackages estimated",
      { phase: "installingPackages", message: "m", bytesDone: 600e6, bytesTotal: 1200e6, estimated: true },
      "Step 3 of 5: Installing PyTorch and MolScribe",
      "About 600 MB of 1,200 MB (estimated)"
    ],
    [
      "downloadingModel",
      { phase: "downloadingModel", message: "m", bytesDone: 100e6, bytesTotal: 194.27306e6 },
      "Step 4 of 5: Downloading the recognition model",
      "100 MB of 194 MB"
    ],
    ["verifying", { phase: "verifying", message: "m" }, "Step 5 of 5: Checking the installation", "usually takes"],
    ["done", { phase: "done", message: "m" }, "Step 5 of 5: Finished", "installed"]
  ])("keeps the step, overall bar and a step estimate visible while %s", (_label, progress, step, detail) => {
    renderDialog(request({ installing: true, progress, startedAt: Date.now() - 65_000 }));
    expect(document.querySelector('[data-testid="recognition-install-step"]')?.textContent).toBe(step);
    const overall = document.querySelector<HTMLProgressElement>('[data-testid="recognition-install-overall"]');
    expect(overall).not.toBeNull();
    expect(overall!.max).toBe(100);
    expect(document.querySelector('[data-testid="recognition-install-overall-text"]')?.textContent).toMatch(
      /^\d+% overall · Elapsed 1:0[5-6]$/
    );
    expect(document.querySelector('[data-testid="recognition-install-phase"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="recognition-install-phase-text"]')?.textContent).toContain(detail);
  });

  it("moves the overall bar forward across phases, weighted by size", () => {
    const overallAt = (progress: StructureRecognitionInstallProgress): number => {
      renderDialog(request({ installing: true, progress }));
      const value = document.querySelector<HTMLProgressElement>('[data-testid="recognition-install-overall"]')!.value;
      act(() => root?.unmount());
      container?.remove();
      document.body.innerHTML = "";
      return value;
    };
    const values = [
      overallAt({ phase: "checkingDisk", message: "m" }),
      overallAt({ phase: "installingPython", message: "m", bytesDone: 1, bytesTotal: 1 }),
      overallAt({ phase: "installingPackages", message: "m", bytesDone: 600e6, bytesTotal: 1200e6, estimated: true }),
      overallAt({ phase: "downloadingModel", message: "m", bytesDone: 0, bytesTotal: 1 }),
      overallAt({ phase: "downloadingModel", message: "m", bytesDone: 1, bytesTotal: 1 }),
      overallAt({ phase: "done", message: "m" })
    ];
    expect(values).toEqual([...values].sort((a, b) => a - b));
    expect(values[0]).toBe(0);
    // uv 20 MB + Python 40 MB + packages 1.2 GB + the 190 MB float16 model + the check: half the
    // packages is about 45% of the whole, and the model starts about 86% of the way in.
    expect(values[2]).toBeGreaterThan(40);
    expect(values[2]).toBeLessThan(50);
    expect(values[3]).toBeGreaterThan(80);
    expect(values[5]).toBe(100);
  });
});
