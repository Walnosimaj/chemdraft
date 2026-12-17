// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MainWindow } from "./MainWindow";
import { saveKeybindingSettings } from "./keybindingSettings";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

/** The declarations of one rule in App.css, by its exact selector. */
function cssRule(selector: string): string {
  const css = readFileSync("apps/desktop/src/App.css", "utf8");
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
  if (!match) {
    throw new Error(`No rule for ${selector} in App.css`);
  }
  return match[1].replace(/\s+/g, " ");
}

// The status and the build stamp share one row along the bottom of the workspace. Positioned apart
// (the status left with a fixed max-width, the stamp right), a long status or a branch build's long
// stamp ran one into the other and over the warnings count. In one flex row nothing overlaps: the
// stamp gives way first (truncating to a floor that keeps the build and the start of the worktree
// label), then the status (wrapping, up to three lines); the warnings count never shrinks. A stamp
// that kept its full width ran over the count, and past the row's end, in a 900 px window at 125%
// and 150% display scale.
// Layout itself is checked in a browser (see the PR); jsdom has none, so this pins the structure and
// the CSS that layout depends on.
describe("status row", () => {
  let container: HTMLDivElement;
  let root: Root;
  let originalResizeObserver: typeof ResizeObserver | undefined;

  beforeEach(async () => {
    saveKeybindingSettings({ scheme: "chemdraw" });
    originalResizeObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = TestResizeObserver as unknown as typeof ResizeObserver;
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root.render(createElement(MainWindow, {
        initialActiveToolCommandId: "tool.bond",
        initialCrosshairsVisible: false,
        initialPaletteMode: "hidden",
        initialRulersVisible: false,
        nativePalette: false
      }));
    });
    const cdxml = readFileSync("packages/fixtures/cdxml/ten-metals.cdxml", "utf8");
    await act(async () => {
      window.location.hash = `#${new URLSearchParams({ openDocumentText: cdxml, displayName: "ten-metals.cdxml" }).toString()}`;
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    window.history.replaceState(null, "", "/");
    delete window.__CHEMDRAFT_AGENT__;
    if (originalResizeObserver) {
      globalThis.ResizeObserver = originalResizeObserver;
    } else {
      Reflect.deleteProperty(globalThis, "ResizeObserver");
    }
  });

  it("holds the status, the warnings count and the build stamp in one row, the stamp last", () => {
    const row = container.querySelector<HTMLElement>("[data-status-row]");
    expect(row).not.toBeNull();
    const status = row!.querySelector("[data-status-message]");
    const warnings = row!.querySelector("[data-open-warnings-button]");
    const stamp = row!.querySelector("[data-build-stamp]");
    expect(status?.getAttribute("role")).toBe("status");
    expect(warnings?.textContent).toBe("11 warnings");
    expect(stamp?.textContent).toMatch(/^Build /);
    // Truncated, the stamp still carries all of itself in its tooltip.
    expect(stamp?.getAttribute("title")).toBe(stamp?.textContent);
    expect(row!.lastElementChild).toBe(stamp);
    // One of each: no second, separately positioned stamp or status.
    expect(container.querySelectorAll("[data-build-stamp]")).toHaveLength(1);
    expect(container.querySelectorAll("[data-status-message]")).toHaveLength(1);
  });

  it("lets the stamp give way first, then the status, while the warnings count keeps its width", () => {
    expect(cssRule(".status-row")).toMatch(/display: flex;/);
    expect(cssRule(".status-row")).toMatch(/left: 8px;.*right: 8px;/);
    expect(cssRule(".status-row-main")).toMatch(/flex: 1 1 auto;/);
    expect(cssRule(".status-row-main")).toMatch(/min-width: 0;/);
    expect(cssRule(".status-message,\n.status-modifier-hint")).toMatch(/min-width: 0;.*text-overflow: ellipsis;.*white-space: nowrap;/);
    // The status itself then wraps, up to three lines (MainWindow.statusRow.dom.test.tsx).
    expect(cssRule(".status-message")).toMatch(/-webkit-line-clamp: 3;.*white-space: normal;/);
    // The stamp's shrink factor dwarfs the left part's (1), so it truncates first, down to its floor.
    expect(cssRule(".build-stamp")).toMatch(/flex: 0 1000 auto;/);
    expect(cssRule(".build-stamp")).toContain("min-width: min(260px, 45%);");
    expect(cssRule(".build-stamp")).toMatch(/overflow: hidden;.*text-overflow: ellipsis;.*white-space: nowrap;/);
    expect(cssRule(".open-warnings-button")).toMatch(/flex: 0 0 auto;/);
  });

  it("places the count first and at the bottom independently of status and hint changes", () => {
    const main = container.querySelector<HTMLElement>(".status-row-main")!;
    const button = main.querySelector<HTMLElement>(".open-warnings-button")!;
    expect(button.parentElement).toBe(main);
    expect(main.querySelector(".status-message")?.parentElement).toBe(main);
    expect(cssRule(".status-row-main")).toMatch(/display: flex;/);
    expect(cssRule(".status-row-main")).not.toMatch(/(^|[ ;])(flex-direction|justify-content):/);
    const count = cssRule(".open-warnings-button");
    expect(count).toMatch(/order: -1;/);
    expect(count).toMatch(/align-self: flex-end;/);
    expect(count).toMatch(/flex: 0 0 auto;/);
    expect(count).not.toMatch(/(^|[ ;])(position|margin|transform|translate|left|right|top|bottom):/);
    // No other selector can reposition the count in response to a sibling or pointer state.
    const css = readFileSync("apps/desktop/src/App.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const selectors = [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)]
      .map(match => match[1].trim())
      .filter(selector => selector.includes(".open-warnings-button"));
    expect(selectors).toEqual([".open-warnings-button", ".open-warnings-button:focus-visible"]);
    expect(cssRule(".open-warnings-button:focus-visible")).not.toMatch(/(^|[ ;])(order|align-self|flex|position|margin|transform|translate|left|right|top|bottom):/);
  });

  // The web build's open warnings list sits at bottom: 28px over the row. A status wrapped up under
  // it lost its start. While it is open the
  // status keeps to one line (App.css); that rule finds the list as a child of the workspace, which
  // is the status row's own parent, under the app shell.
  it("keeps the status to one line while the warnings list is open, nothing under the list", async () => {
    const button = container.querySelector<HTMLButtonElement>("[data-open-warnings-button]")!;
    await act(async () => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
    });
    const list = container.querySelector<HTMLElement>("[data-open-warnings-list]");
    expect(list).not.toBeNull();
    expect(list!.matches(".app-shell > .workspace > .open-warnings-list")).toBe(true);
    const row = container.querySelector<HTMLElement>("[data-status-row]")!;
    expect(row.matches(".app-shell > .workspace > .status-row")).toBe(true);
    expect(row.parentElement).toBe(list!.parentElement);
    const oneLine = cssRule(".app-shell:has(> .recognition-progress, > .workspace > .open-warnings-list, "
      + "> .workspace > .patch-review-tray, > .workspace > .analyzer-notice) .status-message");
    expect(oneLine).toMatch(/display: block;.*-webkit-line-clamp: none;.*white-space: nowrap;/);
    // No width cap on the status: it wraps, when it may, only at the row's own width.
    expect(cssRule(".status-message")).not.toMatch(/(^|[ ;])max-width:/);
  });

  it("lets clicks through the row to the canvas, except on the warnings count and the stamp", () => {
    // The row spans the bottom of the workspace above the canvas; only the count (a button) and the
    // stamp (for its tooltip) take the pointer.
    expect(cssRule(".status-row")).toMatch(/pointer-events: none;/);
    expect(cssRule(".open-warnings-button")).toMatch(/pointer-events: auto;/);
    expect(cssRule(".build-stamp")).toMatch(/pointer-events: auto;/);
  });
});
