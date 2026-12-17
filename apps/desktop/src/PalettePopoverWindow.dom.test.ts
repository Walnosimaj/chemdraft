// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DefaultNativeTextStyle } from "@chemdraft/chem-core";
import type { ArtInspectorEffectKind } from "./artInspectorModel";
import { objectCustomColorCommandId, objectEffectColorCommandId } from "./commands";
import {
  popoverWorkAreaAt, requestToolsetPopoverContent, setCurrentContentWindowSize, setCurrentWindowLogicalPosition, setCurrentWindowLogicalSize,
  showCurrentToolsetPopoverWindow,
  type ToolsetArtStylePayload, type ToolsetPopoverContentPayload, type ToolsetTextStylePayload
} from "./window-manager";
import { PalettePopoverWindow } from "./PalettePopoverWindow";

const bridge = vi.hoisted(() => ({
  content: undefined as ((payload: ToolsetPopoverContentPayload) => void) | undefined,
  style: undefined as ((payload: ToolsetTextStylePayload) => void) | undefined,
  dismiss: undefined as (() => void) | undefined,
  preview: vi.fn(async (_command: string) => undefined),
  commit: vi.fn(async (_command: string) => undefined),
  cancel: vi.fn(async (_command: string) => undefined)
}));
vi.mock("./window-manager", async (importOriginal) => ({
  ...await importOriginal<typeof import("./window-manager")>(),
  listenForToolsetPopoverContent: async (handler: typeof bridge.content) => { bridge.content = handler; return () => {}; },
  listenForToolsetTextStyle: async (handler: typeof bridge.style) => { bridge.style = handler; return () => {}; },
  listenForToolsetPopoverDismiss: async (handler: typeof bridge.dismiss) => { bridge.dismiss = handler; return () => {}; },
  requestToolsetPopoverContent: vi.fn(async () => undefined), requestToolsetTextStyle: vi.fn(async () => undefined),
  setCurrentWindowLogicalSize: vi.fn(async () => undefined), setCurrentWindowLogicalPosition: vi.fn(async () => undefined),
  setCurrentContentWindowSize: vi.fn(async () => undefined),
  popoverWorkAreaAt: vi.fn(async () => undefined),
  showCurrentToolsetPopoverWindow: vi.fn(async () => true),
  sendPaletteCommandPreview: bridge.preview, sendPaletteCommandCommit: bridge.commit,
  sendPaletteCommandCancel: bridge.cancel
}));
// Keep this test about the native host's target/color/command routing. The real picker widgets
// (wheel, RGB, hex and palettes) are exercised in ToolPalette.dom.test.ts.
vi.mock("./ToolPalette", () => ({
  ColorPickerPopoverBody: (props: {
    activeColor?: string; value: string;
    onPreviewColor: (color: string) => void; onCommitColor: (color: string) => void;
  }) => createElement("div", null,
    createElement("output", { "data-color": props.activeColor }, props.value),
    createElement("button", { onClick: () => props.onPreviewColor("#123456") }, "Preview"),
    createElement("button", { onClick: () => props.onCommitColor("#abcdef") }, "Commit")
  ),
  symbolToolGlyph: () => undefined, toolbarCommandFlyoutGridStyle: () => ({})
}));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("native palette color targets", () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(async () => {
    vi.clearAllMocks();
    container = document.createElement("div"); document.body.append(container);
    root = createRoot(container);
    await act(async () => root.render(createElement(PalettePopoverWindow, { toolsetId: "core.art", prewarm: true })));
    // A serialized color snapshot: unrelated inspector capabilities are not consumed by this host.
    const artStyle = {
      activePaintTarget: "fill",
      values: { fillColor: { value: "#112233" }, strokeColor: { value: "#445566" } },
      effectControls: {
        glow: { color: { value: "#aabbcc" } },
        shadow: { color: { value: "#ddeeff" } },
        sketch: { color: { value: "#778899" } }
      }
    } as ToolsetArtStylePayload;
    await act(async () => bridge.style!({ currentTextStyle: DefaultNativeTextStyle, currentTextScript: "normal", currentArtStyle: artStyle }));
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });
  async function open(effectKind?: ArtInspectorEffectKind) {
    await act(async () => bridge.content!({ toolsetId: "core.art", kind: "artColor", effectKind } as ToolsetPopoverContentPayload));
  }
  function click(text: string) {
    act(() => [...container.querySelectorAll("button")].find(button => button.textContent === text)!.click());
  }
  it.each([
    ["glow", "#aabbcc"], ["shadow", "#ddeeff"], ["sketch", "#778899"]
  ] as const)("previews and commits %s color without changing fill", async (kind, color) => {
    await open(kind);
    expect(container.querySelector("output")!.getAttribute("data-color")).toBe(color);
    click("Preview"); click("Commit");
    expect(bridge.preview).toHaveBeenCalledExactlyOnceWith(objectEffectColorCommandId(kind, "#123456"));
    expect(bridge.commit).toHaveBeenCalledExactlyOnceWith(objectEffectColorCommandId(kind, "#abcdef"));
  });
  it("clears drafts when reusing the same window for another effect or ordinary paint", async () => {
    await open("glow"); click("Preview");
    await open("shadow");
    expect(container.querySelector("output")!.textContent).toBe("#ddeeff");
    click("Preview");
    await open("shadow");
    expect(container.querySelector("output")!.textContent).toBe("#ddeeff");
    await open();
    expect(container.querySelector("output")!.textContent).toBe("#112233");
    click("Commit");
    expect(bridge.commit).toHaveBeenCalledExactlyOnceWith(objectCustomColorCommandId("#abcdef"));
  });
  it("refuses effect edits after dismissal and allows a fresh open", async () => {
    await open("glow");
    act(() => bridge.dismiss!());
    click("Preview"); click("Commit");
    expect(bridge.preview).not.toHaveBeenCalled(); expect(bridge.commit).not.toHaveBeenCalled();
    await open("shadow"); click("Commit");
    expect(bridge.commit).toHaveBeenCalledExactlyOnceWith(objectEffectColorCommandId("shadow", "#abcdef"));
  });
  // 1.2.4, Windows: an Effect swatch near the bottom of the screen opened its popover at the bare
  // below-anchor point (top 1208 + height 187 > availHeight 1296), with the CMYK row under the taskbar.
  it.each([1, 1.25, 1.5])("keeps the Effect color popover inside the work area near the taskbar at scale %s", async (scale) => {
    const workArea = { left: 0, top: 0, right: 2304, bottom: 1296, scale };
    vi.mocked(popoverWorkAreaAt).mockResolvedValue(workArea);
    // Windows with no Text scaling: the page ratio is the monitor's scale.
    vi.stubGlobal("devicePixelRatio", scale);
    const measured = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      { x: 0, y: 0, left: 0, top: 0, width: 252, height: 187, right: 252, bottom: 187, toJSON: () => ({}) } as DOMRect
    );
    try {
      act(() => root.unmount());
      root = createRoot(container);
      await act(async () => root.render(createElement(PalettePopoverWindow, { toolsetId: "core.art", prewarm: true, platform: "windows" })));
      const swatch = { left: 1500, top: 1182, right: 1522, bottom: 1204 };
      await act(async () => bridge.content!({
        toolsetId: "core.art", kind: "artColor", effectKind: "shadow", openedAt: 1, generation: 1,
        anchor: { x: swatch.left, y: swatch.bottom + 4, rect: swatch }
      } as ToolsetPopoverContentPayload));
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
      const positions = vi.mocked(setCurrentWindowLogicalPosition).mock.calls.map(([position]) => position);
      expect(positions.length).toBeGreaterThan(0);
      for (const position of positions) {
        expect(position.y).toBeGreaterThanOrEqual(workArea.top);
        expect(position.y + 187).toBeLessThanOrEqual(workArea.bottom);
        // Flipped above its swatch rather than shifted over it.
        expect(position.y + 187).toBeLessThanOrEqual(swatch.top);
        expect(position.x + 252).toBeLessThanOrEqual(workArea.right);
      }
      // With its toolset id, so Rust reads the point at the owning palette's scale: where a
      // mixed-DPI pair's logical bounds overlap, the first match is the wrong monitor.
      expect(popoverWorkAreaAt).toHaveBeenCalledWith(1511, 1193, "core.art");
      // Every move names it too, so the move converts at that same scale and lands on the monitor
      // whose work area clamped it.
      for (const call of vi.mocked(setCurrentWindowLogicalPosition).mock.calls) {
        expect(call[1]).toBe("core.art");
      }
    } finally {
      measured.mockRestore();
      vi.unstubAllGlobals();
    }
  });
  // linux-hidpi-scale (1.2.5): KDE on XWayland, the work area 1680 x 981 physical. GTK's scale is 1
  // at 100% to 175% and WebKitGTK draws each CSS px `ratio` px wide; at 200% GTK's scale is 2 and the
  // page's too. The popover window used to be its CSS size in logical px, a third too small at 150%,
  // and was clamped with that size, so its drawn content ran past the work area's right edge.
  it.each([
    [1, 1, undefined], [1.25, 1, 1.25], [1.5, 1, 1.5], [2, 1, 2], [2, 2, undefined]
  ] as const)("sizes and places a Linux color picker at draw ratio %s, GTK scale %s", async (ratio, gtkScale, contentScale) => {
    const workArea = { left: 0, top: 0, right: 1680 / gtkScale, bottom: 981 / gtkScale, scale: gtkScale };
    vi.mocked(popoverWorkAreaAt).mockResolvedValue(workArea);
    vi.stubGlobal("devicePixelRatio", gtkScale);
    const css = { width: 252, height: 187 };
    const measured = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      { x: 0, y: 0, left: 0, top: 0, ...css, right: css.width, bottom: css.height, toJSON: () => ({}) } as DOMRect
    );
    try {
      act(() => root.unmount());
      root = createRoot(container);
      await act(async () => root.render(createElement(PalettePopoverWindow, { toolsetId: "core.art", prewarm: true, platform: "linux" })));
      // A swatch 4 px from the work area's right and bottom edges, in global logical px, as the
      // palette sends it: with the drawn content scale where one applies.
      const factor = contentScale ?? 1;
      const swatch = { left: workArea.right - 4 - 22 * factor, top: workArea.bottom - 4 - 22 * factor,
        right: workArea.right - 4, bottom: workArea.bottom - 4 };
      // The prewarmed placeholder sized itself on mount; only the opening's sizes count here.
      vi.mocked(setCurrentWindowLogicalSize).mockClear();
      vi.mocked(setCurrentWindowLogicalPosition).mockClear();
      await act(async () => bridge.content!({
        toolsetId: "core.art", kind: "artColor", openedAt: 1, generation: 1,
        anchor: { x: swatch.left, y: swatch.bottom + 4 * factor, flipY: swatch.top - 4 * factor, rect: swatch,
          ...(contentScale === undefined ? {} : { linuxContentScale: contentScale }) }
      } as ToolsetPopoverContentPayload));
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
      // As large as the content is drawn: 252 x 187 CSS px at 1.5 are 378 x 281 px.
      const drawn = { width: Math.ceil(css.width * factor), height: Math.ceil(css.height * factor) };
      const sizes = vi.mocked(setCurrentWindowLogicalSize).mock.calls.map(([size]) => size);
      expect(sizes.length).toBeGreaterThan(0);
      for (const size of sizes) expect(size).toEqual(drawn);
      expect(setCurrentContentWindowSize).not.toHaveBeenCalled();
      const positions = vi.mocked(setCurrentWindowLogicalPosition).mock.calls.map(([position]) => position);
      expect(positions.length).toBeGreaterThan(0);
      for (const position of positions) {
        // Wholly inside the work area, and flipped above its swatch rather than over it.
        expect(position.x).toBeGreaterThanOrEqual(workArea.left);
        expect(position.y).toBeGreaterThanOrEqual(workArea.top);
        expect(position.x + drawn.width).toBeLessThanOrEqual(workArea.right);
        expect(position.y + drawn.height).toBeLessThanOrEqual(swatch.top);
      }
      expect(showCurrentToolsetPopoverWindow).toHaveBeenCalled();
    } finally {
      measured.mockRestore();
      vi.unstubAllGlobals();
    }
  });
  // A resize-driven placement awaiting the monitor query must not land after a newer open and move
  // the new popover back to the previous control.
  it("never lets a superseded resize placement move a newer popover", async () => {
    const resized: Array<() => void> = [];
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { resized.push(callback); }
      observe() {}
      disconnect() {}
    });
    const measured = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      { x: 0, y: 0, left: 0, top: 0, width: 252, height: 187, right: 252, bottom: 187, toJSON: () => ({}) } as DOMRect
    );
    const flush = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    let releaseFirstArea: () => void = () => {};
    const area = { left: 0, top: 0, right: 1920, bottom: 1040, scale: 1 };
    vi.mocked(popoverWorkAreaAt).mockImplementation((x) => x === 111
      ? new Promise<typeof area>(resolve => { releaseFirstArea = () => resolve(area); })
      : Promise.resolve(area));
    vi.stubGlobal("devicePixelRatio", 1);
    try {
      // A fresh Windows window, so the size effect sees the ResizeObserver stub.
      act(() => root.unmount());
      root = createRoot(container);
      await act(async () => root.render(createElement(PalettePopoverWindow, { toolsetId: "core.art", prewarm: true, platform: "windows" })));
      const first = { left: 100, top: 100, right: 122, bottom: 122 };
      const second = { left: 500, top: 300, right: 522, bottom: 322 };
      await act(async () => bridge.content!({
        toolsetId: "core.art", kind: "artColor", openedAt: 1, generation: 1,
        anchor: { x: first.left, y: first.bottom + 4, rect: first }
      } as ToolsetPopoverContentPayload));
      await flush();
      // The first popover grows and resizes; its placement waits on the (slow) monitor query. On
      // Windows only a changed measurement places the window before the reveal shows it.
      expect(resized.length).toBeGreaterThan(0);
      measured.mockReturnValue(
        { x: 0, y: 0, left: 0, top: 0, width: 252, height: 230, right: 252, bottom: 230, toJSON: () => ({}) } as DOMRect
      );
      act(() => resized.forEach(callback => callback()));
      await flush();
      expect(vi.mocked(setCurrentContentWindowSize).mock.lastCall).toEqual([{ width: 252, height: 230 }, 1]);
      // A newer open on another control places itself while that query is still pending.
      await act(async () => bridge.content!({
        toolsetId: "core.art", kind: "artColor", openedAt: 2, generation: 2,
        anchor: { x: second.left, y: second.bottom + 4, rect: second }
      } as ToolsetPopoverContentPayload));
      await flush();
      expect(vi.mocked(setCurrentWindowLogicalPosition).mock.calls.at(-1)?.[0]).toEqual({ x: 500, y: 326 });
      // The stale query answers last: nothing may move the window back to the first control.
      releaseFirstArea();
      await flush();
      const positions = vi.mocked(setCurrentWindowLogicalPosition).mock.calls.map(([position]) => position);
      expect(positions).not.toContainEqual({ x: 100, y: 126 });
      expect(positions.at(-1)).toEqual({ x: 500, y: 326 });
    } finally {
      measured.mockRestore();
      vi.unstubAllGlobals();
    }
  });
  // The reveal of an opening and a resize placement of the SAME opening race for the monitor query.
  // The resize started later, so it measured the newer size: the reveal must not write its older
  // position over it, and the popover shows only once the winning position write has settled.
  // On Windows the resize passes the pre-show measurement gate first (a changed measurement only).
  describe.each([false, true])("a reveal superseded by a same-opening resize (dismissed while pending: %s)", (dismiss) => {
    it.each(["macos", "windows"] as const)(dismiss ? "never shows a popover dismissed while the newer placement is pending on %s"
      : "writes no stale position and shows once after the newest placement on %s", async (platform) => {
      const resized: Array<() => void> = [];
      vi.stubGlobal("ResizeObserver", class {
        constructor(callback: () => void) { resized.push(callback); }
        observe() {}
        disconnect() {}
      });
      const box = (height: number) =>
        ({ x: 0, y: 0, left: 0, top: 0, width: 252, height, right: 252, bottom: height, toJSON: () => ({}) } as DOMRect);
      const measured = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(box(187));
      const flush = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
      const area = { left: 0, top: 0, right: 1920, bottom: 1040, scale: 1 };
      let releaseArea: () => void = () => {};
      vi.mocked(popoverWorkAreaAt).mockImplementation(() =>
        new Promise<typeof area>(resolve => { releaseArea = () => resolve(area); }));
      let finishNewerWrite: () => void = () => {};
      let newerWriteStarted = false;
      vi.mocked(setCurrentWindowLogicalPosition).mockImplementation(async (position) => {
        if (position.x === 500 && position.y === 666) {
          newerWriteStarted = true;
          await new Promise<void>(resolve => { finishNewerWrite = resolve; });
        }
      });
      // Windows with no Text scaling, as the newer-opening race: the page ratio is the monitor's scale.
      if (platform === "windows") vi.stubGlobal("devicePixelRatio", 1);
      try {
        // A prewarmed window, remounted so the size effect sees the ResizeObserver stub.
        act(() => root.unmount());
        root = createRoot(container);
        await act(async () => root.render(createElement(PalettePopoverWindow, { toolsetId: "core.art", prewarm: true, platform })));
        expect(resized.length).toBeGreaterThan(0);
        const swatch = { left: 500, top: 900, right: 522, bottom: 922 };
        await act(async () => bridge.content!({
          toolsetId: "core.art", kind: "artColor", effectKind: "shadow", openedAt: 1, generation: 1,
          anchor: { x: swatch.left, y: swatch.bottom + 4, rect: swatch }
        } as ToolsetPopoverContentPayload));
        // The reveal (252 x 187) is waiting on the monitor query.
        await vi.waitFor(() => expect(popoverWorkAreaAt).toHaveBeenCalled());
        // The content grows to 230 high before the query answers; the observer places it again.
        measured.mockReturnValue(box(230));
        act(() => resized.forEach(callback => callback()));
        await flush();
        // The changed measurement passed the Windows gate and sized the window before the query answers.
        if (platform === "windows") {
          expect(vi.mocked(setCurrentContentWindowSize).mock.lastCall).toEqual([{ width: 252, height: 230 }, 1]);
        }
        releaseArea();
        await vi.waitFor(() => expect(newerWriteStarted).toBe(true));
        await flush();
        const positions = () => vi.mocked(setCurrentWindowLogicalPosition).mock.calls.map(([position]) => position);
        // Flipped above the swatch at the older height would be y = 900 - 4 - 187.
        expect(positions()).not.toContainEqual({ x: 500, y: 709 });
        expect(showCurrentToolsetPopoverWindow).not.toHaveBeenCalled();
        if (dismiss) act(() => bridge.dismiss!());
        finishNewerWrite();
        await flush();
        await flush();
        expect(positions()).not.toContainEqual({ x: 500, y: 709 });
        expect(positions().at(-1)).toEqual({ x: 500, y: 666 });
        if (dismiss) expect(showCurrentToolsetPopoverWindow).not.toHaveBeenCalled();
        else expect(showCurrentToolsetPopoverWindow).toHaveBeenCalledTimes(1);
      } finally {
        measured.mockRestore();
        vi.mocked(setCurrentWindowLogicalPosition).mockImplementation(async () => undefined);
        vi.mocked(popoverWorkAreaAt).mockImplementation(async () => undefined);
        vi.unstubAllGlobals();
      }
    });
  });
  // The same race at its last boundary. The newest placement's `done` has settled and the reveal has
  // learned, inside its async helper, that it holds that placement; its own continuation resumes a
  // tick later. Something that runs in that tick (a dismissal, another resize of this opening) is
  // seen only by a synchronous check right before the show. The cases find that tick without
  // reaching into the product: a control opening settles the held write and counts the microtask
  // turns until the show call, and a fresh opening acts on the last of those turns.
  describe("a reveal at the boundary between its newest placement and the show", () => {
    const box = (height: number) =>
      ({ x: 0, y: 0, left: 0, top: 0, width: 252, height, right: 252, bottom: height, toJSON: () => ({}) } as DOMRect);
    const positions = () => vi.mocked(setCurrentWindowLogicalPosition).mock.calls.map(([position]) => position);
    const area = { left: 0, top: 0, right: 1920, bottom: 1040, scale: 1 };
    type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void; reject: (reason: Error) => void };
    const deferred = <T,>(): Deferred<T> => {
      let resolve: (value: T) => void = () => {};
      let reject: (reason: Error) => void = () => {};
      const promise = new Promise<T>((settle, fail) => { resolve = settle; reject = fail; });
      return { promise, resolve, reject };
    };
    // The most microtask turns any wait in these cases may take: the count loop and every wait for a
    // bridge call share it, so a skipped call fails the case instead of waiting for the test timeout.
    const MAX_TURNS = 1000;
    // A bridge mock's calls, in order: `started(n)` settles once the product has made call n and
    // gives the test that call's reply, which stays pending until the test settles it (or, given
    // `answer`, is already settled with it). `name` says which mock it is, for a call that never comes.
    const heldCalls = <T,>(name: string, answer?: () => T) => {
      const calls: Array<{ started: Deferred<void>; reply: Deferred<T>; began: boolean }> = [];
      const at = (index: number) => (calls[index] ??= { started: deferred<void>(), reply: deferred<T>(), began: false });
      let made = 0;
      return {
        call: () => {
          const held = at(made++);
          held.began = true;
          held.started.resolve();
          if (answer) held.reply.resolve(answer());
          return held.reply.promise;
        },
        started: async (index: number) => {
          const held = at(index);
          if (!held.began) {
            // Counts turns beside the wait; at the limit it fails the wait, from inside the caller's `act`.
            void (async () => {
              for (let turn = 0; turn < MAX_TURNS && !held.began; turn += 1) await Promise.resolve();
              if (!held.began) {
                held.started.reject(new Error(
                  `${name} call ${index} never came within ${MAX_TURNS} microtask turns`));
              }
            })();
          }
          await held.started.promise;
          return at(index).reply;
        }
      };
    };
    // Microtask turns only, one `await Promise.resolve()` each: no timer runs in these cases.
    const turns = async (count: number) => {
      for (let turn = 0; turn < count; turn += 1) await Promise.resolve();
    };
    const showCalls = () => vi.mocked(showCurrentToolsetPopoverWindow).mock.calls.length;
    let restoreMeasurement = () => {};
    afterEach(() => {
      restoreMeasurement();
      vi.mocked(setCurrentWindowLogicalPosition).mockImplementation(async () => undefined);
      vi.mocked(popoverWorkAreaAt).mockImplementation(async () => undefined);
      vi.mocked(setCurrentContentWindowSize).mockImplementation(async () => undefined);
      vi.mocked(showCurrentToolsetPopoverWindow).mockImplementation(async () => true);
      vi.unstubAllGlobals();
    });
    // Mounts a fresh prewarmed window on `platform`, opens the (500,900) swatch at 252 x 187, grows
    // it to 230 while the monitor query is pending, answers the query and leaves that resize's
    // (500,666) write held. Every monitor query and position write stays pending until the case
    // settles it; size writes and the show answer at once, and each call signals its start.
    async function raceToTheShow(platform: "macos" | "windows") {
      const resized: Array<() => void> = [];
      vi.stubGlobal("ResizeObserver", class {
        constructor(callback: () => void) { resized.push(callback); }
        observe() {}
        disconnect() {}
      });
      // Windows with no Text scaling, as the newer-opening race: the page ratio is the monitor's scale.
      if (platform === "windows") vi.stubGlobal("devicePixelRatio", 1);
      restoreMeasurement();
      const measured = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(box(187));
      restoreMeasurement = () => measured.mockRestore();
      const queries = heldCalls<typeof area>("monitor query");
      const writes = heldCalls<void>("position write");
      const sizes = heldCalls<void>("size write", () => undefined);
      const shows = heldCalls<boolean>("show", () => true);
      vi.mocked(popoverWorkAreaAt).mockClear().mockImplementation(() => queries.call());
      vi.mocked(setCurrentWindowLogicalPosition).mockClear().mockImplementation(() => writes.call());
      vi.mocked(setCurrentContentWindowSize).mockClear().mockImplementation(() => sizes.call());
      vi.mocked(showCurrentToolsetPopoverWindow).mockClear().mockImplementation(() => shows.call());
      // A prewarmed window, remounted so the size effect sees the ResizeObserver stub.
      act(() => root.unmount());
      root = createRoot(container);
      await act(async () => root.render(createElement(PalettePopoverWindow, { toolsetId: "core.art", prewarm: true, platform })));
      expect(resized.length).toBeGreaterThan(0);
      const swatch = { left: 500, top: 900, right: 522, bottom: 922 };
      // React commits the opening as the `act` ends; the reveal starts from that commit.
      await act(async () => bridge.content!({
        toolsetId: "core.art", kind: "artColor", effectKind: "shadow", openedAt: 1, generation: 1,
        anchor: { x: swatch.left, y: swatch.bottom + 4, rect: swatch }
      } as ToolsetPopoverContentPayload));
      expect(popoverWorkAreaAt).toHaveBeenCalled();
      // The reveal (252 x 187) is waiting on the monitor query.
      let firstQuery: Deferred<typeof area> | undefined;
      await act(async () => { firstQuery = await queries.started(0); });
      measured.mockReturnValue(box(230));
      await act(async () => {
        resized.forEach(callback => callback());
        // The changed measurement passed the Windows gate and sizes the window before the query answers.
        if (platform === "windows") await sizes.started(1);
      });
      if (platform === "windows") {
        expect(vi.mocked(setCurrentContentWindowSize).mock.lastCall).toEqual([{ width: 252, height: 230 }, 1]);
      }
      let resizeWrite: Deferred<void> | undefined;
      await act(async () => {
        firstQuery!.resolve(area);
        resizeWrite = await writes.started(0);
      });
      // The superseded reveal wrote nothing; the resize's write is under way and nothing has shown.
      expect(positions()).toEqual([{ x: 500, y: 666 }]);
      expect(showCalls()).toBe(0);
      return { resized, measured, queries, writes, sizes, shows, resizeWrite: resizeWrite! };
    }
    // Settles the held (500,666) write inside one async `act`, then lets one microtask turn pass at
    // a time until the show call, or until `atTurn` turns have passed. There, before any further
    // turn, `then` starts (its synchronous part runs at once) and the `act` waits for it. The control
    // opening and the fresh one share this loop, so the turns they count are the same turns.
    async function settleTheResizeWrite(write: Deferred<void>, atTurn = Number.POSITIVE_INFINITY,
      then: () => Promise<void> = async () => {}) {
      let counted = 0;
      let shownThen = -1;
      await act(async () => {
        write.resolve();
        while (counted < atTurn && showCalls() === 0 && counted < MAX_TURNS) {
          await Promise.resolve();
          counted += 1;
        }
        shownThen = showCalls();
        await then();
      });
      return { counted, shownThen };
    }
    // The control opening: the turn on which the show call lands once the resize's write settles.
    async function turnOfTheShow(platform: "macos" | "windows") {
      const { resizeWrite } = await raceToTheShow(platform);
      const { counted, shownThen } = await settleTheResizeWrite(resizeWrite);
      // The turn counted is the show's own: the show had landed when the count loop stopped.
      expect(shownThen).toBe(1);
      expect(showCalls()).toBe(1);
      expect(positions()).toEqual([{ x: 500, y: 666 }]);
      return counted;
    }

    it.each(["macos", "windows"] as const)("never shows a popover dismissed after the placement settles on %s", async (platform) => {
      const showTurn = await turnOfTheShow(platform);
      const { resizeWrite } = await raceToTheShow(platform);
      // On the last turn before the show the reveal already holds the newest placement: dismiss it.
      const { shownThen: shownAtDismissal } = await settleTheResizeWrite(resizeWrite, showTurn - 1, async () => {
        bridge.dismiss!();
        // As many turns again as the whole wait from the write to the show.
        await turns(showTurn);
      });
      expect(shownAtDismissal).toBe(0);
      expect(positions().at(-1)).toEqual({ x: 500, y: 666 });
      expect(showCurrentToolsetPopoverWindow).not.toHaveBeenCalled();
    });

    it.each(["macos", "windows"] as const)("waits for a resize queued after the placement settles, then shows once on %s", async (platform) => {
      const showTurn = await turnOfTheShow(platform);
      const { resized, measured, queries, writes, sizes, shows, resizeWrite } = await raceToTheShow(platform);
      let laterArea: Deferred<typeof area> | undefined;
      // On the last turn before the show the content grows again, to 260.
      const { shownThen: shownAtResize } = await settleTheResizeWrite(resizeWrite, showTurn - 1, async () => {
        measured.mockReturnValue(box(260));
        resized.forEach(callback => callback());
        // The later placement asks for the work area again; its reply stays held.
        laterArea = await queries.started(1);
        if (platform === "windows") await sizes.started(2);
      });
      expect(shownAtResize).toBe(0);
      expect(showCurrentToolsetPopoverWindow).not.toHaveBeenCalled();
      if (platform === "windows") {
        expect(vi.mocked(setCurrentContentWindowSize).mock.lastCall).toEqual([{ width: 252, height: 260 }, 1]);
      }
      // It writes 900 - 4 - 260 = 636, and that write stays held too.
      let laterWrite: Deferred<void> | undefined;
      await act(async () => {
        laterArea!.resolve(area);
        laterWrite = await writes.started(1);
      });
      expect(positions().at(-1)).toEqual({ x: 500, y: 636 });
      expect(showCurrentToolsetPopoverWindow).not.toHaveBeenCalled();
      await act(async () => {
        laterWrite!.resolve();
        await shows.started(0);
        // As many turns again as the whole wait from a write to the show: no second show follows.
        await turns(showTurn);
      });
      expect(showCurrentToolsetPopoverWindow).toHaveBeenCalledTimes(1);
      const laterWriteCall = vi.mocked(setCurrentWindowLogicalPosition).mock.invocationCallOrder.at(-1)!;
      expect(vi.mocked(showCurrentToolsetPopoverWindow).mock.invocationCallOrder[0]).toBeGreaterThan(laterWriteCall);
      expect(positions().at(-1)).toEqual({ x: 500, y: 636 });
      expect(positions()).not.toContainEqual({ x: 500, y: 709 });
    });
  });
  // The hand port of the work-area query (the release keeps its own work-area helper unchanged),
  // against the real window-manager module and a mocked native side.
  it("asks the native side for the owning toolset's work area and scale, with fallbacks", async () => {
    const actual = await vi.importActual<typeof import("./window-manager")>("./window-manager");
    const answers = { boundsAt: vi.fn(), ownWorkArea: vi.fn() };
    const invoked = vi.fn(async (command: string, payload: unknown) => {
      if (command === "monitor_logical_bounds_at") return answers.boundsAt(payload);
      if (command === "current_window_logical_work_area") return answers.ownWorkArea();
    });
    expect(await actual.popoverWorkAreaAt(1511, 1193, "core.art")).toBeUndefined();
    mockWindows("toolset-core-art-popover");
    mockIPC(invoked);
    try {
      const bounds = { left: 0, top: 0, right: 2304, bottom: 1440 };
      const workArea = { left: 0, top: 0, right: 2304, bottom: 1296 };
      answers.ownWorkArea.mockResolvedValue({ left: -1920, top: 24, right: 0, bottom: 1040 });
      // The nested work area, with the monitor's scale.
      answers.boundsAt.mockResolvedValue({ ...bounds, workArea, scale: 1.25 });
      expect(await actual.popoverWorkAreaAt(1511, 1193, "core.art")).toEqual({ ...workArea, scale: 1.25 });
      expect(invoked).toHaveBeenCalledWith("monitor_logical_bounds_at", { x: 1511, y: 1193, toolsetId: "core.art" });
      expect(answers.boundsAt).toHaveBeenLastCalledWith({ x: 1511, y: 1193, toolsetId: "core.art" });
      expect(answers.ownWorkArea).not.toHaveBeenCalled();
      // No usable nested work area: the whole monitor; no usable scale: none.
      answers.boundsAt.mockResolvedValue({ ...bounds, workArea: { left: 0 }, scale: 0 });
      expect(await actual.popoverWorkAreaAt(10, 20, "core.main")).toEqual(bounds);
      answers.boundsAt.mockResolvedValue({ ...bounds, scale: Number.NaN });
      expect(await actual.popoverWorkAreaAt(10, 20, "core.main")).toEqual(bounds);
      answers.boundsAt.mockResolvedValue({ ...bounds, scale: 2 });
      expect(await actual.popoverWorkAreaAt(10, 20, "core.main")).toEqual({ ...bounds, scale: 2 });
      expect(answers.ownWorkArea).not.toHaveBeenCalled();
      // No monitor under the point, or the query fails: this window's own work area at its scale.
      vi.stubGlobal("devicePixelRatio", 1.5);
      answers.boundsAt.mockResolvedValue(null);
      expect(await actual.popoverWorkAreaAt(9000, 0, "core.art")).toEqual({ left: -1920, top: 24, right: 0, bottom: 1040, estimatedScale: 1.5 });
      answers.boundsAt.mockRejectedValue(new Error("no monitor"));
      expect(await actual.popoverWorkAreaAt(9000, 0, "core.art")).toEqual({ left: -1920, top: 24, right: 0, bottom: 1040, estimatedScale: 1.5 });
      expect(answers.ownWorkArea).toHaveBeenCalledTimes(2);
      // Both fail: undefined.
      answers.ownWorkArea.mockRejectedValue(new Error("no monitor"));
      expect(await actual.popoverWorkAreaAt(9000, 0, "core.art")).toBeUndefined();
    } finally {
      clearMocks();
      vi.unstubAllGlobals();
    }
  });
});

// linux-hidpi-scale, review of 393957a7: KDE on XWayland at 150%, GTK's scale 1 (logical = physical).
describe("Linux popovers at a fractional scale", () => {
  let container: HTMLDivElement;
  let root: Root;
  const measure = (css: { width: number; height: number }) => vi.spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockReturnValue({ x: 0, y: 0, left: 0, top: 0, ...css, right: css.width, bottom: css.height, toJSON: () => ({}) } as DOMRect);
  const sizes = () => vi.mocked(setCurrentWindowLogicalSize).mock.calls.map(([size]) => size);
  const positions = () => vi.mocked(setCurrentWindowLogicalPosition).mock.calls.map(([position]) => position);
  const shell = () => container.querySelector<HTMLElement>(".palette-popover-shell")!;
  const flush = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(popoverWorkAreaAt).mockResolvedValue(undefined);
    container = document.createElement("div"); document.body.append(container);
    root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.useRealTimers(); });

  // A 180 x 438 CSS flyout at 150% on a 1280 x 600 work area got a 270 x 657 window and lost its
  // bottom 57 px. Capped to the work area, its content scrolls inside the shell.
  const tallFlyout = (contentScale?: number): ToolsetPopoverContentPayload => ({
    toolsetId: "core.main", kind: "flyout", openedAt: 1, generation: 1,
    anchor: { x: 100, y: 40, flipY: 10, rect: { left: 100, top: 14, right: 136, bottom: 34 },
      ...(contentScale === undefined ? {} : { linuxContentScale: contentScale }) },
    flyout: { flyoutId: "shapes", title: "Shapes", commands: Array.from({ length: 16 }, (_, index) => ({
      id: `shape-${index}`, title: `Shape ${index}`, enabled: true, active: false
    })) }
  });
  it("caps a flyout taller than the work area to it at 150%, and lets its content scroll", async () => {
    vi.mocked(popoverWorkAreaAt).mockResolvedValue({ left: 0, top: 0, right: 1280, bottom: 600, scale: 1 });
    measure({ width: 180, height: 438 });
    await act(async () => root.render(createElement(PalettePopoverWindow,
      { toolsetId: "core.main", kind: "flyout", prewarm: true, platform: "linux" })));
    // The hidden placeholder sized itself on mount; only the opening's sizes count here.
    vi.mocked(setCurrentWindowLogicalSize).mockClear();
    await act(async () => bridge.content!(tallFlyout(1.5)));
    await flush();
    expect(sizes().length).toBeGreaterThan(0);
    for (const size of sizes()) expect(size).toEqual({ width: 270, height: 600 });
    for (const position of positions()) {
      expect(position.y).toBeGreaterThanOrEqual(0);
      expect(position.y + 600).toBeLessThanOrEqual(600);
    }
    expect(showCurrentToolsetPopoverWindow).toHaveBeenCalledOnce();
    // 400 CSS px tall (600 px at 1.5), scrolling the rest; the width fits and is left alone.
    expect(shell().style.maxHeight).toBe("400px");
    expect(shell().style.overflowY).toBe("auto");
    expect(shell().style.maxWidth).toBe("");
    // Every item is reachable: the shell scrolls, and the popover's scroll guard leaves it scrolled.
    shell().scrollTop = 38;
    await act(async () => shell().dispatchEvent(new Event("scroll")));
    expect(shell().scrollTop).toBe(38);
    // Another scroll (a scrolled document) is still reset, and the next opening starts unscrolled.
    document.documentElement.scrollTop = 12;
    await act(async () => document.dispatchEvent(new Event("scroll")));
    expect(document.documentElement.scrollTop).toBe(0);
    expect(shell().scrollTop).toBe(38);
    measure({ width: 180, height: 120 });
    await act(async () => bridge.content!({ ...tallFlyout(1.5), openedAt: 2, generation: 2 }));
    await flush();
    expect(shell().style.maxHeight).toBe("");
    expect(shell().scrollTop).toBe(0);
    expect(sizes().at(-1)).toEqual({ width: 270, height: 180 });
  });

  it("caps nothing at 100%, as before", async () => {
    vi.mocked(popoverWorkAreaAt).mockResolvedValue({ left: 0, top: 0, right: 1280, bottom: 400, scale: 1 });
    measure({ width: 180, height: 438 });
    await act(async () => root.render(createElement(PalettePopoverWindow,
      { toolsetId: "core.main", kind: "flyout", prewarm: true, platform: "linux" })));
    vi.mocked(setCurrentWindowLogicalSize).mockClear();
    await act(async () => bridge.content!(tallFlyout()));
    await flush();
    for (const size of sizes()) expect(size).toEqual({ width: 180, height: 438 });
    expect(shell().style.maxHeight).toBe("");
  });

  // linux-main-size r4 review of e8c2562b: a slow work-area reply for an earlier, taller opening
  // arrived after a shorter one opened in the same window and wrote 270 x 600 and its height cap
  // over the new 270 x 180 frame.
  it("drops a late work-area reply for an earlier opening, open or closed", async () => {
    const area = { left: 0, top: 0, right: 1280, bottom: 600, scale: 1 };
    let answerOld!: (value: typeof area) => void;
    measure({ width: 180, height: 438 });
    await act(async () => root.render(createElement(PalettePopoverWindow,
      { toolsetId: "core.main", kind: "flyout", prewarm: true, platform: "linux" })));
    vi.mocked(setCurrentWindowLogicalSize).mockClear();
    vi.mocked(setCurrentWindowLogicalPosition).mockClear();
    vi.mocked(popoverWorkAreaAt).mockReset()
      .mockImplementationOnce(() => new Promise(resolve => { answerOld = resolve; }))
      .mockResolvedValue(area);
    await act(async () => bridge.content!(tallFlyout(1.5)));
    await flush();
    expect(sizes()).toEqual([]);
    measure({ width: 180, height: 120 });
    await act(async () => bridge.content!({ ...tallFlyout(1.5), openedAt: 2, generation: 2 }));
    await flush();
    expect(sizes().at(-1)).toEqual({ width: 270, height: 180 });
    const settled = { sizes: sizes().length, positions: positions().length };
    await act(async () => answerOld(area));
    await flush();
    expect(sizes().length).toBe(settled.sizes);
    expect(positions().length).toBe(settled.positions);
    expect(sizes().at(-1)).toEqual({ width: 270, height: 180 });
    expect(shell().style.maxHeight).toBe("");
    expect(shell().style.overflowY).toBe("");

    // Closed while the reply is out: it changes nothing when it comes.
    vi.mocked(popoverWorkAreaAt).mockReset()
      .mockImplementationOnce(() => new Promise(resolve => { answerOld = resolve; }))
      .mockResolvedValue(area);
    measure({ width: 180, height: 438 });
    await act(async () => bridge.content!({ ...tallFlyout(1.5), openedAt: 3, generation: 3 }));
    await flush();
    const beforeClose = { sizes: sizes().length, positions: positions().length };
    await act(async () => bridge.dismiss!());
    await flush();
    await act(async () => answerOld(area));
    await flush();
    expect(sizes().length).toBe(beforeClose.sizes);
    expect(positions().length).toBe(beforeClose.positions);
    expect(shell().style.maxHeight).toBe("");
  });

  // linux-main-size r5: fitToWorkArea checks its opening before it returns, but the reveal resumes a
  // tick later; a dismissal or a newer opening in that gap must still stop the 270 x 600 write.
  const interruptAfterCap = (interrupt: () => void) => {
    const style = shell().style;
    Object.defineProperty(style, "maxHeight", { configurable: true, get: () => "", set: (value: string) => {
      delete (style as unknown as Record<string, unknown>).maxHeight;
      style.maxHeight = value;
      queueMicrotask(interrupt);
    } });
  };
  const tallSizes = () => sizes().filter(size => size.width === 270 && size.height === 600);
  it("writes no size for an opening dismissed between the work-area check and the write", async () => {
    vi.mocked(popoverWorkAreaAt).mockResolvedValue({ left: 0, top: 0, right: 1280, bottom: 600, scale: 1 });
    measure({ width: 180, height: 438 });
    await act(async () => root.render(createElement(PalettePopoverWindow,
      { toolsetId: "core.main", kind: "flyout", prewarm: true, platform: "linux" })));
    vi.mocked(setCurrentWindowLogicalSize).mockClear();
    vi.mocked(setCurrentWindowLogicalPosition).mockClear();
    interruptAfterCap(() => bridge.dismiss!());
    await act(async () => bridge.content!(tallFlyout(1.5)));
    await flush();
    expect(sizes()).toEqual([]);
    expect(positions()).toEqual([]);
    expect(showCurrentToolsetPopoverWindow).not.toHaveBeenCalled();
  });

  it("writes no size for an opening replaced between the work-area check and the write", async () => {
    vi.mocked(popoverWorkAreaAt).mockResolvedValue({ left: 0, top: 0, right: 1280, bottom: 600, scale: 1 });
    measure({ width: 180, height: 438 });
    await act(async () => root.render(createElement(PalettePopoverWindow,
      { toolsetId: "core.main", kind: "flyout", prewarm: true, platform: "linux" })));
    vi.mocked(setCurrentWindowLogicalSize).mockClear();
    interruptAfterCap(() => {
      measure({ width: 180, height: 120 });
      bridge.content!({ ...tallFlyout(1.5), openedAt: 2, generation: 2 });
    });
    await act(async () => bridge.content!(tallFlyout(1.5)));
    await flush();
    expect(tallSizes()).toEqual([]);
    expect(sizes().at(-1)).toEqual({ width: 270, height: 180 });
  });

  it("does not retry a rejected size write once a newer opening replaced it", async () => {
    vi.mocked(popoverWorkAreaAt).mockResolvedValue({ left: 0, top: 0, right: 1280, bottom: 600, scale: 1 });
    measure({ width: 180, height: 438 });
    await act(async () => root.render(createElement(PalettePopoverWindow,
      { toolsetId: "core.main", kind: "flyout", prewarm: true, platform: "linux" })));
    vi.mocked(setCurrentWindowLogicalSize).mockClear();
    const rejecters: Array<(error: Error) => void> = [];
    vi.mocked(setCurrentWindowLogicalSize).mockImplementation((size) => size.height === 600
      ? new Promise<void>((_, reject) => { rejecters.push(reject); }) : Promise.resolve());
    await act(async () => bridge.content!(tallFlyout(1.5)));
    await flush();
    const written = tallSizes().length;
    expect(written).toBeGreaterThan(0);
    measure({ width: 180, height: 120 });
    await act(async () => bridge.content!({ ...tallFlyout(1.5), openedAt: 2, generation: 2 }));
    await flush();
    await act(async () => { for (const reject of rejecters) reject(new Error("busy")); });
    await flush();
    expect(tallSizes().length).toBe(written);
    expect(sizes().at(-1)).toEqual({ width: 270, height: 180 });
  });

  // Art's color picker opened before its one-second prewarm: Rust builds the window cold, and it
  // revealed its 310 x 220 placeholder at once, unscaled and unplaced (465 x 330 needed at 150%).
  it("reveals a cold picker only with the palette's content, sized and placed", async () => {
    vi.useFakeTimers();
    vi.mocked(popoverWorkAreaAt).mockResolvedValue({ left: 0, top: 0, right: 1680, bottom: 981, scale: 1 });
    measure({ width: 310, height: 220 });
    await act(async () => root.render(createElement(PalettePopoverWindow, { toolsetId: "core.art", platform: "linux" })));
    expect(showCurrentToolsetPopoverWindow).not.toHaveBeenCalled();
    // The safety net asks the palette again instead of showing the placeholder.
    const asked = vi.mocked(requestToolsetPopoverContent).mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    expect(showCurrentToolsetPopoverWindow).not.toHaveBeenCalled();
    expect(vi.mocked(requestToolsetPopoverContent).mock.calls.length).toBe(asked + 1);
    // Sizing the hidden placeholder shows nothing; only the opening's sizes count here.
    vi.mocked(setCurrentWindowLogicalSize).mockClear();
    vi.mocked(setCurrentWindowLogicalPosition).mockClear();
    // Hold both writes, so the reveal is checked against their completion, not their start.
    const heldSizes: Array<() => void> = [];
    const heldPositions: Array<() => void> = [];
    vi.mocked(setCurrentWindowLogicalSize).mockImplementationOnce(() => new Promise<void>(resolve => { heldSizes.push(resolve); }));
    vi.mocked(setCurrentWindowLogicalPosition).mockImplementationOnce(() => new Promise<void>(resolve => { heldPositions.push(resolve); }));
    const swatch = { left: 400, top: 100, right: 433, bottom: 133 };
    await act(async () => bridge.content!({ toolsetId: "core.art", kind: "artColor", openedAt: 1, generation: 1,
      anchor: { x: 400, y: 139, flipY: 94, rect: swatch, linuxContentScale: 1.5 } } as ToolsetPopoverContentPayload));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    // Not revealed while the size write is pending, even once any position write already started
    // has completed.
    expect(heldSizes).toHaveLength(1);
    await act(async () => { for (const resolve of heldPositions.splice(0)) resolve(); await vi.advanceTimersByTimeAsync(0); });
    expect(showCurrentToolsetPopoverWindow).not.toHaveBeenCalled();
    await act(async () => { heldSizes.shift()!(); await vi.advanceTimersByTimeAsync(0); });
    // Sized, but not revealed while the position write is pending.
    expect(heldPositions).toHaveLength(1);
    expect(showCurrentToolsetPopoverWindow).not.toHaveBeenCalled();
    await act(async () => { heldPositions.shift()!(); await vi.advanceTimersByTimeAsync(0); });
    // Revealed exactly once, after both writes completed.
    expect(showCurrentToolsetPopoverWindow).toHaveBeenCalledOnce();
    expect(heldSizes).toEqual([]);
    expect(heldPositions).toEqual([]);
    expect(sizes()).toEqual([{ width: 465, height: 330 }]);
    expect(positions()).toEqual([{ x: 400, y: 139 }]);
    // Nothing more from the safety net once the content is in.
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(vi.mocked(requestToolsetPopoverContent).mock.calls.length).toBe(asked + 1);
    expect(showCurrentToolsetPopoverWindow).toHaveBeenCalledOnce();
  });

  it("still opens, placed, when one reading or write fails, and opens at its anchor when every reading fails", async () => {
    const area = { left: 0, top: 0, right: 1680, bottom: 981, scale: 1 };
    vi.mocked(popoverWorkAreaAt).mockResolvedValueOnce(undefined).mockResolvedValue(area);
    vi.mocked(setCurrentWindowLogicalPosition).mockRejectedValueOnce(new Error("busy"));
    measure({ width: 310, height: 220 });
    await act(async () => root.render(createElement(PalettePopoverWindow, { toolsetId: "core.art", prewarm: true, platform: "linux" })));
    vi.mocked(setCurrentWindowLogicalSize).mockClear();
    // A swatch near the work area's bottom: placed, the picker flips above it.
    const swatch = { left: 400, top: 900, right: 433, bottom: 933 };
    const anchor = { x: 400, y: 939, flipY: 894, rect: swatch, linuxContentScale: 1.5 };
    await act(async () => bridge.content!({ toolsetId: "core.art", kind: "artColor", openedAt: 1, generation: 1, anchor } as ToolsetPopoverContentPayload));
    await flush();
    expect(showCurrentToolsetPopoverWindow).toHaveBeenCalledOnce();
    expect(positions()).toEqual([{ x: 400, y: 564 }, { x: 400, y: 564 }]);
    // Every reading fails: the popover still opens, at its anchor.
    vi.mocked(popoverWorkAreaAt).mockReset().mockResolvedValue(undefined);
    await act(async () => bridge.content!({ toolsetId: "core.art", kind: "artColor", openedAt: 2, generation: 2, anchor } as ToolsetPopoverContentPayload));
    await flush();
    expect(showCurrentToolsetPopoverWindow).toHaveBeenCalledTimes(2);
    expect(positions().at(-1)).toEqual({ x: 400, y: 939 });
    expect(popoverWorkAreaAt).toHaveBeenCalledTimes(2);
  });

  it("reveals a cold picker at 100% as soon as its content arrives, with no reading added", async () => {
    vi.mocked(popoverWorkAreaAt).mockResolvedValue({ left: 0, top: 0, right: 1680, bottom: 981, scale: 1 });
    measure({ width: 310, height: 220 });
    await act(async () => root.render(createElement(PalettePopoverWindow, { toolsetId: "core.art", platform: "linux" })));
    vi.mocked(setCurrentWindowLogicalSize).mockClear();
    const swatch = { left: 400, top: 100, right: 433, bottom: 133 };
    await act(async () => bridge.content!({ toolsetId: "core.art", kind: "artColor", openedAt: 1, generation: 1,
      anchor: { x: 400, y: 139, flipY: 94, rect: swatch } } as ToolsetPopoverContentPayload));
    await flush();
    expect(showCurrentToolsetPopoverWindow).toHaveBeenCalledOnce();
    expect(sizes()).toEqual([{ width: 310, height: 220 }]);
    expect(popoverWorkAreaAt).toHaveBeenCalledOnce();
  });
});
