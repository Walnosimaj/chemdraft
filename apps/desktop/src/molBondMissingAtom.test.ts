import { describe, expect, it } from "vitest";
import type { MoleculeObject } from "@chemdraft/chem-core";
import { inspectClipboardPayload, type ParsedMolfileGraph } from "@chemdraft/clipboard-adapter";
import { createNativeMolfileMolecule, createPhase4Document } from "./documentWorkflow";
import { applyClipboardPastePayload, releaseReaderRun } from "./testSupport/molPasteUnderTest";

// 1.2.4 C-00 Part C row C5: pasting a V2000 MOL whose bond names a missing atom was reported as a
// clean paste while the bond was dropped (ethanol became CC.O). The paste must be refused whole.

function ethanol(secondBond: string, eol = "\n"): string {
  return [
    "ethanol", "  ChemDraft", "",
    "  3  2  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.2990    0.7500    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    2.5981    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0",
    secondBond,
    "M  END", ""
  ].join(eol);
}

function paste(text: string) {
  const document = createPhase4Document("MOL bond missing atom");
  const payload = inspectClipboardPayload({
    types: ["chemical/x-mdl-molfile"],
    textItems: [{ type: "chemical/x-mdl-molfile", text }]
  });
  expect(payload.kind).toBe("molfile");
  return { document, result: applyClipboardPastePayload(document, payload, { x: 260, y: 260 }) };
}

function molecules(result: { document: ReturnType<typeof createPhase4Document> }): MoleculeObject[] {
  return result.document.pages[0]!.objects.filter((object): object is MoleculeObject => object.type === "molecule");
}

describe("MOL paste with a bond naming a missing atom (C-00 C5)", () => {
  it("refuses the paste whole with the specific reader message", () => {
    const { document, result } = paste(ethanol("  2  9  1  0"));
    // Same document reference: nothing inserted, and MainWindow records no Undo step.
    expect(result.document).toBe(document);
    expect(molecules(result)).toHaveLength(0);
    expect(result.selectedObjectId).toBeUndefined();
    expect(result.status).toContain("V2000 bond 2 refers to atom 9, but the molfile has 3 atoms.");
    expect(result.status).not.toContain("Pasted editable");
    expect(result.warnings.map((warning) => warning.code)).toContain("clipboard.molfile_parse_failed");
  });

  it("refuses the CRLF variant the same way", () => {
    const { document, result } = paste(ethanol("  2  9  1  0", "\r\n"));
    expect(result.document).toBe(document);
    expect(result.status).toContain("V2000 bond 2 refers to atom 9, but the molfile has 3 atoms.");
  });

  it("still pastes valid ethanol with both bonds (LF and CRLF identical)", () => {
    const lf = paste(ethanol("  2  3  1  0")).result;
    const crlf = paste(ethanol("  2  3  1  0", "\r\n")).result;
    expect(lf.status).toBe("Pasted editable MOL V2000 structure");
    expect(crlf.status).toBe(lf.status);
    const [molecule] = molecules(lf);
    expect(molecule!.atoms.map((atom) => atom.element)).toEqual(["C", "C", "O"]);
    const element = new Map(molecule!.atoms.map((atom) => [atom.id, atom.element]));
    expect(molecule!.bonds.map((bond) => [element.get(bond.fromAtomId), element.get(bond.toAtomId), bond.order])).toEqual([
      ["C", "C", "single"], ["C", "O", "single"]
    ]);
    expect(molecules(crlf)).toEqual(molecules(lf));
  });

  it("does not silently drop a bond that reaches insertion with a missing atom", () => {
    // A graph built outside the reader (or by a future reader gap) must fail, not lose the bond.
    const graph: ParsedMolfileGraph = {
      format: "molfile-v2000",
      atoms: [
        { id: "atom_001", element: "C", x: 0, y: 0, formalCharge: 0 },
        { id: "atom_002", element: "C", x: 1.299, y: 0.75, formalCharge: 0 },
        { id: "atom_003", element: "O", x: 2.5981, y: 0, formalCharge: 0 }
      ],
      bonds: [
        { id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" },
        { id: "bond_002", fromAtomId: "atom_002", toAtomId: "atom_009", order: "single" }
      ],
      warnings: []
    };
    expect(() => createNativeMolfileMolecule(
      createPhase4Document("Graph"), { x: 260, y: 260 }, ethanol("  2  3  1  0"), "molfile-v2000", graph
    )).toThrow("MOL bond bond_002 refers to atom atom_009, which the structure does not contain.");
  });
});

// Round 2 (review of fdfc9c56e): each refusal must reach the status line with no insert and no Undo.

function v3000(atomLines: string[], bondLines: string[]): string {
  return [
    "query", "  ChemDraft", "",
    "  0  0  0     0  0            999 V3000",
    "M  V30 BEGIN CTAB",
    `M  V30 COUNTS ${atomLines.length} ${bondLines.length} 0 0 0`,
    "M  V30 BEGIN ATOM", ...atomLines.map((line) => `M  V30 ${line}`), "M  V30 END ATOM",
    "M  V30 BEGIN BOND", ...bondLines.map((line) => `M  V30 ${line}`), "M  V30 END BOND",
    "M  V30 END CTAB", "M  END", ""
  ].join("\n");
}

function expectRefused(text: string, message: string) {
  const { document, result } = paste(text);
  expect(result.document).toBe(document);
  expect(molecules(result)).toHaveLength(0);
  expect(result.status).toContain(message);
  expect(result.status).not.toContain("Pasted editable");
}

describe("MOL paste refusals, round 2 (C-00 C5)", () => {
  it("refuses a V3000 quoted atom list naming the atom and its type", () => {
    expectRefused(v3000(["1 C 0 0 0 0", "2 \"NOT [C,N]\" 1.299 0.75 0 0"], ["1 1 1 2"]),
      'V3000 atom 2 is a query atom list ("NOT [C,N]"), which ChemDraft cannot represent.');
  });

  it("tells the user why the atom a bond names could not be read", () => {
    expectRefused(v3000(["1 C 0 0 0 0", "10 C bad 0 0 0"], ["1 1 1 10"]),
      'V3000 bond 1 refers to atom 10, but atom 10\'s line could not be read: its x coordinate "bad" is not a number.');
  });
});

describe("MOL paste of quoted V3000 fields, round 3 (C-00 C5)", () => {
  it("refuses a quoted atom list with a trailing space instead of pasting it as an element", () => {
    expectRefused(v3000(["1 \"NOT [C,N] \" 0 0 0 0", "2 C 1.299 0.75 0 0", "3 O 2.5981 0 0 0"], ["1 1 1 2", "2 1 2 3"]),
      'V3000 atom 1 is a query atom list ("NOT [C,N]"), which ChemDraft cannot represent.');
  });

  it("refuses a bond to an atom whose quoted coordinate is empty instead of pasting it at x=0", () => {
    expectRefused(v3000(["1 C 0 0 0 0", "2 C 1.299 0.75 0 0", "3 O 2.5981 0 0 0", "10 C \"\" 0 0 0"], ["1 1 1 2", "2 1 2 3", "3 1 3 10"]),
      'V3000 bond 3 refers to atom 10, but atom 10\'s line could not be read: its x coordinate "" is not a number.');
  });
});

// Round 4 keeps the round-2 tokenizer and atom-list scope rolled back to base 744d045f4.
// The two ENDPTS tests below now require refusal of the molfile.
const ethanolAtoms = ["1 C 0 0 0 0", "2 C 1.299 0.75 0 0", "3 O 2.5981 0 0 0"];
const haptoAtoms = ["1 Fe 0 0 0 0", "2 C 1 1 0 0", "3 C 1.299 0.75 0 0", "4 * 0.6 0.6 0 0"];

function elementBonds(molecule: MoleculeObject): string[][] {
  const element = new Map(molecule.atoms.map((atom) => [atom.id, atom.element]));
  return molecule.bonds.map((bond) => [element.get(bond.fromAtomId)!, element.get(bond.toAtomId)!, bond.order]);
}

describe("MOL paste of quoted fields and base equivalence, round 4 (C-00 C5)", () => {
  it("skips a bond line whose closing quote runs into the next field and warns, never pasting a 1-2 bond", () => {
    const { result } = paste(v3000(ethanolAtoms, ["1 1 1 2", "2 1 \"1\"2 99"]));
    const [molecule] = molecules(result);
    expect(molecule!.atoms.map((atom) => atom.element)).toEqual(["C", "C", "O"]);
    expect(elementBonds(molecule!)).toEqual([["C", "C", "single"]]);
    expect(result.warnings).toContainEqual(expect.objectContaining({
      code: "clipboard.v3000_bond_skipped", message: "Skipped unsupported V3000 bond line: 2 1 \"1\"2 99"
    }));
  });

  it("skips an atom whose quoted type is blank and warns, never pasting a blank element", () => {
    const { result } = paste(v3000([...ethanolAtoms, "10 \" \" 2 1 0 0"], ["1 1 1 2", "2 1 2 3"]));
    const [molecule] = molecules(result);
    expect(molecule!.atoms.map((atom) => atom.element)).toEqual(["C", "C", "O"]);
    expect(result.warnings).toContainEqual(expect.objectContaining({
      code: "clipboard.v3000_atom_skipped", message: "Skipped unsupported V3000 atom line: 10 \" \" 2 1 0 0"
    }));
  });

  it("refuses a bond to an atom whose quoted type is blank, saying why", () => {
    expectRefused(v3000([...ethanolAtoms, "10 \" \" 2 1 0 0"], ["1 1 1 2", "2 1 3 10"]),
      "V3000 bond 2 refers to atom 10, but atom 10's line could not be read: its atom type is blank.");
  });

  it("refuses a pasted lowercase Endpts= bond", () => {
    expectRefused(v3000(haptoAtoms, ["1 1 2 3", "2 1 1 4 Endpts=(2 2 3) ATTACH=ALL"]),
      'V3000 bond 2 is a bond with several end points ("Endpts=(2 2 3)"), which ChemDraft cannot represent.');
  });

  it("refuses a pasted continued ENDPTS bond line", () => {
    expectRefused(v3000(haptoAtoms, ["1 1 2 3", "2 1 1 4-", " ENDPTS=(2 2 3) ATTACH=ALL"]),
      'V3000 bond 2 is a bond with several end points ("ENDPTS=(2 2 3)"), which ChemDraft cannot represent.');
  });

  it("pastes the 100-atom V2000 bond '   100  1  0  0  0  0' as base does", () => {
    const atoms = Array.from({ length: 100 }, (_, index) =>
      `${(index * 1.5).toFixed(4).padStart(10)}    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0`);
    const text = ["chain", "  ChemDraft", "", "100  1  0  0  0  0  0  0  0  0999 V2000", ...atoms, "   100  1  0  0  0  0", "M  END", ""]
      .join("\n");
    const { result } = paste(text);
    expect(result.status).toBe("Pasted editable MOL V2000 structure");
    const [molecule] = molecules(result);
    expect(molecule!.atoms).toHaveLength(100);
    expect(molecule!.bonds).toHaveLength(1);
  });
});

// Round 7: a blank line inside BEGIN ATOM / BEGIN BOND is not a skipped record, so it cannot stand
// in for a declared atom or bond; and a short flat V3000 atom row pastes as base 0b0a70dfd pasted it.
function v3000Declared(counts: string, atomLines: string[], bondLines: string[]): string {
  return [
    "blank", "  ChemDraft", "",
    "  0  0  0     0  0            999 V3000",
    "M  V30 BEGIN CTAB",
    `M  V30 COUNTS ${counts} 0 0 0`,
    "M  V30 BEGIN ATOM", ...atomLines, "M  V30 END ATOM",
    "M  V30 BEGIN BOND", ...bondLines, "M  V30 END BOND",
    "M  V30 END CTAB", "M  END", ""
  ].join("\n");
}

describe("MOL paste, round 7: blank V3000 lines and short flat rows", () => {
  it("refuses a declared atom replaced by a blank line instead of counting it as a skipped atom", { fails: releaseReaderRun }, () => {
    for (const blank of ["", "M  V30 ", "M  V30"]) {
      const { document, result } = paste(v3000Declared("2 0", ["M  V30 1 C 0 0 0 0", blank], []));
      expect(result.document).toBe(document);
      expect(molecules(result)).toHaveLength(0);
      expect(result.status).toContain("The V3000 counts line declares 2 atoms and 0 bonds, but the paste produced 1 atom and 0 bonds.");
      expect(result.status).not.toContain("Skipped unsupported V3000 atom line");
    }
  });

  it("refuses a declared bond replaced by a blank line", { fails: releaseReaderRun }, () => {
    const { document, result } = paste(v3000Declared("2 2", ["M  V30 1 C 0 0 0 0", "M  V30 2 C 1 0 0 0"], ["M  V30 1 1 1 2", ""]));
    expect(result.document).toBe(document);
    expect(result.status).toContain("The V3000 counts line declares 2 atoms and 2 bonds, but the paste produced 2 atoms and 1 bond.");
    expect(result.status).not.toContain("Skipped unsupported V3000 bond line");
  });

  const blankLineTable = () =>
    paste(v3000Declared("2 1", ["M  V30 1 C 0 0 0 0", "", "M  V30 2 O 1 0 0 0"], ["", "M  V30 1 1 1 2"]));

  it("pastes a table whose counts match, ignoring a blank line without a skipped-line warning", () => {
    const { result } = blankLineTable();
    const [molecule] = molecules(result);
    expect(elementBonds(molecule!)).toEqual([["C", "O", "single"]]);
  });

  it("pastes a table whose counts match, ignoring a blank line without a skipped-line warning (release reader gap): no skipped-line warning", { fails: releaseReaderRun }, () => {
    const { result } = blankLineTable();
    expect(result.status).toBe("Pasted editable MOL V3000 structure");
    expect(result.warnings.map((warning) => warning.code)).not.toContain("clipboard.v3000_atom_skipped");
    expect(result.warnings.map((warning) => warning.code)).not.toContain("clipboard.v3000_bond_skipped");
  });

  it("pastes short flat rows without an aamap field as unmapped atoms, as base did", () => {
    for (const row of ["M  V30 1 O 0 0 0", "M  V30 1 O 0 0"]) {
      const { result } = paste(v3000Declared("1 0", [row], []));
      expect(result.status).toBe("Pasted editable MOL V3000 structure");
      const [molecule] = molecules(result);
      expect(molecule!.atoms.map((atom) => [atom.element, atom.formalCharge])).toEqual([["O", 0]]);
    }
  });

  // The release reader reads the charge from the first two rows but not from the two with spaced equals signs.
  const shortRows = ["M  V30 1 O 0 0 0 CHG=-1", "M  V30 1 O 0 0 CHG=-1", "M  V30 1 O 0 0 CHG = -1", "M  V30 1 O 0 0 0 CHG =-1"];
  const spacedEqualsRows = shortRows.slice(2);
  const chargeOf = (result: ReturnType<typeof paste>["result"]) => {
    const [molecule] = molecules(result);
    return molecule!.atoms.map((atom) => [atom.element, atom.formalCharge]);
  };

  it("reads properties that start before the aamap field of a short row, as base did", () => {
    for (const row of shortRows) {
      const { result } = paste(v3000Declared("1 0", [row], []));
      expect(result.status).toBe("Pasted editable MOL V3000 structure");
      if (!spacedEqualsRows.includes(row)) expect(chargeOf(result)).toEqual([["O", -1]]);
    }
    const { result } = paste(v3000Declared("1 0", ["M  V30 1 O 0 0 0 AAMAP=4"], []));
    expect(result.status).toContain("Pasted editable MOL V3000 structure; atom-map numbers are not kept yet");
  });

  it.each(spacedEqualsRows)("reads properties that start before the aamap field of a short row, as base did (release reader gap): %j", { fails: releaseReaderRun }, (row) => {
    expect(chargeOf(paste(v3000Declared("1 0", [row], [])).result)).toEqual([["O", -1]]);
  });

  it("still refuses a positional aamap that is not an integer", { fails: releaseReaderRun }, () => {
    expectRefused(v3000Declared("1 0", ["M  V30 1 O 0 0 0 x"], []), "V3000 atom 1 has an invalid atom-map number.");
  });
});
