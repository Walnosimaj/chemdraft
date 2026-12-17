// Line handling of the strict reader: splitting, quoting, V3000 record lines, terminators and
// V3000 continuation joining.

export type V3000Record = { line: number; text: string };

export function splitOutsideLines(text: string): string[] {
  return text.split("\n");
}

/** The most characters of a line a message quotes. */
export const QUOTE_LIMIT = 80;

/**
 * A line as messages quote it: trailing whitespace removed, leading whitespace kept; a line longer
 * than QUOTE_LIMIT is cut there, with an ellipsis and its length. Linear in the line's length.
 */
export function quoteLine(raw: string): string {
  let end = raw.length;
  while (end > 0 && /\s/.test(raw[end - 1]!)) end -= 1;
  if (end <= QUOTE_LIMIT) return raw.slice(0, end);
  return `${raw.slice(0, QUOTE_LIMIT)}… (${end} characters)`;
}

/** `M  V30` at column 1, followed by a space, a tab or the end of the line. */
export function isV3000RecordLine(raw: string): boolean {
  return /^M {2}V30(?:[ \t]|$)/.test(raw);
}

/** One or more spaces or tabs, then a V3000 record line. */
export function isIndentedV3000Line(raw: string): boolean {
  return /^[ \t]+M {2}V30(?:[ \t]|$)/.test(raw);
}

/** `exact` for a line that trims to `M  END`; `malformed` for `M`, blanks, `END` otherwise. */
export function terminatorKind(raw: string): "exact" | "malformed" | undefined {
  const trimmed = raw.trim();
  if (trimmed === "M  END") return "exact";
  if (/^M[ \t]+END$/.test(trimmed)) return "malformed";
  return undefined;
}

/** The text of a V3000 record line after `M  V30`, trimmed. */
export function v3000LineText(raw: string): string {
  return raw.slice("M  V30".length).trim();
}

/**
 * The records of the V3000 lines in [from, to): text after `M  V30`, trimmed; a text ending in
 * `-` continues on the next V3000 line, whose text loses at most one leading space and its
 * trailing whitespace. A line with no text is no record. `line` is 1-based.
 */
export function joinV3000Records(lines: readonly string[], from: number, to: number): V3000Record[] {
  const records: V3000Record[] = [];
  for (let index = from; index < to; index += 1) {
    const raw = lines[index];
    if (raw === undefined || !isV3000RecordLine(raw)) continue;
    let text = v3000LineText(raw);
    if (text === "") continue;
    const line = index + 1;
    // Continuation belongs to each physical line: only the line just read can carry the marker,
    // never a hyphen left at the end of the text by an earlier join.
    let continues = text.endsWith("-");
    while (continues && index + 1 < to && isV3000RecordLine(lines[index + 1] ?? "")) {
      index += 1;
      let next = (lines[index] ?? "").slice("M  V30".length).replace(/\s+$/, "");
      if (next.startsWith(" ")) next = next.slice(1);
      continues = next.endsWith("-");
      text = text.slice(0, -1) + next;
    }
    records.push({ line, text });
  }
  return records;
}
