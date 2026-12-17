// The read entry of the strict reader: normalize, frame, and hand each table family to its
// reader. Every family not yet landed refuses with clipboard.outside_reader_incomplete.
import type { ClipboardMolfileFormat } from "../index";
import { outsideReaderIncomplete } from "./issues";
import { splitOutsideLines, terminatorKind } from "./lines";
import { normalizeOutsideText } from "./normalize";
import { chooseMolTable, frameV3000, notMolfileIssue, terminatorRefusal } from "./record";
import type { OutsideCtab, OutsideReadResult, ReaderIssue } from "./result";
import { readV2000Properties } from "./v2000Properties";
import {
  isAtomShaped,
  locateOutsideV2000Counts,
  readV2000Table,
  scanOutsideV2000Ctab,
  stextCountIssue,
  v2000PropertyTableIssue,
  v2000PropertyTextLines,
  type OutsideV2000Counts
} from "./v2000Table";
import { readV3000DeclaredCounts, readV3000Structure, readV3000Table, type V3000BlockReader } from "./v3000Table";

export { buildOutsideMolRecord, notMolfileIssue, placeholderDepthTable, type OutsideMolRecordParts } from "./record";

export type OutsideReadOptions = {
  /** The caller's depth rule: whether a record's atoms are read as 3D. */
  hasDepth?: (atoms: readonly { z?: number }[]) => boolean;
};

/** Whether the first nonblank line starts, after spaces, with `$RXN`. */
export function startsAsRxnText(lines: readonly string[]): boolean {
  const first = lines.find((line) => line.trim() !== "");
  return first !== undefined && /^ *\$RXN/.test(first);
}

function isSdDelimiter(line: string): boolean {
  return line.trim() === "$$$$";
}

/**
 * The index of the V2000 counts line at its fixed place, given the locator's answer for it. An
 * untagged candidate counts only with other MOL evidence: a terminator-like line, or an atom row
 * after it. Text such as `title / program / comment /   1  0` alone is no molfile.
 */
function v2000CountsIndex(lines: readonly string[], located: OutsideV2000Counts | undefined): number | undefined {
  if (!located) return undefined;
  const candidate = lines[located.index] ?? "";
  const evidence = /\bV2000\b/i.test(candidate) || isAtomShaped(lines[located.index + 1]) ||
    lines.some((raw) => terminatorKind(raw) !== undefined);
  return evidence ? located.index : undefined;
}

function findV2000CountsIndex(lines: readonly string[]): number | undefined {
  return v2000CountsIndex(lines, locateOutsideV2000Counts(lines));
}

function refuse(issue: ReaderIssue): OutsideReadResult {
  return { kind: "refusal", issue };
}

/** The V2000 table with its property block; the table merges the property reader's frame facts. */
function readV2000Record(
  lines: readonly string[],
  hasDepth: NonNullable<OutsideReadOptions["hasDepth"]>,
  located: OutsideV2000Counts | undefined
): OutsideReadResult {
  return readV2000Table(lines, { hasDepth, readProperties: readV2000Properties, located: { counts: located } });
}

/** S-groups, collections and containers: not read yet. */
const readV3000Blocks: V3000BlockReader = () => ({ issue: outsideReaderIncomplete("V3000 groups and containers") });

function readMolLines(lines: readonly string[], hasDepth: NonNullable<OutsideReadOptions["hasDepth"]>): OutsideReadResult {
  // The counts line is located once: the table choice and the V2000 reader share the answer.
  const located = locateOutsideV2000Counts(lines);
  const format = chooseMolTable(lines, () => v2000CountsIndex(lines, located));
  if (format === "molfile-v3000") {
    return readV3000Table(lines, { hasDepth, readBlocks: readV3000Blocks });
  }
  if (format === "molfile-v2000") {
    return readV2000Record(lines, hasDepth, located);
  }
  return refuse(notMolfileIssue());
}

/** Reads MOL, SDF or RXN text from outside the app; pure, text in, result out. */
export function readOutsideMolText(text: string, { hasDepth = () => false }: OutsideReadOptions = {}): OutsideReadResult {
  const normalized = normalizeOutsideText(text);
  if ("issue" in normalized) return refuse(normalized.issue);
  const lines = splitOutsideLines(normalized.text);
  if (startsAsRxnText(lines)) return refuse(outsideReaderIncomplete("RXN text"));
  if (lines.some(isSdDelimiter)) return refuse(outsideReaderIncomplete("SD records"));
  return readMolLines(lines, hasDepth);
}

/** The text as read by readOutsideMolText, but RXN text is refused as no molfile: the MOL graph entry. */
export function readOutsideMolfile(text: string, options: OutsideReadOptions = {}): OutsideReadResult {
  const normalized = normalizeOutsideText(text);
  if (!("issue" in normalized) && startsAsRxnText(splitOutsideLines(normalized.text))) return refuse(notMolfileIssue());
  return readOutsideMolText(text, options);
}

/** The connection table of MOL text, framed: its format, lines and the place and records of the table. */
export type OutsideCtabReading = OutsideCtab & {
  format: ClipboardMolfileFormat;
  lines: string[];
  /** V2000: the counts locator's answer. */
  counts?: OutsideV2000Counts;
};

/** The lines of MOL text, normalized; RXN text is no molfile, and SD text is not read here yet. */
function molfileLines(text: string): { lines: string[] } | { issue: ReaderIssue } {
  const normalized = normalizeOutsideText(text);
  if ("issue" in normalized) return normalized;
  const lines = splitOutsideLines(normalized.text);
  if (startsAsRxnText(lines)) return { issue: notMolfileIssue() };
  if (lines.some(isSdDelimiter)) return { issue: outsideReaderIncomplete("SD records") };
  return { lines };
}

/**
 * V2000 records verbatim, blank lines none; an Stext entry's text line (its second line) and the
 * text line after an `A  ` or `G  ` property record are data.
 */
function v2000CtabRecords(lines: readonly string[], counts: OutsideV2000Counts, rowsEnd: number, end: number): OutsideCtab["records"] {
  const records: OutsideCtab["records"] = [];
  const stext = "issue" in counts ? 0 : 2 * (counts.fields.values.sss ?? 0);
  const propertyText = "issue" in counts ? new Set<number>() : v2000PropertyTextLines(lines, rowsEnd + stext, end);
  for (let index = counts.index + 1; index < end; index += 1) {
    const raw = lines[index] ?? "";
    const stextText = index >= rowsEnd && index < rowsEnd + stext && (index - rowsEnd) % 2 === 1;
    if (stextText) {
      if (raw.trim() !== "") records.push({ line: index + 1, text: raw, data: true });
      continue;
    }
    if (propertyText.has(index)) {
      records.push({ line: index + 1, text: raw, data: true });
      continue;
    }
    if (raw.trim() !== "") records.push({ line: index + 1, text: raw });
  }
  return records;
}

/**
 * Frames the connection table of MOL text and gives its records, or the framing refusal: the
 * counts line or BEGIN CTAB, the scan to the terminator, the terminator. No count or field checks.
 */
export function readOutsideCtab(text: string): OutsideCtabReading | { issue: ReaderIssue } {
  const read = molfileLines(text);
  if ("issue" in read) return read;
  const { lines } = read;
  const located = locateOutsideV2000Counts(lines);
  const format = chooseMolTable(lines, () => v2000CountsIndex(lines, located));
  if (format === "molfile-v3000") {
    const framed = frameV3000(lines);
    if (!framed) return { issue: notMolfileIssue() };
    if ("issue" in framed) return framed;
    const terminator = terminatorRefusal(lines, framed.scan);
    if (terminator) return { issue: terminator };
    // The table reader's structural framing: what stands before BEGIN CTAB, the order and nesting
    // of the blocks, a second BEGIN CTAB, an END that is missing.
    const structure = readV3000Structure(lines, framed);
    if ("issue" in structure) return { issue: structure.issue };
    const records = framed.scan.records.map((record) => ({ line: record.line, text: record.text }));
    return { format, lines, begin: framed.begin, end: framed.scan.end, records };
  }
  if (format !== "molfile-v2000") return { issue: notMolfileIssue() };
  if (!located) {
    // The V2000 reader's refusal for a table without its counts line, given before it reads anything.
    const absent = readV2000Table(lines, { hasDepth: () => false, readProperties: readV2000Properties, located: { counts: undefined } });
    return { issue: absent.kind === "refusal" ? absent.issue : notMolfileIssue() };
  }
  if ("issue" in located) return { issue: located.issue };
  // The table reader's scan (an Stext text line that says M  END is text, and the scan resumes
  // past it) and its framing of what follows the rows: a second table, an undeclared row, the
  // exact terminator.
  const scanned = scanOutsideV2000Ctab(lines, located);
  if ("issue" in scanned) return scanned;
  const { scan, rowsEnd, propertyStart } = scanned;
  // Declared Stext entries that do not fit before the terminator: the end of the table is not known.
  const entries = located.fields.values.sss ?? 0;
  const stext = stextCountIssue(located.index, entries, scan.end - rowsEnd);
  if (stext) return { issue: stext };
  if (propertyStart !== undefined) {
    // A second table tagged in its version columns among the property records.
    const table = v2000PropertyTableIssue(lines, propertyStart, scan.end);
    if (table) return { issue: table };
  }
  if (scanned.textEnd) {
    // The terminator is an A or G record's text line, with none after it: the end of the table is
    // not known, and the property reader refuses that record (or a record before it) for it.
    const block = entries > 0
      ? { start: rowsEnd, end: scan.end, atoms: located.atoms, bonds: located.bonds, stext: entries * 2 }
      : { start: propertyStart ?? rowsEnd, end: scan.end, atoms: located.atoms, bonds: located.bonds };
    const reading = readV2000Properties(lines, block);
    if ("issue" in reading) return { issue: reading.issue };
  }
  return { format, lines, begin: located.index, end: scan.end, records: v2000CtabRecords(lines, located, rowsEnd, scan.end), counts: located };
}

/** The atom and bond counts the table of MOL text declares (V2000 counts line, V3000 COUNTS), or the refusal. */
export function readOutsideDeclaredCounts(
  text: string
): { format: ClipboardMolfileFormat; atoms: number; bonds: number } | { issue: ReaderIssue } {
  const ctab = readOutsideCtab(text);
  if ("issue" in ctab) return ctab;
  if (ctab.format === "molfile-v2000") {
    const counts = ctab.counts!;
    if ("issue" in counts) return { issue: counts.issue };
    return { format: ctab.format, atoms: counts.atoms, bonds: counts.bonds };
  }
  const framed = frameV3000(ctab.lines);
  if (!framed || "issue" in framed) return { issue: framed ? framed.issue : notMolfileIssue() };
  const declared = readV3000DeclaredCounts(ctab.lines, framed);
  if ("issue" in declared) return declared;
  return { format: ctab.format, ...declared };
}

/**
 * The table format the reader chooses for the text: for SD text, of the lines before its first
 * `$$$$` line; undefined for RXN text, a refusal of normalization, or no table.
 */
export function outsideRecordFormat(text: string): ClipboardMolfileFormat | undefined {
  const normalized = normalizeOutsideText(text);
  if ("issue" in normalized) return undefined;
  const lines = splitOutsideLines(normalized.text);
  if (startsAsRxnText(lines)) return undefined;
  const delimiter = lines.findIndex(isSdDelimiter);
  return chooseMolTable(delimiter === -1 ? lines : lines.slice(0, delimiter), findV2000CountsIndex);
}
