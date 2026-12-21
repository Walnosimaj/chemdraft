import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { moleculeToMolfileV2000, type ChemDraftDocument, type ElectronMarkObject, type MoleculeAtom, type MoleculeObject } from "@chemdraft/chem-core";
import { nativeBondOrderResolution, planPageSvgRender } from "@chemdraft/layout-engine";
import { nativeSingleBondGraphMetadata } from "../../document-workflow-core/src/index";
import { applyChargeToolAtNativeAtom, normalizeCommittedDocument } from "../../../apps/desktop/src/documentWorkflow";
import { resetRdkitForTesting } from "../../rdkit-adapter/src/conformer";
import { computeStructureIdentifiers } from "../../rdkit-adapter/src/identifiers";
import { installRealRdkitModuleLoader } from "../../rdkit-adapter/src/testing";
import { exportDocumentToCdx, exportDocumentToCdxml, importCdx, openChemDraftPayload } from "./index";

beforeAll(() => installRealRdkitModuleLoader());
afterAll(() => resetRdkitForTesting());

// Our own nitrobenzene, drawn for this test: ring 1-6, N 7 (+1), O 8 (double bond), O 9 (-1).
const ring: [number, number][] = [[100, 85.6], [112.47, 92.8], [112.47, 107.2], [100, 114.4], [87.53, 107.2], [87.53, 92.8]];
const nodes = [...ring.map(([x, y], i) => `<n id="${i + 1}" p="${x} ${y}"/>`),
  '<n id="7" p="100 71.2" Element="7" Charge="1"/>', '<n id="8" p="87.53 64" Element="8"/>',
  '<n id="9" p="112.47 64" Element="8" Charge="-1"/>'].join("");
const bonds = [[1, 2, 2], [2, 3, 1], [3, 4, 2], [4, 5, 1], [5, 6, 2], [6, 1, 1], [1, 7, 1], [7, 8, 2], [7, 9, 1]]
  .map(([b, e, order], i) => `<b id="${20 + i}" B="${b}" E="${e}" Order="${order}"/>`).join("");
// The source program's own sign boxes hold a 7.5 pt handle ("206.08 405.52 198.58 405.52"), drawn
// about 4 pt wide.
const sign = (id: number, type: string, x: number, y: number, atom?: number, { handle = 7.5, attributes = "", content = "" } = {}) =>
  `<graphic id="${id}" GraphicType="Symbol" SymbolType="${type}" BoundingBox="${x} ${y} ${x - handle} ${y}"${attributes}>` +
  `${atom === undefined ? "" : `<represent attribute="Charge" object="${atom}"/>`}${content}</graphic>`;
const colortable = '<colortable><color r="1" g="1" b="1"/><color r="0" g="0" b="0"/><color r="0.8" g="0" b="0"/></colortable>';
const file = (...signs: string[]) =>
  `<CDXML>${colortable}<page id="40" BoundingBox="0 0 612 792"><fragment id="41">${nodes}${bonds}</fragment>${signs.join("")}</page></CDXML>`;

const linkedPlus = sign(50, "Plus", 106, 68, 7);
const linkedMinus = sign(51, "Minus", 120, 58, 9);
const circledPlus = sign(52, "CirclePlus", 106, 68, 7);
const circledMinus = sign(53, "CircleMinus", 120, 58, 9);

function open(contents: string) {
  const result = openChemDraftPayload(contents);
  expect(result.document, JSON.stringify(result.warnings)).toBeDefined();
  return { document: result.document!, warnings: result.warnings };
}
const moleculeOf = (document: ChemDraftDocument) =>
  document.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule")!;
const marksOf = (document: ChemDraftDocument) =>
  document.pages[0].objects.filter((object): object is ElectronMarkObject => object.type === "electron-mark" && object.markKind === "charge");
const placeholdersOf = (document: ChemDraftDocument) =>
  document.pages[0].objects.filter(object => object.type === "graphic" && /^(5|6)\d$/.test(object.compatibility?.originalId ?? ""));

async function chemistry(molecule: MoleculeObject) {
  const molfile = moleculeToMolfileV2000(molecule, {
    fromDocFrame: true, kekuleBondOrders: nativeBondOrderResolution(molecule.atoms, molecule.bonds).kekuleOrders
  }).contents;
  return {
    smiles: (await computeStructureIdentifiers(molfile))?.smiles,
    formula: nativeSingleBondGraphMetadata(molecule.atoms, molecule.bonds).formula,
    charges: molecule.atoms.map(atom => [atom.element, atom.formalCharge]),
    net: molecule.atoms.reduce((sum, atom) => sum + atom.formalCharge, 0)
  };
}

/** Each mark's centre in CDXML points. */
const centres = (document: ChemDraftDocument) => marksOf(document).map(mark =>
  [(mark.x + mark.width / 2) * 0.75, (mark.y + mark.height / 2) * 0.75]);

describe("CDXML charge signs linked to their atom's charge", () => {
  it("imports linked + and - signs as attached charge marks without placeholders, keeping the chemistry", async () => {
    const bare = open(file());
    const expected = await chemistry(moleculeOf(bare.document));
    expect(expected).toMatchObject({ smiles: "O=[N+]([O-])c1ccccc1", formula: "C6H5NO2", net: 0 });
    for (const [plus, minus, style] of [[linkedPlus, linkedMinus, "plain"], [circledPlus, circledMinus, "circled"]] as const) {
      const { document, warnings } = open(file(plus, minus));
      expect(placeholdersOf(document)).toEqual([]);
      expect(warnings.filter(w => w.code === "cdxml.graphic_placeholder" || w.code === "cdxml.charge_symbol_mismatch")).toEqual([]);
      const molecule = moleculeOf(document);
      expect(await chemistry(molecule)).toEqual(expected);
      const nitrogen = molecule.atoms.find(atom => atom.element === "N")!;
      const oxide = molecule.atoms.find(atom => atom.element === "O" && atom.formalCharge === -1)!;
      expect([nitrogen.markCharge, oxide.markCharge]).toEqual([1, -1]);
      const marks = marksOf(document);
      expect(marks.map(mark => [mark.markKind, mark.charge, mark.chargeStyle, mark.anchor.atomId, mark.atomAssociation]))
        .toEqual([["charge", 1, style, nitrogen.id, "explicit"], ["charge", -1, style, oxide.id, "explicit"]]);
      expect(centres(document).flat().map(value => Number(value.toFixed(3)))).toEqual([106, 68, 120, 58]);

      // The desktop commit keeps exactly the drawn charge: the mark is credited, never added again.
      const committed = normalizeCommittedDocument(document);
      expect(await chemistry(moleculeOf(committed))).toEqual(expected);
      expect(marksOf(committed)).toHaveLength(2);

      // Round trip through the visible layer alone, CDXML and CDX, and with the embedded payload.
      const saves = [
        exportDocumentToCdxml(document, { embedNativePayload: false }), exportDocumentToCdxml(document)
      ];
      for (const saved of saves) {
        expect(saved.warnings).toEqual([]);
        expect(saved.contents).toMatch(/<n [^>]*Element="7"[^>]*Charge="1"/);
        expect(saved.contents).toMatch(/<n [^>]*Element="8"[^>]*Charge="-1"/);
        expect(saved.contents.match(/attribute="Charge"/g)).toHaveLength(2);
      }
      const binary = exportDocumentToCdx(document, { embedNativePayload: false });
      expect(binary.warnings).toEqual([]);
      for (const reopened of [...saves.map(saved => open(saved.contents)), { document: importCdx(binary.bytes).document!, warnings: [] }]) {
        expect(placeholdersOf(reopened.document)).toEqual([]);
        expect(await chemistry(moleculeOf(reopened.document))).toEqual(expected);
        expect(marksOf(reopened.document).map(mark => [mark.charge, mark.chargeStyle])).toEqual([[1, style], [-1, style]]);
        centres(reopened.document).flat().forEach((value, i) => expect(Math.abs(value - [106, 68, 120, 58][i])).toBeLessThan(0.1));
      }
    }
  });

  it("matches the representation the charge tool gives a placed charge mark", () => {
    const neutral = open(file().replace(' Charge="1"', "").replace(' Charge="-1"', "")).document;
    const nitrogen = moleculeOf(neutral).atoms.find(atom => atom.element === "N")!;
    const tool = normalizeCommittedDocument(applyChargeToolAtNativeAtom(neutral,
      { kind: "charge", charge: 1, chargeStyle: "plain" }, { kind: "atom", objectId: moleculeOf(neutral).id, atomId: nitrogen.id, distanceToPointer: 0 }));
    // At the tool's own size (an 18 px mark is a 13.5 pt handle) the imported mark is the tool's mark.
    const imported = open(file(sign(50, "Plus", 106, 68, 7, { handle: 13.5 }))).document;
    const pick = (document: ChemDraftDocument) => {
      const mark = marksOf(document)[0];
      const atom = moleculeOf(document).atoms.find(candidate => candidate.id === nitrogen.id)!;
      return { atom: [atom.formalCharge, atom.markCharge], mark: [mark.markKind, mark.charge, mark.chargeStyle, mark.width,
        mark.height, mark.rotation, mark.style, mark.anchor] };
    };
    expect(pick(imported)).toEqual(pick(tool));
    // Like the marks drawn on open and imported radical dots, the link is explicit: the sign may sit
    // farther from its atom than the tool's capture radius, and it must stay that atom's charge.
    expect(marksOf(imported)[0].atomAssociation).toBe("explicit");
  });

  it("keeps the placeholder and names the mismatch for unlinked, uncharged and opposite-sign signs", async () => {
    const expected = await chemistry(moleculeOf(open(file()).document));
    const cases = [
      [sign(54, "Plus", 200, 200), /charge sign 54 \(Plus, \+\) is not linked to any atom's charge/],
      [sign(55, "Plus", 120, 58, 9), /charge sign 55 \(Plus, \+\) is \+ but atom 9 has charge -1/],
      [sign(56, "CircleMinus", 95, 120, 4), /charge sign 56 \(CircleMinus, -\) is - but atom 4 has charge 0/]
    ] as const;
    for (const [graphic, message] of cases) {
      const { document, warnings } = open(file(graphic));
      expect(placeholdersOf(document)).toHaveLength(1);
      expect(marksOf(document)).toEqual([]);
      const id = graphic.match(/id="(\d+)"/)![1];
      expect(warnings.filter(w => w.sourceObjectId === id).map(w => w.code))
        .toEqual(["cdxml.graphic_placeholder", "cdxml.charge_symbol_mismatch"]);
      expect(warnings.find(w => w.code === "cdxml.charge_symbol_mismatch")!.message).toMatch(message);
      expect(await chemistry(moleculeOf(document))).toEqual(expected);
      expect(moleculeOf(document).atoms.every(atom => atom.markCharge === undefined)).toBe(true);
    }
  });

  it("credits one sign per atom and keeps a second sign for the same charge as a placeholder", async () => {
    const { document, warnings } = open(file(linkedPlus, sign(57, "Plus", 94, 68, 7)));
    expect(marksOf(document)).toHaveLength(1);
    expect(moleculeOf(document).atoms.find(atom => atom.element === "N")).toMatchObject({ formalCharge: 1, markCharge: 1 });
    expect(warnings.find(w => w.code === "cdxml.charge_symbol_mismatch")?.message).toMatch(/second sign for atom 7/);
    expect((await chemistry(moleculeOf(document))).net).toBe(0);
  });
});

const nitrogenOf = (document: ChemDraftDocument) => moleculeOf(document).atoms.find(atom => atom.element === "N")!;
/** The bare file with nitrogen 7 carrying another charge. */
const withNitrogenCharge = (contents: string, charge: number) =>
  contents.replace('Element="7" Charge="1"', `Element="7"${charge ? ` Charge="${charge}"` : ""}`);
const symbolsIn = (contents: string) => contents.match(/<graphic [^>]*SymbolType="(?:Circle)?(?:Plus|Minus)"[^]*?<\/graphic>/g) ?? [];
/** A document's chemistry and charge-mark appearance, which every round trip must keep. */
async function state(document: ChemDraftDocument) {
  return { chemistry: await chemistry(moleculeOf(document)),
    marks: marksOf(document).map(mark => ({ charge: mark.charge, chargeStyle: mark.chargeStyle, width: mark.width, height: mark.height,
      style: mark.style, atom: moleculeOf(document).atoms.find(atom => atom.id === mark.anchor.atomId)?.element,
      centre: [mark.x + mark.width / 2, mark.y + mark.height / 2].map(value => Number(value.toFixed(3))) })) };
}

describe("charge sign size, magnitude and source data (review of #757)", () => {
  it("sizes the imported mark from the sign's box so it draws about as wide as the source sign, and keeps it through a save", async () => {
    // The source's 7.5 pt handle draws a sign about 4 pt wide with strokes about as thin as its bonds.
    const { document } = open(file(linkedPlus, circledMinus));
    const [plus, minus] = marksOf(document);
    for (const mark of [plus, minus]) {
      expect([mark.width, mark.height]).toEqual([10, 10]);
      expect(mark.style.strokeWidth).toBeCloseTo(10 / 12, 9);
    }
    const fragments = planPageSvgRender({ ...document.pages[0], objects: [plus] }).fragments;
    const bar = fragments.find(fragment => fragment.key.startsWith("charge-bar-"))!;
    const barWidthPt = (Number(bar.attrs.x2) - Number(bar.attrs.x1)) * 0.75;
    expect(barWidthPt).toBeGreaterThan(3.5);
    expect(barWidthPt).toBeLessThan(4.5);
    // The stroke follows the size: 0.625 pt, where the tool's default size draws 1.125 pt.
    expect(Number(bar.attrs["stroke-width"]) * 0.75).toBeCloseTo(0.625, 6);

    const expected = await state(document);
    const saved = exportDocumentToCdxml(document, { embedNativePayload: false });
    expect(saved.warnings).toEqual([]);
    expect(symbolsIn(saved.contents).map(symbol => symbol.match(/BoundingBox="([^"]+)"/)![1])).toEqual(["106 68 98.5 68", "120 58 112.5 58"]);
    const reopened = open(saved.contents).document;
    expect(await state(reopened)).toEqual(expected);
    expect(await state(open(exportDocumentToCdxml(reopened, { embedNativePayload: false }).contents).document)).toEqual(expected);
  });

  it("writes a charge-tool mark of the default size as a 13.5 pt sign that reopens at the same size and stroke", async () => {
    const tool = open(file(sign(50, "Plus", 106, 68, 7, { handle: 13.5 }))).document;
    expect(marksOf(tool)[0]).toMatchObject({ width: 18, height: 18, style: { source: "chemdraft-native-charge" } });
    expect(marksOf(tool)[0].style.strokeWidth).toBeUndefined();
    const saved = exportDocumentToCdxml(tool, { embedNativePayload: false });
    expect(symbolsIn(saved.contents)[0]).toMatch(/BoundingBox="106 68 92.5 68"/);
    expect(await state(open(saved.contents).document)).toEqual(await state(tool));
  });

  it("imports a sign for a charge of 2 or more as a placeholder and says why, changing no charge", async () => {
    for (const [charge, graphic] of [[2, sign(58, "Plus", 106, 68, 7)], [-2, sign(59, "CircleMinus", 106, 68, 7)]] as const) {
      const contents = withNitrogenCharge(file(graphic), charge);
      const expected = await chemistry(moleculeOf(open(withNitrogenCharge(file(), charge)).document));
      const { document, warnings } = open(contents);
      expect(marksOf(document)).toEqual([]);
      expect(placeholdersOf(document)).toHaveLength(1);
      expect(nitrogenOf(document)).toMatchObject({ formalCharge: charge });
      expect(nitrogenOf(document).markCharge).toBeUndefined();
      expect(await chemistry(moleculeOf(document))).toEqual(expected);
      const id = graphic.match(/id="(\d+)"/)![1];
      expect(warnings.filter(w => w.sourceObjectId === id).map(w => w.code)).toEqual(["cdxml.graphic_placeholder", "cdxml.charge_symbol_mismatch"]);
      if (charge > 0) {
        expect(warnings.find(w => w.code === "cdxml.charge_symbol_mismatch")!.message)
          .toMatch(/charge sign 58 \(Plus, \+\) cannot show atom 7's whole charge \+2: only a charge of exactly \+1 or -1/);
      }
    }
  });

  it("exports a mark for a whole charge of 2 or more, for part of its atom's charge, or with its own thickness payload-only with no sign", async () => {
    const imported = open(file(linkedPlus)).document;
    const variants: [string, (atom: MoleculeAtom, mark: ElectronMarkObject) => void][] = [
      // A +2 mark showing all of a +2 atom's charge.
      ["whole +2", (atom, mark) => { atom.formalCharge = 2; atom.markCharge = 2; mark.charge = 2; }],
      // A +1 mark showing part of a +2 atom's charge; the rest is the atom's own.
      ["part of +2", atom => { atom.formalCharge = 2; }],
      // A +1 mark whose thickness is not the one its size gives: a sign cannot say it, so it is not a sign.
      ["thickness", (_, mark) => { mark.style = { ...mark.style, strokeWidth: 2 }; }]
    ];
    for (const [label, change] of variants) {
      const document = structuredClone(imported);
      change(nitrogenOf(document), marksOf(document)[0]);
      const expected = await chemistry(moleculeOf(document));
      for (const embedNativePayload of [false, true]) {
        const saved = exportDocumentToCdxml(document, { embedNativePayload });
        expect(symbolsIn(saved.contents), label).toEqual([]);
        expect(saved.contents).not.toMatch(/attribute="Charge"/);
        expect(saved.contents).toMatch(new RegExp(`<n [^>]*Element="7"[^>]*Charge="${nitrogenOf(document).formalCharge}"`));
        expect(saved.warnings.map(w => w.code), label).toContain("cdxml.electron_mark_appearance_payload_only");
        const reopened = open(saved.contents).document;
        expect(await chemistry(moleculeOf(reopened)), label).toEqual(expected);
        if (embedNativePayload) expect(await state(reopened)).toEqual(await state(document));
      }
    }
  });

  it("imports a sign with extra source data as a mark and names what was not imported", async () => {
    const expected = await chemistry(moleculeOf(open(file()).document));
    const graphic = sign(60, "Plus", 106, 68, 7, { attributes: ' Z="12" LineType="Bold" FrameType="Plain"', content: '<objecttag Name="note"/>' })
      .replace('attribute="Charge"', 'attribute="Charge" Display="1"');
    const { document, warnings } = open(file(graphic));
    expect(marksOf(document)).toHaveLength(1);
    expect(placeholdersOf(document)).toEqual([]);
    expect(await chemistry(moleculeOf(document))).toEqual(expected);
    const dropped = warnings.filter(w => w.code === "cdxml.charge_symbol_data_dropped");
    expect(dropped).toHaveLength(1);
    expect(dropped[0].sourceObjectId).toBe("60");
    expect(dropped[0].message).toBe("CDXML charge sign 60 (Plus) was imported as atom 7's charge mark, but its attribute LineType, " +
      "attribute FrameType, represent attribute Display, <objecttag> element have no place on a charge mark; they were not imported and will " +
      "not be saved. No atom's charge was changed.");
    // A second link is not one link: which atom the sign shows is unclear, so it stays a placeholder.
    const twoLinks = open(file(sign(66, "Plus", 106, 68, 7, { content: '<represent attribute="Charge" object="9"/>' })));
    expect(marksOf(twoLinks.document)).toEqual([]);
    expect(twoLinks.warnings.find(w => w.code === "cdxml.charge_symbol_mismatch")?.message).toMatch(/66 \(Plus, \+\) is not linked to any atom's charge/);
    // The kept attributes and the one link alone say nothing.
    expect(open(file(sign(61, "Plus", 106, 68, 7, { attributes: ' Z="12" color="4"' }))).warnings
      .filter(w => w.code === "cdxml.charge_symbol_data_dropped")).toEqual([]);
  });

  it("keeps a sign linked to a missing or duplicated atom id as a placeholder", async () => {
    const duplicated = file(sign(62, "Minus", 120, 58, 9)).replace('<fragment id="41">', '<fragment id="41"><n id="9" p="140 140" Element="8" Charge="-1"/>');
    for (const [contents, id, reason] of [
      [file(sign(62, "Plus", 106, 68, 77)), "62", /charge sign 62 \(Plus, \+\) is linked to atom 77, which is not one atom of this page/],
      [duplicated, "62", /charge sign 62 \(Minus, -\) is linked to atom 9, which is not one atom of this page/]
    ] as const) {
      const bare = contents.replace(/<graphic[^]*?<\/graphic>/, "");
      const expected = await chemistry(moleculeOf(open(bare).document));
      const { document, warnings } = open(contents);
      expect(marksOf(document)).toEqual([]);
      expect(placeholdersOf(document)).toHaveLength(1);
      expect(moleculeOf(document).atoms.every(atom => atom.markCharge === undefined)).toBe(true);
      expect(await chemistry(moleculeOf(document))).toEqual(expected);
      expect(warnings.filter(w => w.sourceObjectId === id).map(w => w.code)).toEqual(["cdxml.graphic_placeholder", "cdxml.charge_symbol_mismatch"]);
      expect(warnings.find(w => w.code === "cdxml.charge_symbol_mismatch")!.message).toMatch(reason);
    }
  });

  it("attaches a sign to its atom in another fragment", async () => {
    const ammonium = '<fragment id="70"><n id="71" p="200 100" Element="7" Charge="1" NumHydrogens="4"/></fragment>';
    const contents = file(sign(63, "CirclePlus", 207, 93, 71)).replace("</fragment>", `</fragment>${ammonium}`);
    const { document, warnings } = open(contents);
    const molecules = document.pages[0].objects.filter((object): object is MoleculeObject => object.type === "molecule");
    expect(molecules).toHaveLength(2);
    const [mark] = marksOf(document);
    expect(mark.anchor).toEqual({ kind: "atom", objectId: molecules[1].id, atomId: molecules[1].atoms[0].id });
    expect(molecules[1].atoms[0]).toMatchObject({ formalCharge: 1, markCharge: 1 });
    expect(molecules[0].atoms.every(atom => atom.markCharge === undefined)).toBe(true);
    expect(warnings.filter(w => w.code === "cdxml.charge_symbol_mismatch")).toEqual([]);
    const saved = exportDocumentToCdxml(document, { embedNativePayload: false });
    expect(saved.warnings).toEqual([]);
    const reopened = open(saved.contents).document;
    const again = reopened.pages[0].objects.filter((object): object is MoleculeObject => object.type === "molecule");
    expect(again[1].atoms[0]).toMatchObject({ element: "N", formalCharge: 1, markCharge: 1 });
    expect(marksOf(reopened)[0].anchor.objectId).toBe(again[1].id);
  });

  it("imports a sign for an atom that is also a radical, keeping the radical and the charge", async () => {
    const contents = file(linkedPlus).replace('Element="7" Charge="1"', 'Element="7" Charge="1" Radical="Doublet"');
    const bare = open(contents.replace(/<graphic[^]*?<\/graphic>/, "")).document;
    const expected = await chemistry(moleculeOf(bare));
    expect(nitrogenOf(bare).markRadicals).toBe(1);
    const { document, warnings } = open(contents);
    expect(warnings.filter(w => w.code === "cdxml.charge_symbol_mismatch" || w.code === "cdxml.graphic_placeholder")).toEqual([]);
    expect(nitrogenOf(document)).toMatchObject({ formalCharge: 1, markCharge: 1, markRadicals: 1 });
    expect(marksOf(document).map(mark => [mark.charge, mark.radical])).toEqual([[1, undefined]]);
    expect(await chemistry(moleculeOf(document))).toEqual(expected);
    const saved = exportDocumentToCdxml(document, { embedNativePayload: false });
    expect(saved.contents).toMatch(/<n [^>]*Element="7"[^>]*Charge="1"/);
    expect(saved.contents).toMatch(/<n [^>]*Element="7"[^>]*Radical="Doublet"/);
    // The radical stays the atom's own dot, never folded into the sign.
    expect(saved.contents).not.toMatch(/SymbolType="Circle(?:Plus|Minus)"/);
    expect(symbolsIn(saved.contents)).toHaveLength(1);
    const reopened = open(saved.contents).document;
    expect(nitrogenOf(reopened)).toMatchObject({ formalCharge: 1, markCharge: 1, markRadicals: 1 });
    expect(await chemistry(moleculeOf(reopened))).toEqual(expected);
  });

  it("keeps a coloured sign's colour through import and CDXML and CDX saves", async () => {
    const { document, warnings } = open(file(sign(64, "Minus", 120, 58, 9, { attributes: ' color="4"' })));
    expect(warnings.filter(w => w.code.startsWith("cdxml.charge_symbol") || w.code === "cdxml.color_index_invalid")).toEqual([]);
    expect(marksOf(document)[0].style.color).toBe("#cc0000");
    const expected = await state(document);
    const saved = exportDocumentToCdxml(document, { embedNativePayload: false });
    expect(saved.warnings).toEqual([]);
    expect(symbolsIn(saved.contents)[0]).toMatch(/ color="\d+"/);
    expect(await state(open(saved.contents).document)).toEqual(expected);
    const binary = exportDocumentToCdx(document, { embedNativePayload: false });
    expect(binary.warnings).toEqual([]);
    expect(await state(importCdx(binary.bytes).document!)).toEqual(expected);
  });

  it("round-trips signs through binary CDX, with and without the embedded payload, keeping size and chemistry", async () => {
    const { document } = open(file(sign(65, "CirclePlus", 106, 68, 7, { handle: 6 }), linkedMinus));
    expect(marksOf(document).map(mark => mark.width)).toEqual([8, 10]);
    const expected = await state(document);
    for (const embedNativePayload of [false, true]) {
      const binary = exportDocumentToCdx(document, { embedNativePayload });
      expect(binary.warnings).toEqual([]);
      const reopened = importCdx(binary.bytes);
      expect(reopened.document).toBeDefined();
      expect(placeholdersOf(reopened.document!)).toEqual([]);
      expect(await state(reopened.document!)).toEqual(expected);
      // And back out of CDX to CDXML.
      const resaved = exportDocumentToCdxml(reopened.document!, { embedNativePayload: false });
      expect(resaved.warnings).toEqual([]);
      expect(await state(open(resaved.contents).document)).toEqual(expected);
    }
  });
});
