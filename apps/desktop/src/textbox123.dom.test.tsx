// @vitest-environment jsdom
// Spec: docs/plans/textbox-behavior.md (lines H1-H3, C1-C2, S1-S2, W1, and line breaks). Real
// events only; the agent bridge is read for the committed document and never used to drive the editor.
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TextObject } from "@chemdraft/chem-core";
import {
  nativeTextEditorCaret, nativeTextEditorOffsetAtPoint, nativeTextObjectBoxHeight, planNativeTextEditorLayout, planTextObjectPlacement
} from "@chemdraft/layout-engine";
import {
  OWNER_TEXT, TEXTBOX_TEST_TIMEOUT, TEXTBOX_TYPING_TEST_TIMEOUT, textareaText, textboxHarness
} from "./textbox123.testHelpers";
import { textObjectFormattingRuns, updateNativeTextObjectText } from "./documentWorkflow";
import { DOM_COMMAND_EVENT } from "./window-manager";

describe.each(["macos", "windows"] as const)("text box 1.2.3 (%s)", platform => {
  const h = textboxHarness(platform);
  beforeEach(h.setup);
  afterEach(h.teardown);

  describe.each(["fixed-width", "auto"] as const)("%s (W1)", mode => {
    it("S1: a drag over lines 1-2 selects exactly that range and typing replaces only it", async () => {
      const text = mode === "auto" ? `${OWNER_TEXT.slice(0, 48)}\n${OWNER_TEXT.slice(48, 100)}\n${OWNER_TEXT.slice(100)}` : OWNER_TEXT;
      const editor = await h.mount(text, { width: 230, mode });
      const lines = h.layout().lines;
      expect(lines.length).toBeGreaterThanOrEqual(3);
      // The owner's gesture: press inside line 3, drag up to line 1 and release there.
      const from = lines[2]!.start + 4, to = lines[0]!.start + 6;
      await h.pointer(editor, "pointerdown", h.clientAt(from));
      await h.pointer(editor, "pointermove", h.clientAt(lines[1]!.start + 5));
      await h.pointer(editor, "pointermove", h.clientAt(to));
      await h.pointer(editor, "pointerup", h.clientAt(to));
      expect([editor.selectionStart, editor.selectionEnd, editor.selectionDirection]).toEqual([to, from, "backward"]);
      // What is highlighted is what is selected: rects on lines 0-2 only, ending at `from`.
      const rects = h.selectionRects();
      expect(rects.map(rect => Number(rect.dataset.line))).toEqual([0, 1, 2]);
      const lastRect = rects[2]!;
      expect(parseFloat(lastRect.style.left) + parseFloat(lastRect.style.width))
        .toBeCloseTo(nativeTextEditorCaret(h.layout(), from).x * h.scale(), 3);
      await h.type("X");
      expect(h.object().text).toBe(`${text.slice(0, to)}X${text.slice(from)}`);
      expect(h.object().text.endsWith("jhehehehe'")).toBe(true);
    }, TEXTBOX_TEST_TIMEOUT);

    it("C1: the caret is drawn where the next character goes while typing at the end of wrapped text", async () => {
      await h.mount("", { width: 230, mode });
      const typed = "it should not have delete the unselected hehehe but then again it shouldn't be doing this odd stuff with the cursor,";
      for (const character of typed) {
        await h.type(character);
        const drawn = h.caretBox();
        const expected = h.expectedCaretBox();
        expect(drawn, `caret after ${JSON.stringify(h.object().text)}`).toBeDefined();
        expect(drawn!.line).toBe(expected.line);
        expect(drawn!.left).toBeCloseTo(expected.left, 3);
        expect(drawn!.top).toBeCloseTo(expected.top, 3);
        // The next character goes on the last rendered line.
        expect(drawn!.line).toBe(h.layout().lines.length - 1);
      }
    }, TEXTBOX_TYPING_TEST_TIMEOUT);

    it("C2: clicking a glyph boundary puts the caret there on that rendered line", async () => {
      const editor = await h.mount(mode === "auto" ? "first line here\nsecond line there" : OWNER_TEXT, { width: 230, mode });
      const lines = h.layout().lines;
      for (const offset of [lines[1]!.start + 3, lines[0]!.start + 1, lines[lines.length - 1]!.end - 2]) {
        await h.click(editor, h.clientAt(offset), { timeGap: 1000 });
        expect([editor.selectionStart, editor.selectionEnd]).toEqual([offset, offset]);
        const drawn = h.caretBox()!;
        expect(drawn.offset).toBe(offset);
        expect(drawn.left).toBeCloseTo(h.expectedCaretBox().left, 3);
      }
    }, TEXTBOX_TEST_TIMEOUT);

    it("S2: double-click selects a word, triple-click the paragraph, shift-click extends", async () => {
      const text = mode === "auto" ? "alpha beta gamma\ndelta epsilon" : `${OWNER_TEXT}\nsecond paragraph`;
      const editor = await h.mount(text, { width: 230, mode });
      const word = text.indexOf(mode === "auto" ? "beta" : "party");
      const wordLength = mode === "auto" ? 4 : 5;
      const point = h.clientAt(word + 2);
      await h.click(editor, point, { timeGap: 1000 });
      await h.click(editor, point, { detail: 2, timeGap: 80 });
      expect([editor.selectionStart, editor.selectionEnd]).toEqual([word, word + wordLength]);
      await h.click(editor, point, { detail: 3, timeGap: 80 });
      const paragraphEnd = text.indexOf("\n");
      expect([editor.selectionStart, editor.selectionEnd]).toEqual([0, paragraphEnd]);
      // Shift-click right after a click (within the double-click time and distance) extends
      // from the click; it is not counted as a double-click.
      await h.click(editor, h.clientAt(2), { timeGap: 1000 });
      const dx = 3 / h.scale();
      const nearCaret = nativeTextEditorCaret(h.layout(), 2);
      const near = nativeTextEditorOffsetAtPoint(h.layout(), { x: nearCaret.x + dx, y: (nearCaret.top + nearCaret.bottom) / 2 }).offset;
      await h.click(editor, h.clientAt(2, "downstream", dx), { shiftKey: true });
      expect([editor.selectionStart, editor.selectionEnd]).toEqual([2, near]);
      await h.click(editor, h.clientAt(paragraphEnd + 3), { shiftKey: true });
      expect([editor.selectionStart, editor.selectionEnd]).toEqual([2, paragraphEnd + 3]);
      expect(h.caretBox()).toBeUndefined();
    }, TEXTBOX_TEST_TIMEOUT);

    it("S2: double-click selects the word under the pointer, not the one after the nearest caret stop", async () => {
      const text = "alpha beta\ngamma";
      const editor = await h.mount(text, { width: 230, mode });
      const [first, last] = [h.layout().lines[0]!, h.layout().lines.at(-1)!];
      expect([first.start, first.end, last.start, last.end]).toEqual([0, 10, 11, 16]);
      // A point a fraction of the way across the glyph at `offset` (page units from its left stop).
      const across = (offset: number, fraction: number) =>
        h.clientAt(offset, "downstream", (first.stops[offset + 1]! - first.stops[offset]!) * fraction);
      const doubleClick = async (point: { x: number; y: number }) => {
        await h.click(editor, point, { timeGap: 1000 });
        await h.click(editor, point, { detail: 2, timeGap: 80 });
        return [editor.selectionStart, editor.selectionEnd];
      };
      // The right half of alpha's last letter is nearest the caret stop after it (at the space).
      expect(await doubleClick(across(4, 0.75)), "right half of the last letter").toEqual([0, 5]);
      expect(await doubleClick(across(4, 0.25)), "left half of the last letter").toEqual([0, 5]);
      // Between the words: either half of the space selects the space.
      expect(await doubleClick(across(5, 0.25)), "left half of the space").toEqual([5, 6]);
      expect(await doubleClick(across(5, 0.75)), "right half of the space").toEqual([5, 6]);
      // The right half of the last letter before a line break, and past the end of that line,
      // select the line's last word, never the line break.
      expect(await doubleClick(across(9, 0.75)), "right half of the line's last letter").toEqual([6, 10]);
      expect(await doubleClick(h.clientAt(10, "downstream", 20)), "past the line end").toEqual([6, 10]);
      expect(await doubleClick(h.clientAt(16, "downstream", 20)), "past the text end").toEqual([11, 16]);
    }, TEXTBOX_TEST_TIMEOUT);

    it("CRLF: text stored with CRLF opens, hit-tests, highlights and types at the textarea's offsets", async () => {
      // An older file (or a Windows paste in an earlier build) stored "a\r\nb"; the textarea holds "a\nb".
      const editor = await h.mount("a\r\nb", { width: 230, mode, stored: true });
      expect(editor.value).toBe("a\nb");
      // Opened at the end: the caret is drawn after "b", on the second line.
      expect([editor.selectionStart, editor.selectionEnd]).toEqual([3, 3]);
      const opened = h.caretBox()!;
      expect([opened.offset, opened.line]).toEqual([3, 1]);
      expect(opened.left).toBeCloseTo(h.expectedCaretBox().left, 3);
      expect(opened.left).toBeGreaterThan(nativeTextEditorCaret(h.layout(), 2).x * h.scale());
      // Drag over "b": exactly "b" is selected and highlighted, and typing replaces only it.
      await h.drag(2, 3);
      expect([editor.selectionStart, editor.selectionEnd]).toEqual([2, 3]);
      const [rect, ...more] = h.selectionRects();
      expect(more).toEqual([]);
      expect(Number(rect!.dataset.line)).toBe(1);
      expect(parseFloat(rect!.style.width)).toBeCloseTo(
        (nativeTextEditorCaret(h.layout(), 3).x - nativeTextEditorCaret(h.layout(), 2).x) * h.scale(), 3);
      await h.type("X");
      expect(h.object().text).toBe("a\nX");
      const drawn = h.caretBox()!;
      expect([drawn.offset, drawn.line]).toEqual([3, 1]);
      expect(drawn.left).toBeCloseTo(h.expectedCaretBox().left, 3);
    }, TEXTBOX_TEST_TIMEOUT);

    it("CRLF: a drag over wrapped lines after CRLF breaks selects that range and typing replaces only it", async () => {
      const stored = mode === "auto"
        ? `${OWNER_TEXT.slice(0, 40)}\r\n${OWNER_TEXT.slice(40, 80)}\r\n${OWNER_TEXT.slice(80)}`
        : `first line\r\n${OWNER_TEXT}\r\nlast line`;
      const text = textareaText(stored);
      const editor = await h.mount(stored, { width: 230, mode, stored: true });
      const lines = h.layout().lines;
      expect(lines.length).toBeGreaterThanOrEqual(3);
      // Press on the third rendered line, drag up into the first: the range crosses a CRLF break.
      const from = lines[2]!.start + 4, to = lines[0]!.start + 3;
      await h.pointer(editor, "pointerdown", h.clientAt(from), { timeGap: 1000 });
      await h.pointer(editor, "pointermove", h.clientAt(to));
      await h.pointer(editor, "pointerup", h.clientAt(to));
      expect([editor.selectionStart, editor.selectionEnd, editor.selectionDirection]).toEqual([to, from, "backward"]);
      const rects = h.selectionRects();
      expect(rects.map(element => Number(element.dataset.line))).toEqual([0, 1, 2]);
      expect(parseFloat(rects[2]!.style.left) + parseFloat(rects[2]!.style.width))
        .toBeCloseTo(nativeTextEditorCaret(h.layout(), from).x * h.scale(), 3);
      await h.type("X");
      expect(h.object().text).toBe(`${text.slice(0, to)}X${text.slice(from)}`);
      const drawn = h.caretBox()!;
      expect(drawn.offset).toBe(to + 1);
      expect(drawn.left).toBeCloseTo(h.expectedCaretBox().left, 3);
    }, TEXTBOX_TEST_TIMEOUT);

    it("H2: lines typed into a box on the page bottom grow it past the bottom, never below its lowest drawn line", async () => {
      // Insertion clamps the box onto the bottom edge of the page.
      await h.mount("", { width: 160, mode, y: 1e6 });
      const placed = h.object();
      let previous: { lines: number; height: number; frame: number } | undefined;
      for (const character of "x\nmore\nend") {
        await h.type(character);
        const lines = h.layout().lines;
        const current = { lines: lines.length, height: h.object().height, frame: parseFloat(h.chrome().style.height) };
        expect(current.height, JSON.stringify(h.object().text)).toBeGreaterThanOrEqual(lines[lines.length - 1]!.bottom);
        expect(h.object().y).toBe(placed.y);
        if (previous?.lines === current.lines) {
          expect(current.height).toBe(previous.height);
          expect(current.frame).toBe(previous.frame);
        }
        previous = current;
      }
      expect(h.object().text).toBe("x\nmore\nend");
      expect(h.object().y + h.object().height).toBeGreaterThan(placed.y + placed.height);
    }, TEXTBOX_TYPING_TEST_TIMEOUT);
  });

  it("C2: a press hit-tests through the same measured page viewport the caret is drawn with", async () => {
    // The page SVG sits 7 x 3 px inside the page box (its border and letterboxing). The editor
    // chrome is placed by the SVG's screen matrix, so a press must be inverted through that matrix,
    // not through the page box.
    const svgOffset = { x: 7, y: 3 };
    const original = Object.getOwnPropertyDescriptor(SVGElement.prototype, "getScreenCTM");
    Object.defineProperty(SVGElement.prototype, "getScreenCTM", {
      configurable: true,
      value(this: SVGElement) {
        return this.classList.contains("page-svg-visual-layer")
          ? { a: 1, b: 0, c: 0, d: 1, e: svgOffset.x, f: svgOffset.y } as DOMMatrix : null;
      }
    });
    try {
      const editor = await h.mount(OWNER_TEXT, { width: 230 });
      expect(h.scale()).toBe(1);
      const lines = h.layout().lines;
      for (const target of [lines[1]!.start + 3, lines[0]!.start + 9]) {
        const at = h.clientAt(target);
        const press = { x: at.x + svgOffset.x, y: at.y + svgOffset.y };
        await h.click(editor, press, { timeGap: 1000 });
        expect([editor.selectionStart, editor.selectionEnd]).toEqual([target, target]);
        const drawn = h.caretBox()!;
        expect(drawn.offset).toBe(target);
        // Drawn where pressed: the chrome's left plus the caret's left is the press x.
        expect(parseFloat(h.chrome().style.left) + drawn.left).toBeCloseTo(press.x, 3);
      }
    } finally {
      if (original) Object.defineProperty(SVGElement.prototype, "getScreenCTM", original);
      else Reflect.deleteProperty(SVGElement.prototype, "getScreenCTM");
    }
  }, TEXTBOX_TEST_TIMEOUT);

  it("H1/H3: an opened auto-width box keeps one line's height while typing one line, even capped at the page edge", async () => {
    // The harness mounts a copy of the document, as a file opens: the box is not new, so it never wraps.
    await h.mount("", { width: 36, mode: "auto", x: 360 });
    const oneLine = nativeTextObjectBoxHeight({ ...h.object(), text: "x", spans: [] });
    let frameHeight: number | undefined;
    for (const character of "it should not have delete the unselected hehehe but then again it shouldn't be doing this odd stuff") {
      await h.type(character);
      expect(h.layout().lines).toHaveLength(1);
      expect(h.object().height, `height after ${JSON.stringify(h.object().text)}`).toBeCloseTo(oneLine, 6);
      const frame = parseFloat(h.chrome().style.height);
      if (frameHeight !== undefined) expect(frame).toBe(frameHeight);
      frameHeight = frame;
    }
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  /** Place a new box with a real Text-tool click on empty page, beside an opened box (H3). */
  const placeNewBox = async () => {
    // An opened box far below, so the page renders; the new box is placed on empty page with a click.
    await h.mount("x", { width: 36, mode: "auto", x: 100, y: 500 });
    const openedId = h.object().id;
    const pageElement = h.container.querySelector<HTMLElement>(".page")!;
    const textBoxes = () => window.__CHEMDRAFT_AGENT__!.snapshot().document.pages[0]!.objects
      .filter((candidate): candidate is TextObject => candidate.type === "text");
    const placedBox = () => textBoxes().find(candidate => candidate.id !== openedId);
    // The first click away may only close the open editor; the next one places the new box.
    for (let attempt = 0; attempt < 2 && !placedBox(); attempt += 1) {
      await h.click(pageElement, { x: 300 * h.scale(), y: 150 * h.scale() }, { timeGap: 1000 });
      await h.settle(100);
    }
    const placed = placedBox();
    expect(placed, "the Text tool placed a new box").toBeDefined();
    expect(placed!.style.textBoxSizingMode).toBe("auto");
    return { placed: placed!, placedBox };
  };

  it("H3: a box placed with the Text tool wraps at the page's right margin once typed past it", async () => {
    const { placedBox } = await placeNewBox();
    await h.type(`${OWNER_TEXT} ${OWNER_TEXT}`);
    await h.settle(100);
    const typed = placedBox()!;
    const page = window.__CHEMDRAFT_AGENT__!.snapshot().document.pages[0]!;
    const margin = page.width - page.layout.marginRightPx;
    expect(typed.text).toBe(`${OWNER_TEXT} ${OWNER_TEXT}`);
    expect(typed.style.textBoxSizingMode).toBe("fixed-width");
    expect(typed.x + typed.width).toBeLessThanOrEqual(margin + 1e-6);
    expect(typed.x + typed.width).toBeCloseTo(margin, 1);
    expect(planNativeTextEditorLayout(typed).lines.length).toBeGreaterThan(1);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("H3: Undo of the edit that made a new box wrap returns it to auto sizing with its old width", async () => {
    // Placing the box and its first typing are one edit; finish a short one first.
    const { placedBox } = await placeNewBox();
    await h.type("Short");
    const scale = h.scale();
    await h.press("Escape");
    expect(h.editor()).toBeNull();
    const before = placedBox()!;
    expect(before.style.textBoxSizingMode).toBe("auto");

    // Reopen the box with a Text-tool click on its glyphs and type past the margin: a second edit.
    const glyph = h.container.querySelector(`.page-svg-visual-layer [data-page-svg-object-visual="${before.id}"] text > tspan`)!;
    const anchor = planTextObjectPlacement(before);
    await h.click(glyph, { x: (anchor.x + 2) * scale, y: (anchor.y - 2) * scale }, { timeGap: 1000 });
    await h.settle(100);
    expect(h.editor(), "the placed box reopened").not.toBeNull();
    // Where the click put the caret does not matter: the line passes the margin either way.
    await h.type(` ${OWNER_TEXT} ${OWNER_TEXT}`);
    await h.settle(100);
    expect(placedBox()!.style.textBoxSizingMode).toBe("fixed-width");
    await h.press("Escape");
    expect(h.editor()).toBeNull();

    const command = platform === "macos" ? { metaKey: true } : { ctrlKey: true };
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", bubbles: true, cancelable: true, ...command })));
    await h.settle(100);
    const undone = placedBox()!;
    expect(undone.text).toBe(before.text);
    expect(undone.style.textBoxSizingMode).toBe("auto");
    expect(undone.width).toBe(before.width);
    expect([undone.x, undone.y]).toEqual([before.x, before.y]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  /** A native textarea undo or redo puts back the value and caret, then fires input with its type. */
  const nativeHistory = async (inputType: "historyUndo" | "historyRedo", value: string) => {
    await act(async () => {
      const editor = h.editor();
      h.setValue(editor, value);
      editor.setSelectionRange(value.length, value.length);
      editor.dispatchEvent(new InputEvent("input", { inputType, bubbles: true }));
    });
    await h.settle(20);
  };
  const pages = () => structuredClone(window.__CHEMDRAFT_AGENT__!.snapshot().document.pages);
  const appUndo = async () => {
    const command = platform === "macos" ? { metaKey: true } : { ctrlKey: true };
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", bubbles: true, cancelable: true, ...command })));
    await h.settle(100);
  };
  const frame = (box: TextObject) => ({
    x: box.x, y: box.y, width: box.width, height: box.height, mode: box.style.textBoxSizingMode
  });

  /** Place a new box, finish a short first edit, and reopen it: a second edit with its own history entry. */
  const reopenNewBox = async () => {
    const { placedBox } = await placeNewBox();
    await h.type("Short");
    const scale = h.scale();
    await h.press("Escape");
    expect(h.editor()).toBeNull();
    const before = placedBox()!;
    expect(before.style.textBoxSizingMode).toBe("auto");
    const glyph = h.container.querySelector(`.page-svg-visual-layer [data-page-svg-object-visual="${before.id}"] text > tspan`)!;
    const anchor = planTextObjectPlacement(before);
    await h.click(glyph, { x: (anchor.x + 2) * scale, y: (anchor.y - 2) * scale }, { timeGap: 1000 });
    await h.settle(100);
    expect(h.editor(), "the placed box reopened").not.toBeNull();
    // Type at the end, wherever the click put the caret.
    await act(async () => h.editor().setSelectionRange(before.text.length, before.text.length));
    return { before, placedBox };
  };

  /** Close the editor and undo once: with no Edit Text entry, that undoes placing the box. */
  const expectNoEditTextEntry = async (placedBox: () => TextObject | undefined) => {
    await h.press("Escape");
    expect(h.editor()).toBeNull();
    await appUndo();
    expect(placedBox(), "undo removed the placed box: the edit left no history entry").toBeUndefined();
  };

  it("H3: in-editor undo back to the start returns a wrapped new box to auto width, leaving no edit", async () => {
    const { before, placedBox } = await reopenNewBox();
    const start = pages();
    await h.type(` ${OWNER_TEXT}`);
    await h.settle(100);
    expect(placedBox()!.style.textBoxSizingMode).toBe("fixed-width");

    await nativeHistory("historyUndo", before.text);
    const undone = placedBox()!;
    expect(undone.text).toBe(before.text);
    expect(frame(undone)).toEqual(frame(before));
    expect(pages()).toEqual(start);
    await expectNoEditTextEntry(placedBox);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("H3: in-editor undo through a Backspace to a pre-wrap text returns every step to its own frame", async () => {
    const { before, placedBox } = await reopenNewBox();
    const start = pages();
    // Every input is its own native undo step here; record the text and frame each one left.
    const steps = [{ text: before.text, frame: frame(before) }];
    const record = () => {
      const box = placedBox()!;
      steps.push({ text: box.text, frame: frame(box) });
    };
    // Type until the box wraps at the margin, then three characters more.
    let wrappedAt = -1;
    for (const character of ` ${OWNER_TEXT}`) {
      await h.type(character);
      record();
      if (wrappedAt < 0 && steps.at(-1)!.frame.mode === "fixed-width") wrappedAt = steps.length - 1;
      if (wrappedAt >= 0 && steps.length - 1 === wrappedAt + 3) break;
    }
    expect(wrappedAt, "the box wrapped").toBeGreaterThan(1);
    const longest = steps.at(-1)!.text;
    const shortestWrapped = steps[wrappedAt]!.text.length;
    // Backspace to a text from before the wrap: shorter than any text that wrapped. The box stays fixed-width.
    while (placedBox()!.text.length > shortestWrapped - 3) {
      await h.deleteKey("Backspace");
      record();
    }
    const preWrap = steps.at(-1)!;
    expect(preWrap.text.length).toBeLessThan(shortestWrapped);
    expect(preWrap.frame.mode).toBe("fixed-width");
    const firstReached = steps.findIndex(step => step.text === preWrap.text);
    expect(firstReached).toBeLessThan(wrappedAt);
    expect(steps[firstReached]!.frame.mode, "the same text, first reached before the wrap, was auto").toBe("auto");
    // Type past the margin again.
    for (const character of longest.slice(preWrap.text.length)) {
      await h.type(character);
      record();
    }
    expect(placedBox()!.text).toBe(longest);
    const modeAt = (index: number) => index < wrappedAt ? "auto" : "fixed-width";
    steps.forEach((step, index) => expect(step.frame.mode, `step ${index}`).toBe(modeAt(index)));

    // Undo one step at a time to the start: each step gets back its own frame, whatever its text.
    for (let index = steps.length - 2; index >= 0; index -= 1) {
      await nativeHistory("historyUndo", steps[index]!.text);
      const box = placedBox()!;
      expect(box.text, `undo to step ${index}`).toBe(steps[index]!.text);
      expect(box.style.textBoxSizingMode, `undo to step ${index}`).toBe(modeAt(index));
      expect(frame(box), `undo to step ${index}`).toEqual(steps[index]!.frame);
    }
    expect(pages()).toEqual(start);
    // And redo goes forward through the same steps again.
    for (let index = 1; index < steps.length; index += 1) {
      await nativeHistory("historyRedo", steps[index]!.text);
      const box = placedBox()!;
      expect(box.text, `redo to step ${index}`).toBe(steps[index]!.text);
      expect(box.style.textBoxSizingMode, `redo to step ${index}`).toBe(modeAt(index));
      expect(frame(box), `redo to step ${index}`).toEqual(steps[index]!.frame);
    }
    await nativeHistory("historyUndo", before.text);
    expect(pages()).toEqual(start);
    await expectNoEditTextEntry(placedBox);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("H3: an alignment change made while editing is kept by in-editor undo, as a resize is", async () => {
    const { before, placedBox } = await reopenNewBox();
    expect(before.style.textAlign ?? "left").toBe("left");
    await h.type(" ab");
    const typed = placedBox()!;
    await act(async () => window.dispatchEvent(new CustomEvent(DOM_COMMAND_EVENT, { detail: { commandId: "text.align.right" } })));
    await h.settle(50);
    expect(h.editor(), "the editor stayed open").not.toBeNull();
    const aligned = placedBox()!;
    expect(aligned.style.textAlign).toBe("right");
    expect(frame(aligned), "the alignment change alone leaves the frame as it was").toEqual(frame(typed));
    const right = aligned.x + aligned.width;
    await act(async () => h.editor().setSelectionRange(typed.text.length, typed.text.length));
    await h.type(" cd");
    const more = placedBox()!;
    expect(more.x + more.width, "a right-aligned box grows to the left").toBeCloseTo(right, 6);

    await nativeHistory("historyUndo", typed.text);
    expect(frame(placedBox()!)).toEqual(frame(aligned));
    // Undone past the alignment change, the box is laid out for the alignment it has now: its right edge stays.
    await nativeHistory("historyUndo", before.text);
    const undone = placedBox()!;
    expect(undone.text).toBe(before.text);
    expect(undone.style.textAlign).toBe("right");
    expect(undone.style.textBoxSizingMode).toBe("auto");
    expect(undone.width).toBeCloseTo(before.width, 6);
    expect(undone.x + undone.width).toBeCloseTo(right, 6);
    await nativeHistory("historyRedo", typed.text);
    expect(frame(placedBox()!)).toEqual(frame(aligned));
    await nativeHistory("historyRedo", more.text);
    expect(frame(placedBox()!)).toEqual(frame(more));
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("H3: a handle resize made while editing survives in-editor undo and redo", async () => {
    const { before, placedBox } = await reopenNewBox();
    await h.type(" ab");
    const typed = placedBox()!.text;
    const page = h.container.querySelector(".page")!;
    const handle = h.container.querySelector('[data-text-resize-edge="right"]')!;
    const current = placedBox()!;
    const y = (current.y + 5) * h.scale();
    await h.pointer(handle, "pointerdown", { x: (current.x + current.width) * h.scale(), y }, { timeGap: 1000 });
    await h.pointer(page, "pointermove", { x: (current.x + 150) * h.scale(), y });
    await h.pointer(page, "pointerup", { x: (current.x + 150) * h.scale(), y });
    expect(h.editor(), "the editor stayed open").not.toBeNull();
    const resized = placedBox()!;
    expect([resized.width, resized.style.textBoxSizingMode]).toEqual([150, "fixed-width"]);
    await act(async () => h.editor().setSelectionRange(typed.length, typed.length));
    await h.type(" cd");
    const more = placedBox()!.text;
    expect(placedBox()!.width).toBe(150);

    await nativeHistory("historyUndo", typed);
    expect(placedBox()!.text).toBe(typed);
    expect(frame(placedBox()!)).toEqual(frame(resized));
    await nativeHistory("historyRedo", more);
    expect(placedBox()!.text).toBe(more);
    expect([placedBox()!.width, placedBox()!.style.textBoxSizingMode]).toEqual([150, "fixed-width"]);
    // Even undone past the resize, the text undo leaves the resize alone.
    await nativeHistory("historyUndo", typed);
    await nativeHistory("historyUndo", before.text);
    expect(placedBox()!.text).toBe(before.text);
    expect([placedBox()!.width, placedBox()!.style.textBoxSizingMode]).toEqual([150, "fixed-width"]);
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("H3: an opened or imported auto box never wraps, and in-editor undo re-measures it as before", async () => {
    for (const stored of [false, true]) {
      await h.mount("Short", { width: 36, mode: "auto", x: 300, stored });
      const opened = h.object();
      await act(async () => h.editor().setSelectionRange(5, 5));
      await h.type(` ${OWNER_TEXT}`);
      expect(h.object().style.textBoxSizingMode).toBe("auto");
      expect(h.layout().lines).toHaveLength(1);
      const typed = window.__CHEMDRAFT_AGENT__!.snapshot().document;
      await nativeHistory("historyUndo", "Short");
      const undone = h.object();
      expect(undone.text).toBe("Short");
      expect(undone.style.textBoxSizingMode).toBe("auto");
      // Re-measured from the text as before 1.2.5, not put back to a recorded frame.
      const expected = updateNativeTextObjectText(typed, opened.id, "Short", opened, undefined, textObjectFormattingRuns(opened));
      expect(undone).toEqual(expected.pages[0]!.objects.find(candidate => candidate.id === opened.id));
      h.teardown();
      h.setup();
    }
  }, TEXTBOX_TYPING_TEST_TIMEOUT);

  it("H1/H2: a fixed-width box changes height only when its wrapped line count changes, never below content", async () => {
    await h.mount("", { width: 160 });
    let previous = { lines: h.layout().lines.length, height: h.object().height, frame: parseFloat(h.chrome().style.height) };
    for (const character of `${OWNER_TEXT} and then more`) {
      await h.type(character);
      const lines = h.layout().lines;
      const current = { lines: lines.length, height: h.object().height, frame: parseFloat(h.chrome().style.height) };
      if (current.lines === previous.lines) {
        expect(current.height).toBe(previous.height);
        expect(current.frame).toBe(previous.frame);
      }
      expect(current.height).toBeGreaterThanOrEqual(lines[lines.length - 1]!.bottom);
      previous = current;
    }
  }, TEXTBOX_TYPING_TEST_TIMEOUT);
});
