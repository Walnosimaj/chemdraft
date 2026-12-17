import { beforeAll, describe, expect, it, vi } from "vitest";
import type { ChemDraftDocument, MoleculeObject } from "@chemdraft/chem-core";
import type { ClipboardDetectedPayload } from "@chemdraft/clipboard-adapter";
import * as clipboard from "@chemdraft/clipboard-adapter";
import { chemicalIdentitySource, molfileAtomMapNumbers, moleculeSmiles } from "@chemdraft/document-workflow-core";
import type { ExportWarning } from "@chemdraft/export-engine";
import { compositionFromRdkitJson, ensureRdkit } from "@chemdraft/rdkit-adapter";
import { computeStructureIdentifiers } from "@chemdraft/rdkit-adapter/identifiers";
import { createPhase4Document, getSelectedMolecule } from "./documentWorkflow";
import { applyClipboardPastePayload, releaseReaderRun } from "./testSupport/molPasteUnderTest";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
const { inspectClipboardPayload, parseMolfileGraph } = clipboard;

const CL = [
  "chlorine",
  "  ChemDraft         2D",
  "",
  "  1  0  0  0  0  0  0  0  0  0999 V2000",
  "    0.0000    0.0000    0.0000 Cl  0  0  0  0  0  0  0  0  0  0  0  0",
  "M  END"
];
const F = [
  "fluorine",
  "  ChemDraft         2D",
  "",
  "  1  0  0  0  0  0  0  0  0  0999 V2000",
  "    0.0000    0.0000    0.0000 F   0  0  0  0  0  0  0  0  0  0  0  0",
  "M  END"
];
const X = [
  "chlorine", "  ChemDraft         2D", "",
  "  0  0  0     0  0            999 V3000",
  "M  V30 BEGIN CTAB", "M  V30 COUNTS 1 0 0 0 0",
  "M  V30 BEGIN ATOM", "M  V30 1 Cl 0 0 0 0", "M  V30 END ATOM",
  "M  V30 END CTAB", "M  END"
];
const BAD = [
  "short table", "  ChemDraft         2D", "",
  "  2  0  0  0  0  0  0  0  0  0999 V2000",
  CL[4], "M  ISO  1   1  37", "M  END"
];
const D = [">  <NOTE>", "sample description", ""];
const S = "$$$$";
const LF = "\n", CRLF = "\r\n";
const RXN = ["$RXN", "example", "  ChemDraft", "", "  1  1", "$MOL", ...F, "$MOL", ...CL];
const Z = [
  "No stereocenters", "  ChemDraft         3D", "",
  "  4  3  0  0  0  0  0  0  0  0999 V2000",
  "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "    1.5000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "    2.2000    1.2800    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "    3.2000    1.5000    1.1000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "  1  2  1  0  0  0  0", "  2  3  1  0  0  0  0", "  3  4  1  0  0  0  0", "M  END"
];
const MAP = [...CL.slice(0, 4), CL[4].slice(0, 60) + "  7" + CL[4].slice(63), CL[5]];
const RAD = [...CL.slice(0, 5), "M  RAD  1   1   1", CL[5]];

const point = { x: 300, y: 250 };
const V2000 = "Pasted editable MOL V2000 structure";
const V3000 = "Pasted editable MOL V3000 structure";
const omitted = (count: number) => count === 1
  ? "left out 1 other record that is not a readable MOL structure"
  : `left out ${count} other records that are not readable MOL structures`;
const omission = (count: number) => ({ code: "clipboard.sdf_records_left_out", message: omitted(count) });
const flatImport = {
  code: "clipboard.molfile_imported",
  message: "Pasted from MOL clipboard text; unsupported MOL fields were not imported into native geometry."
};
const parseFailed = "ChemDraft detected a MOL structure on the clipboard, but could not parse it: ";
const missingCounts = parseFailed + "V2000 molfile is missing its atom/bond counts line.";
const noAtoms = parseFailed + "Cannot paste MOL payload: no atoms were found.";
const header = "3D MOL paste refused: the block's header could not be read.";
const waiting = "3D MOL paste is waiting for the chemistry engine to load. Paste again in a moment.";
const mapSuffix = "atom-map numbers are not kept yet; they will be dropped on export or when the structure is edited";
const singlet = {
  code: "clipboard.radical_singlet_unsupported",
  message: "Atom 1 (Cl) is marked as a singlet radical (paired electrons); ChemDraft cannot represent that, so it was " +
    "read as an ordinary atom and its hydrogen count may differ."
};

type Identity = [smiles: string, formula: string, charge: number, atoms: number, bonds: number];
const chlorine: Identity = ["Cl", "ClH", 0, 1, 0];
const fluorine: Identity = ["F", "FH", 0, 1, 0];

beforeAll(() => installDomRdkitLoader());

function inspect(text: string): ClipboardDetectedPayload {
  return inspectClipboardPayload({ types: ["text/plain"], textItems: [{ type: "text/plain", text }] });
}

function paste(text: string, document = createPhase4Document()) {
  const payload = inspect(text);
  expect(payload.kind).toBe("molfile");
  return applyClipboardPastePayload(document, payload, point, {});
}

function expectRefusal(document: ChemDraftDocument, result: ReturnType<typeof paste>, code: string, message: string) {
  expect(result.document).toBe(document);
  expect(result.selectedObjectId).toBeUndefined();
  expect(result.status).toBe(message);
  expect(result.warnings).toEqual([{ code, message }]);
}

function refuse(text: string, code: string, message: string) {
  const document = createPhase4Document();
  expectRefusal(document, paste(text, document), code, message);
}

// Sources the release reader already refuses, under its own wording, without changing anything:
// the document and selection checks pass there, and only the wording is the gap.
function refusedWithoutChange(text: string) {
  const document = createPhase4Document();
  const result = paste(text, document);
  expect(result.document).toBe(document);
  expect(result.selectedObjectId).toBeUndefined();
}

function selected(result: ReturnType<typeof paste>): MoleculeObject {
  const molecule = getSelectedMolecule(result.document);
  expect(molecule).toBeDefined();
  expect(result.selectedObjectId).toBe(molecule!.id);
  return molecule!;
}

/** Native chemistry of the drawing, compared with the engine's reading of the standalone block. */
async function expectIdentity(molecule: MoleculeObject, reference: string,
  [smiles, formula, charge, atoms, bonds]: Identity, index = 0) {
  const expected = (await computeStructureIdentifiers(reference))?.smiles;
  expect(expected).toBeDefined();
  expect(expected).toBe((await computeStructureIdentifiers(smiles))?.smiles);
  const warnings: ExportWarning[] = [];
  const drawn = await moleculeSmiles(molecule, index, warnings, computeStructureIdentifiers);
  expect(typeof drawn).toBe("string");
  expect(drawn).toBe(expected);
  const rdkit = await ensureRdkit();
  const identityWarnings: string[] = [];
  const mol = rdkit.get_mol(chemicalIdentitySource(molecule, identityWarnings, "v2000").molfile,
    JSON.stringify({ removeHs: false }));
  expect(mol).toBeTruthy();
  try {
    const composition = compositionFromRdkitJson(JSON.parse(mol!.get_json!()));
    expect([composition.formula, composition.formalCharge, composition.atomCount, composition.bondCount])
      .toEqual([formula, charge, atoms, bonds]);
  } finally { mol!.delete(); }
  expect(identityWarnings).toEqual([]);
  expect(molecule.atoms).toHaveLength(atoms);
  expect(molecule.bonds).toHaveLength(bonds);
  expect(molecule.atoms.every(atom => atom.formalCharge === 0 && atom.isotope === undefined && !atom.markRadicals))
    .toBe(true);
  expect(molecule.bonds.every(bond => !bond.stereo && !["wedge", "hashed", "wavy"]
    .includes(bond.display?.bondStyle ?? ""))).toBe(true);
}

describe("3D retry, cold and then warmed", () => {
  it("keeps the header refusal for D/S/Z with the engine cold", () => {
    refuse([...D, S, ...Z].join(LF), "clipboard.molfile_3d_paste", header);
  });

  it("waits on the first 3D retry, then inserts butane with one notice", async () => {
    const text = ["M  END", ...D, S, ...Z].join(LF);
    refuse(text, "clipboard.molfile_3d_paste", waiting);
    let result: ReturnType<typeof paste> | undefined;
    await vi.waitFor(() => {
      result = paste(text);
      expect(result.status).toBe(`${V2000}; ${omitted(1)}`);
    }, { timeout: 60_000, interval: 100 });
    const molecule = selected(result!);
    expect(result!.warnings).toEqual([flatImport, omission(1)]);
    expect(molecule.structureFormat).toBe("molfile-v2000");
    await expectIdentity(molecule, Z.join(LF), ["CCCC", "C4H10", 0, 4, 3]);
    expect(molecule.bonds.every(bond => bond.order === "single")).toBe(true);
    const stored = parseMolfileGraph(molecule.structure, { includeZ: true });
    expect(stored.atoms.every(atom => atom.z === 0)).toBe(true);
  }, 90_000);

  it("keeps the header refusal for D/S/Z with the engine warm", () => {
    refuse([...D, S, ...Z].join(LF), "clipboard.molfile_3d_paste", header);
  });
});

describe("recovering the sole readable SD record", () => {
  it.each([
    ["LF", [...D, S, ...CL].join(LF)],
    ["CRLF", [...D, S, ...CL].join(CRLF)],
    ["a trailing NUL", [...D, S, ...CL].join(LF) + "\0"]
  ])("inserts chlorine after a data-only record in %s", async (_name, text) => {
    const result = paste(text);
    expect(result.status).toBe(`${V2000}; ${omitted(1)}`);
    expect(result.warnings).toEqual([flatImport, omission(1)]);
    const molecule = selected(result);
    expect(molecule.structure).toBe(CL.join(LF));
    expect(molecule.structureFormat).toBe("molfile-v2000");
    await expectIdentity(molecule, CL.join(LF), chlorine);
  });

  it("counts two omitted pieces", async () => {
    const result = paste([...D, S, "ordinary continuation", S, ...CL].join(LF));
    expect(result.status).toBe(`${V2000}; ${omitted(2)}`);
    expect(result.warnings).toEqual([flatImport, omission(2)]);
    const molecule = selected(result);
    expect(molecule.structure).toBe(CL.join(LF));
    await expectIdentity(molecule, CL.join(LF), chlorine);
  });

  it("adds no notice when the other pieces are blank", async () => {
    const result = paste(["", S, ...CL].join(LF));
    expect(result.status).toBe(V2000);
    expect(result.warnings).toEqual([flatImport]);
    const molecule = selected(result);
    expect(molecule.structure).toBe(CL.join(LF));
    await expectIdentity(molecule, CL.join(LF), chlorine);
  });

  it("uses the record's own format, not the whole item's", async () => {
    const result = paste([">  <NOTE>", "scanner V3000", "", S, ...CL].join(LF));
    expect(result.status).toBe(`${V2000}; ${omitted(1)}`);
    expect(result.warnings).toEqual([flatImport, omission(1)]);
    const molecule = selected(result);
    expect(molecule.structureFormat).toBe("molfile-v2000");
    expect(molecule.structure).toBe(CL.join(LF));
    await expectIdentity(molecule, CL.join(LF), chlorine);
  });

  it("checks atom maps on the chosen record's text", async () => {
    const text = [...D, S, ...MAP].join(LF);
    expect(molfileAtomMapNumbers(MAP.join(LF))).toEqual([7]);
    expect(molfileAtomMapNumbers(text)).toEqual([]);
    const result = paste(text);
    expect(result.status).toBe(`${V2000}; ${mapSuffix}; ${omitted(1)}`);
    expect(result.warnings).toEqual([flatImport, omission(1)]);
    const molecule = selected(result);
    expect(molecule.structure).toBe(MAP.join(LF));
    await expectIdentity(molecule, CL.join(LF), chlorine);
  });

  it("keeps the reader's radical warning ahead of the omission", async () => {
    const result = paste([...D, S, ...RAD].join(LF));
    expect(result.status).toBe(`${V2000}; ${singlet.message}; ${omitted(1)}`);
    expect(result.warnings).toEqual([singlet, flatImport, omission(1)]);
    const molecule = selected(result);
    expect(molecule.structure).toBe(RAD.join(LF));
    await expectIdentity(molecule, CL.join(LF), chlorine);
  });
});

describe("whole-text reads that succeed are unchanged", () => {
  it("inserts F from F/S/BAD with the entire input stored", async () => {
    const text = [...F, S, ...BAD].join(LF);
    const result = paste(text);
    expect(result.status).toBe(V2000);
    expect(result.warnings).toEqual([flatImport]);
    const molecule = selected(result);
    expect(molecule.structure).toBe(text);
    await expectIdentity(molecule, F.join(LF), fluorine);
  });

  it.each([
    ["CL alone", CL.join(LF), CL.join(LF)],
    ["CL/S/D", [...CL, S, ...D].join(LF), [...CL, S, ...D].join(LF)],
    ["trailing fields and a closing separator", [...CL, ...D, S, ""].join(LF), [...CL, ...D, S, ""].join(LF)],
    ["a closing separator in CRLF with a trailing NUL", [...CL, ...D, S, ""].join(CRLF) + "\0", [...CL, ...D, S, ""].join(LF)]
  ])("inserts chlorine from %s", async (_name, text, stored) => {
    const result = paste(text);
    expect(result.status).toBe(V2000);
    expect(result.warnings).toEqual([flatImport]);
    const molecule = selected(result);
    expect(molecule.structure).toBe(stored);
    await expectIdentity(molecule, CL.join(LF), chlorine);
  });

  it.each([
    ["D/S/X", [...D, S, ...X].join(LF)],
    ["X/S/D", [...X, S, ...D].join(LF)]
  ])("inserts V3000 chlorine from %s with the complete source", async (_name, text) => {
    const result = paste(text);
    expect(result.status).toBe(V3000);
    expect(result.warnings).toEqual([flatImport]);
    const molecule = selected(result);
    expect(molecule.structure).toBe(text);
    await expectIdentity(molecule, CL.join(LF), chlorine);
  });

  it("pastes RXN text as F then Cl", async () => {
    const payload = inspect(RXN.join(LF));
    expect(payload.kind).toBe("rxnfile");
    const document = createPhase4Document();
    const result = applyClipboardPastePayload(document, payload, point, {});
    expect(result.status).toBe("Pasted 2 editable RXN molecule blocks");
    const molecules = result.document.pages[0]!.objects.filter((object): object is MoleculeObject => object.type === "molecule");
    expect(molecules).toHaveLength(2);
    await expectIdentity(molecules[0]!, F.join(LF), fluorine, 0);
    await expectIdentity(molecules[1]!, CL.join(LF), chlorine, 1);
  });

  it("pastes RXN text as F then Cl (release reader gap): per-block warnings", { fails: releaseReaderRun }, () => {
    const payload = inspect(RXN.join(LF));
    expect(payload.kind).toBe("rxnfile");
    const result = applyClipboardPastePayload(createPhase4Document(), payload, point, {});
    expect(result.warnings).toEqual([
      { code: "clipboard.rxn_not_implemented", message: "The clipboard contains RXN text, but RXN paste is not implemented yet." },
      { code: flatImport.code, message: `reactant 1: ${flatImport.message}` },
      { code: flatImport.code, message: `product 1: ${flatImport.message}` },
      { code: "clipboard.rxn_mol_blocks_imported", message: "ChemDraft extracted editable MOL blocks from the RXN clipboard " +
        "payload; reaction arrows, roles, and layout are not imported yet." }
    ]);
  });
});

describe("RXN block boundaries and per-block warnings", () => {
  const react = (lines: string[], document = createPhase4Document()) =>
    applyClipboardPastePayload(document, inspect(lines.join(CRLF)), point);
  const header = RXN.slice(0, 5);
  const br = CL.map(line => line.replace("chlorine", "bromine").replace("Cl ", "Br "));

  const unreadableRxn = [
    ["a blank line before a second CTAB in the reactant", [...RXN.slice(0, 4), "  1  0", "$MOL",
      ...F.slice(0, -1), ...X.slice(0, 4), "", ...X.slice(4, -1), " M END "], /reactant 1.*unterminated/],
    ["a flat V3000 product whose inner counts disagree", [...header, "$MOL", ...F, "$MOL",
      ...X.slice(0, -1).map(line => line.replace("COUNTS 1 0", "COUNTS 2 1")), " M  END "],
      /product 1.*declares 2 atoms and 1 bond, but the paste produced 1 atom and 0 bonds/],
    ["missing second marker", [...header, "$MOL", ...F, ...CL], /product 1.*missing.*\$MOL/],
    ["missing first terminator", [...header, "$MOL", ...F.slice(0, -1), "$MOL", ...CL], /reactant 1.*unterminated/],
    ["two connection tables without a boundary", [...header, "$MOL", ...F.slice(0, -1), ...CL, "$MOL", ...br], /reactant 1.*unterminated/],
    ["unterminated headerless reactant", [...header, "$MOL", ...F.slice(3, -1), "$MOL", ...CL.slice(3)], /reactant 1.*unterminated/],
    ["two junk lines before the product", [...header, "$MOL", "junk", "junk", "$MOL", ...CL], /reactant 1.*unterminated/],
    ["two junk lines before a headerless product", [...header, "$MOL", "junk", "junk", "$MOL", ...CL.slice(3)], /reactant 1.*unterminated/],
    ["short unreadable reactant before headerless product", [...header, "$MOL", "junk", "M  END", "$MOL", ...CL.slice(3)],
      /reactant 1 could not be read/],
    ["missing final terminator", RXN.slice(0, -1), /product 1.*unterminated/],
    ["padded delimiters followed by an extra bromine block",
      [...header, "$MOL", ...F.slice(0, -1), " M  END", "$MOL ", ...CL, "$MOL", ...br], /after the 2 molecule blocks/],
    ["trailing text", [...RXN, "", "unexpected"], /after the 2 molecule blocks/],
    ["extra block", [...RXN, "$MOL", ...F], /after the 2 molecule blocks/],
    ["invalid agent count", [...header.slice(0, 4), "  1  1 -1", ...RXN.slice(5)], /header.*counts/],
    ["missing agent", [...header.slice(0, 4), "  1  1  1", ...RXN.slice(5)], /agent 1.*missing.*\$MOL/]
  ] as const;
  // The release reader already refuses this one, under its own wording, without changing anything;
  // the others it pastes.
  const refusedByRelease = (name: string) => name === "two junk lines before the product";
  const reactOnF = (lines: readonly string[]) => {
    const document = paste(F.join(LF)).document;
    return { document, result: react([...lines], document) };
  };

  it.each(unreadableRxn.filter(([name]) => refusedByRelease(name)))("refuses %s without changing the document or selection", (_name, lines) => {
    const { document, result } = reactOnF(lines);
    expect(result.document).toBe(document);
    expect(result.selectedObjectId).toBeUndefined();
  });

  it.each(unreadableRxn.filter(([name]) => refusedByRelease(name)))("refuses %s without changing the document or selection (release reader gap): the refusal names the block", { fails: releaseReaderRun }, (_name, lines, reason) => {
    const { result } = reactOnF(lines);
    expect(result.status).toMatch(reason);
    expect(result.warnings).toContainEqual({ code: "clipboard.rxn_block_unreadable", message: result.status });
  });

  it.each(unreadableRxn.filter(([name]) => !refusedByRelease(name)))("refuses %s without changing the document or selection", { fails: releaseReaderRun }, (_name, lines, reason) => {
    const { document, result } = reactOnF(lines);
    expect(result.status).toMatch(reason);
    expect(result.warnings).toContainEqual({ code: "clipboard.rxn_block_unreadable", message: result.status });
    expect(result.document).toBe(document);
    expect(result.selectedObjectId).toBeUndefined();
  });

  it.each([
    ["blank separator", [...header, "$MOL", ...F, "", "$MOL", ...CL]]
  ] as const)("pastes F then Cl with %s", (_name, lines) => {
    const result = react([...lines]);
    expect(result.status).toBe("Pasted 2 editable RXN molecule blocks");
    const molecules = result.document.pages[0]!.objects.filter((o): o is MoleculeObject => o.type === "molecule");
    expect(molecules.map(molecule => molecule.atoms[0]?.element)).toEqual(["F", "Cl"]);
  });

  it("reports only the missing agent when the reactant's comment is $MOL", { fails: releaseReaderRun }, () => {
    const document = paste(CL.join(LF)).document;
    const result = react([...header.slice(0, 4), "  1  1  1", "$MOL",
      ...F.map((value, i) => i === 2 ? "$MOL" : value), "$MOL", ...CL], document);
    expect(result.status).toMatch(/agent 1 is missing its \$MOL line\..*declares 1.*0 were found/);
    expect(result.status).not.toMatch(/reactant|unterminated/);
    expect(result.document).toBe(document);
    expect(result.selectedObjectId).toBeUndefined();
  });

  it("names both mapped blocks in the atom-map notice", { fails: releaseReaderRun }, () => {
    const result = react([...header, "$MOL", ...MAP, "$MOL", ...MAP]);
    expect(result.status).toContain(`reactant 1, product 1: ${mapSuffix}`);
  });

  // The release reader labels the radical notice in the status, but not the map notice, and labels no warning.
  const labelled = (block: readonly string[]) => ({
    alone: paste(block.join(LF)), result: react([...header, "$MOL", ...F, "$MOL", ...block])
  });

  it.each([[RAD, singlet.message]] as const)("labels each product's standalone notices", (block, notice) => {
    expect(labelled(block).result.status).toContain(`product 1: ${notice}`);
  });

  it.each([[RAD, singlet.message]] as const)("labels each product's standalone notices (release reader gap): the product's warnings", { fails: releaseReaderRun }, (block) => {
    const { alone, result } = labelled(block);
    for (const { code, message } of alone.warnings) {
      expect(result.warnings).toContainEqual({ code, message: `product 1: ${message}` });
    }
  });

  it.each([[MAP, mapSuffix]] as const)("labels each product's standalone notices", { fails: releaseReaderRun }, (block, notice) => {
    const { alone, result } = labelled(block);
    expect(result.status).toContain(`product 1: ${notice}`);
    for (const { code, message } of alone.warnings) {
      expect(result.warnings).toContainEqual({ code, message: `product 1: ${message}` });
    }
  });
});

describe("refusals that recovery does not change", () => {
  it("keeps the missing counts refusal when two pieces are readable", () => {
    const document = createPhase4Document();
    const result = applyClipboardPastePayload(document, {
      kind: "molfile", format: "molfile-v2000", text: [...D, S, ...CL, S, ...F].join(LF), sourceType: "text/plain", warnings: []
    }, point, {});
    expectRefusal(document, result, "clipboard.molfile_parse_failed", missingCounts);
  });

  it("keeps the original refusal, quickly, when the separator count passes the recovery cap", () => {
    const document = createPhase4Document();
    const text = [...D, ...Array<string>(500_000).fill(S), ...CL].join(LF);
    const started = Date.now();
    const result = applyClipboardPastePayload(document, {
      kind: "molfile", format: "molfile-v2000", text, sourceType: "text/plain", warnings: []
    }, point, {});
    expect(Date.now() - started).toBeLessThan(5000);
    expectRefusal(document, result, "clipboard.molfile_parse_failed", missingCounts);
  });

  it("keeps the no-atoms refusal when an unreadable piece is detected", () => {
    refuse(["M  END", ...X.slice(1), S, ...F].join(LF), "clipboard.molfile_parse_failed", noAtoms);
  });
});

describe("paste checks the source against the molecule the reader returned", () => {
  it("checks a merged block without using the RXN splitter", { fails: releaseReaderRun }, () => {
    const source = [...F.slice(0, -1), ...X.slice(0, 4), "", ...X.slice(4)].join(LF);
    refuse(source, "clipboard.molfile_parse_failed", parseFailed + "The MOL block contains multiple connection tables before its terminator.");
  });

  const truncatedV2000 = F.join(LF).replace("  1  0  0", "  2  1  0");
  it("reports a truncated V2000 atom and bond table", () => {
    refusedWithoutChange(truncatedV2000);
  });

  it("reports a truncated V2000 atom and bond table (release reader gap): the refusal names the counts", { fails: releaseReaderRun }, () => {
    refuse(truncatedV2000, "clipboard.molfile_parse_failed",
      parseFailed + "The V2000 counts line declares 2 atoms and 1 bond, but the paste produced 1 atom and 0 bonds.");
  });

  const blankLoneV3000 = X.join(LF).replace("1 Cl 0", '1 "" 0');
  it("names an unreadable lone V3000 atom and reports that zero were produced", () => {
    refusedWithoutChange(blankLoneV3000);
  });

  it("names an unreadable lone V3000 atom and reports that zero were produced (release reader gap): the refusal names the atom and counts", { fails: releaseReaderRun }, () => {
    refuse(blankLoneV3000, "clipboard.molfile_parse_failed", parseFailed +
      "The V3000 counts line declares 1 atom and 0 bonds, but the paste produced 0 atoms and 0 bonds. " +
      "Atom 1 could not be read: its atom type is blank.");
  });

  const replaceField = (start: number, end: number, field: string) =>
    [...F.slice(0, 4), F[4]!.slice(0, start) + field + F[4]!.slice(end), F[5]!].join(LF);
  it.each([
    [replaceField(34, 36, " x"), "V2000 atom 1 has an invalid mass difference."]
  ])("names the atom when a source field cannot be read (%s)", (source, reason) => {
    refuse(source!, "clipboard.molfile_parse_failed", parseFailed + reason);
  });
  const fieldsRefusedUnderOtherWording = [
    [[...F.slice(0, -1), "M  ISO  1   1   ?", F[5]].join(LF), "V2000 atom 1 has an invalid M ISO mass."],
    [X.join(LF).replace("Cl 0 0 0 0", "Cl 0 0 0 0 MASS=37x"), "V3000 atom 1 has an invalid MASS field."]
  ];
  it.each(fieldsRefusedUnderOtherWording)("names the atom when a source field cannot be read (%s)", (source) => {
    refusedWithoutChange(source!);
  });
  it.each(fieldsRefusedUnderOtherWording)("names the atom when a source field cannot be read (%s) (release reader gap): the refusal names the atom", { fails: releaseReaderRun }, (source, reason) => {
    refuse(source!, "clipboard.molfile_parse_failed", parseFailed + reason);
  });
  it.each([
    [replaceField(31, 34, "   "), "V2000 atom 1 has an unreadable atom label."],
    [replaceField(36, 39, "  8"), "V2000 atom 1 has an invalid charge code."],
    [replaceField(60, 63, "  x"), "V2000 atom 1 has an invalid atom-map number."],
    [[...F.slice(0, -1), "M  CHG  1   1   ?", F[5]].join(LF), "V2000 atom 1 has an invalid M CHG charge."],
    [X.join(LF).replace("1 Cl 0", "1 42 0"), "V3000 atom 1 has an unreadable atom label."],
    [X.join(LF).replace("Cl 0 0 0 0", "Cl 0 0 0 bad"), "V3000 atom 1 has an invalid atom-map number."],
    ...["CHG=+x", "CHG=-1.5", "MASS=", "AAMAP=3x"].map(field => [
      X.join(LF).replace("Cl 0 0 0 0", `Cl 0 0 0 0 ${field}`), `V3000 atom 1 has an invalid ${field.split("=")[0]} field.`
    ])
  ])("names the atom when a source field cannot be read (%s)", { fails: releaseReaderRun }, (source, reason) => {
    refuse(source!, "clipboard.molfile_parse_failed", parseFailed + reason);
  });
});

describe("the paste reads one connection table and refuses lines it could misread", () => {
  const CO = [
    "methanol", "  ChemDraft         2D", "",
    "  2  1  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "M  END"
  ];
  const methanol: Identity = ["CO", "CH4O", 0, 2, 1];
  const nf = (indent: string) => [
    "  0  0  0     0  0            999 V3000",
    "M  V30 BEGIN CTAB", "M  V30 COUNTS 2 1 0 0 0", "M  V30 BEGIN ATOM",
    "M  V30 1 N 0 0 0 0", "M  V30 2 F 1.5 0 0 0", "M  V30 END ATOM",
    "M  V30 BEGIN BOND", "M  V30 1 1 1 2", "M  V30 END BOND", "M  V30 END CTAB", "M  END"
  ].map(line => indent + line);
  const failed = (line: number, text: string, reason: string) =>
    `${parseFailed}MOL paste refused: line ${line} ("${text}") ${reason}`;
  const indented = "is an M  V30 record indented with whitespace inside the connection table; it is neither read nor skipped.";

  it("refuses a continued COUNTS record followed by plain text and an indented M  V30 line", { fails: releaseReaderRun }, () => {
    const text = [...X.slice(0, 5), "M  V30 COUNTS 2 -", "plain text", "  M  V30 1 0 0 0",
      "M  V30 BEGIN ATOM", "M  V30 1 Cl 0 0 0 0", "M  V30 2 Cl 1.5 0 0 0", "M  V30 END ATOM",
      "M  V30 BEGIN BOND", "M  V30 1 1 1 2", "M  V30 END BOND", "M  V30 END CTAB", "M  END"].join(LF);
    refuse(text, "clipboard.molfile_parse_failed", parseFailed + 'MOL paste refused: line 6 ends with "-", continuing ' +
      'a V3000 record, but the next line, line 7 ("plain text"), is not an M  V30 line.');
  });

  const indentedAtomRecord = (counts: string) => X.join(LF).replace("COUNTS 1 0", `COUNTS ${counts}`)
    .replace("M  V30 END ATOM", "  M  V30 2 F 1.5 0 0 0\nM  V30 END ATOM");

  it.each(["1 0", "2 0"])("refuses an indented M  V30 atom record inside the CTAB (COUNTS %s), naming the line", counts => {
    refusedWithoutChange(indentedAtomRecord(counts));
  });

  it.each(["1 0", "2 0"])("refuses an indented M  V30 atom record inside the CTAB (COUNTS %s), naming the line (release reader gap): the refusal names the line", { fails: releaseReaderRun }, counts => {
    refuse(indentedAtomRecord(counts), "clipboard.molfile_parse_failed", failed(9, "  M  V30 2 F 1.5 0 0 0", indented));
  });

  it.each([["V2000", CL], ["V3000", X]] as const)("refuses a %s table after a single-space M END", { fails: releaseReaderRun }, (_name, second) => {
    const text = [...F.slice(0, -1), "M END", ...second].join(LF);
    refuse(text, "clipboard.molfile_parse_failed", failed(6, "M END",
      'is not the M  END terminator (written "M  END", with two spaces); the connection table is not read past it.'));
  });

  it("pastes a V2000 alias whose text looks like M  V30 BEGIN CTAB, as atom-block data", { fails: releaseReaderRun }, async () => {
    const text = [...CO.slice(0, -1), "A    1", "M  V30 BEGIN CTAB", "M  END"].join(LF);
    const result = paste(text);
    expect(result.status).toBe(V2000);
    const molecule = selected(result);
    expect(molecule.atoms.map(atom => atom.element)).toEqual(["C", "O"]);
    await expectIdentity(molecule, CO.join(LF), methanol);
  });

  const withEmptyRecord = (empty: string) => X.join(LF).replace("M  V30 END ATOM", `${empty}\nM  V30 END ATOM`);

  it.each(["M  V30", "M  V30  "])("never counts an empty %j record as a declared atom", async empty => {
    await expectIdentity(selected(paste(withEmptyRecord(empty))), CL.join(LF), chlorine);
  });

  it.each(["M  V30", "M  V30  "])("never counts an empty %j record as a declared atom (release reader gap): the count refusal and a clean paste", { fails: releaseReaderRun }, empty => {
    const declaredTwo = withEmptyRecord(empty).replace("COUNTS 1 0", "COUNTS 2 0");
    refuse(declaredTwo, "clipboard.molfile_parse_failed",
      parseFailed + "The V3000 counts line declares 2 atoms and 0 bonds, but the paste produced 1 atom and 0 bonds.");
    const result = paste(withEmptyRecord(empty));
    expect(result.status).toBe(V3000);
    expect(result.warnings).toEqual([flatImport]);
  });

  it.each(["  M  V30", "\tM  V30"])("refuses an indented empty %j record", { fails: releaseReaderRun }, empty => {
    const text = X.join(LF).replace("COUNTS 1 0", "COUNTS 2 0").replace("M  V30 END ATOM", `${empty}\nM  V30 END ATOM`);
    refuse(text, "clipboard.molfile_parse_failed", failed(9, empty, indented));
  });

  it("names the RXN block whose table holds an indented M  V30 record", { fails: releaseReaderRun }, () => {
    const product = X.map(line => line === "M  V30 END ATOM" ? "  M  V30 2 F 1.5 0 0 0\nM  V30 END ATOM" : line);
    const document = paste(F.join(LF)).document;
    const result = applyClipboardPastePayload(document, inspect([...RXN.slice(0, 5), "$MOL", ...F, "$MOL", ...product].join(LF)), point);
    expect(result.status).toBe("RXN paste refused: product 1 could not be read as a MOL block: MOL paste refused: " +
      `line 9 ("  M  V30 2 F 1.5 0 0 0") ${indented}`);
    expect(result.document).toBe(document);
    expect(result.selectedObjectId).toBeUndefined();
  });
});
