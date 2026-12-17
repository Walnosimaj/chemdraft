// The V2000 connection table of the strict reader: the counts line, then atom and bond rows up to
// the terminator. Every one of those lines goes through the one column validator of
// v2000Columns.ts; every field is read, warned by name or refused naming its line and field.
// Property lines go to the caller's readProperties hook. Pure functions over the record's lines:
// no module state.
import { atomicNumberForElementSymbol, normalizeAtomIsotope } from "@chemdraft/chem-core";
import {
  applyRadicalCode,
  atomId,
  bondId,
  bondOrderFromMolfile,
  bondStyleFromV2000Stereo,
  chargeFromV2000AtomCode,
  invalidValenceWarning,
  mdlDefaultMass,
  readStatedHydrogens,
  type ClipboardTransferWarning,
  type ParsedClipboardAtom,
  type ParsedClipboardBond,
  type ParsedMolfileGraph,
  type StatedValence
} from "../index";
import { countNoun, outsideReaderIncomplete, readerIssue } from "./issues";
import { isV3000RecordLine, quoteLine, terminatorKind } from "./lines";
import { buildOutsideMolRecord, checkAfterTerminator, notMolfileIssue, scanCtab, terminatorRefusal, type CtabScan } from "./record";
import { emptyFrameFacts, type FrameFacts, type OutsideCtab, type OutsideReadResult, type ReaderIssue } from "./result";
import {
  ATOM_LAYOUT,
  BOND_LAYOUT,
  COUNTS_LAYOUT,
  faultPlace,
  validateColumns,
  versionColumns,
  withField,
  type AtomFieldName,
  type BondFieldName,
  type ColumnCheck,
  type ColumnFault,
  type ColumnReading,
  type CountsFieldName
} from "./v2000Columns";

// ---------------------------------------------------------------------------------------------
// Shapes
//
// Owner ruling for 1.2.5: the counts line, atom rows and bond rows are read by the fixed V2000
// columns only. A line's kind is decided by the validator on its leading fields; its values are
// read and refused by the validator on all of them.

/** A blank line of the table: empty or plain ASCII spaces only. A tab or NBSP line is not blank. */
const isBlank = (raw: string | undefined): boolean => raw === undefined || /^ *$/.test(raw);
/** A line that holds only whitespace, some of it not a plain ASCII space: a tab, an NBSP, U+2028, a BOM. */
const isOddWhitespaceLine = (raw: string | undefined): boolean => raw !== undefined && !isBlank(raw) && raw.trim() === "";
const isTerminatorLike = (raw: string | undefined): boolean => raw !== undefined && terminatorKind(raw) !== undefined;

/** An atom row by its leading columns: x and y fixed-decimal numbers in columns 1-10 and 11-20; never a tagged counts line. */
export function isAtomShaped(raw: string | undefined): boolean {
  return raw !== undefined && versionColumns(raw) === undefined && !("fault" in validateColumns(ATOM_LAYOUT, raw, 2));
}

/** A bond row by its leading columns: atom numbers above 0 in columns 1-3 and 4-6. */
export function isBondShaped(raw: string | undefined): boolean {
  if (raw === undefined) return false;
  const check = validateColumns(BOND_LAYOUT, raw, 2);
  return !("fault" in check) && (check.values["first atom"] ?? 0) > 0 && (check.values["second atom"] ?? 0) > 0;
}

const ACCEPTED_LABELS = new Set(["D", "T", "*", "R#", "A"]);

function isAcceptedLabel(symbol: string): boolean {
  return atomicNumberForElementSymbol(symbol) !== undefined || ACCEPTED_LABELS.has(symbol);
}

/** A whole valid atom row whose symbol is an accepted atom label or a query label. */
function isLabelledAtomRow(raw: string | undefined): boolean {
  if (raw === undefined) return false;
  const check = validateColumns(ATOM_LAYOUT, raw);
  if ("fault" in check) return false;
  const symbol = check.text.symbol;
  return isAcceptedLabel(symbol) || symbol === "Q" || symbol === "L";
}

/** A line tagged V2000 in its version columns followed by an atom row: the counts line of a second table. */
function startsSecondTable(lines: readonly string[], index: number): boolean {
  return versionColumns(lines[index]) === "V2000" && isAtomShaped(lines[index + 1]);
}

/** A bond row a table reads where its declared atoms ran out: bond-shaped, not the counts line of a second table. */
function isBondRowAt(lines: readonly string[], index: number): boolean {
  return isBondShaped(lines[index]) && !startsSecondTable(lines, index);
}

/** The kind of undeclared record a line after the declared rows is, if any. */
function undeclaredKind(lines: readonly string[], index: number, atoms: number): "atom" | "bond" | undefined {
  const raw = lines[index];
  if (isAtomShaped(raw)) return atoms > 0 ? "atom" : undefined;
  if (startsSecondTable(lines, index)) return undefined;
  return isBondShaped(raw) ? "bond" : undefined;
}

/** `M  ` (not `M  V30`, not a terminator), `A  `, `V  `, `G  ` or `S  SKP`. */
export function isV2000PropertyLine(raw: string | undefined): boolean {
  if (raw === undefined || isTerminatorLike(raw)) return false;
  if (raw.startsWith("M  ")) return !raw.startsWith("M  V30");
  return /^(?:A {2}|V {2}|G {2}|S {2}SKP)/.test(raw);
}

/**
 * A line in the declared atom span that is an atom slot, checked by the atom columns whatever its
 * shape: anything but a blank (plain spaces only) or terminator-like line, an `M  ` line (property
 * or `M  V30`), another property line, a line tagged in its version columns, or a bond row (which
 * the locator refuses, naming its line, where the atom rows run).
 */
function isAtomSlot(raw: string | undefined): boolean {
  if (raw === undefined || isBlank(raw) || isTerminatorLike(raw)) return false;
  if (raw.startsWith("M  ") || isV2000PropertyLine(raw) || versionColumns(raw) !== undefined) return false;
  return !isBondShaped(raw);
}

// ---------------------------------------------------------------------------------------------
// Refusals

type Row = { atom?: number; bond?: number };
type Located = { line: number } & Row;

/** The refusal of a field or column out of the fixed-column layout, naming its line and field. */
function notFixedIssue(index: number, fault: ColumnFault, row: Row = {}): ReaderIssue {
  const n = index + 1;
  return withField(readerIssue({
    code: "clipboard.v2000_not_fixed_columns",
    prefix: "",
    detail: `V2000 line ${n} is not in the fixed-column layout at ${faultPlace(fault)}${fault.reason ? `: ${fault.reason}` : ""}; ` +
      "ChemDraft 1.2.5 reads only that layout.",
    line: n,
    ...row
  }), fault.field);
}

function recordUnknown(lines: readonly string[], index: number, row: Row = {}): ReaderIssue {
  const n = index + 1;
  return readerIssue({
    code: "clipboard.record_unknown",
    prefix: "MOL paste refused: ",
    detail: `line ${n} ("${quoteLine(lines[index] ?? "")}") is not a listed V2000 record; the paste was refused rather than dropping it.`,
    line: n,
    ...row
  });
}

/** Text after the last column of a counts, atom or bond row, naming its line and first column. */
function extraTextIssue(lines: readonly string[], index: number, fault: ColumnFault, row: Row): ReaderIssue {
  const n = index + 1;
  const last = fault.field.slice("after column ".length);
  return withField(readerIssue({
    code: "clipboard.record_unknown",
    prefix: "MOL paste refused: ",
    detail: `line ${n} ("${quoteLine(lines[index] ?? "")}") has extra text "${quoteLine(fault.text)}" starting at column ${fault.columns[0]}, ` +
      `past the last column (${last}) of its V2000 record; the paste was refused rather than dropping it.`,
    line: n,
    ...row
  }), fault.field);
}

/** A character's name in refusals: `a tab (U+0009)`, `U+2028`. */
function characterName(character: string): string {
  const code = `U+${character.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}`;
  if (character === " ") return `a space (${code})`;
  if (character === "\t") return `a tab (${code})`;
  if (character === "\u00a0") return `a nonbreaking space (${code})`;
  if (character === "\ufeff") return `a byte-order mark (${code})`;
  return code;
}

/** A line of only whitespace, some of it not plain spaces, where a table line stands: misaligned, naming it. */
function whitespaceLineIssue(lines: readonly string[], index: number, row: Row = {}): ReaderIssue {
  const raw = lines[index] ?? "";
  let at = 0;
  while (at < raw.length && raw.charCodeAt(at) === 0x20) at += 1;
  const column = at + 1;
  const fault: ColumnFault = {
    kind: "character",
    field: `column ${column}`,
    columns: [column, column],
    text: raw[at] ?? "",
    reason: `the line holds only whitespace, and ${characterName(raw[at] ?? "")} there is not a plain space, so it is no blank line`
  };
  return notFixedIssue(index, fault, row);
}

function fieldInvalid(block: string, record: string, name: string, text: string, reason: string, at: Located): ReaderIssue {
  return withField(readerIssue({
    code: "clipboard.field_invalid",
    prefix: "MOL paste refused: ",
    detail: `${block}: ${record} field "${name}" has invalid value "${text}"; ${reason}.`,
    ...at
  }), name);
}

/** The column, layout and record refusals every record line shares; undefined for a blank or value fault. */
function layoutIssue(lines: readonly string[], index: number, fault: ColumnFault, row: Row = {}): ReaderIssue | undefined {
  if (isOddWhitespaceLine(lines[index])) return whitespaceLineIssue(lines, index, row);
  if (fault.kind === "character" || fault.kind === "alignment") return notFixedIssue(index, fault, row);
  if (fault.kind === "extra") return extraTextIssue(lines, index, fault, row);
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// Counts locator
//
// Owner ruling for 1.2.5: the counts line stands at a fixed place, never searched for. Its table's
// declared rows follow it directly; a malformed row is refused naming its line, never skipped.

/**
 * Where the counts line stands: line 1 when its version columns (34-39) read ` V2000` or ` V3000`,
 * or when the record ends before line 4 and so has no room for a header; else line 4, after the
 * three header lines. No other line is ever a counts line.
 */
export function v2000CountsLineIndex(lines: readonly string[]): number {
  if (versionColumns(lines[0]) !== undefined) return 0;
  // Trailing lines of any whitespace end the record here: they only decide where it ends.
  let last = lines.length - 1;
  while (last >= 0 && (lines[last] ?? "").trim() === "") last -= 1;
  return last < 3 ? 0 : 3;
}

/** Two or more integer words, perhaps tagged V2000: a counts line in the token layout. */
const TOKEN_COUNTS_LINE = /^\s*\d+\s+\d+(?:\s+\d+)*(?:\s+V2000)?\s*$/i;

/** A line meant as a counts line: valid by the counts columns, or two or more integer words. */
function isCountsShaped(raw: string | undefined): boolean {
  return raw !== undefined && (TOKEN_COUNTS_LINE.test(raw) || !("fault" in validateColumns(COUNTS_LAYOUT, raw)));
}

const VERSION_FAULT: ColumnFault = { kind: "alignment", field: "version", columns: [35, 39], text: "" };

/**
 * A headerless table whose line 1 is not the standard counts line: its first column fault, else
 * its missing version tag (a headerless counts line is tagged V2000 in columns 35-39).
 */
function headerlessIssue(raw: string): ReaderIssue {
  const check = validateColumns(COUNTS_LAYOUT, raw);
  return notFixedIssue(0, "fault" in check ? check.fault : VERSION_FAULT);
}

function countsUnreadable(lines: readonly string[], index: number, name: string): ReaderIssue {
  const n = index + 1;
  return withField(readerIssue({
    code: "clipboard.v2000_counts_unreadable",
    prefix: "",
    detail: `V2000 counts line (line ${n}, "${quoteLine(lines[index] ?? "")}") has no readable atom and bond counts: ` +
      "they must be two integers of at most three digits each.",
    line: n
  }), name);
}

const HEADER_BLOCK = "V2000 header";
/** Why an mmm value other than 0 or 999 is refused. */
const MMM_REASON = "the reader accepts only 0 or 999 there";
const COUNTS_RECORD = "counts line";

/** The refusal of a counts line's column fault, naming its line and field. */
function countsFaultIssue(lines: readonly string[], index: number, fault: ColumnFault): ReaderIssue {
  const shared = layoutIssue(lines, index, fault);
  if (shared) return shared;
  // A blank count: the counts do not stand in columns 1-6.
  if (fault.kind === "blank") return notFixedIssue(index, fault);
  if (fault.field === "aaa" || fault.field === "bbb") return countsUnreadable(lines, index, fault.field);
  const at = { line: index + 1 };
  const reason = fault.field === "ccc" ? "it must be 0 or 1" : fault.field === "mmm" ? MMM_REASON : "it must be an integer";
  return fieldInvalid(HEADER_BLOCK, COUNTS_RECORD, fault.field, fault.text, reason, at);
}

/** The first terminator-like line after `index`, else the line count. */
function stopAfter(lines: readonly string[], index: number): number {
  for (let line = index + 1; line < lines.length; line += 1) {
    if (isTerminatorLike(lines[line])) return line;
  }
  return lines.length;
}

export type OutsideV2000Counts =
  | {
      index: number;
      atoms: number;
      bonds: number;
      /** Whether the counts line stands at line 4. */
      header: boolean;
      /** Every field of the counts line, by its columns. */
      fields: ColumnReading<CountsFieldName>;
      /**
       * The counts line is ChemDraft 1.2.4's headerless `a b V2000`: its atom rows may hold a tab
       * in column 31, the column between z and the symbol, as 1.2.4 wrote and read them.
       */
      release124?: true;
    }
  | { index: number; issue: ReaderIssue };

function undeclaredIssue(lines: readonly string[], index: number, atoms: number, bonds: number, kind: "atom" | "bond", record: number): ReaderIssue {
  const n = index + 1;
  return readerIssue({
    code: kind === "atom" ? "clipboard.v2000_undeclared_atom" : "clipboard.v2000_undeclared_bond",
    prefix: "",
    detail: `V2000 counts line (line ${n}, "${quoteLine(lines[index] ?? "")}") declares ${countNoun(atoms, "atom", "atoms")} ` +
      `and ${countNoun(bonds, "bond", "bonds")}, ` +
      `but an undeclared ${kind} record follows them (line ${record + 1}); refusing to drop it.`,
    line: record + 1
  });
}

/** A blank line in a declared row span, naming it: the declared rows end there. */
function blankDeclaredIssue(line: number, declared: number, read: number, kind: "atom" | "bond"): ReaderIssue {
  return readerIssue({
    code: "clipboard.v2000_blank_declared_row",
    prefix: "MOL paste refused: ",
    detail: `the counts line declares ${countNoun(declared, kind, `${kind}s`)} but only ${read} ${kind} rows were read.`,
    line: line + 1
  });
}

/** A bond row where the counts line declares an atom: refused naming its line and the atom field it fails. */
function bondInAtomSpanIssue(lines: readonly string[], countsIndex: number, index: number, atoms: number): ReaderIssue {
  const n = index + 1;
  const number = index - countsIndex;
  const check = validateColumns(ATOM_LAYOUT, lines[index] ?? "");
  const field = "fault" in check ? check.fault.field : "x";
  const place = "fault" in check ? faultPlace(check.fault) : 'field "x" (columns 1-10)';
  return withField(readerIssue({
    code: "clipboard.v2000_bond_in_atom_span",
    prefix: "MOL paste refused: ",
    detail: `V2000 line ${n} ("${quoteLine(lines[index] ?? "")}") is a bond row where the counts line (line ${countsIndex + 1}) ` +
      `declares atom ${number} of ${atoms}; as an atom row it is not in the fixed-column layout at ${place}.`,
    line: n,
    atom: number
  }), field);
}

/**
 * A molfile that lost a header line: line 4 holds no counts line, but line 3 is a whole standard
 * counts line tagged V2000 and an atom row follows it. Refused naming line 3; never read.
 */
function missingHeaderLineIssue(lines: readonly string[]): ReaderIssue | undefined {
  const candidate = lines[2];
  if (versionColumns(candidate) !== "V2000" || "fault" in validateColumns(COUNTS_LAYOUT, candidate!)) return undefined;
  if (!isAtomShaped(lines[3])) return undefined;
  return readerIssue({
    code: "clipboard.v2000_header_line_missing",
    prefix: "MOL paste refused: ",
    detail: `line 3 ("${quoteLine(candidate!)}") is a V2000 counts line one line early: a header line appears to be missing ` +
      "(a molfile has three header lines before its counts line, the title line often blank), so line 4 holds no counts line.",
    line: 3
  });
}

/**
 * The V2000 counts line of a record at its fixed place: its index, counts and fields, a refusal
 * naming it, or undefined when that line holds no counts line at all (blank, a terminator, or a
 * line tagged V3000 in its version columns).
 */
export function locateOutsideV2000Counts(lines: readonly string[]): OutsideV2000Counts | undefined {
  // ChemDraft 1.2.4 pasted a headerless record whose line 1 is `a b V2000` (single spaces, the
  // tag, nothing else) and whose every declared atom row holds a tab in column 31, with the
  // chemistry the fixed columns give; read it as that columns line. Over any other rows, line 1
  // is located as every other line 1 is (and `a b V2000` there is refused, naming field aaa).
  // Only when line 4 holds no table the standard reading takes (see tableAtLine4): a title that
  // reads `a b V2000` over a header is a title, and the table is read from line 4.
  const index = v2000CountsLineIndex(lines);
  const titled = RELEASE_124_COUNTS.exec(lines[0] ?? "");
  const release = titled && index === 3 && tableAtLine4(lines) ? null : titled;
  const releaseRows = release ? lines.slice(1, 1 + Number(release[1])) : [];
  if (release && releaseRows.length > 0 && releaseRows.length === Number(release[1]) && releaseRows.every(isRelease124AtomRow)) {
    const columns = `${release[1]!.padStart(3)}${release[2]!.padStart(3)}${" ".repeat(27)} V2000`;
    const located = locateAt(lines, 0, columns);
    return located && !("issue" in located) ? { ...located, release124: true } : located;
  }
  // A narrow guard, not a proof that line 1 is a header: a counts-shaped line 1 directly over a
  // whole atom row with an atom label is refused as a headerless table without the standard counts
  // line, naming line 1. Any other line 1 is taken as the title, as a CTfile-following reader takes it.
  if (index === 3 && isCountsShaped(lines[0]) && isLabelledAtomRow(lines[1])) return { index: 0, issue: headerlessIssue(lines[0]!) };
  if (index === 3) {
    const located = locateAt(lines, index);
    if (located && !("issue" in located)) return located;
    const missing = missingHeaderLineIssue(lines);
    if (missing) return { index: 2, issue: missing };
    return located;
  }
  return locateAt(lines, index);
}

/**
 * The standard counts line: tagged V2000 in its version columns (34-39), with no column fault. A
 * bond row also passes the counts columns, so the tag is what tells the counts line apart.
 */
function isStandardCountsLine(raw: string | undefined): boolean {
  return raw !== undefined && versionColumns(raw) === "V2000" && !("fault" in validateColumns(COUNTS_LAYOUT, raw));
}

/**
 * Whether line 4 holds a table the standard reading takes from line 4, over a line 1 that reads as
 * ChemDraft 1.2.4's headerless `a b V2000`: a counts line tagged V2000, a V3000 header, or an
 * untagged counts line whose declared rows follow it (its atoms as atom rows, then its bonds as bond
 * rows). A bond row passes the counts columns too, but in the 1.2.4 reading no atom row follows a
 * bond row; a line holding 1.2.4's tab is a headerless atom row, never a counts line.
 */
function tableAtLine4(lines: readonly string[]): boolean {
  const raw = lines[3];
  if (raw === undefined || isRelease124AtomRow(raw)) return false;
  if (isStandardCountsLine(raw) || versionColumns(raw) === "V3000") return true;
  const check = validateColumns(COUNTS_LAYOUT, raw);
  if ("fault" in check) return false;
  const atoms = check.values.aaa ?? 0;
  const bonds = check.values.bbb ?? 0;
  if (atoms < 1 || bonds < 0) return false;
  for (let index = 4; index < 4 + atoms + bonds; index += 1) {
    const row = lines[index];
    const shaped = index < 4 + atoms ? isAtomShaped(row) : isBondShaped(row);
    if (!shaped || row === undefined || isRelease124AtomRow(row)) return false;
  }
  return true;
}

/** ChemDraft 1.2.4's headerless counts line: atoms, bonds, the V2000 tag, single spaces between. */
const RELEASE_124_COUNTS = /^(\d{1,3}) (\d{1,3}) V2000 *$/;

/** A row with one tab, in column 31 (between z and the symbol), as ChemDraft 1.2.4 wrote its headerless rows. */
function isRelease124AtomRow(raw: string): boolean {
  return raw.charAt(30) === "\t" && raw.indexOf("\t") === 30 && raw.lastIndexOf("\t") === 30;
}

/** The counts line at `index`, as locateOutsideV2000Counts gives it; `columns` stands in for its text in the columns. */
function locateAt(lines: readonly string[], index: number, columns?: string): OutsideV2000Counts | undefined {
  const raw = lines[index];
  if (raw === undefined || isBlank(raw) || isTerminatorLike(raw) || versionColumns(raw) === "V3000") return undefined;
  const check = validateColumns(COUNTS_LAYOUT, columns ?? raw);
  if ("fault" in check) return { index, issue: countsFaultIssue(lines, index, check.fault) };
  if (index === 0 && check.text.version === "") return { index, issue: notFixedIssue(0, VERSION_FAULT) };
  const atoms = check.values.aaa!;
  const bonds = check.values.bbb!;
  if (atoms < 0) return { index, issue: countsUnreadable(lines, index, "aaa") };
  if (bonds < 0) return { index, issue: countsUnreadable(lines, index, "bbb") };
  if ((check.values.sss ?? 0) < 0) {
    return {
      index,
      issue: fieldInvalid(HEADER_BLOCK, COUNTS_RECORD, "sss", check.text.sss, "it counts the Stext entries after the bond rows, so it cannot be negative", {
        line: index + 1
      })
    };
  }
  const stop = stopAfter(lines, index);
  const atomSpanEnd = index + 1 + atoms;
  const next = atomSpanEnd + bonds;
  // The declared spans in order: a blank line ends them, and a bond row where the atom rows run
  // (as readRows reads them) stands where an atom is declared; each is refused naming its line.
  let atomRun = true;
  for (let line = index + 1; line < Math.min(next, stop); line += 1) {
    if (isBlank(lines[line])) {
      const issue = line < atomSpanEnd
        ? blankDeclaredIssue(line, atoms, line - index - 1, "atom")
        : blankDeclaredIssue(line, bonds, line - atomSpanEnd, "bond");
      return { index, issue };
    }
    if (!atomRun || line >= atomSpanEnd || isAtomSlot(lines[line])) continue;
    atomRun = false;
    if (isBondRowAt(lines, line)) return { index, issue: bondInAtomSpanIssue(lines, index, line, atoms) };
  }
  // A nonzero sss puts its Stext entries (two lines each) right after the bond rows: the table
  // checks each entry's coordinate line and what follows the entries.
  if (next < stop && (check.values.sss ?? 0) === 0) {
    const kind = undeclaredKind(lines, next, atoms);
    if (kind !== undefined) return { index, issue: undeclaredIssue(lines, index, atoms, bonds, kind, next) };
  }
  if (atoms === 0) {
    for (let line = index + 1; line < stop; line += 1) {
      if (!isAtomShaped(lines[line])) continue;
      const n = index + 1;
      return {
        index,
        issue: withField(readerIssue({
          code: "clipboard.v2000_counts_zero_with_atoms",
          prefix: "",
          detail: `V2000 counts line (line ${n}, "${quoteLine(raw)}") declares no atoms, ` +
            "but atom records follow it; refusing to read the structure as empty.",
          line: n
        }), "aaa")
      };
    }
  }
  return { index, atoms, bonds, header: index === 3, fields: check };
}

/** The refusal when the counts line's place holds no counts line, naming that line. */
function countsAbsentIssue(lines: readonly string[]): ReaderIssue {
  const index = v2000CountsLineIndex(lines);
  const raw = lines[index];
  if (versionColumns(raw) === "V3000") return withField({ ...notMolfileIssue(), line: index + 1 }, "version");
  return readerIssue({
    code: "clipboard.v2000_counts_missing",
    prefix: "",
    detail: "V2000 molfile is missing its atom/bond counts line.",
    ...(raw === undefined ? {} : { line: index + 1 })
  });
}

// ---------------------------------------------------------------------------------------------
// Rows

type AtomRow = {
  number: number;
  index: number;
  raw: string;
  check: ColumnCheck<AtomFieldName>;
  /** The z field (columns 21-30) is entirely blank and read as 0: a 2D row, as ChemDraft 1.2.4 read it. */
  blankDepth?: true;
};
type BondRow = { number: number; index: number; raw: string; check: ColumnCheck<BondFieldName> };
type TableRows = { atoms: AtomRow[]; bonds: BondRow[]; end: number };

const readingOf = <N extends string>(check: ColumnCheck<N>): ColumnReading<N> | undefined => ("fault" in check ? undefined : check);

const BLANK_DEPTH = " ".repeat(10);

/**
 * An atom row by the atom columns, with the two shapes ChemDraft 1.2.4 pasted and this reader
 * keeps reading the same way, and no other: a z field (columns 21-30) entirely blank, read as 0,
 * with the row otherwise in its columns; and, under 1.2.4's headerless `a b V2000` counts line
 * only, a tab in column 31 (between z and the symbol) and nowhere else in the row, read as the
 * space the column holds.
 */
function readAtomColumns(raw: string, release124: boolean): Pick<AtomRow, "check" | "blankDepth"> {
  const tabbed = release124 && isRelease124AtomRow(raw);
  const columns = tabbed ? `${raw.slice(0, 30)} ${raw.slice(31)}` : raw;
  const check = validateColumns(ATOM_LAYOUT, columns);
  if ("fault" in check && check.fault.field === "z" && check.fault.kind === "blank" && !check.fault.absent &&
    columns.slice(20, 30) === BLANK_DEPTH) {
    return { check: validateColumns(ATOM_LAYOUT, `${columns.slice(0, 20)}    0.0000${columns.slice(30)}`), blankDepth: true };
  }
  return { check };
}

/** Atom slots in the declared atom span, then bond rows to the declared bond span's end, stopping at `stop`. */
function readRows(
  lines: readonly string[],
  counts: { index: number; atoms: number; bonds: number; release124?: true },
  stop: number
): TableRows {
  const atoms: AtomRow[] = [];
  const bonds: BondRow[] = [];
  const atomSpanEnd = counts.index + 1 + counts.atoms;
  const bondSpanEnd = atomSpanEnd + counts.bonds;
  let line = counts.index + 1;
  // Only the declared atom span holds atom slots: an atom row past it was refused by the locator
  // as undeclared (or as atoms under zero counts).
  while (line < Math.min(atomSpanEnd, stop) && isAtomSlot(lines[line])) {
    const raw = lines[line]!;
    atoms.push({ number: atoms.length + 1, index: line, raw, ...readAtomColumns(raw, counts.release124 === true) });
    line += 1;
  }
  // Bond rows to the declared bond span's end: every line of the bond span but a property line,
  // and before it only bond rows. A bond row where the atom rows run, and one past the span, were
  // refused by the locator, naming their lines.
  while (line < Math.min(bondSpanEnd, stop)) {
    const raw = lines[line] ?? "";
    if (isBlank(raw) || (line >= atomSpanEnd ? isV2000PropertyLine(raw) : !isBondRowAt(lines, line))) break;
    bonds.push({ number: bonds.length + 1, index: line, raw, check: validateColumns(BOND_LAYOUT, raw) });
    line += 1;
  }
  return { atoms, bonds, end: line };
}

// ---------------------------------------------------------------------------------------------
// Property hook and values

/** What the property block states, by 1-based atom number; empty without a property block. */
export type V2000PropertyValues = {
  charges: Map<number, number>;
  radicals: Map<number, number>;
  isotopes: Map<number, number>;
  chargeLines: boolean;
  radicalLines: boolean;
  /** Whether any M  ISO line stands: it supersedes every atom-row mass difference. */
  isotopeLines: boolean;
  rGroups: { atom: number; values: number[] }[];
  aliases: { atom: number; text: string }[];
};

export function emptyV2000PropertyValues(): V2000PropertyValues {
  return {
    charges: new Map(),
    radicals: new Map(),
    isotopes: new Map(),
    chargeLines: false,
    radicalLines: false,
    isotopeLines: false,
    rGroups: [],
    aliases: []
  };
}

/**
 * `start`: 0-based index of the first property line; `end`: index of the terminator; `stext`: how
 * many lines from `start` are the Stext lines: two per entry the counts line's sss declares (a
 * coordinate line the table has checked, then a text line), 0 when absent.
 */
export type V2000PropertyBlock = { start: number; end: number; atoms: number; bonds: number; stext?: number };

/** The property block's values, warnings and frame facts, or its refusal with the frame facts learned before it. */
export type V2000PropertyReading =
  | { values: V2000PropertyValues; warnings: ClipboardTransferWarning[]; frame: Partial<FrameFacts> }
  | { issue: ReaderIssue; frame?: Partial<FrameFacts> };

/** The table's frame facts with the property block's merged in: S-group types appended, queries if either says so. */
function mergeFrame(frame: FrameFacts, facts: Partial<FrameFacts> | undefined): FrameFacts {
  if (!facts) return { ...frame };
  return {
    ...frame,
    ...facts,
    groupTypes: [...frame.groupTypes, ...(facts.groupTypes ?? [])],
    queries: frame.queries || facts.queries === true
  };
}

export type V2000PropertyReader = (lines: readonly string[], block: V2000PropertyBlock) => V2000PropertyReading;

export type V2000TableOptions = {
  hasDepth: (atoms: readonly { z?: number }[]) => boolean;
  readProperties: V2000PropertyReader;
  /** The locator's answer for these lines, when the caller already has it. */
  located?: { counts: OutsideV2000Counts | undefined };
};

// ---------------------------------------------------------------------------------------------
// Field checks

function obsoleteWarning(block: string, record: string, name: string, value: number): ClipboardTransferWarning {
  return {
    code: "clipboard.obsolete_field_nonzero",
    message: `${block}: ${record} field ${name}=${value} is obsolete; it is not kept in the editable molecule.`
  };
}

function reactionWarning(record: string, name: string, value: number): ClipboardTransferWarning {
  return {
    code: "clipboard.reaction_field_not_kept",
    message: `V2000 ${record} field ${name}=${value} is not kept in the editable molecule; ` +
      "reaction-specific atom/count semantics are not imported."
  };
}

function notKeptWarning(kind: "atom" | "bond", number: number, name: string, value: number): ClipboardTransferWarning {
  return {
    code: "clipboard.bond_property_not_kept",
    message: `V2000 ${kind} ${number} field ${name}=${value} is not kept in the editable molecule.`
  };
}

const COUNTS_VALUE_FIELDS = ["lll", "fff", "ccc", "sss", "xxx", "rrr", "ppp", "iii", "mmm"] as const;

/** The values of the counts line's fields after the counts, by name: refusals and warnings. */
function checkCountsFields(
  index: number,
  fields: ColumnReading<CountsFieldName>,
  hasPropertyBlock: boolean,
  stextRoom: number,
  warnings: ClipboardTransferWarning[]
): ReaderIssue | undefined {
  const at: Located = { line: index + 1 };
  for (const name of COUNTS_VALUE_FIELDS) {
    const text = fields.text[name];
    const value = fields.values[name] ?? 0;
    if (name === "ccc") {
      if (value !== 0 && value !== 1) return fieldInvalid(HEADER_BLOCK, COUNTS_RECORD, name, text, "it must be 0 or 1", at);
      continue;
    }
    if (name === "mmm") {
      if (value !== 0 && value !== 999) return fieldInvalid(HEADER_BLOCK, COUNTS_RECORD, name, text, MMM_REASON, at);
      continue;
    }
    if (value === 0) continue;
    if (name === "sss") {
      const issue = stextCountIssue(index, value, stextRoom);
      if (issue) return issue;
      continue;
    }
    if (name === "lll") {
      // With a property block the entries cannot be counted here: a nonzero count is refused by
      // name rather than skipped.
      return withField(readerIssue({
        code: "clipboard.count_entries",
        prefix: "",
        detail: hasPropertyBlock
          ? `V2000 header: counts line field ${name} declares ${value} entries, which ChemDraft 1.2.5 cannot check against the property block; the paste was refused.`
          : `V2000 header: counts line field ${name} declares ${value} entries but contains 0; the counts must agree.`,
        ...at
      }), name);
    }
    if (name === "fff") warnings.push(obsoleteWarning(HEADER_BLOCK, COUNTS_RECORD, name, value));
    else warnings.push(reactionWarning(COUNTS_RECORD, name, value));
  }
  const version = fields.text.version;
  if (version !== "" && version !== "V2000") return withField({ ...notMolfileIssue(), line: index + 1 }, "version");
  return undefined;
}

type CheckedAtom = {
  number: number;
  /** The 1-based line of the atom row. */
  line: number;
  element: string;
  x: number;
  y: number;
  z: number;
  chargeCode: number;
  massDifference: number;
  valenceCode: number;
  map: number;
  parity: number;
};

const ATOM_BLOCK = "V2000 atom block";

function coordinateInvalid(n: number, at: Located): ReaderIssue {
  return readerIssue({ code: "clipboard.atom_coordinate_invalid", prefix: "", detail: `V2000 atom ${n} has invalid coordinates.`, ...at });
}

/** The refusal of an atom row's column fault, naming its line and field. */
function atomFaultIssue(lines: readonly string[], row: AtomRow, fault: ColumnFault, depth: boolean): ReaderIssue {
  const n = row.number;
  const at: Located = { line: row.index + 1, atom: n };
  const shared = layoutIssue(lines, row.index, fault, { atom: n });
  if (shared) return shared;
  const named = (issue: ReaderIssue) => withField(issue, fault.field);
  switch (fault.field) {
    case "x":
    case "y":
      return named(coordinateInvalid(n, at));
    case "z": {
      if (!depth) return named(coordinateInvalid(n, at));
      const reason = fault.kind === "value" ? "nonfinite" : fault.absent ? "missing" : "blank";
      return named(readerIssue({
        code: "clipboard.atom_depth_invalid",
        prefix: "3D MOL paste refused: ",
        detail: `atom ${n} has ${reason} depth.`,
        desktop: `atom ${n} has ${reason} depth.`,
        ...at
      }));
    }
    case "symbol": {
      const detail = `V2000 atom ${n} has an unreadable atom label.`;
      return named(readerIssue({ code: "clipboard.atom_label_invalid", prefix: "MOL paste refused: ", detail, desktop: detail, ...at }));
    }
    case "mass difference":
      return named(readerIssue({
        code: "clipboard.v2000_mass_difference_invalid",
        prefix: "",
        detail: `V2000 atom ${n} has an invalid mass difference.`,
        ...at
      }));
    case "charge":
      return named(readerIssue({
        code: "clipboard.v2000_atom_charge_invalid",
        prefix: "MOL paste refused: ",
        detail: `V2000 atom ${n} (${fault.before?.symbol ?? ""}) has atom-row charge "${fault.text}"; the charge must be an integer.`,
        ...at
      }));
    case "map": {
      const detail = `V2000 atom ${n} has an invalid atom-map number.`;
      return named(readerIssue({ code: "clipboard.atom_map_invalid", prefix: "MOL paste refused: ", detail, desktop: detail, ...at }));
    }
    default:
      return fieldInvalid(ATOM_BLOCK, `atom ${n}`, fault.field, fault.text, "it must be an integer", at);
  }
}

function checkAtom(
  lines: readonly string[],
  row: AtomRow,
  depth: boolean,
  allZero: boolean,
  warnings: ClipboardTransferWarning[]
): CheckedAtom | { issue: ReaderIssue } {
  const refuse = (issue: ReaderIssue) => ({ issue });
  if ("fault" in row.check) return refuse(atomFaultIssue(lines, row, row.check.fault, depth));
  const { values, text } = row.check;
  const n = row.number;
  const at: Located = { line: row.index + 1, atom: n };
  if (row.blankDepth && depth) {
    // Read as 0 only in a flat paste: a 3D paste refuses it, as ChemDraft 1.2.4 refused it.
    return refuse(withField(readerIssue({
      code: "clipboard.atom_depth_invalid",
      prefix: "3D MOL paste refused: ",
      detail: `atom ${n} has blank depth.`,
      desktop: `atom ${n} has blank depth.`,
      ...at
    }), "z"));
  }
  const record = `atom ${n}`;
  const element = text.symbol;
  if (element === "Q" || element === "L") {
    const detail = `V2000 atom ${n} uses query label "${element}", which ChemDraft cannot represent.`;
    return refuse(withField(readerIssue({ code: "clipboard.query_atom_label", prefix: "MOL paste refused: ", detail, desktop: detail, ...at }), "symbol"));
  }
  if (!isAcceptedLabel(element)) {
    const detail = `V2000 atom ${n} has an unreadable atom label.`;
    return refuse(withField(readerIssue({ code: "clipboard.atom_label_invalid", prefix: "MOL paste refused: ", detail, desktop: detail, ...at }), "symbol"));
  }
  const massDifference = values["mass difference"] ?? 0;
  if (massDifference < -3 || massDifference > 4) {
    // Never applied outside the field's range: that would change the isotope silently.
    return refuse(withField(readerIssue({
      code: "clipboard.v2000_mass_difference_invalid",
      prefix: "MOL paste refused: ",
      detail: `V2000 atom ${n} (${element}) on line ${row.index + 1} has mass difference ${massDifference} in field "mass difference" ` +
        "(columns 35-36); the V2000 field allows -3 to +4.",
      ...at
    }), "mass difference"));
  }
  const chargeCode = values.charge ?? 0;
  if (chargeCode < 0 || chargeCode > 7) {
    return refuse(withField(readerIssue({
      code: "clipboard.v2000_atom_row_charge_code_invalid",
      prefix: "MOL paste refused: ",
      detail: `V2000 atom ${n} (${element}) has atom-row charge code "${text.charge}"; the code must be between 0 and 7.`,
      desktop: `V2000 atom ${n} has an invalid charge code.`,
      ...at
    }), "charge"));
  }
  const parity = values.parity ?? 0;
  if (parity < 0 || parity > 3) return refuse(fieldInvalid(ATOM_BLOCK, record, "parity", text.parity, "it must be 0 to 3", at));
  if (parity !== 0 && allZero) {
    warnings.push({
      code: "clipboard.atom_parity_ignored",
      message: `V2000 atom ${n} has stereo parity ${parity} with every coordinate zero; parity is ignored on reading, ` +
        "so that stereo assertion is lost."
    });
  }
  for (const name of ["hhh", "HHH", "bbb", "rrr", "iii", "nnn", "eee"] as const) {
    const value = values[name] ?? 0;
    if (value === 0) continue;
    if (name === "hhh" || name === "HHH") warnings.push(obsoleteWarning(ATOM_BLOCK, record, name, value));
    else if (name === "bbb") warnings.push(notKeptWarning("atom", n, name, value));
    else warnings.push(reactionWarning(record, name, value));
  }
  const valence = values.valence ?? 0;
  let valenceCode = 0;
  if (valence >= 0 && valence <= 15) valenceCode = valence;
  else warnings.push(invalidValenceWarning(n, element, valence));
  const map = values.map ?? 0;
  if (map < 0) {
    const detail = `V2000 atom ${n} has an invalid atom-map number.`;
    return refuse(withField(readerIssue({ code: "clipboard.atom_map_invalid", prefix: "MOL paste refused: ", detail, desktop: detail, ...at }), "map"));
  }
  return {
    number: n,
    line: row.index + 1,
    element,
    x: values.x!,
    y: values.y!,
    z: values.z!,
    chargeCode,
    massDifference,
    valenceCode,
    map,
    parity
  };
}

type CheckedBond = { number: number; from: number; to: number; type: number; stereo: number };

const BOND_BLOCK = "V2000 bond block";

/** The refusal of a bond row's column fault, naming its line and field. */
function bondFaultIssue(lines: readonly string[], row: BondRow, fault: ColumnFault): ReaderIssue {
  const n = row.number;
  const at: Located = { line: row.index + 1, bond: n };
  const shared = layoutIssue(lines, row.index, fault, { bond: n });
  if (shared) return shared;
  switch (fault.field) {
    case "first atom":
    case "second atom":
      return withField(readerIssue({
        code: "clipboard.bond_references_invalid",
        prefix: "",
        detail: `V2000 bond ${n} has invalid atom references.`,
        ...at
      }), fault.field);
    case "type":
      return withField(readerIssue({
        code: "clipboard.bond_order_invalid",
        prefix: "MOL paste refused: ",
        detail: `V2000 bond ${n} has an invalid bond order "${fault.text}".`,
        ...at
      }), "type");
    default:
      return fieldInvalid(BOND_BLOCK, `bond ${n}`, fault.field, fault.text, "it must be an integer", at);
  }
}

function checkBond(
  lines: readonly string[],
  row: BondRow,
  atomCount: number,
  pairs: Map<string, number>,
  warnings: ClipboardTransferWarning[]
): CheckedBond | { issue: ReaderIssue } {
  const refuse = (issue: ReaderIssue) => ({ issue });
  if ("fault" in row.check) return refuse(bondFaultIssue(lines, row, row.check.fault));
  const { values, text } = row.check;
  const n = row.number;
  const at: Located = { line: row.index + 1, bond: n };
  const record = `bond ${n}`;
  const plain = (code: string, detail: string, name: string) => refuse(withField(readerIssue({ code, prefix: "", detail, ...at }), name));
  const from = values["first atom"]!;
  const to = values["second atom"]!;
  const ends = [["first atom", from], ["second atom", to]] as const;
  // Both endpoints' lower bounds before either upper bound: references, low, missing, self.
  for (const [name, end] of ends) {
    if (end < 1) return plain("clipboard.bond_endpoint_low", `V2000 bond ${n} refers to atom ${end}, but atom numbers start at 1.`, name);
  }
  for (const [name, end] of ends) {
    if (end > atomCount) {
      return plain("clipboard.bond_endpoint_missing", `V2000 bond ${n} refers to atom ${end}, but the molfile has ${atomCount} atoms.`, name);
    }
  }
  if (from === to) return plain("clipboard.bond_self", `V2000 bond ${n} joins atom ${from} to itself.`, "second atom");
  const pair = from < to ? `${from}-${to}` : `${to}-${from}`;
  const other = pairs.get(pair);
  if (other !== undefined) {
    return refuse(withField(readerIssue({
      code: "clipboard.bond_duplicate",
      prefix: "MOL paste refused: ",
      detail: `V2000 bond ${n} duplicates the endpoint pair of bond ${other}.`,
      ...at
    }), "second atom"));
  }
  pairs.set(pair, n);
  const type = values.type!;
  if (type < 0 || type > 9) {
    return refuse(withField(readerIssue({
      code: "clipboard.bond_order_invalid",
      prefix: "MOL paste refused: ",
      detail: `V2000 bond ${n} has an invalid bond order "${text.type}".`,
      ...at
    }), "type"));
  }
  if (type === 0) {
    warnings.push({ code: "clipboard.bond_order_unknown", message: `V2000 bond ${n} has bond order 0; read as an unknown-order bond.` });
  } else if (type >= 5 && type <= 8) {
    warnings.push({ code: "clipboard.query_bond_unknown", message: `V2000 bond ${n} uses query bond type ${type}; read as an unknown-order bond.` });
  } else if (type === 9) {
    warnings.push({
      code: "clipboard.v2000_coordination_bond",
      message: `V2000 bond ${n} uses coordination type 9; read as a dative (dashed) single bond.`
    });
  }
  const stereo = values.stereo ?? 0;
  const keptStereo = stereo === 0 || (type === 1 && (stereo === 1 || stereo === 6 || stereo === 4)) || (type === 2 && stereo === 3);
  if (!keptStereo) {
    return refuse(withField(readerIssue({
      code: "clipboard.bond_stereo_invalid",
      prefix: "MOL paste refused: ",
      detail: `V2000 bond ${n} has stereo ${stereo} with order ${type}; that combination cannot be kept.`,
      ...at
    }), "stereo"));
  }
  const xxx = values.xxx ?? 0;
  if (xxx !== 0) warnings.push(obsoleteWarning(BOND_BLOCK, record, "xxx", xxx));
  const topology = values.topology ?? 0;
  if (topology < 0 || topology > 2) return refuse(fieldInvalid(BOND_BLOCK, record, "topology", text.topology, "it must be 0, 1 or 2", at));
  if (topology !== 0) warnings.push(notKeptWarning("bond", n, "topology", topology));
  const center = values["reacting center"] ?? 0;
  if (center !== 0) warnings.push(notKeptWarning("bond", n, "reacting center", center));
  return { number: n, from, to, type, stereo };
}

// ---------------------------------------------------------------------------------------------
// Graph

type V2000GraphRows = {
  atoms: readonly CheckedAtom[];
  bonds: readonly CheckedBond[];
  /** Warnings of the rows, kept ahead of the graph's own. */
  warnings: readonly ClipboardTransferWarning[];
};

type V2000GraphParts = { graph: ParsedMolfileGraph; depthGraph?: ParsedMolfileGraph };

/**
 * The flat graph of checked rows (and, with depth, the graph with z), applying the property
 * block's values with the release reader's supersession: any charge or radical line supersedes
 * every atom-row charge code; an isotope replaces the mass difference. Stated hydrogens last.
 */
function v2000Graph(rows: V2000GraphRows, properties: V2000PropertyValues, depth: boolean): V2000GraphParts | { issue: ReaderIssue } {
  const warnings: ClipboardTransferWarning[] = [...rows.warnings];
  const valences = new Map<string, StatedValence>();
  const atoms = rows.atoms.map((row): ParsedClipboardAtom => {
    if (row.valenceCode !== 0) {
      valences.set(atomId(row.number), { atomNumber: row.number, valence: row.valenceCode === 15 ? 0 : row.valenceCode });
    }
    return { id: atomId(row.number), element: row.element, x: row.x, y: row.y, formalCharge: 0 };
  });
  const bonds = rows.bonds.map((row): ParsedClipboardBond => {
    const bondStyle = row.type === 9 ? "dashed" : row.stereo === 4
      ? (row.type === 1 ? "wavy" : undefined) : bondStyleFromV2000Stereo(row.stereo);
    return {
      id: bondId(row.number),
      fromAtomId: atomId(row.from),
      toAtomId: atomId(row.to),
      order: bondOrderFromMolfile(row.type),
      ...(row.type === 2 && row.stereo === 3 ? { stereo: "either" as const } : {}),
      ...(bondStyle ? { bondStyle } : {})
    };
  });
  const superseding = [properties.chargeLines ? "M  CHG" : "", properties.radicalLines ? "M  RAD" : ""].filter(Boolean);
  const supersededBy = superseding.length === 0 ? ""
    : superseding.length === 1 ? `an ${superseding[0]} line supersedes`
    : `${superseding[0]} and ${superseding[1]} lines supersede`;
  for (const [index, atom] of atoms.entries()) {
    const row = rows.atoms[index]!;
    const i = row.number;
    const blockCharge = chargeFromV2000AtomCode(row.chargeCode);
    atom.formalCharge = superseding.length > 0 ? (properties.charges.get(i) ?? 0) : blockCharge;
    if (superseding.length > 0 && blockCharge !== 0 && atom.formalCharge !== blockCharge) {
      warnings.push({
        code: "clipboard.charge_code_superseded",
        message: `Atom ${i} (${atom.element}) has atom-block charge code ${row.chargeCode} ` +
          `(${blockCharge > 0 ? "+" : ""}${blockCharge}), but ${supersededBy} the atom block's charge codes ` +
          `(as RDKit reads it), so it was read as charge ${atom.formalCharge > 0 ? "+" : ""}${atom.formalCharge}.`
      });
    }
    let mass = properties.isotopes.get(i);
    const fromRow = mass === undefined && !properties.isotopeLines;
    if (properties.isotopeLines && row.massDifference !== 0) {
      // Any M  ISO line supersedes every atom-row mass difference, as M  CHG does charge codes. A
      // row value discarded unread (no M  ISO mass for this atom) warns even where the element has
      // no MDL default mass to turn it into a mass.
      const reference = mdlDefaultMass[atom.element];
      const rowMass = reference === undefined ? undefined : reference + row.massDifference;
      if (mass === undefined || mass !== rowMass) {
        warnings.push({
          code: "clipboard.mass_difference_superseded",
          message: `Atom ${i} (${atom.element}) has atom-block mass difference ${row.massDifference}, but an M  ISO line supersedes ` +
            `the atom block's mass differences (as the CTfile format states), so it was read ${mass === undefined ? "with no isotope" : `as mass ${mass}`}.`
        });
      }
    }
    if (fromRow && row.massDifference !== 0) {
      const reference = mdlDefaultMass[atom.element];
      if (reference === undefined) {
        warnings.push({
          code: "clipboard.isotope_default_mass_unknown",
          message: `Atom ${i} (${atom.element}) has mass difference ${row.massDifference}; its MDL default mass is unknown.`
        });
      } else {
        mass = reference + row.massDifference;
      }
    }
    if (mass !== undefined) {
      let normalized: ParsedClipboardAtom;
      try {
        normalized = normalizeAtomIsotope({ ...atom, isotope: mass });
      } catch (error) {
        // D and T fix their mass: any other is a label inconsistent with its isotope, never read.
        const issue = readerIssue({
          code: atom.element === "D" || atom.element === "T" ? "clipboard.isotope_inconsistent" : "clipboard.isotope_invalid",
          prefix: "",
          detail: `V2000 atom ${i} on line ${row.line}: ${(error as Error).message}`,
          line: row.line,
          atom: i
        });
        return { issue: fromRow ? withField(issue, "mass difference") : issue };
      }
      Object.assign(atom, normalized);
      if (normalized.isotope === undefined) delete atom.isotope;
    }
    const blockRadical = row.chargeCode === 4 ? 2 : undefined;
    const lineRadical = properties.radicals.get(i);
    const superseded = superseding.length > 0;
    if (lineRadical === undefined && blockRadical !== undefined && superseded) {
      warnings.push({
        code: "clipboard.radical_code_superseded",
        message: `Atom ${i} (${atom.element}) has atom-block charge code 4 (radical), but ${supersededBy} ` +
          "the atom block's charge and radical codes (as RDKit reads it), so it was read as an ordinary atom."
      });
    }
    applyRadicalCode(atom, i, lineRadical ?? (superseded ? 0 : blockRadical ?? 0), warnings);
  }
  readStatedHydrogens(atoms, bonds, valences, "V2000", warnings);
  const graph: ParsedMolfileGraph = { format: "molfile-v2000", atoms, bonds, warnings };
  if (!depth) return { graph };
  const depthAtoms = atoms.map((atom, index) => ({ ...atom, z: rows.atoms[index]!.z }));
  return {
    graph,
    depthGraph: { format: "molfile-v2000", atoms: depthAtoms, bonds: bonds.map((bond) => ({ ...bond })), warnings: [...warnings] }
  };
}

// ---------------------------------------------------------------------------------------------
// Table

type CheckedRows = { atoms: CheckedAtom[]; bonds: CheckedBond[]; allZero: boolean };

/** Every column of the read atom rows, then the bond rows; the first refusal, else the checked rows. */
function checkRows(
  lines: readonly string[],
  rows: TableRows,
  depth: boolean,
  warnings: ClipboardTransferWarning[]
): CheckedRows | { issue: ReaderIssue } {
  const allZero = rows.atoms.every((atom) => {
    const reading = readingOf(atom.check);
    return reading !== undefined && reading.values.x === 0 && reading.values.y === 0 && reading.values.z === 0;
  });
  const atoms: CheckedAtom[] = [];
  for (const row of rows.atoms) {
    const checked = checkAtom(lines, row, depth, allZero, warnings);
    if ("issue" in checked) return checked;
    atoms.push(checked);
  }
  const bonds: CheckedBond[] = [];
  const pairs = new Map<string, number>();
  for (const row of rows.bonds) {
    const checked = checkBond(lines, row, atoms.length, pairs, warnings);
    if ("issue" in checked) return checked;
    bonds.push(checked);
  }
  return { atoms, bonds, allZero };
}

function refuse(issue: ReaderIssue): OutsideReadResult {
  return { kind: "refusal", issue };
}

/** `M  END` from column 1, followed by nothing but plain spaces. */
const EXACT_TERMINATOR = /^M {2}END *$/;

/**
 * The refusal of a terminator the scan took as exact (it trims to `M  END`) that is not written
 * `M  END` from column 1 with only trailing spaces: indented, or wrapped in tabs or NBSP.
 */
function inexactTerminatorIssue(lines: readonly string[], end: number): ReaderIssue | undefined {
  const raw = lines[end];
  if (raw === undefined || EXACT_TERMINATOR.test(raw)) return undefined;
  const n = end + 1;
  // The first character out of place: before `M  END`, else after it and not a space.
  let at = raw.startsWith("M  END") ? 6 : 0;
  while (at > 0 && at < raw.length && raw.charCodeAt(at) === 0x20) at += 1;
  return readerIssue({
    code: "clipboard.v2000_end_invalid",
    prefix: "MOL paste refused: ",
    detail: `line ${n} ("${quoteLine(raw)}") is not the M  END terminator: it has ${characterName(raw[at] ?? "")} at column ${at + 1}, ` +
      'but it must be written "M  END" from column 1, followed by nothing but spaces; the connection table is not read past it.',
    line: n
  });
}

/** The width of an Stext coordinate line: x in columns 1-10, y in 11-20, as fixed decimals. */
const STEXT_COORDINATES_WIDTH = 20;

/**
 * The refusal of an Stext entry's first line that is not exactly its x and y: a row standing there
 * is refused as the undeclared row it is (as without Stext), anything else naming its line and field.
 */
function stextCoordinateIssue(
  lines: readonly string[],
  counts: { index: number; atoms: number; bonds: number; fields: ColumnReading<CountsFieldName> },
  index: number,
  entry: number
): ReaderIssue | undefined {
  const raw = lines[index] ?? "";
  const check = validateColumns(ATOM_LAYOUT, raw, 2);
  const length = raw.replace(/ +$/, "").length;
  if (!("fault" in check) && length <= STEXT_COORDINATES_WIDTH) return undefined;
  const kind = undeclaredKind(lines, index, counts.atoms);
  if (kind !== undefined) return undeclaredIssue(lines, counts.index, counts.atoms, counts.bonds, kind, index);
  if (isOddWhitespaceLine(raw)) return whitespaceLineIssue(lines, index);
  let fault: ColumnFault;
  if ("fault" in check) {
    fault = check.fault;
  } else {
    let start = STEXT_COORDINATES_WIDTH;
    while (start < length && raw.charCodeAt(start) === 0x20) start += 1;
    fault = {
      kind: "extra",
      field: `after column ${STEXT_COORDINATES_WIDTH}`,
      columns: [start + 1, length],
      text: raw.slice(start, length)
    };
  }
  const n = index + 1;
  const entries = counts.fields.values.sss ?? 0;
  return withField(readerIssue({
    code: "clipboard.v2000_stext_coordinates_invalid",
    prefix: "MOL paste refused: ",
    detail: `line ${n} ("${quoteLine(raw)}") is not the coordinate line of Stext entry ${entry} of ${entries}: ` +
      `it is out of place at ${faultPlace(fault)}${fault.reason ? ` (${fault.reason})` : ""}; ` +
      "an Stext entry's first line holds only x and y, as fixed decimals in columns 1-10 and 11-20.",
    line: n
  }), fault.field);
}

/**
 * The refusal of a nonzero sss whose Stext entries (two lines each, a coordinate line then text,
 * after the bond rows) do not fit in the `room` lines before the terminator; undefined when they fit.
 */
export function stextCountIssue(countsIndex: number, entries: number, room: number): ReaderIssue | undefined {
  if (entries * 2 <= room) return undefined;
  return withField(readerIssue({
    code: "clipboard.count_entries",
    prefix: "",
    detail: `V2000 header: counts line field sss declares ${countNoun(entries, "Stext entry", "Stext entries")} ` +
      `(${countNoun(entries * 2, "line", "lines")}, two per entry) ` +
      `but only ${room} ${room === 1 ? "line remains" : "lines remain"} before M  END; the counts must agree.`,
    line: countsIndex + 1
  }), "sss");
}

/**
 * The text lines of a V2000 property block whose records start at `from`: the line after each
 * `A  ` or `G  ` record, which the property reader reads as data whatever it says (a line that is
 * itself such a text line owns none).
 */
export function v2000PropertyTextLines(lines: readonly string[], from: number, end = lines.length): Set<number> {
  const text = new Set<number>();
  for (let index = from; index < end; index += 1) {
    if (!/^[AG] {2}/.test(lines[index] ?? "")) continue;
    if (index + 1 < end) text.add(index + 1);
    index += 1;
  }
  return text;
}

/** A located table's scan; `textEnd` when its terminator is an `A  ` or `G  ` record's text line after all. */
type TextScan = { scan: CtabScan; textEnd?: true };

/**
 * The scan from the counts line to the terminator. An Stext entry's second line (an odd offset into
 * the `stext` declared Stext lines after the rows, which end at `rowsEnd`), and the text line of an
 * `A  ` or `G  ` record after them, is text whatever it says: a terminator standing there does not
 * end the table, and the scan resumes after it. With no terminator after it, the table ends there
 * after all: the Stext count is refused, or the record without its text line.
 */
function scanPastText(lines: readonly string[], countsIndex: number, rowsEnd: number, stext: number): TextScan | { issue: ReaderIssue } {
  const propertyFrom = rowsEnd + stext;
  const propertyText = v2000PropertyTextLines(lines, propertyFrom);
  const isText = (end: number) => end >= rowsEnd &&
    (end < propertyFrom ? (end - rowsEnd) % 2 === 1 : propertyText.has(end));
  let scanned = scanCtab(lines, countsIndex + 1, { joinV3000: false });
  if ("issue" in scanned) return scanned;
  while (scanned.terminator !== "missing" && isText(scanned.end)) {
    const resumed = scanCtab(lines, scanned.end + 1, { joinV3000: false });
    if ("issue" in resumed) return resumed;
    if (resumed.terminator === "missing") break;
    scanned = resumed;
  }
  const textEnd = scanned.terminator !== "missing" && scanned.end >= propertyFrom && propertyText.has(scanned.end);
  return { scan: scanned, ...(textEnd ? { textEnd: true as const } : {}) };
}

/**
 * A located table's scan to its terminator, past Stext and A and G text lines; where its rows end;
 * where its property block starts; and `textEnd` when the terminator is an A or G record's text
 * line with no terminator after it.
 */
export type OutsideV2000Scan = { scan: CtabScan; rowsEnd: number; propertyStart?: number; textEnd?: true };

/**
 * The scan readV2000Table reads a located table by, for framing alone: the terminator an Stext,
 * A or G text line that says `M  END` does not stand for, and the end of the declared rows; or the
 * table reader's framing refusal of what follows the rows (frameV2000Tail), the terminator's too.
 */
export function scanOutsideV2000Ctab(
  lines: readonly string[],
  counts: Exclude<OutsideV2000Counts, { issue: ReaderIssue }>
): OutsideV2000Scan | { issue: ReaderIssue } {
  const rows = readRows(lines, counts, stopAfter(lines, counts.index));
  const tail = frameV2000Tail(lines, counts, rows.end);
  if ("issue" in tail) return { issue: tail.issue };
  return {
    scan: tail.scan,
    rowsEnd: rows.end,
    ...(tail.propertyStart !== undefined ? { propertyStart: tail.propertyStart } : {}),
    ...(tail.textEnd ? { textEnd: true as const } : {})
  };
}

/** The refusal of a table tagged in its version columns before the first table's terminator, naming its line. */
function multipleCtabsIssue(index: number): ReaderIssue {
  return readerIssue({
    code: "clipboard.multiple_ctabs",
    prefix: "",
    detail: "The MOL block contains multiple connection tables before its terminator.",
    line: index + 1
  });
}

/**
 * A second table in the property block `[from, end)`, as the property reader refuses one: a
 * record line (not an `M  `, `A  `, `V  `, `G  ` or `S  SKP` record, nor an A or G record's text
 * line) tagged V2000 or V3000 in its version columns. Undefined when there is none.
 */
export function v2000PropertyTableIssue(lines: readonly string[], from: number, end: number): ReaderIssue | undefined {
  const text = v2000PropertyTextLines(lines, from, end);
  for (let index = from; index < end; index += 1) {
    const raw = lines[index] ?? "";
    if (text.has(index) || raw.startsWith("M  ") || isV2000PropertyLine(raw)) continue;
    if (versionColumns(raw) !== undefined) return multipleCtabsIssue(index);
  }
  return undefined;
}

/** The framing of what follows a located table's declared rows: its scan, where a property block starts, a line deferred as unknown. */
export type OutsideV2000Tail = { scan: CtabScan; propertyStart?: number; unknownIssue?: ReaderIssue; textEnd?: true };

/**
 * The framing checks of what follows a located table's declared rows (which end at `rowsEnd`), in
 * the table reader's order: the scan past Stext text lines; each Stext entry's coordinate line,
 * when the declared entries fit; the first nonblank line after them (a second table, an
 * undeclared row, a V3000 table, else a property line or a line refused only after the
 * terminator, as `unknownIssue`); then the terminator, which must be exact. `secondTable` marks
 * the refusal the table reader gives only once the first table's rows are checked.
 */
export function frameV2000Tail(
  lines: readonly string[],
  counts: Exclude<OutsideV2000Counts, { issue: ReaderIssue }>,
  rowsEnd: number
): OutsideV2000Tail | { issue: ReaderIssue; secondTable?: true } {
  // What follows the declared rows: the Stext lines a nonzero sss declares (opaque, read by the
  // property reader), then a property block, else nothing but blank lines.
  const entries = counts.fields.values.sss ?? 0;
  const stext = entries * 2;
  const scanned = scanPastText(lines, counts.index, rowsEnd, stext);
  if ("issue" in scanned) return scanned;
  const { scan } = scanned;
  // Each entry's coordinate line, when the declared lines fit (checkCountsFields refuses them otherwise).
  if (entries > 0 && rowsEnd + stext <= scan.end) {
    for (let entry = 0; entry < entries; entry += 1) {
      const issue = stextCoordinateIssue(lines, counts, rowsEnd + entry * 2, entry + 1);
      if (issue) return { issue };
    }
  }
  let propertyStart: number | undefined;
  let unknownIssue: ReaderIssue | undefined;
  let first = Math.min(rowsEnd + stext, scan.end);
  while (first < scan.end && isBlank(lines[first])) first += 1;
  if (first < scan.end) {
    const raw = lines[first] ?? "";
    if (startsSecondTable(lines, first)) {
      const n = first + 1;
      return {
        issue: readerIssue({
          code: "clipboard.second_ctab",
          prefix: "MOL paste refused: ",
          detail: `line ${n} ("${quoteLine(raw)}") starts a second connection table before the first one's M  END.`,
          line: n
        }),
        secondTable: true
      };
    }
    const kind = isAtomShaped(raw) ? "atom" : isBondShaped(raw) ? "bond" : undefined;
    if (kind !== undefined) return { issue: undeclaredIssue(lines, counts.index, counts.atoms, counts.bonds, kind, first) };
    if (isV2000PropertyLine(raw)) {
      propertyStart = first;
    } else {
      const v3000 = lines.slice(first, scan.end).findIndex(isV3000TableLine);
      if (v3000 !== -1) return { issue: multipleCtabsIssue(first + v3000) };
      unknownIssue = isOddWhitespaceLine(raw) ? whitespaceLineIssue(lines, first) : recordUnknown(lines, first);
    }
  }
  const terminatorIssue = terminatorRefusal(lines, scan) ?? inexactTerminatorIssue(lines, scan.end);
  if (terminatorIssue) return { issue: terminatorIssue };
  return {
    scan,
    ...(propertyStart !== undefined ? { propertyStart } : {}),
    ...(unknownIssue !== undefined ? { unknownIssue } : {}),
    ...(scanned.textEnd ? { textEnd: true as const } : {})
  };
}

function isV3000TableLine(raw: string): boolean {
  return (isV3000RecordLine(raw) && raw.trim() === "M  V30 BEGIN CTAB") || versionColumns(raw) === "V3000";
}

/**
 * Reads the V2000 connection table of a record's lines: the counts line, atom and bond rows up to
 * the terminator, every column of each, then the property block through `readProperties`.
 * Refusals come in record order: the counts line, what follows the declared rows, the terminator,
 * the counts, the counts line's fields, the rows, and only then the property block.
 */
export function readV2000Table(lines: readonly string[], { hasDepth, readProperties, located }: V2000TableOptions): OutsideReadResult {
  const counts = located ? located.counts : locateOutsideV2000Counts(lines);
  if (!counts) return refuse(countsAbsentIssue(lines));
  if ("issue" in counts) return refuse(counts.issue);

  // Rows, depth and frame first, so every later refusal carries the frame.
  const stop = stopAfter(lines, counts.index);
  const rows = readRows(lines, counts, stop);
  const atomReadings = rows.atoms.map((atom) => readingOf(atom.check));
  const bondReadings = rows.bonds.map((bond) => readingOf(bond.check));
  // A blank depth states no z: it takes no part in the depth rule.
  const depthOf = (index: number) => (rows.atoms[index]!.blankDepth ? undefined : atomReadings[index]?.values.z);
  const depth = hasDepth(atomReadings.map((_reading, index) => { const z = depthOf(index); return z === undefined ? {} : { z }; }));
  const frame: FrameFacts = emptyFrameFacts();
  frame.header = counts.header;
  frame.z = atomReadings.map((_reading, index) => depthOf(index));
  frame.maps = atomReadings.some((reading) => (reading?.values.map ?? 0) !== 0);
  const bondType = (reading: ColumnReading<BondFieldName> | undefined) => reading?.values.type;
  frame.queries = atomReadings.some((reading) => reading?.text.symbol === "A") ||
    bondReadings.some((reading) => { const type = bondType(reading); return type !== undefined && type >= 5 && type <= 8; });
  frame.unknownOrder = bondReadings.some((reading) => bondType(reading) === 0);
  const framed = (issue: ReaderIssue): OutsideReadResult => refuse({ ...issue, frame: { ...frame } });

  // What follows the declared rows, and the terminator: the framing readOutsideCtab shares.
  const entries = counts.fields.values.sss ?? 0;
  const stext = entries * 2;
  const tail = frameV2000Tail(lines, counts, rows.end);
  if ("issue" in tail) {
    // The first table's declared rows are checked first: a malformed row is named before the
    // second table is.
    if (tail.secondTable) {
      const firstTable = checkRows(lines, rows, depth, []);
      if ("issue" in firstTable) return framed(firstTable.issue);
    }
    return framed(tail.issue);
  }
  const { scan, propertyStart, unknownIssue } = tail;
  if (unknownIssue !== undefined) return framed(unknownIssue);

  if (rows.atoms.length !== counts.atoms || rows.bonds.length !== counts.bonds) {
    const declared = `${countNoun(counts.atoms, "atom", "atoms")} and ${countNoun(counts.bonds, "bond", "bonds")}`;
    const produced = `${countNoun(rows.atoms.length, "atom", "atoms")} and ${countNoun(rows.bonds.length, "bond", "bonds")}`;
    return framed(withField(readerIssue({
      code: "clipboard.count_mismatch",
      prefix: "",
      detail: `The V2000 counts line declares ${declared}, but ${depth ? "the connection table contains" : "the paste produced"} ${produced}.`,
      line: counts.index + 1
    }), rows.atoms.length !== counts.atoms ? "aaa" : "bbb"));
  }

  const warnings: ClipboardTransferWarning[] = [];
  const countsIssue = checkCountsFields(
    counts.index,
    counts.fields,
    lines.slice(rows.end, scan.end).some((raw) => !isBlank(raw)),
    scan.end - rows.end,
    warnings
  );
  if (countsIssue) return framed(countsIssue);

  const checkedRows = checkRows(lines, rows, depth, warnings);
  if ("issue" in checkedRows) return framed(checkedRows.issue);
  const { atoms, bonds, allZero } = checkedRows;

  let properties = emptyV2000PropertyValues();
  const propertyWarnings: ClipboardTransferWarning[] = [];
  if (propertyStart !== undefined || stext > 0) {
    const block = stext > 0
      ? { start: rows.end, end: scan.end, atoms: atoms.length, bonds: bonds.length, stext }
      : { start: propertyStart!, end: scan.end, atoms: atoms.length, bonds: bonds.length };
    const reading = readProperties(lines, block);
    // The property reader's frame facts (its S-group types, a query atom list) join the table's,
    // on its refusal too.
    if ("issue" in reading) return refuse({ ...reading.issue, frame: mergeFrame(frame, reading.frame) });
    properties = reading.values;
    propertyWarnings.push(...reading.warnings);
    Object.assign(frame, mergeFrame(frame, reading.frame));
  }

  // Parity is never read as stereo, and on placed atoms its loss is warned by name: next to a
  // wedge or hash starting at the atom (which carries the drawn stereo, never compared with the
  // parity) and without one.
  if (!allZero) {
    for (const atom of atoms) {
      if (atom.parity === 0) continue;
      if (bonds.some((bond) => bond.from === atom.number && (bond.stereo === 1 || bond.stereo === 6))) {
        warnings.push({
          code: "clipboard.atom_parity_ignored",
          message: `V2000 atom ${atom.number} has stereo parity ${atom.parity} and a wedge or hash bond starts at it; ` +
            "parity is ignored on reading, so only the drawn wedge or hash is kept."
        });
        continue;
      }
      warnings.push({
        code: "clipboard.atom_parity_ignored",
        message: `V2000 atom ${atom.number} has stereo parity ${atom.parity} and no wedge or hash bond starts at it; ` +
          "parity is ignored on reading, so that stereo assertion is lost."
      });
    }
  }
  if ((counts.fields.values.ccc ?? 0) === 0 && bonds.some((bond) => bond.stereo === 1 || bond.stereo === 6)) {
    warnings.push({
      code: "clipboard.chiral_flag_relative",
      message: "Chiral flag 0 marks this molfile's stereo as relative (racemic); its wedges and hashes are shown as drawn."
    });
  }
  if (atoms.length === 0) {
    return framed(withField(readerIssue({
      code: "clipboard.molfile_insert_empty",
      prefix: "",
      detail: "Cannot paste MOL payload: no atoms were found.",
      line: counts.index + 1
    }), "aaa"));
  }

  const parts = v2000Graph({ atoms, bonds, warnings: [...warnings, ...propertyWarnings] }, properties, depth);
  if ("issue" in parts) return framed(parts.issue);
  // Only once the first table is read: what follows its terminator (a second table, SD data).
  // The terminator is exact here: terminatorRefusal refused any other.
  const after = checkAfterTerminator(lines, scan.end);
  if ("issue" in after) return framed(after.issue);
  if (after.dataLine !== undefined) return framed(outsideReaderIncomplete("SD records"));
  const ctab: OutsideCtab = {
    begin: counts.index,
    end: scan.end,
    records: [...rows.atoms, ...rows.bonds].map((row) => ({ line: row.index + 1, text: row.raw }))
  };
  return {
    kind: "mol",
    record: buildOutsideMolRecord({
      format: "molfile-v2000",
      text: lines.join("\n"),
      graph: parts.graph,
      depth,
      ...(parts.depthGraph ? { depthGraph: parts.depthGraph } : {}),
      atomMaps: atoms.filter((atom) => atom.map !== 0).map((atom) => atom.map),
      metadata: { rGroups: properties.rGroups, aliases: properties.aliases },
      frame,
      ctab
    })
  };
}
