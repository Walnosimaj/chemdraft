import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState,
  type CSSProperties, type ReactNode } from "react";
import { TABLE_LIMITS, nativeTextStyleFromObjectStyle,
  type ChemDraftDocument, type TableObject, type TableRichText, type TextObject, type TextSpan } from "@chemdraft/chem-core";
import { measureTextRun, planTableLayout } from "@chemdraft/layout-engine";
import { setTableColumnWidth } from "@chemdraft/document-workflow-core";
import { textScriptForCommand, textStylePatchForCommand } from "./commands";
import { symbolGlyphForToolCommand, updateNativeTextObjectText,
  updateNativeTextObjectScriptRange, updateNativeTextObjectStyleRange } from "./documentWorkflow";
import { detectDesktopShortcutPlatform, isBrowserReloadChord } from "./keyboardShortcuts";
import type { ShortcutPlatform } from "@chemdraft/shortcut-engine";
import { tableValidationMessage, type ActiveTableText } from "./tableCommands";
import { tableEditingContent, tableEditingKeyAction, type TableEditingAction } from "./tableInteraction";

type TableCellCommitOptions = { finishComposition?: boolean; onError?: (message: string) => void };

export interface TableCellEditorHandle {
  applyCommand(commandId: string): boolean;
  commit(options?: TableCellCommitOptions): true | false | "composing";
  /** A flush reads the last accepted text while IME composition is in progress. */
  draft(): TableRichText;
}

/** Like native text objects: a textarea owns input/IME, and the shared rich-text view paints runs. */
export const TableCellEditor = forwardRef<TableCellEditorHandle, {
  document: ChemDraftDocument;
  table: TableObject;
  cell: ActiveTableText;
  scale: number;
  platform?: ShortcutPlatform;
  readOnly?: boolean;
  renderText(object: TextObject): ReactNode;
  resolveShortcut(event: KeyboardEvent): string | undefined;
  onFinish(value: TableRichText, action: TableEditingAction): void;
  onDraftChange(): void;
  onHistoryCommand(direction: "undo" | "redo"): void;
  onError(message: string): void;
  /**
   * A press outside the editor is about to commit the draft: the window rolls back an open hover preview first,
   * so the commit never records it (R-HD-03a finding 4: the New tab button, Open, close, a tab by click).
   * It may commit the draft itself: `false` says that commit failed (its message is shown), and the press is then
   * stopped like one whose own commit fails here (table-draft-press-failed-commit).
   */
  onOutsidePress?(): boolean | "composing" | void;
  /**
   * Whether the window refuses this press outside the editor (its one-gesture gate: another pointer holds a canvas
   * gesture). A refused press neither commits the draft nor rolls anything back: it does nothing (R-HD-03a round 6).
   */
  refusesPress?(event: globalThis.PointerEvent): boolean;
}>(function TableCellEditor({ document: nativeDocument, table, cell, scale, platform = detectDesktopShortcutPlatform(),
  readOnly = false, renderText, resolveShortcut, onFinish, onDraftChange, onHistoryCommand, onError, onOutsidePress,
  refusesPress }, ref) {
  const isNote = "kind" in cell;
  const row = isNote ? -1 : table.rows.findIndex(item => item.id === cell.rowId);
  const column = isNote ? -1 : table.columns.findIndex(item => item.id === cell.columnId);
  const { box, value } = tableEditingContent(table, cell)!;
  const editorLabel = isNote ? cell.kind === "caption" ? "Table caption" : "Table footnote" : "Table cell";
  const [draft, setDraft] = useState<TextObject>(() => ({ type: "text", id: "table-cell-draft",
    x: box.x, y: box.y, width: box.width, height: box.height, rotation: 0,
    style: { ...table.style, ...(isNote ? {
      fontSizePx: nativeTextStyleFromObjectStyle(table.style).fontSizePx * 0.9
    } : {}) }, text: value.text, spans: value.spans }));
  const draftRef = useRef(draft);
  const initialValue = useRef(draft);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const closed = useRef(false);
  const composing = useRef(false);
  const beforeComposition = useRef<TextObject | undefined>(undefined);
  const deferredOutside = useRef(false);
  const compositionCommitTimer = useRef<number | undefined>(undefined);
  const selection = useRef({ start: draft.text.length, end: draft.text.length });
  const emptyFormat = useRef<TextSpan>({ text: "", script: "normal", style: {} });
  const finishRef = useRef(onFinish); finishRef.current = onFinish;
  const outsidePressRef = useRef(onOutsidePress); outsidePressRef.current = onOutsidePress;
  const refusesPressRef = useRef(refusesPress); refusesPressRef.current = refusesPress;

  const scratchFor = (object: TextObject): ChemDraftDocument => ({ ...nativeDocument,
    pages: [{ ...nativeDocument.pages[0], objects: [object] }],
    selection: { pageId: nativeDocument.pages[0].id, objectIds: [object.id] } });
  const isUnchanged = () => {
    if (draftRef.current.text !== initialValue.current.text) return false;
    // The shared text edit normalizes empty/plain spans and adjacent identical runs. Reverted
    // typing must not create history merely because [] became one explicit normal span.
    const normalizedSpans = (object: TextObject) =>
      (updateNativeTextObjectText(scratchFor(object), object.id, object.text).pages[0].objects[0] as TextObject).spans;
    return JSON.stringify(normalizedSpans(draftRef.current)) === JSON.stringify(normalizedSpans(initialValue.current));
  };

  const finish = (action: TableEditingAction, reportError = onError) => {
    if (readOnly || closed.current) return true;
    try {
      const value = isUnchanged() ? initialValue.current : draftRef.current;
      finishRef.current({ text: value.text, spans: value.spans }, action);
      closed.current = true;
      return true;
    } catch (error) {
      reportError(tableValidationMessage(error));
      editorRef.current?.focus({ preventScroll: true });
      return false;
    }
  };
  const finishLatest = useRef(finish); finishLatest.current = finish;
  // Run the very same text-object operations against a private scratch document. Drafts never
  // enter history until finish; flushes may read them without ending the edit.
  const update = (edit: (scratch: ChemDraftDocument, id: string) => ChemDraftDocument) => {
    const object = draftRef.current;
    const next = edit(scratchFor(object), object.id).pages[0].objects[0] as TextObject;
    draftRef.current = next; setDraft(next);
    if (JSON.stringify([object.text, object.spans]) !== JSON.stringify([next.text, next.spans])) onDraftChange();
  };
  const recordSelection = () => {
    const editor = editorRef.current;
    if (editor) selection.current = { start: editor.selectionStart, end: editor.selectionEnd };
  };
  /**
   * `caret` is the editor's caret after the change; a pure insertion is placed there (see MainWindow).
   * Leave it out after replacing a selection: pasting "bbb" over "bb" looks like one "b" typed further
   * on, so the text diff styles replacements.
   */
  const changeText = (text: string, caret?: number) => {
    const wasEmpty = draftRef.current.text.length === 0;
    const inserted = text.length - draftRef.current.text.length;
    const insertionRange = caret !== undefined && inserted > 0 && caret - inserted >= 0
      ? { start: caret - inserted, end: caret } : undefined;
    update((scratch, id) => {
      let next = updateNativeTextObjectText(scratch, id, text, undefined, undefined, undefined, insertionRange);
      if (wasEmpty && text.length) {
        const range = { start: 0, end: text.length };
        if (emptyFormat.current.script !== "normal") {
          next = updateNativeTextObjectScriptRange(next, id, range, emptyFormat.current.script);
        }
        if (Object.keys(emptyFormat.current.style).length) {
          next = updateNativeTextObjectStyleRange(next, id, range, emptyFormat.current.style);
        }
      }
      return next;
    });
    if (text.length) emptyFormat.current = { text: "", script: "normal", style: {} };
  };
  const insert = (text: string) => {
    const editor = editorRef.current;
    if (!editor) return;
    const { start, end } = selection.current;
    const value = draftRef.current.text;
    const next = value.slice(0, start) + text + value.slice(end);
    if (next.length > TABLE_LIMITS.maxCellCharacters) {
      onError(`Table cells are limited to ${TABLE_LIMITS.maxCellCharacters} characters.`); return;
    }
    const offset = start + text.length;
    changeText(next, start === end ? offset : undefined);
    selection.current = { start: offset, end: offset };
    // React has to install the controlled value before restoring the caret.
    queueMicrotask(() => { editor.focus({ preventScroll: true }); editor.setSelectionRange(offset, offset); });
  };
  const applyCommand = (commandId: string) => {
    if (readOnly) return false;
    if (window.document.activeElement === editorRef.current) recordSelection();
    if ((commandId === "edit.undo" || commandId === "edit.redo") && isUnchanged()) {
      // A freshly reached cell has no typing to undo. Undo the previous commit (formula first),
      // while a dirty textarea retains its native typing history.
      onHistoryCommand(commandId === "edit.undo" ? "undo" : "redo"); return true;
    }
    const glyph = symbolGlyphForToolCommand(commandId);
    if (glyph) { insert(glyph); return true; }
    const object = draftRef.current;
    const range = selection.current.start === selection.current.end
      ? { start: 0, end: object.text.length } : selection.current;
    let offset = 0;
    const runs = object.spans.filter(span => {
      const start = offset; offset += span.text.length;
      return offset > range.start && start < range.end;
    });
    const script = textScriptForCommand(commandId);
    const style = nativeTextStyleFromObjectStyle({ ...object.style, ...(object.text ? runs[0]?.style : emptyFormat.current.style) });
    const patch = textStylePatchForCommand(commandId, style);
    if (!script && !patch) return false;
    if (!object.text) {
      if (script) emptyFormat.current = { ...emptyFormat.current,
        script: emptyFormat.current.script === script ? "normal" : script };
      else emptyFormat.current = { ...emptyFormat.current, style: { ...emptyFormat.current.style, ...patch } };
      editorRef.current?.focus({ preventScroll: true });
      return true;
    }
    if (script) {
      const next = script !== "normal" && runs.length && runs.every(run => run.script === script) ? "normal" : script;
      update((scratch, id) => updateNativeTextObjectScriptRange(scratch, id, range, next));
    } else if (patch) {
      update((scratch, id) => updateNativeTextObjectStyleRange(scratch, id, range, patch));
    }
    editorRef.current?.focus({ preventScroll: true });
    return true;
  };
  useImperativeHandle(ref, () => ({ applyCommand, draft: () => {
    const value = beforeComposition.current ?? (isUnchanged() ? initialValue.current : draftRef.current);
    return { text: value.text, spans: value.spans };
  }, commit: (options?: TableCellCommitOptions) => {
    if (readOnly) return true;
    if (composing.current) {
      if (!options?.finishComposition) return "composing";
      // A tab switch unmounts the textarea, so retain the last accepted input rather than
      // abandoning the draft or committing the IME's unfinished candidate.
      draftRef.current = beforeComposition.current ?? initialValue.current;
      beforeComposition.current = undefined;
      composing.current = false;
    }
    return finish({ kind: "commit" }, options?.onError);
  } }));
  useLayoutEffect(() => {
    const editor = editorRef.current!;
    editor.focus({ preventScroll: true });
    editor.setSelectionRange(editor.value.length, editor.value.length);
  }, []);
  useEffect(() => {
    const outside = (event: globalThis.PointerEvent) => {
      const editor = editorRef.current;
      if (!editor || editor.readOnly || editor.parentElement?.contains(event.target as Node)) return;
      if (refusesPressRef.current?.(event)) return;
      const ended = outsidePressRef.current?.();
      if (composing.current) {
        deferredOutside.current = true; event.preventDefault(); event.stopImmediatePropagation(); return;
      }
      // A draft whose commit fails (a validation error, already reported) stays open with its text: the press is
      // stopped before it reaches the canvas, so it neither changes the selection nor unmounts this editor, as the
      // marquee release does with a failed commit (table-draft-press-failed-commit).
      if (ended === false || !finishLatest.current({ kind: "commit" })) {
        event.preventDefault(); event.stopImmediatePropagation();
      }
    };
    window.document.addEventListener("pointerdown", outside, true);
    return () => {
      window.document.removeEventListener("pointerdown", outside, true);
      window.clearTimeout(compositionCommitTimer.current);
    };
  }, []);

  const textStyle = nativeTextStyleFromObjectStyle(draft.style);
  const padding = isNote ? { x: 0, y: 0 } : table.tableStyle.cellPaddingPx;
  const headerBold = !isNote && row < table.headerRowCount && table.tableStyle.headerBold;
  const baseWeight = headerBold ? Math.max(700, textStyle.fontWeight) : textStyle.fontWeight;
  const lines = draft.text.split(/\r?\n/);
  const widths = [0];
  const spans: TextSpan[] = draft.spans.map(span => span.text).join("") === draft.text && draft.spans.length
    ? draft.spans : [{ text: draft.text, script: "normal" as const, style: {} }];
  for (const span of spans) {
    span.text.split(/\r?\n/).forEach((text, index) => {
      if (index) widths.push(0);
      const size = span.script === "normal" && typeof span.style.fontSizePx === "number"
        ? span.style.fontSizePx : textStyle.fontSizePx;
      const spanWeight = typeof span.style.fontWeight === "number" ? span.style.fontWeight : undefined;
      const weight = headerBold ? Math.max(700, spanWeight ?? 700)
        : spanWeight ?? textStyle.fontWeight;
      const spacing = typeof span.style.letterSpacingPx === "number"
        ? span.style.letterSpacingPx : textStyle.letterSpacingPx;
      widths[widths.length - 1] += measureTextRun(text, { fontSizePx: size, fontWeight: weight, script: span.script })
        + [...text].length * spacing;
    });
  }
  // The textarea's unformatted text also needs room for its caret and native selection.
  const plainWidths = lines.map(line => measureTextRun(line, { fontSizePx: textStyle.fontSizePx, fontWeight: baseWeight })
    + [...line].length * textStyle.letterSpacingPx);
  const width = Math.max(box.width, Math.max(0, ...widths, ...plainWidths) + 2 * padding.x + (draft.text ? 1 : 0));
  const height = Math.max(box.height, lines.length * textStyle.fontSizePx * textStyle.lineHeight + 2 * padding.y);
  const textCss: CSSProperties = { fontFamily: textStyle.fontFamily, fontSize: textStyle.fontSizePx * scale,
    fontWeight: baseWeight,
    fontStyle: textStyle.fontStyle, color: textStyle.color, lineHeight: textStyle.lineHeight,
    textDecoration: textStyle.textDecoration, letterSpacing: textStyle.letterSpacingPx * scale,
    textAlign: isNote ? "left" : table.columns[column].align === "right" ? "right"
      : ["center", "decimal"].includes(table.columns[column].align) ? "center" : "left" };
  return <div data-table-cell-editor={table.id} data-row-id={isNote ? undefined : cell.rowId}
    data-column-id={isNote ? undefined : cell.columnId}
    style={{ position: "absolute", left: box.x * scale, top: box.y * scale, width: width * scale,
      height: height * scale, transform: `rotate(${table.rotation}deg)`,
      transformOrigin: `${(table.x + table.width / 2 - box.x) * scale}px ${(table.y + table.height / 2 - box.y) * scale}px`,
      pointerEvents: "auto", zIndex: 4, background: "var(--cd-bg-page, white)", ...textCss }}
    onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
    <div style={{ position: "absolute", left: padding.x * scale, right: padding.x * scale,
      top: padding.y * scale, bottom: padding.y * scale, overflow: "hidden", whiteSpace: "pre", pointerEvents: "none" }}>
      <div ref={previewRef} data-table-cell-preview>{renderText(draft)}</div>
    </div>
    <textarea ref={editorRef} aria-label={editorLabel} spellCheck={false} wrap="off"
      maxLength={TABLE_LIMITS.maxCellCharacters} value={draft.text} readOnly={readOnly}
      style={{ ...textCss, position: "absolute", inset: 0, width: "100%", height: "100%", boxSizing: "border-box",
        border: 0, outline: "1px solid var(--cd-accent, #1d7f68)", borderRadius: 0, resize: "none",
        padding: `${padding.y * scale}px ${padding.x * scale}px`, margin: 0,
        background: "transparent", color: "transparent", caretColor: textStyle.color, overflow: "auto" }}
      onChange={event => {
        if (readOnly) return;
        // Not yet updated for this change, so this is the selection the change acted on.
        const before = selection.current;
        recordSelection();
        const { start, end } = selection.current;
        const value = event.currentTarget.value;
        // Replacing a selection leaves the caret as far past its end as the text grew.
        const replaced = before.start !== before.end && value.length - draftRef.current.text.length === end - before.end;
        changeText(value, !replaced && start === end ? end : undefined);
      }}
      onSelect={recordSelection} onKeyUp={recordSelection} onPointerUp={recordSelection}
      onScroll={event => {
        if (previewRef.current) previewRef.current.style.transform =
          `translate(${-event.currentTarget.scrollLeft}px, ${-event.currentTarget.scrollTop}px)`;
      }}
      onCompositionStart={() => {
        if (readOnly) return;
        beforeComposition.current = isUnchanged() ? initialValue.current : draftRef.current;
        composing.current = true;
      }}
      onCompositionEnd={() => {
        if (readOnly) return;
        composing.current = false;
        const before = beforeComposition.current;
        beforeComposition.current = undefined;
        if (before && JSON.stringify([before.text, before.spans]) !==
          JSON.stringify([draftRef.current.text, draftRef.current.spans])) onDraftChange();
        if (deferredOutside.current) {
          deferredOutside.current = false;
          // WebKit may deliver the final input after compositionend. Let it update the draft first.
          compositionCommitTimer.current = window.setTimeout(() => finishLatest.current({ kind: "commit" }), 0);
        }
      }}
      onPaste={event => {
        event.preventDefault(); event.stopPropagation();
        if (readOnly) return;
        recordSelection();
        insert(event.clipboardData.getData("text/plain"));
      }}
      onBlur={() => {
        // Native floating palettes keep the draft open; a DOM focus move inside this window commits.
        if (window.document.hasFocus() && !composing.current) finish({ kind: "commit" });
      }}
      onKeyDown={event => {
        event.stopPropagation();
        if (isBrowserReloadChord(event, platform) || event.key === "F5") { event.preventDefault(); return; }
        if (readOnly) return;
        if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
        recordSelection();
        const command = resolveShortcut(event.nativeEvent);
        const commandKey = platform === "macos" ? event.metaKey : event.ctrlKey;
        const fallback = commandKey && !event.altKey ? ({ b: "text.bold", i: "text.italic",
          "=": event.shiftKey ? "text.script.superscript" : "text.script.subscript", "+": "text.script.superscript" } as Record<string, string>)[event.key.toLowerCase()] : undefined;
        if ((command && applyCommand(command)) || (fallback && applyCommand(fallback))) {
          event.preventDefault(); return;
        }
        const action = tableEditingKeyAction(table, cell, event.nativeEvent, draftRef.current.text,
          event.currentTarget.selectionStart, event.currentTarget.selectionEnd);
        if (action.kind === "caret") {
          if (commandKey && event.key.toLowerCase() === "a") { event.preventDefault(); event.currentTarget.select(); recordSelection(); }
          return;
        }
        event.preventDefault();
        if (action.kind === "lineBreak") insert("\n"); else finish(action);
      }} />
  </div>;
});

/**
 * A column edge press held from its pointerdown to its release or cancel, as the main window's one-gesture gate
 * sees it: `captured` is false once the handle no longer has the pointer's capture (a stranded hold), and `cancel`
 * ends the hold with nothing committed.
 */
export interface TableColumnHold {
  readonly pointerId: number;
  captured(): boolean;
  cancel(): void;
}

/** A table that is neither a column drag's press table nor one of its own previews: something else wrote it. */
function foreignTo(start: { table: TableObject; previews: WeakSet<TableObject> }, candidate: TableObject): boolean {
  return candidate !== start.table && !start.previews.has(candidate);
}

/** Six screen pixels wide regardless of zoom; the handle follows the same stored pivot as SVG. */
export function TableColumnResizers({ table, documentTable = table, readDocumentTable, scale, onPreview, onCommit, onHold }: {
  /** The table shown: this drag's preview while one shows, else the document's table. */
  table: TableObject;
  /**
   * The document's own table (the live document, never a preview); `table` when omitted. The drag's guard reads
   * this, since the shown table hides a write to the document's table while a preview is displayed.
   */
  documentTable?: TableObject;
  /**
   * Reads the document's table from the live document at the moment of the call (undefined when it is gone), so
   * a release checks a write that has landed but not rendered yet. Without it the release reads `documentTable`.
   */
  readDocumentTable?(): TableObject | undefined;
  scale: number;
  onPreview(table: TableObject | undefined): void;
  onCommit(table: TableObject, label: string): void;
  /** The press is held (a hold), or no longer is (undefined). */
  onHold?(hold: TableColumnHold | undefined): void;
}) {
  /** `previews` holds every preview table this drag has handed out, so its own renders are never mistaken for an outside change. */
  type ColumnDrag = { pointerId: number; x: number; y: number; width: number; columnId: string;
    table: TableObject; px?: number; previews: WeakSet<TableObject> };
  const drag = useRef<ColumnDrag | undefined>(undefined);
  const previewFrame = useRef<number | undefined>(undefined);
  const cancelPreviewFrame = () => {
    if (previewFrame.current !== undefined) window.cancelAnimationFrame(previewFrame.current);
    previewFrame.current = undefined;
  };
  const latest = useRef({ onPreview, onCommit, onHold, readDocumentTable, documentTable });
  latest.current = { onPreview, onCommit, onHold, readDocumentTable, documentTable };
  /** Ends the held drag `start` (the current one when omitted) with nothing committed. False when it is not held. */
  const endDrag = useRef((start?: ColumnDrag): boolean => {
    if (!drag.current || (start && drag.current !== start)) return false;
    cancelPreviewFrame();
    drag.current = undefined;
    latest.current.onPreview(undefined);
    latest.current.onHold?.(undefined);
    return true;
  }).current;
  useEffect(() => {
    const move = (event: globalThis.PointerEvent) => {
      const start = drag.current;
      if (!start || event.pointerId !== start.pointerId) return;
      event.preventDefault(); event.stopPropagation();
      const angle = start.table.rotation * Math.PI / 180;
      const delta = ((event.clientX - start.x) * Math.cos(angle) + (event.clientY - start.y) * Math.sin(angle)) / scale;
      if (delta === 0 && start.px === undefined) return;
      start.px = Math.max(12, Math.min(4000, start.width + delta));
      if (previewFrame.current !== undefined) return;
      previewFrame.current = window.requestAnimationFrame(() => {
        previewFrame.current = undefined;
        if (drag.current !== start) return;
        const preview: TableObject = { ...start.table, columns: start.table.columns.map(column =>
          column.id === start.columnId ? { ...column, width: { mode: "fixed", px: start.px! } } : column) };
        start.previews.add(preview);
        // Warm the shared cache once; resizers, SVG and hit testing reuse this exact snapshot.
        planTableLayout(preview);
        latest.current.onPreview(preview);
      });
    };
    const end = (event: globalThis.PointerEvent) => {
      const start = drag.current;
      if (!start || event.pointerId !== start.pointerId) return;
      if (event.type === "pointerup") move(event);
      endDrag(start);
      // The document's table changed under the drag and the guard below has not run yet (the write landed in this
      // same task, or its render has not committed): commit nothing.
      const live = latest.current.readDocumentTable ? latest.current.readDocumentTable() : latest.current.documentTable;
      if (!live || foreignTo(start, live)) { event.preventDefault(); event.stopPropagation(); return; }
      const originalWidth = start.table.columns.find(column => column.id === start.columnId)!.width;
      if (event.type === "pointerup" && start.px !== undefined &&
        (originalWidth.mode !== "fixed" || originalWidth.px !== start.px)) {
        const result = setTableColumnWidth(start.table, start.columnId, { mode: "fixed", px: start.px });
        latest.current.onCommit(result.table, "Resize column");
      }
      event.preventDefault(); event.stopPropagation();
    };
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !drag.current) return;
      endDrag();
      event.preventDefault(); event.stopPropagation();
    };
    // Something outside the app (an app switch while the button is held) can take the pointer away with no
    // pointerup or pointercancel: the drag ends with nothing committed, so a stranded column drag never holds
    // the canvas. A release first ends the drag, so its own lostpointercapture finds nothing.
    const lost = (event: globalThis.PointerEvent) => {
      if (drag.current && event.pointerId === drag.current.pointerId) endDrag();
    };
    const blur = () => { endDrag(); };
    window.addEventListener("pointermove", move, true); window.addEventListener("pointerup", end, true);
    window.addEventListener("pointercancel", end, true); window.addEventListener("keydown", cancel, true);
    window.addEventListener("lostpointercapture", lost, true); window.addEventListener("blur", blur);
    return () => {
      endDrag();
      window.removeEventListener("pointermove", move, true); window.removeEventListener("pointerup", end, true);
      window.removeEventListener("pointercancel", end, true); window.removeEventListener("keydown", cancel, true);
      window.removeEventListener("lostpointercapture", lost, true); window.removeEventListener("blur", blur);
    };
  }, [scale, endDrag]);
  useEffect(() => {
    // A history/command change during a drag must never be overwritten by its old table snapshot. The drag's own
    // tables are not such a change: the press's table, and every preview the drag has handed out. A preview's
    // render commits in one scheduler task and this effect runs in a later one, so a frame of a fast-moving
    // mouse can hand out the next preview in between; this effect then sees the drag's previous preview, and
    // treating that as an outside change ended the drag mid-hold (table-column-drag-no-hold-windows).
    // The DOCUMENT's table is checked, not only the one shown: while a preview shows, the shown table is the
    // preview, so a write to the document's table that leaves the preview in place (an assistant or plugin write,
    // a document replace) was invisible here and the release overwrote it from the stale table
    // (table-column-guard-blind-during-preview). Ending the drag clears the preview and commits nothing.
    const start = drag.current;
    if (start && (foreignTo(start, documentTable) || foreignTo(start, table))) endDrag();
  }, [table, documentTable, endDrag]);
  const layout = planTableLayout(table);
  return <div style={{ position: "absolute", left: table.x * scale, top: table.y * scale,
    width: table.width * scale, height: table.height * scale, transform: `rotate(${table.rotation}deg)`,
    transformOrigin: "center", pointerEvents: "none", zIndex: 3 }}>
    {layout.columns.map((column, index) => <div key={table.columns[index].id}
      data-table-column-resizer={table.columns[index].id} aria-label={`Resize column ${index + 1}`}
      style={{ position: "absolute", left: (column.x + column.width - table.x) * scale - 3,
        top: (layout.bodyBox.y - table.y) * scale, width: 6, height: layout.bodyBox.height * scale,
        cursor: "col-resize", pointerEvents: "auto", touchAction: "none" }}
      onPointerDown={event => {
        if (event.button !== 0 || event.isPrimary === false) return;
        event.preventDefault(); event.stopPropagation();
        const handle = event.currentTarget;
        const pointerId = event.pointerId;
        handle.setPointerCapture(pointerId);
        const start: ColumnDrag = { pointerId, x: event.clientX, y: event.clientY,
          width: column.width, columnId: table.columns[index].id, table, previews: new WeakSet() };
        drag.current = start;
        // Held from the press, not only once it previews: the one-gesture gate refuses other pointers' presses.
        latest.current.onHold?.({ pointerId, captured: () => handle.isConnected && handle.hasPointerCapture(pointerId),
          cancel: () => { endDrag(start); } });
      }}
      onDoubleClick={event => {
        event.preventDefault(); event.stopPropagation();
        const result = setTableColumnWidth(table, table.columns[index].id, { mode: "auto" });
        if (table.columns[index].width.mode !== "auto") onCommit(result.table, "Auto-fit column");
      }} />)}
  </div>;
}
