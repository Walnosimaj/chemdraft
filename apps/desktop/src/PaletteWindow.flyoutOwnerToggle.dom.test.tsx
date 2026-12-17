// @vitest-environment jsdom
// Ledger bond-flyout-stays-open-on-second-click (1.2.4 regression): a long-press on a toolbar button
// opens its flyout, and a click on that same button closes it again, on every platform, for native
// flyouts and inline ones alike. A second long-press reopens it.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PaletteWindow } from "./PaletteWindow";
import { PalettePopoverWindow } from "./PalettePopoverWindow";
import { ToolPalette, TOOLBAR_FLYOUT_HOLD_MS } from "./ToolPalette";
import { getToolsetCommandGroups, getToolsetItemGroups } from "./toolsets";
import { MemoryStorage } from "./testSupport/memoryStorage";
import { allShellCommands, type CommandSpec } from "./commands";
import { createPhase4Document } from "./documentWorkflow";
import { desktopToolsetRegistry } from "./toolsets";
import {
  closeToolsetPopoverWindow, dismissToolsetPopovers, sendPaletteCommand, setToolsetPopoverContent,
  type AcceptedToolsetPopoverOpening, type ToolsetFlyoutSession, type ToolsetPopoverContentPayload,
  type ToolsetPopoverDismissPayload
} from "./window-manager";

// Only the cross-window transport and the native window are mocked. Broadcasts travel through native
// IPC, so they are delivered on a later task, never inside the press that sent them. The popover's
// native close events (OS close, destruction) reach only listenForToolsetPopoverNativeClose, never
// the broadcasts. As on the desktop, the flyout window never has keyboard focus: Escape is pressed
// in the toolbar window, whose router (popoverEscape.ts) reads the OS and dismisses the flyout.
const native = vi.hoisted(() => ({
  content: new Set<(payload: ToolsetPopoverContentPayload) => void>(),
  contentRequests: new Set<(toolsetId: string) => void>(),
  accepted: new Set<(opening: AcceptedToolsetPopoverOpening) => void>(),
  flyoutOpening: new Set<(opening: ToolsetFlyoutSession) => void>(),
  flyoutClosed: new Set<(payload: ToolsetFlyoutSession) => void>(),
  popoverClosed: new Set<(payload: { toolsetId: string; openedAt: number; generation?: number }) => void>(),
  dismiss: new Set<(payload?: ToolsetPopoverDismissPayload) => void>(),
  nativeClose: new Set<() => void>(),
  /** The macOS pointer poll's window-local positions, and its (and Linux's) native leave. */
  pointerMove: new Set<(payload: { toolsetId: string; x: number; y: number }) => void>(),
  pointerLeave: new Set<() => void>(),
  commandSpecs: new Set<(commands: CommandSpec[]) => void>(),
  /** Whether the popover window has been built at all (a suspended cold open never builds it). */
  built: true,
  visible: false,
  show: vi.fn(async () => { native.visible = true; return true; }),
  hide: vi.fn(async () => { native.visible = false; })
}));
vi.mock("@tauri-apps/api/window", () => {
  class Window {
    constructor(readonly label: string) {}
    static async getByLabel(label: string) { return native.built ? new Window(label) : null; }
    async isVisible() { return native.visible; }
    async listen() { return () => {}; }
  }
  return { Window, getCurrentWindow: () => ({ label: "toolset-core-main", hide: native.hide, setFocus: vi.fn(async () => {}) }) };
});
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ setFocus: vi.fn(async () => {}) }) }));
vi.mock("./plugins/pluginPanelInputFocus", async importOriginal => ({
  ...await importOriginal<typeof import("./plugins/pluginPanelInputFocus")>(),
  installPaletteInputFocus: () => () => {}
}));
vi.mock("./window-manager", async importOriginal => {
  const actual = await importOriginal<typeof import("./window-manager")>();
  function subscribe<T>(listeners: Set<(payload: T) => void>, listener: (payload: T) => void) {
    listeners.add(listener);
    return Promise.resolve(() => { listeners.delete(listener); });
  }
  const later = <T,>(listeners: Set<(payload: T) => void>, payload: T) =>
    new Promise<void>(resolve => setTimeout(() => { listeners.forEach(handler => handler(payload)); resolve(); }, 0));
  return {
    ...actual,
    isDesktopRuntime: () => true,
    listenForToolsetPopoverContent: (handler: (payload: ToolsetPopoverContentPayload) => void) => subscribe(native.content, handler),
    listenForToolsetPopoverContentRequests: (handler: (toolsetId: string) => void) => subscribe(native.contentRequests, handler),
    requestToolsetPopoverContent: (toolsetId: string) => later(native.contentRequests, toolsetId),
    listenForToolsetFlyoutOpening: (handler: (opening: ToolsetFlyoutSession) => void) => subscribe(native.flyoutOpening, handler),
    notifyToolsetFlyoutOpening: (opening: ToolsetFlyoutSession) => later(native.flyoutOpening, opening),
    listenForToolsetCommandSpecs: (handler: (commands: CommandSpec[]) => void) => subscribe(native.commandSpecs, handler),
    listenForToolsetPopoverNativeClose: async (_toolsetId: string, closed: () => void) => {
      if (!native.built) { closed(); return () => {}; }
      native.nativeClose.add(closed);
      return () => { native.nativeClose.delete(closed); };
    },
    listenForPalettePointer: (_toolsetId: string, handler: (payload: { toolsetId: string; x: number; y: number }) => void) =>
      subscribe(native.pointerMove, handler),
    listenForPalettePointerLeave: (_toolsetId: string, handler: () => void) => subscribe(native.pointerLeave, handler),
    listenForAcceptedToolsetPopoverContent: (handler: (opening: AcceptedToolsetPopoverOpening) => void) => subscribe(native.accepted, handler),
    notifyToolsetPopoverContentAccepted: (opening: AcceptedToolsetPopoverOpening) => later(native.accepted, opening),
    listenForToolsetFlyoutKeys: vi.fn(async () => () => {}),
    listenForToolsetFlyoutClosed: (handler: (payload: ToolsetFlyoutSession) => void) => subscribe(native.flyoutClosed, handler),
    notifyToolsetFlyoutClosed: (payload: ToolsetFlyoutSession) => later(native.flyoutClosed, payload),
    listenForToolsetPopoverClosed: (handler: (payload: { toolsetId: string; openedAt: number; generation?: number }) => void) =>
      subscribe(native.popoverClosed, handler),
    notifyToolsetPopoverClosed: (toolsetId: string, openedAt: number, generation?: number) =>
      later(native.popoverClosed, { toolsetId, openedAt, generation }),
    listenForToolsetPopoverDismiss: (handler: (payload?: ToolsetPopoverDismissPayload) => void) => subscribe(native.dismiss, handler),
    dismissToolsetPopovers: vi.fn((requestedAt?: number, reason?: "escape", openings?: ToolsetPopoverDismissPayload["openings"]) =>
      later(native.dismiss, requestedAt === undefined ? undefined : {
        requestedAt, ...(reason ? { reason } : {}), ...(openings ? { openings } : {})
      })),
    listenForToolsetPopoverRelease: vi.fn(async () => () => {}),
    listenForBondStereoPopoverActions: vi.fn(async () => () => {}),
    listenForToolsetTextStyle: vi.fn(async () => () => {}),
    requestToolsetTextStyle: vi.fn(async () => {}),
    setToolsetPopoverContent: vi.fn((toolsetId: string, content: object, anchor?: object) =>
      later(native.content, { toolsetId, ...content, anchor } as ToolsetPopoverContentPayload)),
    isToolsetPopoverVisible: async () => native.built && native.visible,
    isToolsetPopoverWindowVisible: vi.fn(async () => native.visible),
    sendPaletteCommand: vi.fn(async () => {}),
    currentWindowLogicalPosition: vi.fn(async () => ({ x: 100, y: 100 })),
    openToolsetPopoverWindow: vi.fn(async () => {}),
    closeToolsetPopoverWindow: vi.fn(async () => { native.visible = false; }),
    setCurrentWindowLogicalSize: vi.fn(async () => {}),
    setCurrentWindowLogicalPosition: vi.fn(async () => {}),
    showCurrentToolsetPopoverWindow: native.show
  };
});

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const wait = (ms: number) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
const pointer = (target: Element, type: "pointerdown" | "pointerup") =>
  act(async () => { target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0 })); });
/** Press, hold for `holdMs`, release; the click follows the release as in a webview. Then let every
 *  broadcast the press sent arrive. */
async function press(target: HTMLElement, holdMs: number) {
  await pointer(target, "pointerdown");
  await wait(holdMs);
  await pointer(target, "pointerup");
  await act(async () => { target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
  await wait(TOOLBAR_FLYOUT_HOLD_MS + 50);
}
/** A touch or pen tap (or long-press): as in a webview, its pointerover lands right before its
 *  pointerdown, and its pointerout to nowhere follows the lift. */
async function tap(target: HTMLElement, pointerType: "touch" | "pen", holdMs: number) {
  const init = { bubbles: true, cancelable: true, pointerType, isPrimary: true };
  await act(async () => {
    target.dispatchEvent(new PointerEvent("pointerover", { ...init, buttons: 1 }));
    target.dispatchEvent(new PointerEvent("pointerdown", { ...init, button: 0, buttons: 1 }));
  });
  await wait(holdMs);
  await act(async () => {
    target.dispatchEvent(new PointerEvent("pointerup", { ...init, button: 0 }));
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    target.dispatchEvent(new PointerEvent("pointerout", init));
  });
  await wait(TOOLBAR_FLYOUT_HOLD_MS + 50);
}
type Platform = "macos" | "windows" | "linux";
/** The mouse leaves the toolbar window, as each OS reports it: the native leave of the macOS pointer
 *  poll and of Linux; on Windows the webview's own pointerout to nowhere. */
const leaveWindow = (platform: Platform) => act(async () => {
  if (platform === "windows") document.body.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse" }));
  else native.pointerLeave.forEach(left => left());
});
/** The mouse hovers back over `target`, with no button down: on macOS the pointer poll reports it and
 *  PaletteWindow synthesizes the pointerover (its relatedTarget is never null); elsewhere the webview
 *  fires its own. Then the OS read completes. */
async function hoverBack(platform: Platform, target: Element) {
  await act(async () => {
    if (platform === "macos") {
      Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => target });
      native.pointerMove.forEach(moved => moved({ toolsetId: "core.main", x: 5, y: 5 }));
    } else {
      target.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse", buttons: 0 }));
    }
  });
  await wait(10);
}
const LONG_PRESS = TOOLBAR_FLYOUT_HOLD_MS + 100;
const CLICK = 20;
const flyoutPushes = (flyoutId: string) => vi.mocked(setToolsetPopoverContent).mock.calls
  .filter(([, content]) => content.kind === "flyout" && content.flyout.flyoutId === flyoutId).length;
/** The native closes one press asked for. */
async function closesDuring(action: () => Promise<void>) {
  const before = vi.mocked(closeToolsetPopoverWindow).mock.calls.length;
  await action();
  return vi.mocked(closeToolsetPopoverWindow).mock.calls.length - before;
}
const ownerListeners = () => native.content.size + native.contentRequests.size + native.accepted.size +
  native.flyoutOpening.size + native.flyoutClosed.size + native.popoverClosed.size + native.dismiss.size + native.nativeClose.size +
  native.pointerMove.size + native.pointerLeave.size;
function resetNative() {
  vi.clearAllMocks();
  native.visible = false;
  native.built = true;
  vi.stubGlobal("localStorage", new MemoryStorage());
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  delete (document as { elementFromPoint?: unknown }).elementFromPoint;
}

describe.each(["macos", "windows", "linux"] as const)("native flyout owner toggle (%s)", platform => {
  let root: Root, host: HTMLDivElement, bond: HTMLButtonElement;
  const owner = (flyoutId: string) =>
    host.querySelector<HTMLButtonElement>(`[data-test-owner] [data-command-flyout-button="${flyoutId}"]`)!;

  beforeEach(async () => {
    resetNative();
    host = document.createElement("div"); document.body.append(host); root = createRoot(host);
    await act(async () => root.render(<>
      <div data-test-owner><PaletteWindow toolsetId="core.main" platform={platform} /></div>
      <div data-test-popover><PalettePopoverWindow toolsetId="core.main" kind="flyout" prewarm platform={platform} /></div>
    </>));
    bond = host.querySelector<HTMLButtonElement>('[data-test-owner] [data-command-flyout-button="bond-tools"]')!;
    expect(bond).not.toBeNull();
  });
  afterEach(async () => {
    await act(async () => root.unmount()); host.remove();
    expect(ownerListeners()).toBe(0);
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  });

  it("a click on the owning button closes its open flyout, and a second long-press reopens it", async () => {
    await press(bond, LONG_PRESS);
    expect(flyoutPushes("bond-tools")).toBe(1);
    expect(native.visible).toBe(true);

    // The palette closes it once, through its own popover lifecycle.
    expect(await closesDuring(() => press(bond, CLICK))).toBe(1);
    expect(native.visible).toBe(false);
    // The closing click is only a toggle: it neither reopens the flyout nor runs the button's tool.
    expect(flyoutPushes("bond-tools")).toBe(1);
    expect(sendPaletteCommand).not.toHaveBeenCalled();

    await press(bond, LONG_PRESS);
    expect(flyoutPushes("bond-tools")).toBe(2);
    expect(native.visible).toBe(true);
  });

  it("a press on the owner whose release comes after the hold delay still closes, and does not reopen", async () => {
    await press(bond, LONG_PRESS);
    expect(native.visible).toBe(true);
    // A release delivered late (a busy main thread) must not turn the closing press into a new hold.
    await press(bond, LONG_PRESS);
    expect(native.visible).toBe(false);
    expect(flyoutPushes("bond-tools")).toBe(1);
    expect(sendPaletteCommand).not.toHaveBeenCalled();
  });

  it("after Escape closes a mouse-opened flyout, the next long-press opens it and a click still toggles", async () => {
    await press(bond, LONG_PRESS);
    expect(native.visible).toBe(true);
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await wait(10);
    expect(native.visible).toBe(false);
    // The toolbar window's router read the OS and dismissed exactly the open flyout.
    expect(dismissToolsetPopovers).toHaveBeenCalledWith(expect.any(Number), "escape",
      [expect.objectContaining({ toolsetId: "core.main" })]);

    await press(bond, LONG_PRESS);
    expect(flyoutPushes("bond-tools")).toBe(2);
    expect(native.visible).toBe(true);
    await press(bond, CLICK);
    expect(native.visible).toBe(false);
    expect(sendPaletteCommand).not.toHaveBeenCalled();
  });

  it("a click with no flyout open still runs the button's tool once", async () => {
    await press(bond, CLICK);
    expect(sendPaletteCommand).toHaveBeenCalledExactlyOnceWith("tool.bond", { toolChoice: { itemId: "tool.bond" } });
    expect(flyoutPushes("bond-tools")).toBe(0);
  });

  it("switching between two flyouts: only the open flyout's own button closes it", async () => {
    const rings = owner("ring-templates");
    await press(bond, LONG_PRESS);
    await press(rings, LONG_PRESS);
    expect(flyoutPushes("ring-templates")).toBe(1);
    expect(native.visible).toBe(true);

    // The bond button no longer owns the open flyout: its click dismisses the rings and selects its tool.
    await press(bond, CLICK);
    expect(native.visible).toBe(false);
    expect(sendPaletteCommand).toHaveBeenCalledExactlyOnceWith("tool.bond", { toolChoice: { itemId: "tool.bond" } });

    await press(rings, LONG_PRESS);
    expect(flyoutPushes("ring-templates")).toBe(2);
    expect(await closesDuring(() => press(rings, CLICK))).toBe(1);
    expect(native.visible).toBe(false);
    expect(sendPaletteCommand).toHaveBeenCalledTimes(1);
    expect(flyoutPushes("bond-tools")).toBe(1);
  });

  it("after the OS closes the flyout without a broadcast, a click on its button selects the tool", async () => {
    await press(bond, LONG_PRESS);
    expect(native.visible).toBe(true);
    // Alt+F4 or the window menu: the native window closes, and no renderer notice is sent.
    await act(async () => { native.visible = false; native.nativeClose.forEach(closed => closed()); });

    await press(bond, CLICK);
    expect(sendPaletteCommand).toHaveBeenCalledExactlyOnceWith("tool.bond", { toolChoice: { itemId: "tool.bond" } });
    await press(bond, LONG_PRESS);
    expect(flyoutPushes("bond-tools")).toBe(2);
    expect(native.visible).toBe(true);
  });

  it("after the mouse leaves and app deactivation hides the flyout silently, a click on its button selects the tool", async () => {
    await press(bond, LONG_PRESS);
    expect(native.visible).toBe(true);
    // The mouse leaves to activate another app. hidesOnDeactivate hides the flyout with no event, and
    // the non-activating toolbar window, which never had focus, hears no focus change either.
    await leaveWindow(platform);
    native.visible = false;
    await hoverBack(platform, bond);

    await press(bond, CLICK);
    expect(sendPaletteCommand).toHaveBeenCalledExactlyOnceWith("tool.bond", { toolChoice: { itemId: "tool.bond" } });
  });

  it("after the mouse leaves and hovers back, a click on the owning button still closes its open flyout", async () => {
    await press(bond, LONG_PRESS);
    await leaveWindow(platform);
    await hoverBack(platform, bond);

    expect(await closesDuring(() => press(bond, CLICK))).toBe(1);
    expect(native.visible).toBe(false);
    expect(flyoutPushes("bond-tools")).toBe(1);
    expect(sendPaletteCommand).not.toHaveBeenCalled();
  });

  it("a click that comes back without a hover dismisses the open flyout and selects the tool once", async () => {
    await press(bond, LONG_PRESS);
    await leaveWindow(platform);
    // A click into the window before any hover was seen: its pointerover carries the pressed button,
    // so whether the flyout is still on screen is unknown at the press. It is dismissed, never kept.
    await act(async () => { bond.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse", buttons: 1 })); });
    await press(bond, CLICK);
    expect(native.visible).toBe(false);
    expect(flyoutPushes("bond-tools")).toBe(1);
    expect(sendPaletteCommand).toHaveBeenCalledExactlyOnceWith("tool.bond", { toolChoice: { itemId: "tool.bond" } });
  });

  it("after a keyboard-focused toolbar window loses focus and the flyout hides, a click selects the tool", async () => {
    await press(bond, LONG_PRESS);
    await act(async () => { window.dispatchEvent(new Event("blur")); });
    native.visible = false;

    await press(bond, CLICK);
    expect(sendPaletteCommand).toHaveBeenCalledExactlyOnceWith("tool.bond", { toolChoice: { itemId: "tool.bond" } });
  });

  it.each(["touch", "pen"] as const)("a %s tap whose pointerover arrives right before its press closes the flyout", async pointerType => {
    await tap(bond, pointerType, LONG_PRESS);
    expect(flyoutPushes("bond-tools")).toBe(1);
    expect(native.visible).toBe(true);

    expect(await closesDuring(() => tap(bond, pointerType, CLICK))).toBe(1);
    expect(native.visible).toBe(false);
    expect(flyoutPushes("bond-tools")).toBe(1);
    expect(sendPaletteCommand).not.toHaveBeenCalled();

    // With nothing open, the next tap selects the tool once.
    await tap(bond, pointerType, CLICK);
    expect(sendPaletteCommand).toHaveBeenCalledExactlyOnceWith("tool.bond", { toolChoice: { itemId: "tool.bond" } });
  });

  it("after the toolbar window was hidden, a touch tap that cannot confirm the flyout dismisses it and selects the tool", async () => {
    await tap(bond, "touch", LONG_PRESS);
    expect(native.visible).toBe(true);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    visibility.mockRestore();

    await tap(bond, "touch", CLICK);
    expect(native.visible).toBe(false);
    expect(sendPaletteCommand).toHaveBeenCalledExactlyOnceWith("tool.bond", { toolChoice: { itemId: "tool.bond" } });
    // That tap's lift re-reads the OS: the next long-press and tap toggle again.
    await tap(bond, "touch", LONG_PRESS);
    expect(native.visible).toBe(true);
    expect(await closesDuring(() => tap(bond, "touch", CLICK))).toBe(1);
    expect(sendPaletteCommand).toHaveBeenCalledTimes(1);
  });

  it("a cold open whose window was never built does not make the next click a closing press", async () => {
    // Utility windows suspended: the open reports success and its content is broadcast, but no popover
    // window exists, so the OS reports none on screen.
    native.built = false;
    await press(bond, LONG_PRESS);
    expect(flyoutPushes("bond-tools")).toBe(1);

    await press(bond, CLICK);
    expect(sendPaletteCommand).toHaveBeenCalledExactlyOnceWith("tool.bond", { toolChoice: { itemId: "tool.bond" } });
  });

  it("a cancelled closing press does not swallow the button's next click", async () => {
    await press(bond, LONG_PRESS);
    await pointer(bond, "pointerdown");
    expect(native.visible).toBe(false);
    await act(async () => { bond.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true })); });
    await wait(TOOLBAR_FLYOUT_HOLD_MS + 50);
    // A click with no pointer press of its own (assistive technology) still selects the tool.
    await act(async () => { bond.click(); });
    expect(sendPaletteCommand).toHaveBeenCalledExactlyOnceWith("tool.bond", { toolChoice: { itemId: "tool.bond" } });
  });

  it("a button whose own tool is disabled still closes its open flyout with a click", async () => {
    // The document enables every alignment but the one the align button presents.
    const primary = owner("align").dataset.commandId!;
    const submenu = new Set(owner("align").dataset.commandFlyoutIds!.split(" "));
    const commands = allShellCommands(createPhase4Document(), undefined, { registry: desktopToolsetRegistry })
      .map(command => submenu.has(command.id) ? { ...command, enabled: command.id !== primary } : command);
    await act(async () => { native.commandSpecs.forEach(handler => handler(commands)); });
    const align = owner("align");
    expect(align.disabled).toBe(false);
    expect(align.dataset.disabled).toBe("true");
    await press(align, LONG_PRESS);
    expect(flyoutPushes("align")).toBe(1);
    expect(native.visible).toBe(true);

    expect(await closesDuring(() => press(align, CLICK))).toBe(1);
    expect(native.visible).toBe(false);
    expect(flyoutPushes("align")).toBe(1);
    expect(sendPaletteCommand).not.toHaveBeenCalled();

    await press(align, LONG_PRESS);
    expect(flyoutPushes("align")).toBe(2);
    expect(native.visible).toBe(true);
  });
});

describe.each(["macos", "windows", "linux"] as const)("distribute mode chooser owner toggle (%s)", platform => {
  let host: HTMLDivElement, ownerRoot: Root, popoverRoot: Root | undefined;
  const flyoutId = "distribute.layout.distributeHorizontal";
  const distribute = () => host.querySelector<HTMLButtonElement>('.distribute-mode-button[data-command-id="layout.distributeHorizontal"]')!;
  const mountPopover = async (prewarm: boolean) => {
    const element = document.createElement("div"); host.append(element);
    popoverRoot = createRoot(element);
    await act(async () => popoverRoot!.render(
      <PalettePopoverWindow toolsetId="core.main" kind="flyout" prewarm={prewarm} platform={platform} />
    ));
  };
  const unmountPopover = async () => {
    await act(async () => popoverRoot?.unmount());
    popoverRoot = undefined;
  };

  beforeEach(async () => {
    resetNative();
    host = document.createElement("div"); document.body.append(host);
    const element = document.createElement("div"); host.append(element);
    ownerRoot = createRoot(element);
    // No popover window yet: the first open builds it cold.
    await act(async () => ownerRoot.render(<PaletteWindow toolsetId="core.main" platform={platform} />));
    expect(distribute()).not.toBeNull();
  });
  afterEach(async () => {
    await unmountPopover();
    await act(async () => ownerRoot.unmount()); host.remove();
    expect(ownerListeners()).toBe(0);
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  });

  it("a click on the distribute button closes its cold-opened chooser, and a late popover mount cannot reopen it", async () => {
    await press(distribute(), LONG_PRESS);
    expect(flyoutPushes(flyoutId)).toBe(1);
    // The cold window mounts after the push went out, so it learns its content from the replay.
    await mountPopover(false);
    // Its first reveal sizes and places the window before showing it, over several renders.
    for (let step = 0; step < 6; step++) await wait(50);
    expect(flyoutPushes(flyoutId)).toBe(2);
    expect(native.visible).toBe(true);

    expect(await closesDuring(() => press(distribute(), CLICK))).toBe(1);
    expect(native.visible).toBe(false);
    expect(sendPaletteCommand).not.toHaveBeenCalled();

    // The popover webview mounts again (a reload, or a late cold build): nothing is replayed to it.
    await unmountPopover();
    await mountPopover(true);
    await wait(LONG_PRESS);
    expect(flyoutPushes(flyoutId)).toBe(2);
    expect(native.visible).toBe(false);

    await press(distribute(), LONG_PRESS);
    expect(flyoutPushes(flyoutId)).toBe(3);
    expect(native.visible).toBe(true);
  });

  it("when its open chooser cannot be confirmed, a click on the distribute button closes it and distributes once", async () => {
    // A selection that can be distributed.
    const commands = allShellCommands(createPhase4Document(), undefined, { registry: desktopToolsetRegistry })
      .map(command => command.id.startsWith("layout.distribute") ? { ...command, enabled: true } : command);
    await act(async () => { native.commandSpecs.forEach(handler => handler(commands)); });
    expect(distribute().dataset.disabled).toBeUndefined();
    await mountPopover(true);
    await press(distribute(), LONG_PRESS);
    expect(native.visible).toBe(true);
    // The mouse left the window, and the click comes back before any hover is seen.
    await leaveWindow(platform);

    expect(await closesDuring(() => press(distribute(), CLICK))).toBeGreaterThanOrEqual(1);
    expect(native.visible).toBe(false);
    expect(flyoutPushes(flyoutId)).toBe(1);
    expect(sendPaletteCommand).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendPaletteCommand).mock.calls[0]![0]).toBe("layout.distributeHorizontal");
  });
});

describe.each(["macos", "windows", "linux"] as const)("inline flyout owner toggle (%s)", platform => {
  let root: Root, host: HTMLDivElement;
  const onInvoke = vi.fn();
  beforeEach(async () => {
    vi.clearAllMocks();
    host = document.createElement("div"); document.body.append(host); root = createRoot(host);
    await act(async () => root.render(createElement(ToolPalette, {
      groups: getToolsetCommandGroups("core.main"), itemGroups: getToolsetItemGroups("core.main"),
      activeTool: "tool.select", orientation: "horizontal", mode: "floating", platform, onInvoke
    })));
  });
  afterEach(async () => {
    await act(async () => root.unmount()); host.remove();
  });
  const owner = () => host.querySelector<HTMLButtonElement>('[data-command-flyout-button="bond-tools"]')!;
  const menu = () => host.querySelector<HTMLElement>('[data-command-flyout-menu="bond-tools"]')!;

  it("a click on the owning button closes its open menu, and a second long-press reopens it", async () => {
    await press(owner(), LONG_PRESS);
    expect(menu().hidden).toBe(false);
    expect(owner().getAttribute("aria-expanded")).toBe("true");

    await press(owner(), CLICK);
    expect(menu().hidden).toBe(true);
    expect(onInvoke).not.toHaveBeenCalled();

    await press(owner(), LONG_PRESS);
    expect(menu().hidden).toBe(false);
    // A late release on the open menu's owner closes it too, without reopening it.
    await press(owner(), LONG_PRESS);
    expect(menu().hidden).toBe(true);
    expect(onInvoke).not.toHaveBeenCalled();
  });

  it("a menu command invokes exactly once, and Escape closes the menu", async () => {
    await press(owner(), LONG_PRESS);
    const choice = menu().querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')!;
    await act(async () => {
      choice.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }));
      choice.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, button: 0 }));
      choice.click();
    });
    expect(onInvoke).toHaveBeenCalledExactlyOnceWith(choice.dataset.commandId);
    expect(menu().hidden).toBe(true);

    await press(owner(), LONG_PRESS);
    expect(menu().hidden).toBe(false);
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(menu().hidden).toBe(true);
    await press(owner(), LONG_PRESS);
    expect(menu().hidden).toBe(false);
  });
});
