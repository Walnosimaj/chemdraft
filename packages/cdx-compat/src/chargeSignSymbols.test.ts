import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { moleculeToMolfileV2000, type ChemDraftDocument, type ElectronMarkObject, type MoleculeObject } from "@chemdraft/chem-core";
import { nativeBondOrderResolution } from "@chemdraft/layout-engine";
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
const sign = (id: number, type: string, x: number, y: number, atom?: number) =>
  `<graphic id="${id}" GraphicType="Symbol" SymbolType="${type}" BoundingBox="${x} ${y} ${x - 3.75} ${y}">` +
  `${atom === undefined ? "" : `<represent attribute="Charge" object="${atom}"/>`}</graphic>`;
const file = (...signs: string[]) =>
  `<CDXML><page id="40" BoundingBox="0 0 612 792"><fragment id="41">${nodes}${bonds}</fragment>${signs.join("")}</page></CDXML>`;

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
  document.pages[0].objects.filter((object): object is ElectronMarkObject => object.type === "electron-mark");
const placeholdersOf = (document: ChemDraftDocument) =>
  document.pages[0].objects.filter(object => object.type === "graphic" && object.compatibility?.originalId !== undefined &&
    ["50", "51", "52", "53", "54", "55", "56"].includes(object.compatibility.originalId));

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
    const imported = open(file(linkedPlus)).document;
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
