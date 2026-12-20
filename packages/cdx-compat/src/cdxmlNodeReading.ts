import { atomicNumberForElementSymbol, elementSymbolForAtomicNumber } from "@chemdraft/chem-core";
import { bondedElementLabelMeaning } from "@chemdraft/template-library";
import { nativeTypedLabelIsAcylium } from "@chemdraft/layout-engine";
import { PROPS } from "./cdxTags";

/**
 * How a CDXML node's NodeType and Element are read. The CDXML import and the binary CDX writer both
 * call these functions, so they agree on a node's NodeType and on whether its Element is an element
 * or a label (AGENTS.md §7, §11). Everything here is pure: callers decide what to warn about.
 *
 * A numeric Element is read by `elementFromCdxmlAtom` on both sides: the CDX writer writes the
 * atomic number the import reads, or, for a spelling the import reads as no element ("+6", "6.0",
 * "-6"), the unknown atom "*" with a warning, never the number the codec would parse.
 */

const nodeTypeEntry = PROPS.find(([, name]) => name === "NodeType");
if (!nodeTypeEntry?.[3]) throw new Error("cdxTags is missing the NodeType enumeration");

/** NodeType enumeration names, exactly as the CDX tag table spells them, with their values. */
const nodeTypeValues: ReadonlyMap<string, number> = new Map(nodeTypeEntry[3].split(",").map((pair) => {
  const [value, name] = pair.split("=");
  return [name, Number(value)] as const;
}));

/** The NodeType values the import treats specially. */
export const CdxmlNodeType = {
  Unspecified: 0,
  Element: 1,
  Nickname: 4,
  Fragment: 5,
  Formula: 6,
  GenericNickname: 7,
  AnonymousAlternativeGroup: 8,
  NamedAlternativeGroup: 9,
  ExternalConnectionPoint: 12,
  Monomer: 14
} as const;

for (const [name, value] of Object.entries(CdxmlNodeType)) {
  if (nodeTypeValues.get(name) !== value) throw new Error(`cdxTags gives NodeType ${name} a different value`);
}

const NODE_TYPE_MAX = 0xffff;

/**
 * The NodeType value a CDXML node states, or undefined when it states none the import reads.
 *
 * A NodeType is read when it is exactly an enumeration name ("ExternalConnectionPoint", case and
 * spacing as written in the CDX tag table) or a plain decimal number with no sign, no surrounding
 * whitespace and no leading zero ("12", "0"), up to 65535. Any other spelling ("012", " 12",
 * "nickname", "+12") is no NodeType at all: the node reads as an ordinary node, as if the attribute
 * were absent. This is the reading the CDXML import has always given, so no file that imports today
 * changes; the CDX writer follows it rather than parsing "012" as 12.
 */
export function cdxmlNodeTypeValue(nodeType: string | undefined): number | undefined {
  if (nodeType === undefined) return undefined;
  const named = nodeTypeValues.get(nodeType);
  if (named !== undefined) return named;
  if (!/^(?:0|[1-9]\d{0,4})$/.test(nodeType)) return undefined;
  const value = Number(nodeType);
  return value <= NODE_TYPE_MAX ? value : undefined;
}

/** Whether a node's NodeType reads as one of the given values. */
export function cdxmlNodeTypeIs(attributes: Record<string, string>, ...values: number[]): boolean {
  const value = cdxmlNodeTypeValue(attributes.NodeType);
  return value !== undefined && values.includes(value);
}

/** An ExternalConnectionPoint: where an abbreviation's nested fragment attaches to the drawing. */
export function isCdxmlConnectionPoint(attributes: Record<string, string>): boolean {
  return cdxmlNodeTypeIs(attributes, CdxmlNodeType.ExternalConnectionPoint);
}

/** Node kinds whose text is a label (an abbreviation or formula), not an element symbol. */
export function cdxmlNodeTypeIsLabel(attributes: Record<string, string>): boolean {
  return cdxmlNodeTypeIs(attributes, CdxmlNodeType.Nickname, CdxmlNodeType.Fragment, CdxmlNodeType.Formula,
    CdxmlNodeType.GenericNickname, CdxmlNodeType.Monomer);
}

/** Missing Element defaults to carbon; numeric-looking invalid values never do. */
export function elementFromCdxmlAtom(element: string | undefined): string | undefined {
  if (element === undefined) return "C";
  const trimmed = element.trim();
  if (/^\d+$/.test(trimmed)) return elementSymbolForAtomicNumber(Number(trimmed));
  if (trimmed === "" || /^[+-]?\.?\d/.test(trimmed)) return undefined;
  return trimmed;
}

/** What a node's Element attribute says. */
type CdxmlElementReading =
  /** No Element attribute: carbon. */
  | { kind: "absent" }
  /** Element="" or only whitespace: names nothing. */
  | { kind: "empty" }
  /** A number; `elementFromCdxmlAtom` decides whether it is an atomic number. */
  | { kind: "number"; text: string }
  /** A symbol read as that element. */
  | { kind: "element"; symbol: string; atomicNumber: number }
  /** D or T: hydrogen-2 or hydrogen-3. */
  | { kind: "hydrogenIsotope"; symbol: "D" | "T"; isotope: 2 | 3 }
  /**
   * Text read as a label rather than an element (the import reads text that merely starts with a
   * digit, such as "1x", as naming no element; the CDX writer keeps it as a label). `groupMeaning` is set for an element symbol
   * chemists write on bonds as a group ("Ar" is aryl, "Ac" acetyl).
   */
  | { kind: "label"; text: string; groupMeaning?: string };

const NUMERIC = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d{1,3})?$/;

/**
 * How a node's Element is read. An element symbol that is also a group label ("Ar", "Ac", "Pr",
 * "Ts") is the group, except on a node that states an Isotope (an isotope belongs to an atom; see
 * `cdxmlNodeIsIsotopicElement`) and on a connection point inside an abbreviation's fragment, which
 * is never imported as an atom or a label and whose Element can only name an atom.
 *
 * `insideAbbreviation` is true for a node nested in another node's fragment.
 */
export function cdxmlElementReading(attributes: Record<string, string>, insideAbbreviation = false): CdxmlElementReading {
  return elementReading(attributes, attributes.Isotope !== undefined || (insideAbbreviation && isCdxmlConnectionPoint(attributes)));
}

/**
 * How a connection point's Element is read, for a caller that already knows the node is a
 * connection point: an element symbol that is also a group label ("Ar") is always the element,
 * whatever the node's NodeType says. A connection point is never a label, so its Element can only
 * name an atom.
 */
export function cdxmlConnectionPointElementReading(attributes: Record<string, string>): CdxmlElementReading {
  return elementReading(attributes, true);
}

/** `atomOnly`: an element symbol that is also a group label is the element. */
function elementReading(attributes: Record<string, string>, atomOnly: boolean): CdxmlElementReading {
  const raw = attributes.Element;
  if (raw === undefined) return { kind: "absent" };
  const text = raw.trim();
  if (text === "") return { kind: "empty" };
  if (NUMERIC.test(text)) return { kind: "number", text };
  if (text === "D" || text === "T") return { kind: "hydrogenIsotope", symbol: text, isotope: text === "D" ? 2 : 3 };
  const atomicNumber = atomicNumberForElementSymbol(text);
  const groupMeaning = bondedElementLabelMeaning(text);
  if (atomicNumber !== undefined && (groupMeaning === undefined || atomOnly)) return { kind: "element", symbol: text, atomicNumber };
  return { kind: "label", text, ...(groupMeaning === undefined ? {} : { groupMeaning }) };
}

/** Whether an Element reading names a real element (a symbol, or a number that is an atomic number). */
export function cdxmlElementReadingIsElement(reading: CdxmlElementReading): boolean {
  if (reading.kind === "element") return true;
  if (reading.kind !== "number") return false;
  const symbol = elementFromCdxmlAtom(reading.text);
  return symbol !== undefined && atomicNumberForElementSymbol(symbol) !== undefined;
}

/**
 * Whether a connection point's Element names an atom: no Element (carbon), an element symbol or an
 * atomic number (a group label such as "Ar" is the element here), or D or T. Text that names no
 * element ("Foo", "") does not. The visible export carries a connection point's declarations only
 * when this holds, so the CDX writer never meets a connection point whose Element is a label.
 */
export function cdxmlConnectionPointElementNamesAtom(attributes: Record<string, string>): boolean {
  const reading = cdxmlConnectionPointElementReading(attributes);
  return reading.kind === "absent" || reading.kind === "hydrogenIsotope" || cdxmlElementReadingIsElement(reading);
}

/**
 * The one rule for an isotope: a node stating both an Element that names a real element and an
 * Isotope is that element, whatever its NodeType (a plain node, a Nickname or any other) and whatever its
 * text. An isotope belongs to an atom, never to a label or a group, so a "227Ac" is actinium-227 and
 * never acetyl, a "141Pr" praseodymium-141 and never n-propyl (AGENTS.md §7). Such a node never
 * takes a literal label or the group marker and is never expanded as an abbreviation.
 */
export function cdxmlNodeIsIsotopicElement(attributes: Record<string, string>): boolean {
  if (attributes.Isotope === undefined) return false;
  return cdxmlElementReadingIsElement(cdxmlElementReading(attributes));
}

/** A node's own label text: its <t> text, else its GenericNickname; undefined when both are blank. */
export function cdxmlNodeOwnLabelText(attributes: Record<string, string>, text: string | undefined): string | undefined {
  return text?.trim() || attributes.GenericNickname?.trim() || undefined;
}

/**
 * The one rule for when the CDXML import reads a node's own label (its <t> text, else its
 * GenericNickname) rather than its Element. The import, the CDX writer's label choice and the CDX
 * writer's acylium warning all call this, so they cannot drift apart (AGENTS.md §7, §11).
 *
 * Returns the label the import reads from the node itself, or undefined when it reads none and the
 * node's Element decides what the node is (an element, or a label read from the Element: "Ar" is
 * aryl, "Ac" with charge +1 the acylium ion). The node's own label is read:
 *  - never on a node that states an element with an isotope (`cdxmlNodeIsIsotopicElement`);
 *  - on a node holding a fragment, when it has one (the abbreviation's label, expanded or kept);
 *  - on a label kind (Nickname, Fragment, Formula, GenericNickname, Monomer), always: a label kind
 *    with no label text reads as the unknown atom "*";
 *  - on an Unspecified node whose Element names no element, when it has one.
 * Everywhere else, a plain node (no NodeType) included, its text is not read: a plain node with
 * Element="Ar" and the text "Ph" is aryl.
 *
 * `text` is the node's <t> text. Where a node sits does not matter: only an Unspecified node's
 * Element is consulted, and an Unspecified node is never a connection point.
 */
export function cdxmlNodeLabelRead(attributes: Record<string, string>,
  node: { text: string | undefined; hasFragment: boolean }): string | undefined {
  if (cdxmlNodeIsIsotopicElement(attributes)) return undefined;
  const own = cdxmlNodeOwnLabelText(attributes, node.text);
  if (node.hasFragment) return own;
  if (cdxmlNodeTypeIsLabel(attributes)) return own ?? "*";
  if (own !== undefined && cdxmlNodeTypeIs(attributes, CdxmlNodeType.Unspecified) &&
    !cdxmlElementReadingIsElement(cdxmlElementReading(attributes))) return own;
  return undefined;
}

/**
 * Whether a node's Element reads as the acylium ion: the group label "Ac" with charge +1. The CDXML
 * import marks such a node as a group (`labelAsGroup`) only when it reads no label of the node's own
 * (`cdxmlNodeLabelRead` is undefined); the CDX writer, which cannot write a textual Element, warns
 * under the same condition that the reading is lost from the visible layer.
 */
export function cdxmlElementLabelIsAcylium(attributes: Record<string, string>, insideAbbreviation = false): boolean {
  const reading = cdxmlElementReading(attributes, insideAbbreviation);
  const charge = Number(attributes.Charge);
  return reading.kind === "label" && reading.groupMeaning !== undefined &&
    nativeTypedLabelIsAcylium(reading.text, Number.isInteger(charge) ? charge : 0);
}

const ISOTOPE_DIGITS = "[0-9⁰¹²³⁴-⁹]*";
const COUNT_DIGITS = "[0-9₀-₉]*";
const CHARGE = "(?:[0-9⁰¹²³⁴-⁹]*[+\\-−–⁺⁻•]|[+\\-−–⁺⁻][0-9⁰¹²³⁴-⁹]*)?";

/** What an element label's text states about its atom (`cdxmlElementTextReading`). */
export interface CdxmlElementText {
  /** The mass number the text draws, or a hydrogen isotope's own (D is 2, T is 3); undefined when none. */
  isotope: number | undefined;
  /** The hydrogens drawn beside the symbol ("CH3" is 3, "O" is 0). */
  hydrogens: number;
  /** Whether the text draws any hydrogens at all ("CH3" and "CH0" do, "C" does not). */
  hydrogensShown: boolean;
  /** The charge drawn ("NH3+" is 1, "O –" is -1, "C0+" is 0); 0 when none is drawn. */
  charge: number;
  /**
   * Whether the text draws a charge at all: a sign, with or without digits ("C+", "O2−", and a drawn
   * zero such as "C0+" or "C-0"). A radical dot is not a charge.
   */
  chargeShown: boolean;
  /** Whether the text draws a radical dot ("CH3•"). */
  radical: boolean;
}

/** The atom a node imports as, as the import reads it, for `cdxmlTextShowsElement`. */
export interface CdxmlImportedElementAtom {
  /** The imported element symbol; hydrogen's isotopes are "D" and "T". */
  element: string;
  isotope?: number;
  formalCharge: number;
  /** The hydrogen count the import gives the atom: the kept NumHydrogens, else the derived count. */
  hydrogens: number;
  markRadicals?: number;
}

const SUPERSCRIPT_DIGITS = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const SUBSCRIPT_DIGITS = "₀₁₂₃₄₅₆₇₈₉";
const asciiDigits = (digits: string) => [...digits].map((digit) => {
  const superscript = SUPERSCRIPT_DIGITS.indexOf(digit);
  if (superscript >= 0) return String(superscript);
  const subscript = SUBSCRIPT_DIGITS.indexOf(digit);
  return subscript >= 0 ? String(subscript) : digit;
}).join("");

/**
 * Reads a node's text as an element label for `symbol`: an optional mass number, the element's
 * symbol with or without its hydrogens on either side, and an optional charge or radical dot ("OH",
 * "H2N", "NH3+", "141Pr", "CH3"; whitespace ignored). Returns undefined for any other text ("Ph" on
 * oxygen, "nPr" on praseodymium). Hydrogen's isotopes count as hydrogen: "D" and "2H" read alike.
 */
export function cdxmlElementTextReading(text: string, symbol: string): CdxmlElementText | undefined {
  const hydrogenAtom = ["H", "D", "T"].includes(symbol);
  const symbols = hydrogenAtom ? ["H", "D", "T"] : [symbol];
  // Escape only the characters a RegExp treats as syntax: under the "u" flag an escaped ordinary
  // character ("\\-" in "t-Bu") is itself a SyntaxError.
  const names = symbols.map((name) => name.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")).join("|");
  const hydrogens = `H${COUNT_DIGITS}`;
  const match = new RegExp(`^(?<mass>${ISOTOPE_DIGITS})` +
    `(?:(?<symbol>${names})(?<after>${hydrogens})?|(?<before>${hydrogens})?(?<lateSymbol>${names}))(?<charge>${CHARGE})$`, "u")
    .exec(text.replace(/\s+/g, ""));
  if (!match?.groups) return undefined;
  const { mass: massText, symbol: earlySymbol, after, before, lateSymbol, charge: chargeText } = match.groups;
  const drawnSymbol = earlySymbol ?? lateSymbol;
  const hydrogenText = after ?? before;
  const hydrogenDigits = hydrogenText === undefined ? "" : asciiDigits(hydrogenText.slice(1));
  const ownMass = drawnSymbol === "D" ? 2 : drawnSymbol === "T" ? 3 : undefined;
  const mass = massText === "" ? ownMass : Number(asciiDigits(massText));
  // "3D" draws a mass its own symbol contradicts: no element label draws that.
  if (ownMass !== undefined && mass !== ownMass) return undefined;
  const radical = chargeText.includes("•");
  const chargeDigits = asciiDigits(chargeText.replace(/[+\-−–⁺⁻•]/gu, ""));
  if (radical && chargeDigits !== "") return undefined;
  const chargeShown = chargeText !== "" && !radical;
  const sign = chargeShown ? /[+⁺]/u.test(chargeText) ? 1 : -1 : 0;
  const magnitude = chargeDigits === "" ? 1 : Number(chargeDigits);
  return {
    isotope: mass,
    hydrogens: hydrogenText === undefined ? 0 : hydrogenDigits === "" ? 1 : Number(hydrogenDigits),
    hydrogensShown: hydrogenText !== undefined,
    // A drawn zero ("C0+", "C-0") is charge 0, never -0.
    charge: sign * magnitude || 0,
    chargeShown,
    radical
  };
}

/**
 * Whether a node's text only draws the atom the node imports as, so the import loses nothing by not
 * reading it: the text reads as that element's label (`cdxmlElementTextReading`) and its isotope,
 * hydrogen count and charge, where it draws them, agree with the imported atom's, and a radical dot it
 * draws is the atom's ("13CH3" on a carbon-13 with three hydrogens; "Na+" on sodium with Charge="1").
 * Text that leaves a property out says less, which loses nothing: "CH3" on a carbon-13, "C" on a
 * carbon with any hydrogen count, "C" on a charged carbon. Text that disagrees ("13CH3" on an
 * ordinary carbon, "Na+" on a neutral sodium, "NH" on a nitrogen with three hydrogens) is lost. A
 * drawn zero charge is a charge the text draws: "C0+" agrees with a neutral carbon and not with a
 * carbon with Charge="1". The atom is read as the import reads it, its hydrogen count included;
 * nothing here decides valence.
 */
export function cdxmlTextShowsElement(text: string, atom: CdxmlImportedElementAtom): boolean {
  const reading = cdxmlElementTextReading(text, atom.element);
  if (!reading) return false;
  const atomMass = atom.element === "D" ? 2 : atom.element === "T" ? 3 : atom.isotope;
  // Rule: warn only when the text says something the atom does not; text saying less (dotless "CH3" on a radical C, whose radical survives in its attributes) is no loss.
  const isotopeAgrees = reading.isotope === undefined || reading.isotope === atomMass;
  const hydrogensAgree = !reading.hydrogensShown || reading.hydrogens === atom.hydrogens;
  // A drawn charge, a drawn zero ("C0+") included, must be the atom's; no sign drawn says less.
  const chargeAgrees = !reading.chargeShown || reading.charge === atom.formalCharge;
  return isotopeAgrees && hydrogensAgree && chargeAgrees && (!reading.radical || atom.markRadicals === 1);
}
