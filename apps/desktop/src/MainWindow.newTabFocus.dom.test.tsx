// @vitest-environment jsdom
// A tab-strip button (+, a tab, a close button) may hold focus, by mouse (Windows) or keyboard. A press on the
// page then hands focus to the canvas, so Enter finishes a polyline instead of pressing the button again.
// Mousedown on the strip is never cancelled, so a focused settings field still blurs. jsdom never moves focus
// itself, so presses copy the browser: focus the target unless mousedown was cancelled.
// Same shared code on macOS, Windows and Linux; the platform is passed in.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MainWindow } from "./MainWindow";
import { createPhase4Document } from "./documentWorkflow";
import { MemoryStorage } from "./testSupport/memoryStorage";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@scena/react-ruler", () => ({ default: () => <canvas /> }));
class TestResizeObserver { observe() {} unobserve() {} disconnect() {} }

let container: HTMLDivElement;
let root: Root;

/** A real mouse press: mousedown, then focus unless cancelled (what Windows does), then click. */
async function mousePress(target: HTMLElement) {
  const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 });
  await act(async () => { target.dispatchEvent(down); });
  if (!down.defaultPrevented) target.focus();
  await act(async () => { target.click(); });
  return down;
}

async function pagePress(container: HTMLElement, x: number, y: number) {
  const page = container.querySelector<HTMLElement>(".page") ?? container.querySelector<HTMLElement>(".canvas-region")!;
  const down = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: x, clientY: y });
  Object.defineProperties(down, { pointerId: { value: 1 }, pointerType: { value: "mouse" }, isPrimary: { value: true } });
  await act(async () => { page.dispatchEvent(down); });
  const up = new MouseEvent("pointerup", { bubbles: true, cancelable: true, button: 0, buttons: 0, clientX: x, clientY: y });
  Object.defineProperties(up, { pointerId: { value: 1 }, pointerType: { value: "mouse" }, isPrimary: { value: true } });
  await act(async () => { page.dispatchEvent(up); });
}

/** Enter on the focused element; a button also gets the browser's click on Enter. */
async function pressEnter() {
  const target = document.activeElement as HTMLElement;
  const keydown = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  await act(async () => { target.dispatchEvent(keydown); });
  if (!keydown.defaultPrevented && target instanceof HTMLButtonElement) await act(async () => { target.click(); });
}

describe.each(["macos", "windows", "linux"] as const)("tab strip focus on %s", platform => {
  beforeEach(async () => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    HTMLElement.prototype.setPointerCapture ??= () => {};
    HTMLElement.prototype.releasePointerCapture ??= () => {};
    HTMLElement.prototype.hasPointerCapture ??= () => false;
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    await act(async () => root.render(<MainWindow initialDocument={createPhase4Document("Tab focus")}
      initialActiveToolCommandId="tool.art.polyline" initialPaletteMode="hidden" initialRulersVisible={false}
      nativePalette={false} shortcutPlatform={platform} />));
  });
  afterEach(async () => {
    await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  });

  beforeEach(() => {
    // jsdom has no layout; give the canvas a size so a press inside it counts as a drawing press.
    const canvas = container.querySelector<HTMLElement>(".canvas-region")!;
    Object.defineProperty(canvas, "clientWidth", { configurable: true, value: 1000 });
    Object.defineProperty(canvas, "clientHeight", { configurable: true, value: 800 });
  });

  const tabCount = () => container.querySelectorAll('[role="tab"]').length;
  const drawing = () => container.querySelector('[data-polyline-art-preview-layer="true"]') !== null;
  const plus = () => container.querySelector<HTMLButtonElement>('button[aria-label="New tab"]')!;
  const firstTab = () => container.querySelector<HTMLButtonElement>('[role="tab"]')!;
  const closeButton = () => container.querySelector<HTMLButtonElement>(".document-tab-close")!;

  /** Polyline tool, button focused (by mouse or keyboard), two page points, then Enter. */
  async function finishWithFocusOn(focusButton: () => HTMLButtonElement) {
    await act(async () => { focusButton().focus(); });
    expect(document.activeElement).toBe(focusButton());
    await pagePress(container, 300, 300);
    expect(document.activeElement).not.toBe(focusButton());
    await pagePress(container, 400, 350);
    expect(drawing()).toBe(true);
    const before = tabCount();
    await pressEnter();
    expect(drawing()).toBe(false);
    expect(tabCount()).toBe(before);
  }

  it("focus on + by keyboard: page presses then Enter finish the polyline, no tab opens", async () => {
    await finishWithFocusOn(plus);
  });

  it("focus on + by mouse: page presses then Enter finish the polyline, no tab opens", async () => {
    const down = await mousePress(plus());
    expect(down.defaultPrevented).toBe(false);
    expect(tabCount()).toBe(2);
    expect(document.activeElement).toBe(plus());
    await pagePress(container, 300, 300);
    await pagePress(container, 400, 350);
    expect(document.activeElement).not.toBe(plus());
    expect(drawing()).toBe(true);
    await pressEnter();
    expect(drawing()).toBe(false);
    expect(tabCount()).toBe(2);
  });

  it("a focused tab button gives up focus on a page press; Enter finishes the polyline", async () => {
    await finishWithFocusOn(firstTab);
  });

  it("a focused tab close button gives up focus on a page press; Enter finishes the polyline", async () => {
    await finishWithFocusOn(closeButton);
  });

  it("a press on a tab does not cancel mousedown, so a focused settings field blurs", async () => {
    const field = document.createElement("input"); container.append(field); field.focus();
    expect(document.activeElement).toBe(field);
    const down = await mousePress(firstTab());
    expect(down.defaultPrevented).toBe(false);
    expect(document.activeElement).not.toBe(field);
  });

  it("focus in a text field is not taken by a page press", async () => {
    const field = document.createElement("input"); container.append(field); field.focus();
    await pagePress(container, 300, 300);
    expect(document.activeElement).toBe(field);
  });
});
