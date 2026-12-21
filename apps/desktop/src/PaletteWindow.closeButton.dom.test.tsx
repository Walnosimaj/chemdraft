// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import { PaletteWindow } from "./PaletteWindow";

const native = vi.hoisted(() => ({
  close: vi.fn(async (_toolsetId: string) => {}),
  drag: vi.fn(async (_x: number, _y: number) => {})
}));
vi.mock("./window-manager", async importOriginal => ({
  ...await importOriginal<typeof import("./window-manager")>(),
  closeToolsetWindow: native.close,
  startPaletteWindowDrag: native.drag,
  setPaletteCommandHitBoxes: vi.fn(async () => {}),
  setCurrentWindowLogicalSize: vi.fn(async () => {}),
  setCurrentWindowLogicalPosition: vi.fn(async () => {})
}));
vi.mock("./plugins/pluginPanelInputFocus", async importOriginal => ({
  ...await importOriginal<typeof import("./plugins/pluginPanelInputFocus")>(),
  installPaletteInputFocus: () => () => {}
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement, root: Root | undefined;
beforeEach(() => {
  vi.clearAllMocks();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  container.remove();
  vi.restoreAllMocks();
});

async function renderPalette(platform: ShortcutPlatform, toolsetId = "core.main", resizable = false) {
  await act(async () => root!.render(createElement(PaletteWindow, { toolsetId, platform, resizable })));
  const title = container.querySelector<HTMLElement>(".palette-title")!;
  const button = title.querySelector<HTMLButtonElement>("button.palette-close-button")!;
  expect(button).not.toBeNull();
  return { title, button };
}

/** A click as the browser sends it: `detail` counts presses for a pointer click, 0 for Enter/Space. */
function clickWithDetail(target: Element, detail: number, timeStamp?: number) {
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, detail });
  if (timeStamp !== undefined) Object.defineProperty(event, "timeStamp", { value: timeStamp });
  target.dispatchEvent(event);
}

function press(
  target: Element,
  type: "pointerdown" | "mousedown" | "pointerup" | "mouseup" | "pointercancel",
  timeStamp?: number
) {
  // jsdom has no PointerEvent constructor; React dispatches on the event type, so a MouseEvent works
  // once it carries the pointer fields the handlers read.
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 });
  if (type.startsWith("pointer")) {
    Object.defineProperties(event, { pointerId: { value: 1 }, isPrimary: { value: true } });
  }
  if (timeStamp !== undefined) Object.defineProperty(event, "timeStamp", { value: timeStamp });
  target.dispatchEvent(event);
}

describe("floating palette close control", () => {
  it("on Windows is a labelled × at the top right that closes once on click without starting a drag", async () => {
    const { title, button } = await renderPalette("windows");

    expect(title.dataset.platform).toBe("windows");
    expect(button.classList.contains("palette-close-button--end")).toBe(true);
    expect(button.getAttribute("aria-label")).toBe("Close Main");
    expect(button.title).toBe("Close");
    expect(button.textContent).toBe("×");

    // A full press-and-release: the press must neither close nor start a window drag.
    await act(async () => {
      press(button, "pointerdown");
      press(button, "mousedown");
    });
    expect(native.drag).not.toHaveBeenCalled();
    expect(native.close).not.toHaveBeenCalled();

    await act(async () => {
      press(button, "pointerup");
      press(button, "mouseup");
      button.click();
    });
    expect(native.close).toHaveBeenCalledTimes(1);
    expect(native.close).toHaveBeenCalledWith("core.main");
    expect(native.drag).not.toHaveBeenCalled();
  });

  it("on macOS keeps the left stoplight dot with its existing label and close path", async () => {
    const { title, button } = await renderPalette("macos");

    expect(title.dataset.platform).toBe("macos");
    expect(button.className).toBe("palette-close-button");
    expect(button.getAttribute("aria-label")).toBe("Hide Main Toolbar");
    expect(button.title).toBe("Hide Main Toolbar");
    expect(button.textContent).toBe("");

    await act(async () => press(button, "mousedown"));
    expect(native.drag).not.toHaveBeenCalled();
    expect(native.close).not.toHaveBeenCalled();

    await act(async () => button.click());
    expect(native.close).toHaveBeenCalledTimes(1);
    expect(native.close).toHaveBeenCalledWith("core.main");
    expect(native.drag).not.toHaveBeenCalled();
  });

  it.each(["windows", "macos"] as const)("still starts a drag from the title label on %s", async (platform) => {
    const { title } = await renderPalette(platform);

    await act(async () => press(title.querySelector(".palette-title-label")!, "mousedown"));
    expect(native.drag).toHaveBeenCalledTimes(1);
    expect(native.close).not.toHaveBeenCalled();
  });

  // macOS 27 takes a press in a 12x12 pt square at a resizable borderless window's top-left corner
  // (and a 3 pt band along each edge) for native resizing, so the dot moves clear of it there.
  it.each(["core.drawnStructureSettings", "core.molecularInspector"])(
    "on macOS moves the %s dot out of the resize corner and still closes on one click",
    async (toolsetId) => {
      const { button } = await renderPalette("macos", toolsetId, true);

      expect(button.dataset.resizeCornerInset).toBe("macos");
      expect(button.className).toBe("palette-close-button");

      // The real press: the dot closes on pointerdown, and the click ending it closes nothing more.
      await act(async () => {
        press(button, "pointerdown");
        press(button, "mousedown");
      });
      expect(native.close).toHaveBeenCalledTimes(1);
      expect(native.close).toHaveBeenCalledWith(toolsetId);
      await act(async () => {
        press(button, "pointerup");
        press(button, "mouseup");
        clickWithDetail(button, 1);
      });
      expect(native.close).toHaveBeenCalledTimes(1);
      expect(native.drag).not.toHaveBeenCalled();

      // A second press closes once again.
      await act(async () => {
        press(button, "pointerdown");
        press(button, "mousedown");
        press(button, "pointerup");
        press(button, "mouseup");
        clickWithDetail(button, 1);
      });
      expect(native.close).toHaveBeenCalledTimes(2);
      expect(native.drag).not.toHaveBeenCalled();
    }
  );

  // A press whose click never came (pointercancel, or the window hid before the release) must not
  // swallow a later, real click: only a click within 1000 ms of the press on the same dot is its own.
  it.each([
    ["core.main", false],
    ["core.molecularInspector", true]
  ] as const)("on macOS a stale %s press cannot swallow a later real click", async (toolsetId, resizable) => {
    const { button } = await renderPalette("macos", toolsetId, resizable);

    // Press, then the pointer is cancelled: the press closed once, and no click followed.
    await act(async () => {
      press(button, "pointerdown", 10_000);
      press(button, "pointercancel", 10_050);
    });
    expect(native.close).toHaveBeenCalledTimes(1);

    // A real click (detail 1) more than 1000 ms later, with no press of its own, closes.
    await act(async () => clickWithDetail(button, 1, 11_500));
    expect(native.close).toHaveBeenCalledTimes(2);

    // The record was cleared by that click: another real click with no press closes too.
    await act(async () => clickWithDetail(button, 1, 11_600));
    expect(native.close).toHaveBeenCalledTimes(3);

    // Press then click within the limit: one close, from the press.
    await act(async () => {
      press(button, "pointerdown", 20_000);
      press(button, "pointerup", 20_080);
      clickWithDetail(button, 1, 20_090);
    });
    expect(native.close).toHaveBeenCalledTimes(4);

    // Exactly at the boundary the click still belongs to its press; just past it, it is new.
    await act(async () => {
      press(button, "pointerdown", 30_000);
      clickWithDetail(button, 1, 31_000);
    });
    expect(native.close).toHaveBeenCalledTimes(5);
    await act(async () => {
      press(button, "pointerdown", 40_000);
      clickWithDetail(button, 1, 41_001);
    });
    expect(native.close).toHaveBeenCalledTimes(7);

    // Keyboard activation right after a press still closes.
    await act(async () => {
      press(button, "pointerdown", 50_000);
      clickWithDetail(button, 0, 50_010);
    });
    expect(native.close).toHaveBeenCalledTimes(9);
    expect(native.drag).not.toHaveBeenCalled();
  });

  it.each([
    ["macos", "core.main", false],
    ["macos", "core.molecularInspector", true],
    ["linux", "core.drawnStructureSettings", true],
    ["windows", "core.main", false]
  ] as const)("on %s closes %s once per keyboard activation", async (platform, toolsetId, resizable) => {
    const { button } = await renderPalette(platform, toolsetId, resizable);

    // Enter or Space on a focused button is a click with detail 0 and no pointer press.
    await act(async () => clickWithDetail(button, 0));
    expect(native.close).toHaveBeenCalledTimes(1);
    expect(native.close).toHaveBeenCalledWith(toolsetId);
    await act(async () => clickWithDetail(button, 0));
    expect(native.close).toHaveBeenCalledTimes(2);

    // Keyboard activation still closes after a press whose click never came (the window hid).
    if (platform !== "windows") {
      await act(async () => press(button, "pointerdown"));
      expect(native.close).toHaveBeenCalledTimes(3);
      await act(async () => clickWithDetail(button, 0));
      expect(native.close).toHaveBeenCalledTimes(4);
    }
    expect(native.drag).not.toHaveBeenCalled();
  });

  it("on Windows closes the × once for the full press and click", async () => {
    const { button } = await renderPalette("windows", "core.molecularInspector", true);
    await act(async () => {
      press(button, "pointerdown");
      press(button, "mousedown");
      press(button, "pointerup");
      press(button, "mouseup");
      clickWithDetail(button, 1);
    });
    expect(native.close).toHaveBeenCalledTimes(1);
    expect(native.drag).not.toHaveBeenCalled();
  });

  it("keeps the corner dot on macOS fixed toolbars and on Linux, and the × on Windows", async () => {
    expect((await renderPalette("macos", "core.main")).button.dataset.resizeCornerInset).toBeUndefined();
    for (const platform of ["linux", "windows"] as const) {
      const { button } = await renderPalette(platform, "core.drawnStructureSettings", true);
      expect(button.dataset.resizeCornerInset).toBeUndefined();
      expect(button.classList.contains("palette-close-button--end")).toBe(platform === "windows");
    }
  });

  it("places the macOS resizable-window dot 20 px below the corner and outside the 3 pt edge band", () => {
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "App.css"), "utf8");
    const rule = (selector: string) => {
      const start = css.indexOf(`${selector} {`);
      expect(start, selector).toBeGreaterThanOrEqual(0);
      return css.slice(start, css.indexOf("}", start));
    };
    const px = (block: string, property: string) => Number(block.match(new RegExp(`\\n\\s*${property}: (\\d+)px;`))?.[1]);

    const palette = rule('.palette-window-shell > .palette-title .palette-close-button[data-resize-corner-inset="macos"]');
    expect(px(palette, "top")).toBeGreaterThanOrEqual(20);
    expect(px(palette, "left")).toBeGreaterThanOrEqual(3);
    // 10 px dot inside the 14 px grip rail (13 px + its 1 px divider).
    expect(px(palette, "left") + 10).toBeLessThanOrEqual(13);
    const grip = rule('.palette-window-shell > .palette-title:has(> .palette-close-button[data-resize-corner-inset="macos"])::after');
    expect(px(grip, "top")).toBeGreaterThanOrEqual(px(palette, "top") + 10);

    // Panel windows (marked on macOS by lib.rs): the dot moves right along the 28 px title strip.
    const panelTitle = rule(':root[data-resize-corner-inset="macos"] .plugin-panel-window-title');
    const panelDot = rule(':root[data-resize-corner-inset="macos"] .plugin-panel-window-title > .palette-close-button');
    expect(px(panelDot, "left")).toBeGreaterThanOrEqual(20);
    expect(px(panelTitle, "padding-left")).toBeGreaterThanOrEqual(px(panelDot, "left") + 10);

    // The unmarked rules (fixed toolbars, Windows, Linux) keep their corner placement.
    const base = rule(".palette-window-shell > .palette-title .palette-close-button");
    expect(px(base, "top")).toBe(3);
    expect(px(base, "left")).toBe(1);
  });
});
