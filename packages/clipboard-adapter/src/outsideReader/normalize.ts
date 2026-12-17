// Normalization of outside text: CRLF and lone CR fold to LF, and text holding a control character
// other than tab and the line breaks is refused whole, naming its first such line. No length-prefixed
// record stream is ever decoded: every input is read as ordinary text or refused, never cut.
import { readerIssue } from "./issues";
import type { ReaderIssue } from "./result";

export type NormalizedOutsideText = { text: string } | { issue: ReaderIssue };

/** C0 controls except tab, LF and CR, and DEL. */
const CONTROL_CHARACTER = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

function foldLineBreaks(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

function codePoint(character: string): string {
  return `U+${character.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}`;
}

/** The text with its line breaks folded to LF, or a refusal naming the first line holding a control character. */
export function normalizeOutsideText(text: string): NormalizedOutsideText {
  const folded = foldLineBreaks(text);
  const match = CONTROL_CHARACTER.exec(folded);
  if (!match) return { text: folded };
  const line = folded.slice(0, match.index).split("\n").length;
  return {
    issue: readerIssue({
      code: "clipboard.outside_control_characters",
      prefix: "",
      detail: `Clipboard text holds a control character (${codePoint(match[0])}) in line ${line}; text with control characters other than tab and line breaks is not read.`,
      line
    })
  };
}
