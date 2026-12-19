import { measureTextRun, nativeTextMetrics } from "@chemdraft/layout-engine";

/** One styled run of a node label's `<t>`: its text and its `<s>` size (points) and face bits, as written. */
export interface CdxmlNodeLabelRun {
  text: string;
  size?: string;
  face?: string;
}

/** The label size CDXML assumes for a run that states none, in points. */
const defaultLabelSizePt = 10;

interface LabelCharacter {
  character: string;
  /** Its advance, in points. */
  advance: number;
  sizePt: number;
  script: "normal" | "subscript" | "superscript";
}

/**
 * Where a node label's anchor symbol is centred, relative to its `<t>` text position `p`, in points; undefined when
 * the label does not say (no text, or a `LabelJustification` other than Left, Right or Center).
 *
 * A CDXML text position is the baseline point of the text's first line at its own `Justification` (the start for
 * Left, the default; the middle for Center; the end for Right), as captions read it. `LabelJustification` says
 * which part of the label stands over the atom: the first element symbol for Left ("O" of "OH", all of "Ag"), the
 * last for Right ("O" of "HO"), the whole text for Center. That symbol is centred on the atom across its advance and
 * down its cap height, which is what ChemDraw writes: an "O" in 10 pt Arial has its text position 3.89 pt left of
 * and 3.58 pt below its atom. The advances and cap height are the native Arial/Helvetica estimates layout-engine
 * draws labels with, so a label whose file centres it on its atom opens centred on it.
 */
export function cdxmlNodeLabelAnchorOffsetPt(
  attributes: Readonly<Record<string, string | undefined>>,
  runs: readonly CdxmlNodeLabelRun[]
): { x: number; y: number } | undefined {
  const justification = attributes.LabelJustification?.trim();
  if (justification !== "Left" && justification !== "Right" && justification !== "Center") return undefined;
  const characters = labelCharacters(runs);
  if (characters.length === 0) return undefined;

  const starts: number[] = [];
  let width = 0;
  for (const character of characters) {
    starts.push(width);
    width += character.advance;
  }
  const symbols = elementSymbolRanges(characters);
  const range = justification === "Center" || symbols.length === 0
    ? { start: 0, end: characters.length }
    : justification === "Left" ? symbols[0]! : symbols[symbols.length - 1]!;
  const symbolStart = starts[range.start]!;
  const last = range.end - 1;
  const symbolEnd = starts[last]! + characters[last]!.advance;
  const textJustification = attributes.Justification?.trim();
  const origin = textJustification === "Center" ? -width / 2 : textJustification === "Right" ? -width : 0;
  return {
    x: origin + (symbolStart + symbolEnd) / 2,
    y: -nativeTextMetrics.capHeightEm * characters[range.start]!.sizePt / 2
  };
}

function labelCharacters(runs: readonly CdxmlNodeLabelRun[]): LabelCharacter[] {
  const characters: LabelCharacter[] = [];
  for (const run of runs) {
    const size = Number(run.size);
    const sizePt = Number.isFinite(size) && size > 0 ? size : defaultLabelSizePt;
    const face = Number(run.face);
    const bits = Number.isInteger(face) && face >= 0 ? face : 0;
    const subscript = (bits & 32) !== 0;
    const superscript = (bits & 64) !== 0;
    for (const character of run.text) {
      if (character === "\n" || character === "\r") continue;
      // Face 96 is the formula face: counts subscripted, the rest upright.
      const script = subscript && superscript ? (/\d/.test(character) ? "subscript" : "normal")
        : subscript ? "subscript" : superscript ? "superscript" : "normal";
      characters.push({
        character,
        advance: measureTextRun(character, { fontSizePx: sizePt, fontWeight: (bits & 1) !== 0 ? 700 : 400, script }),
        sizePt,
        script
      });
    }
  }
  return characters;
}

/** Each element symbol or other capitalised name in the label: an upright capital and the upright lower-case
 *  letters after it ("Ag", "O", "Me"), as index ranges. */
function elementSymbolRanges(characters: readonly LabelCharacter[]): { start: number; end: number }[] {
  const ranges: { start: number; end: number }[] = [];
  for (let index = 0; index < characters.length; index++) {
    const { character, script } = characters[index]!;
    if (script !== "normal" || !/^[A-Z]$/.test(character)) continue;
    let end = index + 1;
    while (end < characters.length && characters[end]!.script === "normal" && /^[a-z]$/.test(characters[end]!.character)) end++;
    ranges.push({ start: index, end });
    index = end - 1;
  }
  return ranges;
}
