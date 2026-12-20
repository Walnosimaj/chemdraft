// #655 b: how CDXML import reads a node label's text position and justification, and its MarginWidth.

import { describe, expect, it } from "vitest";
import { XMLParser } from "fast-xml-parser";
import type { MoleculeObject } from "@chemdraft/chem-core";
import { cdxElementFromOrderedTree, writeCdx } from "./cdxBinary";
import { cdxmlNodeLabelAnchorOffsetPt, cdxmlNodeLabelIsBareElement } from "./cdxmlNodeLabelAnchor";
import { exportDocumentToCdxml, importCdx, openChemDraftPayload } from "./index";

const pt = 4 / 3;
// Arial/Helvetica advances (em) and cap height the import measures with.
const advance = { H: 0.722, O: 0.778, A: 0.667, g: 0.556, N: 0.722, C: 0.722 };
const capHalf = (0.716 * 10) / 2;
/** Where the label renderer centres a run, above its baseline: it draws each with dy="0.35em" (#655 b r12; it was capHalf). */
const runCentre = 0.35 * 10;

const formula = (text: string) => [{ text, size: "10", face: "96" }];

describe("cdxmlNodeLabelAnchorOffsetPt", () => {
  it("centres the first element symbol for Left: the text position is its left baseline end", () => {
    expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: "Left" }, formula("O"))!.x).toBeCloseTo(advance.O * 5, 6);
    expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: "Left" }, formula("O"))!.y).toBeCloseTo(-runCentre, 6);
    // A two-letter symbol is centred whole; "OH" centres its O.
    expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: "Left" }, formula("Ag"))!.x).toBeCloseTo((advance.A + advance.g) * 5, 6);
    expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: "Left" }, formula("OH"))!.x).toBeCloseTo(advance.O * 5, 6);
  });

  it("centres the last element symbol for Right, the text still starting at its position", () => {
    expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: "Right" }, formula("HO"))!.x).toBeCloseTo((advance.H + advance.O / 2) * 10, 6);
    // Counts are subscripts of the formula face, narrower than upright digits.
    const h2n = cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: "Right" }, formula("H2N"))!.x;
    expect(h2n).toBeCloseTo((advance.H + 0.556 * 0.72 + advance.N / 2) * 10, 6);
  });

  it("centres the whole text for Center, and reads the text's own Justification as where its position stands", () => {
    // Two element symbols: the whole text.
    expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: "Center" }, formula("CN"))!.x).toBeCloseTo((advance.C + advance.N) * 5, 6);
    expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: "Left", Justification: "Right" }, formula("OH"))!.x)
      .toBeCloseTo((advance.O / 2 - advance.O - advance.H) * 10, 6);
    expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: "Center", Justification: "Center" }, formula("CN"))!.x).toBeCloseTo(0, 6);
  });

  it("centres a Center label's one element symbol other than hydrogen, so a sign or hydrogens do not move it off", () => {
    // #655 b r12: "N+", "NH2" and "Ag+" set Center used to centre their whole text, the element off its atom.
    expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: "Center" }, formula("N+"))!.x).toBeCloseTo(advance.N * 5, 6);
    expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: "Center" }, formula("NH2"))!.x).toBeCloseTo(advance.N * 5, 6);
    expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: "Center" }, formula("H2N"))!.x)
      .toBeCloseTo((advance.H + 0.556 * 0.72 + advance.N / 2) * 10, 6);
    expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: "Center" },
      [{ text: "Ag", size: "10", face: "96" }, { text: "+", size: "7.5", face: "64" }])!.x).toBeCloseTo((advance.A + advance.g) * 5, 6);
    // A lone H is its own symbol.
    expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: "Center" }, formula("H"))!.x).toBeCloseTo(advance.H * 5, 6);
  });

  it("reads element symbols by the label grammar: a name no element spells is passed over for one that is", () => {
    // "Me" is no element: "MeO" set Left still stands its O over the atom, and "OMe" set Right does too.
    expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: "Left" }, formula("MeO"))!.x)
      .toBeCloseTo((0.833 + 0.556 + advance.O / 2) * 10, 6);
    expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: "Right" }, formula("OMe"))!.x).toBeCloseTo(advance.O * 5, 6);
    // A label that spells no element centres its first (Left) or last (Right) capitalised name, as before.
    expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: "Left" }, formula("Me"))!.x).toBeCloseTo((0.833 + 0.556) * 5, 6);
    expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: "Right" }, formula("PhBn"))!.x)
      .toBeCloseTo((0.667 + 0.556) * 10 + (0.667 + 0.556) * 5, 6);
    // A capital set as a subscript or superscript is no symbol.
    expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: "Right" }, [{ text: "O", size: "10" }, { text: "N", size: "10", face: "64" }])!.x)
      .toBeCloseTo(advance.O * 5, 6);
  });

  it("reads a label of several lines by its first line, where its text position is", () => {
    for (const justification of ["Left", "Right", "Center"] as const) {
      for (const text of ["O\nH", "O\r\nMe", "O\rCl"]) {
        expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: justification }, formula(text)))
          .toEqual(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: justification }, formula("O")));
      }
    }
    // Later runs past the break are not read either, and the text's own Justification is the first line's.
    expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: "Right", Justification: "Right" }, [...formula("HO\n"), ...formula("CH2CH3")])!.x)
      .toBeCloseTo(-advance.O * 5, 6);
    expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: "Left" }, formula("\nO"))).toBeUndefined();
  });

  it("says nothing for a label stating no justification, or an empty label", () => {
    expect(cdxmlNodeLabelAnchorOffsetPt({}, formula("O"))).toBeUndefined();
    expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: "Left" }, formula(""))).toBeUndefined();
  });

  it("reads any other stated justification as Center where the label has one element symbol, else says nothing", () => {
    // #655 b r13: Auto, Best, Above, Below and Full leave the choice to the program that drew the file, which stands
    // the label's one element symbol over its atom. Before, they said nothing, and the import fell back to the
    // centre of the label's BoundingBox, which a charge sign pulls half its width off the element.
    for (const justification of ["Auto", "Best", "Above", "Below", "Full"]) {
      for (const text of ["O", "O-", "OH", "HO", "N+", "NH2", "Ag+"]) {
        expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: justification }, formula(text)), `${justification} ${text}`)
          .toEqual(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: "Center" }, formula(text)));
      }
      // Two element symbols other than hydrogen, or none: no one symbol to stand over the atom.
      expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: justification }, formula("CN"))).toBeUndefined();
      expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: justification }, formula("Me"))).toBeUndefined();
    }
    expect(cdxmlNodeLabelAnchorOffsetPt({ LabelJustification: "Auto" }, formula("O-"))!.x).toBeCloseTo(advance.O * 5, 6);
  });
});

/** A C-O fragment whose O label is `label` (the `<t>` element), the O at (24.4, 10). */
const hydroxy = (label: string, rootAttributes = "", fragmentAttributes = "") => `<CDXML${rootAttributes}><page id="1"><fragment id="2"${fragmentAttributes}>
<n id="3" p="10 10"/><n id="4" p="24.4 10" Element="8" NumHydrogens="1">${label}</n><b id="5" B="3" E="4"/>
</fragment></page></CDXML>`;

const moleculeOf = (contents: string): MoleculeObject => {
  const opened = openChemDraftPayload(contents);
  expect(opened.document, JSON.stringify(opened.warnings)).toBeDefined();
  return opened.document!.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
};

const oxygenOffset = (contents: string) => moleculeOf(contents).atoms.find((atom) => atom.element === "O")!.labelOffset;

describe("cdxmlNodeLabelIsBareElement", () => {
  const runs = (text: string) => [{ text, size: "10", face: "96" }];

  it("is one element symbol, charged or not, on a plain element node of that element", () => {
    expect(cdxmlNodeLabelIsBareElement(runs("O-"), { Element: "8" })).toBe(true);
    expect(cdxmlNodeLabelIsBareElement(runs("N+"), { Element: "7", NodeType: "Element" })).toBe(true);
    expect(cdxmlNodeLabelIsBareElement(runs("Cl"), { Element: "17" })).toBe(true);
    expect(cdxmlNodeLabelIsBareElement(runs("Fe3+"), { Element: "26", NodeType: "1" })).toBe(true);
    // No Element: carbon.
    expect(cdxmlNodeLabelIsBareElement(runs("C-"), {})).toBe(true);
  });

  it("is not a nickname, fragment or other node spelled like a symbol, nor a symbol naming another element", () => {
    // "Ac" spells actinium, but a nickname so spelled is acetyl.
    expect(cdxmlNodeLabelIsBareElement(runs("Ac"), { NodeType: "Nickname" })).toBe(false);
    expect(cdxmlNodeLabelIsBareElement(runs("Cl"), { Element: "17", NodeType: "Nickname" })).toBe(false);
    expect(cdxmlNodeLabelIsBareElement(runs("Cl"), { NodeType: "Fragment" })).toBe(false);
    expect(cdxmlNodeLabelIsBareElement(runs("Cl"), { NodeType: "GenericNickname" })).toBe(false);
    expect(cdxmlNodeLabelIsBareElement(runs("Cl"), { NodeType: "Unspecified" })).toBe(false);
    // The symbol is not its node's element (no Element: carbon).
    expect(cdxmlNodeLabelIsBareElement(runs("Cl"), {})).toBe(false);
    expect(cdxmlNodeLabelIsBareElement(runs("O-"), { Element: "7" })).toBe(false);
  });

  it("is not a label with hydrogens, a count or a second line", () => {
    expect(cdxmlNodeLabelIsBareElement(runs("OH"), { Element: "8" })).toBe(false);
    expect(cdxmlNodeLabelIsBareElement(runs("NH3+"), { Element: "7" })).toBe(false);
    expect(cdxmlNodeLabelIsBareElement(runs("O\nH"), { Element: "8" })).toBe(false);
  });
});

describe("CDXML import of a node label's text position", () => {
  it("opens a Left or Right label with its O where the file draws it, centred on its atom", () => {
    // The file centres the O's cap height on the atom; the label's origin is the line the renderer centres a run
    // on, 0.35 em above the baseline, so the drawn O sits where the file's does: 0.08 pt below a cap-height middle.
    const left = oxygenOffset(hydroxy(`<t p="${24.4 - advance.O * 5} ${10 + capHalf}" LabelJustification="Left"><s font="3" size="10" face="96">OH</s></t>`))!;
    expect(Math.abs(left.x)).toBeLessThan(1e-9);
    expect(left.y).toBeCloseTo((capHalf - runCentre) * pt, 9);
    const right = oxygenOffset(hydroxy(`<t p="${24.4 - (advance.H + advance.O / 2) * 10} ${10 + capHalf}" LabelJustification="Right"><s font="3" size="10" face="96">HO</s></t>`))!;
    expect(Math.abs(right.x)).toBeLessThan(1e-9);
    expect(right.y).toBeCloseTo((capHalf - runCentre) * pt, 9);
  });

  it("reads the text position through its justification before a BoundingBox, a box alone by its centre, a bare position as itself", () => {
    // #655 b r12: a whole-label box's centre is not where the element symbol is (a sign or hydrogens pull it off),
    // so a position with a justification is read first; before, the box came first.
    const boxed = oxygenOffset(hydroxy(`<t p="20 12" BoundingBox="20 3 32 14" LabelJustification="Left"><s>OH</s></t>`))!;
    expect(boxed.x).toBeCloseTo((20 + advance.O * 5 - 24.4) * pt, 9);
    expect(boxed.y).toBeCloseTo((12 - runCentre - 10) * pt, 9);
    const boxOnly = oxygenOffset(hydroxy(`<t p="1 2" BoundingBox="20 6 28 12"><s>OH</s></t>`))!;
    expect(boxOnly.x).toBeCloseTo((24 - 24.4) * pt, 9);
    expect(boxOnly.y).toBeCloseTo((9 - 10) * pt, 9);
    const plain = oxygenOffset(hydroxy(`<t p="22 13"><s>OH</s></t>`))!;
    expect(plain.x).toBeCloseTo((22 - 24.4) * pt, 9);
    expect(plain.y).toBeCloseTo(3 * pt, 9);
  });

  it("centres a bare element symbol on its atom, but keeps a nickname's or a hydrogen-bearing label's file offset", () => {
    // #655 b r14 centres a label that is one element symbol on a plain node of that element whatever its text position
    // says; r15 keeps that to such nodes: one spelled like a symbol but a nickname keeps the place its file gives it.
    const offsetOf = (node: string, text: string) => {
      const molecule = moleculeOf(`<CDXML><page id="1"><fragment id="2">`
        + `<n id="3" p="24.4 10" ${node}><t p="20 12" BoundingBox="20 3 32 14" LabelJustification="Left"><s>${text}</s></t></n>`
        + `<n id="4" p="38.8 10"/><b id="5" B="3" E="4"/></fragment></page></CDXML>`);
      // The labelled atom is the left one.
      return molecule.atoms.reduce((left, atom) => atom.x < left.x ? atom : left).labelOffset;
    };
    expect(offsetOf(`Element="8" Charge="-1"`, "O-")).toBeUndefined();
    expect(offsetOf(`Element="17"`, "Cl")).toBeUndefined();
    // A nickname "Ac" (acetyl, spelled like actinium) keeps its text position, read through its justification with
    // "Ac" centred; in r14 it was centred on its atom as if it were the element.
    const nickname = offsetOf(`NodeType="Nickname" NickName="Ac"`, "Ac")!;
    expect(nickname.x).toBeCloseTo((20 + (advance.A + 0.5) * 5 - 24.4) * pt, 9);
    expect(nickname.y).toBeCloseTo((12 - runCentre - 10) * pt, 9);
    // The same text position read through its justification, as for "OH".
    const hydroxyOffset = offsetOf(`Element="8" NumHydrogens="1"`, "OH")!;
    expect(hydroxyOffset.x).toBeCloseTo((20 + advance.O * 5 - 24.4) * pt, 9);
    expect(hydroxyOffset.y).toBeCloseTo((12 - runCentre - 10) * pt, 9);
  });

  it("reads the same from binary CDX", () => {
    const xml = hydroxy(`<t p="${24.4 - advance.O * 5} ${10 + capHalf}" LabelJustification="Left"><s font="3" size="10" face="96">OH</s></t>`);
    const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: "", parseAttributeValue: false });
    const opened = importCdx(writeCdx(cdxElementFromOrderedTree(parser.parse(xml))));
    const molecule = opened.document!.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
    const offset = molecule.atoms.find((atom) => atom.element === "O")!.labelOffset!;
    // Binary CDX stores coordinates in 1/65536 pt.
    expect(Math.abs(offset.x)).toBeLessThan(1e-3);
    expect(Math.abs(offset.y - (capHalf - runCentre) * pt)).toBeLessThan(1e-3);
  });
});

describe("CDXML import of MarginWidth (#655 b)", () => {
  const label = `<t p="20.51 13.58" LabelJustification="Left"><s font="3" size="10" face="96">OH</s></t>`;

  it("sets the bond margin and the label clearance together from the root, and nothing else", () => {
    expect(moleculeOf(hydroxy(label, ` MarginWidth="1.6" LineWidth="0.6"`)).style)
      .toEqual({ bondMarginWidthPx: 2.1333, atomLabelBondClearancePx: 2.1333 });
    expect(moleculeOf(hydroxy(label)).style).toEqual({});
  });

  it("takes a page's, group's or fragment's own MarginWidth over the root's", () => {
    expect(moleculeOf(hydroxy(label, ` MarginWidth="1.6"`, ` MarginWidth="1"`)).style)
      .toEqual({ bondMarginWidthPx: 1.3333, atomLabelBondClearancePx: 1.3333 });
    const page = hydroxy(label, ` MarginWidth="1.6"`).replace(`<page id="1">`, `<page id="1" MarginWidth="0.5">`);
    expect(moleculeOf(page).style).toEqual({ bondMarginWidthPx: 0.6667, atomLabelBondClearancePx: 0.6667 });
    const grouped = hydroxy(label, ` MarginWidth="1.6"`)
      .replace(`<page id="1">`, `<page id="1"><group id="9" MarginWidth="2">`).replace(`</page>`, `</group></page>`);
    expect(moleculeOf(grouped).style).toEqual({ bondMarginWidthPx: 2.6667, atomLabelBondClearancePx: 2.6667 });
  });

  it("reads MarginWidth from binary CDX too", () => {
    const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: "", parseAttributeValue: false });
    const opened = importCdx(writeCdx(cdxElementFromOrderedTree(parser.parse(hydroxy(label, ` MarginWidth="1"`)))));
    const molecule = opened.document!.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
    expect(molecule.style.bondMarginWidthPx).toBeCloseTo(1.3333, 4);
    expect(molecule.style.atomLabelBondClearancePx).toBe(molecule.style.bondMarginWidthPx);
  });

  it("writes the margin it read back on the molecule's fragment, so open then save keeps it", () => {
    for (const [file, expected] of [
      [hydroxy(label, ` MarginWidth="1"`), "1"],
      [hydroxy(label, ` MarginWidth="1.6"`, ` MarginWidth="0.75"`), "0.75"],
      [hydroxy(label, ` MarginWidth="1.6"`).replace(`<page id="1">`, `<page id="1" MarginWidth="0.5">`), "0.5"]
    ] as const) {
      const opened = moleculeOf(file);
      const exported = exportDocumentToCdxml(openChemDraftPayload(file).document!, { embedNativePayload: false }).contents;
      expect(exported).toMatch(new RegExp(`<fragment [^>]*MarginWidth="${expected.replace(".", "\\.")}"`));
      const reopened = moleculeOf(exported);
      expect(reopened.style).toEqual(opened.style);
      // Atom positions are untouched by the round trip.
      expect(reopened.atoms.map(({ element, x, y }) => ({ element, x, y })))
        .toEqual(moleculeOf(hydroxy(label)).atoms.map(({ element, x, y }) => ({ element, x, y })));
    }
  });

  it("writes no MarginWidth for a molecule whose style states none", () => {
    const exported = exportDocumentToCdxml(openChemDraftPayload(hydroxy(label)).document!, { embedNativePayload: false }).contents;
    expect(exported).not.toContain("MarginWidth");
  });

  it("reports an unusable MarginWidth and keeps the enclosing one", () => {
    const opened = openChemDraftPayload(hydroxy(label, ` MarginWidth="1"`, ` MarginWidth="90"`));
    expect(opened.warnings.map((warning) => warning.code)).toContain("cdxml.margin_width_invalid");
    expect(moleculeOf(hydroxy(label, ` MarginWidth="1"`, ` MarginWidth="90"`)).style.bondMarginWidthPx).toBe(1.3333);
  });
});
