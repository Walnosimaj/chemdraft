// @vitest-environment jsdom
import { saveExportPreviewEnabled } from "../exportPreviewSettings";
import { MemoryStorage } from "../testSupport/memoryStorage";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DialogMessage } from "./dialogProtocol";
import { installSecondaryWindowEditHistory } from "../editHistoryRouting";
import { DOM_COMMAND_EVENT } from "../window-manager";
vi.mock("../window-manager", async original => ({ ...await original<typeof import("../window-manager")>(), isDesktopRuntime: () => true }));
const host = vi.hoisted(() => ({ receive: undefined as ((message: DialogMessage) => void) | undefined, send: vi.fn(), stop: vi.fn() }));
vi.mock("./dialogTransport", () => ({ subscribeDialogHost: async (_id: string, receive: typeof host.receive) => { host.receive = receive; return host.stop; }, sendDialogMessage: host.send }));
import { DialogWindow } from "./DialogWindow";
import { DialogCoordinator } from "./DialogCoordinator";
import type { DialogTransport } from "./dialogTransport";
import { exportFixture } from "./exportTestFixtures";
import { toolInstallFixture } from "./toolInstallTestFixtures";
const snapshot: Extract<DialogMessage, { type: "snapshot" }> = { protocolVersion: 1, ownerWindowId: "main", documentTabId: "tab", dialogKind: "pageSize", sessionId: "session", requestId: "request", snapshotRevision: 1, type: "snapshot", data: { title: "Drawing A", width: 8.5, height: 11, unit: "inch" } };
const buildWarnings = ["ChemDraft verified this build.", "<b>Review the build input.</b>", ...Array<string>(18).fill("Warning".repeat(15))];
const handoffSnapshot: Extract<DialogMessage, { type: "snapshot"; dialogKind: "appHandoff" }> = {
  ...snapshot, dialogKind: "appHandoff", documentTabId: "app-handoff", sessionId: "native-handoff", data: {
    mode: "confirm", title: "Confirm companion build", appName: "Crystal Builder", pipeline: "mofBuild",
    composition: { formula: "C8H4O4X2", atomCount: 18 }, suggestedCombination: "pcu-2x2x2",
    pluginName: "ChemDraft", warnings: buildWarnings,
    combinations: {
      "pcu-1x1x1": { topology: "pcu", node: "N16", repeat: "1x1x1", rebuildAs: "pcu-2x2x2" },
      "pcu-2x2x2": { topology: "pcu", node: "N16", repeat: "2x2x2" }
    }
  }
};
let root: Root; let container: HTMLDivElement; let stopEditRouting: () => void;
beforeEach(async () => {
  vi.stubGlobal("localStorage", new MemoryStorage());
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.useFakeTimers(); vi.clearAllMocks(); host.send.mockResolvedValue(undefined);
  vi.stubGlobal("requestAnimationFrame", vi.fn(() => { throw new Error("hidden rAF must never be used"); }));
  stopEditRouting = installSecondaryWindowEditHistory({ forwardToMain: () => {} });
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(createElement(DialogWindow, { hostId: "opaque" })));
  await act(async () => host.receive!(snapshot));
});
afterEach(() => { stopEditRouting(); act(() => root.unmount()); container.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it.each(["macos", "windows"] as const)("answers the Rust-owned build confirmation using one declared choice on %s", async platform => {
  vi.stubGlobal("navigator", { platform: platform === "macos" ? "MacIntel" : "Win32" });
  act(() => root.unmount()); root = createRoot(container);
  host.send.mockClear();
  await act(async () => root.render(<DialogWindow hostId="native-confirm" />));
  await act(async () => host.receive!(handoffSnapshot));
  const select = container.querySelector("select")!;
  expect(container.textContent).toContain("Plugin (ChemDraft) warnings");
  const list = container.querySelector("ul[aria-labelledby]")!;
  expect(Array.from(list.children, item => item.textContent)).toEqual(buildWarnings);
  expect(list.querySelector("b")).toBeNull();
  expect(list.closest(".cd-dialog-fit-body")).not.toBeNull();
  expect(host.send.mock.calls.filter(([, message]) => message.type === "action")).toEqual([]);
  expect(select.value).toBe("pcu-2x2x2");
  expect(container.textContent).toContain("C8H4O4X2 · 18 atoms");
  expect(Array.from(select.options, option => option.value)).toEqual(["pcu-1x1x1", "pcu-2x2x2"]);
  await act(async () => {
    select.value = "pcu-1x1x1";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const build = Array.from(container.querySelectorAll("button")).find(button => button.textContent === "Build")!;
  expect(build.closest(".cd-dialog-fit-footer")).not.toBeNull();
  await act(async () => { build.click(); build.click(); });
  const actions = host.send.mock.calls.filter(([, message]) => message.type === "action");
  expect(actions).toEqual([["native-confirm", expect.objectContaining({
    dialogKind: "appHandoff", sessionId: "native-handoff", data: { action: "confirm", combinationId: "pcu-1x1x1" }
  })]]);
});

it.each(["macos", "windows"] as const)("cancels the build confirmation with Escape on %s", async platform => {
  vi.stubGlobal("navigator", { platform: platform === "macos" ? "MacIntel" : "Win32" });
  act(() => root.unmount()); root = createRoot(container);
  await act(async () => root.render(<DialogWindow hostId="native-confirm" />));
  await act(async () => host.receive!(handoffSnapshot));
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape" }));
  });
  expect(host.send).toHaveBeenLastCalledWith("native-confirm", expect.objectContaining({
    type: "action", data: { action: "cancel" }
  }));
});

it("sends a bare Rebuild action to the Rust-owned result session", async () => {
  act(() => root.unmount()); root = createRoot(container);
  await act(async () => root.render(<DialogWindow hostId="native-result" />));
  await act(async () => host.receive!({ ...handoffSnapshot, sessionId: "result", data: {
    mode: "result", title: "Companion build result", appName: "Crystal Builder",
    combination: "square", rebuildCombination: "hex", rebuildLabel: "Rebuild at 2×2×2",
    rebuildChanges: { topology: "hex" }, twist: 6, pluginName: "ChemDraft", warnings: buildWarnings
  } }));
  expect(container.textContent).toContain("Joint twist left 6.000");
  expect(container.textContent).toContain("Rebuild with hex · net hex");
  expect(container.textContent).toContain("Plugin (ChemDraft) warnings");
  const list = container.querySelector("ul[aria-labelledby]")!;
  expect(Array.from(list.children, item => item.textContent)).toEqual(buildWarnings);
  expect(list.querySelector("b")).toBeNull();
  const rebuild = Array.from(container.querySelectorAll("button")).find(button => button.textContent === "Rebuild at 2×2×2")!;
  await act(async () => rebuild.click());
  expect(host.send).toHaveBeenLastCalledWith("native-result", expect.objectContaining({
    type: "action", sessionId: "result", data: { action: "rebuild" }
  }));
});
it.each(["macos", "windows"] as const)("requests a new content fit after Choose → Cancel on %s, then disconnects on close", async platform => {
  vi.stubGlobal("navigator", { platform: platform === "macos" ? "MacIntel" : "Win32" });
  const disconnect = vi.fn();
  const observe = vi.fn();
  let resized: (() => void) | undefined;
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { resized = callback; }
    observe = observe; unobserve = vi.fn(); disconnect = disconnect;
  });
  const layout = vi.spyOn(HTMLFormElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLFormElement) {
    return { top: 0, height: this.textContent?.includes("Export location unchanged") ? 644 : 620 } as DOMRect;
  });
  try {
    act(() => root.unmount()); root = createRoot(container);
    host.send.mockClear();
    await act(async () => root.render(createElement(DialogWindow, { hostId: "export-host" })));
    const exportedSnapshot: Extract<DialogMessage, { type: "snapshot" }> = { ...snapshot, dialogKind: "export", data: { title: "Origin", options: exportFixture() } };
    await act(async () => { host.receive!(exportedSnapshot); await import("./ExportForm"); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const fits = () => host.send.mock.calls.map(call => call[1] as DialogMessage).filter(message => message.type === "ready");
    expect(fits().map(message => message.data)).toEqual([{ contentHeight: 620, pixelRatio: 1 }]);
    const choose = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(button => button.textContent?.startsWith("Choose"))!;
    await act(async () => choose.click());
    const action = host.send.mock.calls.map(call => call[1] as DialogMessage).filter(message => message.type === "action").at(-1)!;
    await act(async () => host.receive!({ ...exportedSnapshot, type: "result", requestId: action.requestId, data: { status: "cancelled", notice: "Export location unchanged" } }));
    // A child-list/text mutation must trigger this even if the viewport-sized root never resizes.
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(fits().map(message => message.data)).toEqual([{ contentHeight: 620, pixelRatio: 1 }, { contentHeight: 644, pixelRatio: 1 }]);
    expect(container.textContent).toContain("Compress PDF");
    expect(observe).toHaveBeenCalledWith(container.querySelector("form"));
    expect(observe).toHaveBeenCalledWith(container.querySelector("input"));
    await act(async () => { resized!(); resized!(); await vi.advanceTimersByTimeAsync(0); });
    expect(fits()).toHaveLength(2); // Native resize notifications cannot start a feedback loop.
    act(() => root.unmount()); root = createRoot(container);
    expect(disconnect).toHaveBeenCalledOnce();
    await act(async () => { resized!(); await vi.advanceTimersByTimeAsync(0); });
    expect(fits()).toHaveLength(2);
  } finally { layout.mockRestore(); }
});
it.each(["macos", "windows"] as const)("sends smaller fits for PDF → CDXML/CDX and deduplicates only the latest size on %s", async platform => {
  vi.stubGlobal("navigator", { platform: platform === "macos" ? "MacIntel" : "Win32" });
  const layout = vi.spyOn(HTMLFormElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLFormElement) {
    // Intrinsic height changes with the actual rendered options; the native viewport is
    // still PDF-sized until it receives the next ready report. jsdom has no layout engine.
    const intrinsic = this.textContent?.includes("Compress PDF") ? 620 : 300;
    return { top: 0, height: this.style.height === "auto" ? intrinsic : 620 } as DOMRect;
  });
  try {
    act(() => root.unmount()); root = createRoot(container);
    host.send.mockClear();
    await act(async () => root.render(createElement(DialogWindow, { hostId: "export-host" })));
    await act(async () => {
      host.receive!({ ...snapshot, dialogKind: "export", data: { title: "Origin", options: exportFixture() } });
      await import("./ExportForm");
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const heights = () => host.send.mock.calls.map(([, message]) => message as DialogMessage)
      .filter(message => message.type === "ready").map(message => message.data.contentHeight);
    expect(heights()).toEqual([620]);
    const body = container.querySelector<HTMLElement>(".cd-dialog-fit-body")!;
    expect(body.style.alignContent).toBe("start");
    expect(body.style.gridAutoRows).toBe("max-content");
    const format = container.querySelector<HTMLSelectElement>("#chemdraft-export-format")!;
    for (const value of ["cdxml", "pdf", "cdx"]) {
      await act(async () => { format.value = value; format.dispatchEvent(new Event("change", { bubbles: true })); });
      // MutationObserver alone must notice removed options even if no box resizes yet.
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    }
    expect(heights()).toEqual([620, 300, 620, 300]);
    await act(async () => { window.dispatchEvent(new Event("resize")); await vi.advanceTimersByTimeAsync(0); });
    expect(heights()).toEqual([620, 300, 620, 300]);
  } finally { layout.mockRestore(); }
});
it("suppresses browser context menus except on editable fields", () => {
  const menu = (target: Element) => {
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  };
  expect(menu(container.querySelector("button")!).defaultPrevented).toBe(true);
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  document.body.append(checkbox);
  expect(menu(checkbox).defaultPrevented).toBe(true);
  expect(menu(document.body).defaultPrevented).toBe(true);
  expect(menu(container.querySelector("input")!).defaultPrevented).toBe(false);
  act(() => root.unmount());
  root = createRoot(container);
  expect(menu(document.body).defaultPrevented).toBe(false);
  checkbox.remove();
});
it("re-enables tool installation after a failed attempt and sends a fresh retry action", async () => {
  act(() => root.unmount()); root = createRoot(container);
  await act(async () => root.render(createElement(DialogWindow, { hostId: "tool-host" })));
  const toolSnapshot: Extract<DialogMessage, { type: "snapshot" }> = { ...snapshot, dialogKind: "toolInstall", data: toolInstallFixture() };
  await act(async () => host.receive!(toolSnapshot));
  const install = () => Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(button => button.textContent === "Install")!;
  await act(async () => install().click());
  const first = host.send.mock.calls.at(-1)![1] as DialogMessage;
  await act(async () => host.receive!({ ...toolSnapshot, type: "result", requestId: first.requestId, data: { status: "accepted" } }));
  expect(install().disabled).toBe(true);
  await act(async () => host.receive!({ ...toolSnapshot, data: { ...toolInstallFixture(), state: { status: "failed", message: "Download failed" } } }));
  expect(install().disabled).toBe(false);
  await act(async () => install().click());
  const actions = host.send.mock.calls.map(([, message]) => message as DialogMessage).filter(message => message.type === "action");
  expect(actions).toHaveLength(2);
  expect(actions[1].requestId).not.toBe(first.requestId);
  expect(actions[1].data).toEqual({ action: "install" });
});
it.each(["Export", "Choose..."])("keeps pending %s busy for 60 seconds after owner acceptance without progress", async control => {
  act(() => root.unmount()); root = createRoot(container);
  await act(async () => root.render(createElement(DialogWindow, { hostId: "export-host" })));
  let finish!: () => void;
  const work = vi.fn(() => new Promise<{ status: "cancelled" }>(resolve => { finish = () => resolve({ status: "cancelled" }); }));
  const transport: DialogTransport = {
    subscribe: async () => () => {},
    open: async message => { host.receive!(message); return { hostId: "export-host", windowLabel: "dialog-main-export-1" }; },
    publish: async (_id, message) => { host.receive!(message); },
    close: async () => {}
  };
  const coordinator = new DialogCoordinator(transport, { applyPageSize: vi.fn(), onError: vi.fn(), export: work, chooseExportDestination: work });
  const pending: Promise<void>[] = [];
  host.send.mockImplementation((_id, message: DialogMessage) => {
    const receipt = coordinator.receive({ message, senderWindowId: "dialog-main-export-1", windowLabel: "dialog-main-export-1" });
    pending.push(receipt);
    return Promise.resolve();
  });
  try {
    await act(async () => { await coordinator.openExport("tab", { title: "Origin", options: exportFixture() }); await import("./ExportForm"); });
    const button = (text: string) => Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(b => b.textContent === text)!;
    await act(async () => button(control).click());
    expect(work).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(60000));
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(button("Exporting...").disabled).toBe(true);
    expect(button("Cancel").disabled).toBe(false);
    await act(async () => button("Cancel").click());
    expect(host.send).toHaveBeenLastCalledWith("export-host", expect.objectContaining({ data: { action: "cancel" } }));
    await act(async () => { finish(); await Promise.all(pending); });
    expect(work).toHaveBeenCalledTimes(1);
  } finally { await coordinator.dispose(); }
});
it.each(["Export", "Choose..."])("reports missing acceptance for %s after exactly ten seconds without retry", async control => {
  act(() => root.unmount()); root = createRoot(container);
  await act(async () => root.render(createElement(DialogWindow, { hostId: "export-host" })));
  const exportSnapshot: Extract<DialogMessage, { type: "snapshot" }> = { ...snapshot, dialogKind: "export", sessionId: "export-session", data: { title: "Origin", options: exportFixture() } };
  await act(async () => { host.receive!(exportSnapshot); await import("./ExportForm"); });
  const button = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(b => b.textContent === control)!;
  await act(async () => button.click());
  const action = host.send.mock.calls.at(-1)![1] as DialogMessage;
  await act(async () => host.receive!({ ...exportSnapshot, type: "result", requestId: "unrelated", data: { status: "accepted" } }));
  await act(async () => vi.advanceTimersByTimeAsync(9999));
  expect(container.querySelector('[role="alert"]')).toBeNull();
  // Even phase progress is not acceptance.
  await act(async () => host.receive!({ ...exportSnapshot, type: "result", requestId: action.requestId, data: { status: "progress", notice: "Preparing export…" } }));
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("did not acknowledge");
  expect(host.send.mock.calls.filter(([, m]) => m.type === "action")).toHaveLength(1);
});
it("blocks same-turn repeated clicks before React commits the busy state", async () => {
  const apply = container.querySelectorAll<HTMLButtonElement>("button")[1]!;
  await act(async () => { apply.click(); apply.click(); });
  expect(host.send).toHaveBeenCalledTimes(2); // ready plus exactly one action
});
it("keeps Apply disabled after success until native destruction", async () => {
  const apply = container.querySelectorAll<HTMLButtonElement>("button")[1]!;
  await act(async () => apply.click());
  const action = host.send.mock.calls.at(-1)![1] as DialogMessage;
  await act(async () => host.receive!({ ...snapshot, type: "result", requestId: action.requestId, data: { status: "applied" } }));
  expect(apply.disabled).toBe(true);
  await act(async () => { apply.click(); });
  expect(host.send).toHaveBeenCalledTimes(2);
});
it("keeps Select All in the focused field for the macOS shortcut and native Edit menu", async () => {
  vi.spyOn(window.navigator, "platform", "get").mockReturnValue("MacIntel");
  const field = container.querySelector("input")!;
  const select = vi.spyOn(field, "select");
  const key = new KeyboardEvent("keydown", { key: "a", metaKey: true, bubbles: true, cancelable: true });
  await act(async () => field.dispatchEvent(key));
  expect(key.defaultPrevented).toBe(true); expect(select).toHaveBeenCalledTimes(1);
  await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.selectAll" } })));
  expect(select).toHaveBeenCalledTimes(2); expect(host.send).toHaveBeenCalledTimes(1);
  field.blur();
  await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "edit.selectAll" } })));
  expect(select).toHaveBeenCalledTimes(2);
  vi.restoreAllMocks();
});
it("reports ready after form commit, ignores stale snapshots/results, and times out an unacknowledged action without retry", async () => {
  expect(host.send).toHaveBeenCalledWith("opaque", expect.objectContaining({ type: "ready", snapshotRevision: 1 }));
  expect(document.activeElement).toBe(container.querySelector("input"));
  expect(requestAnimationFrame).not.toHaveBeenCalled();
  await act(async () => host.receive!({ ...snapshot, sessionId: "old", data: { ...snapshot.data, title: "Wrong drawing", width: 30 } }));
  expect(container.textContent).toContain("Drawing A"); expect(container.querySelector("input")!.value).toBe("8.5");
  await act(async () => container.querySelectorAll<HTMLButtonElement>("button")[1]!.click());
  const action = host.send.mock.calls.at(-1)![1] as DialogMessage;
  expect(action.type).toBe("action");
  await act(async () => host.receive!({ ...snapshot, type: "result", requestId: "wrong-id", data: { status: "error", error: "Wrong receipt" } }));
  expect(container.textContent).not.toContain("Wrong receipt");
  await act(async () => vi.advanceTimersByTimeAsync(10001));
  expect(container.textContent).toContain("action was not retried");
  expect(host.send).toHaveBeenCalledTimes(2); expect(container.querySelectorAll<HTMLButtonElement>("button")[1]!.disabled).toBe(true);
  await act(async () => host.receive!({ ...snapshot, type: "result", requestId: action.requestId, data: { status: "error", error: "Finish drawing" } }));
  expect(container.textContent).toContain("Finish drawing"); expect(container.querySelectorAll<HTMLButtonElement>("button")[1]!.disabled).toBe(false);
});
it("prevents reload with no field focused and ignores same-revision replay", async () => {
  (document.activeElement as HTMLElement).blur();
  const reload = new KeyboardEvent("keydown", { key: "F5", cancelable: true }); window.dispatchEvent(reload); expect(reload.defaultPrevented).toBe(true);
  await act(async () => host.receive!({ ...snapshot, data: { ...snapshot.data, width: 20 } }));
  expect(container.querySelector("input")!.value).toBe("8.5"); expect(host.send).toHaveBeenCalledTimes(1);
});
it("renders Export failures and picker results in its form; success stays reserved with warnings and Close", async () => {
  // New host mount, not a cross-session snapshot (which the host correctly rejects).
  act(() => root.unmount()); root = createRoot(container);
  await act(async () => root.render(createElement(DialogWindow, { hostId: "export-host" })));
  const exportedSnapshot: Extract<DialogMessage, { type: "snapshot" }> = { ...snapshot, dialogKind: "export", sessionId: "export-session", data: { title: "Origin", options: exportFixture() } };
  await act(async () => { host.receive!(exportedSnapshot); await import("./ExportForm"); });
  const button = (text: string) => Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(b => b.textContent === text)!;
  expect(host.send).toHaveBeenCalledWith("export-host", expect.objectContaining({ type: "ready", dialogKind: "export" }));
  expect(document.activeElement).toBe(container.querySelector("#chemdraft-export-filename"));
  await act(async () => { button("Export").click(); button("Export").click(); });
  let action = host.send.mock.calls.at(-1)![1] as DialogMessage;
  await act(async () => host.receive!({ ...exportedSnapshot, type: "result", requestId: action.requestId, data: { status: "progress", notice: "Preparing export…" } }));
  expect(container.textContent).toContain("Preparing export…"); expect(button("Exporting...").disabled).toBe(true);
  await act(async () => host.receive!({ ...exportedSnapshot, type: "result", requestId: action.requestId, data: { status: "error", error: "Disk full" } }));
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("Disk full"); expect(button("Export").disabled).toBe(false);
  expect(host.send.mock.calls.filter(([, m]) => m.type === "action" && m.data.action === "cancel")).toHaveLength(0);
  await act(async () => button("Choose...").click());
  action = host.send.mock.calls.at(-1)![1] as DialogMessage;
  await act(async () => host.receive!({ ...exportedSnapshot, type: "result", requestId: action.requestId, data: { status: "picked", destinationPath: "C:\\Granted.pdf", filename: "Granted.pdf" } }));
  expect(container.querySelector<HTMLInputElement>("#chemdraft-export-filename")!.value).toBe("Granted.pdf"); expect(button("Export").disabled).toBe(false);
  await act(async () => button("Export").click()); action = host.send.mock.calls.at(-1)![1] as DialogMessage;
  expect(action.type === "action" && "options" in action.data && action.data.options.destinationPath).toBe("C:\\Granted.pdf");
  await act(async () => host.receive!({ ...exportedSnapshot, type: "result", requestId: action.requestId, data: { status: "exported", notice: "Exported PDF with 1 warning(s)\nUnsupported artwork preserved approximately" } }));
  expect(container.textContent).toContain("Unsupported artwork"); expect(button("Exported").disabled).toBe(true); expect(button("Close").disabled).toBe(false);
  expect(host.send.mock.calls.filter(([, m]) => m.type === "action" && m.data.action === "cancel")).toHaveLength(0);
  await act(async () => button("Close").click());
  expect(host.send).toHaveBeenLastCalledWith("export-host", expect.objectContaining({ data: { action: "cancel" } }));
});

it.each(["Cancel", "Escape", "close", "Ctrl+W"])("sends %s during a pending export and ignores its late receipt", async control => {
  vi.spyOn(window.navigator, "platform", "get").mockReturnValue("Win32");
  act(() => root.unmount()); root = createRoot(container);
  await act(async () => root.render(createElement(DialogWindow, { hostId: "export-host" })));
  const exportSnapshot: Extract<DialogMessage, { type: "snapshot" }> = { ...snapshot, dialogKind: "export", sessionId: "export-session", data: { title: "Origin", options: exportFixture() } };
  await act(async () => { host.receive!(exportSnapshot); await import("./ExportForm"); });
  const button = (text: string) => Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(b => b.textContent === text)!;
  await act(async () => { button("Export").click(); button("Export").click(); });
  const action = host.send.mock.calls.at(-1)![1] as DialogMessage;
  await act(async () => {
    if (control === "Cancel") button("Cancel").click();
    else if (control === "close") container.querySelector<HTMLButtonElement>('[aria-label="Close export"]')!.click();
    else container.querySelector('[role="dialog"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: control === "Escape" ? "Escape" : "w", ctrlKey: control === "Ctrl+W", bubbles: true, cancelable: true }));
  });
  expect(host.send).toHaveBeenLastCalledWith("export-host", expect.objectContaining({ data: { action: "cancel" } }));
  expect(host.send.mock.calls.filter(([, m]) => m.type === "action" && m.data.action === "export")).toHaveLength(1);
  await act(async () => host.receive!({ ...exportSnapshot, type: "result", requestId: action.requestId, data: { status: "exported", notice: "Late success" } }));
  expect(container.textContent).not.toContain("Late success");
  vi.restoreAllMocks();
});

it("refreshes preview on frame revision while preserving the user's export draft", async () => {
  saveExportPreviewEnabled(true);
  act(() => root.unmount()); root = createRoot(container);
  await act(async () => root.render(createElement(DialogWindow, { hostId: "export-host" })));
  const frame = { page: { width: 100, height: 100 }, content: { width: 80, height: 80 }, revision: 1 };
  const exportedSnapshot: Extract<DialogMessage, { type: "snapshot" }> = { ...snapshot, dialogKind: "export", sessionId: "export-session", data: { title: "Origin", options: { ...exportFixture(), filename: "My custom name.pdf" }, frame } };
  await act(async () => { host.receive!(exportedSnapshot); await import("./ExportForm"); });
  await act(async () => vi.advanceTimersByTimeAsync(350));
  const first = host.send.mock.calls.filter(([, m]) => m.type === "action" && m.data.action === "preview").at(-1)![1] as DialogMessage;
  expect(first).toBeDefined();
  await act(async () => host.receive!({ ...exportedSnapshot, type: "result", data: { status: "frame", frame: { ...frame, revision: 2 } } }));
  await act(async () => vi.advanceTimersByTimeAsync(350));
  const previews = host.send.mock.calls.filter(([, m]) => m.type === "action" && m.data.action === "preview");
  expect(previews).toHaveLength(2);
  expect(previews[1]![1].requestId).not.toBe(first.requestId);
  expect(container.querySelector<HTMLInputElement>("#chemdraft-export-filename")!.value).toBe("My custom name.pdf");
  await act(async () => host.receive!({ ...exportedSnapshot, type: "result", requestId: first.requestId, data: { status: "preview", preview: { url: "data:image/png;base64,AAAA", kind: "image", width: 100, height: 100, warnings: [] } } }));
  expect(container.querySelector('img[alt="Export preview"]')).toBeNull();
});


it("renders the native preview after an export with warnings when the same frame arrives again", async () => {
  saveExportPreviewEnabled(true);
  act(() => root.unmount()); root = createRoot(container);
  await act(async () => root.render(createElement(DialogWindow, { hostId: "export-host" })));
  const frame = { page: { width: 100, height: 100 }, content: { width: 80, height: 80 }, revision: 1 };
  const exportSnapshot: Extract<DialogMessage, { type: "snapshot" }> = { ...snapshot, dialogKind: "export", sessionId: "export-preview", data: { title: "Origin", options: { ...exportFixture(), format: "svg" }, frame } };
  await act(async () => { host.receive!(exportSnapshot); await import("./ExportForm"); });
  const actions = (action: string) => host.send.mock.calls.map(([, m]) => m as DialogMessage).filter(m => m.type === "action" && m.data.action === action);
  const image = () => container.querySelector('img[alt="Export preview"]')?.getAttribute("src");
  const deliverPreview = async (requestId: string, url: string) => {
    await act(async () => host.receive!({ ...exportSnapshot, type: "result", requestId, data: { status: "preview", preview: { url, kind: "image", width: 100, height: 100, warnings: [] } } }));
  };
  const original = "data:image/png;base64,AAAA";
  const refreshed = "data:image/png;base64,AQAA";
  await act(async () => vi.advanceTimersByTimeAsync(250));
  await deliverPreview(actions("preview")[0]!.requestId, original);
  expect(image()).toBe(original);
  const submit = [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Export")!;
  await act(async () => submit.click());
  await act(async () => host.receive!({ ...exportSnapshot, type: "result", requestId: actions("export")[0]!.requestId,
    data: { status: "exported", notice: "Some artwork was approximated." } }));
  await act(async () => vi.advanceTimersByTimeAsync(250));
  expect(actions("preview")).toHaveLength(2);
  await act(async () => host.receive!({ ...exportSnapshot, type: "result", data: { status: "frame", frame: structuredClone(frame) } }));
  await deliverPreview(actions("preview")[1]!.requestId, refreshed);
  expect(image()).toBe(refreshed);
  expect(container.textContent).toContain("Some artwork was approximated.");
  expect(actions("export")).toHaveLength(1);
  expect(actions("cancel")).toHaveLength(0);
});

it.each(["macos", "windows"] as const)("closes a clean export through the dialog host on %s", async platform => {
  vi.stubGlobal("navigator", { platform: platform === "macos" ? "MacIntel" : "Win32" });
  act(() => root.unmount()); root = createRoot(container);
  await act(async () => root.render(createElement(DialogWindow, { hostId: "export-host" })));
  const exportSnapshot: Extract<DialogMessage, { type: "snapshot" }> = { ...snapshot, dialogKind: "export", sessionId: "export-again",
    data: { title: "Export again", options: exportFixture() } };
  await act(async () => { host.receive!(exportSnapshot); await import("./ExportForm"); });
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  await act(async () => button("Export").click());
  const action = host.send.mock.calls.at(-1)![1] as DialogMessage;
  const receipt: DialogMessage = { ...exportSnapshot, type: "result", requestId: action.requestId, data: { status: "exported" } };
  await act(async () => { host.receive!(receipt); host.receive!(receipt); });
  expect(host.send).toHaveBeenLastCalledWith("export-host", expect.objectContaining({ type: "action", data: { action: "cancel" } }));
  const actions = host.send.mock.calls.map(([, message]) => message as DialogMessage).filter(message => message.type === "action");
  expect(actions.map(message => message.data.action)).toEqual(["export", "cancel"]);
});

it("keeps a clean export completed when automatic close fails", async () => {
  act(() => root.unmount()); root = createRoot(container);
  await act(async () => root.render(createElement(DialogWindow, { hostId: "export-host" })));
  const exportSnapshot: Extract<DialogMessage, { type: "snapshot" }> = { ...snapshot, dialogKind: "export", sessionId: "export-close-failure", data: { title: "Origin", options: exportFixture() } };
  await act(async () => { host.receive!(exportSnapshot); await import("./ExportForm"); });
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  await act(async () => button("Export").click());
  const action = host.send.mock.calls.at(-1)![1] as DialogMessage;
  host.send.mockRejectedValueOnce(new Error("Close failed"));
  await act(async () => host.receive!({ ...exportSnapshot, type: "result", requestId: action.requestId, data: { status: "exported" } }));
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Close failed");
  expect(button("Exported").disabled).toBe(true);
  await act(async () => button("Exported").click());
  expect(host.send.mock.calls.filter(([, m]) => m.type === "action" && m.data.action === "export")).toHaveLength(1);
  await act(async () => button("Close").click());
  expect(host.send).toHaveBeenLastCalledWith("export-host", expect.objectContaining({ data: { action: "cancel" } }));
});

it("keeps Export open when the save panel is canceled", async () => {
  act(() => root.unmount()); root = createRoot(container);
  await act(async () => root.render(createElement(DialogWindow, { hostId: "export-host" })));
  const exportSnapshot: Extract<DialogMessage, { type: "snapshot" }> = { ...snapshot, dialogKind: "export", sessionId: "export-cancel", data: { title: "Origin", options: exportFixture() } };
  await act(async () => { host.receive!(exportSnapshot); await import("./ExportForm"); });
  const button = [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Export")!;
  await act(async () => button.click());
  const action = host.send.mock.calls.at(-1)![1] as DialogMessage;
  await act(async () => host.receive!({ ...exportSnapshot, type: "result", requestId: action.requestId, data: { status: "cancelled", notice: "PDF export canceled" } }));
  expect(container.textContent).toContain("PDF export canceled");
  expect(button.disabled).toBe(false);
  expect(host.send.mock.calls.filter(([, m]) => m.type === "action" && m.data.action === "cancel")).toHaveLength(0);
});

it("recovers when the cancel send fails: error shows and Cancel can retry", async () => {
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  host.send.mockRejectedValueOnce(new Error("Cancel send failed"));
  await act(async () => button("Cancel").click());
  expect(container.textContent).toContain("Cancel send failed");
  const cancels = () => host.send.mock.calls.filter(([, m]) => m.type === "action" && m.data.action === "cancel");
  expect(cancels()).toHaveLength(1);
  // Latch reset: a retry actually sends again instead of being swallowed.
  await act(async () => button("Cancel").click());
  expect(cancels()).toHaveLength(2);
});

it("a blank cancel-send rejection still surfaces a generic error and Cancel retries", async () => {
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  host.send.mockRejectedValueOnce(new Error("  "));
  await act(async () => button("Cancel").click());
  // A blank error would strand forms that unlatch only on a truthy error.
  expect(container.textContent).toContain("Cancel failed");
  await act(async () => button("Cancel").click());
  expect(host.send.mock.calls.filter(([, m]) => m.type === "action" && m.data.action === "cancel")).toHaveLength(2);
});

it("a blank clean-export auto-close rejection surfaces a generic error", async () => {
  act(() => root.unmount()); root = createRoot(container);
  await act(async () => root.render(createElement(DialogWindow, { hostId: "export-host" })));
  const exportSnapshot: Extract<DialogMessage, { type: "snapshot" }> = { ...snapshot, dialogKind: "export", sessionId: "export-blank-close", data: { title: "Origin", options: exportFixture() } };
  await act(async () => { host.receive!(exportSnapshot); await import("./ExportForm"); });
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  await act(async () => button("Export").click());
  const action = host.send.mock.calls.at(-1)![1] as DialogMessage;
  host.send.mockRejectedValueOnce(new Error("  "));
  await act(async () => host.receive!({ ...exportSnapshot, type: "result", requestId: action.requestId, data: { status: "exported" } }));
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Cancel failed");
  await act(async () => button("Close").click());
  expect(host.send).toHaveBeenLastCalledWith("export-host", expect.objectContaining({ data: { action: "cancel" } }));
});

it("cancel interrupting a pending action keeps it pending when the cancel send fails", async () => {
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  await act(async () => button("Apply").click());
  const apply = host.send.mock.calls.at(-1)![1] as DialogMessage;
  expect(button("Apply").disabled).toBe(true);
  host.send.mockRejectedValueOnce(new Error("Cancel send failed"));
  await act(async () => button("Cancel").click());
  expect(container.textContent).toContain("Cancel send failed");
  // The interrupted action is still pending: form stays locked and its
  // receipt still lands instead of being orphaned.
  expect(button("Apply").disabled).toBe(true);
  await act(async () => host.receive!({ ...snapshot, type: "result", requestId: apply.requestId, data: { status: "error", error: "Apply failed" } }));
  expect(container.textContent).toContain("Apply failed");
  expect(button("Apply").disabled).toBe(false);
});

it("replays receipts that arrive during a failing cancel send, keeping the cancel error", async () => {
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  await act(async () => button("Apply").click());
  const apply = host.send.mock.calls.at(-1)![1] as DialogMessage;
  let rejectCancel!: (e: Error) => void;
  host.send.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectCancel = reject; }));
  await act(async () => button("Cancel").click());
  // Accepted lands while the cancel send is in flight: stashed, not applied.
  await act(async () => host.receive!({ ...snapshot, type: "result", requestId: apply.requestId, data: { status: "accepted" } }));
  await act(async () => rejectCancel(new Error("Cancel send failed")));
  // The replayed "accepted" clears the error; the cancel failure must still surface.
  expect(container.textContent).toContain("Cancel send failed");
  expect(button("Apply").disabled).toBe(true);
  // The replayed "accepted" cleared the acceptance deadline: no timeout error.
  await act(async () => { vi.advanceTimersByTime(11000); });
  expect(container.textContent).not.toContain("did not acknowledge");
  await act(async () => host.receive!({ ...snapshot, type: "result", requestId: apply.requestId, data: { status: "error", error: "Apply failed" } }));
  expect(container.textContent).toContain("Apply failed");
  expect(button("Apply").disabled).toBe(false);
});

it("replays a queued terminal receipt even after a newer snapshot revision", async () => {
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  await act(async () => button("Apply").click());
  const apply = host.send.mock.calls.at(-1)![1] as DialogMessage;
  let rejectCancel!: (e: Error) => void;
  host.send.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectCancel = reject; }));
  await act(async () => button("Cancel").click());
  // Terminal receipt queued during the cancel flight, then the owner
  // publishes revision 2 before the cancel send fails. Replay must not
  // re-validate the receipt against revision 2 and drop it (busy stranded).
  await act(async () => host.receive!({ ...snapshot, type: "result", requestId: apply.requestId, data: { status: "error", error: "Apply failed" } }));
  await act(async () => host.receive!({ ...snapshot, snapshotRevision: 2, data: { ...snapshot.data, width: 9 } }));
  await act(async () => rejectCancel(new Error("Cancel send failed")));
  expect(container.textContent).toContain("Apply failed");
  expect(button("Apply").disabled).toBe(false);
});

it("releases busy when both the interrupted action send and the cancel send fail", async () => {
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  let rejectApply!: (e: Error) => void;
  host.send.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectApply = reject; }));
  await act(async () => button("Apply").click());
  let rejectCancel!: (e: Error) => void;
  host.send.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectCancel = reject; }));
  await act(async () => button("Cancel").click());
  // Action send fails during the cancel flight (swallowed), then cancel fails too.
  await act(async () => rejectApply(new Error("Apply send failed")));
  expect(button("Apply").disabled).toBe(true);
  await act(async () => rejectCancel(new Error("Cancel send failed")));
  expect(button("Apply").disabled).toBe(false);
  expect(container.textContent).toContain("Cancel send failed");
});

it("second identical cancel failure re-unlatches the Custom Color form", async () => {
  act(() => root.unmount()); root = createRoot(container);
  await act(async () => root.render(createElement(DialogWindow, { hostId: "color-host" })));
  const colorSnapshot: Extract<DialogMessage, { type: "snapshot" }> = { ...snapshot, dialogKind: "customColor", sessionId: "color", data: { title: "Color", swatch: 1, slot: 1, color: "#111111" } };
  await act(async () => { host.receive!(colorSnapshot); await import("./CustomColorForm"); });
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  host.send.mockRejectedValueOnce(new Error("Cancel send failed"));
  await act(async () => button("Cancel").click());
  expect(container.textContent).toContain("Cancel send failed");
  expect(button("Cancel").disabled).toBe(false);
  // Identical message again: only the pre-send error clear makes this surface
  // as a change and unlatch the form a second time.
  host.send.mockRejectedValueOnce(new Error("Cancel send failed"));
  await act(async () => button("Cancel").click());
  expect(button("Cancel").disabled).toBe(false);
  const cancels = host.send.mock.calls.filter(([, m]) => m.type === "action" && m.data.action === "cancel");
  expect(cancels).toHaveLength(2);
});

it("guided tour: cancel interrupting a pending action replays its receipt on cancel failure", async () => {
  act(() => root.unmount()); root = createRoot(container);
  await act(async () => root.render(createElement(DialogWindow, { hostId: "tour-host" })));
  const tourSnapshot: Extract<DialogMessage, { type: "snapshot" }> = { ...snapshot, dialogKind: "guidedTour", sessionId: "tour", data: { title: "Tour", scheme: "chemdraw", automatic: false } };
  await act(async () => { host.receive!(tourSnapshot); await import("../tour/TourForm"); });
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  for (let i = 0; i < 40 && ![...container.querySelectorAll("button")].some(b => b.textContent === "Finish"); i++) {
    await act(async () => button("Next").click());
  }
  await act(async () => button("Finish").click());
  const finish = host.send.mock.calls.at(-1)![1] as DialogMessage;
  let rejectCancel!: (e: Error) => void;
  host.send.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectCancel = reject; }));
  await act(async () => button("Skip tour").click());
  // Error receipt during the cancel flight must not unlatch cancellation live.
  await act(async () => host.receive!({ ...tourSnapshot, type: "result", requestId: finish.requestId, data: { status: "error", error: "Finish failed" } }));
  expect(container.textContent).not.toContain("Finish failed");
  await act(async () => rejectCancel(new Error("Cancel send failed")));
  expect(container.textContent).toContain("Finish failed");
  expect(button("Finish").disabled).toBe(false);
});

it("guided tour: owner error receipt for an interrupting cancel recovers the dialog", async () => {
  act(() => root.unmount()); root = createRoot(container);
  await act(async () => root.render(createElement(DialogWindow, { hostId: "tour-host" })));
  const tourSnapshot: Extract<DialogMessage, { type: "snapshot" }> = { ...snapshot, dialogKind: "guidedTour", sessionId: "tour2", data: { title: "Tour", scheme: "chemdraw", automatic: false } };
  await act(async () => { host.receive!(tourSnapshot); await import("../tour/TourForm"); });
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  for (let i = 0; i < 40 && ![...container.querySelectorAll("button")].some(b => b.textContent === "Finish"); i++) {
    await act(async () => button("Next").click());
  }
  await act(async () => button("Finish").click());
  await act(async () => button("Skip tour").click());
  const cancel = host.send.mock.calls.at(-1)![1] as DialogMessage;
  // Cancel send resolved, but the owner failed to settle it: error receipt
  // under the cancel's own id must unlatch instead of vanishing.
  await act(async () => host.receive!({ ...tourSnapshot, type: "result", requestId: cancel.requestId, data: { status: "error", error: "Could not close tour" } }));
  expect(container.textContent).toContain("Could not close tour");
  await act(async () => button("Skip tour").click());
  const cancels = host.send.mock.calls.filter(([, m]) => m.type === "action" && m.data.action === "cancel");
  expect(cancels).toHaveLength(2);
});

it("acceptance deadline during a cancel flight does not mask the cancel failure", async () => {
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  await act(async () => button("Apply").click());
  let rejectCancel!: (e: Error) => void;
  host.send.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectCancel = reject; }));
  await act(async () => button("Cancel").click());
  await act(async () => { vi.advanceTimersByTime(11000); });
  expect(container.textContent).not.toContain("did not acknowledge");
  await act(async () => rejectCancel(new Error("Cancel send failed")));
  expect(container.textContent).toContain("Cancel send failed");
});

it("blank error receipt replay shows the generic action failure", async () => {
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  await act(async () => button("Apply").click());
  const apply = host.send.mock.calls.at(-1)![1] as DialogMessage;
  let rejectCancel!: (e: Error) => void;
  host.send.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectCancel = reject; }));
  await act(async () => button("Cancel").click());
  await act(async () => host.receive!({ ...snapshot, type: "result", requestId: apply.requestId, data: { status: "error", error: "" } }));
  await act(async () => rejectCancel(new Error("Cancel send failed")));
  // Blank receipt error becomes a visible generic failure, not a blank latch.
  expect(container.textContent).toContain("The action failed.");
  expect(button("Apply").disabled).toBe(false);
});

it("deadline fired during cancel flight re-arms after cancel failure", async () => {
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  await act(async () => button("Apply").click());
  let rejectCancel!: (e: Error) => void;
  host.send.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectCancel = reject; }));
  await act(async () => button("Cancel").click());
  await act(async () => { vi.advanceTimersByTime(11000); });
  await act(async () => rejectCancel(new Error("Cancel send failed")));
  expect(container.textContent).toContain("Cancel send failed");
  await act(async () => { vi.advanceTimersByTime(11000); });
  expect(container.textContent).toContain("did not acknowledge");
});

it("guided tour: unacknowledged Skip surfaces deadline error and can retry", async () => {
  act(() => root.unmount()); root = createRoot(container);
  await act(async () => root.render(createElement(DialogWindow, { hostId: "tour-host" })));
  const tourSnapshot: Extract<DialogMessage, { type: "snapshot" }> = { ...snapshot, dialogKind: "guidedTour", sessionId: "tour3", data: { title: "Tour", scheme: "chemdraw", automatic: false } };
  await act(async () => { host.receive!(tourSnapshot); await import("../tour/TourForm"); });
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  await act(async () => button("Skip tour").click());
  await act(async () => { vi.advanceTimersByTime(11000); });
  expect(container.textContent).toContain("did not acknowledge");
  await act(async () => button("Skip tour").click());
  const cancels = host.send.mock.calls.filter(([, m]) => m.type === "action" && m.data.action === "cancel");
  expect(cancels).toHaveLength(2);
});

it("replays queued receipts in order; accepted replay gets no spurious deadline", async () => {
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  await act(async () => button("Apply").click());
  const apply = host.send.mock.calls.at(-1)![1] as DialogMessage;
  let rejectCancel!: (e: Error) => void;
  host.send.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectCancel = reject; }));
  await act(async () => button("Cancel").click());
  await act(async () => host.receive!({ ...snapshot, type: "result", requestId: apply.requestId, data: { status: "accepted" } }));
  await act(async () => { vi.advanceTimersByTime(11000); });
  await act(async () => rejectCancel(new Error("Cancel send failed")));
  expect(container.textContent).toContain("Cancel send failed");
  await act(async () => { vi.advanceTimersByTime(11000); });
  expect(container.textContent).not.toContain("did not acknowledge");
  expect(container.textContent).toContain("Cancel send failed");
});

it("replays a two-receipt queue in arrival order", async () => {
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  await act(async () => button("Apply").click());
  const apply = host.send.mock.calls.at(-1)![1] as DialogMessage;
  let rejectCancel!: (e: Error) => void;
  host.send.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectCancel = reject; }));
  await act(async () => button("Cancel").click());
  await act(async () => host.receive!({ ...snapshot, type: "result", requestId: apply.requestId, data: { status: "accepted" } }));
  await act(async () => host.receive!({ ...snapshot, type: "result", requestId: apply.requestId, data: { status: "error", error: "Apply failed" } }));
  await act(async () => rejectCancel(new Error("Cancel send failed")));
  // In-order replay: accepted clears, then error lands and wins over cancel failure.
  expect(container.textContent).toContain("Apply failed");
  expect(button("Apply").disabled).toBe(false);
});

it("interrupting cancel that is never acknowledged recovers at its deadline", async () => {
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  await act(async () => button("Apply").click());
  host.send.mockImplementationOnce(() => new Promise(() => {}));
  await act(async () => button("Cancel").click());
  await act(async () => { vi.advanceTimersByTime(31000); });
  expect(container.textContent).toContain("did not acknowledge");
  const cancels = () => host.send.mock.calls.filter(([, m]) => m.type === "action" && m.data.action === "cancel");
  await act(async () => button("Cancel").click());
  expect(cancels()).toHaveLength(2);
});

it("owner error receipt under a plain cancel id recovers the dialog", async () => {
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  await act(async () => button("Cancel").click());
  const cancel = host.send.mock.calls.at(-1)![1] as DialogMessage;
  await act(async () => host.receive!({ ...snapshot, type: "result", requestId: cancel.requestId, data: { status: "error", error: "Could not close" } }));
  expect(container.textContent).toContain("Could not close");
  await act(async () => button("Cancel").click());
  const cancels = host.send.mock.calls.filter(([, m]) => m.type === "action" && m.data.action === "cancel");
  expect(cancels).toHaveLength(2);
});

it("plain cancel that is never acknowledged recovers at its deadline", async () => {
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  host.send.mockImplementationOnce(() => new Promise(() => {}));
  await act(async () => button("Cancel").click());
  await act(async () => { vi.advanceTimersByTime(29999); });
  expect(container.textContent).not.toContain("did not acknowledge");
  await act(async () => { vi.advanceTimersByTime(1); });
  expect(container.textContent).toContain("did not acknowledge");
  await act(async () => button("Cancel").click());
  const cancels = host.send.mock.calls.filter(([, m]) => m.type === "action" && m.data.action === "cancel");
  expect(cancels).toHaveLength(2);
});

it("late rejection from a superseded cancel does not clobber its retry", async () => {
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  await act(async () => button("Apply").click());
  let rejectFirst!: (e: Error) => void;
  host.send.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectFirst = reject; }));
  await act(async () => button("Cancel").click());
  await act(async () => { vi.advanceTimersByTime(31000); });
  expect(container.textContent).toContain("did not acknowledge");
  host.send.mockImplementationOnce(() => new Promise(() => {}));
  await act(async () => button("Cancel").click());
  await act(async () => rejectFirst(new Error("late failure")));
  // Second cancel still in flight: no stale error, retry not unlatched early.
  expect(container.textContent).not.toContain("late failure");
  const cancels = () => host.send.mock.calls.filter(([, m]) => m.type === "action" && m.data.action === "cancel");
  await act(async () => button("Cancel").click());
  expect(cancels()).toHaveLength(2);
});

it("blank cancel-id error receipt shows the generic cancel failure", async () => {
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  await act(async () => button("Apply").click());
  await act(async () => button("Cancel").click());
  const cancel = host.send.mock.calls.at(-1)![1] as DialogMessage;
  await act(async () => host.receive!({ ...snapshot, type: "result", requestId: cancel.requestId, data: { status: "error", error: "" } }));
  expect(container.textContent).toContain("Cancel failed");
});

it("guided tour: accepted Skip that never settles recovers at the cancel deadline", async () => {
  act(() => root.unmount()); root = createRoot(container);
  await act(async () => root.render(createElement(DialogWindow, { hostId: "tour-host" })));
  const tourSnapshot: Extract<DialogMessage, { type: "snapshot" }> = { ...snapshot, dialogKind: "guidedTour", sessionId: "tour4", data: { title: "Tour", scheme: "chemdraw", automatic: false } };
  await act(async () => { host.receive!(tourSnapshot); await import("../tour/TourForm"); });
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  await act(async () => button("Skip tour").click());
  const skip = host.send.mock.calls.at(-1)![1] as DialogMessage;
  await act(async () => host.receive!({ ...tourSnapshot, type: "result", requestId: skip.requestId, data: { status: "accepted" } }));
  await act(async () => { vi.advanceTimersByTime(31000); });
  expect(container.textContent).toContain("did not acknowledge");
  await act(async () => button("Skip tour").click());
  const cancels = host.send.mock.calls.filter(([, m]) => m.type === "action" && m.data.action === "cancel");
  expect(cancels).toHaveLength(2);
});

it("host switch clears a pending cancel deadline", async () => {
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  const timersBefore = vi.getTimerCount();
  await act(async () => button("Cancel").click());
  expect(vi.getTimerCount()).toBeGreaterThan(timersBefore);
  expect(host.send.mock.calls.filter(([, m]) => m.type === "action" && m.data.action === "cancel")).toHaveLength(1);
  // Same component, new host: the old cancel's 30 s deadline must not fire
  // into the new host's dialog.
  await act(async () => root.render(createElement(DialogWindow, { hostId: "other-host" })));
  // The deadline timer itself is gone, not just its DOM effect (the fresh
  // host has no snapshot, so an alert assertion alone would be tautological).
  expect(vi.getTimerCount()).toBeLessThanOrEqual(timersBefore);
  await act(async () => vi.advanceTimersByTimeAsync(31000));
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.textContent).not.toContain("did not acknowledge");
});

it("guided tour: accepted receipt for an interrupting Skip keeps the latch", async () => {
  act(() => root.unmount()); root = createRoot(container);
  await act(async () => root.render(createElement(DialogWindow, { hostId: "tour-host" })));
  const tourSnapshot: Extract<DialogMessage, { type: "snapshot" }> = { ...snapshot, dialogKind: "guidedTour", sessionId: "tour5", data: { title: "Tour", scheme: "chemdraw", automatic: false } };
  await act(async () => { host.receive!(tourSnapshot); await import("../tour/TourForm"); });
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  for (let i = 0; i < 40 && ![...container.querySelectorAll("button")].some(b => b.textContent === "Finish"); i++) {
    await act(async () => button("Next").click());
  }
  await act(async () => button("Finish").click());
  host.send.mockImplementationOnce(() => new Promise(() => {}));
  await act(async () => button("Skip tour").click());
  const skip = host.send.mock.calls.at(-1)![1] as DialogMessage;
  // Accepted under the cancel's own id while Finish is still pending: not a
  // recovery — the latch holds until settle or the cancel deadline.
  await act(async () => host.receive!({ ...tourSnapshot, type: "result", requestId: skip.requestId, data: { status: "accepted" } }));
  await act(async () => button("Skip tour").click());
  expect(host.send.mock.calls.filter(([, m]) => m.type === "action" && m.data.action === "cancel")).toHaveLength(1);
  await act(async () => { vi.advanceTimersByTime(31000); });
  expect(container.textContent).toContain("did not acknowledge");
});

it("replayed exported receipt starts auto-close without the stale cancel error", async () => {
  act(() => root.unmount()); root = createRoot(container);
  await act(async () => root.render(createElement(DialogWindow, { hostId: "export-host" })));
  const exportSnapshot: Extract<DialogMessage, { type: "snapshot" }> = { ...snapshot, dialogKind: "export", sessionId: "export-replay", data: { title: "Origin", options: exportFixture() } };
  await act(async () => { host.receive!(exportSnapshot); await import("./ExportForm"); });
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  await act(async () => button("Export").click());
  const action = host.send.mock.calls.at(-1)![1] as DialogMessage;
  let rejectCancel!: (e: Error) => void;
  host.send.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectCancel = reject; }));
  await act(async () => button("Cancel").click());
  // Clean exported receipt queues during the failing cancel flight; replay
  // starts the auto-close cancel and the stale failure must not surface.
  await act(async () => host.receive!({ ...exportSnapshot, type: "result", requestId: action.requestId, data: { status: "exported" } }));
  await act(async () => rejectCancel(new Error("Cancel send failed")));
  expect(container.textContent).not.toContain("Cancel send failed");
  const cancels = host.send.mock.calls.filter(([, m]) => m.type === "action" && m.data.action === "cancel");
  expect(cancels).toHaveLength(2);
});

it("late rejection from a superseded action does not clobber its successor", async () => {
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  let rejectFirst!: (e: Error) => void;
  host.send.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectFirst = reject; }));
  await act(async () => button("Apply").click());
  const first = host.send.mock.calls.at(-1)![1] as DialogMessage;
  await act(async () => host.receive!({ ...snapshot, type: "result", requestId: first.requestId, data: { status: "error", error: "Apply failed" } }));
  expect(button("Apply").disabled).toBe(false);
  await act(async () => button("Apply").click());
  expect(button("Apply").disabled).toBe(true);
  await act(async () => rejectFirst(new Error("late failure")));
  // Second action still owns busy/error; its receipt still lands.
  expect(button("Apply").disabled).toBe(true);
  expect(container.textContent).not.toContain("late failure");
  const second = host.send.mock.calls.at(-1)![1] as DialogMessage;
  await act(async () => host.receive!({ ...snapshot, type: "result", requestId: second.requestId, data: { status: "error", error: "Second failed" } }));
  expect(container.textContent).toContain("Second failed");
  expect(button("Apply").disabled).toBe(false);
});

it("lost-reply rejection after an applied receipt does not unlock or error the form", async () => {
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  let rejectSend!: (e: Error) => void;
  host.send.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectSend = reject; }));
  await act(async () => button("Apply").click());
  const action = host.send.mock.calls.at(-1)![1] as DialogMessage;
  await act(async () => host.receive!({ ...snapshot, type: "result", requestId: action.requestId, data: { status: "applied" } }));
  expect(button("Apply").disabled).toBe(true);
  await act(async () => rejectSend(new Error("reply lost")));
  // Applied receipt settled it; the form stays locked pending destruction.
  expect(button("Apply").disabled).toBe(true);
  expect(container.textContent).not.toContain("reply lost");
});

it("lost-reply rejection after a progress receipt keeps the action pending", async () => {
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  let rejectSend!: (e: Error) => void;
  host.send.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectSend = reject; }));
  await act(async () => button("Apply").click());
  const action = host.send.mock.calls.at(-1)![1] as DialogMessage;
  await act(async () => host.receive!({ ...snapshot, type: "result", requestId: action.requestId, data: { status: "progress", notice: "Working" } }));
  await act(async () => rejectSend(new Error("reply lost")));
  expect(button("Apply").disabled).toBe(true);
  expect(container.textContent).not.toContain("reply lost");
  // The terminal receipt still lands and releases the form.
  await act(async () => host.receive!({ ...snapshot, type: "result", requestId: action.requestId, data: { status: "error", error: "Apply failed" } }));
  expect(container.textContent).toContain("Apply failed");
  expect(button("Apply").disabled).toBe(false);
});

it("acknowledged cancel and interrupted action both survive lost-reply rejections", async () => {
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  let rejectApply!: (e: Error) => void;
  host.send.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectApply = reject; }));
  await act(async () => button("Apply").click());
  const apply = host.send.mock.calls.at(-1)![1] as DialogMessage;
  let rejectCancel!: (e: Error) => void;
  host.send.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectCancel = reject; }));
  await act(async () => button("Cancel").click());
  const cancel = host.send.mock.calls.at(-1)![1] as DialogMessage;
  // Owner accepts the cancel, then the interrupted Apply receipt queues.
  await act(async () => host.receive!({ ...snapshot, type: "result", requestId: cancel.requestId, data: { status: "accepted" } }));
  await act(async () => host.receive!({ ...snapshot, type: "result", requestId: apply.requestId, data: { status: "applied" } }));
  await act(async () => rejectCancel(new Error("cancel reply lost")));
  await act(async () => rejectApply(new Error("apply reply lost")));
  expect(button("Apply").disabled).toBe(true);
  expect(container.textContent).not.toContain("reply lost");
});

it("queued receipt after a lost-reply rejection keeps busy when the cancel then fails", async () => {
  const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text)!;
  let rejectApply!: (e: Error) => void;
  host.send.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectApply = reject; }));
  await act(async () => button("Apply").click());
  const apply = host.send.mock.calls.at(-1)![1] as DialogMessage;
  let rejectCancel!: (e: Error) => void;
  host.send.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectCancel = reject; }));
  await act(async () => button("Cancel").click());
  // Apply send rejects first (lost reply), then its accepted receipt queues.
  await act(async () => rejectApply(new Error("apply reply lost")));
  await act(async () => host.receive!({ ...snapshot, type: "result", requestId: apply.requestId, data: { status: "accepted" } }));
  await act(async () => rejectCancel(new Error("Cancel failed")));
  // Replay proves Apply is in flight host-side: form stays locked.
  expect(button("Apply").disabled).toBe(true);
  expect(container.textContent).not.toContain("apply reply lost");
  await act(async () => host.receive!({ ...snapshot, type: "result", requestId: apply.requestId, data: { status: "error", error: "Apply failed" } }));
  expect(container.textContent).toContain("Apply failed");
  expect(button("Apply").disabled).toBe(false);
});
