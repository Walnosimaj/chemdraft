// The V2000 fixed-column layouts and the one validator every V2000 counts line, atom row and bond
// row goes through. Each layout is written straight from the CTfile V2000 column table:
//
//   counts line  aaabbblllfffcccsssxxxrrrpppiiimmmvvvvvv
//   atom line    xxxxx.xxxxyyyyy.yyyyzzzzz.zzzz aaaddcccssshhhbbbvvvHHHrrriiimmmnnneee
//   bond line    111222tttsssxxxrrrccc
//
// The validator checks every character of a line against its layout: inside a field only plain
// ASCII spaces and that field's characters, each field where its kind puts it, spaces between
// fields, and nothing after the last column but trailing spaces. Where whitespace-separated
// tokens end is never consulted. Pure functions: no module state.
import type { ReaderIssue } from "./result";

export type FieldKind =
  /** Right-justified integer: spaces, then an optional minus and digits ending at the last column, with no leading zero. */
  | "integer"
  /** Right-justified fixed-decimal number: its decimal point stands at a fixed column. */
  | "decimal"
  /** Left-justified symbol: it starts at the first column, then only spaces. */
  | "symbol";

export type ColumnField<N extends string = string> = {
  /** The field's name, as refusals give it. */
  name: N;
  /** 0-based index of its first column. */
  start: number;
  /** 0-based index past its last column. */
  end: number;
  kind: FieldKind;
  /** A required field may not be blank, nor cut off by the end of the line. */
  required: boolean;
  /** Digits after the decimal point of a decimal field: the point stands at `end - decimals - 1`. */
  decimals?: number;
};

export type ColumnLayout<N extends string = string> = {
  fields: readonly ColumnField<N>[];
  /** The index past the last defined column: only trailing spaces may follow it. */
  width: number;
};

/** A field over the 1-based columns first..last, as the CTfile table numbers them. */
function field<N extends string>(name: N, first: number, last: number, kind: FieldKind, required: boolean, decimals?: number): ColumnField<N> {
  return { name, start: first - 1, end: last, kind, required, ...(decimals === undefined ? {} : { decimals }) };
}

const integer = <N extends string>(name: N, first: number, last: number, required = false) => field(name, first, last, "integer", required);
const decimal = <N extends string>(name: N, first: number, last: number) => field(name, first, last, "decimal", true, 4);
const symbol = <N extends string>(name: N, first: number, last: number, required: boolean) => field(name, first, last, "symbol", required);

function layout<N extends string>(fields: ColumnField<N>[]): ColumnLayout<N> {
  return { fields, width: fields[fields.length - 1]!.end };
}

export type CountsFieldName = "aaa" | "bbb" | "lll" | "fff" | "ccc" | "sss" | "xxx" | "rrr" | "ppp" | "iii" | "mmm" | "version";

/** aaabbblllfffcccsssxxxrrrpppiiimmmvvvvvv; vvvvvv is " V2000": column 34 is a space, the tag columns 35-39. */
export const COUNTS_LAYOUT: ColumnLayout<CountsFieldName> = layout<CountsFieldName>([
  integer("aaa", 1, 3, true),
  integer("bbb", 4, 6, true),
  integer("lll", 7, 9),
  integer("fff", 10, 12),
  integer("ccc", 13, 15),
  integer("sss", 16, 18),
  integer("xxx", 19, 21),
  integer("rrr", 22, 24),
  integer("ppp", 25, 27),
  integer("iii", 28, 30),
  integer("mmm", 31, 33),
  symbol("version", 35, 39, false)
]);

export type AtomFieldName =
  | "x" | "y" | "z" | "symbol" | "mass difference" | "charge" | "parity" | "hhh" | "bbb" | "valence"
  | "HHH" | "rrr" | "iii" | "map" | "nnn" | "eee";

/** xxxxx.xxxxyyyyy.yyyyzzzzz.zzzz aaaddcccssshhhbbbvvvHHHrrriiimmmnnneee; column 31 is a space. */
export const ATOM_LAYOUT: ColumnLayout<AtomFieldName> = layout<AtomFieldName>([
  decimal("x", 1, 10),
  decimal("y", 11, 20),
  decimal("z", 21, 30),
  symbol("symbol", 32, 34, true),
  integer("mass difference", 35, 36),
  integer("charge", 37, 39),
  integer("parity", 40, 42),
  integer("hhh", 43, 45),
  integer("bbb", 46, 48),
  integer("valence", 49, 51),
  integer("HHH", 52, 54),
  integer("rrr", 55, 57),
  integer("iii", 58, 60),
  integer("map", 61, 63),
  integer("nnn", 64, 66),
  integer("eee", 67, 69)
]);

export type BondFieldName = "first atom" | "second atom" | "type" | "stereo" | "xxx" | "topology" | "reacting center";

/** 111222tttsssxxxrrrccc. */
export const BOND_LAYOUT: ColumnLayout<BondFieldName> = layout<BondFieldName>([
  integer("first atom", 1, 3, true),
  integer("second atom", 4, 6, true),
  integer("type", 7, 9, true),
  integer("stereo", 10, 12),
  integer("xxx", 13, 15),
  integer("topology", 16, 18),
  integer("reacting center", 19, 21)
]);

export type ColumnReading<N extends string> = {
  /** Each integer or decimal field's value: undefined when blank, and for symbol fields. */
  values: Record<N, number | undefined>;
  /** Each field's text without its padding spaces: "" when blank. */
  text: Record<N, string>;
};

export type ColumnFaultKind =
  /** A character other than a plain ASCII space or printable character: a tab, a nonbreaking space. */
  | "character"
  /** A value not where its field's kind puts it, or text in a column between fields. */
  | "alignment"
  /** A required field blank or cut off by the end of the line. */
  | "blank"
  /** Text where the field's kind puts it, but no value of that kind: `x` in an integer field. */
  | "value"
  /** Text after the last defined column. */
  | "extra";

export type ColumnFault = {
  kind: ColumnFaultKind;
  /** The field's name; `column N` for a column between fields; `after column N` past the last one. */
  field: string;
  /**
   * The 1-based first and last columns of the field or columns at fault; past the last column, from
   * the first character that is not a space to the end of the line.
   */
  columns: readonly [number, number];
  /** Why the text is refused, when the kind alone does not say: a leading zero, a leading point. */
  reason?: string;
  /** The field's text without its padding, as refusals quote it. */
  text: string;
  /** A blank required field the line ends before. */
  absent?: boolean;
  /** The text of each field read before the fault, by name. */
  before?: Readonly<Record<string, string>>;
};

export type ColumnCheck<N extends string> = ColumnReading<N> | { fault: ColumnFault };

const SPACE = 0x20;

/** A plain ASCII space or printable character; a tab, a nonbreaking space or any other character is not. */
function isPlain(code: number): boolean {
  return code >= 0x20 && code <= 0x7e;
}

/** The line's length without trailing ASCII spaces (only spaces: a trailing tab stays and is refused). */
function lengthWithoutTrailingSpaces(raw: string): number {
  let end = raw.length;
  while (end > 0 && raw.charCodeAt(end - 1) === SPACE) end -= 1;
  return end;
}

const INTEGER_TEXT = /^-?\d+$/;
const LEADING_ZERO = /^-?0\d/;
const NUMERIC_TEXT = /^-?[\d.]+$/;
const DECIMAL_TEXT = /^-?(?:0|[1-9]\d*)\.(\d+)$/;
const LEADING_POINT = /^-?\./;

/** Why a fixed-decimal text is refused, when it is a leading zero or a leading point. */
function decimalReason(body: string): string | undefined {
  if (LEADING_ZERO.test(body)) {
    const plain = body.replace(/^(-?)0+(?=\d)/, "$1");
    return `"${body}" has a leading zero, which the reader refuses because the digit can belong to a shifted ` +
      `neighbouring field; the number is written "${plain}"`;
  }
  if (LEADING_POINT.test(body)) {
    const plain = body.replace(LEADING_POINT, (point) => `${point.slice(0, -1)}0.`);
    return `"${body}" has no digit before its decimal point, which the reader refuses; the number is written "${plain}"`;
  }
  return undefined;
}

type FieldResult = { value: number | undefined; text: string } | { fault: ColumnFault };

function readField<N extends string>(spec: ColumnField<N>, raw: string, length: number): FieldResult {
  const width = spec.end - spec.start;
  const slice = raw.slice(spec.start, Math.min(spec.end, length));
  const columns = [spec.start + 1, spec.end] as const;
  const fault = (kind: ColumnFaultKind, absent = false, reason?: string): FieldResult => ({
    fault: { kind, field: spec.name, columns, text: slice.trim(), ...(absent ? { absent: true } : {}), ...(reason ? { reason } : {}) }
  });
  for (let index = 0; index < slice.length; index += 1) {
    if (!isPlain(slice.charCodeAt(index))) return fault("character");
  }
  let first = 0;
  while (first < slice.length && slice.charCodeAt(first) === SPACE) first += 1;
  if (first === slice.length) {
    if (spec.required) return fault("blank", spec.start >= length);
    return { value: undefined, text: "" };
  }
  if (spec.kind === "symbol") {
    // Left-justified: the symbol starts at the first column and runs without a space.
    if (first !== 0) return fault("alignment");
    const text = slice.slice(0, lengthWithoutTrailingSpaces(slice));
    return text.includes(" ") ? fault("alignment") : { value: undefined, text };
  }
  // Right-justified: the value ends at the field's last column, with no space inside it.
  const body = slice.slice(first);
  if (slice.length < width || body.includes(" ")) return fault("alignment");
  if (spec.kind === "integer") {
    if (!INTEGER_TEXT.test(body) || body === "-0") return fault("value");
    // A leading zero is the end of a longer number: digits of the field before stand in this one.
    if (LEADING_ZERO.test(body)) return fault("alignment");
    return { value: Number(body), text: body };
  }
  if (!NUMERIC_TEXT.test(body)) return fault("value");
  const decimal = DECIMAL_TEXT.exec(body);
  // The decimal point at its column, with no leading zero: anything else is a shifted number.
  if (!decimal || decimal[1]!.length !== spec.decimals) return fault("alignment", false, decimalReason(body));
  return { value: Number(body), text: body };
}

/**
 * Checks every character of a record line against a layout: the first `through` fields (all by
 * default; with fewer, the rest of the line is not looked at). The first fault from the left, else
 * every field's value and text. A line may stop before its full width only where the missing
 * columns are optional fields; trailing spaces are trimmed first.
 */
export function validateColumns<N extends string>(layout: ColumnLayout<N>, raw: string, through = layout.fields.length): ColumnCheck<N> {
  const length = lengthWithoutTrailingSpaces(raw);
  const values = {} as Record<N, number | undefined>;
  const text = {} as Record<N, string>;
  let column = 0;
  for (const spec of layout.fields.slice(0, through)) {
    // The columns between fields hold spaces.
    for (; column < spec.start && column < length; column += 1) {
      const code = raw.charCodeAt(column);
      if (code === SPACE) continue;
      const n = column + 1;
      const kind = isPlain(code) ? "alignment" : "character";
      return { fault: { kind, field: `column ${n}`, columns: [n, n], text: raw[column]!, before: { ...text } } };
    }
    const result = readField(spec, raw, length);
    if ("fault" in result) return { fault: { ...result.fault, before: { ...text } } };
    values[spec.name] = result.value;
    text[spec.name] = result.text;
    column = spec.end;
  }
  if (through >= layout.fields.length && length > layout.width) {
    const after = `after column ${layout.width}`;
    const rest = raw.slice(layout.width, length);
    let start = 0;
    while (start < rest.length && rest.charCodeAt(start) === SPACE) start += 1;
    const columns = [layout.width + start + 1, length] as const;
    for (let index = 0; index < rest.length; index += 1) {
      if (!isPlain(rest.charCodeAt(index))) return { fault: { kind: "character", field: after, columns, text: rest.trim() } };
    }
    return { fault: { kind: "extra", field: after, columns, text: rest.trim() } };
  }
  return { values, text };
}

/**
 * Where a fault stands, as refusals name it: `field "symbol" (columns 32-34)`, `column 31`, and past
 * the last column `column 24, past the last column (21)`.
 */
export function faultPlace(fault: ColumnFault): string {
  if (fault.field.startsWith("column ")) return fault.field;
  if (fault.field.startsWith("after column ")) return `column ${fault.columns[0]}, past the last column (${fault.field.slice("after column ".length)})`;
  const [first, last] = fault.columns;
  return `field "${fault.field}" (columns ${first}-${last})`;
}

/** The version a line states in its version columns (34-39, written " V2000" or " V3000"), if any. */
export function versionColumns(raw: string | undefined): "V2000" | "V3000" | undefined {
  const tag = raw?.slice(33, 39);
  return tag === " V2000" ? "V2000" : tag === " V3000" ? "V3000" : undefined;
}

/** A refusal naming the field at fault: a ReaderIssue with the field's name. */
export type FieldIssue = ReaderIssue & { field: string };

export function withField(issue: ReaderIssue, name: string): FieldIssue {
  return { ...issue, field: name };
}

/** The field a refusal names, if it names one. */
export function issueField(issue: ReaderIssue): string | undefined {
  const named = (issue as Partial<FieldIssue>).field;
  return typeof named === "string" ? named : undefined;
}
