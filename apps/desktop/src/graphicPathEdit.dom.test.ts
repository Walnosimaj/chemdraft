// @vitest-environment jsdom

import { applyPatch, type ChemDraftDocument, type GraphicObject } from "@chemdraft/chem-core";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MainWindow, type MainWindowProps } from "./MainWindow";
import {
  applyNativeArtLineToolAtPoint,
  applyNativeTemplateToolAtPoint,
  createPhase4Document,
  insertNativeArtGraphicObject,
  insertNativeTextObject,
  createMechanismArrowBetween,
  nativeGraphicPathEditPoints,
  updateNativeGraphicPathHandle
} from "./documentWorkflow";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type DebugArtResult = ReturnType<NonNullable<Window["__CHEMDRAFT_AGENT__"]>["debugArtObject"]>;

const pageRect = {
  x: 0,
  y: 0,
  left: 0,
  top: 0,
  right: 792,
  bottom: 612,
  width: 792,
  height: 612,
  toJSON: () => ({})
} as DOMRect;

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe("graphic path direct editing interactions", () => {
  let container: HTMLDivElement;
  let root: Root;
  let originalResizeObserver: typeof ResizeObserver | undefined;
  let originalRequestAnimationFrame: typeof requestAnimationFrame | undefined;
  let originalCancelAnimationFrame: typeof cancelAnimationFrame | undefined;

  const captures = new Map<number, Element>();
  let captureSets: Array<{ owner: Element; pointerId: number }> = [];
  let captureReleases: Array<{ owner: Element; pointerId: number }> = [];
  let historyBefore: { past: ChemDraftDocument[]; future: ChemDraftDocument[] };
  const originalCaptureMethods = {
    set: Element.prototype.setPointerCapture,
    release: Element.prototype.releasePointerCapture,
    has: Element.prototype.hasPointerCapture
  };

  beforeEach(() => {
    originalResizeObserver = globalThis.ResizeObserver;
    originalRequestAnimationFrame = globalThis.requestAnimationFrame;
    originalCancelAnimationFrame = globalThis.cancelAnimationFrame;
    globalThis.ResizeObserver = TestResizeObserver as unknown as typeof ResizeObserver;
    globalThis.requestAnimationFrame = (callback: FrameRequestCallback) => window.setTimeout(() => callback(Date.now()), 0);
    globalThis.cancelAnimationFrame = (handle: number) => window.clearTimeout(handle);
    captures.clear();
    captureSets = [];
    captureReleases = [];
    // Use Element so SVG object owners are covered too. Reject releasing from the wrong owner.
    Element.prototype.setPointerCapture = function(pointerId) {
      captures.set(pointerId, this);
      captureSets.push({ owner: this, pointerId });
    };
    Element.prototype.releasePointerCapture = function(pointerId) {
      expect(captures.get(pointerId)).toBe(this);
      captures.delete(pointerId);
      captureReleases.push({ owner: this, pointerId });
    };
    Element.prototype.hasPointerCapture = function(pointerId) { return captures.get(pointerId) === this; };
    window.history.replaceState(null, "", "/?agentBridge=1&artStyleQa=0");

    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    Element.prototype.setPointerCapture = originalCaptureMethods.set;
    Element.prototype.releasePointerCapture = originalCaptureMethods.release;
    Element.prototype.hasPointerCapture = originalCaptureMethods.has;
    window.history.replaceState(null, "", "/");
    delete window.__CHEMDRAFT_AGENT__;
    if (originalResizeObserver) {
      globalThis.ResizeObserver = originalResizeObserver;
    } else {
      Reflect.deleteProperty(globalThis, "ResizeObserver");
    }
    if (originalRequestAnimationFrame) {
      globalThis.requestAnimationFrame = originalRequestAnimationFrame;
    } else {
      Reflect.deleteProperty(globalThis, "requestAnimationFrame");
    }
    if (originalCancelAnimationFrame) {
      globalThis.cancelAnimationFrame = originalCancelAnimationFrame;
    } else {
      Reflect.deleteProperty(globalThis, "cancelAnimationFrame");
    }
  });

  async function renderMainWindow(
    initialDocument: ChemDraftDocument,
    options: Pick<MainWindowProps, "initialActiveToolCommandId" | "initialPaletteMode" | "nativePalette"> = {}
  ) {
    await act(async () => {
      root.render(createElement(MainWindow, {
        initialDocument,
        initialActiveToolCommandId: options.initialActiveToolCommandId,
        initialCrosshairsVisible: false,
        initialPaletteMode: options.initialPaletteMode ?? "hidden",
        initialRulersVisible: false,
        nativePalette: options.nativePalette ?? true
      }));
    });
    const page = pageElement();
    page.getBoundingClientRect = () => pageRect;
    await act(async () => {
      await Promise.resolve();
    });
  }

  function pageElement(): HTMLElement {
    const page = container.querySelector<HTMLElement>(".page");
    if (!page) {
      throw new Error("Expected rendered page.");
    }
    return page;
  }

  function objectElement(objectId: string): HTMLElement {
    const object = container.querySelector<HTMLElement>(`[data-object-id="${objectId}"]`);
    if (!object) {
      throw new Error(`Expected rendered object ${objectId}.`);
    }
    return object;
  }

  function objectControls(objectId: string): HTMLElement {
    // Edit chrome is deliberately outside the object's paint stacking context.
    return container.querySelector<HTMLElement>(`[data-object-controls="${objectId}"]`) ?? objectElement(objectId);
  }

  function pathHandle(handle: "start" | "middle" | "end"): HTMLButtonElement {
    const button = container.querySelector<HTMLButtonElement>(`[data-graphic-path-handle="${handle}"]`);
    if (!button) {
      throw new Error(`Expected ${handle} path handle.`);
    }
    return button;
  }

  function markerHandle(handle: "markerStart" | "markerEnd"): HTMLButtonElement {
    const button = container.querySelector<HTMLButtonElement>(`[data-graphic-marker-handle="${handle}"]`);
    if (!button) {
      throw new Error(`Expected ${handle} marker handle.`);
    }
    return button;
  }

  function gradientHandle(handle: "start" | "end" | "center" | "radius" | "focus"): HTMLButtonElement {
    const button = container.querySelector<HTMLButtonElement>(`[data-graphic-gradient-handle="${handle}"]`);
    if (!button) {
      throw new Error(`Expected ${handle} gradient handle.`);
    }
    return button;
  }

  function pathNodeHandle(index: number): HTMLButtonElement {
    const button = container.querySelector<HTMLButtonElement>(`[data-graphic-path-node-index="${index}"]`);
    if (!button) {
      throw new Error(`Expected path node ${index} handle.`);
    }
    return button;
  }

  function resizeHandle(corner: "top-left" | "top-right" | "bottom-left" | "bottom-right"): HTMLButtonElement {
    const button = container.querySelector<HTMLButtonElement>(`[data-object-resize-corner="${corner}"]`);
    if (!button) {
      throw new Error(`Expected ${corner} resize handle.`);
    }
    return button;
  }

  function debugArtObject(objectId: string): Extract<DebugArtResult, { ok: true }> {
    const bridge = window.__CHEMDRAFT_AGENT__;
    if (!bridge) {
      throw new Error("Expected agent bridge.");
    }
    const result = bridge.debugArtObject(objectId);
    if (!result.ok) {
      throw new Error(result.error);
    }
    return result;
  }

  function pathD(selector: ".graphic-glyph-hit-target" | ".graphic-glyph-path"): string {
    const path = container.querySelector<SVGElement>(selector);
    const d = path?.getAttribute("d");
    if (!d) {
      throw new Error(`Expected ${selector} path d.`);
    }
    return d;
  }

  function pathHandleLocalPosition(handle: "start" | "middle" | "end"): { left: string; top: string } {
    const button = pathHandle(handle);
    return {
      left: button.style.left,
      top: button.style.top
    };
  }

  function expectPositionUsesPageScale(element: HTMLElement) {
    expect(element.style.left).toContain("var(--page-scale)");
    expect(element.style.top).toContain("var(--page-scale)");
  }

  function expectFrameUsesPlanBounds(element: HTMLElement, plan: Extract<DebugArtResult, { ok: true }>["plan"]) {
    expect(element.style.left).toBe(`calc(${plan.frameBounds.x}px * var(--page-scale))`);
    expect(element.style.top).toBe(`calc(${plan.frameBounds.y}px * var(--page-scale))`);
    expect(element.style.width).toBe(`calc(${plan.frameBounds.width}px * var(--page-scale))`);
    expect(element.style.height).toBe(`calc(${plan.frameBounds.height}px * var(--page-scale))`);
  }

  function expectProjectedPointShift(
    actual: { x: number; y: number } | undefined,
    before: { x: number; y: number },
    dx: number,
    dy: number
  ) {
    expect(actual?.x).toBeCloseTo(before.x + dx, 3);
    expect(actual?.y).toBeCloseTo(before.y + dy, 3);
  }

  function expectProjectedPointPinned(
    actual: { x: number; y: number } | undefined,
    before: { x: number; y: number },
    tolerance = 0.75
  ) {
    expect(Math.hypot(
      (actual?.x ?? 0) - before.x,
      (actual?.y ?? 0) - before.y
    )).toBeLessThan(tolerance);
  }

  async function waitPastDoublePressWindow() {
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 410));
    });
  }

  async function flushScheduledPreview() {
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });
  }

  function graphicById(document: ChemDraftDocument, objectId: string): GraphicObject {
    const object = document.pages.flatMap((page) => page.objects).find((candidate) => candidate.id === objectId);
    if (object?.type !== "graphic") {
      throw new Error(`Expected graphic object ${objectId}.`);
    }
    return object;
  }

  function dispatchPointer(
    target: EventTarget,
    type: "pointerdown" | "pointermove" | "pointerup",
    point: { x: number; y: number },
    pointerId: number,
    detail = 1,
    modifiers: MouseEventInit = {}
  ) {
    const event = new MouseEvent(type, {
      bubbles: true,
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
      cancelable: true,
      clientX: point.x,
      clientY: point.y,
      detail,
      ...modifiers
    });
    Object.defineProperties(event, {
      isPrimary: { value: true },
      pointerId: { value: pointerId },
      pointerType: { value: "mouse" }
    });
    target.dispatchEvent(event);
    // Browsers implicitly drop capture after pointerup, independently of app cleanup.
    if (type === "pointerup") captures.delete(pointerId);
  }

  async function holdShiftForRotationHandles() {
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", {
        bubbles: true,
        key: "Shift",
        shiftKey: true
      }));
    });
  }

  async function releaseShiftForRotationHandles() {
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keyup", {
        bubbles: true,
        key: "Shift",
        shiftKey: false
      }));
    });
  }

  it.each([
    ["rectangle", "z"], ["bracket", "z"], ["reaction arrow", "z"],
    ["rectangle", "xy"], ["bracket", "xy"], ["reaction arrow", "xy"]
  ] as const)("applies and cancels typed rotation for a selected %s (%s)", async (kind, axis) => {
    const drawing = createPhase4Document("Art Rotation Entry");
    drawing.pages[0]!.objects = [kind === "rectangle" ? {
      id: "art-entry", type: "graphic", graphicKind: "rect", x: 220, y: 180,
      width: 80, height: 50, rotation: 0, style: {}, data: {}
    } : {
      id: "art-entry", type: "bracket", bracketKind: "square", x: 220, y: 180,
      width: 80, height: 50, rotation: 0, style: {}, containedObjectIds: []
    }];
    drawing.selection.objectIds = ["art-entry"];
    const initialDocument = kind === "reaction arrow"
      ? insertNativeArtGraphicObject(createPhase4Document("Arrow Rotation Entry"), { x: 220, y: 180 }, "tool.art.reactionArrow")
      : drawing;
    const objectId = initialDocument.selection.objectIds[0]!;
    await renderMainWindow(initialDocument);
    if (kind === "reaction arrow") await shiftHover(objectId);
    await holdShiftForRotationHandles();
    const handleSelector = axis === "z" ? '[data-selection-rotate-handle="true"]' : '[data-selection-tilt3d-handle="true"]';
    const handle = container.querySelector<HTMLButtonElement>(handleSelector)!;
    expect(handle).not.toBeNull();
    await act(async () => {
      dispatchPointer(handle, "pointerdown", { x: 260, y: 150 }, 80, 1, { shiftKey: true });
      dispatchPointer(pageElement(), "pointerup", { x: 260, y: 150 }, 80, 1, { shiftKey: true });
    });
    await act(async () => {
      dispatchPointer(handle, "pointerdown", { x: 260, y: 150 }, 81, 2, { shiftKey: true });
    });
    await act(async () => {
      dispatchPointer(pageElement(), "pointerup", { x: 260, y: 150 }, 81, 2, { shiftKey: true });
      handle.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, shiftKey: true, detail: 2 }));
    });
    const form = container.querySelector<HTMLFormElement>('[aria-label="selected art object rotation entry"]');
    expect(form).not.toBeNull();
    const inputSelector = axis === "z" ? '[aria-label="Z rotation degrees"]' : '[aria-label="X rotation degrees"]';
    const input = form!.querySelector<HTMLInputElement>(inputSelector)!;
    expect(document.activeElement).toBe(input);
    await releaseShiftForRotationHandles();
    expect(container.contains(input)).toBe(true);
    expect(document.activeElement).toBe(input);
    const bridge = window.__CHEMDRAFT_AGENT__!;
    const currentObject = () => bridge.snapshot().document.pages[0]!.objects.find((object) => object.id === objectId)!;
    const setDegrees = async (field: HTMLInputElement, degrees: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, degrees);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    await setDegrees(input, "30");
    if (axis === "xy") {
      await setDegrees(form!.querySelector<HTMLInputElement>('[aria-label="Y rotation degrees"]')!, "15");
    }
    await act(async () => {
      const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
      // jsdom does not perform the browser's implicit form submission for Enter.
      if (input.dispatchEvent(enter)) form!.requestSubmit();
    });
    expect(container.querySelector('[data-rotation-input-popover]')).toBeNull();
    expect(axis === "z" ? currentObject().rotation : currentObject().style.tiltXDegrees).toBeCloseTo(30, 5);
    if (axis === "xy") expect(currentObject().style.tiltYDegrees).toBeCloseTo(15, 5);
    expect(container.querySelector('[data-can-undo="true"]')).not.toBeNull();
    await act(async () => { await bridge.command("edit.undo"); });
    expect(container.querySelector('[role="status"]')?.textContent).toContain("Undid Rotate art object");
    expect(axis === "z" ? currentObject().rotation : currentObject().style.tiltXDegrees ?? 0).toBe(0);
    expect(container.querySelector('[data-can-undo="true"]')).toBeNull();

    if (kind === "reaction arrow") await shiftHover(objectId);
    await holdShiftForRotationHandles();
    await act(async () => {
      container.querySelector(handleSelector)!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, shiftKey: true }));
    });
    const cancelInput = container.querySelector<HTMLInputElement>(inputSelector)!;
    expect(document.activeElement).toBe(cancelInput);
    await releaseShiftForRotationHandles();
    const beforeCancel = bridge.snapshot().document;
    await setDegrees(cancelInput, "45");
    await act(async () => {
      cancelInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(container.querySelector('[data-rotation-input-popover]')).toBeNull();
    expect(container.querySelector('[role="status"]')?.textContent).toContain("Rotation entry canceled");
    expect(bridge.snapshot().document).toEqual(beforeCancel);
    expect(container.querySelector('[data-can-undo="true"]')).toBeNull();
  });

  function snapshotDocument() {
    const bridge = window.__CHEMDRAFT_AGENT__;
    if (!bridge) throw new Error("Expected agent bridge.");
    return bridge.snapshot().document;
  }

  async function command(id: string) {
    await act(async () => { await window.__CHEMDRAFT_AGENT__!.command(id); });
  }

  function canHistory(direction: "undo" | "redo") {
    return container.querySelector(`[data-can-${direction}="true"]`) !== null;
  }

  // Traverse the public history commands to compare every stack entry, not just button availability.
  async function historyStacks() {
    const past: ChemDraftDocument[] = [];
    const future: ChemDraftDocument[] = [];
    while (canHistory("undo")) {
      await command("edit.undo");
      past.push(snapshotDocument());
    }
    for (let i = 0; i < past.length; i++) await command("edit.redo");
    while (canHistory("redo")) {
      await command("edit.redo");
      future.push(snapshotDocument());
    }
    for (let i = 0; i < future.length; i++) await command("edit.undo");
    return { past, future };
  }

  async function seedHistory() {
    // Four turns return to the same geometry, with a fifth left on the redo stack.
    for (let i = 0; i < 5; i++) await command("layout.rotate90");
    await command("edit.undo");
    historyBefore = await historyStacks();
    expect(historyBefore.past.length).toBeGreaterThan(0);
    expect(historyBefore.future.length).toBeGreaterThan(0);
  }

  async function escapeAndRelease(before: ChemDraftDocument, target: Element, point: { x: number; y: number }, pointerId: number, status: string) {
    const owner = captures.get(pointerId);
    expect(owner).toBeDefined();
    expect(captureSets).toContainEqual({ owner, pointerId });
    const releasesBefore = captureReleases.length;
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" }));
    });
    expect(captures.has(pointerId)).toBe(false);
    expect(captureReleases).toContainEqual({ owner, pointerId });
    expect(captureReleases.slice(releasesBefore)).toEqual([{ owner, pointerId }]);
    expect(snapshotDocument()).toEqual(before);
    expect(snapshotDocument().selection).toEqual(before.selection);
    expect(canHistory("undo")).toBe(true);
    expect(canHistory("redo")).toBe(true);
    expect(container.textContent).toContain(status);
    expect(container.querySelector('[data-art-transform-preview="true"]')).toBeNull();
    expect(container.querySelector('[data-object-move-preview="true"]')).toBeNull();
    await act(async () => {
      dispatchPointer(target, "pointermove", { x: point.x + 30, y: point.y + 30 }, pointerId);
      dispatchPointer(target, "pointerup", point, pointerId);
      await new Promise((resolve) => window.setTimeout(resolve, 10));
    });
    expect(snapshotDocument()).toEqual(before);
    expect(canHistory("undo")).toBe(true);
    expect(canHistory("redo")).toBe(true);
    expect(container.querySelector('[data-art-transform-preview="true"]')).toBeNull();
    expect(container.querySelector('[data-object-move-preview="true"]')).toBeNull();
    expect(await historyStacks()).toEqual(historyBefore);
  }

  it.each(["molecule", "rectangle", "mixed"] as const)("Escape rolls back a %s move while preserving history and disarming release", async (kind) => {
    let seeded = createPhase4Document("Escape Move");
    if (kind !== "rectangle") {
      seeded = applyNativeTemplateToolAtPoint(seeded, { x: 200, y: 260 }, "benzene");
    }
    if (kind !== "molecule") {
      seeded = insertNativeArtGraphicObject(seeded, { x: 400, y: 180 }, "tool.art.rect");
    }
    if (kind === "mixed") {
      seeded = applyPatch(seeded, { op: "setSelection", pageId: seeded.pages[0].id,
        objectIds: seeded.pages[0].objects.map((object) => object.id) });
    }
    const objectId = seeded.selection.objectIds[0]!;
    const object = seeded.pages[0].objects.find((candidate) => candidate.id === objectId)!;
    // Molecules start moves from an atom/bond hit, rather than empty ring interiors.
    const start = object.type === "molecule" ? object.atoms[0]! :
      { x: object.x + object.width / 2, y: object.y + object.height / 2 };
    const end = { x: start.x + 80, y: start.y + 50 };
    await renderMainWindow(seeded, { initialActiveToolCommandId: "tool.select" });
    await seedHistory();
    const before = snapshotDocument();
    const target = objectElement(objectId);
    await act(async () => { dispatchPointer(target, "pointerdown", start, 81); });
    await act(async () => {
      dispatchPointer(target, "pointermove", end, 81);
      await new Promise((resolve) => window.setTimeout(resolve, 10));
    });
    expect(snapshotDocument()).toEqual(before);
    if (kind === "rectangle") {
      expect(container.querySelector('[data-art-transform-preview="true"]')).not.toBeNull();
    } else {
      expect(target.getAttribute("data-object-move-preview")).toBe("true");
      expect(target.style.translate).toContain("80px");
      expect(target.style.translate).toContain("50px");
    }
    await escapeAndRelease(before, target, end, 81, "Move canceled");
  });

  it.each(["resize", "rotate", "tilt", "corner", "path"] as const)("Escape rolls back a %s handle gesture", async (kind) => {
    const seeded = insertNativeArtGraphicObject(createPhase4Document("Escape Handle"),
      { x: 220, y: 180 }, kind === "path" ? "tool.art.line" : kind === "corner" ? "tool.art.roundedRectShadow" : "tool.art.rect");
    const objectId = seeded.selection.objectIds[0]!;
    await renderMainWindow(seeded, { initialActiveToolCommandId: "tool.select" });
    if (kind === "rotate" || kind === "tilt") await holdShiftForRotationHandles();
    await seedHistory();
    const before = snapshotDocument();
    const object = graphicById(before, objectId);
    const start = kind === "path" ? debugArtObject(objectId).projectedEditPoints!.middle! :
      { x: object.x + object.width, y: object.y + object.height };
    const handle = kind === "resize" ? resizeHandle("bottom-right") : kind === "path" ? pathHandle("middle") :
      kind === "tilt" ? container.querySelector<HTMLButtonElement>('[data-selection-tilt3d-handle]') :
      kind === "corner" ? container.querySelector<HTMLButtonElement>('[data-graphic-corner-radius-handle]') :
      container.querySelector<HTMLButtonElement>('[data-selection-rotate-handle="true"]');
    if (!handle) throw new Error("Expected gesture handle.");
    const end = { x: start.x + 80, y: start.y + 50 };
    await act(async () => { dispatchPointer(handle, "pointerdown", start, 82); });
    await act(async () => {
      dispatchPointer(pageElement(), "pointermove", end, 82);
      await new Promise((resolve) => window.setTimeout(resolve, 10));
    });
    if (!container.querySelector('[data-art-transform-preview="true"]')) {
      expect(snapshotDocument()).not.toEqual(before);
    }
    await escapeAndRelease(before, pageElement(), end, 82,
      kind === "path" ? "Path edit canceled" : kind === "resize" ? "Resize canceled" :
      kind === "tilt" ? "3D rotate canceled" : kind === "corner" ? "Corner radius canceled" : "Rotate canceled");
  });

  it.each(["tool.select", "tool.lasso"])("Escape abandons a %s region without changing selection on release", async (tool) => {
    const seeded = insertNativeArtGraphicObject(createPhase4Document("Escape Region"), { x: 220, y: 180 }, "tool.art.rect");
    await renderMainWindow(seeded, { initialActiveToolCommandId: tool });
    await seedHistory();
    const before = snapshotDocument();
    await act(async () => { dispatchPointer(pageElement(), "pointerdown", { x: 100, y: 100 }, 83); });
    await act(async () => { dispatchPointer(pageElement(), "pointermove", { x: 600, y: 400 }, 83); });
    expect(container.querySelector('.selection-marquee, .selection-lasso-surface')).not.toBeNull();
    await escapeAndRelease(before, pageElement(), { x: 600, y: 400 }, 83, "Selection canceled");
    expect(container.querySelector('.selection-marquee, .selection-lasso-surface')).toBeNull();
  });

  it.each(["text", "group-resize", "group-rotate", "group-tilt", "marker", "gradient", "mechanism"] as const)(
    "Escape releases capture and preserves both history stacks for %s editing", async (kind) => {
      let seeded = createPhase4Document("Escape extended handles");
      if (kind === "text") {
        seeded = insertNativeTextObject(seeded, { x: 220, y: 180 }, "Resize me");
      } else if (kind === "mechanism" || kind === "group-tilt") {
        seeded = applyNativeTemplateToolAtPoint(seeded, { x: 250, y: 260 }, "benzene");
        if (kind === "group-tilt") {
          seeded = applyNativeTemplateToolAtPoint(seeded, { x: 420, y: 400 }, "benzene");
        } else {
          const molecule = seeded.pages[0].objects.find(object => object.type === "molecule")!;
          if (molecule.type !== "molecule") throw new Error("Expected molecule");
          seeded = createMechanismArrowBetween(seeded, "full-headed",
            { kind: "atom", objectId: molecule.id, atomId: molecule.atoms[0]!.id },
            { kind: "atom", objectId: molecule.id, atomId: molecule.atoms[3]!.id });
        }
      } else {
        seeded = insertNativeArtGraphicObject(seeded, { x: 220, y: 180 },
          kind === "marker" ? "tool.art.resonanceArrow" : "tool.art.rect");
        if (kind.startsWith("group-")) {
          seeded = insertNativeArtGraphicObject(seeded, { x: 400, y: 300 }, "tool.art.rect");
        }
      }
      if (kind.startsWith("group-")) {
        seeded = applyPatch(seeded, { op: "setSelection", pageId: seeded.pages[0].id,
          objectIds: seeded.pages[0].objects.map(object => object.id) });
      }
      if (kind === "gradient") {
        const id = seeded.selection.objectIds[0]!;
        const graphic = graphicById(seeded, id);
        seeded = applyPatch(seeded, { op: "updateObject", objectId: id, changes: {
          style: { ...graphic.style, fillMode: "solid", fillPaint: {
            kind: "linear-gradient", units: "object", x1: 0, y1: 0, x2: 1, y2: 0,
            stops: [{ offset: 0, color: "#ffffff" }, { offset: 1, color: "#1d7f68" }]
          } }
        } });
      }
      await renderMainWindow(seeded, { initialActiveToolCommandId: "tool.select" });
      await seedHistory();
      if (kind === "group-tilt") await holdShiftForRotationHandles();
      const before = snapshotDocument();
      const id = before.selection.objectIds[0]!;
      const object = before.pages[0].objects.find(object => object.id === id)!;
      let selector = '[data-text-resize-edge="right"]';
      let start = { x: object.x + object.width, y: object.y + object.height / 2 };
      if (kind === "group-resize") selector = '[data-group-selection] [data-object-resize-corner="bottom-right"]';
      if (kind === "group-rotate") selector = '[data-group-rotate-handle]';
      if (kind === "group-tilt") selector = '[data-group-tilt3d-handle]';
      if (kind === "marker") {
        selector = '[data-graphic-marker-handle="markerEnd"]';
        start = debugArtObject(id).plan.markerHandles!.find(handle => handle.id === "markerEnd")!.point;
      }
      if (kind === "gradient") selector = '[data-graphic-gradient-handle="end"]';
      if (kind === "mechanism") {
        selector = '[data-mechanism-handle-index="0"]';
        if (object.type !== "mechanism-arrow") throw new Error("Expected mechanism arrow");
        start = object.controlPoints[0]!;
      }
      const handle = container.querySelector<HTMLElement>(selector);
      if (!handle) throw new Error("Expected handle: " + selector);
      const end = { x: start.x + 70, y: start.y + 60 };
      await act(async () => { dispatchPointer(handle, "pointerdown", start, 84); });
      await act(async () => {
        dispatchPointer(kind === "mechanism" ? handle : pageElement(), "pointermove", end, 84);
        await new Promise(resolve => window.setTimeout(resolve, 10));
      });
      if (!container.querySelector('[data-art-transform-preview="true"]')) {
        expect(snapshotDocument()).not.toEqual(before);
      }
      const status = kind === "text" ? "Resize canceled" : kind.startsWith("group-") ? "Transform canceled" :
        kind === "marker" ? "Arrowhead edit canceled" : kind === "gradient" ? "Gradient edit canceled" : "Electron push arrow edit canceled";
      await escapeAndRelease(before, kind === "mechanism" ? handle : pageElement(), end, 84, status);
    });

  it.each(["native-part", "bond-edit", "bond-grow"] as const)(
    "Escape releases capture and preserves history for a %s gesture", async (kind) => {
      const seeded = applyNativeTemplateToolAtPoint(createPhase4Document("Escape native gesture"),
        { x: 300, y: 300 }, "benzene");
      await renderMainWindow(seeded, { initialActiveToolCommandId: "tool.select" });
      await seedHistory();
      const molecule = snapshotDocument().pages[0].objects.find(object => object.type === "molecule")!;
      if (molecule.type !== "molecule") throw new Error("Expected molecule");
      const atom = molecule.atoms[0]!;
      const bond = molecule.bonds[0]!;
      const from = molecule.atoms.find(atom => atom.id === bond.fromAtomId)!;
      const to = molecule.atoms.find(atom => atom.id === bond.toAtomId)!;
      const start = kind === "bond-edit" ? { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 } : atom;
      if (kind === "native-part") {
        // Additive click drills down to one atom without arming a whole-object move.
        await act(async () => {
          dispatchPointer(objectElement(molecule.id), "pointerdown", start, 85, 1, { shiftKey: true });
          dispatchPointer(pageElement(), "pointerup", start, 85, 1, { shiftKey: true });
        });
        await waitPastDoublePressWindow();
        expect(window.__CHEMDRAFT_AGENT__!.snapshot().selectedNativeMoleculePart).toBeDefined();
      } else {
        await command("tool.bond");
      }
      const before = snapshotDocument();
      const end = { x: start.x + 65, y: start.y - 55 };
      await act(async () => { dispatchPointer(objectElement(molecule.id), "pointerdown", start, 86); });
      await act(async () => {
        dispatchPointer(pageElement(), "pointermove", end, 86);
        await new Promise(resolve => window.setTimeout(resolve, 10));
      });
      if (kind === "native-part") expect(snapshotDocument()).not.toEqual(before);
      await escapeAndRelease(before, pageElement(), end, 86,
        kind === "native-part" ? "Move canceled" : kind === "bond-edit" ? "Bond edit canceled" : "Bond canceled");
      expect(window.__CHEMDRAFT_AGENT__!.snapshot().hoveredNativeTarget).toBeUndefined();
    });

  it.each(["menu", "window"])("routes Escape from %s to an open menu before the active drag, then allows the drag to continue", async (escapeTarget) => {
    const seeded = insertNativeArtGraphicObject(createPhase4Document("Escape menu precedence"),
      { x: 220, y: 180 }, "tool.art.rect");
    await renderMainWindow(seeded, { initialActiveToolCommandId: "tool.select" });
    await seedHistory();
    const before = snapshotDocument();
    const id = before.selection.objectIds[0]!;
    const object = graphicById(before, id);
    const start = { x: object.x + object.width / 2, y: object.y + object.height / 2 };
    const end = { x: start.x + 60, y: start.y + 40 };
    await act(async () => { dispatchPointer(objectElement(id), "pointerdown", start, 87); });
    await act(async () => { dispatchPointer(pageElement(), "pointermove", end, 87); });
    const owner = captures.get(87);
    expect(owner).toBeDefined();
    const menu = container.querySelector<HTMLButtonElement>('[data-menu-section="file"]')!;
    expect(menu).not.toBeNull();
    // A menu can be opened by keyboard while the physical pointer button remains held.
    await act(async () => { menu.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(menu.getAttribute("aria-expanded")).toBe("true");
    await act(async () => {
      (escapeTarget === "menu" ? menu : window).dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" }));
    });
    expect(menu.getAttribute("aria-expanded")).toBe("false");
    expect(captures.get(87)).toBe(owner);
    expect(container.textContent).not.toContain("Move canceled");
    await act(async () => { dispatchPointer(pageElement(), "pointermove", { x: end.x + 20, y: end.y + 20 }, 87); });
    expect(container.querySelector('[data-art-transform-preview="true"]')).not.toBeNull();
    await escapeAndRelease(before, pageElement(), end, 87, "Move canceled");
  });

  // Something outside the app can take the pointer away mid-drag, so that no release ever arrives. A
  // drag whose capture is lost that way ends exactly as its own cancel ends it, with no Undo step, and
  // Undo and Redo work again before any release (Q:undo-guard-stale-ref-after-capture-loss). A capture
  // the app itself moved elsewhere, or a loss sent to the document, is not such a loss.
  const BLOCKED = "Finish or cancel the current drag first";

  function statusText() {
    return container.querySelector('[role="status"]')?.textContent;
  }

  function dispatchLostCapture(target: EventTarget, pointerId: number) {
    const event = new MouseEvent("lostpointercapture", { bubbles: true });
    Object.defineProperties(event, {
      isPrimary: { value: true },
      pointerId: { value: pointerId },
      pointerType: { value: "mouse" }
    });
    target.dispatchEvent(event);
  }

  /** As `escapeAndRelease`, with the capture taken away instead of Escape, and history walked before the release. */
  async function loseCaptureAndRelease(before: ChemDraftDocument, target: Element, point: { x: number; y: number }, pointerId: number, status: string) {
    const owner = captures.get(pointerId);
    if (!owner) throw new Error("Expected a capture owner");
    expect(captureSets).toContainEqual({ owner, pointerId });
    const releasesBefore = captureReleases.length;
    captures.delete(pointerId);
    await act(async () => { dispatchLostCapture(owner, pointerId); });
    expect(captures.has(pointerId)).toBe(false);
    expect(captureReleases.slice(releasesBefore)).toEqual([]);
    expect(snapshotDocument()).toEqual(before);
    expect(snapshotDocument().selection).toEqual(before.selection);
    expect(canHistory("undo")).toBe(true);
    expect(canHistory("redo")).toBe(true);
    expect(container.textContent).toContain(status);
    expect(container.querySelector('[data-art-transform-preview="true"]')).toBeNull();
    expect(container.querySelector('[data-object-move-preview="true"]')).toBeNull();
    await command("edit.undo");
    expect(statusText()).not.toBe(BLOCKED);
    expect(snapshotDocument()).toEqual(historyBefore.past[0]);
    await command("edit.redo");
    expect(snapshotDocument()).toEqual(before);
    await act(async () => {
      dispatchPointer(target, "pointermove", { x: point.x + 30, y: point.y + 30 }, pointerId);
      dispatchPointer(target, "pointerup", point, pointerId);
      await new Promise((resolve) => window.setTimeout(resolve, 10));
    });
    expect(snapshotDocument()).toEqual(before);
    expect(canHistory("undo")).toBe(true);
    expect(canHistory("redo")).toBe(true);
    expect(container.querySelector('[data-art-transform-preview="true"]')).toBeNull();
    expect(container.querySelector('[data-object-move-preview="true"]')).toBeNull();
    expect(await historyStacks()).toEqual(historyBefore);
  }

  /** The gesture is still held: nothing canceled it, its preview stands, and Undo is still refused. */
  async function held(preview: ChemDraftDocument, text: string) {
    expect(container.textContent).not.toContain(text);
    expect(snapshotDocument()).toEqual(preview);
    await command("edit.undo");
    expect(statusText()).toBe(BLOCKED);
    expect(snapshotDocument()).toEqual(preview);
  }

  /** The held gesture's release added exactly one Undo step, on top of the seeded history. */
  async function oneCommit(before: ChemDraftDocument) {
    expect(await historyStacks()).toEqual({ past: [before, ...historyBefore.past], future: [] });
  }

  /** The setup of "Escape rolls back a %s handle gesture": pressed on the handle, moved on the page. */
  async function pressHandleGesture(kind: "resize" | "rotate" | "tilt" | "corner" | "path", pointerId: number) {
    const seeded = insertNativeArtGraphicObject(createPhase4Document("Lost capture handle"),
      { x: 220, y: 180 }, kind === "path" ? "tool.art.line" : kind === "corner" ? "tool.art.roundedRectShadow" : "tool.art.rect");
    const objectId = seeded.selection.objectIds[0]!;
    await renderMainWindow(seeded, { initialActiveToolCommandId: "tool.select" });
    if (kind === "rotate" || kind === "tilt") await holdShiftForRotationHandles();
    await seedHistory();
    const before = snapshotDocument();
    const object = graphicById(before, objectId);
    const start = kind === "path" ? debugArtObject(objectId).projectedEditPoints!.middle! :
      { x: object.x + object.width, y: object.y + object.height };
    const handle = kind === "resize" ? resizeHandle("bottom-right") : kind === "path" ? pathHandle("middle") :
      kind === "tilt" ? container.querySelector<HTMLButtonElement>('[data-selection-tilt3d-handle]') :
      kind === "corner" ? container.querySelector<HTMLButtonElement>('[data-graphic-corner-radius-handle]') :
      container.querySelector<HTMLButtonElement>('[data-selection-rotate-handle="true"]');
    if (!handle) throw new Error("Expected gesture handle.");
    const end = { x: start.x + 80, y: start.y + 50 };
    await act(async () => { dispatchPointer(handle, "pointerdown", start, pointerId); });
    await act(async () => {
      dispatchPointer(pageElement(), "pointermove", end, pointerId);
      await new Promise((resolve) => window.setTimeout(resolve, 10));
    });
    if (!container.querySelector('[data-art-transform-preview="true"]')) {
      expect(snapshotDocument()).not.toEqual(before);
    }
    return { before, objectId, handle, start, end };
  }

  /** The "mechanism" setup of "Escape releases capture ... for %s editing": the handle pressed and moved. */
  async function pressMechanismHandle(pointerId: number) {
    let seeded = applyNativeTemplateToolAtPoint(createPhase4Document("Lost capture mechanism"), { x: 250, y: 260 }, "benzene");
    const molecule = seeded.pages[0].objects.find(object => object.type === "molecule")!;
    if (molecule.type !== "molecule") throw new Error("Expected molecule");
    seeded = createMechanismArrowBetween(seeded, "full-headed",
      { kind: "atom", objectId: molecule.id, atomId: molecule.atoms[0]!.id },
      { kind: "atom", objectId: molecule.id, atomId: molecule.atoms[3]!.id });
    await renderMainWindow(seeded, { initialActiveToolCommandId: "tool.select" });
    await seedHistory();
    const before = snapshotDocument();
    const id = before.selection.objectIds[0]!;
    const object = before.pages[0].objects.find(object => object.id === id)!;
    if (object.type !== "mechanism-arrow") throw new Error("Expected mechanism arrow");
    const start = object.controlPoints[0]!;
    const handle = container.querySelector<HTMLElement>('[data-mechanism-handle-index="0"]');
    if (!handle) throw new Error("Expected mechanism handle.");
    const end = { x: start.x + 70, y: start.y + 60 };
    await act(async () => { dispatchPointer(handle, "pointerdown", start, pointerId); });
    await act(async () => {
      dispatchPointer(handle, "pointermove", end, pointerId);
      await new Promise((resolve) => window.setTimeout(resolve, 10));
    });
    expect(snapshotDocument()).not.toEqual(before);
    return { before, handle, end };
  }

  /** (c1) and (c3) after their loss: the edit is still held, follows the pointer and commits once. */
  async function continueMechanismEdit(before: ChemDraftDocument, preview: ChemDraftDocument, handle: HTMLElement,
    end: { x: number; y: number }, pointerId: number) {
    expect(handle.isConnected).toBe(true);
    await held(preview, "Electron push arrow edit canceled");
    const next = { x: end.x + 30, y: end.y - 40 };
    await act(async () => { dispatchPointer(handle, "pointermove", next, pointerId); });
    expect(snapshotDocument()).not.toEqual(preview);
    await act(async () => { dispatchPointer(handle, "pointerup", next, pointerId); });
    expect(statusText()).toBe("Adjusted electron push arrow");
    await oneCommit(before);
  }

  it.each(["resize", "rotate", "tilt", "corner", "path"] as const)(
    "lost capture (d) ends a %s handle gesture as Escape does, and Undo works before the release", async (kind) => {
      const { before, end } = await pressHandleGesture(kind, 90);
      await loseCaptureAndRelease(before, pageElement(), end, 90,
        kind === "path" ? "Path edit canceled" : kind === "resize" ? "Resize canceled" :
        kind === "tilt" ? "3D rotate canceled" : kind === "corner" ? "Corner radius canceled" : "Rotate canceled");
    });

  it("lost capture (e) ends an electron push arrow handle edit as Escape does", async () => {
    const { before, handle, end } = await pressMechanismHandle(91);
    expect(captures.get(91)).toBe(handle);
    await loseCaptureAndRelease(before, handle, end, 91, "Electron push arrow edit canceled");
  });

  it.each(["tool.select", "tool.lasso"])("lost capture (h) abandons a %s region as Escape does", async (tool) => {
    const seeded = insertNativeArtGraphicObject(createPhase4Document("Lost capture region"), { x: 220, y: 180 }, "tool.art.rect");
    await renderMainWindow(seeded, { initialActiveToolCommandId: tool });
    await seedHistory();
    const before = snapshotDocument();
    await act(async () => { dispatchPointer(pageElement(), "pointerdown", { x: 100, y: 100 }, 92); });
    await act(async () => { dispatchPointer(pageElement(), "pointermove", { x: 600, y: 400 }, 92); });
    expect(container.querySelector('.selection-marquee, .selection-lasso-surface')).not.toBeNull();
    await loseCaptureAndRelease(before, pageElement(), { x: 600, y: 400 }, 92, "Selection canceled");
    expect(container.querySelector('.selection-marquee, .selection-lasso-surface')).toBeNull();
  });

  it("lost capture (c1) sent to the document leaves a held electron push arrow edit live", async () => {
    const { before, handle, end } = await pressMechanismHandle(93);
    const preview = snapshotDocument();
    captures.delete(93);
    await act(async () => { dispatchLostCapture(document, 93); });
    await continueMechanismEdit(before, preview, handle, end, 93);
  });

  it("lost capture (c2) on the path handle whose capture the app moved to the page leaves the path edit live", async () => {
    const { before, objectId, handle, start } = await pressHandleGesture("path", 94);
    const preview = snapshotDocument();
    expect(captureSets).toContainEqual({ owner: handle, pointerId: 94 });
    expect(captures.get(94)).toBe(pageElement());
    expect(handle.isConnected).toBe(true);
    await act(async () => { dispatchLostCapture(handle, 94); });
    expect(captures.get(94)).toBe(pageElement());
    await held(preview, "Path edit canceled");
    const next = { x: start.x + 40, y: start.y - 60 };
    await act(async () => {
      dispatchPointer(pageElement(), "pointermove", next, 94);
      await new Promise((resolve) => window.setTimeout(resolve, 10));
    });
    expect(debugArtObject(objectId).object.data.pathControlPoint?.x).toBeCloseTo(next.x, 3);
    expect(debugArtObject(objectId).object.data.pathControlPoint?.y).toBeCloseTo(next.y, 3);
    await act(async () => { dispatchPointer(pageElement(), "pointerup", next, 94); });
    await oneCommit(before);
  });

  it("lost capture (c3) sent to the page while the mechanism handle still holds capture leaves the edit live", async () => {
    const { before, handle, end } = await pressMechanismHandle(88);
    const preview = snapshotDocument();
    expect(captures.get(88)).toBe(handle);
    await act(async () => { dispatchLostCapture(pageElement(), 88); });
    expect(captures.get(88)).toBe(handle);
    await continueMechanismEdit(before, preview, handle, end, 88);
  });

  it("lost capture (k1) of a pointer with no gesture leaves a held molecule move live", async () => {
    const seeded = applyNativeTemplateToolAtPoint(createPhase4Document("Lost capture other pointer"), { x: 200, y: 260 }, "benzene");
    const objectId = seeded.selection.objectIds[0]!;
    const object = seeded.pages[0].objects.find((candidate) => candidate.id === objectId)!;
    if (object.type !== "molecule") throw new Error("Expected molecule");
    const start = object.atoms[0]!;
    const end = { x: start.x + 80, y: start.y + 50 };
    await renderMainWindow(seeded, { initialActiveToolCommandId: "tool.select" });
    await seedHistory();
    const before = snapshotDocument();
    const target = objectElement(objectId);
    await act(async () => { dispatchPointer(target, "pointerdown", start, 95); });
    await act(async () => {
      dispatchPointer(target, "pointermove", end, 95);
      await new Promise((resolve) => window.setTimeout(resolve, 10));
    });
    expect(target.getAttribute("data-object-move-preview")).toBe("true");
    await act(async () => { dispatchLostCapture(pageElement(), 96); });
    expect(target.style.translate).toContain("80px");
    expect(target.style.translate).toContain("50px");
    expect(canHistory("undo")).toBe(true);
    expect(canHistory("redo")).toBe(true);
    await held(before, "Move canceled");
    expect(target.getAttribute("data-object-move-preview")).toBe("true");
    await act(async () => {
      dispatchPointer(target, "pointerup", end, 95);
      await new Promise((resolve) => window.setTimeout(resolve, 10));
    });
    await oneCommit(before);
  });

  // One pointer gesture at a time (owner ruling 2026-12-12, R-HD-03a round 4): two regions are never held at
  // once. While the lasso drags, the marquee's press on another pointer is refused with the #674 message and
  // draws nothing. This row used to pin two held regions; it now pins the refusal, and that a loss on either
  // pointer ends only what that pointer holds (the refused pointer holds nothing).
  it.each(["lasso", "marquee"] as const)(
    "lost capture (k6): a second region's press is refused while the lasso drags; a loss ends only its own pointer's region (%s lost first)", async (first) => {
      const seeded = applyNativeTemplateToolAtPoint(createPhase4Document("Lost capture two regions"),
        { x: 300, y: 300 }, "benzene");
      await renderMainWindow(seeded, { initialActiveToolCommandId: "tool.select" });
      await seedHistory();
      const molecule = snapshotDocument().pages[0].objects.find(object => object.type === "molecule")!;
      if (molecule.type !== "molecule") throw new Error("Expected molecule");
      const atom = molecule.atoms[0]!;
      // Additive click drills down to one atom without arming a whole-object move.
      await act(async () => {
        dispatchPointer(objectElement(molecule.id), "pointerdown", atom, 85, 1, { shiftKey: true });
        dispatchPointer(pageElement(), "pointerup", atom, 85, 1, { shiftKey: true });
      });
      await waitPastDoublePressWindow();
      const nativePart = () => window.__CHEMDRAFT_AGENT__!.snapshot().selectedNativeMoleculePart;
      const saved = nativePart();
      expect(saved).toBeDefined();
      await command("tool.lasso");
      const before = snapshotDocument();
      await act(async () => { dispatchPointer(pageElement(), "pointerdown", { x: 100, y: 100 }, 98); });
      await act(async () => { dispatchPointer(pageElement(), "pointermove", { x: 600, y: 400 }, 98); });
      await command("tool.select");
      await act(async () => { dispatchPointer(pageElement(), "pointerdown", { x: 700, y: 80 }, 99); });
      expect(statusText()).toBe(BLOCKED);
      await act(async () => { dispatchPointer(pageElement(), "pointermove", { x: 780, y: 200 }, 99); });
      expect(container.querySelector(".selection-lasso-surface")).not.toBeNull();
      expect(container.querySelector(".selection-marquee")).toBeNull();
      expect(captures.get(99)).toBeUndefined();

      const loseLasso = async () => {
        const owner = captures.get(98);
        expect(owner).toBe(pageElement());
        captures.delete(98);
        await act(async () => { dispatchLostCapture(owner!, 98); });
        expect(container.querySelector(".selection-lasso-surface")).toBeNull();
        expect(statusText()).toBe("Selection canceled");
        // The lasso's press had cleared the native selection; its cancel restores it.
        expect(nativePart()).toEqual(saved);
      };
      const loseRefused = async () => {
        const status = statusText();
        const lasso = container.querySelector(".selection-lasso-surface") !== null;
        await act(async () => { dispatchLostCapture(pageElement(), 99); });
        expect(statusText(), "the refused pointer holds nothing to end").toBe(status);
        expect(container.querySelector(".selection-lasso-surface") !== null).toBe(lasso);
      };
      if (first === "lasso") {
        await loseLasso();
        await loseRefused();
      } else {
        await loseRefused();
        await command("edit.undo");
        expect(statusText()).toBe(BLOCKED);
        expect(container.querySelector(".selection-lasso-surface")).not.toBeNull();
        await loseLasso();
      }
      expect(snapshotDocument()).toEqual(before);
      expect(await historyStacks()).toEqual(historyBefore);
    });

  it("previews a line middle-handle drag below the object drag threshold", async () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Immediate Path Preview"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = document.selection.objectIds[0] ?? "";
    await renderMainWindow(document);
    const before = debugArtObject(objectId);
    const middle = before.projectedEditPoints?.middle;
    if (!middle) {
      throw new Error("Expected projected middle handle.");
    }

    await act(async () => {
      dispatchPointer(pathHandle("middle"), "pointerdown", middle, 1);
      dispatchPointer(pageElement(), "pointermove", { x: middle.x, y: middle.y - 2 }, 1);
    });
    const preview = debugArtObject(objectId);

    expect(preview.object.data.artPathKind).toBe("quadratic");
    expect(preview.object.data.pathControlPoint?.x).toBeCloseTo(middle.x, 3);
    expect(preview.object.data.pathControlPoint?.y).toBeCloseTo(middle.y - 2, 3);
    expect(container.querySelector('[data-can-undo="true"]')).toBeNull();

    await act(async () => {
      dispatchPointer(pageElement(), "pointerup", { x: middle.x, y: middle.y - 2 }, 1);
    });
  });

  function transformResizeCorner(corner: "top-left" | "top-right" | "bottom-left" | "bottom-right"): HTMLButtonElement {
    const button = container.querySelector<HTMLButtonElement>(`[data-object-resize-corner="${corner}"]`);
    if (!button) {
      throw new Error(`Expected ${corner} resize handle on the transform frame.`);
    }
    return button;
  }

  async function shiftHover(objectId: string) {
    // buttons:0 marks a hover (no drag); shiftKey:true is what raises the size box on an arrow.
    await act(async () => {
      dispatchPointer(objectElement(objectId), "pointermove", { x: 260, y: 190 }, 31, 1, {
        buttons: 0,
        shiftKey: true
      });
    });
  }

  it("shift-hovering an arrow shows the size box and hides its dot handles", async () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Arrow Shift Frame"),
      { x: 220, y: 180 },
      "tool.art.reactionArrow"
    );
    const objectId = document.selection.objectIds[0] ?? "";
    // Arrow tool active: the case where the floating grip failed, because reaching for it left the
    // arrow. A held modifier can't be raced that way.
    await renderMainWindow(document, { initialActiveToolCommandId: "tool.art.reactionArrow" });

    await shiftHover(objectId);
    // Size box with resize corners appears; the small path/marker dot handles step aside.
    expect(container.querySelector('[data-object-resize-corner]')).not.toBeNull();
    expect(container.querySelector('[data-graphic-path-handle]')).toBeNull();

    // Releasing Shift is the real dismissal (letting go of the modifier), and it puts a still-
    // selected arrow back to its dot handles. (A synthetic React pointerleave is unreliable in jsdom.)
    await releaseShiftForRotationHandles();
    expect(container.querySelector('[data-object-resize-corner]')).toBeNull();
    expect(container.querySelector('[data-graphic-path-handle]')).not.toBeNull();
  });

  it("raises the size box when Shift is pressed while already hovering an arrow", async () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Hover Then Shift"),
      { x: 220, y: 180 },
      "tool.art.reactionArrow"
    );
    const objectId = document.selection.objectIds[0] ?? "";
    await renderMainWindow(document, { initialActiveToolCommandId: "tool.art.reactionArrow" });

    // Plain hover first (no Shift) — no box yet.
    await act(async () => {
      dispatchPointer(objectElement(objectId), "pointermove", { x: 260, y: 190 }, 33, 1, { buttons: 0 });
    });
    expect(container.querySelector('[data-object-resize-corner]')).toBeNull();

    // Now press Shift without moving the pointer: the box must appear immediately, not wait for a
    // jiggle. This is the case the pointermove-only tracking missed.
    await holdShiftForRotationHandles();
    expect(container.querySelector('[data-object-resize-corner]')).not.toBeNull();
  });

  it("resizes a shift-hovered arrow proportionally, head and stroke together, as one undo", async () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Arrow Shift Resize"),
      { x: 220, y: 180 },
      "tool.art.reactionArrow"
    );
    const objectId = document.selection.objectIds[0] ?? "";
    await renderMainWindow(document, { initialActiveToolCommandId: "tool.art.reactionArrow" });
    const before = debugArtObject(objectId);
    const startHead = before.object.data.markerEnd?.sizePx ?? 0;
    const startStroke = typeof before.object.style.strokeWidth === "number" ? before.object.style.strokeWidth : 0;
    const center = {
      x: before.object.x + before.object.width / 2,
      y: before.object.y + before.object.height / 2
    };

    await shiftHover(objectId);
    // Drag the bottom-right corner outward from the centre to roughly double the box on both axes.
    const corner = {
      x: before.object.x + before.object.width,
      y: before.object.y + before.object.height
    };
    const target = {
      x: center.x + (corner.x - center.x) * 2,
      y: center.y + (corner.y - center.y) * 2
    };
    await act(async () => {
      dispatchPointer(transformResizeCorner("bottom-right"), "pointerdown", corner, 32);
      dispatchPointer(pageElement(), "pointermove", target, 32);
      dispatchPointer(pageElement(), "pointerup", target, 32);
    });

    const after = debugArtObject(objectId);
    expect(after.object.width).toBeGreaterThan(before.object.width * 1.5);
    // Head and stroke grew with the box, not left behind on a longer shaft.
    expect(after.object.data.markerEnd?.sizePx).toBeGreaterThan(startHead * 1.5);
    expect(typeof after.object.style.strokeWidth === "number" ? after.object.style.strokeWidth : 0)
      .toBeGreaterThan(startStroke * 1.5);
    expect(container.querySelector('[data-can-undo="true"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "z",
        metaKey: true
      }));
    });
    // One undo returns the whole resize.
    const undone = debugArtObject(objectId);
    expect(undone.object.width).toBeCloseTo(before.object.width, 3);
    expect(undone.object.data.markerEnd?.sizePx).toBeCloseTo(startHead, 3);
  });

  it("keeps an arrow's size box up while Shift is held and the pointer moves off it", async () => {
    // Two objects: the arrow whose box we raise, and a rectangle the pointer then crosses onto.
    let doc = insertNativeArtGraphicObject(
      createPhase4Document("Persist While Shift"),
      { x: 220, y: 180 },
      "tool.art.reactionArrow"
    );
    const arrowId = doc.selection.objectIds[0] ?? "";
    doc = insertNativeArtGraphicObject(doc, { x: 220, y: 320 }, "tool.art.rect");
    const rectId = doc.selection.objectIds[0] ?? "";
    await renderMainWindow(doc, { initialActiveToolCommandId: "tool.art.reactionArrow" });

    const arrowCorners = () => objectControls(arrowId).querySelectorAll("[data-object-resize-corner]").length;
    await shiftHover(arrowId);
    expect(arrowCorners()).toBe(4);

    // Shift-held move onto the rectangle (a non-arrow). Reaching a rotate/resize handle takes the
    // pointer off the stroke; the arrow's box must survive that, not vanish.
    await act(async () => {
      dispatchPointer(objectElement(rectId), "pointermove", { x: 260, y: 340 }, 34, 1, {
        buttons: 0,
        shiftKey: true
      });
    });
    expect(arrowCorners()).toBe(4);

    // Releasing Shift is what finally dismisses it.
    await releaseShiftForRotationHandles();
    expect(arrowCorners()).toBe(0);
  });

  it("latches the size box to the first arrow while Shift is held, even across other arrows", async () => {
    // Two arrows. The first one Shift-hovered owns the box; crossing the second must not
    // steal it — the pointer has to be able to travel over a crowded canvas to reach the
    // first box's handles. Only a Shift release frees the box for another arrow.
    let doc = insertNativeArtGraphicObject(
      createPhase4Document("Latch While Shift"),
      { x: 220, y: 180 },
      "tool.art.reactionArrow"
    );
    const firstArrowId = doc.selection.objectIds[0] ?? "";
    doc = insertNativeArtGraphicObject(doc, { x: 220, y: 320 }, "tool.art.reactionArrow");
    const secondArrowId = doc.selection.objectIds[0] ?? "";
    await renderMainWindow(doc, { initialActiveToolCommandId: "tool.art.reactionArrow" });

    const cornersOn = (objectId: string) =>
      objectControls(objectId).querySelectorAll("[data-object-resize-corner]").length;

    await shiftHover(firstArrowId);
    expect(cornersOn(firstArrowId)).toBe(4);

    // Shift-held move onto the OTHER arrow: the box stays latched to the first.
    await act(async () => {
      dispatchPointer(objectElement(secondArrowId), "pointermove", { x: 260, y: 340 }, 35, 1, {
        buttons: 0,
        shiftKey: true
      });
    });
    expect(cornersOn(firstArrowId)).toBe(4);
    expect(cornersOn(secondArrowId)).toBe(0);

    // After releasing Shift, a fresh Shift-hover on the second arrow gives IT the box.
    await releaseShiftForRotationHandles();
    expect(cornersOn(firstArrowId)).toBe(0);
    await act(async () => {
      dispatchPointer(objectElement(secondArrowId), "pointermove", { x: 260, y: 340 }, 36, 1, {
        buttons: 0,
        shiftKey: true
      });
    });
    expect(cornersOn(secondArrowId)).toBe(4);
    expect(cornersOn(firstArrowId)).toBe(0);
    await releaseShiftForRotationHandles();
  });

  it("X/Y rotates a shift-hovered arrow from the tilt handle under the arrow tool", async () => {
    // The tilt (3D rotate) button is part of the same Shift box as the rotate and resize
    // handles, so it must honor the same shift-arrow bypass: under the arrow tools, on an
    // unselected arrow, a tilt drag has to start — not bail at the selection-tool gate.
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Arrow Shift Tilt"),
      { x: 220, y: 180 },
      "tool.art.reactionArrow"
    );
    const objectId = document.selection.objectIds[0] ?? "";
    await renderMainWindow(document, { initialActiveToolCommandId: "tool.art.reactionArrow" });
    const before = debugArtObject(objectId);
    const startTilt = documentObjectProjectedPlaneTiltMagnitude(before.object);

    // Shift is physically held in this flow: the rotate/tilt buttons are revealed by the
    // key state, while the hover with shiftKey latches the box itself.
    await holdShiftForRotationHandles();
    await shiftHover(objectId);
    const tiltHandle = container.querySelector<HTMLButtonElement>("[data-selection-tilt3d-handle]");
    expect(tiltHandle).not.toBeNull();

    await act(async () => {
      dispatchPointer(tiltHandle as HTMLButtonElement, "pointerdown", { x: 270, y: 150 }, 37);
      dispatchPointer(pageElement(), "pointermove", { x: 330, y: 165 }, 37);
      dispatchPointer(pageElement(), "pointerup", { x: 330, y: 165 }, 37);
    });

    const after = debugArtObject(objectId);
    expect(documentObjectProjectedPlaneTiltMagnitude(after.object)).toBeGreaterThan(startTilt);
    await releaseShiftForRotationHandles();
  });

  function documentObjectProjectedPlaneTiltMagnitude(object: {
    style: { tiltXDegrees?: unknown; tiltYDegrees?: unknown };
  }): number {
    const tiltX = typeof object.style.tiltXDegrees === "number" ? object.style.tiltXDegrees : 0;
    const tiltY = typeof object.style.tiltYDegrees === "number" ? object.style.tiltYDegrees : 0;
    return Math.abs(tiltX) + Math.abs(tiltY);
  }

  it("does not raise the size box for a plain line on shift-hover", async () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Line No Frame"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = document.selection.objectIds[0] ?? "";
    await renderMainWindow(document, { initialActiveToolCommandId: "tool.art.line" });
    await shiftHover(objectId);
    // The size box is an arrow affordance; a plain line keeps its ordinary handles.
    expect(container.querySelector('[data-object-resize-corner]')).toBeNull();
  });

  it("drags an arrowhead handle to resize the marker as one undoable edit", async () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Arrowhead Marker Drag"),
      { x: 220, y: 180 },
      "tool.art.arrow"
    );
    const objectId = document.selection.objectIds[0] ?? "";
    await renderMainWindow(document);
    const before = debugArtObject(objectId);
    const marker = before.plan.markerHandles.find((handle) => handle.id === "markerEnd");
    if (!marker) {
      throw new Error("Expected end marker handle.");
    }
    const start = {
      x: before.object.x + marker.point.x,
      y: before.object.y + marker.point.y
    };
    const target = {
      x: before.object.x + marker.terminal.point.x - marker.terminal.direction.x * 28,
      y: before.object.y + marker.terminal.point.y - marker.terminal.direction.y * 28
    };

    await act(async () => {
      dispatchPointer(markerHandle("markerEnd"), "pointerdown", start, 11);
      dispatchPointer(pageElement(), "pointermove", target, 11);
      dispatchPointer(pageElement(), "pointerup", target, 11);
    });

    expect(debugArtObject(objectId).object.data.markerEnd).toEqual({
      kind: "filled-arrow",
      sizePx: 28
    });
    expect(container.querySelector('[data-can-undo="true"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "z",
        metaKey: true
      }));
    });

    expect(debugArtObject(objectId).object.data.markerEnd).toEqual({
      kind: "filled-arrow",
      sizePx: 16
    });
  });

  it("drags a linear gradient endpoint as one undoable edit", async () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Linear Gradient Handle Drag"),
      { x: 220, y: 180 },
      "tool.art.roundedRect"
    );
    const objectId = inserted.selection.objectIds[0] ?? "";
    const painted = applyPatch(inserted, {
      op: "updateObject",
      objectId,
      changes: {
        style: {
          ...graphicById(inserted, objectId).style,
          fillColor: "#1d7f68",
          fillMode: "solid",
          fillPaint: {
            kind: "linear-gradient",
            units: "object",
            x1: 0,
            y1: 0,
            x2: 1,
            y2: 0,
            stops: [
              { offset: 0, color: "#ffffff" },
              { offset: 1, color: "#1d7f68" }
            ]
          }
        }
      }
    });
    await renderMainWindow(painted);
    expect(container.querySelector('[data-graphic-gradient-control-line="fill"]')).not.toBeNull();

    const before = debugArtObject(objectId).object;
    const start = {
      x: before.x + before.width,
      y: before.y
    };
    const target = {
      x: before.x + before.width * 0.2,
      y: before.y + before.height * 0.8
    };

    await act(async () => {
      dispatchPointer(gradientHandle("end"), "pointerdown", start, 21);
      dispatchPointer(pageElement(), "pointermove", target, 21);
      dispatchPointer(pageElement(), "pointerup", target, 21);
    });

    const editedPaint = debugArtObject(objectId).object.style.fillPaint;
    expect(editedPaint).toMatchObject({
      kind: "linear-gradient",
      x1: 0,
      y1: 0
    });
    expect(editedPaint?.kind === "linear-gradient" ? editedPaint.x2 : undefined).toBeCloseTo(0.2, 6);
    expect(editedPaint?.kind === "linear-gradient" ? editedPaint.y2 : undefined).toBeCloseTo(0.8, 6);
    expect(container.querySelector('[data-can-undo="true"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "z",
        metaKey: true
      }));
    });

    expect(debugArtObject(objectId).object.style.fillPaint).toMatchObject({
      kind: "linear-gradient",
      x2: 1,
      y2: 0
    });
  });

  it("drags a radial gradient radius as one undoable edit", async () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Radial Gradient Handle Drag"),
      { x: 220, y: 180 },
      "tool.art.roundedRect"
    );
    const objectId = inserted.selection.objectIds[0] ?? "";
    const painted = applyPatch(inserted, {
      op: "updateObject",
      objectId,
      changes: {
        style: {
          ...graphicById(inserted, objectId).style,
          fillColor: "#1d7f68",
          fillMode: "solid",
          fillPaint: {
            kind: "radial-gradient",
            units: "object",
            cx: 0.5,
            cy: 0.5,
            r: 0.5,
            fx: 0.3,
            fy: 0.25,
            stops: [
              { offset: 0, color: "#ffffff" },
              { offset: 1, color: "#1d7f68" }
            ]
          }
        }
      }
    });
    await renderMainWindow(painted);
    expect(container.querySelector('[data-graphic-gradient-radius-ring="fill"]')).not.toBeNull();
    expect(gradientHandle("center")).not.toBeNull();
    expect(gradientHandle("focus")).not.toBeNull();

    const before = debugArtObject(objectId).object;
    const center = {
      x: before.x + before.width * 0.5,
      y: before.y + before.height * 0.5
    };
    const maxDimension = Math.max(before.width, before.height, 1);
    const start = {
      x: center.x + maxDimension * 0.5,
      y: center.y
    };
    const target = {
      x: center.x + maxDimension * 0.25,
      y: center.y
    };

    await act(async () => {
      dispatchPointer(gradientHandle("radius"), "pointerdown", start, 22);
      dispatchPointer(pageElement(), "pointermove", target, 22);
      dispatchPointer(pageElement(), "pointerup", target, 22);
    });

    const editedPaint = debugArtObject(objectId).object.style.fillPaint;
    expect(editedPaint).toMatchObject({
      kind: "radial-gradient",
      cx: 0.5,
      cy: 0.5
    });
    expect(editedPaint?.kind === "radial-gradient" ? editedPaint.r : undefined).toBeCloseTo(0.25, 6);
    expect(container.querySelector('[data-can-undo="true"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "z",
        metaKey: true
      }));
    });

    expect(debugArtObject(objectId).object.style.fillPaint).toMatchObject({
      kind: "radial-gradient",
      r: 0.5
    });
  });

  it("copies active fill from a clicked source graphic with the eyedropper tool", async () => {
    const withTarget = insertNativeArtGraphicObject(
      createPhase4Document("Eyedropper Fill Copy"),
      { x: 220, y: 180 },
      "tool.art.circle"
    );
    const targetId = withTarget.selection.objectIds[0] ?? "";
    const withSource = insertNativeArtGraphicObject(withTarget, { x: 340, y: 180 }, "tool.art.rect");
    const sourceId = withSource.selection.objectIds[0] ?? "";
    const styledSource = applyPatch(withSource, {
      op: "updateObject",
      objectId: sourceId,
      changes: {
        style: {
          ...graphicById(withSource, sourceId).style,
          fillColor: "#1d7f68",
          fillOpacity: 0.45,
          fillMode: "solid",
          fillPaint: {
            kind: "radial-gradient",
            units: "object",
            cx: 0.5,
            cy: 0.5,
            r: 0.5,
            fx: 0.25,
            fy: 0.25,
            stops: [
              { offset: 0, color: "#ffffff" },
              { offset: 1, color: "#1d7f68" }
            ]
          }
        }
      }
    });
    const selectedTarget = applyPatch(styledSource, {
      op: "setSelection",
      pageId: styledSource.pages[0].id,
      objectIds: [targetId]
    });
    await renderMainWindow(selectedTarget, { initialActiveToolCommandId: "tool.art.eyedropper" });

    const source = debugArtObject(sourceId).object;
    await act(async () => {
      dispatchPointer(objectElement(sourceId), "pointerdown", {
        x: source.x + source.width / 2,
        y: source.y + source.height / 2
      }, 23);
    });

    expect(debugArtObject(targetId).object.style).toMatchObject({
      fillColor: "#1d7f68",
      fillOpacity: 0.45,
      fillPaint: {
        kind: "radial-gradient",
        stops: [
          { offset: 0, color: "#ffffff" },
          { offset: 1, color: "#1d7f68" }
        ]
      }
    });
    expect(debugArtObject(sourceId).object.style.fillColor).toBe("#1d7f68");
    expect(container.querySelector('[data-can-undo="true"]')).not.toBeNull();
  });

  it("marks the selected art receiver and names the active eyedropper target", async () => {
    const withTarget = insertNativeArtGraphicObject(
      createPhase4Document("Eyedropper Target Mark"),
      { x: 220, y: 180 },
      "tool.art.circle"
    );
    const targetId = withTarget.selection.objectIds[0] ?? "";
    const withSource = insertNativeArtGraphicObject(withTarget, { x: 340, y: 180 }, "tool.art.rect");
    const sourceId = withSource.selection.objectIds[0] ?? "";
    const selectedTarget = applyPatch(withSource, {
      op: "setSelection",
      pageId: withSource.pages[0].id,
      objectIds: [targetId]
    });
    await renderMainWindow(selectedTarget, { initialPaletteMode: "floating", nativePalette: false });

    const eyedropperButton = container.querySelector<HTMLButtonElement>('[data-command-id="tool.art.eyedropper"]');
    if (!eyedropperButton) {
      throw new Error("Expected eyedropper button.");
    }
    await act(async () => {
      eyedropperButton.click();
    });

    const status = container.querySelector('[role="status"]');
    expect(objectControls(targetId).querySelector('[data-graphic-eyedropper-target="fill"]')).not.toBeNull();
    expect(objectControls(targetId).textContent).toContain("Fill target");
    expect(objectControls(sourceId).querySelector("[data-graphic-eyedropper-target]")).toBeNull();
    expect(status?.textContent).toContain("Fill target");
    expect(status?.textContent).toContain("switch Fill/Stroke");
    expect(status?.textContent).toContain("⌥ click copies all");
    expect(status?.textContent).not.toContain("Option");

    const strokeTargetButton = container.querySelector<HTMLButtonElement>('[data-command-id="object.style.target.stroke"]');
    if (!strokeTargetButton) {
      throw new Error("Expected stroke target button.");
    }
    await act(async () => {
      strokeTargetButton.click();
    });

    expect(objectControls(targetId).querySelector('[data-graphic-eyedropper-target="stroke"]')).not.toBeNull();
    expect(objectControls(targetId).textContent).toContain("Stroke target");
    expect(status?.textContent).toContain("Stroke target");
  });

  it("uses the first clicked graphic as the eyedropper target when none is selected", async () => {
    const withTarget = insertNativeArtGraphicObject(
      createPhase4Document("Eyedropper First Target"),
      { x: 220, y: 180 },
      "tool.art.circle"
    );
    const targetId = withTarget.selection.objectIds[0] ?? "";
    const withSource = insertNativeArtGraphicObject(withTarget, { x: 340, y: 180 }, "tool.art.rect");
    const sourceId = withSource.selection.objectIds[0] ?? "";
    const styledSource = applyPatch(withSource, {
      op: "updateObject",
      objectId: sourceId,
      changes: {
        style: {
          ...graphicById(withSource, sourceId).style,
          fillColor: "#1d7f68",
          fillOpacity: 0.55,
          fillMode: "solid",
          fillPaint: { kind: "solid", color: "#1d7f68", opacity: 0.55 }
        }
      }
    });
    const noSelection = applyPatch(styledSource, {
      op: "setSelection",
      pageId: styledSource.pages[0].id,
      objectIds: []
    });
    await renderMainWindow(noSelection, { initialActiveToolCommandId: "tool.art.eyedropper" });

    const status = container.querySelector('[role="status"]');
    expect(container.querySelector('[data-active-tool="tool.art.eyedropper"]')).not.toBeNull();
    expect(container.querySelector('[data-art-target-cue="true"]')).toBeNull();

    const target = debugArtObject(targetId).object;
    await act(async () => {
      dispatchPointer(objectElement(targetId), "pointerdown", {
        x: target.x + target.width / 2,
        y: target.y + target.height / 2
      }, 31);
    });

    expect(objectControls(targetId).querySelector('[data-graphic-eyedropper-target="fill"]')).not.toBeNull();
    expect(objectControls(sourceId).querySelector("[data-graphic-eyedropper-target]")).toBeNull();
    expect(container.querySelector('[data-art-target-cue="true"]')).not.toBeNull();
    expect(container.querySelector('[data-can-undo="false"]')).not.toBeNull();
    expect(status?.textContent).toContain("Fill target selected");

    const source = debugArtObject(sourceId).object;
    await act(async () => {
      dispatchPointer(objectElement(sourceId), "pointerdown", {
        x: source.x + source.width / 2,
        y: source.y + source.height / 2
      }, 32);
    });

    expect(debugArtObject(targetId).object.style).toMatchObject({
      fillColor: "#1d7f68",
      fillOpacity: 0.55,
      fillPaint: { kind: "solid", color: "#1d7f68", opacity: 0.55 }
    });
    expect(container.querySelector('[data-can-undo="true"]')).not.toBeNull();
  });

  it("copies active stroke and marker style from a clicked source line to a selected arc", async () => {
    const withTarget = insertNativeArtGraphicObject(
      createPhase4Document("Eyedropper Stroke Copy"),
      { x: 220, y: 180 },
      "tool.art.arc270"
    );
    const targetId = withTarget.selection.objectIds[0] ?? "";
    const withSource = insertNativeArtGraphicObject(withTarget, { x: 360, y: 180 }, "tool.art.line");
    const sourceId = withSource.selection.objectIds[0] ?? "";
    const styledSource = applyPatch(withSource, {
      op: "updateObject",
      objectId: sourceId,
      changes: {
        style: {
          ...graphicById(withSource, sourceId).style,
          strokeColor: "#6046a8",
          strokeOpacity: 0.62,
          strokeWidth: 7,
          strokeDasharray: "8 6",
          strokeLineCap: "square"
        },
        data: {
          ...graphicById(withSource, sourceId).data,
          markerEnd: { kind: "filled-arrow", sizePx: 18 }
        }
      }
    });
    const selectedTarget = applyPatch(styledSource, {
      op: "setSelection",
      pageId: styledSource.pages[0].id,
      objectIds: [targetId]
    });
    await renderMainWindow(selectedTarget, { initialActiveToolCommandId: "tool.art.eyedropper" });

    const source = debugArtObject(sourceId).object;
    await act(async () => {
      dispatchPointer(objectElement(sourceId), "pointerdown", {
        x: source.x + source.width / 2,
        y: source.y + source.height / 2
      }, 24);
    });

    expect(debugArtObject(targetId).object.style).toMatchObject({
      strokeColor: "#6046a8",
      strokeOpacity: 0.62,
      strokeWidth: 7,
      strokeDasharray: "8 6",
      strokeLineCap: "square"
    });
    expect(debugArtObject(targetId).object.data.markerEnd).toEqual({ kind: "filled-arrow", sizePx: 18 });
    expect(container.querySelector('[data-can-undo="true"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "z",
        metaKey: true
      }));
    });

    expect(debugArtObject(targetId).object.style.strokeColor).not.toBe("#6046a8");
    expect(debugArtObject(targetId).object.data.markerEnd).toBeUndefined();
  });

  it("copies full art appearance with Option-eyedropper and undoes the copy", async () => {
    const withTarget = insertNativeArtGraphicObject(
      createPhase4Document("Eyedropper Full Appearance Copy"),
      { x: 220, y: 180 },
      "tool.art.circle"
    );
    const targetId = withTarget.selection.objectIds[0] ?? "";
    const withSource = insertNativeArtGraphicObject(withTarget, { x: 360, y: 180 }, "tool.art.rect");
    const sourceId = withSource.selection.objectIds[0] ?? "";
    const styledSource = applyPatch(withSource, {
      op: "updateObject",
      objectId: sourceId,
      changes: {
        style: {
          ...graphicById(withSource, sourceId).style,
          fillColor: "#1d7f68",
          fillOpacity: 0.5,
          fillMode: "solid",
          fillPaint: { kind: "solid", color: "#1d7f68", opacity: 0.5 },
          strokeColor: "#b3261e",
          strokeOpacity: 0.7,
          strokeWidth: 5,
          strokeDasharray: "3 4",
          opacity: 0.8,
          effect: "shadow"
        }
      }
    });
    const selectedTarget = applyPatch(styledSource, {
      op: "setSelection",
      pageId: styledSource.pages[0].id,
      objectIds: [targetId]
    });
    const initialTargetStyle = graphicById(selectedTarget, targetId).style;
    await renderMainWindow(selectedTarget, { initialActiveToolCommandId: "tool.art.eyedropper" });

    const source = debugArtObject(sourceId).object;
    await act(async () => {
      dispatchPointer(objectElement(sourceId), "pointerdown", {
        x: source.x + source.width / 2,
        y: source.y + source.height / 2
      }, 25, 1, { altKey: true });
    });

    expect(debugArtObject(targetId).object.style).toMatchObject({
      fillColor: "#1d7f68",
      fillOpacity: 0.5,
      strokeColor: "#b3261e",
      strokeOpacity: 0.7,
      strokeWidth: 5,
      strokeDasharray: "3 4",
      opacity: 0.8,
      effect: "shadow"
    });
    expect(container.querySelector('[data-can-undo="true"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "z",
        metaKey: true
      }));
    });

    expect(debugArtObject(targetId).object.style).toMatchObject({
      fillColor: initialTargetStyle.fillColor,
      strokeColor: initialTargetStyle.strokeColor,
      strokeWidth: initialTargetStyle.strokeWidth
    });
    expect(debugArtObject(targetId).object.style.effect).toBeUndefined();
  });

  it("exits the eyedropper tool with Escape", async () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Eyedropper Escape"),
      { x: 220, y: 180 },
      "tool.art.rect"
    );
    await renderMainWindow(document, { initialActiveToolCommandId: "tool.art.eyedropper" });

    expect(container.querySelector('[data-active-tool="tool.art.eyedropper"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true
      }));
    });

    expect(container.querySelector('[data-active-tool="tool.select"]')).not.toBeNull();
  });

  it("positions native art path handles through the active page scale", async () => {
    const arrowDocument = insertNativeArtGraphicObject(
      createPhase4Document("Scaled Arrowhead Handles"),
      { x: 220, y: 180 },
      "tool.art.arrow"
    );
    await renderMainWindow(arrowDocument);

    expectPositionUsesPageScale(pathHandle("start"));
    expectPositionUsesPageScale(pathHandle("middle"));
    expectPositionUsesPageScale(pathHandle("end"));
    expectPositionUsesPageScale(markerHandle("markerEnd"));
  });

  it("positions native art corner-radius handles through the active page scale", async () => {
    const roundedRectDocument = insertNativeArtGraphicObject(
      createPhase4Document("Scaled Corner Radius Handle"),
      { x: 220, y: 180 },
      "tool.art.roundedRectShadow"
    );
    await renderMainWindow(roundedRectDocument);
    const cornerHandle = container.querySelector<HTMLElement>("[data-graphic-corner-radius-handle=\"true\"]");
    const cornerReadout = container.querySelector<HTMLElement>("[data-graphic-corner-radius-readout=\"true\"]");
    if (!cornerHandle || !cornerReadout) {
      throw new Error("Expected scaled corner radius handle and readout.");
    }

    expectPositionUsesPageScale(cornerHandle);
    expectPositionUsesPageScale(cornerReadout);
  });

  it("clears rounded rectangle transform chrome after an empty-canvas click", async () => {
    const roundedRectDocument = insertNativeArtGraphicObject(
      createPhase4Document("Rounded Rect Deselect Chrome"),
      { x: 420, y: 280 },
      "tool.art.roundedRect"
    );
    await renderMainWindow(roundedRectDocument);

    expect(container.querySelector('[data-art-transform-frame="true"]')).not.toBeNull();
    expect(container.querySelector('[data-selection-rotate-handle="true"]')).toBeNull();
    expect(container.querySelector('[data-selection-tilt3d-handle="true"]')).toBeNull();
    await holdShiftForRotationHandles();
    expect(container.querySelector('[data-selection-rotate-handle="true"]')).not.toBeNull();
    expect(container.querySelector('[data-selection-tilt3d-handle="true"]')).not.toBeNull();
    await releaseShiftForRotationHandles();
    expect(container.querySelector('[data-selection-rotate-handle="true"]')).toBeNull();
    expect(container.querySelector('[data-selection-tilt3d-handle="true"]')).toBeNull();
    expect(container.querySelector("[data-graphic-corner-radius-handle=\"true\"]")).not.toBeNull();

    await act(async () => {
      dispatchPointer(pageElement(), "pointerdown", { x: 20, y: 20 }, 28);
      dispatchPointer(pageElement(), "pointerup", { x: 20, y: 20 }, 28);
    });

    expect(container.querySelector('[data-art-transform-frame="true"]')).toBeNull();
    expect(container.querySelector('[data-selection-rotate-handle="true"]')).toBeNull();
    expect(container.querySelector('[data-selection-tilt3d-handle="true"]')).toBeNull();
    expect(container.querySelector("[data-graphic-corner-radius-handle=\"true\"]")).toBeNull();
  });

  it("switches rounded rectangle direct-edit chrome to transform chrome on double-click", async () => {
    const roundedRectDocument = insertNativeArtGraphicObject(
      createPhase4Document("Rounded Rect Transform Mode"),
      { x: 420, y: 280 },
      "tool.art.roundedRect"
    );
    const objectId = roundedRectDocument.selection.objectIds[0] ?? "";
    await renderMainWindow(roundedRectDocument);

    expect(container.querySelector<HTMLElement>(`[data-object-id="${objectId}"]`)?.dataset.graphicInteractionMode)
      .toBe("corner-radius-edit");

    const object = graphicById(roundedRectDocument, objectId);
    const target = { x: object.x + object.width / 2, y: object.y + object.height / 2 };
    const graphicElement = container.querySelector<HTMLElement>(`[data-object-id="${objectId}"].graphic-object`);
    if (!graphicElement) {
      throw new Error("Expected selected rounded rectangle element.");
    }

    await act(async () => {
      dispatchPointer(graphicElement, "pointerdown", target, 31, 2);
      dispatchPointer(graphicElement, "pointerup", target, 31, 2);
    });

    expect(container.querySelector<HTMLElement>(`[data-object-id="${objectId}"]`)?.dataset.graphicInteractionMode)
      .toBe("object-transform");
    expect(container.querySelector('[data-art-transform-frame="true"]')).not.toBeNull();
    expect(container.querySelector('[data-selection-rotate-handle="true"]')).toBeNull();
    await holdShiftForRotationHandles();
    expect(container.querySelector('[data-selection-rotate-handle="true"]')).not.toBeNull();
    expect(container.querySelector("[data-graphic-corner-radius-handle=\"true\"]")).toBeNull();
  });

  it("resizes selected graphic shapes with live geometry instead of scaling selection chrome", async () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Graphic Shape Resize Chrome"),
      { x: 260, y: 210 },
      "tool.art.rect"
    );
    const objectId = document.selection.objectIds[0] ?? "";
    await renderMainWindow(document);
    const before = debugArtObject(objectId);
    const beforeFrame = container.querySelector<HTMLElement>('[data-art-transform-frame="true"]');
    if (!beforeFrame) {
      throw new Error("Expected art transform frame before resize.");
    }
    expectFrameUsesPlanBounds(beforeFrame, before.plan);

    const dragStart = {
      x: before.object.x + before.object.width,
      y: before.object.y + before.object.height
    };
    const dragEnd = { x: dragStart.x + 38, y: dragStart.y + 32 };

    await act(async () => {
      dispatchPointer(resizeHandle("bottom-right"), "pointerdown", dragStart, 33);
      dispatchPointer(pageElement(), "pointermove", dragEnd, 33);
    });
    await flushScheduledPreview();

    const duringObjectElement = container.querySelector<HTMLElement>(`[data-object-id="${objectId}"].graphic-object`);
    expect(duringObjectElement?.dataset.artTransformPreview).toBeUndefined();
    const during = debugArtObject(objectId);
    expect(during.object.width).toBeGreaterThan(before.object.width);
    expect(during.object.height).toBeGreaterThan(before.object.height);
    const duringFrame = container.querySelector<HTMLElement>('[data-art-transform-frame="true"]');
    if (!duringFrame) {
      throw new Error("Expected art transform frame during resize.");
    }
    expectFrameUsesPlanBounds(duringFrame, during.plan);

    await act(async () => {
      dispatchPointer(pageElement(), "pointerup", dragEnd, 33);
    });
    expect(container.querySelector('[data-can-undo="true"]')).not.toBeNull();
  });

  it("drags a selected polyline node as one undoable path edit", async () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Polyline Node Drag"),
      { x: 220, y: 180 },
      "tool.art.polyline"
    );
    const objectId = document.selection.objectIds[0] ?? "";
    await renderMainWindow(document);
    const before = debugArtObject(objectId).object;
    const middleNode = before.data.pathNodes?.[1]?.point;
    if (!middleNode) {
      throw new Error("Expected inserted polyline middle node.");
    }
    const target = { x: middleNode.x + 26, y: middleNode.y - 18 };

    expect(container.querySelector<HTMLElement>(`[data-object-id="${objectId}"]`)?.dataset.graphicInteractionMode).toBe("path-edit");
    expect(container.querySelectorAll("[data-graphic-path-node-index]")).toHaveLength(3);
    expect(container.querySelector("[data-art-transform-frame=\"true\"]")).toBeNull();

    await act(async () => {
      dispatchPointer(pathNodeHandle(1), "pointerdown", middleNode, 29);
      dispatchPointer(pageElement(), "pointermove", target, 29);
      dispatchPointer(pageElement(), "pointerup", target, 29);
    });
    const after = debugArtObject(objectId).object;

    expect(after.data.artPathKind).toBe("polyline");
    expect(after.data.pathNodes?.[0]?.point).toEqual(before.data.pathNodes?.[0]?.point);
    expect(after.data.pathNodes?.[1]?.point.x).toBeCloseTo(target.x, 3);
    expect(after.data.pathNodes?.[1]?.point.y).toBeCloseTo(target.y, 3);
    expect(after.data.pathNodes?.[2]?.point).toEqual(before.data.pathNodes?.[2]?.point);
    expect(container.querySelector('[data-can-undo="true"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "z",
        metaKey: true
      }));
    });

    expect(debugArtObject(objectId).object.data.pathNodes?.[1]?.point).toEqual(middleNode);
  });

  it("splits a clicked art line with scissors as an undoable path edit", async () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Scissors Split"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = document.selection.objectIds[0] ?? "";
    await renderMainWindow(document, { initialActiveToolCommandId: "tool.art.scissors" });
    const before = debugArtObject(objectId);
    const middle = before.projectedEditPoints?.middle;
    if (!middle) {
      throw new Error("Expected projected line middle.");
    }

    await act(async () => {
      dispatchPointer(objectElement(objectId), "pointerdown", middle, 77);
    });
    const after = debugArtObject(objectId).object;

    expect(after.data.artPathKind).toBe("polyline");
    expect(after.data.pathNodes).toHaveLength(3);
    expect(after.data.pathNodes?.[1]?.point.x).toBeCloseTo(middle.x, 3);
    expect(after.data.pathNodes?.[1]?.point.y).toBeCloseTo(middle.y, 3);
    expect(container.querySelector('[data-can-undo="true"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "z",
        metaKey: true
      }));
    });

    const undone = debugArtObject(objectId).object;
    expect(undone.data.artPathKind).toBe("line");
    expect(undone.data.pathNodes).toBeUndefined();
  });

  it("shows the new polyline node immediately after a scissors split", async () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Scissors Polyline Feedback"),
      { x: 220, y: 180 },
      "tool.art.polyline"
    );
    const objectId = document.selection.objectIds[0] ?? "";
    await renderMainWindow(document, { initialActiveToolCommandId: "tool.art.scissors" });
    const before = debugArtObject(objectId).object;
    const start = before.data.pathNodes?.[0]?.point;
    const next = before.data.pathNodes?.[1]?.point;
    if (!start || !next) {
      throw new Error("Expected inserted polyline nodes.");
    }
    const splitPoint = {
      x: (start.x + next.x) / 2,
      y: (start.y + next.y) / 2
    };

    expect(container.querySelector('[data-active-tool="tool.art.scissors"]')).not.toBeNull();
    expect(container.querySelectorAll("[data-graphic-path-node-index]")).toHaveLength(0);

    await act(async () => {
      dispatchPointer(objectElement(objectId), "pointerdown", splitPoint, 78);
    });
    const after = debugArtObject(objectId).object;
    const selectedHandle = container.querySelector<HTMLElement>('[data-graphic-path-node-selected="true"]');

    expect(container.querySelector('[data-active-tool="tool.art.scissors"]')).not.toBeNull();
    expect(container.querySelector<HTMLElement>(`[data-object-id="${objectId}"]`)?.dataset.graphicInteractionMode).toBe("path-edit");
    expect(after.data.pathNodes).toHaveLength(4);
    expect(container.querySelectorAll("[data-graphic-path-node-index]")).toHaveLength(4);
    expect(selectedHandle?.dataset.graphicPathNodeIndex).toBe("1");
    expect(after.data.pathNodes?.[1]?.point.x).toBeCloseTo(splitPoint.x, 3);
    expect(after.data.pathNodes?.[1]?.point.y).toBeCloseTo(splitPoint.y, 3);
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Scissors: node added; click path for more; Esc exits");
  });

  it("exits the scissors tool with Escape", async () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Scissors Escape"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    await renderMainWindow(document, { initialActiveToolCommandId: "tool.art.scissors" });

    expect(container.querySelector('[data-active-tool="tool.art.scissors"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true
      }));
    });

    expect(container.querySelector('[data-active-tool="tool.select"]')).not.toBeNull();
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Selection: click object or canvas; drag moves or selects; choose another tool");
  });

  it("exits idle drawing tools with Escape", async () => {
    await renderMainWindow(createPhase4Document("Idle Tool Escape"), { initialActiveToolCommandId: "tool.art.circle" });

    expect(container.querySelector('[data-active-tool="tool.art.circle"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true
      }));
    });

    expect(container.querySelector('[data-active-tool="tool.select"]')).not.toBeNull();
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Selection: click object or canvas; drag moves or selects; choose another tool");
  });

  it("commits a line-to-quadratic drag as one undoable history entry", async () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Path Undo"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = document.selection.objectIds[0] ?? "";
    await renderMainWindow(document);
    const middle = debugArtObject(objectId).projectedEditPoints?.middle;
    if (!middle) {
      throw new Error("Expected projected middle handle.");
    }

    await act(async () => {
      dispatchPointer(pathHandle("middle"), "pointerdown", middle, 2);
      dispatchPointer(pageElement(), "pointermove", { x: middle.x, y: middle.y - 2 }, 2);
      dispatchPointer(pageElement(), "pointermove", { x: middle.x, y: middle.y - 24 }, 2);
      dispatchPointer(pageElement(), "pointerup", { x: middle.x, y: middle.y - 24 }, 2);
    });

    expect(debugArtObject(objectId).object.data.artPathKind).toBe("quadratic");
    expect(container.querySelector('[data-can-undo="true"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "z",
        metaKey: true
      }));
    });

    expect(debugArtObject(objectId).object.data.artPathKind).toBe("line");
  });

  it("keeps a quadratic path editable after deselecting and reselecting through its hit target", async () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Path Reselect"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = document.selection.objectIds[0] ?? "";
    await renderMainWindow(document);
    const middle = debugArtObject(objectId).projectedEditPoints?.middle;
    if (!middle) {
      throw new Error("Expected projected middle handle.");
    }

    await act(async () => {
      dispatchPointer(pathHandle("middle"), "pointerdown", middle, 3);
      dispatchPointer(pageElement(), "pointermove", { x: middle.x, y: middle.y - 20 }, 3);
      dispatchPointer(pageElement(), "pointerup", { x: middle.x, y: middle.y - 20 }, 3);
    });
    await act(async () => {
      dispatchPointer(pageElement(), "pointerdown", { x: 20, y: 20 }, 4);
      dispatchPointer(pageElement(), "pointerup", { x: 20, y: 20 }, 4);
    });
    expect(container.querySelector("[data-graphic-path-handle]")).toBeNull();

    const hitTarget = container.querySelector<SVGElement>(".graphic-glyph-hit-target");
    if (!hitTarget) {
      throw new Error("Expected graphic hit target.");
    }
    const start = debugArtObject(objectId).projectedEditPoints?.start;
    if (!start) {
      throw new Error("Expected projected start point.");
    }
    await act(async () => {
      dispatchPointer(hitTarget, "pointerdown", start, 5);
      dispatchPointer(hitTarget, "pointerup", start, 5);
    });

    expect(debugArtObject(objectId).editPoints?.pathKind).toBe("quadratic");
    expect(container.querySelector('[data-graphic-path-handle="middle"]')).not.toBeNull();
  });

  it("uses a wide invisible hit target to select a thin semantic arc", async () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Thin Arc Hit Target"),
      { x: 220, y: 180 },
      "tool.art.arc270"
    );
    const objectId = inserted.selection.objectIds[0] ?? "";
    const graphic = graphicById(inserted, objectId);
    const document = applyPatch(
      applyPatch(inserted, {
        op: "updateObject",
        objectId,
        changes: {
          style: {
            ...graphic.style,
            strokeWidth: 1
          }
        }
      }),
      { op: "setSelection", pageId: inserted.pages[0].id, objectIds: [] }
    );
    await renderMainWindow(document);

    const hitTarget = container.querySelector<SVGElement>(".graphic-glyph-hit-target");
    if (!hitTarget) {
      throw new Error("Expected graphic hit target.");
    }
    expect(Number(hitTarget.getAttribute("stroke-width"))).toBeGreaterThan(1);
    expect(Number(hitTarget.getAttribute("stroke-width"))).toBeGreaterThanOrEqual(14);
    expect(container.querySelector("[data-graphic-path-handle]")).toBeNull();

    const middle = debugArtObject(objectId).projectedEditPoints?.middle;
    if (!middle) {
      throw new Error("Expected projected arc middle.");
    }
    await act(async () => {
      dispatchPointer(hitTarget, "pointerdown", middle, 6);
      dispatchPointer(hitTarget, "pointerup", middle, 6);
    });

    expect(container.querySelector('[data-graphic-path-handle="middle"]')).not.toBeNull();
    expect(debugArtObject(objectId).editPoints?.pathKind).toBe("arc");
  });

  it("keeps a rotated and tilted arc middle handle attached after drag", async () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Projected Arc Handle"),
      { x: 220, y: 180 },
      "tool.art.arc270"
    );
    const objectId = inserted.selection.objectIds[0] ?? "";
    const graphic = graphicById(inserted, objectId);
    const document = applyPatch(inserted, {
      op: "updateObject",
      objectId,
      changes: {
        rotation: 28,
        style: {
          ...graphic.style,
          tiltXDegrees: 18,
          tiltYDegrees: -12
        }
      }
    });
    await renderMainWindow(document);
    const middle = debugArtObject(objectId).projectedEditPoints?.middle;
    if (!middle) {
      throw new Error("Expected projected arc middle.");
    }
    const target = { x: middle.x + 8, y: middle.y - 8 };

    await act(async () => {
      dispatchPointer(pathHandle("middle"), "pointerdown", middle, 7);
      dispatchPointer(pageElement(), "pointermove", target, 7);
      dispatchPointer(pageElement(), "pointermove", target, 7);
      dispatchPointer(pageElement(), "pointerup", target, 7);
    });
    const after = debugArtObject(objectId);

    expect(after.object.data.artPathKind).toBe("arc");
    expect(after.object.data.pathControlPoint).toBeUndefined();
    expect(Math.hypot(
      (after.projectedEditPoints?.middle.x ?? 0) - target.x,
      (after.projectedEditPoints?.middle.y ?? 0) - target.y
    )).toBeLessThan(0.75);
  });

  it("moves the visible stroke with the object after endpoint editing", async () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Endpoint Edit Object Drag"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = document.selection.objectIds[0] ?? "";
    await renderMainWindow(document);
    const end = debugArtObject(objectId).projectedEditPoints?.end;
    if (!end) {
      throw new Error("Expected projected end handle.");
    }
    const editedEnd = { x: end.x + 34, y: end.y + 10 };

    await act(async () => {
      dispatchPointer(pathHandle("end"), "pointerdown", end, 8);
      dispatchPointer(pageElement(), "pointermove", editedEnd, 8);
      dispatchPointer(pageElement(), "pointerup", editedEnd, 8);
    });
    const beforeDrag = debugArtObject(objectId);
    const beforePathD = pathD(".graphic-glyph-path");
    const beforeHitD = pathD(".graphic-glyph-hit-target");
    const dragStart = beforeDrag.projectedEditPoints?.middle;
    if (!dragStart || !beforeDrag.projectedEditPoints) {
      throw new Error("Expected projected line edit points.");
    }
    const dx = 30;
    const dy = 18;
    const hitTarget = container.querySelector<SVGElement>(".graphic-glyph-hit-target");
    if (!hitTarget) {
      throw new Error("Expected graphic hit target.");
    }

    await act(async () => {
      dispatchPointer(hitTarget, "pointerdown", dragStart, 9);
      dispatchPointer(pageElement(), "pointermove", { x: dragStart.x + dx, y: dragStart.y + dy }, 9);
      dispatchPointer(pageElement(), "pointerup", { x: dragStart.x + dx, y: dragStart.y + dy }, 9);
    });
    const afterDrag = debugArtObject(objectId);

    expect(afterDrag.object.x).toBeCloseTo(beforeDrag.object.x + dx, 3);
    expect(afterDrag.object.y).toBeCloseTo(beforeDrag.object.y + dy, 3);
    expect(afterDrag.object.data.lineStart?.x).toBeCloseTo((beforeDrag.object.data.lineStart?.x ?? 0) + dx, 3);
    expect(afterDrag.object.data.lineStart?.y).toBeCloseTo((beforeDrag.object.data.lineStart?.y ?? 0) + dy, 3);
    expect(afterDrag.object.data.lineEnd?.x).toBeCloseTo((beforeDrag.object.data.lineEnd?.x ?? 0) + dx, 3);
    expect(afterDrag.object.data.lineEnd?.y).toBeCloseTo((beforeDrag.object.data.lineEnd?.y ?? 0) + dy, 3);
    expectProjectedPointShift(afterDrag.projectedEditPoints?.start, beforeDrag.projectedEditPoints.start, dx, dy);
    expectProjectedPointShift(afterDrag.projectedEditPoints?.end, beforeDrag.projectedEditPoints.end, dx, dy);
    expect(pathD(".graphic-glyph-path")).toBe(beforePathD);
    expect(pathD(".graphic-glyph-hit-target")).toBe(beforeHitD);
    expect(pathD(".graphic-glyph-hit-target")).toBe(pathD(".graphic-glyph-path"));
  });

  it("keeps quadratic stroke, hit target, handles, and box aligned after reselect and object drag", async () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Quadratic Drag Alignment"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = document.selection.objectIds[0] ?? "";
    await renderMainWindow(document);
    const middle = debugArtObject(objectId).projectedEditPoints?.middle;
    if (!middle) {
      throw new Error("Expected projected middle handle.");
    }

    await act(async () => {
      dispatchPointer(pathHandle("middle"), "pointerdown", middle, 10);
      dispatchPointer(pageElement(), "pointermove", { x: middle.x + 8, y: middle.y - 28 }, 10);
      dispatchPointer(pageElement(), "pointerup", { x: middle.x + 8, y: middle.y - 28 }, 10);
    });
    await act(async () => {
      dispatchPointer(pageElement(), "pointerdown", { x: 20, y: 20 }, 11);
      dispatchPointer(pageElement(), "pointerup", { x: 20, y: 20 }, 11);
    });
    expect(container.querySelector("[data-graphic-path-handle]")).toBeNull();

    const reselectPoint = debugArtObject(objectId).projectedEditPoints?.middle;
    const hitTarget = container.querySelector<SVGElement>(".graphic-glyph-hit-target");
    if (!reselectPoint || !hitTarget) {
      throw new Error("Expected quadratic hit target and middle point.");
    }
    await act(async () => {
      dispatchPointer(hitTarget, "pointerdown", reselectPoint, 12);
      dispatchPointer(hitTarget, "pointerup", reselectPoint, 12);
    });
    expect(container.querySelector('[data-graphic-path-handle="middle"]')).not.toBeNull();
    await waitPastDoublePressWindow();

    const beforeDrag = debugArtObject(objectId);
    if (!beforeDrag.projectedEditPoints) {
      throw new Error("Expected projected quadratic edit points.");
    }
    const beforePathD = pathD(".graphic-glyph-path");
    const beforeHitD = pathD(".graphic-glyph-hit-target");
    const beforeHandles = {
      start: pathHandleLocalPosition("start"),
      middle: pathHandleLocalPosition("middle"),
      end: pathHandleLocalPosition("end")
    };
    const dx = -24;
    const dy = 32;

    await act(async () => {
      dispatchPointer(hitTarget, "pointerdown", beforeDrag.projectedEditPoints!.middle, 13);
      dispatchPointer(pageElement(), "pointermove", {
        x: beforeDrag.projectedEditPoints!.middle.x + dx,
        y: beforeDrag.projectedEditPoints!.middle.y + dy
      }, 13);
      dispatchPointer(pageElement(), "pointerup", {
        x: beforeDrag.projectedEditPoints!.middle.x + dx,
        y: beforeDrag.projectedEditPoints!.middle.y + dy
      }, 13);
    });
    const afterDrag = debugArtObject(objectId);

    expect(afterDrag.object.data.artPathKind).toBe("quadratic");
    expect(afterDrag.object.x).toBeCloseTo(beforeDrag.object.x + dx, 3);
    expect(afterDrag.object.y).toBeCloseTo(beforeDrag.object.y + dy, 3);
    expectProjectedPointShift(afterDrag.projectedEditPoints?.start, beforeDrag.projectedEditPoints.start, dx, dy);
    expectProjectedPointShift(afterDrag.projectedEditPoints?.middle, beforeDrag.projectedEditPoints.middle, dx, dy);
    expectProjectedPointShift(afterDrag.projectedEditPoints?.end, beforeDrag.projectedEditPoints.end, dx, dy);
    expect(pathD(".graphic-glyph-path")).toBe(beforePathD);
    expect(pathD(".graphic-glyph-hit-target")).toBe(beforeHitD);
    expect(pathD(".graphic-glyph-hit-target")).toBe(pathD(".graphic-glyph-path"));
    expect(pathHandleLocalPosition("start")).toEqual(beforeHandles.start);
    expect(pathHandleLocalPosition("middle")).toEqual(beforeHandles.middle);
    expect(pathHandleLocalPosition("end")).toEqual(beforeHandles.end);
  });

  it("resizes a bent line with its visible curve, hit target, handles, and box still aligned", async () => {
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Quadratic Resize Alignment"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = document.selection.objectIds[0] ?? "";
    await renderMainWindow(document);
    const middle = debugArtObject(objectId).projectedEditPoints?.middle;
    if (!middle) {
      throw new Error("Expected projected middle handle.");
    }

    await act(async () => {
      dispatchPointer(pathHandle("middle"), "pointerdown", middle, 14);
      dispatchPointer(pageElement(), "pointermove", { x: middle.x + 12, y: middle.y - 30 }, 14);
      dispatchPointer(pageElement(), "pointerup", { x: middle.x + 12, y: middle.y - 30 }, 14);
    });
    const bent = debugArtObject(objectId);
    const transformPress = bent.projectedEditPoints?.middle;
    const hitTarget = container.querySelector<SVGElement>(".graphic-glyph-hit-target");
    if (!transformPress || !hitTarget) {
      throw new Error("Expected quadratic hit target and transform press point.");
    }

    await act(async () => {
      dispatchPointer(hitTarget, "pointerdown", transformPress, 15, 2);
      dispatchPointer(hitTarget, "pointerup", transformPress, 15, 2);
    });
    const transformFrame = container.querySelector<HTMLElement>('[data-art-transform-frame="true"]');
    expect(transformFrame).not.toBeNull();
    if (!transformFrame) {
      throw new Error("Expected art transform frame.");
    }
    expectFrameUsesPlanBounds(transformFrame, debugArtObject(objectId).plan);
    expect(container.querySelector("[data-graphic-path-handle]")).toBeNull();

    const beforeResize = debugArtObject(objectId);
    const beforePathD = pathD(".graphic-glyph-path");
    const beforeLineStart = beforeResize.object.data.lineStart;
    const beforeLineEnd = beforeResize.object.data.lineEnd;
    const beforeControl = beforeResize.object.data.pathControlPoint;
    if (!beforeLineStart || !beforeLineEnd || !beforeControl) {
      throw new Error("Expected explicit quadratic geometry before resize.");
    }
    const dragStart = {
      x: beforeResize.object.x + beforeResize.object.width,
      y: beforeResize.object.y + beforeResize.object.height
    };
    const dragEnd = { x: dragStart.x + 44, y: dragStart.y + 26 };

    await act(async () => {
      dispatchPointer(resizeHandle("bottom-right"), "pointerdown", dragStart, 16);
      dispatchPointer(pageElement(), "pointermove", dragEnd, 16);
      dispatchPointer(pageElement(), "pointerup", dragEnd, 16);
    });
    const afterResize = debugArtObject(objectId);

    expect(afterResize.object.data.artPathKind).toBe("quadratic");
    expect(afterResize.object.width).toBeGreaterThan(beforeResize.object.width);
    expect(afterResize.object.height).toBeGreaterThan(beforeResize.object.height);
    expect(afterResize.object.data.lineStart?.x).not.toBeCloseTo(beforeLineStart.x, 3);
    expect(afterResize.object.data.lineEnd?.x).not.toBeCloseTo(beforeLineEnd.x, 3);
    expect(afterResize.object.data.pathControlPoint?.y).not.toBeCloseTo(beforeControl.y, 3);
    expect(pathD(".graphic-glyph-path")).not.toBe(beforePathD);
    expect(pathD(".graphic-glyph-hit-target")).toBe(pathD(".graphic-glyph-path"));

    await act(async () => {
      dispatchPointer(pageElement(), "pointerdown", { x: 20, y: 20 }, 17);
      dispatchPointer(pageElement(), "pointerup", { x: 20, y: 20 }, 17);
    });
    expect(container.querySelector("[data-graphic-path-handle]")).toBeNull();

    const reselectPoint = debugArtObject(objectId).projectedEditPoints?.middle;
    const resizedHitTarget = container.querySelector<SVGElement>(".graphic-glyph-hit-target");
    if (!reselectPoint || !resizedHitTarget) {
      throw new Error("Expected resized quadratic hit target and middle point.");
    }
    await act(async () => {
      dispatchPointer(resizedHitTarget, "pointerdown", reselectPoint, 18);
      dispatchPointer(resizedHitTarget, "pointerup", reselectPoint, 18);
    });
    expect(container.querySelector('[data-graphic-path-handle="middle"]')).not.toBeNull();
    await waitPastDoublePressWindow();

    const beforeDrag = debugArtObject(objectId);
    const dragPoint = beforeDrag.projectedEditPoints?.middle;
    if (!dragPoint || !beforeDrag.projectedEditPoints) {
      throw new Error("Expected resized quadratic edit points before object drag.");
    }
    const dx = 18;
    const dy = -22;
    const postResizePathD = pathD(".graphic-glyph-path");

    await act(async () => {
      dispatchPointer(resizedHitTarget, "pointerdown", dragPoint, 19);
      dispatchPointer(pageElement(), "pointermove", { x: dragPoint.x + dx, y: dragPoint.y + dy }, 19);
      dispatchPointer(pageElement(), "pointerup", { x: dragPoint.x + dx, y: dragPoint.y + dy }, 19);
    });
    const afterDrag = debugArtObject(objectId);

    expect(afterDrag.object.x).toBeCloseTo(beforeDrag.object.x + dx, 3);
    expect(afterDrag.object.y).toBeCloseTo(beforeDrag.object.y + dy, 3);
    expectProjectedPointShift(afterDrag.projectedEditPoints?.start, beforeDrag.projectedEditPoints.start, dx, dy);
    expectProjectedPointShift(afterDrag.projectedEditPoints?.middle, beforeDrag.projectedEditPoints.middle, dx, dy);
    expectProjectedPointShift(afterDrag.projectedEditPoints?.end, beforeDrag.projectedEditPoints.end, dx, dy);
    expect(pathD(".graphic-glyph-path")).toBe(postResizePathD);
    expect(pathD(".graphic-glyph-hit-target")).toBe(pathD(".graphic-glyph-path"));
  });

  it("does not bake a rotated line on a non-drag path handle click", async () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Rotated Handle Click"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = inserted.selection.objectIds[0] ?? "";
    const document = applyPatch(inserted, {
      op: "updateObject",
      objectId,
      changes: {
        rotation: 38
      }
    });
    await renderMainWindow(document);
    const end = debugArtObject(objectId).projectedEditPoints?.end;
    if (!end) {
      throw new Error("Expected projected end handle.");
    }

    await act(async () => {
      dispatchPointer(pathHandle("end"), "pointerdown", end, 20);
      dispatchPointer(pageElement(), "pointerup", end, 20);
    });
    const afterClick = debugArtObject(objectId);

    expect(afterClick.object.rotation).toBeCloseTo(38, 3);
    expect(afterClick.object.data.lineStart).toBeUndefined();
    expect(afterClick.object.data.lineEnd).toBeUndefined();
    expect(afterClick.object.data.pathControlPoint).toBeUndefined();
    expect(container.querySelector('[data-can-undo="true"]')).toBeNull();
  });

  it("bakes a rotated line before endpoint drag and keeps handles attached through reselect and undo", async () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Rotated Endpoint Drag"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = inserted.selection.objectIds[0] ?? "";
    const document = applyPatch(inserted, {
      op: "updateObject",
      objectId,
      changes: {
        rotation: 41
      }
    });
    await renderMainWindow(document);
    const before = debugArtObject(objectId);
    const start = before.projectedEditPoints?.start;
    const end = before.projectedEditPoints?.end;
    if (!start || !end) {
      throw new Error("Expected rotated line edit points.");
    }
    const target = { x: end.x + 32, y: end.y + 12 };

    await act(async () => {
      dispatchPointer(pathHandle("end"), "pointerdown", end, 21);
      dispatchPointer(pageElement(), "pointermove", target, 21);
      dispatchPointer(pageElement(), "pointerup", target, 21);
    });
    const afterDrag = debugArtObject(objectId);

    expect(afterDrag.object.rotation).toBeCloseTo(0, 3);
    expect(afterDrag.object.data.artPathKind).toBe("line");
    expect(afterDrag.object.data.lineStart).toBeDefined();
    expect(afterDrag.object.data.lineEnd).toBeDefined();
    expect(Math.hypot(
      (afterDrag.projectedEditPoints?.start.x ?? 0) - start.x,
      (afterDrag.projectedEditPoints?.start.y ?? 0) - start.y
    )).toBeLessThan(0.75);
    expect(Math.hypot(
      (afterDrag.projectedEditPoints?.end.x ?? 0) - target.x,
      (afterDrag.projectedEditPoints?.end.y ?? 0) - target.y
    )).toBeLessThan(0.75);
    expect(container.querySelector('[data-can-undo="true"]')).not.toBeNull();

    await act(async () => {
      dispatchPointer(pageElement(), "pointerdown", { x: 20, y: 20 }, 22);
      dispatchPointer(pageElement(), "pointerup", { x: 20, y: 20 }, 22);
    });
    expect(container.querySelector("[data-graphic-path-handle]")).toBeNull();

    const hitTarget = container.querySelector<SVGElement>(".graphic-glyph-hit-target");
    const reselectPoint = debugArtObject(objectId).projectedEditPoints?.end;
    if (!hitTarget || !reselectPoint) {
      throw new Error("Expected baked line hit target.");
    }
    await act(async () => {
      dispatchPointer(hitTarget, "pointerdown", reselectPoint, 23);
      dispatchPointer(hitTarget, "pointerup", reselectPoint, 23);
    });
    expect(container.querySelector('[data-graphic-path-handle="end"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "z",
        metaKey: true
      }));
    });
    const undone = debugArtObject(objectId);

    expect(undone.object.rotation).toBeCloseTo(41, 3);
    expect(undone.object.data.lineStart).toBeUndefined();
    expect(undone.object.data.lineEnd).toBeUndefined();
    expect(undone.object.data.pathControlPoint).toBeUndefined();
  });

  it("bakes X/Y projected quadratic geometry before endpoint length edits so the opposite endpoint stays pinned", async () => {
    const inserted = insertNativeArtGraphicObject(
      createPhase4Document("Tilted Quadratic Endpoint Drag"),
      { x: 220, y: 180 },
      "tool.art.line"
    );
    const objectId = inserted.selection.objectIds[0] ?? "";
    const linePoints = nativeGraphicPathEditPoints(graphicById(inserted, objectId));
    if (!linePoints) {
      throw new Error("Expected inserted line edit points.");
    }
    const bent = updateNativeGraphicPathHandle(
      inserted,
      objectId,
      "middle",
      { x: linePoints.middle.x - 36, y: linePoints.middle.y + 58 }
    );
    const bentGraphic = graphicById(bent, objectId);
    const tilted = applyPatch(bent, {
      op: "updateObject",
      objectId,
      changes: {
        rotation: 28,
        style: {
          ...bentGraphic.style,
          tiltXDegrees: 128,
          tiltYDegrees: -94
        }
      }
    });
    await renderMainWindow(tilted);

    const before = debugArtObject(objectId);
    const start = before.projectedEditPoints?.start;
    const end = before.projectedEditPoints?.end;
    if (!start || !end) {
      throw new Error("Expected projected tilted quadratic endpoints.");
    }
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const length = Math.hypot(dx, dy);
    const target = {
      x: end.x + dx / length * 145,
      y: end.y + dy / length * 145
    };

    await act(async () => {
      dispatchPointer(pathHandle("end"), "pointerdown", end, 24);
      dispatchPointer(pageElement(), "pointermove", {
        x: end.x + (target.x - end.x) * 0.5,
        y: end.y + (target.y - end.y) * 0.5
      }, 24);
      dispatchPointer(pageElement(), "pointermove", target, 24);
      dispatchPointer(pageElement(), "pointerup", target, 24);
    });
    const after = debugArtObject(objectId);

    expect(after.object.data.artPathKind).toBe("quadratic");
    expect(after.object.rotation).toBeCloseTo(0, 3);
    expect(after.object.style.tiltXDegrees).toBeUndefined();
    expect(after.object.style.tiltYDegrees).toBeUndefined();
    expectProjectedPointPinned(after.projectedEditPoints?.start, start);
    expectProjectedPointPinned(after.projectedEditPoints?.middle, before.projectedEditPoints!.middle, 6);
    expect(Math.hypot(
      (after.projectedEditPoints?.end.x ?? 0) - target.x,
      (after.projectedEditPoints?.end.y ?? 0) - target.y
    )).toBeLessThan(0.75);
    expect(pathD(".graphic-glyph-hit-target")).toBe(pathD(".graphic-glyph-path"));
  });

  it("drags an existing arrow to move it while the arrow tool is still active", async () => {
    // Arrow mode doubles as the arrow-editing mode: pressing an arrow's body (anywhere that isn't
    // one of its handles) moves it, so repositioning never needs a trip to the Select tool.
    const document = applyNativeArtLineToolAtPoint(
      createPhase4Document("Arrow Move In Arrow Mode"),
      { x: 200, y: 300 },
      { x: 360, y: 300 },
      "tool.art.reactionArrow"
    );
    const objectId = document.selection.objectIds[0] ?? "";
    await renderMainWindow(document, { initialActiveToolCommandId: "tool.art.reactionArrow" });
    const before = debugArtObject(objectId);
    const renderedArrowCount = () => container.querySelectorAll(".graphic-object").length;
    const arrowsBefore = renderedArrowCount();

    // Hover first: arrow mode opens the hovered arrow for editing, which is what routes the press
    // to a move instead of drawing a new arrow.
    await act(async () => {
      dispatchPointer(objectElement(objectId), "pointermove", { x: 280, y: 300 }, 31);
    });
    await act(async () => {
      dispatchPointer(objectElement(objectId), "pointerdown", { x: 280, y: 300 }, 31);
      dispatchPointer(pageElement(), "pointermove", { x: 320, y: 340 }, 31);
      dispatchPointer(pageElement(), "pointerup", { x: 320, y: 340 }, 31);
    });

    const after = debugArtObject(objectId);
    expect(after.object.x - before.object.x).toBeCloseTo(40, 0);
    expect(after.object.y - before.object.y).toBeCloseTo(40, 0);
    // Moved the existing arrow rather than drawing an extra one on top of it.
    expect(renderedArrowCount()).toBe(arrowsBefore);
  });

  it("commits a dragged chain with its structure re-derived, not the pre-drag SMILES", async () => {
    // Preview frames deliberately skip the whole-molecule SMILES/chemistry derivation; the COMMIT
    // must not. The chain branch hardcoded the preview flag for both, so a chain dragged off an
    // existing atom committed with the pre-drag `structure` — invisible on canvas, but any editor
    // round-trip or SMILES export afterwards silently dropped the appended chain.
    const seeded = applyNativeTemplateToolAtPoint(
      createPhase4Document("Chain Drag Commit"),
      { x: 200, y: 260 },
      "benzene"
    );
    const moleculeId = seeded.selection.objectIds[0] ?? "";
    const molecule = seeded.pages[0].objects.find((object) => object.id === moleculeId);
    if (!molecule || molecule.type !== "molecule") {
      throw new Error("Expected a seeded molecule.");
    }
    const anchorAtom = molecule.atoms[0];
    const structureBefore = molecule.structure;
    const atomsBefore = molecule.atoms.length;

    await renderMainWindow(seeded, { initialActiveToolCommandId: "tool.chain" });

    // Press on the anchor atom and drag away to grow a chain.
    await act(async () => {
      dispatchPointer(objectElement(moleculeId), "pointerdown", { x: anchorAtom.x, y: anchorAtom.y }, 51);
    });
    for (let step = 1; step <= 4; step += 1) {
      await act(async () => {
        dispatchPointer(pageElement(), "pointermove", { x: anchorAtom.x + step * 26, y: anchorAtom.y - step * 12 }, 51);
      });
    }
    await act(async () => {
      dispatchPointer(pageElement(), "pointerup", { x: anchorAtom.x + 104, y: anchorAtom.y - 48 }, 51);
    });

    const bridge = window.__CHEMDRAFT_AGENT__;
    if (!bridge) {
      throw new Error("Expected agent bridge.");
    }
    const committed = bridge.snapshot().document.pages[0].objects.find((object) => object.id === moleculeId);
    if (!committed || committed.type !== "molecule") {
      throw new Error("Expected the molecule after the drag.");
    }

    // The graph actually grew...
    expect(committed.atoms.length).toBeGreaterThan(atomsBefore);
    // ...and the derived structure grew with it, rather than staying at the pre-drag SMILES.
    expect(committed.structure).not.toBe(structureBefore);
  });

  it("draws a flexible chain that bends along the pointer path", async () => {
    // The flexible variant accumulates the pointer path across the drag: an L-shaped drag must
    // produce a chain that turns the corner, where the straight tool would ride the single
    // press→release axis. The far end landing near the second leg is the proof of the bend.
    await renderMainWindow(createPhase4Document("Flexible Chain Drag"), {
      initialActiveToolCommandId: "tool.chainFlexible"
    });

    await act(async () => {
      dispatchPointer(pageElement(), "pointerdown", { x: 150, y: 150 }, 61);
    });
    for (let step = 1; step <= 6; step += 1) {
      await act(async () => {
        dispatchPointer(pageElement(), "pointermove", { x: 150 + step * 25, y: 150 }, 61);
      });
    }
    for (let step = 1; step <= 6; step += 1) {
      await act(async () => {
        dispatchPointer(pageElement(), "pointermove", { x: 300, y: 150 + step * 25 }, 61);
      });
    }
    await act(async () => {
      dispatchPointer(pageElement(), "pointerup", { x: 300, y: 300 }, 61);
    });

    const bridge = window.__CHEMDRAFT_AGENT__;
    if (!bridge) {
      throw new Error("Expected agent bridge.");
    }
    const chain = bridge.snapshot().document.pages[0].objects.find((object) => object.type === "molecule");
    if (!chain || chain.type !== "molecule") {
      throw new Error("Expected the flexible chain molecule.");
    }

    expect(chain.atoms.length).toBeGreaterThanOrEqual(10);
    expect(chain.bonds.length).toBe(chain.atoms.length - 1);
    // Early atoms ride the first (horizontal) leg...
    const third = chain.atoms[2];
    expect(Math.abs(third.y - 150)).toBeLessThan(25);
    // ...and the tail turned the corner down the second leg instead of continuing along the
    // straight press→release diagonal (which would put it far left of x≈300).
    const tail = chain.atoms[chain.atoms.length - 1];
    expect(Math.abs(tail.x - 300)).toBeLessThan(30);
    expect(tail.y).toBeGreaterThan(220);
  });

  it("deletes the hovered arrow on Delete while the arrow tool is active", async () => {
    // Two arrows, with the SECOND left selected: Delete must take the one under the pointer, not the
    // selected one, or this passes on the ordinary delete-selection path without exercising hover.
    const hoveredDocument = applyNativeArtLineToolAtPoint(
      createPhase4Document("Arrow Delete On Hover"),
      { x: 200, y: 300 },
      { x: 360, y: 300 },
      "tool.art.reactionArrow"
    );
    const hoveredId = hoveredDocument.selection.objectIds[0] ?? "";
    const document = applyNativeArtLineToolAtPoint(
      hoveredDocument,
      { x: 200, y: 500 },
      { x: 360, y: 500 },
      "tool.art.reactionArrow"
    );
    const selectedId = document.selection.objectIds[0] ?? "";
    expect(selectedId).not.toBe(hoveredId);

    await renderMainWindow(document, { initialActiveToolCommandId: "tool.art.reactionArrow" });
    expect(container.querySelector(`[data-object-id="${hoveredId}"]`)).not.toBeNull();

    await act(async () => {
      // buttons: 0 — a genuine hover. Arrow mode only opens an arrow for editing when nothing is
      // being dragged, so a move with a button held would not register as hovering it.
      dispatchPointer(objectElement(hoveredId), "pointermove", { x: 280, y: 300 }, 32, 1, { buttons: 0 });
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Delete" }));
    });

    expect(container.querySelector(`[data-object-id="${hoveredId}"]`)).toBeNull();
    expect(container.querySelector(`[data-object-id="${selectedId}"]`)).not.toBeNull();
  });

  it("deletes the hovered arrow under the curved arrow tools too, not a different one", async () => {
    // Curved/fishhook arrows are arc-kind: they get hover targets and dot handles like straight
    // arrows, but the Delete branch gated on the narrower line-draw predicate, so it fell through to
    // the selected-object delete and destroyed the wrong arrow.
    const hoveredDocument = insertNativeArtGraphicObject(
      createPhase4Document("Arc Arrow Delete On Hover"),
      { x: 220, y: 300 },
      "tool.art.curvedArrow180"
    );
    const hoveredId = hoveredDocument.selection.objectIds[0] ?? "";
    const document = insertNativeArtGraphicObject(
      hoveredDocument,
      { x: 220, y: 520 },
      "tool.art.curvedArrow180"
    );
    const selectedId = document.selection.objectIds[0] ?? "";
    expect(selectedId).not.toBe(hoveredId);

    // The curved-arrow stamps are no longer activatable tools (the electron-push arrows replaced
    // them), but imported arc-arrow graphics still exist — any surviving arrow tool hover-edits them.
    await renderMainWindow(document, { initialActiveToolCommandId: "tool.art.reactionArrow" });

    await act(async () => {
      dispatchPointer(objectElement(hoveredId), "pointermove", { x: 260, y: 320 }, 41, 1, { buttons: 0 });
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Delete" }));
    });

    expect(container.querySelector(`[data-object-id="${hoveredId}"]`)).toBeNull();
    expect(container.querySelector(`[data-object-id="${selectedId}"]`)).not.toBeNull();
  });

  it("keeps the arrowhead handles mounted when Shift is pressed mid marker drag", async () => {
    // Shift is the marker drag's own modifier (resize one head instead of both), so pressing it must
    // not raise the Shift transform box — that unmounted the handle under the cursor mid-drag.
    const document = insertNativeArtGraphicObject(
      createPhase4Document("Marker Drag Shift"),
      { x: 220, y: 180 },
      "tool.art.resonanceArrow"
    );
    const objectId = document.selection.objectIds[0] ?? "";
    await renderMainWindow(document, { initialActiveToolCommandId: "tool.art.resonanceArrow" });

    // Hover so the arrow opens for editing and its marker handles mount.
    await act(async () => {
      dispatchPointer(objectElement(objectId), "pointermove", { x: 260, y: 190 }, 42, 1, { buttons: 0 });
    });
    const markerHandle = container.querySelector<HTMLElement>("[data-graphic-marker-handle]");
    if (!markerHandle) {
      throw new Error("Expected an arrowhead size handle.");
    }

    await act(async () => {
      dispatchPointer(markerHandle, "pointerdown", { x: 300, y: 190 }, 43);
    });
    // Shift down mid-drag: the handles must survive it.
    await holdShiftForRotationHandles();
    expect(container.querySelector("[data-graphic-marker-handle]")).not.toBeNull();
    expect(container.querySelector("[data-object-resize-corner]")).toBeNull();

    await act(async () => {
      dispatchPointer(pageElement(), "pointerup", { x: 320, y: 190 }, 43);
    });
    await releaseShiftForRotationHandles();
  });
});
