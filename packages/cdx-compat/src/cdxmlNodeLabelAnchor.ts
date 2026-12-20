import { measureTextRun, nativeLabelWords } from "@chemdraft/layout-engine";
import { CdxmlNodeType, cdxmlNodeTypeValue, elementFromCdxmlAtom } from "./cdxmlNodeReading";

/** One styled run of a node label's `<t>`: its text and its `<s>` size (points) and face bits, as written. */
export interface CdxmlNodeLabelRun {
  text: string;
  size?: string;
  face?: string;
}

/** The label size CDXML assumes for a run that states none, in points. */
const defaultLabelSizePt = 10;

/** How far above its baseline the label renderer centres a run, in em: it draws each with `dy="0.35em"`. */
const labelRunCentreEm = 0.35;

/** A piece of a label's first line in one size, weight and script, measured as one text run. */
interface LabelPiece {
  text: string;
  sizePt: number;
  fontWeight: number;
  script: "normal" | "subscript" | "superscript";
}

/**
 * Where a node label's anchor symbol is drawn, relative to its `<t>` text position `p`, in points: the middle of the
 * symbol's advance across, and down the line the label renderer centres a run on (0.35 em above its baseline, as it
 * draws every run with `dy="0.35em"`), so a label opened with its offset at this point draws that symbol's glyphs
 * where the file draws them. Undefined when the label does not say: no text, no `LabelJustification`, or one other
 * than Left, Right or Center (Auto, Best, Above, Below, Full) on a label without exactly one element symbol to stand
 * over the atom.
 *
 * A CDXML text position is the baseline point of the text's first line at its own `Justification` (the start for
 * Left, the default; the middle for Center; the end for Right), as captions read it. `LabelJustification` says
 * which part of the label stands over the atom: the first element symbol for Left ("O" of "OH", all of "Ag"), the
 * last for Right ("O" of "HO"). For Center it is the label's one element symbol other than hydrogen where it has
 * exactly one ("N" of "N+" or "NH2", "Ag" of "Ag+"), so a charged or hydrogen-bearing label keeps its element on the
 * atom; a label with several ("CN") or none is centred whole. The symbols are the label grammar's
 * (`nativeLabelWords`): upright capitalised words that spell one element; a label that spells none ("Me", "Ph")
 * takes its first or last capitalised word instead, and one with no capitalised word its whole text. A file that
 * centres the element letter's ink on its atom (an "O" in 10 pt Arial has its text position 3.89 pt left of and
 * 3.58 pt below its atom) so opens with that letter's ink centred on the atom, whatever follows it (a charge sign,
 * hydrogens). Any other stated justification (Auto, Best, Above, Below, Full) leaves the choice to the program that
 * drew the file, which stands a label's one element symbol over its atom: it is read as Center is where the label
 * has exactly that one symbol, so "O-" opens with its O on the atom whichever side of it the file or ChemDraft draws
 * the sign. Before #655 b r13 such a label fell back to the centre of its `BoundingBox`, which a sign pulls half its
 * width off the element. The advances are layout-engine's text metrics (`measureTextRun`), the native Arial/Helvetica
 * estimates it draws labels with.
 *
 * A label of several lines is read by its first line alone: the text position is that line's, and where later
 * lines sit depends on line spacing the file does not state.
 */
export function cdxmlNodeLabelAnchorOffsetPt(
  attributes: Readonly<Record<string, string | undefined>>,
  runs: readonly CdxmlNodeLabelRun[]
): { x: number; y: number } | undefined {
  const justification = attributes.LabelJustification?.trim();
  if (!justification) return undefined;
  const read = justification === "Left" || justification === "Right" || justification === "Center";
  const pieces = firstLinePieces(runs);
  const text = pieces.map((piece) => piece.text).join("");
  if (text.length === 0) return undefined;

  // Which piece each UTF-16 index of the line lies in.
  const pieceAt: LabelPiece[] = pieces.flatMap((piece) => Array.from({ length: piece.text.length }, () => piece));
  const words = nativeLabelWords(text, (index) => pieceAt[index]!.script === "normal");
  const symbols = words.filter((word) => word.element);
  const heavySymbols = symbols.filter((word) => text.slice(word.start, word.end) !== "H");
  const centreSymbol = heavySymbols.length === 1 ? heavySymbols[0] : heavySymbols.length === 0 && symbols.length === 1 ? symbols[0] : undefined;
  // A justification read no other way stands the label's one element symbol over the atom, or says nothing.
  if (!read && !centreSymbol) return undefined;
  const range = justification === "Center" || !read
    ? (centreSymbol ?? { start: 0, end: text.length })
    : words.length === 0
      ? { start: 0, end: text.length }
      : justification === "Left" ? (symbols[0] ?? words[0]!) : (symbols[symbols.length - 1] ?? words[words.length - 1]!);
  // The advance from the line's start to `index`: each piece measured as one run up to there.
  const advanceTo = (index: number) => {
    let advance = 0;
    let start = 0;
    for (const piece of pieces) {
      if (start >= index) break;
      const part = piece.text.slice(0, index - start);
      advance += measureTextRun(part, { fontSizePx: piece.sizePt, fontWeight: piece.fontWeight, script: piece.script });
      start += piece.text.length;
    }
    return advance;
  };
  const width = advanceTo(text.length);
  const textJustification = attributes.Justification?.trim();
  const origin = textJustification === "Center" ? -width / 2 : textJustification === "Right" ? -width : 0;
  return {
    x: origin + (advanceTo(range.start) + advanceTo(range.end)) / 2,
    y: -labelRunCentreEm * pieceAt[range.start]!.sizePt
  };
}

/**
 * Whether a node's label is one element symbol and nothing else but a charge after it ("O", "O-", "N+", "Fe3+",
 * "Cl\u2212"): no hydrogens, no count, no other word, one line, on a plain element node (`node`, the `<n>`'s
 * attributes: no NodeType, or Element) whose Element is that symbol (absent, carbon). ChemDraft centres such a
 * label's symbol on its atom whatever the file's `LabelJustification` and text position say (#655 b r14). A file drew
 * it with its own sign (smaller, nearer the letter, or on the other side), so the symbol's place read back from the
 * text position through ChemDraft's sign width is off the atom by the difference: a Right-justified "O-" read so
 * opened 0.81 pt left of its atom. A nickname, fragment or any other kind of node spelled like a symbol ("Ac" for
 * acetyl), or a label naming another element than its node's, is not one: it keeps the place its file gives it
 * (#655 b r15).
 */
export function cdxmlNodeLabelIsBareElement(
  runs: readonly CdxmlNodeLabelRun[],
  node: Readonly<Record<string, string | undefined>>
): boolean {
  const nodeType = cdxmlNodeTypeValue(node.NodeType);
  if (nodeType !== undefined && nodeType !== CdxmlNodeType.Element) return false;
  const text = runs.map((run) => run.text).join("");
  if (/[\r\n]/.test(text)) return false;
  const match = /^([A-Z][a-z]?)(?:\d*[+\-\u2212]|[+\-\u2212]\d*)?$/.exec(text.trim());
  if (!match || elementFromCdxmlAtom(node.Element) !== match[1]) return false;
  const words = nativeLabelWords(match[1]!);
  return words.length === 1 && words[0]!.element;
}

/** The label's first line as pieces of one size, weight and script each, in order. */
function firstLinePieces(runs: readonly CdxmlNodeLabelRun[]): LabelPiece[] {
  const pieces: LabelPiece[] = [];
  for (const run of runs) {
    const size = Number(run.size);
    const sizePt = Number.isFinite(size) && size > 0 ? size : defaultLabelSizePt;
    const face = Number(run.face);
    const bits = Number.isInteger(face) && face >= 0 ? face : 0;
    const fontWeight = (bits & 1) !== 0 ? 700 : 400;
    const subscript = (bits & 32) !== 0;
    const superscript = (bits & 64) !== 0;
    const lineBreak = run.text.search(/[\r\n]/);
    for (const character of lineBreak < 0 ? run.text : run.text.slice(0, lineBreak)) {
      // Face 96 is the formula face: counts subscripted, the rest upright.
      const script = subscript && superscript ? (/\d/.test(character) ? "subscript" : "normal")
        : subscript ? "subscript" : superscript ? "superscript" : "normal";
      const last = pieces[pieces.length - 1];
      if (last && last.sizePt === sizePt && last.fontWeight === fontWeight && last.script === script) last.text += character;
      else pieces.push({ text: character, sizePt, fontWeight, script });
    }
    if (lineBreak >= 0) break;
  }
  return pieces;
}
