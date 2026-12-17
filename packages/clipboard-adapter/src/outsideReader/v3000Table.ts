// The V3000 connection table of the strict reader: the outer counts line, then the CTAB's COUNTS,
// ATOM and BOND records up to the terminator. Every field is read, warned about by name or refused
// naming its record; no row is skipped. S-group, collection and container blocks go to the
// caller's readBlocks hook. Pure functions over the record's lines: no module state.
import { atomicNumberForElementSymbol, normalizeAtomIsotope } from "@chemdraft/chem-core";
import {
  applyRadicalCode,
  atomId,
  bondId,
  bondOrderFromMolfile,
  invalidValenceWarning,
  readStatedHydrogens,
  type ClipboardTransferWarning,
  type ParsedClipboardAtom,
  type ParsedClipboardBond,
  type ParsedMolfileGraph,
  type StatedValence
} from "../index";
import { countNoun, outsideReaderIncomplete, readerIssue } from "./issues";
import { isIndentedV3000Line, isV3000RecordLine, quoteLine, type V3000Record } from "./lines";
import { buildOutsideMolRecord, checkAfterTerminator, frameV3000, notMolfileIssue, terminatorRefusal, type V3000Frame } from "./record";
import type { FrameFacts, OutsideCtab, OutsideReadResult, ReaderIssue } from "./result";

// ---------------------------------------------------------------------------------------------
// Texts the shared issue module does not hold

const REFUSED = "MOL paste refused: " as const;
const q = quoteLine;

const CTAB_BLOCK = "V3000 CTAB";
const ATOM_BLOCK = "V3000 ATOM block";
const BOND_BLOCK = "V3000 BOND block";

const TEXT = {
  // Release wording of parseV3000Molfile.
  endpointLow: (where: string, end: number) => `${where} refers to atom ${end}, but atom numbers start at 1.`,
  endpointMissing: (where: string, end: number, atoms: number) =>
    `${where} refers to atom ${end}, but the molfile has no atom ${end} (it has ${countNoun(atoms, "atom", "atoms")}).`,
  endpointUnreadable: (where: string, end: number, reason: string) =>
    `${where} refers to atom ${end}, but atom ${end}'s line could not be read: ${reason}.`,
  otherEndpoint: (text: string) => ` The other endpoint is "${q(text)}".`,
  bondSelf: (n: number, atom: number) => `V3000 bond ${n} joins atom ${atom} to itself.`,
  endptsInvalid: (n: number, text: string) => `V3000 bond ${n} has an invalid ENDPTS list ("${q(text)}").`,
  multicenter: (n: number, text: string) =>
    `V3000 bond ${n} is a bond with several end points ("${q(text)}"), which ChemDraft cannot represent.`,
  atomList: (n: number, text: string) => `V3000 atom ${n} is a query atom list ("${q(text)}"), which ChemDraft cannot represent.`,
  radInvalid: (n: number) => `V3000 atom ${n} has an invalid RAD= radical code.`,
  referencesInvalid: (n: number) => `V3000 bond ${n} has invalid atom references.`,
  // New, refused with the prefix.
  positionAmbiguous: (n: number, text: string) =>
    `V3000 atom ${n} has three position values ("${q(text)}"); the third could be a depth or an atom-map number.`,
  queryAtom: (n: number, detail: string) => `V3000 atom ${n} uses query ${detail}, which ChemDraft cannot represent.`,
  labelInvalid: (n: number) => `V3000 atom ${n} has an unreadable atom label.`,
  labelInvalidNamed: (n: number, label: string) => `V3000 atom ${n} has an unreadable atom label "${q(label)}".`,
  mapInvalid: (n: number) => `V3000 atom ${n} has an invalid atom-map number.`,
  chgInvalid: (n: number) => `V3000 atom ${n} has an invalid CHG field.`,
  chgNotInteger: (n: number, element: string, text: string) =>
    `V3000 atom ${n} (${element}) has CHG=${q(text)}; the charge must be an integer.`,
  massInvalid: (n: number) => `V3000 atom ${n} has an invalid MASS field.`,
  aamapInvalid: (n: number) => `V3000 atom ${n} has an invalid AAMAP field.`,
  mapConflict: (n: number, first: string, second: string) =>
    `V3000 atom ${n} has conflicting atom-map or R-group values "${q(first)}" and "${q(second)}".`,
  listUnclosed: (n: number, text: string) => `V3000 atom ${n} has an invalid query atom list "${q(text)}": the closing "]" is missing.`,
  orderInvalid: (n: number, text: string) => `V3000 bond ${n} has an invalid bond order "${q(text)}".`,
  typeUnlisted: (n: number, text: string) => `V3000 bond ${n} has bond type ${q(text)}, which is not a listed V3000 bond type (0 to 9).`,
  stereoInvalid: (n: number, code: number, order: number) =>
    `V3000 bond ${n} has stereo ${code} with order ${order}; that combination cannot be kept.`,
  bondDuplicate: (n: number, other: number) => `V3000 bond ${n} duplicates the endpoint pair of bond ${other}.`,
  keyConflict: (record: string, key: string, first: string, second: string) =>
    `V3000 ${record} repeats ${key} with conflicting values "${q(first)}" and "${q(second)}".`,
  chgRange: (n: number, text: string) => `V3000 atom ${n} has CHG charge "${q(text)}"; the charge must be an integer from -15 to 15.`,
  integerUnsafe: (block: string, record: string, name: string, text: string) =>
    `${block}: ${record} field "${name}" has value "${q(text)}", beyond the integers ChemDraft reads exactly ` +
    `(-${Number.MAX_SAFE_INTEGER} to ${Number.MAX_SAFE_INTEGER}); the paste was refused rather than rounding it.`,
  attachmentPoint: (n: number, value: string) =>
    `V3000 atom ${n} has attachment point ATTCHPT=${q(value)}, which ChemDraft cannot represent.`,
  rGroupsNotRSharp: (n: number, element: string) =>
    `V3000 ATOM block: atom ${n} field "RGROUPS" is allowed only on an R# atom, but atom ${n} is ${q(element)}.`,
  preambleRecord: (line: number, raw: string) =>
    `line ${line} ("${q(raw)}") is an M  V30 record before M  V30 BEGIN CTAB; it is neither read nor skipped.`,
  outerCountsInvalid: (line: number, raw: string) =>
    `line ${line} ("${q(raw)}") is not a V3000 counts line: it must hold only integers, then V3000.`,
  unterminated: (line: number, text: string, what: "quote" | "parenthesis") =>
    `line ${line}: the V3000 record "${q(text)}" opens a ${what} that is never closed; ` +
    "the paste was refused rather than reading the rest of the record as one value.",
  endMissing: (block: string, open: number, end: string, line: number, raw: string) =>
    `the ${block} opened on line ${open} is not closed: M  V30 END ${end} is missing before line ${line} ("${q(raw)}").`,
  nsgMismatch: (declared: number, contained: number) =>
    `The V3000 counts line declares ${countNoun(declared, "S-group", "S-groups")}, ` +
    `but the connection table contains ${countNoun(contained, "S-group", "S-groups")}.`,
  parityWithWedge: (n: number, value: string) =>
    `V3000 atom ${n} has stereo parity ${q(value)} and a wedge or hash bond starts at it; ` +
    "parity is ignored on reading, so only the drawn wedge or hash is kept.",
  parityLost: (n: number, value: string) =>
    `V3000 atom ${n} has stereo parity ${q(value)} and no wedge or hash bond starts at it; ` +
    "parity is ignored on reading, so that stereo assertion is lost.",
  idRepeated: (record: string, line: number) =>
    `V3000 ${record} repeats the number of the ${record} on line ${line}; the paste was refused rather than choosing one.`,
  fieldUnknown: (block: string, record: string, name: string) =>
    `${block}: ${record} field "${q(name)}" is not listed; the paste was refused rather than dropping chemistry.`,
  fieldInvalid: (block: string, record: string, name: string, text: string, reason: string) =>
    `${block}: ${record} field "${name}" has invalid value "${q(text)}"; ${reason}.`,
  recordUnknown: (line: number, raw: string) =>
    `line ${line} ("${q(raw)}") is not a listed V3000 CTAB record; the paste was refused rather than dropping it.`,
  secondCtab: (line: number, raw: string) => `line ${line} ("${q(raw)}") starts a second connection table before the first one's M  END.`,
  // New, unprefixed.
  listSuffix: (n: number, text: string) => `V3000 atom ${n} has an invalid query atom list "${q(text)}": text follows the closing "]".`,
  coordinateInvalid: (n: number, reason: string) => `V3000 atom ${n} has invalid coordinates: ${reason}.`,
  orderUnknown: (n: number) => `V3000 bond ${n} has bond order 0; read as an unknown-order bond.`,
  queryBond: (n: number, code: number) => `V3000 bond ${n} uses query bond type ${code}; read as an unknown-order bond.`,
  bondPropertyNotKept: (n: number, name: string, value: string) =>
    `V3000 bond ${n} property ${name}=${q(value)} is not kept in the editable molecule.`,
  countEntries: (block: string, record: string, declared: number, contained: number) =>
    `${block}: ${record} declares ${declared} entries but contains ${contained}; the counts must agree.`,
  obsolete: (block: string, record: string, name: string, value: string) =>
    `${block}: ${record} field ${name}=${q(value)} is obsolete; it is not kept in the editable molecule.`,
  reactionField: (n: number, name: string, value: string) =>
    `V3000 atom ${n} field ${name}=${q(value)} is not kept in the editable molecule; ` +
    "reaction-specific atom/count semantics are not imported.",
  presentationField: (block: string, record: string, name: string, value: string) =>
    `${block}: ${record} field ${name}=${q(value)} is not kept in the editable molecule.`,
  parityIgnored: (n: number, value: string) =>
    `V3000 atom ${n} has stereo parity ${q(value)} with every coordinate zero; parity is ignored on reading, ` +
    "so that stereo assertion is lost.",
  keyRepeated: (record: string, key: string, value: string) =>
    `V3000 ${record} repeats ${key}=${q(value)}; the identical duplicate is read once.`,
  chiralRelative: "Chiral flag 0 marks this molfile's stereo as relative (racemic); its wedges and hashes are shown as drawn.",
  multipleCtabs: "The MOL block contains multiple connection tables before its terminator.",
  empty: "Cannot paste MOL payload: no atoms were found.",
  depthInvalid: (n: number) => `atom ${n} has missing depth.`
};

/** The count text of either version: declared against produced (`contains` with depth). */
export function countMismatchText(
  version: "V2000" | "V3000",
  declared: { atoms: number; bonds: number },
  produced: { atoms: number; bonds: number },
  depth = false
): string {
  const summary = (counts: { atoms: number; bonds: number }) =>
    `${countNoun(counts.atoms, "atom", "atoms")} and ${countNoun(counts.bonds, "bond", "bonds")}`;
  return `The ${version} counts line declares ${summary(declared)}, ` +
    `but ${depth ? "the connection table contains" : "the paste produced"} ${summary(produced)}.`;
}

// ---------------------------------------------------------------------------------------------
// Shapes

const INTEGER = /^[+-]?\d+$/;
// Linear: the digits before a point and after it can never trade places.
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const isInteger = (text: string | undefined): text is string => text !== undefined && INTEGER.test(text);
/** A number by its shape, and finite: `1e999` is no number here. */
const isNumber = (text: string | undefined): text is string => text !== undefined && NUMBER.test(text) && Number.isFinite(Number(text));
/** An integer by its shape whose value a number does not hold exactly. */
const isUnsafeInteger = (text: string | undefined): text is string => isInteger(text) && !Number.isSafeInteger(Number(text));

/** The first integer of a value (the value itself, or a word of its list) beyond the exact integers. */
function unsafeIn(value: string): string | undefined {
  if (isUnsafeInteger(value)) return value;
  const list = /^\((.*)\)$/s.exec(value);
  if (!list) return undefined;
  return list[1]!.trim().split(/\s+/).find(isUnsafeInteger);
}

function unsafeIssue(block: string, record: string, name: string, text: string, at: Located): { issue: ReaderIssue } {
  return { issue: readerIssue({ code: "clipboard.integer_unsafe", prefix: REFUSED, detail: TEXT.integerUnsafe(block, record, name, text), ...at }) };
}

export type V3000BlockKind = "SGROUP" | "COLLECTION" | "RGROUP" | "TEMPLATE" | "LINKNODE";
const CONTAINERS: ReadonlySet<string> = new Set<V3000BlockKind>(["SGROUP", "COLLECTION", "RGROUP", "TEMPLATE", "LINKNODE"]);

export type V3000BlockContext = {
  atoms: number;
  bonds: number;
  nsg: number;
  /** The read atoms' and bonds' numbers (their ids), in row order. */
  atomIds: readonly number[];
  bondIds: readonly number[];
  frame: FrameFacts;
};
export type V3000BlockReading = { warnings: ClipboardTransferWarning[]; frame: Partial<FrameFacts> } | { issue: ReaderIssue };
/**
 * Reads one block: its kind, the joined records from `BEGIN` through `END` (or the one `LINKNODE`
 * record), 1-based lines, and the COUNTS values.
 */
export type V3000BlockReader = (kind: V3000BlockKind, records: readonly V3000Record[], context: V3000BlockContext) => V3000BlockReading;

export type V3000TableOptions = {
  hasDepth: (atoms: readonly { z?: number }[]) => boolean;
  readBlocks: V3000BlockReader;
};

type Located = { line: number; atom?: number; bond?: number };

function refuse(issue: ReaderIssue): OutsideReadResult {
  return { kind: "refusal", issue };
}

// ---------------------------------------------------------------------------------------------
// Tokens
//
// A V3000 record is whitespace-separated words. A double-quoted part (a doubled quote stands for
// one) and a parenthesized list keep their spaces; a list ends its word at its `)`. `KEY = value`,
// `KEY= value` and `KEY =value` read as `KEY=value`.

type Tokens = { tokens: string[]; open?: "quote" | "parenthesis" };

/** The words of a record's text; a quote or list left open is reported as `open`, never read. */
function tokenizeRecord(text: string): Tokens {
  const tokens: string[] = [];
  let index = 0;
  while (index < text.length) {
    while (index < text.length && /[ \t]/.test(text[index]!)) index += 1;
    if (index >= text.length) break;
    let token = "";
    while (index < text.length && !/[ \t]/.test(text[index]!)) {
      const character = text[index]!;
      if (character === '"') {
        let end = index + 1;
        while (end < text.length) {
          if (text[end] === '"') {
            if (text[end + 1] === '"') {
              end += 2;
              continue;
            }
            break;
          }
          end += 1;
        }
        if (end >= text.length) return { tokens, open: "quote" };
        token += text.slice(index, end + 1);
        index = end + 1;
        continue;
      }
      if (character === "(") {
        // A quoted part inside the list keeps its `)`: the list closes at the first `)` outside quotes.
        let close = index + 1;
        let quoted = false;
        while (close < text.length) {
          const inner = text[close]!;
          if (inner === '"') {
            if (quoted && text[close + 1] === '"') {
              close += 2;
              continue;
            }
            quoted = !quoted;
          } else if (inner === ")" && !quoted) {
            break;
          }
          close += 1;
        }
        if (close >= text.length) return { tokens, open: quoted ? "quote" : "parenthesis" };
        const end = close + 1;
        token += text.slice(index, end);
        index = end;
        break;
      }
      token += character;
      index += 1;
    }
    tokens.push(token);
  }
  return { tokens };
}

/** The refusal of a record with a quote or list left open, naming its line. */
function openIssue(record: V3000Record, open: "quote" | "parenthesis", at: Located): ReaderIssue {
  return readerIssue({ code: "clipboard.v3000_unterminated", prefix: REFUSED, detail: TEXT.unterminated(record.line, record.text, open), ...at });
}

const KEY_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
const KEY_WITH_VALUE = /^([A-Za-z][A-Za-z0-9_]*)=(.*)$/s;

/** Whether the token at `index` starts a `KEY=value` field. */
function startsKey(tokens: readonly string[], index: number): boolean {
  const token = tokens[index];
  if (token === undefined) return false;
  if (KEY_WITH_VALUE.test(token)) return true;
  return KEY_NAME.test(token) && (tokens[index + 1] ?? "").startsWith("=");
}

type KeyValue = { key: string; value: string };
type Fields = { positional: string[]; pairs: KeyValue[]; stray?: string };

/** The positional words up to the first key, then the key fields; a word after the keys that is no key is `stray`. */
function readFields(tokens: readonly string[], from: number): Fields {
  const positional: string[] = [];
  let index = from;
  while (index < tokens.length && !startsKey(tokens, index)) {
    positional.push(tokens[index]!);
    index += 1;
  }
  const pairs: KeyValue[] = [];
  while (index < tokens.length) {
    const token = tokens[index]!;
    let key: string;
    let value: string;
    const joined = KEY_WITH_VALUE.exec(token);
    if (joined) {
      key = joined[1]!;
      value = joined[2]!;
      index += 1;
    } else if (KEY_NAME.test(token) && (tokens[index + 1] ?? "").startsWith("=")) {
      key = token;
      value = tokens[index + 1]!.slice(1);
      index += 2;
    } else {
      return { positional, pairs, stray: token };
    }
    // `KEY=` or `KEY =`: the value is the next word, unless that word starts a field of its own.
    if (value === "" && index < tokens.length && !startsKey(tokens, index) && !tokens[index]!.startsWith("=")) {
      value = tokens[index]!;
      index += 1;
    }
    pairs.push({ key, value });
  }
  return { positional, pairs };
}

/** `(n v1 … vn)`: its values when they are integers and n counts them; why not, else. */
function readList(value: string): { declared: number; values: number[] } | { invalid: true } | { declared: number; contained: number } {
  const match = /^\((.*)\)$/s.exec(value);
  if (!match) return { invalid: true };
  const words = match[1]!.trim().split(/\s+/).filter((word) => word !== "");
  if (words.length === 0 || !words.every((word) => INTEGER.test(word) && Number.isSafeInteger(Number(word)))) return { invalid: true };
  const [declared, ...rest] = words.map(Number);
  if (declared! < 0) return { invalid: true };
  if (declared !== rest.length) return { declared: declared!, contained: rest.length };
  return { declared: declared!, values: rest };
}

// ---------------------------------------------------------------------------------------------
// Structure: COUNTS, the atom block, the bond block, containers, END CTAB

type V3000Structure = {
  counts: V3000Record;
  atoms: V3000Record[];
  bonds: V3000Record[];
  blocks: { kind: V3000BlockKind; records: V3000Record[] }[];
};

const words = (record: V3000Record) => record.text.split(/\s+/);
const isRecord = (record: V3000Record, first: string, second?: string) => {
  const [a, b, ...rest] = words(record);
  return a === first && (second === undefined ? true : b === second && rest.length === 0);
};

/** The outer counts line: integers only, perhaps tagged V3000 (`  0  0  0     0  0            999 V3000`, `0 0`). */
const OUTER_COUNTS = /^(?:[+-]?\d+\s+)*[+-]?\d+(?:\s+V3000)?$/;

/**
 * What stands before `M  V30 BEGIN CTAB`: no M  V30 record (column 1 or indented) may, and the
 * outer counts line the frame found must hold only integers, perhaps tagged V3000. The refusal
 * naming the first line at fault; undefined when there is none.
 */
export function v3000PreambleIssue(lines: readonly string[], framed: V3000Frame): ReaderIssue | undefined {
  for (let index = 0; index < framed.begin; index += 1) {
    const raw = lines[index] ?? "";
    if (!isV3000RecordLine(raw) && !isIndentedV3000Line(raw)) continue;
    const n = index + 1;
    return readerIssue({ code: "clipboard.v3000_record_before_ctab", prefix: REFUSED, detail: TEXT.preambleRecord(n, raw), line: n });
  }
  if (framed.countsLine !== undefined) {
    const raw = lines[framed.countsLine] ?? "";
    if (!OUTER_COUNTS.test(raw.trim())) {
      const n = framed.countsLine + 1;
      return readerIssue({ code: "clipboard.v3000_counts_line_invalid", prefix: REFUSED, detail: TEXT.outerCountsInvalid(n, raw), line: n });
    }
  }
  return undefined;
}

const ATOM_BLOCK_NAME = "V3000 ATOM block";
const BOND_BLOCK_NAME = "V3000 BOND block";

/**
 * The records of a framed V3000 table, by kind: COUNTS first, then the atom block, an optional
 * bond block, containers, END CTAB, and only containers after it. Any other line, nesting, order
 * or repeat refuses naming its line; so does a second BEGIN CTAB anywhere (inside a container too),
 * a counts line after END CTAB, a record before BEGIN CTAB, and a block whose END is missing.
 */
export function readV3000Structure(lines: readonly string[], framed: V3000Frame): V3000Structure | { issue: ReaderIssue } {
  const preamble = v3000PreambleIssue(lines, framed);
  if (preamble) return { issue: preamble };
  const { begin, scan } = framed;
  type Item = { kind: "record"; record: V3000Record } | { kind: "line"; line: number };
  const items: Item[] = scan.records.map((record) => ({ kind: "record", record }));
  for (let index = begin + 1; index < scan.end; index += 1) {
    const raw = lines[index] ?? "";
    if (raw.trim() !== "" && !isV3000RecordLine(raw)) items.push({ kind: "line", line: index + 1 });
  }
  items.sort((a, b) => (a.kind === "record" ? a.record.line : a.line) - (b.kind === "record" ? b.record.line : b.line));
  const records = items.flatMap((item) => (item.kind === "record" ? [item.record] : []));

  const raw = (line: number) => lines[line - 1] ?? "";
  const unknown = (line: number) =>
    ({ issue: readerIssue({ code: "clipboard.record_unknown", prefix: REFUSED, detail: TEXT.recordUnknown(line, raw(line)), line }) });
  /** A block whose END is missing, named at the line reached first: a record, or the terminator. */
  const endMissing = (code: string, block: string, open: number, end: string, line: number) =>
    ({ issue: readerIssue({ code, prefix: REFUSED, detail: TEXT.endMissing(block, open, end, line, raw(line)), line }) });
  /** Whether `END <kind>` stands among the records after `from` (a misplaced line, not a missing END). */
  const closesLater = (kind: string, from: number) =>
    records.some((record) => record.line > from && isRecord(record, "END", kind));
  type State = "counts" | "beginAtom" | "atom" | "afterAtom" | "bond" | "afterBond" | "block" | "after";
  let state: State = "counts";
  let open = begin + 1;
  let counts: V3000Record | undefined;
  const atoms: V3000Record[] = [];
  const bonds: V3000Record[] = [];
  const blocks: V3000Structure["blocks"] = [];
  let block: { kind: V3000BlockKind; records: V3000Record[]; back: State; open: number } | undefined;

  for (const item of items) {
    if (item.kind === "line") {
      const text = raw(item.line);
      if (state === "after" && (/^\s*[+-]?\d+(?:\s+[+-]?\d+)*(?:\s+V[23]000)?\s*$/i.test(text) || /\bV[23]000\b/.test(text))) {
        return { issue: readerIssue({ code: "clipboard.multiple_ctabs", prefix: "", detail: TEXT.multipleCtabs, line: item.line }) };
      }
      return unknown(item.line);
    }
    const record = item.record;
    const [first, second] = words(record);
    // Before the block branch: a BEGIN CTAB inside a container is a second table too.
    if (isRecord(record, "BEGIN", "CTAB")) {
      return { issue: readerIssue({ code: "clipboard.second_ctab", prefix: REFUSED, detail: TEXT.secondCtab(record.line, raw(record.line)), line: record.line }) };
    }
    if (block) {
      if (first === "END" && second === block.kind && words(record).length === 2) {
        block.records.push(record);
        blocks.push({ kind: block.kind, records: block.records });
        state = block.back;
        block = undefined;
        continue;
      }
      // An END of anything else (END CTAB above all) before the container's own END. END CTAB
      // closes the table: it never stands inside an open block, whatever END follows it.
      if (first === "END" && (isRecord(record, "END", "CTAB") || !closesLater(block.kind, record.line))) {
        return endMissing("clipboard.v3000_end_block_missing", `V3000 ${block.kind} block`, block.open, block.kind, record.line);
      }
      block.records.push(record);
      continue;
    }
    const container = first === "BEGIN" && second !== undefined && CONTAINERS.has(second);
    const linknode = first === "LINKNODE";
    if ((container || linknode) && (state === "afterAtom" || state === "afterBond" || state === "after")) {
      const back: State = state === "after" ? "after" : "afterBond";
      if (linknode) {
        blocks.push({ kind: "LINKNODE", records: [record] });
        state = back;
      } else {
        block = { kind: second as V3000BlockKind, records: [record], back, open: record.line };
        state = "block";
      }
      continue;
    }
    switch (state) {
      case "counts":
        if (first !== "COUNTS") return unknown(record.line);
        counts = record;
        state = "beginAtom";
        open = record.line;
        continue;
      case "beginAtom":
        if (!isRecord(record, "BEGIN", "ATOM")) return unknown(record.line);
        state = "atom";
        open = record.line;
        continue;
      case "atom":
        if (isRecord(record, "END", "ATOM")) {
          state = "afterAtom";
          continue;
        }
        if (first === "BEGIN" || first === "END") {
          if (closesLater("ATOM", record.line)) return unknown(record.line);
          return endMissing("clipboard.v3000_end_atom_missing", ATOM_BLOCK_NAME, open, "ATOM", record.line);
        }
        atoms.push(record);
        continue;
      case "afterAtom":
        if (isRecord(record, "BEGIN", "BOND")) {
          state = "bond";
          open = record.line;
          continue;
        }
        if (isRecord(record, "END", "CTAB")) {
          state = "after";
          continue;
        }
        return unknown(record.line);
      case "bond":
        if (isRecord(record, "END", "BOND")) {
          state = "afterBond";
          continue;
        }
        if (first === "BEGIN" || first === "END") {
          if (closesLater("BOND", record.line)) return unknown(record.line);
          return endMissing("clipboard.v3000_end_bond_missing", BOND_BLOCK_NAME, open, "BOND", record.line);
        }
        bonds.push(record);
        continue;
      case "afterBond":
        if (isRecord(record, "END", "CTAB")) {
          state = "after";
          continue;
        }
        return unknown(record.line);
      default:
        return unknown(record.line);
    }
  }
  // The records ran out: the END each open block lacks, named at the terminator.
  const terminatorLine = scan.end + 1;
  if (block) return endMissing("clipboard.v3000_end_block_missing", `V3000 ${block.kind} block`, block.open, block.kind, terminatorLine);
  if (state === "atom") return endMissing("clipboard.v3000_end_atom_missing", ATOM_BLOCK_NAME, open, "ATOM", terminatorLine);
  if (state === "bond") return endMissing("clipboard.v3000_end_bond_missing", BOND_BLOCK_NAME, open, "BOND", terminatorLine);
  if (state === "afterAtom" || state === "afterBond") {
    return endMissing("clipboard.v3000_end_ctab_missing", "V3000 CTAB", begin + 1, "CTAB", terminatorLine);
  }
  if (state !== "after" || !counts) return unknown(state === "counts" ? begin + 1 : open);
  return { counts, atoms, bonds, blocks };
}

// ---------------------------------------------------------------------------------------------
// COUNTS

type Counts = { atoms: number; bonds: number; nsg: number; chiral: number; line: number };

/** The COUNTS record's values; its refusal naming the field, else; warnings for what is not kept. */
export function readV3000Counts(record: V3000Record, warnings: ClipboardTransferWarning[]): Counts | { issue: ReaderIssue } {
  const at: Located = { line: record.line };
  const invalid = (name: string, text: string, reason: string) => ({
    issue: readerIssue({ code: "clipboard.field_invalid", prefix: REFUSED, detail: TEXT.fieldInvalid(CTAB_BLOCK, "COUNTS", name, text, reason), ...at })
  });
  const { tokens, open } = tokenizeRecord(record.text);
  if (open) return { issue: openIssue(record, open, at) };
  const fields = readFields(tokens, 1);
  const names = ["na", "nb", "nsg", "n3d", "chiral"] as const;
  const values: Record<(typeof names)[number], number> = { na: 0, nb: 0, nsg: 0, n3d: 0, chiral: 0 };
  for (const [index, name] of names.entries()) {
    const text = fields.positional[index];
    if (!isInteger(text)) return invalid(name, text ?? "", text === undefined ? "it is missing" : "it must be an integer");
    if (isUnsafeInteger(text)) return unsafeIssue(CTAB_BLOCK, "COUNTS", name, text, at);
    const value = Number(text);
    if (name === "chiral") {
      if (value !== 0 && value !== 1) return invalid(name, text, "it must be 0 or 1");
    } else if (value < 0) {
      return invalid(name, text, "it cannot be negative");
    }
    values[name] = value;
  }
  const extra = fields.positional[names.length] ?? fields.stray;
  if (extra !== undefined) {
    return { issue: readerIssue({ code: "clipboard.field_unknown", prefix: REFUSED, detail: TEXT.fieldUnknown(CTAB_BLOCK, "COUNTS", extra), ...at }) };
  }
  for (const { key, value } of fields.pairs) {
    const unsafe = unsafeIn(value);
    if (unsafe !== undefined) return unsafeIssue(CTAB_BLOCK, "COUNTS", key, unsafe, at);
    if (key === "REGNO") {
      warnings.push({ code: "clipboard.presentation_field_not_kept", message: TEXT.presentationField(CTAB_BLOCK, "COUNTS", key, value) });
      continue;
    }
    return { issue: readerIssue({ code: "clipboard.field_unknown", prefix: REFUSED, detail: TEXT.fieldUnknown(CTAB_BLOCK, "COUNTS", key), ...at }) };
  }
  if (values.n3d !== 0) {
    warnings.push({ code: "clipboard.obsolete_field_nonzero", message: TEXT.obsolete(CTAB_BLOCK, "COUNTS", "n3d", String(values.n3d)) });
  }
  return { atoms: values.na, bonds: values.nb, nsg: values.nsg, chiral: values.chiral, line: record.line };
}

/** The declared atom and bond counts of a framed V3000 table, or the refusal of its structure or COUNTS. */
export function readV3000DeclaredCounts(lines: readonly string[], framed: V3000Frame): { atoms: number; bonds: number } | { issue: ReaderIssue } {
  const structure = readV3000Structure(lines, framed);
  if ("issue" in structure) return structure;
  const counts = readV3000Counts(structure.counts, []);
  if ("issue" in counts) return counts;
  return { atoms: counts.atoms, bonds: counts.bonds };
}

// ---------------------------------------------------------------------------------------------
// Atom rows

type Unreadable = { reason: string; issue: ReaderIssue };

type ParsedAtom = {
  ordinal: number;
  line: number;
  idText: string;
  /** The atom type, unquoted and trimmed; undefined when the row is unreadable before it. */
  type?: string;
  /** The refusal of a record with a quote or list left open: given at once, before anything else. */
  openIssue?: ReaderIssue;
  /** Set when the row cannot be read: its reason, and its own refusal when nothing else names it. */
  unreadable?: Unreadable;
  /** The refusal of a readable type ChemDraft does not read: given at once, before the positions. */
  typeIssue?: ReaderIssue;
  positional: string[];
  fields: Fields;
  x?: number;
  y?: number;
  z?: number;
  /** The positional map number's text, when the row has one. */
  mapText?: string;
};

const ACCEPTED_LABELS = new Set(["D", "T", "*", "R#", "A"]);
const isList = (type: string) => /^(?:NOT\s*)?\[/i.test(type);

/** The refusal of an atom type that is a query or no atom label; undefined for a read type. */
function typeRefusal(n: number, type: string, at: Located): ReaderIssue | undefined {
  if (isList(type)) {
    if (type.indexOf("]") !== type.length - 1) {
      return readerIssue({ code: "clipboard.query_atom_list_suffix", prefix: "", detail: TEXT.listSuffix(n, type), ...at });
    }
    return readerIssue({ code: "clipboard.query_atom_list", prefix: "", detail: TEXT.atomList(n, type), ...at });
  }
  if (type === "Q" || type === "L") {
    const detail = TEXT.queryAtom(n, `label ${type}`);
    return readerIssue({ code: "clipboard.query_atom_label", prefix: REFUSED, detail, desktop: detail, ...at });
  }
  if (atomicNumberForElementSymbol(type) === undefined && !ACCEPTED_LABELS.has(type)) {
    return readerIssue({ code: "clipboard.atom_label_invalid", prefix: REFUSED, detail: TEXT.labelInvalidNamed(n, type), desktop: TEXT.labelInvalid(n), ...at });
  }
  return undefined;
}

/** A word as an unreadable row's reason quotes it: as written when quoted, else in quotes; capped. */
const quotedWord = (text: string) => (/^".*"$/s.test(text) ? q(text) : `"${q(text)}"`);

function parseAtom(record: V3000Record, ordinal: number): ParsedAtom {
  const { tokens, open } = tokenizeRecord(record.text);
  const idText = tokens[0] ?? "";
  const id = isInteger(idText) && !isUnsafeInteger(idText) ? Number(idText) : ordinal;
  const base: ParsedAtom = { ordinal, line: record.line, idText, positional: [], fields: { positional: [], pairs: [] } };
  const at: Located = { line: record.line, atom: id };
  if (open) return { ...base, openIssue: openIssue(record, open, at) };
  const labelIssue = () => {
    const detail = TEXT.labelInvalid(id);
    return readerIssue({ code: "clipboard.atom_label_invalid", prefix: REFUSED, detail, desktop: detail, ...at });
  };
  const unreadable = (reason: string, issue: ReaderIssue): ParsedAtom => ({ ...base, unreadable: { reason, issue } });

  let typeToken = tokens[1];
  let next = 2;
  let type: string;
  let quoted = false;
  if (typeToken === undefined) return unreadable("its atom type is blank", labelIssue());
  if (typeToken.startsWith('"')) {
    quoted = true;
    const match = /^"((?:[^"]|"")*)"$/s.exec(typeToken);
    if (!match) return unreadable("its quoted atom type is not followed by a space or the end of the line", labelIssue());
    type = match[1]!.replace(/""/g, '"').trim();
  } else {
    // `NOT [C,N]` unquoted is two words.
    if (/^NOT$/i.test(typeToken) && (tokens[2] ?? "").startsWith("[")) {
      typeToken = `${typeToken} ${tokens[2]}`;
      next = 3;
    }
    type = typeToken.trim();
  }
  if (type === "") return unreadable("its atom type is blank", labelIssue());
  if (isList(type) && !type.includes("]")) {
    const detail = TEXT.listUnclosed(id, type);
    const reason = `its ${quoted ? "quoted " : ""}atom type "${q(type)}" opens a query atom list that is never closed`;
    return unreadable(reason, readerIssue({ code: "clipboard.query_atom_list_unclosed", prefix: REFUSED, detail, ...at }));
  }
  const fields = readFields(tokens, next);
  const positional = fields.positional;
  // The type is read before the positions: a type refused here is refused whatever follows it.
  const typeIssue = typeRefusal(id, type, at);
  const parsed: ParsedAtom = { ...base, type, positional, fields, ...(typeIssue ? { typeIssue } : {}) };
  const [xText, yText] = positional;
  for (const [name, text] of [["x coordinate", xText], ["y coordinate", yText]] as const) {
    if (isNumber(text)) continue;
    if (typeIssue) return parsed;
    // The release reader's reason, `1e999` (not finite) included.
    const reason = text === undefined ? `it has no ${name}` : `its ${name} ${quotedWord(text)} is not a number`;
    return { ...parsed, unreadable: { reason, issue: readerIssue({ code: "clipboard.atom_coordinate_invalid", prefix: "", detail: TEXT.coordinateInvalid(id, reason), ...at }) } };
  }
  parsed.x = Number(xText);
  parsed.y = Number(yText);
  if (positional.length === 3) {
    const v = positional[2]!;
    if (!isInteger(v) && isNumber(v)) parsed.z = Number(v);
  } else if (positional.length >= 4) {
    if (isNumber(positional[2])) parsed.z = Number(positional[2]);
    parsed.mapText = positional[3];
  }
  return parsed;
}

/** The map numbers a row states: positional and AAMAP, as read (no checks). */
function statedMaps(atom: ParsedAtom): number[] {
  const maps: number[] = [];
  if (isInteger(atom.mapText)) maps.push(Number(atom.mapText));
  for (const { key, value } of atom.fields.pairs) if (key === "AAMAP" && isInteger(value)) maps.push(Number(value));
  return maps;
}

type CheckedAtom = {
  number: number;
  line: number;
  element: string;
  isotope?: number;
  x: number;
  y: number;
  z?: number;
  charge: number;
  radical: number;
  valence?: number;
  map: number;
  rGroups?: number[];
  /** The CFG parity as written, when nonzero. */
  parity?: string;
};

type AtomContext = {
  depth: boolean;
  allZero: boolean;
  warnings: ClipboardTransferWarning[];
};

const QUERY_PROPERTIES = new Set(["SUBST", "UNSAT", "RBCNT"]);

function checkAtom(atom: ParsedAtom, context: AtomContext): CheckedAtom | { issue: ReaderIssue } {
  const n = Number(atom.idText);
  const at: Located = { line: atom.line, atom: n };
  const record = `atom ${n}`;
  const issue = (code: string, prefix: ReaderIssue["prefix"], detail: string, desktop?: string) =>
    ({ issue: readerIssue({ code, prefix, detail, ...(desktop ? { desktop } : {}), ...at }) });
  const plainRefusal = (code: string, detail: string) => issue(code, REFUSED, detail, detail);
  const invalid = (name: string, text: string, reason: string) =>
    issue("clipboard.field_invalid", REFUSED, TEXT.fieldInvalid(ATOM_BLOCK, record, name, text, reason));
  const unknown = (name: string) => issue("clipboard.field_unknown", REFUSED, TEXT.fieldUnknown(ATOM_BLOCK, record, name));

  // The type, read before the positions.
  if (atom.typeIssue) return { issue: atom.typeIssue };
  const element = atom.type!;

  // Positions: x y, x y v (v is a depth unless an integer; a nonzero integer could be a map), x y z map.
  const positional = atom.positional;
  if (positional.length > 4) return unknown(positional[4]!);
  if (atom.fields.stray !== undefined) return unknown(atom.fields.stray);
  if (positional.length === 3) {
    const v = positional[2]!;
    if (isInteger(v) && Number(v) !== 0) {
      return issue("clipboard.v3000_position_ambiguous", REFUSED, TEXT.positionAmbiguous(n, positional.join(" ")));
    }
  }
  const zText = positional.length >= 3 && !(positional.length === 3 && isInteger(positional[2])) ? positional[2] : undefined;
  if (zText !== undefined && !isNumber(zText)) {
    return issue("clipboard.atom_coordinate_invalid", "", TEXT.coordinateInvalid(n, `its z coordinate ${quotedWord(zText)} is not a number`));
  }
  if (context.depth && atom.z === undefined) {
    return issue("clipboard.atom_depth_invalid", "3D MOL paste refused: ", TEXT.depthInvalid(n), TEXT.depthInvalid(n));
  }
  let map = 0;
  let mapSource: string | undefined;
  if (atom.mapText !== undefined) {
    if (isUnsafeInteger(atom.mapText)) return unsafeIssue(ATOM_BLOCK, record, "map", atom.mapText, at);
    if (!/^\+?\d+$/.test(atom.mapText)) {
      const detail = TEXT.mapInvalid(n);
      return issue("clipboard.atom_map_invalid", REFUSED, detail, detail);
    }
    map = Number(atom.mapText);
    mapSource = atom.mapText;
  }

  // Key fields, in order; an identical repeat is read once, a different one refused.
  const seen = new Map<string, string>();
  const checked: CheckedAtom = { number: n, line: atom.line, element, x: atom.x!, y: atom.y!, charge: 0, radical: 0, map };
  if (atom.z !== undefined) checked.z = atom.z;
  let mass: number | undefined;
  for (const { key, value } of atom.fields.pairs) {
    const unsafe = unsafeIn(value);
    if (unsafe !== undefined) return unsafeIssue(ATOM_BLOCK, record, key, unsafe, at);
    const earlier = seen.get(key);
    if (earlier !== undefined) {
      if (earlier === value) {
        context.warnings.push({ code: "clipboard.duplicate_property", message: TEXT.keyRepeated(record, key, value) });
        continue;
      }
      return issue("clipboard.duplicate_property_conflict", REFUSED, TEXT.keyConflict(record, key, earlier, value));
    }
    seen.set(key, value);
    switch (key) {
      case "CHG": {
        if (isInteger(value)) {
          const charge = Number(value);
          // The format's -15 to 15, as the V2000 property reader holds M  CHG to it.
          if (charge < -15 || charge > 15) return issue("clipboard.v3000_chg_out_of_range", REFUSED, TEXT.chgRange(n, value));
          checked.charge = charge;
          break;
        }
        const desktop = TEXT.chgInvalid(n);
        if (isNumber(value) && Number.isFinite(Number(value))) {
          return issue("clipboard.v3000_chg_invalid", REFUSED, TEXT.chgNotInteger(n, element, value), desktop);
        }
        return issue("clipboard.v3000_chg_invalid", REFUSED, desktop, desktop);
      }
      case "MASS": {
        if (!/^\+?\d+$/.test(value) || Number(value) < 1) {
          const detail = TEXT.massInvalid(n);
          return issue("clipboard.v3000_mass_invalid", REFUSED, detail, detail);
        }
        mass = Number(value);
        break;
      }
      case "RAD": {
        if (!/^-?\d+$/.test(value) || Number(value) < 0 || Number(value) > 3) return issue("clipboard.v3000_rad_invalid", "", TEXT.radInvalid(n));
        checked.radical = Number(value);
        break;
      }
      case "VAL": {
        if (!isInteger(value)) {
          context.warnings.push(invalidValenceWarning(n, element, value));
          break;
        }
        const valence = Number(value);
        if (valence === -1) checked.valence = 0;
        else if (valence >= 1 && valence <= 14) checked.valence = valence;
        else if (valence !== 0) context.warnings.push(invalidValenceWarning(n, element, valence));
        break;
      }
      case "CFG": {
        if (!isInteger(value) || Number(value) < 0 || Number(value) > 3) return invalid(key, value, "it must be 0 to 3");
        if (Number(value) === 0) break;
        // Never read as stereo; with every coordinate zero warned here, else by the table, which
        // knows whether a wedge or hash starts at the atom.
        if (context.allZero) context.warnings.push({ code: "clipboard.atom_parity_ignored", message: TEXT.parityIgnored(n, value) });
        else checked.parity = value;
        break;
      }
      case "AAMAP": {
        if (!/^\+?\d+$/.test(value)) {
          const detail = TEXT.aamapInvalid(n);
          return issue("clipboard.v3000_aamap_invalid", REFUSED, detail, detail);
        }
        const aamap = Number(value);
        if (aamap !== 0 && map !== 0 && aamap !== map) {
          return issue("clipboard.atom_map_conflict", REFUSED, TEXT.mapConflict(n, mapSource ?? String(map), value));
        }
        if (aamap !== 0) {
          map = aamap;
          mapSource = value;
        }
        break;
      }
      case "RGROUPS": {
        const list = readList(value);
        if ("invalid" in list) return invalid(key, value, 'it must be a list "(n r1 … rn)" of integers');
        if ("contained" in list) {
          return issue("clipboard.count_entries", "", TEXT.countEntries(ATOM_BLOCK, record, list.declared, list.contained));
        }
        // The CTfile format numbers R-groups R1 to R32, as the V2000 property reader holds M  RGP to.
        const outside = list.values.find((group) => group < 1 || group > 32);
        if (outside !== undefined) return invalid(key, value, "it must be an R-group number from 1 to 32");
        if (element !== "R#") return issue("clipboard.field_invalid", REFUSED, TEXT.rGroupsNotRSharp(n, element));
        checked.rGroups = list.values;
        break;
      }
      case "HCOUNT": {
        if (value === "0") break;
        return plainRefusal("clipboard.query_atom_label", TEXT.queryAtom(n, `property ${key}=${q(value)}`));
      }
      case "INVRET": {
        if (!isInteger(value)) return invalid(key, value, "it must be an integer");
        if (Number(value) !== 0) context.warnings.push({ code: "clipboard.reaction_field_not_kept", message: TEXT.reactionField(n, key, value) });
        break;
      }
      case "REGNO":
        context.warnings.push({ code: "clipboard.presentation_field_not_kept", message: TEXT.presentationField(ATOM_BLOCK, record, key, value) });
        break;
      case "ATTCHPT":
        // An R-group member's attachment point, not a query: ChemDraft has no place for it.
        return plainRefusal("clipboard.v3000_attachment_point", TEXT.attachmentPoint(n, value));
      default:
        if (QUERY_PROPERTIES.has(key)) return plainRefusal("clipboard.query_atom_label", TEXT.queryAtom(n, `property ${key}=${q(value)}`));
        return unknown(key);
    }
  }
  checked.map = map;

  if (mass !== undefined) {
    try {
      const normalized = normalizeAtomIsotope({ id: atomId(n), element, isotope: mass });
      checked.element = normalized.element;
      if (normalized.isotope === undefined) delete checked.isotope;
      else checked.isotope = normalized.isotope;
    } catch (error) {
      const code = element === "D" || element === "T" ? "clipboard.isotope_inconsistent" : "clipboard.isotope_invalid";
      return issue(code, "", `V3000 atom ${n} on line ${atom.line}: ${(error as Error).message}`);
    }
  }
  return checked;
}

// ---------------------------------------------------------------------------------------------
// Bond rows

type ParsedBond = {
  ordinal: number;
  line: number;
  idText: string;
  orderText: string;
  ends: [string | undefined, string | undefined];
  fields: Fields;
  /** The refusal of a record with a quote or list left open. */
  openIssue?: ReaderIssue;
};

function parseBond(record: V3000Record, ordinal: number): ParsedBond {
  const { tokens, open } = tokenizeRecord(record.text);
  const fields = readFields(tokens, 0);
  const [idText = "", orderText = "", first, second] = fields.positional;
  const parsed: ParsedBond = { ordinal, line: record.line, idText, orderText, ends: [first, second], fields };
  if (!open) return parsed;
  const n = isInteger(idText) && !isUnsafeInteger(idText) ? Number(idText) : ordinal;
  return { ...parsed, openIssue: openIssue(record, open, { line: record.line, bond: n }) };
}

type CheckedBond = { number: number; from: number; to: number; order: number; cfg: number };

type BondContext = {
  /** Readable atoms, by number. */
  atoms: ReadonlySet<number>;
  /** Unreadable atoms with a readable number, and why. */
  unread: ReadonlyMap<number, string>;
  ids: Map<number, number>;
  pairs: Map<string, number>;
  warnings: ClipboardTransferWarning[];
};

/** The refusal of an endpoint naming no readable atom, or below 1; undefined when it is fine. */
function endpointIssue(where: string, end: number, context: BondContext, at: Located, suffix = ""): ReaderIssue | undefined {
  if (end < 1) return readerIssue({ code: "clipboard.bond_endpoint_low", prefix: "", detail: TEXT.endpointLow(where, end) + suffix, ...at });
  if (context.atoms.has(end)) return undefined;
  const reason = context.unread.get(end);
  if (reason !== undefined) {
    return readerIssue({ code: "clipboard.bond_atom_unreadable", prefix: "", detail: TEXT.endpointUnreadable(where, end, reason) + suffix, ...at });
  }
  return readerIssue({ code: "clipboard.bond_endpoint_missing", prefix: "", detail: TEXT.endpointMissing(where, end, context.atoms.size) + suffix, ...at });
}

function checkBond(bond: ParsedBond, context: BondContext): CheckedBond | { issue: ReaderIssue } {
  if (bond.openIssue) return { issue: bond.openIssue };
  const idReadable = isInteger(bond.idText) && !isUnsafeInteger(bond.idText);
  const n = idReadable ? Number(bond.idText) : bond.ordinal;
  const at: Located = { line: bond.line, bond: n };
  const record = `bond ${n}`;
  // An integer a number does not hold exactly is never compared or attached: refused first.
  const positionalNames = ["id", "order", "first atom", "second atom"] as const;
  for (const [index, name] of positionalNames.entries()) {
    const text = bond.fields.positional[index];
    if (isUnsafeInteger(text)) return unsafeIssue(BOND_BLOCK, record, name, text, at);
  }
  for (const { key, value } of bond.fields.pairs) {
    const unsafe = unsafeIn(value);
    if (unsafe !== undefined) return unsafeIssue(BOND_BLOCK, record, key, unsafe, at);
  }
  const where = `V3000 bond ${n}`;
  const issue = (code: string, prefix: ReaderIssue["prefix"], detail: string) => ({ issue: readerIssue({ code, prefix, detail, ...at }) });
  const invalid = (name: string, text: string, reason: string) =>
    issue("clipboard.field_invalid", REFUSED, TEXT.fieldInvalid(BOND_BLOCK, record, name, text, reason));
  const unknown = (name: string) => issue("clipboard.field_unknown", REFUSED, TEXT.fieldUnknown(BOND_BLOCK, record, name));

  const [firstText, secondText] = bond.ends;
  const ends = [firstText, secondText].map((text) => (isInteger(text) ? Number(text) : undefined));
  // With a readable number, an endpoint naming no readable atom wins over every other field.
  if (idReadable) {
    for (const [side, end] of ends.entries()) {
      if (end === undefined || end < 1) continue;
      const other = side === 0 ? secondText : firstText;
      const suffix = isInteger(other) ? "" : TEXT.otherEndpoint(other ?? "");
      const found = endpointIssue(where, end, context, at, suffix);
      if (found) return { issue: found };
    }
  }
  for (const end of ends) {
    if (end !== undefined && end < 1) return { issue: endpointIssue(where, end, context, at)! };
  }
  if (ends.some((end) => end === undefined)) return issue("clipboard.bond_references_invalid", "", TEXT.referencesInvalid(n));
  if (!/^\+?\d+$/.test(bond.idText) || n < 1) return invalid("id", bond.idText, "it must be a positive integer");
  const earlier = context.ids.get(n);
  if (earlier !== undefined) return issue("clipboard.v3000_id_repeated", REFUSED, TEXT.idRepeated(record, earlier));
  context.ids.set(n, bond.line);
  const [from, to] = ends as [number, number];
  if (from === to) return issue("clipboard.bond_self", "", TEXT.bondSelf(n, from));
  const pair = from < to ? `${from}-${to}` : `${to}-${from}`;
  const other = context.pairs.get(pair);
  if (other !== undefined) return issue("clipboard.bond_duplicate", REFUSED, TEXT.bondDuplicate(n, other));
  context.pairs.set(pair, n);

  if (!/^\d$/.test(bond.orderText)) {
    // An integer is a bond type the format does not list, not a malformed order.
    const detail = /^\d+$/.test(bond.orderText) ? TEXT.typeUnlisted(n, bond.orderText) : TEXT.orderInvalid(n, bond.orderText);
    return issue("clipboard.bond_order_invalid", REFUSED, detail);
  }
  const order = Number(bond.orderText);
  if (order === 0) context.warnings.push({ code: "clipboard.bond_order_unknown", message: TEXT.orderUnknown(n) });
  else if (order >= 5 && order <= 8) context.warnings.push({ code: "clipboard.query_bond_unknown", message: TEXT.queryBond(n, order) });
  if (bond.fields.positional.length > 4) return unknown(bond.fields.positional[4]!);
  if (bond.fields.stray !== undefined) return unknown(bond.fields.stray);

  const seen = new Map<string, string>();
  let cfg = 0;
  let multicenter: string | undefined;
  for (const { key, value } of bond.fields.pairs) {
    const earlier = seen.get(key);
    if (earlier !== undefined) {
      if (earlier === value) {
        context.warnings.push({ code: "clipboard.duplicate_property", message: TEXT.keyRepeated(record, key, value) });
        continue;
      }
      return issue("clipboard.duplicate_property_conflict", REFUSED, TEXT.keyConflict(record, key, earlier, value));
    }
    seen.set(key, value);
    switch (key) {
      case "CFG":
        if (!isInteger(value)) return invalid(key, value, "it must be an integer");
        cfg = Number(value);
        break;
      case "ENDPTS": {
        const text = `${key}=${value}`;
        const list = readList(value);
        if (!("values" in list) || list.declared < 1) return issue("clipboard.v3000_endpts_invalid", "", TEXT.endptsInvalid(n, text));
        for (const end of list.values) {
          const found = endpointIssue(`${where} ("${q(text)}")`, end, context, at);
          if (found) return { issue: found };
        }
        multicenter = text;
        break;
      }
      case "ATTACH":
        multicenter ??= `${key}=${value}`;
        break;
      case "TOPO":
      case "RXCTR":
      case "STBOX":
        if (!isInteger(value)) return invalid(key, value, "it must be an integer");
        if (Number(value) !== 0) context.warnings.push({ code: "clipboard.bond_property_not_kept", message: TEXT.bondPropertyNotKept(n, key, value) });
        break;
      default:
        return unknown(key);
    }
  }
  // ENDPTS before ATTACH in the message when both stand.
  const endpts = bond.fields.pairs.find((pair) => pair.key === "ENDPTS");
  if (endpts) multicenter = `ENDPTS=${endpts.value}`;
  const kept = cfg === 0 || (order === 1 && (cfg === 1 || cfg === 2 || cfg === 3)) || (order === 2 && cfg === 2);
  if (!kept) return issue("clipboard.bond_stereo_invalid", REFUSED, TEXT.stereoInvalid(n, cfg, order));
  if (multicenter !== undefined) return issue("clipboard.v3000_multicenter", "", TEXT.multicenter(n, multicenter));
  return { number: n, from, to, order, cfg };
}

// ---------------------------------------------------------------------------------------------
// Graph

function bondOf(row: CheckedBond): ParsedClipboardBond {
  const bondStyle = row.order === 9 ? "dashed" as const
    : row.cfg === 1 ? "wedge" as const
    : row.cfg === 3 ? "hashed" as const
    : row.cfg === 2 && row.order === 1 ? "wavy" as const
    : undefined;
  return {
    id: bondId(row.number),
    fromAtomId: atomId(row.from),
    toAtomId: atomId(row.to),
    order: bondOrderFromMolfile(row.order),
    ...(row.order === 2 && row.cfg === 2 ? { stereo: "either" as const } : {}),
    ...(bondStyle ? { bondStyle } : {})
  };
}

function v3000Graph(
  atomRows: readonly CheckedAtom[],
  bondRows: readonly CheckedBond[],
  warnings: ClipboardTransferWarning[],
  depth: boolean
): { graph: ParsedMolfileGraph; depthGraph?: ParsedMolfileGraph } {
  const valences = new Map<string, StatedValence>();
  const atoms = atomRows.map((row): ParsedClipboardAtom => {
    const atom: ParsedClipboardAtom = {
      id: atomId(row.number),
      element: row.element,
      ...(row.isotope === undefined ? {} : { isotope: row.isotope }),
      x: row.x,
      y: row.y,
      formalCharge: row.charge
    };
    if (row.valence !== undefined) valences.set(atom.id, { atomNumber: row.number, valence: row.valence });
    return atom;
  });
  const bonds = bondRows.map(bondOf);
  for (const [index, atom] of atoms.entries()) {
    const row = atomRows[index]!;
    if (row.radical !== 0) applyRadicalCode(atom, row.number, row.radical, warnings);
  }
  readStatedHydrogens(atoms, bonds, valences, "V3000", warnings);
  const graph: ParsedMolfileGraph = { format: "molfile-v3000", atoms, bonds, warnings };
  if (!depth) return { graph };
  const depthAtoms = atoms.map((atom, index) => ({ ...atom, z: atomRows[index]!.z ?? 0 }));
  return {
    graph,
    depthGraph: { format: "molfile-v3000", atoms: depthAtoms, bonds: bonds.map((bond) => ({ ...bond })), warnings: [...warnings] }
  };
}

/** The table's frame facts with a block reader's merged in: group types appended, flags if either says so. */
function mergeFrame(frame: FrameFacts, facts: Partial<FrameFacts>): FrameFacts {
  return {
    ...frame,
    ...facts,
    header: frame.header,
    z: frame.z,
    groupTypes: [...frame.groupTypes, ...(facts.groupTypes ?? [])],
    maps: frame.maps || facts.maps === true,
    enhanced: frame.enhanced || facts.enhanced === true,
    queries: frame.queries || facts.queries === true,
    unknownOrder: frame.unknownOrder || facts.unknownOrder === true,
    multicenter: frame.multicenter || facts.multicenter === true
  };
}

// ---------------------------------------------------------------------------------------------
// Table

/**
 * Reads the V3000 connection table of a record's lines. Refusals come in record order: framing
 * (the scan, the terminator, the CTAB's structure), COUNTS, the atom rows, the bond rows, the
 * cross-checks, the counts; then the blocks through `readBlocks`, then what follows the terminator.
 * Depth and frame facts are worked out first, so every refusal after framing carries them.
 */
export function readV3000Table(lines: readonly string[], { hasDepth, readBlocks }: V3000TableOptions): OutsideReadResult {
  const framed = frameV3000(lines);
  if (!framed) return refuse(notMolfileIssue());
  if ("issue" in framed) return refuse(framed.issue);
  const frame: FrameFacts = { ...framed.frame, groupTypes: [...framed.frame.groupTypes], z: [...framed.frame.z] };
  const terminator = terminatorRefusal(lines, framed.scan);
  if (terminator) return refuse({ ...terminator, frame: { ...frame } });

  // Rows parsed first: depth and frame facts before any field refusal.
  const structure = readV3000Structure(lines, framed);
  const parsedAtoms = "issue" in structure ? [] : structure.atoms.map((row, index) => parseAtom(row, index + 1));
  const parsedBonds = "issue" in structure ? [] : structure.bonds.map((row, index) => parseBond(row, index + 1));
  frame.z = parsedAtoms.map((atom) => (atom.unreadable ? undefined : atom.z));
  const depth = hasDepth(frame.z.map((z) => (z === undefined ? {} : { z })));
  frame.maps ||= parsedAtoms.some((atom) => !atom.unreadable && statedMaps(atom).some((map) => map !== 0));
  const queryType = (atom: ParsedAtom) => atom.type !== undefined && (atom.type === "A" || atom.type === "Q" || atom.type === "L" || isList(atom.type));
  const orderOf = (bond: ParsedBond) => (/^\d$/.test(bond.orderText) ? Number(bond.orderText) : undefined);
  frame.queries ||= parsedAtoms.some(queryType) || parsedBonds.some((bond) => { const order = orderOf(bond); return order !== undefined && order >= 5 && order <= 8; });
  frame.unknownOrder ||= parsedBonds.some((bond) => orderOf(bond) === 0);
  frame.multicenter ||= parsedBonds.some((bond) => bond.fields.pairs.some((pair) => pair.key === "ENDPTS" || pair.key === "ATTACH"));
  const framedIssue = (issue: ReaderIssue): OutsideReadResult => refuse({ ...issue, frame: { ...frame, groupTypes: [...frame.groupTypes], z: [...frame.z] } });
  if ("issue" in structure) return framedIssue(structure.issue);

  const warnings: ClipboardTransferWarning[] = [];
  const counts = readV3000Counts(structure.counts, warnings);
  if ("issue" in counts) return framedIssue(counts.issue);

  // Atom rows in order; an unreadable row is held back: a bond naming it, the count, or itself refuses.
  const allZero = parsedAtoms.length > 0 && parsedAtoms.every((atom) => !atom.unreadable && atom.x === 0 && atom.y === 0 && (atom.z ?? 0) === 0);
  const atoms: CheckedAtom[] = [];
  const atomNumbers = new Map<number, number>();
  const unread = new Map<number, string>();
  let firstUnread: { number: number; unreadable: Unreadable } | undefined;
  for (const atom of parsedAtoms) {
    if (atom.openIssue) return framedIssue(atom.openIssue);
    if (isUnsafeInteger(atom.idText)) {
      return framedIssue(unsafeIssue(ATOM_BLOCK, `atom ${atom.ordinal}`, "id", atom.idText, { line: atom.line, atom: atom.ordinal }).issue);
    }
    if (!/^\+?\d+$/.test(atom.idText) || Number(atom.idText) < 1) {
      return framedIssue(readerIssue({
        code: "clipboard.field_invalid",
        prefix: REFUSED,
        detail: TEXT.fieldInvalid(ATOM_BLOCK, `atom ${atom.ordinal}`, "id", atom.idText, "it must be a positive integer"),
        line: atom.line,
        atom: atom.ordinal
      }));
    }
    const number = Number(atom.idText);
    const earlier = atomNumbers.get(number);
    if (earlier !== undefined) {
      return framedIssue(readerIssue({
        code: "clipboard.v3000_id_repeated",
        prefix: REFUSED,
        detail: TEXT.idRepeated(`atom ${number}`, earlier),
        line: atom.line,
        atom: number
      }));
    }
    atomNumbers.set(number, atom.line);
    if (atom.unreadable) {
      unread.set(number, atom.unreadable.reason);
      firstUnread ??= { number, unreadable: atom.unreadable };
      continue;
    }
    const checked = checkAtom(atom, { depth, allZero, warnings });
    if ("issue" in checked) return framedIssue(checked.issue);
    atoms.push(checked);
  }

  const bondContext: BondContext = {
    atoms: new Set(atoms.map((atom) => atom.number)),
    unread,
    ids: new Map(),
    pairs: new Map(),
    warnings
  };
  const bonds: CheckedBond[] = [];
  for (const bond of parsedBonds) {
    const checked = checkBond(bond, bondContext);
    if ("issue" in checked) return framedIssue(checked.issue);
    bonds.push(checked);
  }

  // Cross-checks. Atom parity is never read as stereo; on placed atoms its loss is warned by name,
  // next to a wedge or hash starting at the atom and without one, as the V2000 reader warns.
  const wedgeStarts = new Set(bonds.flatMap((bond) => (bond.order !== 9 && (bond.cfg === 1 || bond.cfg === 3) ? [bond.from] : [])));
  for (const atom of atoms) {
    if (atom.parity === undefined) continue;
    const wedged = wedgeStarts.has(atom.number);
    warnings.push({
      code: "clipboard.atom_parity_ignored",
      message: wedged ? TEXT.parityWithWedge(atom.number, atom.parity) : TEXT.parityLost(atom.number, atom.parity)
    });
  }
  // The chiral flag never changes stereo; at 0 a drawn wedge or hash is relative.
  if (counts.chiral === 0 && wedgeStarts.size > 0) {
    warnings.push({ code: "clipboard.chiral_flag_relative", message: TEXT.chiralRelative });
  }

  // Counts: only read rows count; an unreadable row is named in the count text or refuses itself.
  if (atoms.length !== counts.atoms || bonds.length !== counts.bonds) {
    let detail = countMismatchText("V3000", counts, { atoms: atoms.length, bonds: bonds.length }, depth);
    if (firstUnread) {
      const { number, unreadable } = firstUnread;
      detail = parsedAtoms.length === counts.atoms
        ? `${detail} Atom ${number} could not be read: ${unreadable.reason}.`
        : `${detail.slice(0, -1)}; atom ${number} could not be read: ${unreadable.reason}.`;
    }
    return framedIssue(readerIssue({ code: "clipboard.count_mismatch", prefix: "", detail, line: counts.line }));
  }
  if (firstUnread) return framedIssue(firstUnread.unreadable.issue);
  if (atoms.length === 0) {
    return framedIssue(readerIssue({ code: "clipboard.molfile_insert_empty", prefix: "", detail: TEXT.empty, line: counts.line }));
  }

  // The S-groups the COUNTS record declares: one record each in the SGROUP blocks, BEGIN and END apart.
  const sgroups = structure.blocks.reduce((sum, block) => sum + (block.kind === "SGROUP" ? block.records.length - 2 : 0), 0);
  if (sgroups !== counts.nsg) {
    return framedIssue(readerIssue({ code: "clipboard.count_mismatch", prefix: "", detail: TEXT.nsgMismatch(counts.nsg, sgroups), line: counts.line }));
  }

  // Blocks: S-groups, collections and containers, through the caller's reader.
  const blockWarnings: ClipboardTransferWarning[] = [];
  const atomIds = atoms.map((atom) => atom.number);
  const bondIds = bonds.map((bond) => bond.number);
  for (const block of structure.blocks) {
    const reading = readBlocks(block.kind, block.records, {
      atoms: counts.atoms,
      bonds: counts.bonds,
      nsg: counts.nsg,
      atomIds: [...atomIds],
      bondIds: [...bondIds],
      frame: { ...frame }
    });
    if ("issue" in reading) return refuse({ ...reading.issue, frame: mergeFrame(frame, reading.issue.frame ?? {}) });
    blockWarnings.push(...reading.warnings);
    Object.assign(frame, mergeFrame(frame, reading.frame));
  }

  const parts = v3000Graph(atoms, bonds, [...warnings, ...blockWarnings], depth);
  const after = checkAfterTerminator(lines, framed.scan.end);
  if ("issue" in after) return framedIssue(after.issue);
  if (after.dataLine !== undefined) return framedIssue(outsideReaderIncomplete("SD records"));
  const ctab: OutsideCtab = {
    begin: framed.begin,
    end: framed.scan.end,
    records: framed.scan.records.map((record) => ({ line: record.line, text: record.text }))
  };
  return {
    kind: "mol",
    record: buildOutsideMolRecord({
      format: "molfile-v3000",
      text: lines.join("\n"),
      graph: parts.graph,
      depth,
      ...(parts.depthGraph ? { depthGraph: parts.depthGraph } : {}),
      atomMaps: atoms.filter((atom) => atom.map !== 0).map((atom) => atom.map),
      metadata: {
        rGroups: atoms.flatMap((atom) => (atom.rGroups ? [{ atom: atom.number, values: atom.rGroups }] : [])),
        aliases: []
      },
      frame,
      ctab
    })
  };
}
