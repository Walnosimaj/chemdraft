// @vitest-environment jsdom
// ChemDraft 1.2.5: a pure insertion in the table-cell editor is placed at the editor's caret
// (tableCellEditor.tsx passes the caret to updateNativeTextObjectText), not where a text diff would
// put it. A letter typed before an identical letter therefore takes the style of the letter to its
// LEFT (Word), not of the identical letter after it. Harness from tableCellEditor.dom.test.tsx.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyPatches, type TableObject } from "@chemdraft/chem-core";
import { buildTableObject } from "@chemdraft/document-workflow-core";
import { planTableLayout, transformPointForObject } from "@chemdraft/layout-engine";
import { MainWindow } from "./MainWindow";
import { createPhase4Document } from "./documentWorkflow";
import { DOM_COMMAND_EVENT } from "./window-manager";
import { MemoryStorage } from "./testSupport/memoryStorage";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@scena/react-ruler", () => ({ default: () => <canvas /> }));
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe.each(["macos", "windows"] as const)("table cell caret insertion style (%s)", platform => {
  let container: HTMLDivElement, root: Root;
  const snapshot = () => window.__CHEMDRAFT_AGENT__!.snapshot();
  const currentTable = () => snapshot().document.pages[0].objects[0] as TableObject;
  const editor = () => container.querySelector<HTMLTextAreaElement>("[data-table-cell-editor] textarea");
  const canvas = () => container.querySelector<HTMLElement>(".canvas-region")!;
  const page = () => container.querySelector<HTMLElement>(".page")!;
  const scale = () => (snapshot().viewport as { scale: number }).scale;
  const nativeValueSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: [
      "setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"
    ] });
    vi.stubGlobal("localStorage", new MemoryStorage());
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    for (const method of ["setPointerCapture", "releasePointerCapture", "hasPointerCapture"]) {
      Object.defineProperty(Element.prototype, method, { configurable: true, value: () => false });
    }
    window.history.replaceState(null, "", "/?agentBridge=1");
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount()); container.remove();
    vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
    for (const method of ["setPointerCapture", "releasePointerCapture", "hasPointerCapture"]) Reflect.deleteProperty(Element.prototype, method);
    window.history.replaceState(null, "", "/"); delete window.__CHEMDRAFT_AGENT__;
  });
  async function mount() {
    let id = 0;
    const table = buildTableObject({ columns: [{ widthPx: 100, formula: "off" }, { widthPx: 110, formula: "off" }],
      rows: [["", ""], ["", ""]], style: { fontFamily: "Georgia", fontSizePx: 18 } },
    { id: "table-test", x: 80, y: 90, newId: prefix => `${prefix}-${++id}` }).object;
    table.rotation = 0;
    const empty = createPhase4Document("Table caret style");
    const doc = applyPatches(empty, [{ op: "addObject", pageId: empty.pages[0].id, object: table },
      { op: "setSelection", pageId: empty.pages[0].id, objectIds: [table.id] }]);
    await act(async () => root.render(<MainWindow initialDocument={doc} initialActiveToolCommandId="tool.select"
      initialPaletteMode="hidden" initialCrosshairsVisible={false} initialRulersVisible={false} nativePalette shortcutPlatform={platform} />));
    const rect = { x: 20, y: -30, left: 20, top: -30, right: 836, bottom: 1026, width: 816, height: 1056, toJSON: () => ({}) };
    vi.spyOn(page(), "getBoundingClientRect").mockReturnValue(rect);
    vi.spyOn(canvas(), "getBoundingClientRect").mockReturnValue({ ...rect, left: 0, top: 0, x: 0, y: 0 });
    vi.spyOn(canvas(), "clientWidth", "get").mockReturnValue(816);
    vi.spyOn(canvas(), "clientHeight", "get").mockReturnValue(1056);
  }
  async function pointer(target: EventTarget, type: string, x: number, y: number) {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0,
      buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y });
    Object.defineProperties(event, { pointerId: { value: 7 }, isPrimary: { value: true }, pointerType: { value: "mouse" } });
    await act(async () => target.dispatchEvent(event));
  }
  async function open() {
    const table = currentTable();
    const box = planTableLayout(table).cells.find(cell => cell.rowIndex === 0 && cell.columnIndex === 0)!.box;
    const point = transformPointForObject(table, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    const rect = page().getBoundingClientRect(), x = rect.left + point.x * scale(), y = rect.top + point.y * scale();
    const target = container.querySelector("[data-table-hit-target]")!;
    await pointer(target, "pointerdown", x, y); await pointer(page(), "pointerup", x, y);
    await pointer(target, "pointerdown", x, y); await pointer(page(), "pointerup", x, y);
    await act(async () => target.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2, clientX: x, clientY: y })));
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(editor()).not.toBeNull(); expect(document.activeElement).toBe(editor());
  }
  /** Set the textarea's value with the caret at `caret`, then fire input, as a keystroke does. */
  async function typeValue(value: string, caret = value.length) {
    await act(async () => {
      nativeValueSetter.call(editor(), value);
      editor()!.setSelectionRange(caret, caret);
      editor()!.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  async function selectRange(start: number, end: number) {
    await act(async () => {
      editor()!.setSelectionRange(start, end);
      editor()!.dispatchEvent(new Event("select", { bubbles: true }));
    });
  }
  async function key(name: string) {
    await act(async () => editor()!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));
  }
  async function command(commandId: string) {
    await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId } })));
  }
  const cell = () => currentTable().rows[0].cells[0];
  const runs = () => cell().spans.map(span => [span.text, span.script]);

  it("a letter typed before an identical letter takes the left letter's style", async () => {
    await mount(); await open();
    await typeValue("H2");
    // Subscript only the 2: "H" plain, "2" subscript.
    await selectRange(1, 2);
    await command("text.script.subscript");
    // Caret between H and the subscript 2; type another 2. A text diff of "H2" -> "H22" would put
    // the new 2 after the subscript 2 (and so make it subscript); the caret places it after the H.
    await typeValue("H22", 2);
    await key("Enter"); await key("Escape");
    expect(cell().text).toBe("H22");
    expect(runs()).toEqual([["H2", "normal"], ["2", "subscript"]]);
  });

  async function paste(text: string) {
    await act(async () => {
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: { getData: () => text } });
      editor()!.dispatchEvent(event);
    });
  }
  const letterWeights = () => cell().spans.flatMap(span =>
    [...span.text].map(letter => [letter, span.style.fontWeight === 700 ? 700 : 400]));

  // A change that REPLACES a selection is not an insertion at the caret, even when the text before and
  // after looks like one: "bbb" over the first two b's of "abbbx" reads as one "b" typed at offset 3.
  // ChemDraft styled it, before the caret placement (release/1.2.5), with the fourth b bold.
  it.each(["paste", "textarea input"] as const)(
    "a %s over a selection that looks like a one-letter insertion keeps the replaced styles", async path => {
      await mount(); await open();
      await typeValue("abbbx");
      await selectRange(1, 2);
      await command("text.bold");
      await selectRange(3, 4);
      await command("text.bold");
      await selectRange(1, 3);
      if (path === "paste") await paste("bbb");
      else {
        // Dictation or a text substitution: the textarea changes itself. The keyup records the selection.
        await act(async () => editor()!.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift", bubbles: true })));
        await typeValue("abbbbx", 4);
      }
      expect(editor()!.value).toBe("abbbbx");
      await key("Enter"); await key("Escape");
      expect(cell().text).toBe("abbbbx");
      expect(letterWeights()).toEqual([["a", 400], ["b", 700], ["b", 400], ["b", 700], ["b", 700], ["x", 400]]);
    });

  it("a paste at a collapsed caret still takes the letter to its left", async () => {
    await mount(); await open();
    await typeValue("H2");
    await selectRange(1, 2);
    await command("text.script.subscript");
    await selectRange(1, 1);
    await paste("2");
    await key("Enter"); await key("Escape");
    expect(cell().text).toBe("H22");
    expect(runs()).toEqual([["H2", "normal"], ["2", "subscript"]]);
  });
});
