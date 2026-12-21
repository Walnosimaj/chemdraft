// @vitest-environment jsdom
// J10c palette-hex-field-keeps-keyboard: Return in a palette colour picker's HEX field or in an
// RGB/CMYK channel draft must commit as before AND hand the keyboard back to the document window,
// exactly like Return in an inspector number field (C-00 8c), so the next one-key tool shortcut
// (t for the Text tool) works without a canvas click. Escape and IME composition keep their old
// behaviour. The agent bridge skips focus changes (AGENTS.md §5), so this uses real DOM focus and
// keyboard events on the focused input.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { applyPatches, createEmptyDocument, DefaultNativeTextStyle, type MoleculeObject } from "@chemdraft/chem-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PaletteWindow } from "./PaletteWindow";
import { PalettePopoverWindow } from "./PalettePopoverWindow";
import { cmykToRgbColor, hexToRgbColor, rgbToCmykColor, rgbToHexColor } from "./ToolPalette";
import { createArtInspectorModel, selectedGraphicObjectsForArtInspector } from "./artInspectorModel";
import { createMoleculeInspectorModel } from "./moleculeInspectorModel";
import { createPhase4Document, insertNativeArtGraphicObject } from "./documentWorkflow";
import { moleculeStructureBondLengthCommandId, objectCustomColorCommandId, objectGradientStopColorCommandId } from "./commands";
import {
  broadcastToolsetTextStyle, createToolsetTextStylePayload, sendPaletteCommand, sendPaletteCommandCommit
} from "./window-manager";
import type { NativePanelFocusEvent } from "./plugins/pluginPanelInputFocus";
import { saveKeybindingSettings } from "./keybindingSettings";
import { MemoryStorage } from "./testSupport/memoryStorage";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  platform: "macos" as "macos" | "windows" | "linux"
}));
vi.mock("@tauri-apps/api/core", async original => ({
  ...await original<typeof import("@tauri-apps/api/core")>(), invoke: native.invoke }));
vi.mock("./window-manager", async (original) => ({
  ...await original<typeof import("./window-manager")>(),
  isDesktopRuntime: () => true,
  sendPaletteCommand: vi.fn(async () => undefined),
  sendPaletteCommandCommit: vi.fn(async () => undefined),
  sendPaletteCommandCancel: vi.fn(async () => undefined),
  sendPaletteCommandPreview: vi.fn(async () => undefined),
  startPaletteWindowDrag: vi.fn(async () => undefined),
  listenForToolsetPopoverContent: vi.fn(async () => () => undefined)
}));
vi.mock("./window-manager/tauriEvents", async (original) => ({
  ...await original<typeof import("./window-manager/tauriEvents")>(),
  listenCurrentWindowEvent: vi.fn(async (_name: string, _listener: (event: { payload: NativePanelFocusEvent }) => void) =>
    () => undefined)
}));
vi.mock("./keyboardShortcuts", async (original) => {
  const actual = await original<typeof import("./keyboardShortcuts")>();
  return {
    ...actual,
    detectDesktopShortcutPlatform: () => native.platform,
    createDesktopShortcutRegistry: (...args: Parameters<typeof actual.createDesktopShortcutRegistry>) =>
      actual.createDesktopShortcutRegistry(args[0], {
        ...(typeof args[1] === "object" ? args[1] : {}), platform: native.platform
      })
  };
});

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function flush() {
  await act(async () => {
    for (let i = 0; i < 50; i++) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0)); // Settled control-focus check.
  });
}

/** A selected rectangle with a two-stop gradient fill: its stop colour picker is inline in the palette. */
function gradientArtModel() {
  const rectDocument = insertNativeArtGraphicObject(createPhase4Document(), { x: 100, y: 100 }, "tool.art.rect");
  const objectId = rectDocument.selection.objectIds[0] ?? "";
  const document = applyPatches(rectDocument, [{
    op: "updateObject",
    objectId,
    changes: {
      style: {
        fillPaint: {
          kind: "linear-gradient", units: "object", x1: 0, y1: 0, x2: 1, y2: 1,
          stops: [{ offset: 0, color: "#1d7f68" }, { offset: 1, color: "#ffffff", opacity: 0.35 }]
        },
        fillColor: "#1d7f68",
        fillMode: "solid"
      }
    }
  }]);
  return createArtInspectorModel({
    document, selectedGraphicObjects: selectedGraphicObjectsForArtInspector(document), requestedPaintTarget: "fill"
  });
}

function lengthModel(length: number) {
  const doc = createEmptyDocument({ id: "doc_return_text", pageId: "page_return_text", title: "Return text" });
  const molecule: MoleculeObject = {
    id: "mol_return_text", type: "molecule", x: 120, y: 120, width: 80, height: 40,
    rotation: 0, style: {}, structureFormat: "smiles", structure: "CO",
    atoms: [
      { id: "c", element: "C", x: 140, y: 160, formalCharge: 0 },
      { id: "o", element: "O", x: 200, y: 160, formalCharge: 0 }
    ],
    bonds: [{ id: "b", fromAtomId: "c", toAtomId: "o", order: "single" }],
    superatoms: [], rGroups: []
  };
  const model = createMoleculeInspectorModel(
    applyPatches(doc, [{ op: "addObject", pageId: doc.pages[0].id, object: molecule }]),
    { selectedObjectIds: ["mol_return_text"] }
  );
  model.structure.values.bondLengthPx = { value: length, mixed: false };
  return model;
}

describe.each(["macos", "windows", "linux"] as const)("Return in a palette colour text field hands the keyboard back (%s)", (platform) => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    native.platform = platform;
    vi.stubGlobal("localStorage", new MemoryStorage());
    saveKeybindingSettings({ scheme: "chemdraw" });
    native.invoke.mockReset().mockImplementation(async (command: string, args?: { editing: boolean }) =>
      command === "register_plugin_panel_input_focus" ? "palette-page" : args?.editing);
    vi.mocked(sendPaletteCommand).mockClear();
    vi.mocked(sendPaletteCommandCommit).mockClear();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    await flush();
    vi.unstubAllGlobals();
  });

  function leases() {
    return native.invoke.mock.calls
      .filter(([command]) => command === "set_plugin_panel_input_focus")
      .map(([, args]) => args as { editing: boolean; returnFocus?: boolean });
  }

  function shell() {
    return container.querySelector<HTMLElement>(".palette-window-shell")!;
  }

  async function keydown(target: Element, key: string, init: KeyboardEventInit = {}) {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    await act(async () => target.dispatchEvent(event));
    await flush();
    return event;
  }

  async function type(input: HTMLInputElement, text: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
      input.dispatchEvent(new InputEvent("input", { inputType: "insertText", bubbles: true }));
    });
  }

  async function openStopColorPicker() {
    await act(async () => root.render(createElement(PaletteWindow, { toolsetId: "core.art", platform })));
    await flush();
    await act(async () => {
      await broadcastToolsetTextStyle(createToolsetTextStylePayload(
        DefaultNativeTextStyle, "normal", gradientArtModel(), "fill"));
    });
    const trigger = container.querySelector<HTMLButtonElement>('[data-art-gradient-stop-color-trigger="true"]')!;
    expect(trigger).not.toBeNull();
    await act(async () => trigger.click());
    await flush();
    const picker = container.querySelector<HTMLElement>('[aria-label="Gradient stop color picker"]')!;
    expect(picker).not.toBeNull();
    return picker;
  }

  async function focusField(input: HTMLInputElement) {
    await act(async () => input.focus());
    await flush();
    expect(document.activeElement).toBe(input);
    expect(leases().map((lease) => lease.editing)).toEqual([true]);
    expect(shell().dataset.paletteInputFocus).toBe("held");
  }

  async function expectReleasedThenTextTool(input: HTMLInputElement) {
    expect(document.activeElement).not.toBe(input);
    expect(shell().dataset.paletteInputFocus).toBeUndefined();
    expect(leases().map((lease) => lease.editing)).toEqual([true, false]);
    expect(leases().at(-1)).toMatchObject({ editing: false, returnFocus: true });
    // A following one-key tool shortcut reaches the document: t selects the Text tool.
    const t = await keydown(document.activeElement ?? document.body, "t");
    expect(t.defaultPrevented).toBe(true);
    expect(sendPaletteCommand).toHaveBeenCalledExactlyOnceWith("tool.text");
  }

  it("Return in the HEX field commits the colour once and hands the keyboard back", async () => {
    const picker = await openStopColorPicker();
    const input = picker.querySelector<HTMLInputElement>(".color-hex-field input")!;
    await focusField(input);
    await type(input, "#abc");
    const enter = await keydown(input, "Enter");
    // The field's own handler commits and claims Return; the release then ends the edit.
    expect(enter.defaultPrevented).toBe(true);
    expect(sendPaletteCommandCommit).toHaveBeenCalledExactlyOnceWith(objectGradientStopColorCommandId(0, "#aabbcc"));
    await expectReleasedThenTextTool(input);
    expect(sendPaletteCommandCommit).toHaveBeenCalledOnce();
  });

  it("Return in an RGB channel draft commits the colour once and hands the keyboard back", async () => {
    const picker = await openStopColorPicker();
    const input = picker.querySelector<HTMLInputElement>('[aria-label="RGB color"] input[type="number"]')!;
    expect(input.max).toBe("255");
    await focusField(input);
    await type(input, "200");
    expect(sendPaletteCommandCommit).not.toHaveBeenCalled();
    const enter = await keydown(input, "Enter");
    expect(enter.defaultPrevented).toBe(true);
    // #1d7f68 with red set to 200.
    expect(sendPaletteCommandCommit).toHaveBeenCalledExactlyOnceWith(objectGradientStopColorCommandId(0, "#c87f68"));
    await expectReleasedThenTextTool(input);
    expect(sendPaletteCommandCommit).toHaveBeenCalledOnce();
  });

  // CMYK shares the channel control with RGB, as its own case: its draft settles on Return, as one colour.
  it("Return in a CMYK channel draft commits the colour once and hands the keyboard back", async () => {
    const picker = await openStopColorPicker();
    const input = picker.querySelector<HTMLInputElement>('[aria-label="CMYK color"] input[type="number"]')!;
    expect(input.max).toBe("100");
    await focusField(input);
    await type(input, "10");
    expect(sendPaletteCommandCommit).not.toHaveBeenCalled();
    const enter = await keydown(input, "Enter");
    expect(enter.defaultPrevented).toBe(true);
    // #1d7f68 with cyan set to 10%, through the same conversion the control uses.
    const expected = rgbToHexColor(cmykToRgbColor({ ...rgbToCmykColor(hexToRgbColor("#1d7f68")!), c: 10 }));
    expect(expected).not.toBe("#1d7f68");
    expect(sendPaletteCommandCommit).toHaveBeenCalledExactlyOnceWith(objectGradientStopColorCommandId(0, expected));
    await expectReleasedThenTextTool(input);
    expect(sendPaletteCommandCommit).toHaveBeenCalledOnce();
  });

  it.each([
    { field: "HEX field", selector: ".color-hex-field input", text: "#abc" },
    { field: "RGB channel draft", selector: '[aria-label="RGB color"] input[type="number"]', text: "200" },
    { field: "CMYK channel draft", selector: '[aria-label="CMYK color"] input[type="number"]', text: "10" }
  ])("Return while composing in the $field does not release the field", async ({ selector, text }) => {
    const picker = await openStopColorPicker();
    const input = picker.querySelector<HTMLInputElement>(selector)!;
    await focusField(input);
    await type(input, text);
    const enter = await keydown(input, "Enter", { isComposing: true });
    expect(enter.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(input);
    expect(shell().dataset.paletteInputFocus).toBe("held");
    expect(leases().map((lease) => lease.editing)).toEqual([true]);
    expect(sendPaletteCommand).not.toHaveBeenCalled();
  });

  it.each([
    { field: "HEX field", selector: ".color-hex-field input", text: "#abc" },
    { field: "RGB channel draft", selector: '[aria-label="RGB color"] input[type="number"]', text: "200" }
  ])("Escape in the $field still discards the draft and finishes the lease without a commit", async ({ selector, text }) => {
    const picker = await openStopColorPicker();
    const input = picker.querySelector<HTMLInputElement>(selector)!;
    await focusField(input);
    await type(input, text);
    await keydown(input, "Escape");
    expect(sendPaletteCommandCommit).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(input);
    expect(leases().map((lease) => lease.editing)).toEqual([true, false]);
    expect(sendPaletteCommand).not.toHaveBeenCalled();
  });

  it("Return in an inspector number field still commits and hands the keyboard back", async () => {
    await act(async () => root.render(createElement(PaletteWindow, { toolsetId: "core.drawnStructureSettings", platform })));
    await flush();
    await act(async () => {
      await broadcastToolsetTextStyle(createToolsetTextStylePayload(
        DefaultNativeTextStyle, "normal", undefined, "fill", lengthModel(22)));
    });
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Target bond length"]')!;
    expect(input.hasAttribute("data-palette-number-draft")).toBe(true);
    await focusField(input);
    await type(input, "30");
    const enter = await keydown(input, "Enter");
    expect(enter.defaultPrevented).toBe(true);
    expect(sendPaletteCommandCommit).toHaveBeenCalledExactlyOnceWith(moleculeStructureBondLengthCommandId(30));
    await expectReleasedThenTextTool(input);
  });

  // The fill/stroke colour popover is its own native window with the same lease and release.
  it.each([
    { field: "HEX field", selector: ".color-hex-field input", text: "#abc", color: "#aabbcc" },
    { field: "RGB channel draft", selector: '[aria-label="RGB color"] input[type="number"]', text: "200", color: "#c81111" }
  ])("Return in the colour popover's $field commits once and hands the keyboard back", async ({ selector, text, color }) => {
    await act(async () => root.render(createElement(PalettePopoverWindow, { prewarm: true })));
    await flush();
    const input = container.querySelector<HTMLInputElement>(selector)!;
    expect(input).not.toBeNull();
    await act(async () => input.focus());
    await flush();
    expect(document.activeElement).toBe(input);
    expect(leases().map((lease) => lease.editing)).toEqual([true]);
    await type(input, text);
    const enter = await keydown(input, "Enter");
    expect(enter.defaultPrevented).toBe(true);
    expect(sendPaletteCommandCommit).toHaveBeenCalledExactlyOnceWith(objectCustomColorCommandId(color));
    expect(document.activeElement).not.toBe(input);
    expect(leases().map((lease) => lease.editing)).toEqual([true, false]);
    expect(leases().at(-1)).toMatchObject({ editing: false, returnFocus: true });
  });
});
