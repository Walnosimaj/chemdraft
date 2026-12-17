// The framing pass of the strict reader: where a connection table starts and ends, and what may
// follow it; and the record a table reader builds. Line numbers in messages are 1-based and count
// lines of the record.
import type { ClipboardMolfileFormat } from "../index";
import { OutsideReaderError, outsideReaderIncomplete, readerIssue } from "./issues";
import {
  isIndentedV3000Line,
  isV3000RecordLine,
  joinV3000Records,
  quoteLine,
  terminatorKind,
  v3000LineText,
  type V3000Record
} from "./lines";
import { emptyFrameFacts, type FrameFacts, type OutsideDepthTable, type OutsideMolRecord, type ReaderIssue } from "./result";

/** The release reader's refusal of text that is no molfile. */
export function notMolfileIssue(): ReaderIssue {
  return readerIssue({
    code: "clipboard.not_molfile",
    prefix: "",
    detail: "Clipboard text is not a supported V2000 or V3000 molfile."
  });
}

/** The depth table until the composed table lands: no rows, and a stereo witness that refuses. */
export function placeholderDepthTable(format: ClipboardMolfileFormat): OutsideDepthTable {
  return {
    source: undefined,
    format,
    atoms: [],
    bonds: [],
    unexpectedAtoms: [],
    groupTypes: [],
    enhancedStereo: false,
    atomLists: false,
    countMismatch: false,
    unreadRecords: true,
    stereoWitness(): string {
      throw new OutsideReaderError(outsideReaderIncomplete("checked 3D paste"));
    }
  };
}

export type OutsideMolRecordParts = Omit<OutsideMolRecord, "lineOffset" | "table"> & { lineOffset?: number };

/** A record from a table reader's parts, with its line offset (default 0) and depth table. */
export function buildOutsideMolRecord(parts: OutsideMolRecordParts): OutsideMolRecord {
  return { ...parts, lineOffset: parts.lineOffset ?? 0, table: placeholderDepthTable(parts.format) };
}

export type CtabTerminator = "exact" | "malformed" | "missing";

export type CtabScan = {
  /** Index of the terminator-like line; `lines.length` when there is none. */
  end: number;
  terminator: CtabTerminator;
  /** With joinV3000, the joined V3000 records of the scanned lines before `end`. */
  records: V3000Record[];
};

/**
 * Walks lines from `from` to the first terminator-like line, refusing a V3000 continuation that
 * is not followed by a column-1 `M  V30` line (with joinV3000) and an indented `M  V30` line. It
 * does not refuse a terminator that is not exact: see terminatorRefusal.
 */
export function scanCtab(
  lines: readonly string[],
  from: number,
  { joinV3000 }: { joinV3000: boolean }
): CtabScan | { issue: ReaderIssue } {
  let end = lines.length;
  let terminator: CtabTerminator = "missing";
  for (let index = from; index < lines.length; index += 1) {
    const raw = lines[index] ?? "";
    const kind = terminatorKind(raw);
    if (kind) {
      end = index;
      terminator = kind;
      break;
    }
    const n = index + 1;
    if (isIndentedV3000Line(raw)) {
      return {
        issue: readerIssue({
          code: "clipboard.v3000_indented_record",
          prefix: "MOL paste refused: ",
          detail: `line ${n} ("${quoteLine(raw)}") is an M  V30 record indented with whitespace inside the connection table; it is neither read nor skipped.`,
          line: n
        })
      };
    }
    if (joinV3000 && isV3000RecordLine(raw) && v3000LineText(raw).endsWith("-")) {
      const next = lines[index + 1] ?? "";
      if (!isV3000RecordLine(next)) {
        return {
          issue: readerIssue({
            code: "clipboard.v3000_continuation",
            prefix: "MOL paste refused: ",
            detail: `line ${n} ends with "-", continuing a V3000 record, but the next line, line ${n + 1} ("${quoteLine(next)}"), is not an M  V30 line.`,
            line: n
          })
        };
      }
    }
  }
  return { end, terminator, records: joinV3000 ? joinV3000Records(lines, from, end) : [] };
}

/**
 * The refusal for a scan whose terminator is not exact, naming the malformed terminator or, when
 * it is missing, the last nonblank line. Undefined for an exact terminator.
 */
export function terminatorRefusal(lines: readonly string[], scan: CtabScan): ReaderIssue | undefined {
  if (scan.terminator === "exact") return undefined;
  let index = scan.end;
  if (scan.terminator === "missing") {
    index = lines.length - 1;
    while (index > 0 && (lines[index] ?? "").trim() === "") index -= 1;
  }
  const n = index + 1;
  return readerIssue({
    code: "clipboard.v2000_end_invalid",
    prefix: "MOL paste refused: ",
    detail: `line ${n} ("${quoteLine(lines[index] ?? "")}") is not the M  END terminator (written "M  END", with two spaces); the connection table is not read past it.`,
    line: n
  });
}

type V3000Start = { begin: number; countsLine?: number };

/** The first column-1 `M  V30 BEGIN CTAB` line and the outer counts line before it, if any. */
function locateV3000Start(lines: readonly string[]): V3000Start | undefined {
  const begin = lines.findIndex((raw) => isV3000RecordLine(raw) && raw.trim() === "M  V30 BEGIN CTAB");
  if (begin === -1) return undefined;
  let previous = begin - 1;
  while (previous >= 0 && (lines[previous] ?? "").trim() === "") previous -= 1;
  if (previous < 0) return { begin };
  const candidate = (lines[previous] ?? "").trim();
  const isCounts = /\bV3000$/.test(candidate) || /^[+-]?\d+(?:\s+[+-]?\d+)*$/.test(candidate);
  return isCounts ? { begin, countsLine: previous } : { begin };
}

export type V3000Frame = {
  /** Index of the `M  V30 BEGIN CTAB` line. */
  begin: number;
  /** Index of the outer counts line, when there is one. */
  countsLine?: number;
  frame: FrameFacts;
  scan: CtabScan;
};

/** Frames a V3000 table; undefined when the record has no column-1 `M  V30 BEGIN CTAB` line. */
export function frameV3000(lines: readonly string[]): V3000Frame | { issue: ReaderIssue } | undefined {
  const start = locateV3000Start(lines);
  if (!start) return undefined;
  const scan = scanCtab(lines, start.begin + 1, { joinV3000: true });
  if ("issue" in scan) return scan;
  const frame = emptyFrameFacts();
  frame.header = start.countsLine !== undefined;
  return start.countsLine === undefined
    ? { begin: start.begin, frame, scan }
    : { begin: start.begin, countsLine: start.countsLine, frame, scan };
}

/**
 * After the terminator only blank lines may follow. An SD data header (`>` then a space, a tab or
 * `<`) is reported as `dataLine` (0-based); any other nonblank line refuses.
 */
export function checkAfterTerminator(
  lines: readonly string[],
  end: number
): { issue: ReaderIssue } | { dataLine?: number } {
  for (let index = end + 1; index < lines.length; index += 1) {
    const raw = lines[index] ?? "";
    if (raw.trim() === "") continue;
    if (/^>[ \t<]/.test(raw)) return { dataLine: index };
    const n = index + 1;
    return {
      issue: readerIssue({
        code: "clipboard.record_unknown",
        prefix: "MOL paste refused: ",
        detail: `line ${n} ("${quoteLine(raw)}") is not a listed MOL record; the paste was refused rather than dropping it.`,
        line: n
      })
    };
  }
  return {};
}

/**
 * The table version of a record: V3000 when it has a column-1 `M  V30 BEGIN CTAB` line and no
 * V2000 table starts before the V3000 table (its counts line, else `BEGIN CTAB`); V2000 when one
 * does; with neither, V2000 when a line trims to `M  END` or holds the word V2000.
 */
export function chooseMolTable(
  lines: readonly string[],
  findV2000Start: (lines: readonly string[]) => number | undefined
): ClipboardMolfileFormat | undefined {
  const v3000 = locateV3000Start(lines);
  const v2000 = findV2000Start(lines);
  if (v3000) {
    const start = v3000.countsLine ?? v3000.begin;
    return v2000 === undefined || v2000 >= start ? "molfile-v3000" : "molfile-v2000";
  }
  if (v2000 !== undefined) return "molfile-v2000";
  return lines.some((raw) => raw.trim() === "M  END" || /\bV2000\b/.test(raw)) ? "molfile-v2000" : undefined;
}
