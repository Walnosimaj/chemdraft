// @vitest-environment jsdom
// 1.2.5: the status row cut every status to one line with an ellipsis, and some plugin refusals are
// shown nowhere else (Mark Connection Points; Crystal Builder's allene stereo refusal), so their end
// could not be read, even in a wide window. A long status now wraps and shows in full up to three
// lines, then ends in an ellipsis; the title tooltip keeps the full text. jsdom has no layout, so this
// pins the rules in App.css that the wrap depends on, and that the DOM carries the whole refusal.
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MainWindow } from "./MainWindow";
import type { DesktopPluginRuntime } from "./plugins/createPluginRuntime";
import { MemoryStorage } from "./testSupport/memoryStorage";
import { DOM_COMMAND_EVENT } from "./window-manager";

const captured = vi.hoisted(() => ({ runtime: undefined as DesktopPluginRuntime | undefined }));
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@scena/react-ruler", () => ({ default: () => <canvas /> }));
vi.mock("./plugins/createPluginRuntime", async original => {
  const actual = await original<typeof import("./plugins/createPluginRuntime")>();
  return { ...actual, createPluginRuntime: (options: import("./plugins/createPluginRuntime").DesktopPluginRuntimeOptions) => {
    captured.runtime = actual.createPluginRuntime(options);
    return captured.runtime;
  } };
});

class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }

const css = readFileSync("apps/desktop/src/App.css", "utf8");

/** The declarations of one rule in App.css, by its exact selector, whitespace collapsed. */
function cssRule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
  if (!match) throw new Error(`No rule for ${selector} in App.css`);
  return match[1]!.replace(/\s+/g, " ");
}

/** Where a rule starts in App.css: a later rule of equal specificity wins the cascade. */
function ruleIndex(selector: string): number {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return css.search(new RegExp(`(?:^|\\n)${escaped}\\s*\\{`));
}

/** The rule that keeps the status to one line while a panel sits over the row's upper lines. */
const PANEL_OPEN_STATUS = ".app-shell:has(> .recognition-progress, > .workspace > .open-warnings-list, "
  + "> .workspace > .patch-review-tray, > .workspace > .analyzer-notice) .status-message";

const LONG_REFUSAL = "Cannot build the crystal: the allene's axial stereo is drawn with wedges on both ends, "
  + "which leaves its configuration undefined. Redraw the wedges on one end only, or clear them with "
  + "Clean Up Stereo, then run Crystal Builder again; the structure has not been changed.";

describe("a long status in the status row", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root.render(<MainWindow initialPaletteMode="hidden"
      initialRulersVisible={false} nativePalette={false} />));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    captured.runtime = undefined;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("wraps up to three lines, then clamps with an ellipsis", () => {
    const status = cssRule(".status-message");
    expect(status).toContain("white-space: normal;");
    expect(status).toContain("display: -webkit-box;");
    expect(status).toContain("-webkit-box-orient: vertical;");
    expect(status).toContain("-webkit-line-clamp: 3;");
    // A long word (a path, an identifier) breaks rather than running past the chip.
    expect(status).toContain("overflow-wrap: anywhere;");
    // It wraps only at the row's own width: a cap of its own (100ch once) wrapped a medium status
    // needlessly in a wide window, and the 3D workspace status always to two lines.
    expect(status).not.toMatch(/(^|[ ;])max-width:/);
    expect(css).not.toMatch(/100ch/);
    // The wrap overrides the nowrap the status shares with the modifier hint: same specificity, so it
    // has to come later in the file.
    expect(ruleIndex(".status-message")).toBeGreaterThan(ruleIndex(".status-message,\n.status-modifier-hint"));
    expect(status).not.toMatch(/(^|[ ;])(height|max-height|min-height):/);
  });

  it("keeps a short status the same one-line chip, and the modifier hint on one line", () => {
    const shared = cssRule(".status-message,\n.status-modifier-hint");
    expect(shared).toMatch(/flex: 0 1 auto;.*min-width: 0;.*overflow: hidden;.*text-overflow: ellipsis;.*white-space: nowrap;/);
    expect(shared).toMatch(/padding: 1px 6px;.*border-radius: 4px;.*background: var\(--cd-bg-panel\);/);
    // The hint's own rule (color only) leaves it on one line.
    const hintOnly = css.match(/(?<!,)\n\.status-modifier-hint\s*\{[^}]*\}/g);
    expect(hintOnly).toHaveLength(1);
    expect(hintOnly![0]).not.toMatch(/white-space:/);
    // No line-height or font change on the status: a one-line status is the height it was.
    expect(cssRule(".status-message")).not.toMatch(/(^|[ ;])(line-height|font(-size)?|padding):/);
    // The build stamp still gives way first and stays on one line.
    expect(cssRule(".build-stamp")).toMatch(/flex: 0 1000 auto;.*white-space: nowrap;/);
  });

  it("keeps a handoff status's separate lines, each on one line, all of them shown", () => {
    const handoff = cssRule(".status-message:has(> .status-message-line)");
    expect(handoff).toContain("display: block;");
    expect(handoff).toContain("-webkit-line-clamp: none;");
    expect(handoff).not.toMatch(/(^|[ ;])max-width:/);
    expect(handoff).toContain("white-space: nowrap;");
    expect(cssRule(".status-message-line")).toMatch(/display: block;.*overflow: hidden;.*text-overflow: ellipsis;/);
  });

  // The web build's open warnings list, the proposals tray (and the pending-proposals badge, same class), an
  // analyzer's refusal notice and the recognition progress card sit at bottom: 28px, drawn over the
  // row. A status wrapped up under one of them lost its start; the build stamp went under the progress card.
  it.each([
    ["the open warnings list", "> .workspace > .open-warnings-list"],
    ["the plugin proposals tray or badge", "> .workspace > .patch-review-tray"],
    ["an analyzer notice", "> .workspace > .analyzer-notice"],
    ["the recognition progress card", "> .recognition-progress"]
  ])("keeps the status to one line while %s is open", (_panel, relative) => {
    expect(PANEL_OPEN_STATUS).toContain(relative);
    const oneLine = cssRule(PANEL_OPEN_STATUS);
    expect(oneLine).toContain("display: block;");
    expect(oneLine).toContain("-webkit-line-clamp: none;");
    expect(oneLine).toContain("white-space: nowrap;");
    expect(oneLine).not.toMatch(/(^|[ ;])(max-width|height|max-height|line-height|font(-size)?|padding):/);
    // More specific than the wrap, so it wins wherever it sits; the shared rule still truncates it.
    expect(ruleIndex(PANEL_OPEN_STATUS)).toBeGreaterThan(ruleIndex(".status-message"));
    expect(cssRule(".status-message,\n.status-modifier-hint")).toMatch(/overflow: hidden;.*text-overflow: ellipsis;/);
  });

  it("puts each bottom panel's own rule at the offset the one-line status leaves clear", () => {
    expect(cssRule(".open-warnings-list")).toContain("bottom: 28px;");
    expect(cssRule(".patch-review-tray")).toContain("bottom: 28px;");
    expect(cssRule(".analyzer-notice")).toContain("bottom: 28px;");
    expect(cssRule(".recognition-progress")).toContain("bottom: 28px;");
  });

  it("nests the status row where the one-line rule looks for it", () => {
    const status = container.querySelector<HTMLElement>("[data-status-message]")!;
    expect(status.closest(".app-shell > .workspace > .status-row")).not.toBeNull();
  });

  it("grows upward from the bottom of the workspace without moving the canvas", () => {
    const row = cssRule(".status-row");
    expect(row).toContain("position: absolute;");
    expect(row).toContain("bottom: 8px;");
    expect(row).not.toMatch(/(^|[ ;])(top|height|max-height):/);
  });

  it("carries the whole refusal in the status and its tooltip", async () => {
    const commandId = "plugin.statusRowTest.build";
    await act(async () => {
      captured.runtime!.registerPlugin({ id: "org.chemdraft.statusRowTest", name: "Status row test", version: "0.1.0",
        apiVersion: "^0.1.15", entry: "test.js", permissions: [],
        contributes: { commands: [{ id: commandId, title: "Build" }] }
      }, { commandHandlers: { [commandId]: async () => ({ ok: false, error: { message: LONG_REFUSAL } }) } });
    });
    await act(async () => {
      window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } }));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    const statuses = container.querySelectorAll<HTMLElement>("[data-status-message]");
    expect(statuses).toHaveLength(1);
    const status = statuses[0]!;
    expect(status.closest("[data-status-row]")).not.toBeNull();
    // Nothing is cut in script: the clamp is the stylesheet's alone.
    expect(status.textContent).toContain(LONG_REFUSAL);
    expect(status.textContent!.endsWith("…")).toBe(false);
    expect(status.className).toBe("status-message");
    expect(status.querySelector(".status-message-line")).toBeNull();
    // The tooltip keeps the full text for whatever the clamp hides.
    expect(status.getAttribute("title")).toBe(status.textContent);
  });
});
