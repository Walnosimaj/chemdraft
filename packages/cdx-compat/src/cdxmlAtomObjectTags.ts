import { childElements, type XmlElementView } from "./cdxmlXml";
import { ChemDraftObjectTagPrefix, textContent } from "./cdxmlText";

/**
 * Text that a CDXML atom carries inside an <objecttag> (Crystal Builder writes its oxidation-state
 * numerals this way: a superscript <t> run inside the atom's own <n>). ChemDraft reads an atom's
 * label from the atom's direct <t> child only, so this text is not shown. It is never lost
 * silently (AGENTS.md §7): the importer reports it with `cdxml.atom_objecttag_text_dropped`, or with
 * `cdxml.atom_objecttag_text_not_shown` when the atom's source node stays in the ChemDraft document.
 */

/** Longest stretch of one object tag's text quoted in the warning. */
export const OBJECT_TAG_TEXT_QUOTE_LIMIT = 40;

export interface AtomObjectTagWarning {
  code: "cdxml.atom_objecttag_text_dropped" | "cdxml.atom_objecttag_text_not_shown";
  sourceObjectId: string;
  atomIds: string[];
  message: string;
}

/** A node to check: its element, its source id, the atoms it stands for, and whether its source is kept. */
export interface ObjectTagNode {
  element: XmlElementView;
  cdxmlId: string;
  atomIds: string[];
  /** The source <n> is kept in the ChemDraft document (an abbreviation record), though not shown. */
  kept: boolean;
  /** The reader imports this node's AS assignment (true for atom elements, false for expanded abbreviation wrappers). */
  stereoImported: boolean;
}

/**
 * Atom stereo labels ("(R)", "(S)") that other programs also store as an object tag. The reader takes
 * the assignment from the atom's AS attribute and ChemDraft draws its own label, so such a tag
 * adds no text of its own when its text is that same label: R or S, with or without parentheses.
 */
const STEREO_TAG_NAMES = new Set(["stereo", "cip"]);
const STEREO_LABEL = /^\(?\s*([RS])\s*\)?$/;

function isRegeneratedStereoTag(tag: XmlElementView, atom: XmlElementView, text: string, stereoImported: boolean): boolean {
  if (!stereoImported) return false;
  const assignment = atom.attributes.AS?.trim().toUpperCase();
  if (assignment !== "R" && assignment !== "S") return false;
  if (!STEREO_TAG_NAMES.has((tag.attributes.Name ?? "").trim().toLowerCase())) return false;
  return STEREO_LABEL.exec(text)?.[1] === assignment;
}

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function collectTagTexts(parent: XmlElementView, atom: XmlElementView, texts: string[], stereoImported: boolean): void {
  for (const tag of childElements(parent, "objecttag")) {
    // ChemDraft's own tags are the file envelope, rebuilt on export.
    if (tag.attributes.Name?.startsWith(ChemDraftObjectTagPrefix) !== true) {
      const text = collapse(childElements(tag, "t").map((run) => textContent(run.children)).join(""));
      if (text && !isRegeneratedStereoTag(tag, atom, text, stereoImported)) texts.push(text);
    }
    collectTagTexts(tag, atom, texts, stereoImported);
  }
}

/** The text of each <t> inside the atom's <objecttag> children (nested ones too), one string per tag. */
export function atomObjectTagTexts(atomElement: XmlElementView, stereoImported = true): string[] {
  const texts: string[] = [];
  collectTagTexts(atomElement, atomElement, texts, stereoImported);
  return texts;
}

function quoted(text: string): string {
  const shown = text.length > OBJECT_TAG_TEXT_QUOTE_LIMIT ? `${text.slice(0, OBJECT_TAG_TEXT_QUOTE_LIMIT)}…` : text;
  return `"${shown}"`;
}

function warningFor(
  nodes: readonly { cdxmlId: string; atomIds: string[]; texts: string[] }[],
  sourceObjectId: string,
  sourceFormat: string,
  kept: boolean
): AtomObjectTagWarning | undefined {
  if (nodes.length === 0) return undefined;
  const single = nodes.length === 1;
  return {
    code: kept ? "cdxml.atom_objecttag_text_not_shown" : "cdxml.atom_objecttag_text_dropped",
    sourceObjectId,
    atomIds: [...new Set(nodes.flatMap(({ atomIds }) => atomIds))],
    message: `${sourceFormat} ${single ? "atom" : "atoms"} ${nodes.map(({ cdxmlId }) => cdxmlId).join(", ")} ` +
      `${single ? "carries" : "carry"} object-tag text (${nodes.flatMap(({ texts }) => texts.map(quoted)).join(", ")}) ` +
      (kept
        ? `that ChemDraft does not show; the source ${single ? "node is" : "nodes are"} kept in the ChemDraft document.`
        : "that ChemDraft does not import; it was dropped.")
  };
}

/** Up to two warnings for the fragment: one for dropped text, one for text kept only in a retained source node. */
export function atomObjectTagTextWarnings(nodes: readonly ObjectTagNode[], sourceObjectId: string, sourceFormat: string): AtomObjectTagWarning[] {
  const withText = nodes.flatMap((node) => {
    const texts = atomObjectTagTexts(node.element, node.stereoImported);
    return texts.length ? [{ ...node, texts }] : [];
  });
  return [false, true].flatMap((kept) => {
    const warning = warningFor(withText.filter((node) => node.kept === kept), sourceObjectId, sourceFormat, kept);
    return warning ? [warning] : [];
  });
}
