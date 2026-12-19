import { atomicNumberForElementSymbol, ChemDraftSyntheticStylePreset, normalizeAtomIsotope, type MoleculeAtom, type MoleculeObject } from "@chemdraft/chem-core";
import { nativeAtomLabelReading, nativeStatedLabelCharge, nativeTypedChargedLabel, type NativeAtomLabelReading } from "@chemdraft/layout-engine";
import { schemeSodiumHydroxideAbbreviation, type AbbreviationDefinition } from "@chemdraft/template-library";
import type { CompatibilityConversionWarning } from "./index";
import { cdxElementFromOrderedTree, type CdxElement } from "./cdxBinary";
import { abbreviationExpansionIssue } from "./abbreviationExpansion";
import { formatPoint } from "./coordinates";
import { cdxmlConnectionPointElementNamesAtom, cdxmlConnectionPointElementReading, cdxmlElementLabelIsAcylium, cdxmlElementReading, cdxmlElementReadingIsElement, cdxmlElementTextReading, cdxmlNodeIsIsotopicElement, cdxmlNodeLabelRead, cdxmlNodeOwnLabelText, cdxmlNodeTypeIsLabel, elementFromCdxmlAtom, isCdxmlConnectionPoint } from "./cdxmlNodeReading";

export { abbreviationExpansionIssue, cdxmlNodeIsIsotopicElement };

/**
 * Whether filtering a connection point would discard explicitly declared chemistry. The caller has
 * already decided the node is a connection point; its NodeType is not consulted, so an Element that
 * is also a group label ("Ar", "Ac", "Pr", "Ts") is read as the element it names even when the
 * attributes carry no NodeType.
 */
export function cdxmlConnectionPointDeclaresAtom(attributes: Record<string, string>): boolean {
  if (attributes.Isotope !== undefined && attributes.Isotope.trim() !== "") return true;
  const charge = Number(attributes.Charge);
  if (Number.isFinite(charge) && charge !== 0) return true;
  if (attributes.Radical !== undefined && !["None", "0"].includes(attributes.Radical)) return true;
  const reading = cdxmlConnectionPointElementReading(attributes);
  return reading.kind === "hydrogenIsotope" || cdxmlElementReadingIsElement(reading);
}

interface SourceAbbreviation {
  atomIds: string[];
  expanded: boolean;
  source: CdxElement;
  /** Older snapshots also stored the parser's ordered view beside a flattened codec tree. */
  sourceNode?: { name: string; attributes: Record<string, string>; children: Record<string, unknown>[] };
  depth?: number;
  superatomIndex?: number;
  nativeState?: ReturnType<typeof cdxmlAtomNativeState>;
}

const element = (name: string, attrs: Record<string, string>, kids: CdxElement[] = [], text = ""): CdxElement =>
  ({ name, attrs, kids, text });
const sameMembers = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every(id => right.includes(id));
const elementText = (node: CdxElement): string => node.text + node.kids.map(elementText).join("");
const labelText = (source: CdxElement): string | undefined => {
  const label = source.kids.find(child => child.name === "t");
  return label ? elementText(label) : undefined;
};
const abbreviationLabel = (source: CdxElement): string | undefined => cdxmlNodeOwnLabelText(source.attrs, labelText(source));

/**
 * Use the same source interpretation on import and before restoring a literal source node.
 * `sourceLabel` is the label `cdxmlNodeLabelRead` gives the node, if any. A node stating an element
 * with an isotope (`cdxmlNodeIsIsotopicElement`) is that element and takes neither a literal label
 * nor the group marker.
 */
export function cdxmlAtomChemistry(attributes: Record<string, string>, sourceLabel?: string) {
  const isotopicElement = cdxmlNodeIsIsotopicElement(attributes);
  const literalLabel = isotopicElement ? undefined : sourceLabel;
  const element = elementFromCdxmlAtom(attributes.Element) ?? "*";
  const reading = cdxmlElementReading(attributes);
  const textLabel = reading.kind === "label" && reading.groupMeaning !== undefined;
  const charge = Number(attributes.Charge);
  return normalizeAtomIsotope({
    element: literalLabel ?? element,
    ...(attributes.Isotope === undefined ? {} : { isotope: Number(attributes.Isotope) }),
    formalCharge: Number.isInteger(charge) ? charge : 0,
    ...(["Doublet", "2"].includes(attributes.Radical) ? { markRadicals: 1 }
      : ["Triplet", "3"].includes(attributes.Radical) ? { markRadicals: 2 } : {}),
    ...(literalLabel || textLabel ? { labelLiteral: true } : {}),
    ...(!literalLabel && cdxmlElementLabelIsAcylium(attributes) ? { labelAsGroup: true } : {})
  });
}

/** Compare native values with native values, not with source attributes ignored by import.
 * Nulls survive native JSON saves, including the absence of a native hydrogen constraint.
 */
export function cdxmlAtomNativeState(atom: MoleculeAtom, stereochemistry: readonly string[] = []) {
  return {
    element: atom.element, isotope: atom.isotope ?? null, formalCharge: atom.formalCharge,
    markRadicals: atom.markRadicals ?? 0, hydrogenCount: atom.hydrogenCount ?? null,
    labelLiteral: atom.labelLiteral === true, labelBondSide: atom.labelBondSide ?? null,
    stereo: stereochemistry.filter(value => value.startsWith(`${atom.id}:`)).map(value => value.slice(atom.id.length + 1)),
    x: atom.x, y: atom.y
  };
}

// Released snapshots predate nativeState. Reproduce their import policy without treating an
// opaque NumHydrogens on an ordinary atom as an edit to its engine-derived implicit H count.
function legacyNativeState(source: CdxElement, atom: MoleculeAtom, molecule: MoleculeObject) {
  const original = cdxmlAtomChemistry(source.attrs, cdxmlNodeLabelRead(source.attrs,
    { text: labelText(source), hasFragment: source.kids.some(child => child.name === "fragment") }));
  const hydrogenCount = Number(source.attrs.NumHydrogens);
  const aromatic = molecule.bonds.some(bond => bond.order === "aromatic" &&
    [bond.fromAtomId, bond.toAtomId].includes(atom.id));
  const stereo = source.attrs.AS?.trim().toUpperCase();
  return cdxmlAtomNativeState({ ...original, id: atom.id, x: atom.x, y: atom.y,
    ...((original.labelLiteral || aromatic) && Number.isInteger(hydrogenCount) && hydrogenCount >= 0
      ? { hydrogenCount } : {})
  }, stereo === "R" || stereo === "S" ? [`${atom.id}:${stereo}`] : []);
}

/** Change label text only when its native meaning changed; untouched styled runs stay intact. */
function mergeLabel(source: CdxElement, label: string, warn: (reason: string) => void): void {
  const text = source.kids.find(child => child.name === "t");
  if (text && elementText(text).trim() === label) return;
  if (source.attrs.GenericNickname !== undefined) source.attrs.GenericNickname = label;
  if (!text) {
    source.kids.push(element("t", {}, [element("s", {}, [], label)]));
    return;
  }
  const runs = text.kids.filter(child => child.name === "s");
  if (runs.length > 1 || (runs.length > 0 && (text.text || text.kids.some(child => child.name === "#text" && child.text)))) {
    warn("edited label text uses the first source text segment's formatting; the original run formatting and boundaries could not be carried.");
  }
  const replacement = element("s", text.text ? {} : { ...runs[0]?.attrs }, [], label);
  text.text = "";
  text.kids = [replacement, ...text.kids.filter(child => child.name !== "s" && child.name !== "#text")];
}

const SUPERSCRIPT_DIGITS = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const isMassDigit = (char: string) => /[0-9]/.test(char) || SUPERSCRIPT_DIGITS.includes(char);

/**
 * After an isotope edit, a kept label that draws a mass number ("13CH3") must draw the atom's new one,
 * or none once the isotope is cleared. The digits are rewritten where they stand, in their own run and
 * script (ASCII or superscript), so every other run keeps its text and formatting. Text that draws no
 * mass number ("CH3") says less than the atom and is left as written. Text that cannot be read as
 * the element's label is written unchanged, and the warning says it may show a stale mass number.
 */
function rewriteLabelIsotope(source: CdxElement, symbol: string, isotope: number | undefined,
  warn: (reason: string) => void): void {
  const label = source.kids.find(child => child.name === "t");
  const text = label ? elementText(label) : "";
  if (!label || !text.trim()) return;
  const edit = isotope === undefined ? "the isotope was cleared" : `the isotope was changed to ${isotope}`;
  const reading = cdxmlElementTextReading(text, symbol);
  if (!reading) {
    // Unreadable text cannot be checked for a mass number, let alone rewritten: say what it may now disagree with.
    const stale = isotope === undefined ? "may still show a mass number the atom no longer has" : `may not show the atom's mass number ${isotope}`;
    warn(`${edit}, but its label text "${text.trim()}" cannot be read as a label of ${symbol}, so ChemDraft could not check or rewrite any mass number in it; ` +
      `it was written unchanged and ${stale}.`);
    return;
  }
  if (reading.isotope === undefined || reading.isotope === isotope) return;
  // Text segments in the order `elementText` reads them: a node's own text, then its children's.
  const segments: CdxElement[] = [];
  const collect = (node: CdxElement) => { segments.push(node); node.kids.forEach(collect); };
  collect(label);
  let started = false;
  let done = false;
  for (const segment of segments) {
    let kept = "";
    for (const char of segment.text) {
      if (!done && /\s/.test(char)) { kept += char; continue; }
      if (!done && isMassDigit(char)) {
        if (!started && isotope !== undefined) {
          const digits = String(isotope);
          kept += SUPERSCRIPT_DIGITS.includes(char) ? [...digits].map(digit => SUPERSCRIPT_DIGITS[Number(digit)]).join("") : digits;
        }
        started = true;
        continue;
      }
      done = true;
      kept += char;
    }
    segment.text = kept;
    if (done) break;
  }
  // A run that held only the old mass number is now empty; drop it rather than write an empty run.
  label.kids = label.kids.filter(child => child.name !== "s" || elementText(child) !== "" || child.kids.length > 0);
  const written = elementText(label);
  if (cdxmlElementTextReading(written, symbol)?.isotope !== isotope) {
    warn(`${edit}, but its label text "${text.trim()}" could not be rewritten to match; it was written as "${written.trim()}", which does not show the atom's mass number.`);
  }
}

function warnNestedFragmentNotWritten(record: SourceAbbreviation, atom: MoleculeAtom,
  warnings: CompatibilityConversionWarning[]): void {
  warnings.push({ code: "cdxml.abbreviation_expansion_not_written",
    sourceObjectId: record.source.attrs.id, atomIds: [atom.id],
    message: `Source atom node ${record.source.attrs.id ?? atom.id}: the retained nested fragment is NOT written because it would replace the live atom after edits. The source expansion remains in the native document.` });
}

const nativeIsotope = (state: { element: string; isotope?: number | null }): number | undefined =>
  state.element === "D" ? 2 : state.element === "T" ? 3 : state.isotope ?? undefined;

type Superatom = MoleculeObject["superatoms"][number];

/** An isotope as a comparable key: hydrogen's D and T are hydrogen of mass 2 and 3. */
const isotopeKey = (element: string, mass: number) => `${["D", "T"].includes(element) ? "H" : element}:${mass}`;
const isHydrogen = (element: string) => element === "H" || element === "D" || element === "T";

/** What a group label says, read by layout-engine's label grammar alone. */
interface LabelReading {
  /** Heavy atoms the label spells, by element; hydrogen and its isotopes are not counted. */
  heavy: Map<string, number>;
  /** Isotopes the label shows (`isotopeKey`). The grammar shows only D and T, never a mass number. */
  isotopes: Set<string>;
  /** The charge the label states; 0 when it writes none. */
  charge: number;
}

function readingComposition(reading: NativeAtomLabelReading): Pick<LabelReading, "heavy" | "isotopes"> | undefined {
  const heavy = new Map<string, number>();
  const add = (element: string, count = 1) => {
    if (!isHydrogen(element)) heavy.set(element, (heavy.get(element) ?? 0) + count);
  };
  const addGroup = (definition: AbbreviationDefinition) => definition.atoms.forEach(atom => add(atom.element));
  switch (reading.kind) {
    case "element":
    case "spelled":
      add(reading.element);
      return { heavy, isotopes: new Set() };
    case "heavy-hydrogen":
      return { heavy, isotopes: new Set([isotopeKey(reading.element, reading.element === "D" ? 2 : 3)]) };
    case "group":
      if (reading.group.kind === "abbreviation") addGroup(reading.group.definition);
      else {
        add(reading.group.head);
        reading.group.substituents.forEach(addGroup);
      }
      return { heavy, isotopes: new Set() };
    case "formula":
      reading.counts.forEach((count, element) => add(element, count));
      return { heavy, isotopes: new Set() };
    default:
      return undefined;
  }
}

/**
 * A group label as the grammar reads it, or undefined when the grammar cannot read it. Text with
 * a charge is split by the grammar's own readers: `nativeTypedChargedLabel` ("NH3+", "Zn2+"), then
 * `nativeStatedLabelCharge`, which states a lone sign that ends the label ("OMe-", "Me⁻"), so the
 * text before that last character is what is read.
 */
function readGroupLabel(label: string): LabelReading | undefined {
  const context = { bonded: true } as const;
  const plain = readingComposition(nativeAtomLabelReading(label, context));
  if (plain) return { ...plain, charge: 0 };
  const typed = nativeTypedChargedLabel(label.trim());
  const typedComposition = typed && readingComposition(typed.reading);
  if (typed && typedComposition) return { ...typedComposition, charge: typed.charge };
  const stated = nativeStatedLabelCharge(label);
  if (stated === undefined) return undefined;
  const body = readingComposition(nativeAtomLabelReading(label.trim().slice(0, -1), context));
  return body && { ...body, charge: stated };
}

function groupAtoms(group: Superatom, atomsById: ReadonlyMap<string, MoleculeAtom>): MoleculeAtom[] {
  return group.atomIds?.flatMap(id => {
    const atom = atomsById.get(id);
    return atom ? [atom] : [];
  }) ?? [];
}

/**
 * What a readable label can't carry about its group's live atoms (rules 2 and 3), or undefined.
 * `readable` is false when the grammar cannot read the label, or reads atoms the group does not
 * hold ("O13CH3" reads as thirteen oxygens): such a label is kept as written, never judged.
 */
function readableLabelIssue(group: Superatom, atoms: readonly MoleculeAtom[]):
  { readable: false } | { readable: true; issue?: "isotope" | "charge" } {
  const reading = readGroupLabel(group.label);
  if (!reading) return { readable: false };
  const heavy = new Map<string, number>();
  for (const atom of atoms) if (!isHydrogen(atom.element)) heavy.set(atom.element, (heavy.get(atom.element) ?? 0) + 1);
  if (heavy.size !== reading.heavy.size || [...heavy].some(([element, count]) => reading.heavy.get(element) !== count)) {
    return { readable: false };
  }
  const inner = new Set(atoms.flatMap(atom => {
    const mass = nativeIsotope(atom);
    return mass === undefined ? [] : [isotopeKey(atom.element, mass)];
  }));
  if ([...inner].some(key => !reading.isotopes.has(key)) || [...reading.isotopes].some(key => !inner.has(key))) {
    return { readable: true, issue: "isotope" };
  }
  const netCharge = atoms.reduce((sum, atom) => sum + atom.formalCharge, 0);
  return { readable: true, issue: netCharge === reading.charge ? undefined : "charge" };
}

/**
 * Rule 4: an imported group still showing its imported label, whose inner isotopes or net charge
 * were edited since import. Its label described the source atoms, not the live ones.
 */
function sourceEditIssue(source: SourceAbbreviation | undefined, group: Superatom, molecule: MoleculeObject,
  sources: readonly SourceAbbreviation[], atomsById: ReadonlyMap<string, MoleculeAtom>): "isotope" | "charge" | undefined {
  if (!source || abbreviationLabel(source.source) !== group.label) return undefined;
  const members = new Set(group.atomIds);
  let chargeChange = 0;
  let isotopeChanged = false;
  for (const record of sources) {
    if (record === source || record.expanded || record.atomIds.length !== 1 || !members.has(record.atomIds[0])) continue;
    const atom = atomsById.get(record.atomIds[0]);
    if (!atom) continue;
    const original = record.nativeState ?? legacyNativeState(record.source, atom, molecule);
    if (nativeIsotope(atom) !== nativeIsotope(original)) isotopeChanged = true;
    chargeChange += atom.formalCharge - original.formalCharge;
  }
  return isotopeChanged ? "isotope" : chargeChange !== 0 ? "charge" : undefined;
}

/**
 * Why a group must be written as its live atoms because its label can't carry them, or undefined.
 * A label the grammar reads is judged against the live atoms; one it cannot read is kept as
 * written, unless it is the imported label over imported atoms that were edited since.
 */
function abbreviationLabelIssue(group: Superatom, source: SourceAbbreviation | undefined, molecule: MoleculeObject,
  sources: readonly SourceAbbreviation[], atomsById: ReadonlyMap<string, MoleculeAtom>): "isotope" | "charge" | undefined {
  const judged = readableLabelIssue(group, groupAtoms(group, atomsById));
  return judged.readable ? judged.issue : sourceEditIssue(source, group, molecule, sources, atomsById);
}

function mergeSourceAtom(copy: CdxElement, generated: CdxElement, atom: MoleculeAtom,
  record: SourceAbbreviation, molecule: MoleculeObject, warnings: CompatibilityConversionWarning[]): void {
  const original = record.nativeState ?? legacyNativeState(record.source, atom, molecule);
  const current = cdxmlAtomNativeState(atom, molecule.chemistry?.stereochemistry);
  const warn = (reason: string) => warnings.push({ code: "cdxml.atom_snapshot_attribute_not_written",
    sourceObjectId: record.source.attrs.id, atomIds: [atom.id],
    message: `Source atom node ${record.source.attrs.id ?? atom.id}: ${reason}` });
  const set = (key: string, value: string | undefined) => {
    if (value === undefined) delete copy.attrs[key]; else copy.attrs[key] = value;
  };
  if (current.formalCharge !== original.formalCharge) set("Charge", String(current.formalCharge));
  if (current.markRadicals !== original.markRadicals) set("Radical", generated.attrs.Radical);
  if (current.hydrogenCount !== original.hydrogenCount) set("NumHydrogens", generated.attrs.NumHydrogens);
  const isotope = nativeIsotope;
  if (isotope(current) !== isotope(original)) set("Isotope", generated.attrs.Isotope);
  const nestedSource = record.source.kids.some(child => child.name === "fragment");
  const isotopeCleared = cdxmlNodeIsIsotopicElement(record.source.attrs) && !cdxmlNodeIsIsotopicElement(copy.attrs);
  if (isotopeCleared && (nestedSource || cdxmlNodeTypeIsLabel(record.source.attrs))) {
    // The source node was read as an element only because it stated an isotope. Without that
    // isotope its kept label kind, text or nested group would reopen as a literal label or an
    // expansion, so write the live node. A plain element node reads the same either way and keeps
    // its source kind, text and label position.
    for (const key of ["NodeType", "GenericNickname", "Element"]) set(key, generated.attrs[key]);
    if (copy.kids.some(child => child.name === "fragment")) warnNestedFragmentNotWritten(record, atom, warnings);
    copy.kids = [...copy.kids.filter(child => child.name !== "t" && child.name !== "fragment"),
      ...generated.kids.filter(child => child.name === "t")];
  } else if (isotopeCleared && !current.labelLiteral && !cdxmlElementReadingIsElement(cdxmlElementReading(copy.attrs))) {
    // A plain node whose Element is also a group label ("Pr", "Ac", "Ar", "Ts") was that element
    // only because it stated an isotope. Without it, the symbol would reopen as the group (n-propyl
    // for "Pr"), so write the live element's atomic number.
    set("Element", generated.attrs.Element ?? "6");
  }
  if (isotope(current) !== isotope(original) && current.element === original.element) {
    rewriteLabelIsotope(copy, atom.element, isotope(current) ?? undefined, warn);
  }
  if (current.element !== original.element) {
    // A literal's element field IS its label. Its source Element is independent wrapper data.
    if (!current.labelLiteral) set("Element", generated.attrs.Element ?? "6");
    else if (copy.attrs.Element === original.element) set("Element", current.element);
    if (current.labelLiteral || copy.kids.some(child => child.name === "t")) {
      const sourceLabel = abbreviationLabel(record.source);
      const label = sourceLabel === "H" && ["H", "D", "T"].includes(current.element) ? "H" : current.element;
      mergeLabel(copy, label, warn);
    }
  }
  if (current.labelLiteral !== original.labelLiteral) {
    set("NodeType", generated.attrs.NodeType);
    set("GenericNickname", generated.attrs.GenericNickname);
    set("Element", generated.attrs.Element ?? (current.labelLiteral ? undefined : "6"));
    if (current.labelLiteral) mergeLabel(copy, current.element, warn);
  }
  if (!sameMembers(current.stereo, original.stereo)) {
    set("AS", current.stereo.length === 1 && ["R", "S"].includes(current.stereo[0]) ? current.stereo[0] : undefined);
    if (current.stereo.length && copy.attrs.AS === undefined) warn("the edited atom stereo assignment cannot be written as AS; it remains only in the native document.");
  }
  if (JSON.stringify(current.labelBondSide) !== JSON.stringify(original.labelBondSide)) {
    warn("the edited side-dependent label interpretation has no source attribute; only its drawn bond side is visible.");
  }
  const moved = record.nativeState ? current.x !== original.x || current.y !== original.y
    : JSON.stringify(copy.attrs.p?.trim().split(/\s+/).map(Number)) !== JSON.stringify(generated.attrs.p?.split(/\s+/).map(Number));
  if (moved || copy.attrs.p === undefined) copy.attrs.p = generated.attrs.p;
}

/**
 * The declarations (Element, Isotope, Charge, Radical) a rebuilt connection point carries from its
 * source. The drawing never held the source connection point, so without them the rebuilt one would
 * lose an atom it declares, and with it the import's report that the declared atom is not drawn.
 * They are carried only from the group's one source connection point, only when it declares an atom
 * (`cdxmlConnectionPointDeclaresAtom`) and its Element names one: text that names no element ("Foo")
 * would otherwise reach the CDX writer on a connection point. Every declaring source connection
 * point that is not carried is reported, never dropped quietly (AGENTS.md §7).
 */
function connectionPointDeclarations(sourcePoints: readonly CdxElement[], attached: boolean, label: string,
  warn: (point: CdxElement, reason: string) => void): Record<string, string> {
  const declaring = sourcePoints.filter(point => cdxmlConnectionPointDeclaresAtom(point.attrs));
  // Only points that have an id can share one; points without an id are not said to.
  const ids = sourcePoints.flatMap(point => point.attrs.id === undefined ? [] : [point.attrs.id]);
  const sharedId = new Set(ids).size < ids.length;
  for (const point of declaring) {
    const reason = !attached
      ? `abbreviation "${label}" does not attach to the drawing, so no connection point is written for it.`
      : sourcePoints.length > 1
        ? `abbreviation "${label}" has ${sourcePoints.length} source connection points${sharedId ? " sharing an id" : ""}, ` +
          "so which one the written connection point stands for cannot be told."
        : !cdxmlConnectionPointElementNamesAtom(point.attrs)
          ? `its Element "${point.attrs.Element}" names no element, so the declared atom cannot be written on a connection point.`
          : undefined;
    if (reason !== undefined) warn(point, reason);
  }
  if (!attached || sourcePoints.length !== 1 || declaring.length !== 1 || !cdxmlConnectionPointElementNamesAtom(declaring[0].attrs)) return {};
  return Object.fromEntries(["Element", "Isotope", "Charge", "Radical"]
    .flatMap(key => declaring[0].attrs[key] === undefined ? [] : [[key, declaring[0].attrs[key]]]));
}

/** Restore grouping around the live graph. Chemistry always reads the graph, never this snapshot. */
export function restoreCdxmlAbbreviations(
  fragment: CdxElement,
  molecule: MoleculeObject,
  atomIds: ReadonlyMap<string, string>,
  nextId: () => string,
  warnings: CompatibilityConversionWarning[],
  positionLabel: (source: CdxElement, atom: MoleculeAtom) => void
): Set<string> {
  const restoredAtoms = new Set<string>();
  const stored = molecule.compatibility?.unknown.cdxmlAbbreviations;
  const sources = (Array.isArray(stored) ? stored : []).filter((value): value is SourceAbbreviation =>
    !!value && typeof value === "object" && Array.isArray(value.atomIds) &&
    value.atomIds.every((id: unknown) => typeof id === "string") && typeof value.expanded === "boolean" &&
    value.source?.name === "n" && !!value.source.attrs && Array.isArray(value.source.kids))
    .map(record => {
      const ordered = record.sourceNode;
      return ordered?.name === "n" && ordered.attributes && Array.isArray(ordered.children)
        ? { ...record, source: cdxElementFromOrderedTree([{ CDXML: [{ n: ordered.children, ":@": ordered.attributes }] }]).kids[0] }
        : record;
    });
  const warn = (label: string, reason: string) => warnings.push({ code: "cdxml.superatom_not_collapsed",
    message: `Abbreviation "${label}" is written as its live expanded atoms: ${reason} The label and source data remain in the native document.`,
    sourceObjectId: molecule.id });

  // Remap *all* descendant IDs and their references together. Repeated labels and fragments must
  // never accidentally share connection points or text-object IDs with another abbreviation.
  const cloneSource = (source: CdxElement, rootId: string): CdxElement => {
    const copy = structuredClone(source);
    const ids = new Map<string, string>();
    const walk = (node: CdxElement, visit: (node: CdxElement) => void) => {
      visit(node); node.kids.forEach(child => walk(child, visit));
    };
    walk(copy, node => { if (node.attrs.id) ids.set(node.attrs.id, node === copy ? rootId : nextId()); });
    walk(copy, node => {
      for (const key of ["id", "B", "E", "BondCircularOrdering", "ConnectionOrder", "CrossingBonds"]) {
        if (node.attrs[key]) node.attrs[key] = node.attrs[key].split(/\s+/).map(id => ids.get(id) ?? id).join(" ");
      }
    });
    copy.attrs.id = rootId;
    return copy;
  };

  for (const record of sources.filter(source => !source.expanded)) {
    const id = atomIds.get(record.atomIds[0]);
    const index = fragment.kids.findIndex(child => child.name === "n" && child.attrs.id === id);
    if (index < 0) continue;
    const nativeAtom = molecule.atoms.find(atom => atom.id === record.atomIds[0]);
    if (!nativeAtom) continue;
    const copy = cloneSource(record.source, id!);
    mergeSourceAtom(copy, fragment.kids[index], nativeAtom, record, molecule, warnings);
    positionLabel(copy, nativeAtom);
    const nested = copy.kids.filter(child => child.name === "fragment");
    if (nested.length && abbreviationExpansionIssue(copy.attrs,
      nested.map(body => ({ atoms: body.kids.filter(child => child.name === "n").map(child => child.attrs),
        bonds: body.kids.filter(child => child.name === "b").map(child => child.attrs) })),
      fragment.kids.filter(child => child.name === "b").map(child => child.attrs), record.depth ?? 0) === undefined) {
      // This source was not expanded on import. An edit may remove its blocking charge,
      // isotope, radical or attachment constraint; restoring its now-expandable body would
      // replace the authoritative live atom with stale chemistry on the next open.
      copy.kids = copy.kids.filter(child => child.name !== "fragment");
      // Without its fragment the node must still reopen as the live atom. A typed group node
      // (Nickname, Fragment, Unspecified) whose text is the live label keeps its kind: taking the
      // generated node's kind alone would reopen the text "Ar" as carbon, or as its Element "Ac".
      // Next try the generated kind with the source Element and text, as before; failing both, write
      // the live node's kind, Element and label.
      const generated = fragment.kids[index];
      const readsAsLive = (attrs: Record<string, string>) => {
        const read = cdxmlAtomChemistry(attrs, cdxmlNodeLabelRead(attrs, { text: labelText(copy), hasFragment: false }));
        return read.element === nativeAtom.element && (read.labelLiteral === true) === (nativeAtom.labelLiteral === true);
      };
      const withGenerated = (attrs: Record<string, string>, keys: readonly string[]) => {
        const result = { ...attrs };
        for (const key of keys) {
          if (generated.attrs[key] === undefined) delete result[key]; else result[key] = generated.attrs[key];
        }
        return result;
      };
      if (!readsAsLive(copy.attrs)) {
        const generatedKind = withGenerated(copy.attrs, ["NodeType", "GenericNickname"]);
        if (readsAsLive(generatedKind)) copy.attrs = generatedKind;
        else {
          copy.attrs = withGenerated(copy.attrs, ["NodeType", "GenericNickname", "Element"]);
          copy.kids = [...copy.kids.filter(child => child.name !== "t"), ...generated.kids.filter(child => child.name === "t")];
        }
      }
      warnNestedFragmentNotWritten(record, nativeAtom, warnings);
    }
    fragment.kids[index] = copy;
    restoredAtoms.add(nativeAtom.id);
  }

  const nativeIdByVisibleId = new Map([...atomIds].map(([nativeId, visibleId]) => [visibleId, nativeId]));
  const nodeMembers = new Map(fragment.kids.filter(node => node.name === "n").map(node => [node,
    new Set([nativeIdByVisibleId.get(node.attrs.id)!])]));
  const displayIds = new Map(atomIds);
  // Associate sources before sorting. A membership-only lookup aliases nested groups whose
  // expansions are identical; each source record must be used by its own superatom exactly once.
  const unusedSources = new Set(sources.filter(record => record.expanded));
  const groups = molecule.superatoms.map((group, index) => {
    const candidates = [...unusedSources].filter(record => sameMembers(record.atomIds, group.atomIds ?? []));
    const source = candidates.find(record => record.superatomIndex === index)
      // Older native payloads have no index. Match their labels first, then their source preorder.
      ?? candidates.find(record => record.superatomIndex === undefined &&
        abbreviationLabel(record.source) === group.label)
      ?? candidates.find(record => record.superatomIndex === undefined);
    if (source) unusedSources.delete(source);
    return { group, source, sourceIndex: source ? sources.indexOf(source) : -1 };
  }).sort((a, b) => (a.group.atomIds?.length ?? 0) - (b.group.atomIds?.length ?? 0) ||
    (b.source?.depth ?? 0) - (a.source?.depth ?? 0) ||
    // Source records are in preorder, including in older payloads without an explicit depth.
    b.sourceIndex - a.sourceIndex);
  const atomsById = new Map(molecule.atoms.map(atom => [atom.id, atom]));
  for (const { group, source } of groups) {
    const members = new Set(group.atomIds);
    const anchors = group.attachmentPoints.filter(anchor => anchor.kind === "atom" &&
      anchor.objectId === molecule.id && anchor.atomId && members.has(anchor.atomId));
    const crossingBonds = molecule.bonds.filter(bond => members.has(bond.fromAtomId) !== members.has(bond.toAtomId));
    const anchorId = anchors[0]?.atomId;
    if (!members.size || members.size !== group.atomIds?.length || [...members].some(id => !atomIds.has(id))) {
      warn(group.label, "its expanded atom membership is missing or no longer valid."); continue;
    }
    if (group.attachmentPoints.length > 1 || (crossingBonds.length > 0 && (anchors.length !== 1 ||
      crossingBonds.some(bond => (members.has(bond.fromAtomId) ? bond.fromAtomId : bond.toAtomId) !== anchorId)))) {
      warn(group.label, "its bonds no longer meet a single recorded attachment atom."); continue;
    }
    const nodes = [...nodeMembers].filter(([, ids]) => [...ids].some(id => members.has(id)));
    if (nodes.some(([, ids]) => [...ids].some(id => !members.has(id)))) {
      warn(group.label, "it overlaps another abbreviation without containing it."); continue;
    }
    const labelIssue = abbreviationLabelIssue(group, source, molecule, sources, atomsById);
    if (labelIssue) {
      warn(group.label, `its label can't carry the ${labelIssue}.`); continue;
    }
    const ids = new Set(nodes.map(([node]) => node.attrs.id));
    const bodyBonds = fragment.kids.filter(node => node.name === "b" && ids.has(node.attrs.B) && ids.has(node.attrs.E));
    const wrapperId = nextId();
    const sourceCopy = source ? cloneSource(source.source, wrapperId) : undefined;
    const attributes: Record<string, string> = { ...sourceCopy?.attrs, id: wrapperId, NodeType: sourceCopy?.attrs.NodeType ?? "Nickname" };
    const anchorNode = fragment.kids.find(node => node.name === "n" && node.attrs.id === displayIds.get(anchorId ?? group.atomIds![0]));
    if (anchorNode) attributes.p = anchorNode.attrs.p;
    const sourceBody = sourceCopy?.kids.find(child => child.name === "fragment");
    const body = element("fragment", { ...sourceBody?.attrs, id: nextId() }, [...nodes.map(([node]) => node), ...bodyBonds,
      ...(sourceBody?.kids.filter(child => child.name !== "n" && child.name !== "b") ?? [])]);
    // Read from the source itself, not the clone, so a warning names the id the source file uses
    // (the clone's ids are freshly generated and appear in neither file).
    const sourcePoints = source?.source.kids.find(child => child.name === "fragment")?.kids
      .filter(child => child.name === "n" && isCdxmlConnectionPoint(child.attrs)) ?? [];
    const declared = connectionPointDeclarations(sourcePoints, anchorId !== undefined, group.label, (point, reason) => warnings.push({
      code: "cdxml.connection_point_declaration_not_written", sourceObjectId: point.attrs.id,
      message: `Connection point node ${point.attrs.id ?? "<unnamed>"} declares an atom ` +
        `(${["Element", "Isotope", "Charge", "Radical"].filter(key => point.attrs[key] !== undefined).map(key => `${key}="${point.attrs[key]}"`).join(", ")}), ` +
        `which was not written: ${reason} The source data remain in the native document.`
    }));
    if (anchorId) {
      const connectionId = nextId();
      body.kids.push(element("n", { id: connectionId, ...declared, NodeType: "ExternalConnectionPoint" }),
        element("b", { id: nextId(), B: connectionId, E: displayIds.get(anchorId)!, Order: "1" }));
    }
    const wrapper = sourceCopy ?? element("n", attributes);
    wrapper.attrs = attributes;
    wrapper.kids = sourceCopy
      ? sourceCopy.kids.map(child => child.name === "fragment" ? body : child)
      : [body];
    if (abbreviationLabel(wrapper) !== group.label) mergeLabel(wrapper, group.label, reason => warnings.push({
      code: "cdxml.atom_snapshot_attribute_not_written", sourceObjectId: source?.source.attrs.id,
      message: `Source atom node ${source?.source.attrs.id ?? wrapperId}: ${reason}`
    }));
    const removed = new Set([...nodes.map(([node]) => node), ...bodyBonds]);
    fragment.kids = fragment.kids.filter(node => !removed.has(node));
    for (const bond of fragment.kids.filter(node => node.name === "b")) {
      if (ids.has(bond.attrs.B)) bond.attrs.B = wrapperId;
      if (ids.has(bond.attrs.E)) bond.attrs.E = wrapperId;
    }
    fragment.kids.push(wrapper);
    nodes.forEach(([node]) => nodeMembers.delete(node));
    nodeMembers.set(wrapper, members);
    members.forEach(id => displayIds.set(id, wrapperId));
  }
  // Scheme NaOH has explicit ion-pair semantics that a text-only node cannot carry. Apply this
  // after source restoration too: an imported sodium atom may still have an old node snapshot.
  for (const atom of molecule.atoms) {
    if (atom.schemeAbbreviation !== "NaOH" || atom.element.trim() !== "NaOH" || atom.labelLiteral) continue;
    const findNode = (node: CdxElement): CdxElement | undefined =>
      node.name === "n" && node.attrs.id === atomIds.get(atom.id) ? node
        : node.kids.map(findNode).find(child => child !== undefined);
    const node = findNode(fragment);
    if (!node || atom.formalCharge !== 0 || atom.isotope !== undefined || atom.markRadicals ||
        molecule.bonds.some(bond => bond.fromAtomId === atom.id || bond.toAtomId === atom.id)) {
      warnings.push({ code: "cdxml.scheme_abbreviation_not_expanded", sourceObjectId: molecule.id, atomIds: [atom.id],
        message: `Scheme abbreviation NaOH on atom ${atom.id} in molecule ${molecule.id} cannot be written as its ion pair with its current annotations or bonds. The visible CDXML may re-import as a placeholder and lose its chemistry.` });
      continue;
    }
    const definition = schemeSodiumHydroxideAbbreviation;
    const bondLength = ChemDraftSyntheticStylePreset.drawing.bondLengthPx;
    const body = element("fragment", { id: nextId() }, definition.atoms.map(part => element("n", {
      id: nextId(), Element: String(atomicNumberForElementSymbol(part.element)),
      Charge: String(part.charge ?? 0), NumHydrogens: String(part.hydrogens),
      p: formatPoint({ x: atom.x + part.x * bondLength, y: atom.y + part.y * bondLength })
    })));
    const { id, p, color } = node.attrs;
    node.attrs = { id, p, NodeType: "Nickname", ...(color ? { color } : {}) };
    node.kids = [element("t", {}, [element("s", {}, [], definition.label)]), body];
    node.text = "";
    restoredAtoms.add(atom.id);
  }
  return restoredAtoms;
}
