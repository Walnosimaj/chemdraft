// The V2000 property block of the strict reader: every line from the first property line after
// the bond rows (after the Stext entries a nonzero counts-line sss declares) to the terminator, read
// in line order. Each record is read and applied, warned by
// name or refused naming its line; the first refusal wins. v2000Table.ts applies the values
// (supersession, isotopes, radicals, stated hydrogens). Pure functions over the record's lines:
// no module state.
import type { ClipboardTransferWarning } from "../index";
import { countNoun, readerIssue } from "./issues";
import { quoteLine } from "./lines";
import type { FrameFacts, ReaderIssue } from "./result";
import { versionColumns, withField } from "./v2000Columns";
import {
  emptyV2000PropertyValues,
  isAtomShaped,
  isBondShaped,
  type V2000PropertyBlock,
  type V2000PropertyReading,
  type V2000PropertyValues
} from "./v2000Table";

// ---------------------------------------------------------------------------------------------
// Texts the shared issue module does not hold

const REFUSED = "MOL paste refused: " as const;

/** A field's text as messages quote it: capped at the length a quoted line is. */
const q = quoteLine;

const TEXT = {
  chgCount: (text: string) => `V2000 M  CHG entry count "${q(text)}" is invalid; atom charges cannot be read.`,
  chgNotInteger: (n: number, text: string) => `V2000 atom ${n} has M  CHG charge "${q(text)}"; the charge must be an integer.`,
  chgRange: (n: number, text: string) => `V2000 atom ${n} has M  CHG charge "${q(text)}"; the charge must be an integer from -15 to 15.`,
  chgInvalid: (n: number) => `V2000 atom ${n} has an invalid M CHG charge.`,
  isoCount: "V2000 M ISO line has an invalid entry count.",
  isoRef: "V2000 M ISO line has an invalid atom reference.",
  isoInvalid: (n: number) => `V2000 atom ${n} has an invalid M ISO mass.`,
  radCount: "V2000 M RAD line has an invalid entry count.",
  radRef: "V2000 M RAD line has an invalid atom reference.",
  radInvalid: (n: number) => `V2000 M RAD line has an invalid radical code for atom ${n}.`,
  atomList: (n: number) => `V2000 atom ${n} is a query atom list, which ChemDraft cannot represent.`,
  queryLabel: (n: number, detail: string) => `V2000 atom ${n} uses query ${q(detail)}, which ChemDraft cannot represent.`,
  queryRecord: (line: number, text: string, name: string) =>
    `line ${line} ("${text}") is an M  ${name} query record, which ChemDraft cannot represent.`,
  recordUnknown: (line: number, text: string) =>
    `line ${line} ("${text}") is not a listed V2000 property record; the paste was refused rather than dropping it.`,
  secondCtab: (line: number, text: string) =>
    `line ${line} ("${text}") starts a second connection table before the first one's M  END.`,
  multipleCtabs: "The MOL block contains multiple connection tables before its terminator.",
  conflict: (n: number, name: string, first: string, second: string) =>
    `V2000 atom ${n} repeats ${name} with conflicting values "${q(first)}" and "${q(second)}".`,
  mapConflict: (n: number, first: string, second: string) =>
    `V2000 atom ${n} has conflicting atom-map or R-group values "${q(first)}" and "${q(second)}".`,
  duplicate: (n: number, name: string, value: string) =>
    `V2000 atom ${n} repeats ${name}=${q(value)}; the identical duplicate is read once.`,
  sgroupUnsupported: (id: number, type: string) => `V2000 S-group ${id} has type ${q(type)}, which ChemDraft cannot represent.`,
  sgroupNotKept: (id: number, type: string) => `V2000 S-group ${id} has type ${q(type)}; its annotation is not kept in the editable molecule.`,
  datRecordOnOtherType: (line: number, text: string, id: number, type: string) =>
    `line ${line} ("${text}") is a DAT S-group record, but S-group ${id} has type ${q(type)}; the paste was refused rather than dropping it.`,
  undeclaredGroup: (line: number, text: string, id: string) =>
    `line ${line} ("${text}") names S-group "${q(id)}", which no M  STY line before it declares; the paste was refused rather than dropping it.`,
  stextNotKept: (entries: number) =>
    `V2000 Stext block: counts line field sss=${entries} (${countNoun(entries, "Stext entry", "Stext entries")}) is not kept in the editable molecule.`,
  textKept: (line: number, text: string, owner: string, shape: string) =>
    `V2000 properties: line ${line} ("${text}"), the text line of ${owner}, looks like ${shape}; it was read as text and not applied.`,
  skipCount: (n: number, m: number) =>
    `S  SKP declares ${countNoun(n, "line", "lines")} but ${m} remain before M  END; the skip payload cannot be read safely.`,
  skipStructural: (line: number, record: string, payloadLine: number) =>
    `S  SKP at line ${line} claims a span containing ${record} on line ${payloadLine}; a structural record cannot be hidden in a skip span.`,
  fieldInvalid: (record: string, name: string, text: string, reason: string) =>
    `V2000 properties: ${record} field "${name}" has invalid value "${q(text)}"; ${reason}.`,
  countEntries: (line: number, text: string, record: string, n: number, need: number, have: number) =>
    `line ${line} ("${text}") declares ${countNoun(n, `${record} entry`, `${record} entries`)}, taking ` +
    `${countNoun(need, "field", "fields")} after the count, but it has ${have}; the fields must match the count.`,
  notKept: (n: number, name: string, value: string) => `V2000 properties: atom ${n} field ${name}=${q(value)} is not kept in the editable molecule.`
} as const;

// ---------------------------------------------------------------------------------------------
// Records

/** One property line: its 0-based index, 1-based line, quoted text and space-separated fields. */
type Rec = { index: number; line: number; raw: string; text: string; fields: string[]; record: string };

/** Fields split on runs of ASCII spaces; any other whitespace stays in its field and fails its check. */
function recordOf(raw: string, index: number): Rec {
  const fields = raw.replace(/ +$/, "").split(/ +/).filter((field) => field !== "");
  // Messages quote the record name, so a long field standing in it (A, V and G name an atom there) is capped.
  const record = fields.length >= 2 && fields[0]!.length === 1 ? `${fields[0]}  ${q(fields[1]!)}` : q(fields[0] ?? "");
  return { index, line: index + 1, raw, text: quoteLine(raw), fields, record };
}

type Extra = { atom?: number; desktop?: string; field?: string };

function issueAt(rec: Rec, code: string, prefix: ReaderIssue["prefix"], detail: string, extra: Extra = {}): ReaderIssue {
  const issue = readerIssue({
    code,
    prefix,
    detail,
    line: rec.line,
    ...(extra.atom !== undefined ? { atom: extra.atom } : {}),
    ...(extra.desktop !== undefined ? { desktop: extra.desktop } : {})
  });
  return extra.field !== undefined ? withField(issue, extra.field) : issue;
}

function recordUnknown(rec: Rec): ReaderIssue {
  return issueAt(rec, "clipboard.record_unknown", REFUSED, TEXT.recordUnknown(rec.line, rec.text));
}

function fieldInvalid(rec: Rec, name: string, text: string, reason: string, atom?: number): ReaderIssue {
  return issueAt(rec, "clipboard.field_invalid", REFUSED, TEXT.fieldInvalid(rec.record, name, text, reason), { field: name, atom });
}

/** The refusal of a record whose fields after its count are not the number the count takes. */
function countEntries(rec: Rec, declared: number, need: number, have: number, code = "clipboard.count_entries"): ReaderIssue {
  return issueAt(rec, code, REFUSED, TEXT.countEntries(rec.line, rec.text, rec.record, declared, need, have), { field: "count" });
}

const INTEGER = /^[+-]?\d+$/;

/**
 * An integer field's value; undefined for anything else (a fraction, a sign alone, a tab) and for
 * an integer beyond the safe range, which a number cannot hold exactly. `-0` reads as 0.
 */
function integerOf(text: string | undefined): number | undefined {
  if (text === undefined || !INTEGER.test(text)) return undefined;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value + 0 : undefined;
}

const atomReason = (atoms: number) => `it must be an atom number from 1 to ${atoms}`;

// ---------------------------------------------------------------------------------------------
// Reading state

type Group = { type: string; parent?: number };

type State = {
  lines: readonly string[];
  block: V2000PropertyBlock;
  values: V2000PropertyValues;
  warnings: ClipboardTransferWarning[];
  groupTypes: string[];
  queries: boolean;
  groups: Map<number, Group>;
  /** By record kind, each atom's value as first read. */
  seen: Map<string, Map<number, string>>;
};

/** What a record reader returns: a refusal, or how many lines after its own it consumed. */
type Step = ReaderIssue | number;

function isAtom(state: State, value: number | undefined): value is number {
  return value !== undefined && value >= 1 && value <= state.block.atoms;
}

/**
 * The same atom named twice by one record kind: the same value warns and is read once, another
 * value refuses. Returns the refusal, else whether the value is new.
 */
function noteValue(state: State, rec: Rec, kind: string, atom: number, value: string): ReaderIssue | boolean {
  let byAtom = state.seen.get(kind);
  if (!byAtom) state.seen.set(kind, (byAtom = new Map()));
  const first = byAtom.get(atom);
  if (first === undefined) {
    byAtom.set(atom, value);
    return true;
  }
  if (first === value) {
    state.warnings.push({ code: "clipboard.duplicate_property", message: TEXT.duplicate(atom, kind, value) });
    return false;
  }
  if (kind === "M  RGP") return issueAt(rec, "clipboard.atom_map_conflict", REFUSED, TEXT.mapConflict(atom, first, value), { atom });
  return issueAt(rec, "clipboard.duplicate_property_conflict", REFUSED, TEXT.conflict(atom, kind, first, value), { atom });
}

// ---------------------------------------------------------------------------------------------
// Pair records: `M  XXX nn8 aaa vvv ...`

type Pair = { atom: number; value: string };

type PairRules = {
  /** The refusal of a count that is not an integer 1 to 8. */
  count: (rec: Rec) => ReaderIssue;
  /** The code of a refusal of fields that do not match the count; clipboard.count_entries by default. */
  mismatch?: string;
  /** The refusal of an atom number naming no atom. */
  atom: (rec: Rec, text: string) => ReaderIssue;
  /** Whether a record with a valid count and no pairs at all is accepted here (`M  UNS  1`). */
  bare?: boolean;
};

function readPairs(state: State, rec: Rec, rules: PairRules): Pair[] | ReaderIssue {
  const count = integerOf(rec.fields[2]);
  if (count === undefined || count < 1 || count > 8) return rules.count(rec);
  const rest = rec.fields.length - 3;
  if (rules.bare && rest === 0) return [];
  if (rest !== count * 2) return countEntries(rec, count, count * 2, rest, rules.mismatch);
  const pairs: Pair[] = [];
  for (let entry = 0; entry < count; entry += 1) {
    const atomText = rec.fields[3 + entry * 2]!;
    const atom = integerOf(atomText);
    if (!isAtom(state, atom)) return rules.atom(rec, atomText);
    pairs.push({ atom, value: rec.fields[4 + entry * 2]! });
  }
  return pairs;
}

/** Rules for the pair records whose count and atom refusals are the generic ones. */
function genericPairRules(state: State, bare = false): PairRules {
  return {
    count: (rec) => fieldInvalid(rec, "nn8", rec.fields[2] ?? "", "it must be an integer from 1 to 8"),
    atom: (rec, text) => fieldInvalid(rec, "aaa", text, atomReason(state.block.atoms)),
    bare
  };
}

function readCharges(state: State, rec: Rec): Step {
  const pairs = readPairs(state, rec, {
    count: (at) => issueAt(at, "clipboard.v2000_chg_count_invalid", REFUSED, TEXT.chgCount(at.fields[2] ?? ""), { field: "nn8" }),
    mismatch: "clipboard.v2000_chg_count_invalid",
    atom: (at, text) => fieldInvalid(at, "aaa", text, atomReason(state.block.atoms))
  });
  if (!Array.isArray(pairs)) return pairs;
  for (const { atom, value } of pairs) {
    const charge = integerOf(value);
    // An integer outside the format's -15 to 15, or beyond what a number holds exactly.
    if (INTEGER.test(value) && (charge === undefined || charge < -15 || charge > 15)) {
      return issueAt(rec, "clipboard.v2000_chg_out_of_range", REFUSED, TEXT.chgRange(atom, value), { atom, field: "vvv" });
    }
    if (charge === undefined) {
      if (Number.isFinite(Number(value))) {
        return issueAt(rec, "clipboard.v2000_chg_invalid", REFUSED, TEXT.chgNotInteger(atom, value), { atom });
      }
      const detail = TEXT.chgInvalid(atom);
      return issueAt(rec, "clipboard.v2000_chg_field_invalid", REFUSED, detail, { atom, desktop: detail });
    }
    const noted = noteValue(state, rec, "M  CHG", atom, String(charge));
    if (typeof noted !== "boolean") return noted;
    state.values.charges.set(atom, charge);
  }
  state.values.chargeLines = true;
  return 0;
}

function readIsotopes(state: State, rec: Rec): Step {
  const pairs = readPairs(state, rec, {
    count: (at) => issueAt(at, "clipboard.v2000_iso_count_invalid", "", TEXT.isoCount, { field: "nn8" }),
    mismatch: "clipboard.v2000_iso_count_invalid",
    atom: (at) => issueAt(at, "clipboard.v2000_iso_ref_invalid", "", TEXT.isoRef, { field: "aaa" })
  });
  if (!Array.isArray(pairs)) return pairs;
  // Any M  ISO line supersedes every atom-row mass difference; the table applies that.
  state.values.isotopeLines = true;
  for (const { atom, value } of pairs) {
    const mass = integerOf(value);
    if (mass === undefined || mass < 1 || mass > 999) {
      const detail = TEXT.isoInvalid(atom);
      return issueAt(rec, "clipboard.v2000_iso_invalid", REFUSED, detail, { atom, desktop: detail });
    }
    const noted = noteValue(state, rec, "M  ISO", atom, String(mass));
    if (typeof noted !== "boolean") return noted;
    state.values.isotopes.set(atom, mass);
  }
  return 0;
}

function readRadicals(state: State, rec: Rec): Step {
  const pairs = readPairs(state, rec, {
    count: (at) => issueAt(at, "clipboard.v2000_rad_count_invalid", "", TEXT.radCount, { field: "nn8" }),
    mismatch: "clipboard.v2000_rad_count_invalid",
    atom: (at) => issueAt(at, "clipboard.v2000_rad_ref_invalid", "", TEXT.radRef, { field: "aaa" })
  });
  if (!Array.isArray(pairs)) return pairs;
  for (const { atom, value } of pairs) {
    const code = integerOf(value);
    if (code === undefined || code < 0 || code > 3) {
      return issueAt(rec, "clipboard.v2000_rad_invalid", "", TEXT.radInvalid(atom), { atom });
    }
    const noted = noteValue(state, rec, "M  RAD", atom, String(code));
    if (typeof noted !== "boolean") return noted;
    state.values.radicals.set(atom, code);
  }
  state.values.radicalLines = true;
  return 0;
}

function readRGroups(state: State, rec: Rec): Step {
  const pairs = readPairs(state, rec, genericPairRules(state));
  if (!Array.isArray(pairs)) return pairs;
  for (const { atom, value } of pairs) {
    const group = integerOf(value);
    // The CTfile format numbers R-groups R1 to R32.
    if (group === undefined || group < 1 || group > 32) return fieldInvalid(rec, "rrr", value, "it must be an R-group number from 1 to 32", atom);
    const noted = noteValue(state, rec, "M  RGP", atom, String(group));
    if (typeof noted !== "boolean") return noted;
    if (noted) state.values.rGroups.push({ atom, values: [group] });
  }
  return 0;
}

// ---------------------------------------------------------------------------------------------
// Query records: read and checked, then refused by name

const QUERY_LABELS = new Set(["RBC", "RBD", "SUB", "APO"]);

function readQueryPairs(state: State, rec: Rec, name: string): Step {
  const pairs = readPairs(state, rec, genericPairRules(state, name === "UNS"));
  if (!Array.isArray(pairs)) return pairs;
  for (const { atom, value } of pairs) {
    if (integerOf(value) === undefined) return fieldInvalid(rec, "vvv", value, "it must be an integer", atom);
  }
  if (name === "UNS") {
    const detail = TEXT.queryRecord(rec.line, rec.text, name);
    return issueAt(rec, "clipboard.query_record_unsupported", REFUSED, detail, { desktop: detail });
  }
  const { atom, value } = pairs[0]!;
  return issueAt(rec, "clipboard.query_atom_label", REFUSED, TEXT.queryLabel(atom, `property ${name}=${value}`), { atom });
}

/** `M  AAL aaa nn2 sss vvv ...`: the atom, then its attachment pairs. */
function readAttachedAtoms(state: State, rec: Rec): Step {
  const atom = integerOf(rec.fields[2]);
  if (!isAtom(state, atom)) return fieldInvalid(rec, "aaa", rec.fields[2] ?? "", atomReason(state.block.atoms));
  const count = integerOf(rec.fields[3]);
  if (count === undefined || count < 1 || count > 2) return fieldInvalid(rec, "nn2", rec.fields[3] ?? "", "it must be an integer from 1 to 2");
  const rest = rec.fields.length - 4;
  if (rest !== count * 2) return countEntries(rec, count, count * 2, rest);
  for (let entry = 0; entry < count; entry += 1) {
    const text = rec.fields[4 + entry * 2]!;
    if (!isAtom(state, integerOf(text))) return fieldInvalid(rec, "sss", text, atomReason(state.block.atoms), atom);
    const value = rec.fields[5 + entry * 2]!;
    if (integerOf(value) === undefined) return fieldInvalid(rec, "vvv", value, "it must be an integer", atom);
  }
  return issueAt(rec, "clipboard.query_atom_label", REFUSED, TEXT.queryLabel(atom, `property AAL=${rec.fields[5]}`), { atom });
}

/** `M  ALS aaannn e sss ...`: a query atom list. */
function readAtomList(state: State, rec: Rec): Step {
  state.queries = true;
  const atom = integerOf(rec.fields[2]);
  if (!isAtom(state, atom)) return fieldInvalid(rec, "aaa", rec.fields[2] ?? "", atomReason(state.block.atoms));
  const count = integerOf(rec.fields[3]);
  if (count === undefined || count < 1 || count > 16) return fieldInvalid(rec, "nnn", rec.fields[3] ?? "", "it must be an integer from 1 to 16", atom);
  const flag = rec.fields[4] ?? "";
  if (flag !== "T" && flag !== "F") return fieldInvalid(rec, "e", flag, "it must be T or F", atom);
  const contained = rec.fields.length - 5;
  if (contained !== count) return countEntries(rec, count, count + 1, contained + 1);
  return issueAt(rec, "clipboard.query_atom_list", REFUSED, TEXT.atomList(atom), { atom });
}

// ---------------------------------------------------------------------------------------------
// S-groups

const KEPT_GROUP_TYPES = new Set(["SUP", "SRU", "DAT", "GEN"]);
const CONNECTIVITY = new Set(["EU", "HT", "HH"]);

/** The declared group a field names, else the refusal naming it. */
function groupOf(state: State, rec: Rec, text: string | undefined): { id: number; group: Group } | ReaderIssue {
  const id = integerOf(text);
  const group = id === undefined ? undefined : state.groups.get(id);
  if (id === undefined || !group) return issueAt(rec, "clipboard.record_unknown", REFUSED, TEXT.undeclaredGroup(rec.line, rec.text, text ?? ""));
  return { id, group };
}

function readGroupTypes(state: State, rec: Rec): Step {
  const pairs = readStyPairs(rec);
  if (!Array.isArray(pairs)) return pairs;
  for (const [idText, type] of pairs) {
    const id = integerOf(idText);
    if (id === undefined || id < 1 || id > 999) return fieldInvalid(rec, "sss", idText, "it must be an integer from 1 to 999");
    if (state.groups.has(id)) return fieldInvalid(rec, "sss", idText, "an earlier M  STY entry already declares that S-group id");
    state.groups.set(id, { type });
    state.groupTypes.push(type);
    if (!KEPT_GROUP_TYPES.has(type)) return issueAt(rec, "clipboard.sgroup_unsupported", REFUSED, TEXT.sgroupUnsupported(id, type));
    state.warnings.push({ code: "clipboard.sgroup_not_kept", message: TEXT.sgroupNotKept(id, type) });
  }
  return 0;
}

/** The (field, field) pairs of an S-group pair record, after its count checks. */
function readStyPairs(rec: Rec): [string, string][] | ReaderIssue {
  const count = integerOf(rec.fields[2]);
  if (count === undefined || count < 1 || count > 8) return fieldInvalid(rec, "nn8", rec.fields[2] ?? "", "it must be an integer from 1 to 8");
  const rest = rec.fields.length - 3;
  if (rest !== count * 2) return countEntries(rec, count, count * 2, rest);
  const pairs: [string, string][] = [];
  for (let entry = 0; entry < count; entry += 1) pairs.push([rec.fields[3 + entry * 2]!, rec.fields[4 + entry * 2]!]);
  return pairs;
}

/** `M  SLB`, `M  SST`, `M  SCN`, `M  SPL`: pairs of a declared group and a value. */
function readGroupPairs(state: State, rec: Rec, name: string): Step {
  const pairs = readStyPairs(rec);
  if (!Array.isArray(pairs)) return pairs;
  for (const [idText, value] of pairs) {
    const named = groupOf(state, rec, idText);
    if ("code" in named) return named;
    if (name === "SCN" && !CONNECTIVITY.has(value)) return fieldInvalid(rec, "ttt", value, "it must be EU, HT or HH");
    if (name === "SPL") {
      const parent = groupOf(state, rec, value);
      if ("code" in parent) return parent;
      // No cycles: the parent's own ancestry must never reach the group.
      for (let at: number | undefined = parent.id; at !== undefined; at = state.groups.get(at)?.parent) {
        if (at === named.id) return fieldInvalid(rec, "ppp", value, `S-group ${named.id} cannot be its own ancestor`);
      }
      named.group.parent = parent.id;
    }
  }
  return 0;
}

/** `M  SAL`, `M  SBL`, `M  SPA`: a declared group, a count 1 to 15 and that many atoms or bonds. */
function readGroupMembers(state: State, rec: Rec, name: string): Step {
  const named = groupOf(state, rec, rec.fields[2]);
  if ("code" in named) return named;
  const count = integerOf(rec.fields[3]);
  if (count === undefined || count < 1 || count > 15) return fieldInvalid(rec, "n15", rec.fields[3] ?? "", "it must be an integer from 1 to 15");
  const contained = rec.fields.length - 4;
  if (contained !== count) return countEntries(rec, count, count, contained);
  const bonds = name === "SBL";
  const limit = bonds ? state.block.bonds : state.block.atoms;
  for (const text of rec.fields.slice(4)) {
    const member = integerOf(text);
    if (member === undefined || member < 1 || member > limit) {
      return fieldInvalid(rec, bonds ? "bbb" : "aaa", text, bonds ? `it must be a bond number from 1 to ${limit}` : atomReason(limit));
    }
  }
  return 0;
}

const DAT_RECORDS = new Set(["SDT", "SDD", "SCD", "SED"]);

/**
 * Records whose only checked field is the declared group they name; DAT text stays opaque. The
 * M  SCD lines are optional continuation lines: M  SED alone carries short data, as RDKit writes it.
 */
function readGroupText(state: State, rec: Rec, name: string): Step {
  const named = groupOf(state, rec, rec.fields[2]);
  if ("code" in named) return named;
  if (DAT_RECORDS.has(name) && named.group.type !== "DAT") {
    return issueAt(rec, "clipboard.sgroup_unsupported", REFUSED, TEXT.datRecordOnOtherType(rec.line, rec.text, named.id, named.group.type));
  }
  return 0;
}

/** `M  SDS EXP nn15 sss ...`: the expanded groups. */
function readExpansion(state: State, rec: Rec): Step {
  if (rec.fields[2] !== "EXP") return recordUnknown(rec);
  const count = integerOf(rec.fields[3]);
  if (count === undefined || count < 1 || count > 15) return fieldInvalid(rec, "n15", rec.fields[3] ?? "", "it must be an integer from 1 to 15");
  const contained = rec.fields.length - 4;
  if (contained !== count) return countEntries(rec, count, count, contained);
  for (const text of rec.fields.slice(4)) {
    const named = groupOf(state, rec, text);
    if ("code" in named) return named;
  }
  return 0;
}

const GROUP_TEXT_RECORDS = new Set(["SMT", "SCL", "SDT", "SDD", "SCD", "SED", "SAP", "SBV", "SDI"]);

// ---------------------------------------------------------------------------------------------
// A, V, G and S  SKP

/** `A  aaa` then its text line, which is data whatever it says. */
function readAlias(state: State, rec: Rec): Step {
  const atom = integerOf(rec.fields[1]);
  const textIndex = rec.index + 1;
  if (rec.fields.length !== 2 || !isAtom(state, atom) || textIndex >= state.block.end) return recordUnknown(rec);
  const text = (state.lines[textIndex] ?? "").replace(/\s+$/, "");
  const noted = noteValue(state, rec, "A", atom, text);
  if (typeof noted !== "boolean") return noted;
  if (noted) state.values.aliases.push({ atom, text });
  noteTextLine(state, textIndex, `the A record on line ${rec.line}`);
  return 1;
}

/** `V  aaa text`: an atom value, not kept. */
function readAtomValue(state: State, rec: Rec): Step {
  const text = rec.fields[1] ?? "";
  const atom = integerOf(text);
  if (!isAtom(state, atom)) return fieldInvalid(rec, "aaa", text, atomReason(state.block.atoms));
  state.warnings.push({ code: "clipboard.presentation_field_not_kept", message: TEXT.notKept(atom, "V", rec.fields.slice(2).join(" ")) });
  return 0;
}

/** `G  aaappp` then its text line, which is data whatever it says: a group abbreviation, not kept. */
function readGroupAbbreviation(state: State, rec: Rec): Step {
  if (rec.fields.length !== 3 || rec.index + 1 >= state.block.end) return recordUnknown(rec);
  const atom = integerOf(rec.fields[1]);
  if (!isAtom(state, atom)) return fieldInvalid(rec, "aaa", rec.fields[1]!, atomReason(state.block.atoms));
  if (!isAtom(state, integerOf(rec.fields[2]))) return fieldInvalid(rec, "ppp", rec.fields[2]!, atomReason(state.block.atoms), atom);
  const text = (state.lines[rec.index + 1] ?? "").trim();
  state.warnings.push({ code: "clipboard.presentation_field_not_kept", message: TEXT.notKept(atom, "G", text) });
  noteTextLine(state, rec.index + 1, `the G record on line ${rec.line}`);
  return 1;
}

/**
 * What a line of opaque text looks like, if it looks like a record or a row: a property record (by
 * its name), a counts line, an SD delimiter, an atom row (x and y in their columns, as the table
 * finds an undeclared atom row) or a bond row. The one detector of skip spans and of the Stext, A
 * and G text lines.
 */
function shapeOf(raw: string): { label: string; record: boolean } | undefined {
  if (/^(?:M {2}|A {2}|V {2}|G {2}|S {2}SKP)/.test(raw)) return { label: q(recordOf(raw, 0).fields.slice(0, 2).join("  ")), record: true };
  if (versionColumns(raw) !== undefined) return { label: "a counts line", record: false };
  if (raw.trim() === "$$$$") return { label: "an SD delimiter", record: false };
  if (isAtomShaped(raw)) return { label: "an atom row", record: false };
  if (isBondShaped(raw)) return { label: "a bond row", record: false };
  return undefined;
}

/** A text line (Stext, A, G) is data whatever it says; one that looks like a record or row is warned about by name. */
function noteTextLine(state: State, index: number, owner: string): void {
  const raw = state.lines[index] ?? "";
  const shape = shapeOf(raw);
  if (!shape) return;
  state.warnings.push({
    code: "clipboard.text_line_not_applied",
    message: TEXT.textKept(index + 1, quoteLine(raw), owner, shape.record ? `the ${shape.label} record` : shape.label)
  });
}

/** `S  SKP  nnn`: the next nnn lines are opaque, but may not hide a record or a row. */
function readSkip(state: State, rec: Rec): Step {
  const text = rec.fields[2] ?? "";
  const count = integerOf(text);
  if (rec.fields.length !== 3 || count === undefined || count < 0) {
    return issueAt(rec, "clipboard.v2000_skip_invalid", REFUSED, TEXT.fieldInvalid("S  SKP", "nnn", text, "it must be an integer of 0 or more"), { field: "nnn" });
  }
  const remaining = state.block.end - rec.index - 1;
  if (count > remaining) return issueAt(rec, "clipboard.v2000_skip_invalid", REFUSED, TEXT.skipCount(count, remaining), { field: "nnn" });
  for (let index = rec.index + 1; index <= rec.index + count; index += 1) {
    const shape = shapeOf(state.lines[index] ?? "");
    if (!shape) continue;
    return issueAt(rec, "clipboard.v2000_skip_structural", REFUSED, TEXT.skipStructural(rec.line, shape.label, index + 1));
  }
  return count;
}

// ---------------------------------------------------------------------------------------------
// Stext

/**
 * The Stext entries from the block's start, two lines each: the coordinate line (x and y only,
 * which the table has checked) and a text line, opaque whatever it says. One warning for the block.
 */
function readStext(state: State, entries: number): void {
  state.warnings.push({ code: "clipboard.presentation_field_not_kept", message: TEXT.stextNotKept(entries) });
  for (let entry = 0; entry < entries; entry += 1) {
    noteTextLine(state, state.block.start + entry * 2 + 1, `Stext entry ${entry + 1}`);
  }
}


// ---------------------------------------------------------------------------------------------
// Dispatch

function readMRecord(state: State, rec: Rec): Step {
  if (rec.raw.startsWith("M  V30")) {
    if (rec.raw.trim() === "M  V30 BEGIN CTAB") {
      return issueAt(rec, "clipboard.second_ctab", REFUSED, TEXT.secondCtab(rec.line, rec.text));
    }
    return recordUnknown(rec);
  }
  // The record name stands in columns 4-6, followed by a space or the end of the line.
  const name = rec.raw.slice(3, 6);
  if (rec.fields[0] !== "M" || rec.fields[1] !== name) return recordUnknown(rec);
  switch (name) {
    case "CHG": return readCharges(state, rec);
    case "ISO": return readIsotopes(state, rec);
    case "RAD": return readRadicals(state, rec);
    case "RGP": return readRGroups(state, rec);
    case "ALS": return readAtomList(state, rec);
    case "AAL": return readAttachedAtoms(state, rec);
    case "UNS": return readQueryPairs(state, rec, name);
    case "STY": return readGroupTypes(state, rec);
    case "SLB":
    case "SST":
    case "SCN":
    case "SPL": return readGroupPairs(state, rec, name);
    case "SAL":
    case "SBL":
    case "SPA": return readGroupMembers(state, rec, name);
    case "SDS": return readExpansion(state, rec);
    default:
      if (QUERY_LABELS.has(name)) return readQueryPairs(state, rec, name);
      if (GROUP_TEXT_RECORDS.has(name)) return readGroupText(state, rec, name);
      return recordUnknown(rec);
  }
}

function readRecord(state: State, rec: Rec): Step {
  const { raw } = rec;
  if (raw.startsWith("M  ")) return readMRecord(state, rec);
  if (raw.startsWith("A  ") && rec.fields[0] === "A") return readAlias(state, rec);
  if (raw.startsWith("V  ") && rec.fields[0] === "V") return readAtomValue(state, rec);
  if (raw.startsWith("G  ") && rec.fields[0] === "G") return readGroupAbbreviation(state, rec);
  if (raw.startsWith("S  SKP") && rec.fields[0] === "S" && rec.fields[1] === "SKP") return readSkip(state, rec);
  if (versionColumns(raw) !== undefined) return issueAt(rec, "clipboard.multiple_ctabs", "", TEXT.multipleCtabs);
  return recordUnknown(rec);
}

/** The property reading, with the frame facts learned so far also on a refusal. */
export type V2000PropertyOutcome = V2000PropertyReading;

function frameOf(state: State): Partial<FrameFacts> {
  return { groupTypes: [...state.groupTypes], ...(state.queries ? { queries: true } : {}) };
}

/** A line of plain ASCII spaces, or empty: nothing to read. */
const isBlank = (raw: string): boolean => /^ *$/.test(raw);

/**
 * Reads the V2000 property block `[block.start, block.end)` in line order: its `block.stext` Stext
 * lines first, then the values the table applies, the warnings, and the frame facts; the first
 * refusal wins.
 */
export function readV2000Properties(lines: readonly string[], block: V2000PropertyBlock): V2000PropertyOutcome {
  const state: State = {
    lines,
    block,
    values: emptyV2000PropertyValues(),
    warnings: [],
    groupTypes: [],
    queries: false,
    groups: new Map(),
    seen: new Map()
  };
  const stext = Math.max(0, Math.min(block.stext ?? 0, block.end - block.start));
  // Two lines per entry: a lone last line (only from a caller other than the table) is no entry, so it is refused.
  if (stext % 2 === 1) return { issue: recordUnknown(recordOf(lines[block.start + stext - 1] ?? "", block.start + stext - 1)), frame: frameOf(state) };
  if (stext > 0) readStext(state, stext / 2);
  for (let index = block.start + stext; index < block.end; index += 1) {
    const raw = lines[index] ?? "";
    if (isBlank(raw)) continue;
    const step = readRecord(state, recordOf(raw, index));
    if (typeof step !== "number") return { issue: step, frame: frameOf(state) };
    index += step;
  }
  return { values: state.values, warnings: state.warnings, frame: frameOf(state) };
}
