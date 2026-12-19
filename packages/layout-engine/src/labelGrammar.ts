// The atom-label grammar: what a label's text means — an element, one heavy atom spelled with its
// hydrogens, a table abbreviation or an element carrying them, a placeholder, a bare formula, or
// unrecognized text. Pure text in, reading out: no geometry and no document. It lives in
// layout-engine so the drawn label can place and turn a group by the same reading the chemistry
// uses: one implementation (AGENTS.md §9). `@chemdraft/document-workflow-core` re-exports every
// name and keeps what is built on the reading: valence verdicts, validation and expansion.

import {
  abbreviationBondedSpellings,
  abbreviationForBondedElementLabel,
  abbreviationForLabel,
  schemeSodiumHydroxideAbbreviation,
  abbreviationSpellings,
  abbreviationSpellingSuggestion,
  isBondedGenericAtomLabel,
  isGenericAtomLabel,
  type AbbreviationDefinition
} from "@chemdraft/template-library";

import {
  nativeAtomChargeIsExpressible,
  nativeElementFromAtomLabel,
  nativeElementSymbols,
  normalizeNativeAtomElementLabel,
  type NativeElementSymbol
} from "./valence";

export const nativeAtomValence: Partial<Record<NativeElementSymbol, number>> = {
  H: 1,
  B: 3,
  C: 4,
  N: 3,
  O: 2,
  F: 1,
  Al: 3,
  Si: 4,
  P: 3,
  S: 2,
  Cl: 1,
  Ge: 4,
  As: 3,
  Se: 2,
  Br: 1,
  Sn: 4,
  Te: 2,
  I: 1
};

export const nativeAtomMaxValence: Partial<Record<NativeElementSymbol, number>> = {
  H: 1,
  B: 4,
  C: 4,
  N: 4,
  O: 3,
  F: 1,
  Al: 4,
  Si: 4,
  P: 5,
  S: 6,
  // The heavy halogens reach the hypervalent I(III)/I(V)/I(VII) family — periodinanes and
  // PhI(OAc)2 are everyday reagents, not drawing errors.
  Cl: 7,
  Ge: 4,
  As: 5,
  Se: 6,
  Br: 7,
  Sn: 4,
  Te: 6,
  I: 7
};

/** What a label spells when it names a group. */
export type NativeLabelGroup =
  | {
      kind: "abbreviation";
      label: string;
      definition: AbbreviationDefinition;
    }
  | {
      /** One element carrying stated hydrogens and abbreviations, all bonded to it: "NMe2", "CH2Ph". */
      kind: "composite";
      label: string;
      head: string;
      hydrogens: number;
      /** One entry per substituent, repeated for a count: "NMe2" lists Me twice. */
      substituents: readonly AbbreviationDefinition[];
    };

/** The atom a group's label bonds connect to, as the group itself defines it. */
export interface NativeLabelGroupAttachment {
  element: string;
  /** Valence the attachment atom already uses inside the group: its bonds there plus its hydrogens. */
  internalValence: number;
  /** Formal charge the attachment atom carries inside the group (nitro's N⁺). */
  charge: number;
  /** The free valence the table states; a composite's follows from its head instead. */
  declaredAttachmentCount?: number;
}

export function nativeLabelGroupAttachment(group: NativeLabelGroup): NativeLabelGroupAttachment {
  if (group.kind === "composite") {
    return { element: group.head, internalValence: group.hydrogens + group.substituents.length, charge: 0 };
  }
  const { definition } = group;
  const attachment = definition.atoms[0]!;
  const bondValence = definition.bonds
    .filter(([from, to]) => from === 0 || to === 0)
    .reduce((sum, [, , order]) => sum + order, 0);
  return {
    element: attachment.element,
    internalValence: bondValence + attachment.hydrogens,
    charge: attachment.charge ?? 0,
    declaredAttachmentCount: definition.attachmentCount
  };
}

/** How an atom label reads. `nativeAtomLabelReading` tries the readings in this order. */
export type NativeAtomLabelReading =
  /** An element symbol, matched ignoring case ("cl" is chlorine). */
  | { kind: "element"; element: NativeElementSymbol }
  /** Deuterium or tritium. */
  | { kind: "heavy-hydrogen"; element: "D" | "T" }
  /** One heavy element and the hydrogens it states: "OH", "NH2", "CH3". */
  | { kind: "spelled"; element: NativeElementSymbol; hydrogens: number }
  /** A table abbreviation ("OMe") or an element carrying them ("NMe2"); case-sensitive. */
  | { kind: "group"; group: NativeLabelGroup }
  /** A deliberate placeholder ("R", "X", "?"): no structure, and not a mistake. */
  | { kind: "generic" }
  /** A condensed formula with no connectivity the app can read ("CONH2"): counted, never checked. */
  | { kind: "formula"; counts: ReadonlyMap<string, number> }
  /** None of the above ("Ome"): text, not structure, and flagged as such. */
  | { kind: "unrecognized"; suggestion?: string };

/** What the label's atom is attached to, where a reading depends on it. */
export interface NativeAtomLabelContext {
  /** The atom has at least one bond. Decides "Ar": aryl when bonded, argon when not. */
  bonded?: boolean;
  /** Explicit scheme-created abbreviation; never inferred from typed text. */
  schemeAbbreviation?: "NaOH";
  /**
   * The label was entered as text — typed in the label editor or text tool, or a file's text label —
   * rather than stored as an element of a structure. Only a typed "Ar", "Ac", "Pr" or "Ts" means a
   * group: an element read from a molfile, a SMILES or a numeric CDXML `Element` stays that
   * element even on a bond, so a real Ac–Cl bond is never acetyl chloride. Callers reading a stored
   * atom pass its `labelLiteral`; omitted, it counts as typed (a label someone is typing now).
   */
  typed?: boolean;
  /** A stored atom's `labelAsGroup`: a typed bonded spelling so marked is its table group even with no bond. */
  labelAsGroup?: boolean;
  /**
   * The side of the label its bonds reach: "right" when every bonded neighbour lies to the label's
   * right, the same test that draws a hydroxyl as "HO". A cyano label reads from its left end, so
   * with its bond on the right it means the other isomer — "CN–R" isocyano, "SCN–R" an
   * isothiocyanate, "OCN–R" an isocyanate — and is declined to a bare formula instead
   * (`sideDependentSpellings`). Unset reads the label left to right, as written for a bond on its left.
   * Callers reading a stored atom pass `nativeLabelBondSide`.
   */
  bondSide?: "left" | "right";
}

/**
 * Whether a label's meaning depends on the side its bond comes from: cyano ("CN") and the
 * composites ending in it ("SCN", "OCN", "CH2CN") read as their cyano group with the bond on the
 * left and as a bare formula with it on the right (`sideDependentSpellings`).
 */
export function nativeLabelReadingDependsOnBondSide(label: string): boolean {
  return nativeAtomLabelReading(label, { bondSide: "left" }).kind === "group" &&
    nativeAtomLabelReading(label, { bondSide: "right" }).kind !== "group";
}

export const TypedAcyliumLabel = "Ac";

/** Whether a typed label's own charge makes it the acylium ion whose atom stores `labelAsGroup`. */
export function nativeTypedLabelIsAcylium(label: string, ownCharge: number): boolean {
  return label.trim() === TypedAcyliumLabel && ownCharge === 1;
}

/**
 * What an atom label means to the chemistry. Elements win over everything (so an unmarked "Ac" is
 * actinium, never acetyl); then the abbreviation table, then one heavy element with its hydrogens,
 * then an element carrying abbreviations, then deliberate placeholders, then a bare condensed
 * formula. Abbreviation matching is case-sensitive (owner decision, 2026-10-10): "OMe" is methoxy,
 * "Ome" is unrecognized text — the suggestion names "OMe" so the message can say so.
 *
 * The exceptions to "elements first" are labels chemists write on bonds that are also element
 * symbols. Typed on an atom with bonds, "Ar" is aryl (a generic placeholder), and "Ac", "Pr" and
 * "Ts" are acetyl, n-propyl and tosyl (the table's `bondedSpellings`). A stored `labelAsGroup`
 * keeps that group reading with no bond. Otherwise an unbonded one, or one that came from a
 * structure rather than typed text (`context.typed: false`), is the element: argon, actinium,
 * praseodymium, tennessine. Exact case only.
 */
export function nativeAtomLabelReading(label: string, context: NativeAtomLabelContext = {}): NativeAtomLabelReading {
  const trimmed = label.trim();
  if (trimmed === "D" || trimmed === "T") {
    return { kind: "heavy-hydrogen", element: trimmed };
  }
  if (context.bonded === true && context.typed !== false) {
    if (isBondedGenericAtomLabel(trimmed)) {
      return { kind: "generic" };
    }
    // "Ac", "Pr", "Ts" on a bond are acetyl, n-propyl and tosyl, never actinium, praseodymium or
    // tennessine; without a bond or stored group marker, they fall through to their elements below.
    const bondedGroup = abbreviationForBondedElementLabel(trimmed);
    if (bondedGroup) {
      return { kind: "group", group: { kind: "abbreviation", label: trimmed, definition: bondedGroup } };
    }
  }
  if (context.labelAsGroup === true && context.typed !== false) {
    const storedGroup = abbreviationForBondedElementLabel(trimmed);
    if (storedGroup) {
      return { kind: "group", group: { kind: "abbreviation", label: trimmed, definition: storedGroup } };
    }
  }
  const element = nativeElementFromAtomLabel(trimmed);
  if (element) {
    return { kind: "element", element };
  }
  const definition = !context.typed && trimmed === context.schemeAbbreviation
    ? schemeSodiumHydroxideAbbreviation : abbreviationForLabel(trimmed);
  if (definition && !(context.bondSide === "right" && sideDependentSpellings.has(trimmed))) {
    return { kind: "group", group: { kind: "abbreviation", label: trimmed, definition } };
  }
  const spelled = nativeSingleHeavyElementLabelValence(trimmed);
  if (spelled) {
    return { kind: "spelled", ...spelled };
  }
  const composite = nativeCompositeLabelGroup(trimmed, context.bondSide);
  if (composite) {
    return { kind: "group", group: composite };
  }
  // A blank label only exists mid-edit; it is not a claim about chemistry.
  if (trimmed.length === 0 || isGenericAtomLabel(trimmed)) {
    return { kind: "generic" };
  }
  const counts = parseCondensedLabelFormula(trimmed);
  if (counts) {
    return { kind: "formula", counts };
  }
  const suggestion = abbreviationSpellingSuggestion(trimmed);
  return { kind: "unrecognized", ...(suggestion ? { suggestion } : {}) };
}

/** Superscript digits, superscript signs and the minus sign, read as the plain characters they show. */
const plainChargeCharacters: Readonly<Record<string, string>> = {
  "\u2070": "0", "\u00B9": "1", "\u00B2": "2", "\u00B3": "3", "\u2074": "4",
  "\u2075": "5", "\u2076": "6", "\u2077": "7", "\u2078": "8", "\u2079": "9",
  "\u207A": "+", "\u207B": "-", "\u2212": "-"
};

/**
 * A label that is exactly one element symbol, in its exact case, with an optional formal charge
 * written after it: "Zn", "Zn2+", "Zn+2", "Fe3+", "Cl-", "Na+", or the same with superscript
 * characters ("Zn²⁺") or a minus sign ("Cl−"). The charge is a sign with at most one digit, 1 to 9,
 * on either side of it; a missing digit means 1. Anything else is undefined: words, formulas
 * ("H2O", "OH-", "NH4+"), abbreviations ("OMe"), a lower-case symbol ("zn"), an unknown symbol
 * ("Xx"), a doubled or zero charge ("Zn++", "Zn0+"), surrounding or inner whitespace, and a charge
 * the element's octet cannot hold ("C5+", "H2+"; `nativeAtomChargeIsExpressible`).
 *
 * The element part is the same exact-case test a finished text box has always passed to become an
 * atom (`nativeElementFromAtomLabel(label) === label`), so a lone "Zn" reads the same with or
 * without this. The charge is split by `nativeTypedChargedLabel`, so a digit after "H" is a
 * hydrogen count, never a charge: "H2+" is not hydrogen with charge 2+. A typed "Ac+" is the
 * acylium ion, a group, not actinium(+1), so it is undefined here; "Ac3+" is actinium.
 */
export function nativeElementWithChargeLabel(
  label: string
): { element: NativeElementSymbol; charge: number } | undefined {
  if (label.length === 0 || /\s/.test(label)) return undefined;
  const element = nativeElementFromAtomLabel(label);
  if (element && element === label) return { element, charge: 0 };
  const typed = nativeTypedChargedLabel(label);
  return typed?.reading.kind === "element" ? { element: typed.reading.element, charge: typed.charge } : undefined;
}

/** Typed label text split into the label an atom stores and the formal charge written after it. */
export interface NativeTypedChargedLabel {
  /** The text the atom stores: the element symbol ("Zn") or the spelled label ("NH3"). */
  label: string;
  /** The atom's own formal charge; never 0. */
  charge: number;
  /** The index in the text read where the charge begins: the index text-box runs use. */
  chargeStart: number;
  /** How `label` reads. "group" only for the acylium ion, a typed "Ac+" (`nativeTypedLabelIsAcylium`). */
  reading: Extract<NativeAtomLabelReading, { kind: "element" | "spelled" | "group" }>;
}

/**
 * Typed atom-label text that writes its own nonzero formal charge after the label, or undefined.
 * The label is one element symbol in its exact case ("Zn2+", "Zn+2", "Cl-", "N+") or one heavy
 * atom spelled with at least one hydrogen ("NH3+", "NH4+", "OH-", "H3N+", "H3O+"); superscript
 * digits and signs and the minus sign read as the plain characters they show ("NH3⁺", "OH−").
 * The charge is a sign with at most one digit, 1 to 9, on either side of it; a missing digit
 * means 1. A digit straight after "H" or after another digit is a count that belongs to the label,
 * so "NH3+" is NH3 with charge +1 and "OH2+" is OH2 with +1, never NH with +3. One element symbol
 * reads as a group: "Ac+" is the acylium ion, the acetyl group with its own +1, as the atom's stored
 * `labelAsGroup` marker reads it (`nativeTypedLabelIsAcylium`); "Ac3+" and "Ac-" stay actinium. Everything else is
 * refused: whitespace anywhere, groups ("OMe-", "NMe3+": the owner keeps the OMe- badge), lower
 * case ("nh3+"), a doubled or zero charge, and a charge the element's octet cannot hold ("C5+";
 * `nativeAtomChargeIsExpressible`). The charge is the atom's own formal charge, never a charge mark.
 *
 * For 1.3: typed group shortcuts and the valence badge call this to split a typed charge.
 */
export function nativeTypedChargedLabel(label: string): NativeTypedChargedLabel | undefined {
  if (label.length === 0 || /\s/.test(label)) return undefined;
  // Each character maps to exactly one, so an index in `plain` is the same index in `label`.
  const plain = Array.from(label, character => plainChargeCharacters[character] ?? character).join("");
  const suffix = /(?:([1-9])([+-])|([+-])([1-9])?)$/.exec(plain);
  if (!suffix) return undefined;
  let chargeStart = suffix.index;
  let charge: number;
  if (suffix[1] !== undefined) {
    const sign = suffix[2] === "-" ? -1 : 1;
    const before = plain[chargeStart - 1];
    if (before !== undefined && /[H0-9]/.test(before)) {
      // "NH3+", "OH2+": the digit counts hydrogens, so the charge is the bare sign.
      chargeStart += 1;
      charge = sign;
    } else {
      charge = sign * Number(suffix[1]);
    }
  } else {
    charge = (suffix[3] === "-" ? -1 : 1) * Number(suffix[4] ?? 1);
  }
  const stored = label.slice(0, chargeStart);
  const reading = typedChargedLabelReading(stored);
  if (!reading || !nativeAtomChargeIsExpressible(reading.element, charge)) return undefined;
  if (reading.kind === "element") {
    // A typed "Ac+" is the acylium ion: the acetyl group carrying its own +1 (owner, 2026-12-08).
    const group = nativeAtomLabelReading(stored, { typed: true, labelAsGroup: nativeTypedLabelIsAcylium(stored, charge) });
    if (group.kind === "group") return { label: stored, charge, chargeStart, reading: group };
  }
  return { label: stored, charge, chargeStart, reading };
}

/** An element symbol in its exact case, or one heavy atom spelled with at least one hydrogen. */
function typedChargedLabelReading(
  label: string
): Extract<NativeAtomLabelReading, { kind: "element" | "spelled" }> | undefined {
  const element = nativeElementFromAtomLabel(label);
  if (element && element === label) return { kind: "element", element };
  const spelled = nativeSingleHeavyElementLabelValence(label);
  return spelled && spelled.hydrogens > 0 && Number.isSafeInteger(spelled.hydrogens)
    ? { kind: "spelled", ...spelled }
    : undefined;
}

/**
 * What relabelling an existing atom with typed label text sets: its element text and formal charge.
 * 1. Text with a charge of its own (`nativeTypedChargedLabel`: "Zn2+", "Zn+2", "Fe3+", "Cl-", "Na+",
 *    "N+", "NH3+", "NH4+", "OH-", "H3N+", plain or superscript) sets that label and exactly that
 *    charge, whatever the atom had: the typed charge wins (owner, 2026-11-28). For an element symbol
 *    that is the atom the same text makes as a free text box.
 * 2. One heavy atom spelled with at least one hydrogen and no charge ("OH", "NH3") states the whole
 *    group, so its own charge is 0: it takes `markCharge`, the share of the atom's charge its charge
 *    marks hold, which stays with the marks (owner, 2026-12-08: OH typed over O- is neutral).
 * 3. Any other text keeps today's relabel: the label normalized as before
 *    (`normalizeNativeAtomElementLabel`: "n" is N, "Xx" and "OMe" stay as typed) and the charge the
 *    atom had when the edit began (`startCharge`), so "O" typed over an N+ gives O+ as it always has,
 *    and a label draft that drops its charge again ("Zn2+" back to "Zn") returns to that starting
 *    charge rather than keep a charge no longer in the text.
 */
export function nativeRelabelElementAndCharge(
  label: string,
  startCharge: number,
  markCharge = 0
): { element: string; formalCharge: number } {
  const charged = nativeTypedChargedLabel(label.trim());
  if (charged) return { element: charged.label, formalCharge: charged.charge };
  const element = normalizeNativeAtomElementLabel(label);
  return { element, formalCharge: spelledUnchargedLabel(element) ? markCharge : startCharge };
}

/**
 * Whether relabeling with this text sets the atom's own charge rather than keeping it: text with a
 * typed charge, or a spelled group with no charge (rules 1 and 2 of `nativeRelabelElementAndCharge`).
 * `label` is trimmed first, so an untrimmed draft reads the same.
 */
export function nativeTypedLabelSetsCharge(label: string): boolean {
  const trimmed = label.trim();
  return nativeTypedChargedLabel(trimmed) !== undefined ||
    spelledUnchargedLabel(normalizeNativeAtomElementLabel(trimmed));
}

/** A normalized label that is one heavy atom spelled with at least one hydrogen ("OH", "NH3"). */
function spelledUnchargedLabel(label: string): boolean {
  return label.length > 0 && typedChargedLabelReading(label)?.kind === "spelled";
}

/** One-letter halogens, never split off a two-letter symbol to head a composite. */
const splitHeadHalogens: ReadonlySet<string> = new Set(["F", "I"]);

/** Every spelling a composite's substituent can take, longest first: "CO2Me" before "Me". */
const compositeTokenSpellings: readonly string[] = [...abbreviationSpellings, ...abbreviationBondedSpellings]
  .sort((left, right) => right.length - left.length || left.localeCompare(right));

const hoverLabelTokens = [...compositeTokenSpellings, ...nativeElementSymbols];
const longestHoverLabelToken = Math.max(...hoverLabelTokens.map(token => token.length));

/**
 * Resolve hover typing through the ordinary grammar and table. Hover keys supply an implicit
 * initial capital; that must not turn n,o into the exact element symbol No. The grammar's
 * existing case-folding exceptions decide these ambiguous symbols. Explicit label-tool typing
 * still accepts every element in its exact case.
 *
 * Lower-case continuation can complete a known spelling (o,m,e -> OMe, o,b,n -> OBn). Every
 * candidate is checked by the ordinary grammar; this adds no second definition of a formula or
 * composite. Explicit capitals are retained, so CF3 cannot become Cf3.
 */
export function nativeHoverAtomLabelCompletion(label: string): string | undefined {
  if (!label.trim()) return undefined;
  const matchesTypedCase = (typed: string, canonical: string) => typed.toLowerCase() === canonical.toLowerCase() &&
    ![...typed].some((letter, at) => /[A-Z]/.test(letter) && canonical[at] !== letter);
  const spelling = compositeTokenSpellings.find(token => matchesTypedCase(label, token));
  if (spelling) return spelling;
  const reading = nativeAtomLabelReading(label, { bonded: true });
  if (reading.kind === "element" && !nativeElementFromAtomLabel(label.toLowerCase())) return undefined;
  const ambiguousFormula = reading.kind === "formula" &&
    [...reading.counts.keys()].some(element => !nativeElementFromAtomLabel(element.toLowerCase()));
  if (reading.kind !== "unrecognized" && !ambiguousFormula) return label;

  const candidatesAt = new Map<number, string[]>([[label.length, [""]]]);
  for (let index = label.length - 1; index >= 0; index -= 1) {
    const candidates: string[] = [];
    for (const token of hoverLabelTokens) {
      const typed = label.slice(index, index + token.length);
      if (!matchesTypedCase(typed, token)) continue;
      const digits = /^\d*/.exec(label.slice(index + token.length))![0];
      for (const tail of candidatesAt.get(index + token.length + digits.length) ?? []) {
        candidates.push(token + digits + tail);
        // Bound work on unusually long or ambiguous text.
        if (candidates.length >= 32) break;
      }
      if (candidates.length >= 32) break;
    }
    candidatesAt.set(index, candidates);
  }
  return candidatesAt.get(0)?.find(candidate => {
    const result = nativeAtomLabelReading(candidate, { bonded: true });
    return result.kind !== "unrecognized" &&
      (result.kind !== "formula" || /\d/.test(label)) &&
      (result.kind !== "formula" || [...result.counts.keys()].every(element => nativeElementFromAtomLabel(element.toLowerCase()))) &&
      (result.kind !== "element" || nativeElementFromAtomLabel(candidate.toLowerCase()) !== undefined);
  });
}

/** Whether the pending hover text is complete or can still finish a grammar/table token. */
export function nativeHoverAtomLabelCanContinue(label: string): boolean {
  if (!label.trim()) return true;
  if (nativeHoverAtomLabelCompletion(label) !== undefined) return true;
  for (let start = Math.max(0, label.length - longestHoverLabelToken + 1); start < label.length; start += 1) {
    const tail = label.slice(start).toLowerCase();
    for (const token of hoverLabelTokens) {
      if (token.length > tail.length && token.toLowerCase().startsWith(tail) &&
        nativeHoverAtomLabelCompletion(label + token.slice(tail.length)) !== undefined) return true;
    }
  }
  return false;
}

/**
 * Spellings whose meaning depends on which end faces the bond. Cyano is "CN" with its C toward the
 * bond, so it is read only where that holds: as the whole label or the last token after its head
 * ("SCN", "CH2CN"), and only when the bond does not come from the label's right. Written before
 * its head ("CNO", "CNS", "CNCH2") or with its bond on the right ("CN–R", "SCN–R"), its N faces
 * the bond — isocyano, isothiocyanate, isocyanate — so the label stays a bare formula rather than
 * become the wrong isomer.
 */
const sideDependentSpellings: ReadonlySet<string> = new Set(["CN"]);

/**
 * An element carrying abbreviations, read the way chemists write one: "NMe2", "NHBoc", "OTBS",
 * "CH2Ph", "SiMe3", and right-to-left for a bond on the label's right ("Me2N", "BocHN", "PhCH2").
 * Exactly one heavy element — the head, which every bond to the label reaches — any hydrogens,
 * and at least one table abbreviation, each bonded to the head. Tokens are matched case-sensitively,
 * abbreviations first (longest spelling wins), so "OMe" inside "CH2OMe" is methoxy, not O + "Me".
 *
 * Not read as a group: a second heavy element ("SO2Ph"), a count on the head ("C2H4Ph"), and a
 * head written directly before "O" ("COEt", "SOMe") — there the O is conventionally an oxo group,
 * C(=O)Et, which this grammar does not model; reading it as C–OEt would invent a different
 * structure, so the label stays unrecognized instead. Nor is a side-dependent spelling ("CN") read
 * anywhere but last, after its head, or at all with the bond on the label's right
 * (`sideDependentSpellings`).
 *
 * A substituent in a composite is bonded to the head by definition, so the bonded-only spellings
 * count as groups here: "NHAc" is an acetamide N, "OTs" a tosylate O, "NPr2" a dipropylamino N.
 */
function nativeCompositeLabelGroup(label: string, bondSide?: "left" | "right"): NativeLabelGroup | undefined {
  return readCompositeLabel(label, bondSide)?.group;
}

/**
 * `nativeCompositeLabelGroup`, also returning the label's tokens in the order they were read, each
 * with its count: "NHBoc" is ["N", "H", "Boc"], "NMe2" is ["N", "Me2"]. The drawn label reverses them
 * for a bond on its right ("BocHN", "Me2N").
 */
function readCompositeLabel(
  label: string,
  bondSide?: "left" | "right"
): { group: NativeLabelGroup; tokens: string[] } | undefined {
  let head: NativeElementSymbol | undefined;
  let headEnd = -1;
  let hydrogens = 0;
  const substituents: AbbreviationDefinition[] = [];
  const tokens: string[] = [];
  let index = 0;
  const readCount = (): number | undefined => {
    const digits = /^\d*/.exec(label.slice(index))![0];
    index += digits.length;
    if (digits.length === 0) return 1;
    const count = Number(digits);
    return count >= 1 && count <= 4 ? count : undefined;
  };
  while (index < label.length) {
    const tokenStart = index;
    const spelling = compositeTokenSpellings.find((candidate) => label.startsWith(candidate, index));
    if (spelling) {
      if (index === headEnd && spelling.startsWith("O")) return undefined;
      index += spelling.length;
      const definition = (abbreviationForLabel(spelling) ?? abbreviationForBondedElementLabel(spelling))!;
      const count = readCount();
      if (count === undefined || definition.attachmentCount !== 1) return undefined;
      if (
        sideDependentSpellings.has(spelling) &&
        (head === undefined || index < label.length || bondSide === "right")
      ) return undefined;
      for (let copy = 0; copy < count; copy += 1) substituents.push(definition);
      tokens.push(label.slice(tokenStart, index));
      continue;
    }
    // An element symbol in its own case; the second letter must be lower case, so "NMe" is N + Me.
    // A lower-case letter that starts an abbreviation belongs to it, not to the symbol, when the
    // two letters could not be a head anyway: "NiPr2" is N + iPr + iPr (nickel has no covalent
    // valence to carry them), "PtBu2" is P + tBu + tBu, and "OtBu" is O + tBu ("Ot" is no element).
    // A symbol that can be a head keeps both letters: "SnMe3" is tin and "SiPr3" silicon, never
    // S + nMe or S + iPr. Nor is a halogen ever the split head: "InBu3" would otherwise become
    // iodine carrying three butyls, which reads as a valid λ3-iodane instead of indium.
    let symbol = /^[A-Z][a-z]?/.exec(label.slice(index))?.[0];
    if (
      symbol?.length === 2 &&
      nativeAtomValence[symbol as NativeElementSymbol] === undefined &&
      !splitHeadHalogens.has(symbol.slice(0, 1)) &&
      compositeTokenSpellings.some((candidate) => /^[a-z]/.test(candidate) && label.startsWith(candidate, index + 1))
    ) {
      symbol = symbol.slice(0, 1);
    }
    const symbolElement = symbol ? nativeElementFromAtomLabel(symbol) : undefined;
    if (!symbol || symbolElement !== symbol) return undefined;
    if (index === headEnd && symbol === "O") return undefined;
    index += symbol.length;
    const count = readCount();
    if (count === undefined) return undefined;
    tokens.push(label.slice(tokenStart, index));
    if (symbolElement === "H") {
      hydrogens += count;
      continue;
    }
    if (head !== undefined || count !== 1 || nativeAtomValence[symbolElement] === undefined) return undefined;
    head = symbolElement;
    headEnd = index;
  }
  return head !== undefined && substituents.length > 0
    ? { group: { kind: "composite", label, head, hydrogens, substituents }, tokens }
    : undefined;
}

/**
 * Parse an arbitrary atom label as a condensed formula of known elements ("CH3" → C1 H3,
 * "CO2H" → C1 O2 H1). Undefined when any token is not a plain element symbol ("OMe", "Ph",
 * "R1"). Groups are read before this ever runs (`nativeAtomLabelReading`), so "OAc" is acetoxy
 * from the abbreviation table, not O + Ac.
 *
 * Honest limitation: a label that is NOT a known group but DOES tokenize into element symbols
 * is counted as those elements, so a group the table lacks whose spelling collides with element
 * symbols is miscounted — "Ts" reads as tennessine, "Pr" as praseodymium, "NHAc" as N + H +
 * actinium. Valence never consults this parse (`nativeSingleHeavyElementLabelValence` applies
 * its own stricter check).
 */
export function parseCondensedLabelFormula(label: string): Map<string, number> | undefined {
  const trimmed = label.trim();
  if (!/^(?:[A-Z][a-z]?\d*)+$/.test(trimmed)) {
    return undefined;
  }

  const counts = new Map<string, number>();
  for (const token of trimmed.matchAll(/([A-Z][a-z]?)(\d*)/g)) {
    if (!token[1]) {
      continue;
    }
    const element = nativeElementFromAtomLabel(token[1]);
    if (!element) {
      return undefined;
    }
    counts.set(element, (counts.get(element) ?? 0) + (token[2] ? Number(token[2]) : 1));
  }

  return counts.size > 0 ? counts : undefined;
}

/** One capitalised word of a label's text (`nativeLabelWords`). */
export interface NativeLabelWord {
  /** Where it lies in the text, as UTF-16 indices: `start` up to, not including, `end`. */
  start: number;
  end: number;
  /** Whether it spells one element symbol in its exact case (`nativeElementFromAtomLabel`). */
  element: boolean;
}

/**
 * The capitalised words of a label's text, in order: a capital and the lower-case letters after it, each
 * marked where it is one element symbol in its exact case. "Ag" and "Cl" are symbols; "OH" is the symbols "O"
 * and "H"; "NMe2" is the symbol "N" and the name "Me"; "Ph" and "Boc" are names. `counts(index)`, where given,
 * says which characters can be part of a word (a file may set a letter as a subscript or superscript): any
 * other character ends the word before it and starts none. Text only: what the words mean as a group is
 * `nativeAtomLabelReading`'s.
 */
export function nativeLabelWords(text: string, counts: (index: number) => boolean = () => true): NativeLabelWord[] {
  const words: NativeLabelWord[] = [];
  for (let index = 0; index < text.length; index++) {
    if (!/[A-Z]/.test(text[index]!) || !counts(index)) continue;
    let end = index + 1;
    while (end < text.length && /[a-z]/.test(text[end]!) && counts(end)) end++;
    const word = text.slice(index, end);
    words.push({ start: index, end, element: nativeElementFromAtomLabel(word) === word });
    index = end - 1;
  }
  return words;
}

/**
 * Read a condensed label as ONE heavy element plus its spelled hydrogens ("NH2" → N + 2,
 * "OH" → O + 1). Undefined for anything else — multiple heavy atoms, abbreviations, pure-H
 * labels — which stay unchecked superatoms.
 */
export function nativeSingleHeavyElementLabelValence(
  label: string
): { element: NativeElementSymbol; hydrogens: number } | undefined {
  const counts = parseCondensedLabelFormula(label);
  if (!counts) {
    return undefined;
  }

  const heavyElements = [...counts.keys()].filter((element) => element !== "H");
  const heavy = heavyElements[0];
  if (heavyElements.length !== 1 || counts.get(heavy) !== 1) {
    return undefined;
  }
  const element = heavy as NativeElementSymbol;
  if (nativeAtomValence[element] === undefined || nativeAtomMaxValence[element] === undefined) {
    return undefined;
  }

  return { element, hydrogens: counts.get("H") ?? 0 };
}

/** The characters of a drawn group label that sit on its atom: its first or last `length`. */
export interface AtomLabelAnchor {
  side: "start" | "end";
  length: number;
  /**
   * Set only on a terminal ammonium drawn "H3N+" with its one bond on its right, under automatic
   * alignment and placement (layout-engine's `nonElementAtomLabelPlacement`): the unit direction from
   * the atom to its bonded neighbour. The layout keeps the sign clear of that bond and clips the bond
   * against the body alone. Display only; every other anchored label leaves it unset.
   *
   * `strokes`, when the molecule is known (layout-engine's `planMoleculeAtomLabels`): every stroke the
   * bond draws, relative to the atom, as the renderer draws it (each line of a double or triple bond,
   * a bold band at its resolved width), each with the half-width of its ink. The sign clears these as
   * well as the default band. Unset (the live Spin 3D overlay, which knows only projected neighbours),
   * the default band alone.
   */
  chargeClearOfBond?: {
    x: number;
    y: number;
    strokes?: readonly { x1: number; y1: number; x2: number; y2: number; halfWidth: number }[];
  };
}

/**
 * How a group label is drawn when its bond comes from `bondSide` (the side test that draws a hydroxyl
 * as "HO"): the text, and which of its characters sit on the atom. The label is read with
 * `readingSide`, the side its chemistry was recorded with (`MoleculeAtom.labelBondSide`), which is
 * `bondSide` unless the drawing has since put its bond on the other side.
 *
 * The atom the group's bonds reach (`nativeLabelGroupAttachment`) sits on the atom when the label
 * spells it at the end its bond comes from: the O of "OMe", the C of "CO2Me", the N of "NHBoc". A
 * label that spells it at the far end is drawn turned round, token by token ("MeO", "MeO2C",
 * "BocHN", "Me2N"), but only when the turned text reads as the same group: "SCN" is never drawn
 * "CNS", and "COMe", whose reversal would read as something else, stays as typed. A label that does
 * not spell its attachment ("Ph", "Boc", "TMS"), or that cannot be turned, puts the letter nearest the
 * bond on the atom. Undefined for a label that is not a group, or whose bond-end character is not a
 * letter: those keep the centred layout.
 *
 * Display only. The stored label, and what it means, never change.
 */
export function nativeGroupLabelDisplay(
  label: string,
  bondSide: "left" | "right",
  readingSide: "left" | "right" = bondSide
): { text: string; anchor: AtomLabelAnchor } | undefined {
  const reading = nativeAtomLabelReading(label, { bonded: true, bondSide: readingSide });
  if (reading.kind !== "group") return undefined;
  const wanted = bondSide === "right" ? "end" : "start";
  const symbol = nativeLabelGroupAttachment(reading.group).element;
  if (readingSide === "left" && bondSide === "right" && nativeLabelReadingDependsOnBondSide(label)) {
    const turned = turnedCyanoLabel(label, reading.group);
    return turned === undefined ? undefined : { text: turned, anchor: { side: wanted, length: symbol.length } };
  }
  const spelledAt = spelledAttachmentEnd(label, symbol);
  if (spelledAt === wanted) {
    return { text: label, anchor: { side: wanted, length: symbol.length } };
  }
  if (spelledAt !== undefined) {
    const turned = turnedGroupLabel(label, reading.group, symbol, wanted, bondSide);
    if (turned !== undefined) {
      return { text: turned, anchor: { side: wanted, length: symbol.length } };
    }
  }
  const bondEnd = wanted === "start" ? label.slice(0, 1) : label.slice(-1);
  return /^[A-Za-z]$/.test(bondEnd) ? { text: label, anchor: { side: wanted, length: 1 } } : undefined;
}

/**
 * A cyano label read with its bond on the left, turned for a bond on its right so its C still faces
 * that bond: "CN" is drawn "NC", and a head carrying nothing but the cyano group ("SCN", "OCN") is
 * drawn "NCS", "NCO" — the way chemists write thiocyanates and cyanates bonded from the right.
 * Undefined for anything else ("CH2CN", "NMeCN"), whose turned text would not read unambiguously:
 * a caller placing such a label there declines instead.
 */
function turnedCyanoLabel(label: string, group: NativeLabelGroup): string | undefined {
  if (group.kind === "abbreviation") return label === "CN" ? "NC" : undefined;
  const read = readCompositeLabel(label, "left");
  if (read?.group.kind !== "composite" || read.group.hydrogens !== 0 || read.tokens.length !== 2 || read.tokens[1] !== "CN") return undefined;
  return `NC${read.tokens[0]}`;
}

/** Which end of a label spells `symbol` as a whole token: "C" starts "CO2Me" but not "Cl". */
function spelledAttachmentEnd(label: string, symbol: string): "start" | "end" | undefined {
  if (/^[A-Z][a-z]?/.exec(label)?.[0] === symbol) return "start";
  if (/[A-Z][a-z]?$/.exec(label)?.[0] === symbol) return "end";
  return undefined;
}

/**
 * The group label turned round so `symbol` is at the `wanted` end, or undefined when the turned text
 * would not read as the same group. A table abbreviation takes its own turned spelling
 * (`turnedAbbreviationSpelling`). A composite reverses its tokens ("NHBoc" → "BocHN"), turning each
 * substituent too so the atom it bonds by still faces the head ("CH2OMe" → "MeOH2C", never
 * "OMeH2C"); a substituent that spells that atom but has no turned spelling stops the turn. The
 * turned composite must read back with the same head, hydrogens and substituents.
 */
function turnedGroupLabel(
  label: string,
  group: NativeLabelGroup,
  symbol: string,
  wanted: "start" | "end",
  bondSide: "left" | "right"
): string | undefined {
  if (group.kind === "abbreviation") {
    return turnedAbbreviationSpelling(label, group.definition, wanted);
  }
  const read = readCompositeLabel(label, bondSide);
  if (!read) return undefined;
  const tokens: string[] = [];
  for (const token of [...read.tokens].reverse()) {
    const turnedToken = substituentTokenFacing(token, wanted);
    if (turnedToken === undefined) return undefined;
    tokens.push(turnedToken);
  }
  const turned = tokens.join("");
  const back = readCompositeLabel(turned, bondSide)?.group;
  if (back?.kind !== "composite" || spelledAttachmentEnd(turned, symbol) !== wanted) return undefined;
  const definitions = (substituents: readonly AbbreviationDefinition[]) =>
    substituents.map((definition) => definition.label).sort().join(",");
  return back.head === group.head &&
    back.hydrogens === group.hydrogens &&
    definitions(back.substituents) === definitions(group.substituents)
    ? turned
    : undefined;
}

/**
 * The one of an abbreviation's own spellings with the same characters as `spelling` and the atom it
 * bonds by at the `toward` end ("CO2Me" → "MeO2C", "COOMe" → "MeOOC", "OMe" → "MeO"), or undefined
 * when it has none: "COMe" has none, since "MeCO" bonds at its C in the middle.
 */
function turnedAbbreviationSpelling(
  spelling: string,
  definition: AbbreviationDefinition,
  toward: "start" | "end"
): string | undefined {
  const symbol = definition.atoms[0]!.element;
  const sameCharacters = (left: string, right: string) =>
    [...left].sort().join("") === [...right].sort().join("");
  return [definition.label, ...definition.aliases].find((candidate) =>
    candidate !== spelling &&
    sameCharacters(candidate, spelling) &&
    spelledAttachmentEnd(candidate, symbol) === toward &&
    abbreviationForLabel(candidate) === definition
  );
}

/**
 * A composite's token in its turned label, where the head sits at the `headAt` end: a substituent
 * that spells the atom it bonds by turns so that atom faces the head ("OMe" → "MeO" before a head at
 * the end), keeping its count; the head, its hydrogens, and a substituent that does not spell its
 * bonding atom ("Me", "Boc") stay as written. Undefined when a substituent would need to turn and
 * has no turned spelling.
 */
function substituentTokenFacing(token: string, headAt: "start" | "end"): string | undefined {
  const [, spelling = token, count = ""] = /^(.*?)(\d*)$/.exec(token) ?? [];
  const definition = abbreviationForLabel(spelling) ?? abbreviationForBondedElementLabel(spelling);
  if (!definition) return token;
  const spelledAt = spelledAttachmentEnd(spelling, definition.atoms[0]!.element);
  if (spelledAt === undefined || spelledAt === headAt) return token;
  const turned = turnedAbbreviationSpelling(spelling, definition, headAt);
  return turned === undefined ? undefined : `${turned}${count}`;
}
