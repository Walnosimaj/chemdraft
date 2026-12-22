// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CommandSpec } from "./commands";
import { TOOLBAR_FLYOUT_HOLD_MS, ToolPalette } from "./ToolPalette";
import type { ToolbarPaletteItemModel } from "./toolsets";
import { getToolsetItemGroups } from "./toolsets";
import { toolbarAsset } from "./toolbarAssets";

const bondCommand: CommandSpec = {
  id: "tool.bond",
  title: "Single Bond",
  icon: "bond",
  source: "core",
  shortcutLabel: "M"
};

function dispatchPointer(element: Element, type: string, relatedTarget?: EventTarget | null) {
  const event = new window.Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "relatedTarget", { value: relatedTarget ?? null });
  element.dispatchEvent(event);
}

function dispatchPointerButton(element: Element, type: string) {
  const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0 });
  Object.defineProperty(event, "pointerId", { value: 1 });
  element.dispatchEvent(event);
}

const schemaBondItem: ToolbarPaletteItemModel = {
  id: "tool.bond",
  kind: "button",
  label: "Single Bond",
  icon: "bond",
  primary: { type: "command", command: bondCommand },
  submenu: {
    type: "command-grid",
    id: "bond-tools",
    title: "Bond tools",
    columns: 2,
    items: [
      bondCommand,
      { id: "tool.wedgeBond", title: "Solid Wedge Bond", icon: "bond", source: "core", enabled: true }
    ]
  },
  tooltip: { title: "Single Bond", description: "Draw a bond.", shortcut: "M", shortcutLabel: "M" },
  layout: { colSpan: 1, rowSpan: 1 }
};

async function renderSchemaPalette(item: ToolbarPaletteItemModel, onInvoke = vi.fn()) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(createElement(ToolPalette, {
      groups: [],
      itemGroups: [[item]],
      gridLayout: { columns: 4, cellWidth: 24, cellHeight: 24, gap: 2, padding: 4 },
      onInvoke
    }));
  });
  const button = host.querySelector<HTMLButtonElement>(`[data-toolbar-item-id="${item.id}"] button`);
  if (!button) {
    throw new Error(`Expected toolbar button ${item.id}.`);
  }
  return { button, host, onInvoke, root };
}

describe("ToolPalette hover tooltips", () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it("shows icon tooltips after 500ms and clears them immediately on leave", async () => {
    vi.useFakeTimers();
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(createElement(ToolPalette, {
          groups: [[bondCommand]],
          onInvoke: () => undefined
        }));
      });

      const owner = host.querySelector('[data-command-tooltip-owner="tool.bond"]');
      if (!owner) throw new Error("Expected bond toolbar button shell.");

      await act(async () => {
        dispatchPointer(owner, "pointerover");
      });
      expect(owner.getAttribute("data-tooltip-visible")).toBeNull();

      await act(async () => {
        vi.advanceTimersByTime(499);
      });
      expect(owner.getAttribute("data-tooltip-visible")).toBeNull();

      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      expect(owner.getAttribute("data-tooltip-visible")).toBe("true");

      await act(async () => {
        dispatchPointer(owner, "pointerout", document.body);
      });
      expect(owner.getAttribute("data-tooltip-visible")).toBeNull();

      await act(async () => {
        dispatchPointer(owner, "pointerover");
        dispatchPointer(owner, "pointerout", document.body);
        vi.advanceTimersByTime(500);
      });
      expect(owner.getAttribute("data-tooltip-visible")).toBeNull();
    } finally {
      await act(async () => {
        root.unmount();
      });
    }
  });
});

describe("ToolPalette schema-backed items", () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it.each(["ArrowDown", "ArrowRight"])("navigates a mouse-opened flyout with %s and chooses once", async (arrow) => {
    vi.useFakeTimers();
    const item = {
      ...schemaBondItem,
      submenu: { ...schemaBondItem.submenu!, items: [bondCommand,
        { ...bondCommand, id: "disabled", enabled: false },
        { ...bondCommand, id: "third", title: "Third" }] }
    };
    const { button, host, root, onInvoke } = await renderSchemaPalette(item);
    try {
      await act(async () => {
        dispatchPointerButton(button, "pointerdown");
        vi.advanceTimersByTime(TOOLBAR_FLYOUT_HOLD_MS);
        dispatchPointerButton(button, "pointerup");
      });
      const choices = host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
      const key = async (value: string) => act(async () => {
        document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true }));
      });
      await key(arrow);
      expect(document.activeElement).toBe(choices[0]);
      await key(arrow);
      expect(document.activeElement).toBe(choices[2]);
      await key(arrow === "ArrowDown" ? "ArrowUp" : "ArrowLeft");
      expect(document.activeElement).toBe(choices[0]);
      await key(arrow);
      await key(arrow === "ArrowDown" ? "Enter" : " ");
      expect(onInvoke).toHaveBeenCalledExactlyOnceWith("third");
      expect(host.querySelector<HTMLElement>('[role="menu"]')?.hidden).toBe(true);
    } finally {
      await act(async () => root.unmount());
    }
  });

  it.each(["cyclopropane", "cyclobutane", "cyclopentane", "cyclohexane", "cycloheptane", "cyclooctane"])("opens the ring dropdown and invokes %s exactly once", async name => {
    vi.useFakeTimers();
    const ring = getToolsetItemGroups("core.main").flat().find(item => item.id === "tool.benzene")!;
    const { button, host, root, onInvoke } = await renderSchemaPalette(ring);
    try {
      await act(async () => {
        button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      });
      const menu = host.querySelector<HTMLElement>('[data-command-flyout-menu="ring-templates"]')!;
      expect(menu.getAttribute("role")).toBe("menu");
      expect(menu.querySelectorAll('[role="menuitem"]')).toHaveLength(9);
      const choice = menu.querySelector<HTMLButtonElement>(`[data-command-id="tool.${name}"]`)!;
      await act(async () => { choice.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
      expect(onInvoke).toHaveBeenCalledExactlyOnceWith(`tool.${name}`);
      expect(menu.hidden).toBe(true);
    } finally {
      await act(async () => root.unmount());
    }
  });

  it.each([
    ["tool.doubleBond", "tool.doubleBond", "Custom_Bond_Double"],
    ["tool.doubleBond", "tool.tripleBond", "Custom_Bond_Triple"],
    ["tool.doubleBond", "tool.doubleBond:either", undefined],
    ["tool.doubleBond", "tool.doubleBond:dashed", undefined]
  ] as const)("chooses %s → %s once and remembers its face and primary command", async (ownerId, id, asset) => {
    const item = getToolsetItemGroups("core.main").flat().find(entry => entry.id === ownerId)!;
    const { host, button, root, onInvoke } = await renderSchemaPalette(item);
    const render = (activeTool: string) => act(async () => root.render(createElement(ToolPalette, {
      groups: [], itemGroups: [[item]], activeTool, onInvoke
    })));
    try {
      expect(button.getAttribute("data-command-id")).toBe(ownerId);
      await act(async () => button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
      const menu = host.querySelector<HTMLElement>('[role="menu"]')!;
      expect(button.getAttribute("aria-controls")).toBe(menu.id);
      expect(menu.getAttribute("data-toolbar-submenu-owner-id")).toBe(item.id);
      const choice = menu.querySelector<HTMLButtonElement>(`[data-command-id="${id}"]`)!;
      expect(choice.getAttribute("role")).toBe("menuitem");
      await act(async () => {
        choice.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
        choice.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        choice.click();
      });
      expect(onInvoke).toHaveBeenCalledExactlyOnceWith(id);
      expect(menu.hidden).toBe(true);
      // Model the document's command activation/snapshot, also used after native flyout selection.
      await render(id);
      expect(button.getAttribute("data-command-id")).toBe(id);
      const face = button.querySelector("img")?.getAttribute("src");
      if (asset) expect(face).toBe(toolbarAsset(asset));
      else {
        expect(face).toBeUndefined();
        // The first path of the tool's own icon (eitherDoubleBond, or dashedDoubleBond's solid line).
        expect(button.querySelector("svg path")?.getAttribute("d")).toBe(id === "tool.doubleBond:dashed" ? "M4 15 18 5" : "M4 15 20 9M6 19 18 5");
      }
      await render("tool.select");
      expect(button.getAttribute("data-command-id")).toBe(id);
      expect(button.querySelector("img")?.getAttribute("src")).toBe(face);
      onInvoke.mockClear();
      await act(async () => {
        dispatchPointerButton(button, "pointerdown");
        dispatchPointerButton(button, "pointerup");
        button.click();
      });
      expect(onInvoke).toHaveBeenCalledExactlyOnceWith(id);
    } finally { await act(async () => root.unmount()); }
  });

  it("chooses Wavy Bond once while keeping Single Bond as the primary command", async () => {
    const item = getToolsetItemGroups("core.main").flat().find(entry => entry.id === "tool.bond")!;
    const { host, button, root, onInvoke } = await renderSchemaPalette(item);
    try {
      const initialFace = button.innerHTML;
      await act(async () => button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
      const choice = host.querySelector<HTMLButtonElement>('[role="menuitem"][data-command-id="tool.wavyBond"]')!;
      await act(async () => choice.click());
      expect(onInvoke).toHaveBeenCalledExactlyOnceWith("tool.wavyBond");
      await act(async () => root.render(createElement(ToolPalette, {
        groups: [], itemGroups: [[item]], activeTool: "tool.wavyBond", onInvoke
      })));
      expect(button.getAttribute("data-command-id")).toBe("tool.bond");
      expect(button.innerHTML).toBe(initialFace);
      onInvoke.mockClear();
      await act(async () => {
        dispatchPointerButton(button, "pointerdown");
        dispatchPointerButton(button, "pointerup");
        button.click();
      });
      expect(onInvoke).toHaveBeenCalledExactlyOnceWith("tool.bond");
    } finally { await act(async () => root.unmount()); }
  });

  it("sends the multiple-bond group through the native flyout request without dangling DOM ARIA", async () => {
    const item = getToolsetItemGroups("core.main").flat().find(entry => entry.id === "tool.doubleBond")!;
    const { host, button, root, onInvoke } = await renderSchemaPalette(item);
    const onRequestFlyout = vi.fn();
    try {
      await act(async () => root.render(createElement(ToolPalette, { itemGroups: [[item]], onInvoke, onRequestFlyout })));
      await act(async () => button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
      expect(onRequestFlyout).toHaveBeenCalledTimes(1);
      expect(onRequestFlyout.mock.calls[0][0].flyout).toMatchObject({
        flyoutId: "multiple-bond-tools", columns: 3,
        commands: [{ id: "tool.doubleBond", enabled: true }, { id: "tool.tripleBond", enabled: true }, { id: "tool.doubleBond:either", enabled: true },
          { id: "tool.doubleBond:dashed", enabled: true }]
      });
      expect(button.getAttribute("aria-haspopup")).toBe("menu");
      expect(button.getAttribute("aria-controls")).toBeNull();
      expect(host.querySelector<HTMLElement>('[role="menu"]')?.hidden).toBe(true);
      expect(onInvoke).not.toHaveBeenCalled();
    } finally { await act(async () => root.unmount()); }
  });

  it("invokes the primary command exactly once before the flyout hold threshold", async () => {
    vi.useFakeTimers();
    const onInvoke = vi.fn();
    const { button, root } = await renderSchemaPalette(schemaBondItem, onInvoke);

    await act(async () => {
      dispatchPointerButton(button, "pointerdown");
      vi.advanceTimersByTime(TOOLBAR_FLYOUT_HOLD_MS - 1);
      dispatchPointerButton(button, "pointerup");
    });

    expect(onInvoke).toHaveBeenCalledWith("tool.bond");
    expect(onInvoke).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
  });

  it("opens submenu on long-press without invoking the primary command", async () => {
    vi.useFakeTimers();
    const onInvoke = vi.fn();
    const { button, host, root } = await renderSchemaPalette(schemaBondItem, onInvoke);

    await act(async () => {
      dispatchPointerButton(button, "pointerdown");
      vi.advanceTimersByTime(TOOLBAR_FLYOUT_HOLD_MS);
      dispatchPointerButton(button, "pointerup");
    });

    const menu = host.querySelector<HTMLElement>('[data-command-flyout-menu="bond-tools"]');
    expect(menu?.hidden).toBe(false);
    expect(menu?.getAttribute("data-toolbar-command-grid-columns")).toBe("2");
    expect(menu?.style.getPropertyValue("--toolbar-command-flyout-columns")).toBe("2");
    expect(onInvoke).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it("cancels flyout hold timer on pointercancel without opening or invoking", async () => {
    vi.useFakeTimers();
    const onInvoke = vi.fn();
    const { button, host, root } = await renderSchemaPalette(schemaBondItem, onInvoke);

    await act(async () => {
      dispatchPointerButton(button, "pointerdown");
      vi.advanceTimersByTime(TOOLBAR_FLYOUT_HOLD_MS - 1);
      dispatchPointerButton(button, "pointercancel");
      vi.advanceTimersByTime(TOOLBAR_FLYOUT_HOLD_MS);
    });

    const menu = host.querySelector<HTMLElement>('[data-command-flyout-menu="bond-tools"]');
    expect(menu?.hidden ?? true).toBe(true);
    expect(onInvoke).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it("exposes inline submenu menu semantics only while the DOM menu is open", async () => {
    vi.useFakeTimers();
    const { button, host, root } = await renderSchemaPalette(schemaBondItem);

    expect(button.getAttribute("aria-haspopup")).toBe("menu");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.getAttribute("aria-controls")).toBeNull();

    await act(async () => {
      button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });

    const menu = host.querySelector<HTMLElement>('[data-command-flyout-menu="bond-tools"]');
    const wedge = host.querySelector<HTMLButtonElement>('[data-command-flyout-menu="bond-tools"] [data-command-id="tool.wedgeBond"]');
    if (!menu || !wedge) {
      throw new Error("Expected inline bond submenu.");
    }

    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(button.getAttribute("aria-controls")).toBe(menu.id);
    expect(menu.getAttribute("role")).toBe("menu");
    expect(menu.getAttribute("aria-label")).toBe("Bond tools");
    expect(menu.getAttribute("data-toolbar-submenu-owner-id")).toBe("tool.bond");
    expect(wedge.getAttribute("role")).toBe("menuitem");
    await act(async () => root.unmount());
  });

  it("does not open a submenu for null-submenu items during long-press", async () => {
    vi.useFakeTimers();
    const onInvoke = vi.fn();
    const noSubmenuItem: ToolbarPaletteItemModel = { ...schemaBondItem, submenu: null };
    const { button, host, root } = await renderSchemaPalette(noSubmenuItem, onInvoke);

    await act(async () => {
      dispatchPointerButton(button, "pointerdown");
      vi.advanceTimersByTime(500);
      dispatchPointerButton(button, "pointerup");
    });

    expect(host.querySelector("[data-toolbar-submenu]")).toBeNull();
    expect(onInvoke).toHaveBeenCalledWith("tool.bond");
    await act(async () => root.unmount());
  });

  it("invokes submenu commands and closes the submenu", async () => {
    vi.useFakeTimers();
    const onInvoke = vi.fn();
    const { button, host, root } = await renderSchemaPalette(schemaBondItem, onInvoke);

    await act(async () => {
      button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    const menu = host.querySelector<HTMLElement>('[data-command-flyout-menu="bond-tools"]');
    const wedge = host.querySelector<HTMLButtonElement>('[data-command-flyout-menu="bond-tools"] [data-command-id="tool.wedgeBond"]');
    if (!wedge) {
      throw new Error("Expected wedge submenu item.");
    }
    await act(async () => {
      wedge.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      wedge.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      wedge.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onInvoke).toHaveBeenCalledWith("tool.wedgeBond");
    expect(onInvoke).toHaveBeenCalledTimes(1);
    expect(menu?.hidden).toBe(true);
    await act(async () => root.unmount());
  });

  it("does not invoke disabled submenu commands", async () => {
    vi.useFakeTimers();
    const onInvoke = vi.fn();
    const disabledSubmenuItem: ToolbarPaletteItemModel = {
      ...schemaBondItem,
      submenu: {
        ...schemaBondItem.submenu!,
        items: [
          bondCommand,
          {
            id: "tool.wedgeBond",
            title: "Solid Wedge Bond",
            icon: "bond",
            source: "core",
            enabled: false,
            disabledReason: "Selection cannot accept wedge bonds"
          }
        ]
      }
    };
    const { button, host, root } = await renderSchemaPalette(disabledSubmenuItem, onInvoke);

    await act(async () => {
      button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    const wedge = host.querySelector<HTMLButtonElement>('[data-command-flyout-menu="bond-tools"] [data-command-id="tool.wedgeBond"]');
    if (!wedge) {
      throw new Error("Expected disabled wedge submenu item.");
    }

    expect(wedge.disabled).toBe(true);
    expect(wedge.getAttribute("aria-disabled")).toBe("true");
    expect(wedge.getAttribute("data-disabled")).toBe("true");
    await act(async () => {
      wedge.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      wedge.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      wedge.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onInvoke).not.toHaveBeenCalledWith("tool.wedgeBond");
    await act(async () => root.unmount());
  });

  it("disables owner buttons when no primary or submenu command can run", async () => {
    vi.useFakeTimers();
    const disabledItem: ToolbarPaletteItemModel = {
      ...schemaBondItem,
      primary: {
        type: "command",
        command: { ...bondCommand, enabled: false, disabledReason: "Select a molecule" }
      },
      submenu: {
        ...schemaBondItem.submenu!,
        items: schemaBondItem.submenu!.items.map((command) => ({
          ...command,
          enabled: false,
          disabledReason: "Select a molecule"
        }))
      }
    };
    const { button, root } = await renderSchemaPalette(disabledItem);

    expect(button.disabled).toBe(true);
    await act(async () => root.unmount());
  });

  it("closes inline submenus on outside pointerdown and Escape", async () => {
    vi.useFakeTimers();
    const { button, host, root } = await renderSchemaPalette(schemaBondItem);

    await act(async () => {
      button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    const menu = host.querySelector<HTMLElement>('[data-command-flyout-menu="bond-tools"]');
    expect(menu?.hidden).toBe(false);

    await act(async () => {
      document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    });
    expect(menu?.hidden).toBe(true);

    await act(async () => {
      button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(menu?.hidden).toBe(false);
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(menu?.hidden).toBe(true);
    await act(async () => root.unmount());
  });

  it("uses schema tooltip text and grid span metadata", async () => {
    vi.useFakeTimers();
    const wideItem = { ...schemaBondItem, id: "wide.bond", layout: { colSpan: 4, rowSpan: 1 } };
    const { host, root } = await renderSchemaPalette(wideItem);
    const owner = host.querySelector('[data-toolbar-item-id="wide.bond"]');
    if (!owner) {
      throw new Error("Expected wide item.");
    }

    await act(async () => {
      dispatchPointer(owner, "pointerover");
      vi.advanceTimersByTime(500);
    });

    expect(owner.getAttribute("data-tooltip-visible")).toBe("true");
    expect(owner.textContent).toContain("Single Bond");
    expect(owner.textContent).toContain("Draw a bond.");
    expect(owner.getAttribute("data-toolbar-layout-col-span")).toBe("4");
    expect((owner as HTMLElement).style.gridColumn).toBe("span 4");
    await act(async () => root.unmount());
  });
});
