import { textObjectWithNormalizedLineBreaks } from "@chemdraft/layout-engine";
import type { CSSProperties } from "react";
import type { TextObject, TextSpan } from "@chemdraft/chem-core";
import { textObjectSpansForRendering } from "@chemdraft/layout-engine";
import type { NativeTextSelectionRange } from "../../documentWorkflow";

export function TextObjectContent({ object, noWrap = false }: {
  object: TextObject; noWrap?: boolean;
}) {
  return (
    <span className="text-object-content"
      style={noWrap ? { whiteSpace: "pre", overflowWrap: "normal" } : undefined}>
      {textObjectSpansForRendering(object).map((span, index) => (
        <span
          className="text-object-run"
          data-text-script={span.script}
          style={textSpanCss(span)}
          key={`${span.script}-${index}-${span.text}`}
        >
          {span.text}
        </span>
      ))}
    </span>
  );
}

export function textScriptForTextObject(object: TextObject): TextSpan["script"] {
  const scripts = new Set(
    textObjectSpansForRendering(object)
      .filter((span) => span.text.length > 0)
      .map((span) => span.script)
  );

  return scripts.size === 1 ? [...scripts][0] ?? "normal" : "normal";
}

export function textScriptForTextRange(stored: TextObject, range: NativeTextSelectionRange): TextSpan["script"] {
  // The range is the editor's (LF line breaks); read an older CRLF object the same way.
  const object = textObjectWithNormalizedLineBreaks(stored);
  const start = Math.max(0, Math.min(range.start, range.end, object.text.length));
  const end = Math.max(0, Math.min(Math.max(range.start, range.end), object.text.length));
  if (start === end) {
    return textScriptForTextObject(object);
  }

  let offset = 0;
  const scripts = new Set<TextSpan["script"]>();
  textObjectSpansForRendering(object).forEach((span) => {
    const spanStart = offset;
    const spanEnd = offset + span.text.length;
    offset = spanEnd;
    if (spanEnd > start && spanStart < end) {
      scripts.add(span.script);
    }
  });

  return scripts.size === 1 ? [...scripts][0] ?? "normal" : "normal";
}

export function textStyleForTextRange(stored: TextObject, range: NativeTextSelectionRange): Record<string, unknown> {
  // The range is the editor's (LF line breaks); read an older CRLF object the same way.
  const object = textObjectWithNormalizedLineBreaks(stored);
  const start = Math.max(0, Math.min(range.start, range.end, object.text.length));
  const end = Math.max(0, Math.min(Math.max(range.start, range.end), object.text.length));
  if (start === end) {
    return {};
  }

  let offset = 0;
  const covered: TextSpan[] = [];
  textObjectSpansForRendering(object).forEach((span) => {
    const spanStart = offset;
    const spanEnd = offset + span.text.length;
    offset = spanEnd;
    if (spanEnd > start && spanStart < end) {
      covered.push(span);
    }
  });

  // A run without a key shows the box's own value for it, so a bold letter next to one that only
  // inherits a regular box is a mixed range, not a bold one.
  const boxStyle = object.style as Record<string, unknown>;
  const values = new Map<string, Set<unknown>>();
  const keys = new Set(covered.flatMap((span) => Object.keys(span.style)));
  keys.forEach((key) => {
    values.set(key, new Set(covered.map((span) => key in span.style ? span.style[key] : boxStyle[key])));
  });

  const resolved: Record<string, unknown> = Object.fromEntries(
    [...values.entries()]
      .filter(([, valueSet]) => valueSet.size === 1)
      .map(([key, valueSet]) => [key, [...valueSet][0]])
  );
  // An on/off button (bold, italic, underline) over letters that disagree is not lit, and pressing it
  // turns it on for all (Word). Dropping the key would let the box's own value show through, so a bold
  // box with one regular letter would read as bold; state the "off" value explicitly instead.
  textToggleStyles.forEach(({ key, isOn, off }) => {
    const states = new Set(covered.map((span) => isOn(key in span.style ? span.style[key] : boxStyle[key])));
    if (states.size > 1) {
      resolved[key] = off;
    }
  });
  return resolved;
}

/** The on/off text buttons, with the value each takes when off; `isOn` is the test textStylePatchForCommand toggles by. */
const textToggleStyles: ReadonlyArray<{ key: string; isOn: (value: unknown) => boolean; off: unknown }> = [
  { key: "fontWeight", isOn: (value) => typeof value === "number" && value >= 600, off: 400 },
  { key: "fontStyle", isOn: (value) => value === "italic", off: "normal" },
  { key: "textDecoration", isOn: (value) => value === "underline", off: "none" }
];

/**
 * The run style a character typed at a collapsed caret at `offset` takes, chosen as
 * documentWorkflow's textSpanForTypingAt chooses it (Word): the letter to the left of the caret; at
 * offset 0 or right after a line break, the letter to the right; at the very end after a line break,
 * the letter before. Empty for empty text. Merge it over the object's style, as for a range.
 */
export function textStyleForTypingAt(stored: TextObject, offset: number): Record<string, unknown> {
  const object = textObjectWithNormalizedLineBreaks(stored);
  const spans = textObjectSpansForRendering(object);
  const text = spans.map((span) => span.text).join("");
  const caret = Math.max(0, Math.min(offset, text.length));
  const spanAt = (at: number) => {
    let cursor = 0;
    return spans.find((span) => {
      const start = cursor;
      cursor += span.text.length;
      return at >= start && at < cursor;
    });
  };
  const atLineStart = caret <= 0 || text[caret - 1] === "\n";
  const span = atLineStart
    ? spanAt(caret) ?? spanAt(Math.max(0, caret - 1))
    : spanAt(caret - 1) ?? spanAt(caret);
  return span ? { ...span.style } : {};
}

function textSpanCss(span: TextSpan): CSSProperties | undefined {
  const style = span.style;
  const css: CSSProperties = {};
  const color = textSpanString(style.color);
  const fontFamily = textSpanString(style.fontFamily);
  const fontSizePx = textSpanNumber(style.fontSizePx);
  const letterSpacingPx = textSpanNumber(style.letterSpacingPx);
  const fontWeight = textSpanNumber(style.fontWeight);
  const fontStyle = textSpanString(style.fontStyle);
  const textDecoration = textSpanString(style.textDecoration);

  if (color) {
    css.color = color;
  }
  if (fontFamily) {
    css.fontFamily = fontFamily;
  }
  if (fontSizePx !== undefined) {
    css.fontSize = `calc(${fontSizePx}px * var(--page-scale))`;
  }
  if (letterSpacingPx !== undefined) {
    css.letterSpacing = `calc(${letterSpacingPx}px * var(--page-scale))`;
  }
  if (fontWeight !== undefined) {
    css.fontWeight = fontWeight;
  }
  if (fontStyle === "italic" || fontStyle === "normal") {
    css.fontStyle = fontStyle;
  }
  if (textDecoration) {
    css.textDecoration = textDecoration;
  }

  return Object.keys(css).length > 0 ? css : undefined;
}

function textSpanString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function textSpanNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}
