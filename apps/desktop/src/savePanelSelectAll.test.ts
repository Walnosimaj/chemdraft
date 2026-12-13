// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import { performFocusedFieldSelectAll, performTextFieldHistory, resolveEditHistoryRoute } from "./editHistoryRouting";
import { isNativeFilePanelPending } from "./fileDialogGuard";
import { saveInExportDirectory } from "./exportDirectory";
import { pickNativeExportTarget, pickNativeOpenPaths, pickNativeSavePath } from "./documentWindow/files/nativeFiles";

type Panel = { resolve(path: string | null): void; reject(error: Error): void };
const panels = vi.hoisted(() => ({ pending: [] as Panel[] }));

// The native panel is a promise the test settles: it stays pending while the "panel" is open. Like the
// real module, every panel runs inside the window's one-dialog guard, which is what marks it pending.
vi.mock("./nativeFileDialog", async () => {
  const { withOneFileDialog } = await import("./fileDialogGuard");
  const panel = <T>() => new Promise<T>((resolve, reject) => {
    panels.pending.push({ resolve: resolve as (path: string | null) => void, reject });
  });
  return {
    save: () => withOneFileDialog(() => panel<string | null>(), null),
    open: () => withOneFileDialog(() => panel<string | null>(), null)
  };
});
vi.mock("@tauri-apps/api/path", () => ({
  documentDir: async () => "/docs",
  join: async (...paths: string[]) => paths.join("/"),
  dirname: async (path: string) => path.slice(0, path.lastIndexOf("/"))
}));
vi.mock("@tauri-apps/plugin-fs", () => ({ stat: async () => ({ isDirectory: true }) }));

/** What MainWindow's command dispatcher does with Edit ▸ Select All (`invokeUnmeasured`): a handled
 * edit stops there, anything else selects every object on the canvas. */
function dispatchSelectAll(platform: ShortcutPlatform, selectAllOnCanvas: () => void): void {
  if (performFocusedFieldSelectAll(document, platform)) return;
  selectAllOnCanvas();
}

async function settle(): Promise<void> {
  for (let turn = 0; turn < 10; turn += 1) await new Promise(resolve => setTimeout(resolve, 0));
}

afterEach(async () => {
  for (const panel of panels.pending.splice(0)) panel.resolve(null);
  await settle();
});

describe("Edit menu commands while a native file panel is open", () => {
  it("macOS: Select All leaves the drawing's selection alone while a Save panel is pending, and selects all again once it closes", async () => {
    const selectAllOnCanvas = vi.fn();
    const saving = pickNativeSavePath("/tmp/drawing.chemdraft", undefined, undefined, "macos");
    await settle();
    expect(isNativeFilePanelPending()).toBe(true);

    dispatchSelectAll("macos", selectAllOnCanvas);
    expect(selectAllOnCanvas).not.toHaveBeenCalled();

    panels.pending.shift()!.resolve(null);
    await expect(saving).resolves.toBeUndefined();
    expect(isNativeFilePanelPending()).toBe(false);

    dispatchSelectAll("macos", selectAllOnCanvas);
    expect(selectAllOnCanvas).toHaveBeenCalledTimes(1);
  });

  it("macOS: Export and Open panels hold Select All back the same way", async () => {
    for (const start of [
      () => pickNativeExportTarget("/tmp/drawing.chemdraft", "PNG", ["png"], undefined, "macos"),
      () => pickNativeOpenPaths()
    ]) {
      const selectAllOnCanvas = vi.fn();
      const picking = start();
      await settle();
      dispatchSelectAll("macos", selectAllOnCanvas);
      expect(selectAllOnCanvas).not.toHaveBeenCalled();
      panels.pending.shift()!.resolve(null);
      await picking;
      dispatchSelectAll("macos", selectAllOnCanvas);
      expect(selectAllOnCanvas).toHaveBeenCalledTimes(1);
    }
  });

  it("macOS: a panel opened outside nativeFiles (the export-directory picker) holds Select All back too", async () => {
    const selectAllOnCanvas = vi.fn();
    const exporting = saveInExportDirectory("drawing.png", { title: "Export PNG" }, async () => undefined);
    await settle();
    expect(isNativeFilePanelPending()).toBe(true);

    dispatchSelectAll("macos", selectAllOnCanvas);
    expect(selectAllOnCanvas).not.toHaveBeenCalled();

    panels.pending.shift()!.resolve(null);
    await expect(exporting).resolves.toBe("cancelled");
    expect(isNativeFilePanelPending()).toBe(false);
    dispatchSelectAll("macos", selectAllOnCanvas);
    expect(selectAllOnCanvas).toHaveBeenCalledTimes(1);
  });

  it("macOS: the panel is released when it fails, so a failed save cannot leave Select All dead", async () => {
    const saving = pickNativeSavePath("/tmp/drawing.chemdraft", undefined, undefined, "macos");
    await settle();
    panels.pending.shift()!.reject(new Error("panel failed"));
    await expect(saving).rejects.toThrow("panel failed");
    const selectAllOnCanvas = vi.fn();
    dispatchSelectAll("macos", selectAllOnCanvas);
    expect(selectAllOnCanvas).toHaveBeenCalledTimes(1);
  });

  it("macOS: Undo and Redo do not move the drawing's history while a panel is pending", async () => {
    const saving = pickNativeSavePath("/tmp/drawing.chemdraft", undefined, undefined, "macos");
    await settle();
    const state = { activeElement: document.body, canUndo: true, canRedo: true };
    expect(resolveEditHistoryRoute("undo", state, { platform: "macos" })).toBe("text");
    expect(resolveEditHistoryRoute("redo", state, { platform: "macos" })).toBe("text");
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", { configurable: true, value: execCommand });
    expect(performTextFieldHistory("undo", document, "macos")).toBe(false);
    expect(execCommand).not.toHaveBeenCalled();

    panels.pending.shift()!.resolve(null);
    await saving;
    expect(resolveEditHistoryRoute("undo", state, { platform: "macos" })).toBe("document");
    expect(resolveEditHistoryRoute("redo", state, { platform: "macos" })).toBe("document");
    performTextFieldHistory("undo", document, "macos");
    expect(execCommand).toHaveBeenCalledWith("undo");
    Reflect.deleteProperty(document, "execCommand");
  });

  it("Windows is unchanged: a pending panel does not hold Select All, Undo or Redo back", async () => {
    const selectAllOnCanvas = vi.fn();
    const saving = pickNativeSavePath("/tmp/drawing.chemdraft", undefined, undefined, "windows");
    await settle();
    expect(isNativeFilePanelPending()).toBe(true);

    dispatchSelectAll("windows", selectAllOnCanvas);
    expect(selectAllOnCanvas).toHaveBeenCalledTimes(1);
    const state = { activeElement: document.body, canUndo: true, canRedo: true };
    expect(resolveEditHistoryRoute("undo", state, { platform: "windows" })).toBe("document");
    expect(resolveEditHistoryRoute("redo", state, { platform: "windows" })).toBe("document");

    panels.pending.shift()!.resolve(null);
    await saving;
  });

  it("a focused text field keeps its own Select All with no panel open", () => {
    const input = document.createElement("input");
    input.value = "label";
    document.body.append(input);
    input.focus();
    const selectAllOnCanvas = vi.fn();
    dispatchSelectAll("macos", selectAllOnCanvas);
    expect(selectAllOnCanvas).not.toHaveBeenCalled();
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(5);
    input.remove();
  });
});
