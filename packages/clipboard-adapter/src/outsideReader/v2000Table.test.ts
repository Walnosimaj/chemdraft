import { describe, expect, it } from "vitest";
import { parseMolfileGraph, type ParsedMolfileGraph } from "../index";
import { assertMolfilePasteCounts, readMolfileCtab, readOutsideMolfileGraph } from "./api";
import { OutsideReaderError } from "./issues";
import { readOutsideMolText } from "./read";
import type { OutsideMolRecord, OutsideReadResult, ReaderIssue } from "./result";
import { issueField } from "./v2000Columns";
import {
  emptyV2000PropertyValues,
  locateOutsideV2000Counts,
  readV2000Table,
  type V2000PropertyBlock,
  type V2000PropertyReader
} from "./v2000Table";

// Hand-written V2000 fixtures. Line numbers in texts are 1-based in the record.

type AtomOptions = {
  z?: number;
  mass?: number;
  charge?: number;
  parity?: number;
  hhh?: number;
  bbb?: number;
  valence?: number;
  HHH?: number;
  rrr?: number;
  iii?: number;
  map?: number;
  nnn?: number;
  eee?: number;
};

const f3 = (value: number | string) => String(value).padStart(3);

/** A fixed-column atom row. */
function atom(x: number, y: number, symbol: string, options: AtomOptions = {}): string {
  const o = { z: 0, mass: 0, charge: 0, parity: 0, hhh: 0, bbb: 0, valence: 0, HHH: 0, rrr: 0, iii: 0, map: 0, nnn: 0, eee: 0, ...options };
  return `${x.toFixed(4).padStart(10)}${y.toFixed(4).padStart(10)}${o.z.toFixed(4).padStart(10)} ${symbol.padEnd(3)}` +
    `${String(o.mass).padStart(2)}${f3(o.charge)}${f3(o.parity)}${f3(o.hhh)}${f3(o.bbb)}${f3(o.valence)}${f3(o.HHH)}` +
    `${f3(o.rrr)}${f3(o.iii)}${f3(o.map)}${f3(o.nnn)}${f3(o.eee)}`;
}

/** A fixed-column bond row. */
function bond(from: number, to: number, type = 1, stereo = 0, rest: [number, number, number] = [0, 0, 0]): string {
  return `${f3(from)}${f3(to)}${f3(type)}${f3(stereo)}${rest.map(f3).join("")}`;
}

type CountsOptions = { lll?: number; fff?: number; ccc?: number; sss?: number; xxx?: number; rrr?: number; ppp?: number; iii?: number; mmm?: string };

function counts(atoms: number, bonds: number, options: CountsOptions = {}): string {
  const o = { lll: 0, fff: 0, ccc: 0, sss: 0, xxx: 0, rrr: 0, ppp: 0, iii: 0, mmm: "999", ...options };
  return `${f3(atoms)}${f3(bonds)}${[o.lll, o.fff, o.ccc, o.sss, o.xxx, o.rrr, o.ppp, o.iii].map(f3).join("")}${o.mmm.padStart(3)} V2000`;
}

const HEADER = ["title", "  ChemDraft         2D", ""];
const mol = (rows: readonly string[]) => [...HEADER, ...rows].join("\n");
const METHANOL_ROWS = [counts(2, 1), atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), "M  END"];

function refusal(result: OutsideReadResult): ReaderIssue {
  if (result.kind !== "refusal") throw new Error(`expected a refusal, got ${result.kind}`);
  expect(result.issue.message).toBe(result.issue.prefix + result.issue.detail);
  return result.issue;
}

function record(result: OutsideReadResult): OutsideMolRecord {
  if (result.kind !== "mol") throw new Error(`expected a MOL record, got ${result.kind}: ${result.kind === "refusal" ? result.issue.message : ""}`);
  return result.record;
}

/** Every text read through `read`, for the framing parity check at the end of this file. */
const READ_TEXTS: string[] = [];
const read = (text: string, depth = false) => {
  READ_TEXTS.push(text);
  return readOutsideMolText(text, { hasDepth: () => depth });
};
const refusedWith = (text: string, depth = false) => refusal(read(text, depth));
const graphOf = (text: string): ParsedMolfileGraph => record(read(text)).graph;
const codes = (graph: ParsedMolfileGraph) => graph.warnings.map((warning) => warning.code);

/** Where each field stands, as refusals name it (1-based columns of the CTfile V2000 table). */
const PLACES: Record<string, string> = {
  ...Object.fromEntries([["aaa", 1], ["bbb", 4], ["lll", 7], ["fff", 10], ["ccc", 13], ["sss", 16], ["rrr", 22], ["mmm", 31]]
    .map(([name, first]) => [`counts ${name}`, `field "${name}" (columns ${first}-${Number(first) + 2})`])),
  "counts version": 'field "version" (columns 35-39)',
  "atom x": 'field "x" (columns 1-10)',
  "atom z": 'field "z" (columns 21-30)',
  "atom column 31": "column 31",
  "atom symbol": 'field "symbol" (columns 32-34)',
  "atom charge": 'field "charge" (columns 37-39)',
  "atom parity": 'field "parity" (columns 40-42)',
  "atom nnn": 'field "nnn" (columns 64-66)',
  ...Object.fromEntries([["first atom", 1], ["second atom", 4], ["type", 7], ["stereo", 10], ["xxx", 13], ["topology", 16], ["reacting center", 19]]
    .map(([name, first]) => [`bond ${name}`, `field "${name}" (columns ${first}-${Number(first) + 2})`]))
};

const notFixed = (line: number, place: string) =>
  `V2000 line ${line} is not in the fixed-column layout at ${place}; ChemDraft 1.2.5 reads only that layout.`;

/**
 * A refusal of the fixed-column layout naming `line` and the field: `"counts lll"`, `"atom symbol"`,
 * `"atom column 31"` or `"bond type"`.
 */
function expectNotFixed(issue: ReaderIssue, line: number, where: string): void {
  const place = PLACES[where];
  if (place === undefined) throw new Error(`no place for ${where}`);
  expect(issue.code).toBe("clipboard.v2000_not_fixed_columns");
  expect(issue.message).toBe(notFixed(line, place));
  expect(issue.line).toBe(line);
  expect(issueField(issue)).toBe(where.replace(/^(?:counts|atom|bond) /, ""));
}

function ring(size: number): { atoms: string[]; bonds: string[] } {
  const atoms = Array.from({ length: size }, (_, index) =>
    atom(Math.cos((2 * Math.PI * index) / size) * size * 0.25, Math.sin((2 * Math.PI * index) / size) * size * 0.25, "C"));
  const bonds = Array.from({ length: size }, (_, index) => bond(index + 1, index === size - 1 ? 1 : index + 2));
  return { atoms, bonds };
}

describe("locateOutsideV2000Counts", () => {
  it("finds a headered counts line by fitting its table", () => {
    expect(locateOutsideV2000Counts(mol(METHANOL_ROWS).split("\n"))).toMatchObject({ index: 3, atoms: 2, bonds: 1, header: true });
  });

  it("finds a standard tagged headerless counts line, and takes line 4 after a leading blank", () => {
    // Line 1 is blank, so the counts line stands at line 4: the O row there is no counts line.
    const short = ["", "  2  1", atom(0, 0, "C"), atom(1, 0, "O"), bond(1, 2), "M  END"];
    expect(locateOutsideV2000Counts(short)).toMatchObject({ index: 3, issue: { code: "clipboard.v2000_not_fixed_columns", line: 4 } });
    expectNotFixed(refusedWith(short.join("\n")), 4, "counts aaa");
    const tagged = [counts(1, 0), atom(0, 0, "C"), "M  END"];
    expect(locateOutsideV2000Counts(tagged)).toMatchObject({ index: 0, atoms: 1, bonds: 0 });
  });

  it("gives undefined when no line is a candidate", () => {
    expect(locateOutsideV2000Counts(["just", "some", "prose", "M  END"])).toBeUndefined();
  });

  it("refuses a missing counts line with the release text", () => {
    const issue = refusedWith(["title", "", "", "M  END", ""].join("\n"));
    expect(issue.code).toBe("clipboard.v2000_counts_missing");
    expect(issue.message).toBe("V2000 molfile is missing its atom/bond counts line.");
    expect(issue.line).toBe(4);
  });

  it("refuses a tagged counts line with no readable counts", () => {
    const issue = refusedWith(mol(["  x  y  0  0  0  0  0  0  0  0999 V2000", atom(0, 0, "C"), "M  END"]));
    expect(issue.code).toBe("clipboard.v2000_counts_unreadable");
    expect(issue.message).toBe('V2000 counts line (line 4, "  x  y  0  0  0  0  0  0  0  0999 V2000") has no readable atom and bond counts: ' +
      "they must be two integers of at most three digits each.");
    expect(issueField(issue)).toBe("aaa");
  });

  it("refuses zero atoms followed by atom records, keeping leading whitespace in the quote", () => {
    const zero = "  0  0  0  0  0  0  0  0  0  0999 V2000";
    const issue = refusedWith(mol([zero, atom(0, 0, "C"), "M  END"]));
    expect(issue.code).toBe("clipboard.v2000_counts_zero_with_atoms");
    expect(issue.message).toBe(`V2000 counts line (line 4, "${zero}") declares no atoms, but atom records follow it; refusing to read the structure as empty.`);
    expect(refusedWith([zero, atom(0, 0, "C"), "M  END"].join("\n")).code).toBe("clipboard.v2000_counts_zero_with_atoms");
    // A token-layout row is no atom record: it is refused as an unknown record, naming its line.
    const loose = refusedWith([zero, "0 0 0 C 0 0 0", "M  END"].join("\n"));
    expect(loose.code).toBe("clipboard.record_unknown");
    expect(loose.line).toBe(2);
  });

  it("refuses an undeclared atom and an undeclared bond after the declared rows", () => {
    const atomIssue = refusedWith(mol([counts(1, 0), atom(0, 0, "C"), atom(1.5, 0, "O"), "M  END"]));
    expect(atomIssue.code).toBe("clipboard.v2000_undeclared_atom");
    expect(atomIssue.message).toBe(`V2000 counts line (line 4, "${counts(1, 0)}") declares 1 atom and 0 bonds, ` +
      "but an undeclared atom record follows them (line 6); refusing to drop it.");
    const bondIssue = refusedWith(mol([counts(2, 0), atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), "M  END"]));
    expect(bondIssue.code).toBe("clipboard.v2000_undeclared_bond");
    expect(bondIssue.message).toBe(`V2000 counts line (line 4, "${counts(2, 0)}") declares 2 atoms and 0 bonds, ` +
      "but an undeclared bond record follows them (line 7); refusing to drop it.");
  });

  it("refuses a blank line in the declared atom span before any undeclared check", () => {
    const issue = refusedWith(mol([counts(2, 0), atom(0, 0, "C"), "", atom(1.5, 0, "O"), "M  END"]));
    expect(issue.code).toBe("clipboard.v2000_blank_declared_row");
    expect(issue.message).toBe("MOL paste refused: the counts line declares 2 atoms but only 1 atom rows were read.");
    const one = refusedWith(mol([counts(1, 0), "", atom(1.5, 0, "O"), "M  END"]));
    expect(one.message).toBe("MOL paste refused: the counts line declares 1 atom but only 0 atom rows were read.");
  });

  it("refuses a C row, a blank line and an O row under the headerless counts '  1  0', naming line 1 and its version", () => {
    expectNotFixed(refusedWith(["  1  0", atom(0, 0, "C"), "", atom(1.5, 0, "O"), "M  END"].join("\n")), 1, "counts version");
  });

  it("refuses an undeclared O row after a blank line under the standard tagged headerless counts, naming line 4", () => {
    const issue = refusedWith([counts(1, 0), atom(0, 0, "C"), "", atom(1.5, 0, "O"), "M  END"].join("\n"));
    expect(issue.code).toBe("clipboard.v2000_undeclared_atom");
    expect(issue.message).toBe(`V2000 counts line (line 1, "${counts(1, 0)}") declares 1 atom and 0 bonds, ` +
      "but an undeclared atom record follows them (line 4); refusing to drop it.");
    expect(issue.line).toBe(4);
  });

  describe("100 atoms and 100 bonds", () => {
    const macrocycle = ring(100);
    const elements = Array.from({ length: 100 }, () => "C");
    const withCounts = (line: string, bonds = macrocycle.bonds) => mol([line, ...macrocycle.atoms, ...bonds, "M  END"]);

    it.each(["100100  0  0  0  0  0  0  0  0999 V2000", "100100"])(
      "reads counts %j as 100/100",
      (line) => {
        const graph = graphOf(withCounts(line));
        expect(graph.atoms.map((entry) => entry.element)).toEqual(elements);
        expect(graph.bonds).toHaveLength(100);
        expect(graph.warnings).toEqual([]);
      }
    );

    it.each(["100 100  0  0  0  0", "100 100 V2000", "100 100"])("refuses token counts %j with 100 bonds, naming line 4 and lll", (line) => {
      expectNotFixed(refusedWith(withCounts(line)), 4, "counts lll");
    });

    it.each(["100 100  0  0  0  0", "100 100 V2000", "100 100"])("refuses token counts %j with 55 bonds, naming line 4 and lll", (line) => {
      expectNotFixed(refusedWith(withCounts(line, macrocycle.bonds.slice(0, 55))), 4, "counts lll");
    });

    it("refuses '100100' with 55 bonds as a count mismatch", () => {
      const issue = refusedWith(withCounts("100100", macrocycle.bonds.slice(0, 55)));
      expect(issue.code).toBe("clipboard.count_mismatch");
      expect(issue.message).toBe("The V2000 counts line declares 100 atoms and 100 bonds, but the paste produced 100 atoms and 55 bonds.");
    });

    it("refuses the bond '   100  1  0  0  0  0': its first fixed column is blank", () => {
      const issue = refusedWith(mol([counts(100, 1), ...macrocycle.atoms, "   100  1  0  0  0  0", "M  END"]));
      expect(issue.code).toBe("clipboard.bond_references_invalid");
      expect(issue.message).toBe("V2000 bond 1 has invalid atom references.");
      expect(issue.line).toBe(105);
    });
  });
});

describe("readV2000Table framing", () => {
  it("reads a headerless table with its atom-map number and charge code", () => {
    const row = "    0.0000".repeat(3) + " O    " + "  3  0" + " ".repeat(18) + "  7  0  0";
    const mol1 = record(read(["  1  0  0  0  0  0  0  0  0  0999 V2000", row, "M  END"].join("\n")));
    expect(mol1.graph.atoms).toEqual([{ id: "atom_001", element: "O", x: 0, y: 0, formalCharge: 1 }]);
    expect(mol1.atomMaps).toEqual([7]);
    expect(mol1.frame.maps).toBe(true);
  });

  it("refuses a tab at column 31, naming line 2 and column 31 (it was read before the column validator)", () => {
    const row = "    0.0000".repeat(3) + "\tO    " + "  3  0" + " ".repeat(18) + "  7  0  0";
    const issue = refusedWith(["  1  0  0  0  0  0  0  0  0  0999 V2000", row, "M  END"].join("\n"));
    expectNotFixed(issue, 2, "atom column 31");
    expect(issue.atom).toBe(1);
  });

  it("refuses a token counts line '1 0 V2000' before a fixed row, naming line 1 and aaa", () => {
    const row = atom(0, 0, "O");
    expectNotFixed(refusedWith(["1 0 V2000", row, "M  END"].join("\n")), 1, "counts aaa");
    expectNotFixed(refusedWith(["1\t0 V2000", row, "M  END"].join("\n")), 1, "counts aaa");
  });

  it("refuses a headerless table of loose atoms under a short tagged counts line, naming line 4, the counts line's place", () => {
    // Line 1 is not tagged in columns 34-39 and no fixed atom row follows it, so the counts line
    // stands at line 4; that loose row is refused there.
    const text = ["  3  0  0  0  0  0  0  0  0999 V2000", "0 0 0 C 0 0 0", "1 0 0 O 0 0 0", "2 0 0 N 0 0 0", "M  END"].join("\n");
    expectNotFixed(refusedWith(text), 4, "counts aaa");
  });

  it("gives the count mismatch, not a locator refusal, for a table cut short by M  END", () => {
    const text = mol([counts(3, 2), atom(0, 0, "C"), atom(1.5, 0, "O"), "M  END"]);
    const flat = refusedWith(text);
    expect(flat.code).toBe("clipboard.count_mismatch");
    expect(flat.message).toBe("The V2000 counts line declares 3 atoms and 2 bonds, but the paste produced 2 atoms and 0 bonds.");
    expect(flat.line).toBe(4);
    expect(issueField(flat)).toBe("aaa");
    expect(refusedWith(text, true).message).toBe(
      "The V2000 counts line declares 3 atoms and 2 bonds, but the connection table contains 2 atoms and 0 bonds."
    );
    const single = refusedWith(mol([counts(1, 1), atom(0, 0, "C"), "M  END"]));
    expect(single.message).toBe("The V2000 counts line declares 1 atom and 1 bond, but the paste produced 1 atom and 0 bonds.");
  });

  it.each([
    ["a V2000 table", ["second", "  ChemDraft", "", ...METHANOL_ROWS]],
    ["a V3000 table", ["second", "  ChemDraft", "", "  0  0  0     0  0            999 V3000", "M  V30 BEGIN CTAB",
      "M  V30 COUNTS 1 0 0 0 0", "M  V30 BEGIN ATOM", "M  V30 1 Cl 0 0 0 0", "M  V30 END ATOM", "M  V30 END CTAB", "M  END"]]
  ])("refuses at a single-space M END followed by %s", (_name, second) => {
    const issue = refusedWith(mol([...METHANOL_ROWS.slice(0, -1), "M END", ...second]));
    expect(issue.code).toBe("clipboard.v2000_end_invalid");
    expect(issue.line).toBe(8);
    expect(issue.message).toBe('MOL paste refused: line 8 ("M END") is not the M  END terminator (written "M  END", with two spaces); ' +
      "the connection table is not read past it.");
  });

  it("refuses a second V2000 table before the first one's M  END", () => {
    const issue = refusedWith(mol([...METHANOL_ROWS.slice(0, -1), ...METHANOL_ROWS]));
    expect(issue.code).toBe("clipboard.second_ctab");
    expect(issue.message).toBe(`MOL paste refused: line 8 ("${counts(2, 1)}") starts a second connection table before the first one's M  END.`);
  });

  it("refuses a V3000 header and table merged before one M  END", () => {
    const issue = refusedWith(mol([...METHANOL_ROWS.slice(0, -1), "second", "  ChemDraft", "", "  0  0  0     0  0            999 V3000",
      "M  V30 BEGIN CTAB", "M  V30 COUNTS 1 0 0 0 0", "M  V30 BEGIN ATOM", "M  V30 1 Cl 0 0 0 0", "M  V30 END ATOM", "M  V30 END CTAB", "M  END"]));
    expect(issue.code).toBe("clipboard.multiple_ctabs");
    expect(issue.message).toBe("The MOL block contains multiple connection tables before its terminator.");
  });

  it("refuses a line that is no listed record before the terminator", () => {
    const issue = refusedWith(mol([...METHANOL_ROWS.slice(0, -1), "stray text", "M  END"]));
    expect(issue.code).toBe("clipboard.record_unknown");
    expect(issue.message).toBe('MOL paste refused: line 8 ("stray text") is not a listed V2000 record; the paste was refused rather than dropping it.');
  });

  it("refuses an indented M  V30 line, SD data and a zero-atom table", () => {
    const indented = refusedWith(mol([...METHANOL_ROWS.slice(0, -1), "  M  V30 COUNTS 1 0 0 0 0", "M  END"]));
    expect(indented.code).toBe("clipboard.v3000_indented_record");
    expect(indented.message).toBe('MOL paste refused: line 8 ("  M  V30 COUNTS 1 0 0 0 0") is an M  V30 record indented with whitespace ' +
      "inside the connection table; it is neither read nor skipped.");
    // Transitional: SD data after the terminator is the internal SD refusal until the SD reader lands.
    const sd = refusedWith(mol([...METHANOL_ROWS, "> <NAME>", "methanol"]));
    expect(sd.code).toBe("clipboard.outside_reader_incomplete");
    expect(sd.message).toBe("MOL paste refused: the strict MOL reader cannot read SD records yet.");
    expect(sd.frame?.header).toBe(true);
    const empty = refusedWith(mol([counts(0, 0), "M  END"]));
    expect(empty.code).toBe("clipboard.molfile_insert_empty");
    expect(empty.prefix).toBe("");
    expect(empty.message).toBe("Cannot paste MOL payload: no atoms were found.");
  });

  it("puts the frame on refusals after the locator's", () => {
    const issue = refusedWith(mol([counts(2, 1), atom(0, 0, "C", { z: 1.5 }), atom(1.5, 0, "Q"), bond(1, 2, 0), "M  END"]));
    expect(issue.code).toBe("clipboard.query_atom_label");
    expect(issue.frame).toMatchObject({ header: true, z: [1.5, 0], unknownOrder: true });
  });

  it("records the counts line, the terminator and the rows", () => {
    const result = record(read(mol(METHANOL_ROWS)));
    expect(result.ctab).toEqual({
      begin: 3,
      end: 7,
      records: [{ line: 5, text: METHANOL_ROWS[1] }, { line: 6, text: METHANOL_ROWS[2] }, { line: 7, text: METHANOL_ROWS[3] }]
    });
    expect(result.format).toBe("molfile-v2000");
    expect(result.depth).toBe(false);
    expect(result.depthGraph).toBeUndefined();
    expect(result.metadata).toEqual({ rGroups: [], aliases: [] });
  });
});

describe("depth", () => {
  const loose = (z: string) => mol([counts(1, 0), `    0.0000    0.0000${z} C   0  0  0  0  0  0  0  0  0  0  0  0`, "M  END"]);

  it.each([
    ["missing", mol([counts(1, 0), "    0.5000    0.0000", "M  END"])],
    ["blank", loose("          ")],
    ["nonfinite", loose("  Infinity")]
  ])("refuses %s depth naming atom 1 and its z field", (reason, text) => {
    const issue = refusedWith(text, true);
    expect(issue.code).toBe("clipboard.atom_depth_invalid");
    expect(issue.prefix).toBe("3D MOL paste refused: ");
    expect(issue.message).toBe(`3D MOL paste refused: atom 1 has ${reason} depth.`);
    expect(issue.desktop).toBe(`atom 1 has ${reason} depth.`);
    expect(issue.line).toBe(5);
    expect(issueField(issue)).toBe("z");
  });

  it("refuses a missing z without depth as invalid coordinates, naming the z field", () => {
    const issue = refusedWith(mol([counts(1, 0), "    0.5000    0.0000", "M  END"]));
    expect(issue.code).toBe("clipboard.atom_coordinate_invalid");
    expect(issue.message).toBe("V2000 atom 1 has invalid coordinates.");
    expect(issue.line).toBe(5);
    expect(issueField(issue)).toBe("z");
  });

  it("reads an entirely blank z without depth as 0, as ChemDraft 1.2.4 read it (the master's decision)", () => {
    const rec = record(read(loose("          ")));
    expect(rec.graph.atoms).toEqual([{ id: "atom_001", element: "C", x: 0, y: 0, formalCharge: 0 }]);
    expect(rec.graph.warnings).toEqual([]);
    expect(rec.frame.z).toEqual([undefined]);
    expect(rec.depth).toBe(false);
  });

  it("refuses the loose row '0.5 0 C' by its x field, with or without depth", () => {
    for (const depth of [false, true]) expectNotFixed(refusedWith(mol([counts(1, 0), "0.5 0 C", "M  END"]), depth), 5, "atom x");
  });

  it("refuses an unreadable z without depth", () => {
    // x and y are readable, so only the z column can refuse the row.
    const row = "    1.5000    0.0000" + "bad".padStart(10) + atom(1.5, 0, "O").slice(30);
    const issue = refusedWith(mol([counts(1, 0), row, "M  END"]));
    expect(issue.code).toBe("clipboard.atom_coordinate_invalid");
    expect(issue.message).toBe("V2000 atom 1 has invalid coordinates.");
    expect(issue.line).toBe(5);
    expect(issue.atom).toBe(1);
  });

  it("refuses a z written with an exponent, as x and y are refused", () => {
    const row = "    1.5000    0.0000" + "1.0e0".padStart(10) + atom(1.5, 0, "O").slice(30);
    const issue = refusedWith(mol([counts(1, 0), row, "M  END"]));
    expect(issue.code).toBe("clipboard.atom_coordinate_invalid");
    expect(issue.line).toBe(5);
    expect(refusedWith(mol([counts(1, 0), row, "M  END"]), true).code).toBe("clipboard.atom_depth_invalid");
  });

  it("asks the depth rule with the finite z values", () => {
    const seen: { z?: number }[][] = [];
    const result = readOutsideMolText(mol([counts(2, 1), atom(0, 0, "C", { z: 1 }), atom(1, 0, "O", { z: -1 }), bond(1, 2), "M  END"]), {
      hasDepth: (atoms) => {
        seen.push(atoms.map((entry) => ({ ...entry })));
        return true;
      }
    });
    expect(seen).toEqual([[{ z: 1 }, { z: -1 }]]);
    const depth = record(result);
    expect(depth.depth).toBe(true);
    expect(depth.depthGraph?.atoms.map((entry) => entry.z)).toEqual([1, -1]);
    expect(depth.graph.atoms.every((entry) => entry.z === undefined)).toBe(true);
  });
});

describe("atom fields", () => {
  const one = (row: string, extra: string[] = []) => mol([counts(1, 0), row, ...extra, "M  END"]);

  it.each([
    ["a blank symbol", atom(0, 0, "")],
    ["an unknown symbol", atom(0, 0, "Xx")]
  ])("refuses %s, never reading it as C", (_name, row) => {
    const issue = refusedWith(one(row));
    expect(issue.code).toBe("clipboard.atom_label_invalid");
    expect(issue.message).toBe("MOL paste refused: V2000 atom 1 has an unreadable atom label.");
    expect(issue.desktop).toBe("V2000 atom 1 has an unreadable atom label.");
  });

  it.each(["Q", "L"])("refuses the query label %s", (symbol) => {
    const issue = refusedWith(one(atom(0, 0, symbol)));
    expect(issue.code).toBe("clipboard.query_atom_label");
    expect(issue.message).toBe(`MOL paste refused: V2000 atom 1 uses query label "${symbol}", which ChemDraft cannot represent.`);
    expect(issue.desktop).toBe(`V2000 atom 1 uses query label "${symbol}", which ChemDraft cannot represent.`);
  });

  it.each(["D", "T", "*", "R#", "A"])("accepts the label %s", (symbol) => {
    expect(graphOf(one(atom(0, 0, symbol))).atoms[0]!.element).toBe(symbol);
  });

  const replace = (row: string, start: number, text: string) => row.slice(0, start) + text + row.slice(start + text.length);
  const base = atom(0, 1, "C");

  it.each([
    ["an invalid mass difference", replace(base, 34, " x"), "clipboard.v2000_mass_difference_invalid", "V2000 atom 1 has an invalid mass difference."],
    ["a charge code above 7", replace(base, 36, "  8"), "clipboard.v2000_atom_row_charge_code_invalid",
      'MOL paste refused: V2000 atom 1 (C) has atom-row charge code "8"; the code must be between 0 and 7.'],
    ["a negative charge code", replace(base, 36, " -1"), "clipboard.v2000_atom_row_charge_code_invalid",
      'MOL paste refused: V2000 atom 1 (C) has atom-row charge code "-1"; the code must be between 0 and 7.'],
    ["a charge that is no integer", replace(base, 36, " +x"), "clipboard.v2000_atom_charge_invalid",
      'MOL paste refused: V2000 atom 1 (C) has atom-row charge "+x"; the charge must be an integer.'],
    ["a parity outside 0-3", replace(base, 39, "  4"), "clipboard.field_invalid",
      'MOL paste refused: V2000 atom block: atom 1 field "parity" has invalid value "4"; it must be 0 to 3.'],
    ["an hhh that is no integer", replace(base, 42, "  x"), "clipboard.field_invalid",
      'MOL paste refused: V2000 atom block: atom 1 field "hhh" has invalid value "x"; it must be an integer.'],
    ["a negative map", replace(base, 60, " -1"), "clipboard.atom_map_invalid", "MOL paste refused: V2000 atom 1 has an invalid atom-map number."],
    ["a map that is no integer", replace(base, 60, "  m"), "clipboard.atom_map_invalid", "MOL paste refused: V2000 atom 1 has an invalid atom-map number."],
    ["text in column 31", replace(base, 30, "x"), "clipboard.v2000_not_fixed_columns", notFixed(5, "column 31")],
    ["an extra column", `${base}  0`, "clipboard.record_unknown",
      `MOL paste refused: line 5 ("${base}  0") has extra text "0" starting at column 72, past the last column (69) of its V2000 record; ` +
      "the paste was refused rather than dropping it."],
    ["a loose row with an extra token, by its x column", "0 0 0 C 0 0 0 0 0 0 0 0 0 0 0 0 0", "clipboard.v2000_not_fixed_columns",
      notFixed(5, 'field "x" (columns 1-10)')],
    ["a valence that is no integer", replace(base, 48, "  x"), "clipboard.field_invalid",
      'MOL paste refused: V2000 atom block: atom 1 field "valence" has invalid value "x"; it must be an integer.']
  ])("refuses %s", (_name, row, code, message) => {
    const issue = refusedWith(one(row));
    expect(issue.code).toBe(code);
    expect(issue.message).toBe(message);
  });

  it("gives the desktop text of an invalid charge code", () => {
    expect(refusedWith(one(replace(base, 36, "  9"))).desktop).toBe("V2000 atom 1 has an invalid charge code.");
  });

  it("warns by name for nonzero hhh, HHH, bbb, rrr, iii, nnn and eee", () => {
    const graph = graphOf(one(atom(0, 1, "C", { hhh: 2, bbb: 1, HHH: 3, rrr: 1, iii: 2, nnn: 1, eee: 1 })));
    expect(graph.warnings).toEqual([
      { code: "clipboard.obsolete_field_nonzero", message: "V2000 atom block: atom 1 field hhh=2 is obsolete; it is not kept in the editable molecule." },
      { code: "clipboard.obsolete_field_nonzero", message: "V2000 atom block: atom 1 field HHH=3 is obsolete; it is not kept in the editable molecule." },
      { code: "clipboard.bond_property_not_kept", message: "V2000 atom 1 field bbb=1 is not kept in the editable molecule." },
      ...[["rrr", 1], ["iii", 2], ["nnn", 1], ["eee", 1]].map(([name, value]) => ({
        code: "clipboard.reaction_field_not_kept",
        message: `V2000 atom 1 field ${name}=${value} is not kept in the editable molecule; reaction-specific atom/count semantics are not imported.`
      }))
    ]);
  });

  it("warns when parity is set with every coordinate zero, and names a wedge starting at a placed atom", () => {
    const zero = graphOf(mol([counts(2, 1), atom(0, 0, "C", { parity: 1 }), atom(0, 0, "O"), bond(1, 2), "M  END"]));
    expect(zero.warnings).toEqual([{
      code: "clipboard.atom_parity_ignored",
      message: "V2000 atom 1 has stereo parity 1 with every coordinate zero; parity is ignored on reading, so that stereo assertion is lost."
    }]);
    const wedged = graphOf(mol([counts(2, 1, { ccc: 1 }), atom(0, 0, "C", { parity: 1 }), atom(1.5, 0, "O"), bond(1, 2, 1, 1), "M  END"]));
    expect(wedged.warnings).toEqual([{
      code: "clipboard.atom_parity_ignored",
      message: "V2000 atom 1 has stereo parity 1 and a wedge or hash bond starts at it; parity is ignored on reading, " +
        "so only the drawn wedge or hash is kept."
    }]);
    expect(wedged.bonds[0]!.bondStyle).toBe("wedge");
  });

  it("warns naming the atom when parity is dropped next to a wedge or hash starting at it", () => {
    const hashed = graphOf(mol([counts(3, 2, { ccc: 1 }), atom(0, 0, "C"), atom(1.5, 0, "C", { parity: 2 }), atom(3, 0, "O"),
      bond(1, 2), bond(2, 3, 1, 6), "M  END"]));
    expect(hashed.warnings).toEqual([{
      code: "clipboard.atom_parity_ignored",
      message: "V2000 atom 2 has stereo parity 2 and a wedge or hash bond starts at it; parity is ignored on reading, " +
        "so only the drawn wedge or hash is kept."
    }]);
    expect(hashed.bonds[1]!.bondStyle).toBe("hashed");
    const quiet = graphOf(mol([counts(2, 1, { ccc: 1 }), atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2, 1, 1), "M  END"]));
    expect(quiet.warnings).toEqual([]);
  });

  it("warns when parity is set on placed atoms with no wedge or hash starting at the atom", () => {
    const placed = graphOf(mol([counts(2, 1), atom(0, 0, "C", { parity: 1 }), atom(1.5, 0, "O"), bond(1, 2), "M  END"]));
    expect(placed.warnings).toEqual([{
      code: "clipboard.atom_parity_ignored",
      message: "V2000 atom 1 has stereo parity 1 and no wedge or hash bond starts at it; parity is ignored on reading, " +
        "so that stereo assertion is lost."
    }]);
    expect(placed.bonds[0]!.bondStyle).toBeUndefined();
    const hashedElsewhere = graphOf(mol([counts(2, 1, { ccc: 1 }), atom(0, 0, "C", { parity: 2 }), atom(1.5, 0, "O"), bond(2, 1, 1, 6), "M  END"]));
    expect(hashedElsewhere.warnings).toEqual([{
      code: "clipboard.atom_parity_ignored",
      message: "V2000 atom 1 has stereo parity 2 and no wedge or hash bond starts at it; parity is ignored on reading, " +
        "so that stereo assertion is lost."
    }]);
  });

  it("reads valence 1-14 and 15 as stated, and warns for others", () => {
    const graph = graphOf(mol([counts(3, 1), atom(0, 0, "C", { valence: 3 }), atom(1, 0, "O", { valence: 15 }), atom(2, 0, "N", { valence: 16 }),
      bond(1, 2), "M  END"]));
    expect(graph.atoms.map((entry) => entry.hydrogenCount)).toEqual([2, undefined, undefined]);
    expect(graph.warnings).toEqual([
      {
        code: "clipboard.valence_not_read",
        message: "Atom 3 (N) has a valence field of 16, which is not a valid CTfile valence; it was ignored, " +
          "so the atom's hydrogen count may differ from the source."
      },
      {
        code: "clipboard.valence_not_read",
        message: "Atom 2 (O) states valence 0, below the 1 its bonds already use; it was ignored, so the hydrogen count may differ from the source."
      }
    ]);
  });

  it("refuses an isotope mass that cannot be kept", () => {
    // H with mass difference -1: mass 0, inside the field's range but no isotope.
    const issue = refusedWith(one(atom(0, 0, "H", { mass: -1 })));
    expect(issue.code).toBe("clipboard.isotope_invalid");
    expect(issue.line).toBe(5);
    expect(issue.atom).toBe(1);
  });

  it("warns for a mass difference on an element with no default mass", () => {
    const graph = graphOf(one(atom(0, 0, "Tc", { mass: 1 })));
    expect(graph.warnings).toEqual([{
      code: "clipboard.isotope_default_mass_unknown",
      message: "Atom 1 (Tc) has mass difference 1; its MDL default mass is unknown."
    }]);
  });
});

describe("bond fields", () => {
  const two = (row: string) => mol([counts(2, 1), atom(0, 0, "C"), atom(1.5, 0, "O"), row, "M  END"]);

  it.each([
    ["  x  2  1  0", "clipboard.bond_references_invalid", "V2000 bond 1 has invalid atom references."],
    ["  0  2  1  0", "clipboard.bond_endpoint_low", "V2000 bond 1 refers to atom 0, but atom numbers start at 1."],
    ["  1  3  1  0", "clipboard.bond_endpoint_missing", "V2000 bond 1 refers to atom 3, but the molfile has 2 atoms."],
    ["  2  2  1  0", "clipboard.bond_self", "V2000 bond 1 joins atom 2 to itself."],
    ["  1  2 10  0", "clipboard.bond_order_invalid", 'MOL paste refused: V2000 bond 1 has an invalid bond order "10".'],
    ["  1  2  x  0", "clipboard.bond_order_invalid", 'MOL paste refused: V2000 bond 1 has an invalid bond order "x".'],
    ["  1  2  2  1", "clipboard.bond_stereo_invalid", "MOL paste refused: V2000 bond 1 has stereo 1 with order 2; that combination cannot be kept."],
    ["  1  2  1  3", "clipboard.bond_stereo_invalid", "MOL paste refused: V2000 bond 1 has stereo 3 with order 1; that combination cannot be kept."],
    ["  1  2  4  6", "clipboard.bond_stereo_invalid", "MOL paste refused: V2000 bond 1 has stereo 6 with order 4; that combination cannot be kept."],
    ["  1  2  1  0  0  3  0", "clipboard.field_invalid",
      'MOL paste refused: V2000 bond block: bond 1 field "topology" has invalid value "3"; it must be 0, 1 or 2.'],
    ["  1  2  1  0  y  0  0", "clipboard.field_invalid",
      'MOL paste refused: V2000 bond block: bond 1 field "xxx" has invalid value "y"; it must be an integer.'],
    ["  1  2  1  0  0  0  0  5", "clipboard.record_unknown",
      'MOL paste refused: line 7 ("  1  2  1  0  0  0  0  5") has extra text "5" starting at column 24, past the last column (21) of its ' +
      "V2000 record; the paste was refused rather than dropping it."]
  ])("refuses %j", (row, code, message) => {
    const issue = refusedWith(two(row));
    expect(issue.code).toBe(code);
    expect(issue.message).toBe(message);
    expect(issue.bond).toBe(1);
  });

  it("refuses a duplicate endpoint pair", () => {
    const issue = refusedWith(mol([counts(2, 2), atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), bond(2, 1, 2), "M  END"]));
    expect(issue.code).toBe("clipboard.bond_duplicate");
    expect(issue.message).toBe("MOL paste refused: V2000 bond 2 duplicates the endpoint pair of bond 1.");
  });

  it("checks endpoints in the order references, low, missing, self", () => {
    expect(refusedWith(two("  0  x  1  0")).code).toBe("clipboard.bond_references_invalid");
    for (const row of ["  3  0  1  0", "  0  3  1  0"]) {
      const issue = refusedWith(two(row));
      expect(issue.code).toBe("clipboard.bond_endpoint_low");
      expect(issue.message).toBe("V2000 bond 1 refers to atom 0, but atom numbers start at 1.");
    }
    expect(refusedWith(two("  3  3  1  0")).code).toBe("clipboard.bond_endpoint_missing");
  });

  it("reads types 0 and 5-8 as unknown order with their warnings", () => {
    const zero = graphOf(two(bond(1, 2, 0)));
    expect(zero.bonds[0]!.order).toBe("unknown");
    expect(zero.warnings).toEqual([{ code: "clipboard.bond_order_unknown", message: "V2000 bond 1 has bond order 0; read as an unknown-order bond." }]);
    for (const type of [5, 6, 7, 8]) {
      const result = record(read(two(bond(1, 2, type))));
      expect(result.graph.bonds[0]!.order).toBe("unknown");
      expect(result.graph.warnings).toEqual([{
        code: "clipboard.query_bond_unknown",
        message: `V2000 bond 1 uses query bond type ${type}; read as an unknown-order bond.`
      }]);
      expect(result.frame.queries).toBe(true);
    }
  });

  it("reads type 9 as a dashed single bond, endpoints in order", () => {
    const graph = graphOf(two(bond(2, 1, 9)));
    expect(graph.bonds).toEqual([{ id: "bond_001", fromAtomId: "atom_002", toAtomId: "atom_001", order: "single", bondStyle: "dashed" }]);
    expect(graph.warnings).toEqual([{
      code: "clipboard.v2000_coordination_bond",
      message: "V2000 bond 1 uses coordination type 9; read as a dative (dashed) single bond."
    }]);
  });

  it("warns by name for xxx, topology and the reacting center", () => {
    const graph = graphOf(two(bond(1, 2, 1, 0, [1, 2, 4])));
    expect(graph.warnings).toEqual([
      { code: "clipboard.obsolete_field_nonzero", message: "V2000 bond block: bond 1 field xxx=1 is obsolete; it is not kept in the editable molecule." },
      { code: "clipboard.bond_property_not_kept", message: "V2000 bond 1 field topology=2 is not kept in the editable molecule." },
      { code: "clipboard.bond_property_not_kept", message: "V2000 bond 1 field reacting center=4 is not kept in the editable molecule." }
    ]);
  });

  it("keeps stereo 1, 6 and 4 on single bonds and 3 on double bonds", () => {
    const style = (row: string) => {
      const entry = graphOf(mol([counts(2, 1, { ccc: 1 }), atom(0, 0, "C"), atom(1.5, 0, "O"), row, "M  END"])).bonds[0]!;
      return [entry.bondStyle, entry.stereo];
    };
    expect(style(bond(1, 2, 1, 1))).toEqual(["wedge", undefined]);
    expect(style(bond(1, 2, 1, 6))).toEqual(["hashed", undefined]);
    expect(style(bond(1, 2, 1, 4))).toEqual(["wavy", undefined]);
    expect(style(bond(1, 2, 2, 3))).toEqual([undefined, "either"]);
  });
});

describe("counts-line fields", () => {
  const withCounts = (line: string) => mol([line, atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), "M  END"]);

  it.each([
    [counts(2, 1, { lll: 1 }), "clipboard.count_entries", "V2000 header: counts line field lll declares 1 entries but contains 0; the counts must agree."],
    [counts(2, 1, { sss: 2 }), "clipboard.count_entries",
      "V2000 header: counts line field sss declares 2 Stext entries (4 lines, two per entry) but only 0 lines remain before M  END; " +
      "the counts must agree."],
    [counts(2, 1, { sss: -1 }), "clipboard.field_invalid",
      'MOL paste refused: V2000 header: counts line field "sss" has invalid value "-1"; it counts the Stext entries after the bond rows, ' +
      "so it cannot be negative."],
    [counts(2, 1, { ccc: 2 }), "clipboard.field_invalid",
      'MOL paste refused: V2000 header: counts line field "ccc" has invalid value "2"; it must be 0 or 1.'],
    [counts(2, 1, { mmm: "998" }), "clipboard.field_invalid",
      'MOL paste refused: V2000 header: counts line field "mmm" has invalid value "998"; the reader accepts only 0 or 999 there.'],
    ["  2  1  0  x  0  0  0  0  0  0999 V2000", "clipboard.field_invalid",
      'MOL paste refused: V2000 header: counts line field "fff" has invalid value "x"; it must be an integer.'],
    ["  2  1  0  0  0  0  0  0  0  0999 V2001", "clipboard.not_molfile", "Clipboard text is not a supported V2000 or V3000 molfile."]
  ])("refuses %j", (line, code, message) => {
    const issue = refusedWith(withCounts(line));
    expect(issue.code).toBe(code);
    expect(issue.message).toBe(message);
  });

  it("warns for fff and the reaction fields", () => {
    const graph = graphOf(withCounts(counts(2, 1, { fff: 1, xxx: 1, rrr: 2, ppp: 3, iii: 4 })));
    expect(graph.warnings).toEqual([
      { code: "clipboard.obsolete_field_nonzero", message: "V2000 header: counts line field fff=1 is obsolete; it is not kept in the editable molecule." },
      ...[["xxx", 1], ["rrr", 2], ["ppp", 3], ["iii", 4]].map(([name, value]) => ({
        code: "clipboard.reaction_field_not_kept",
        message: `V2000 counts line field ${name}=${value} is not kept in the editable molecule; reaction-specific atom/count semantics are not imported.`
      }))
    ]);
  });

  it.each(["  2  1", "  2  1  0  0  0  0  0  0  0  0  0 V2000", "  2  1  0  0  0  0  0  0  0  0999 V2000"])(
    "reads the counts line %j without warnings",
    (line) => {
      expect(graphOf(withCounts(line)).warnings).toEqual([]);
    }
  );

  it("refuses the counts line '  2  1  0 V2000', its tag standing in fff (it was read before the column validator)", () => {
    const issue = refusedWith(withCounts("  2  1  0 V2000"));
    expect(issue.code).toBe("clipboard.field_invalid");
    expect(issue.message).toBe('MOL paste refused: V2000 header: counts line field "fff" has invalid value "V2"; it must be an integer.');
    expect(issue.line).toBe(4);
    expect(issueField(issue)).toBe("fff");
  });

  it("refuses the token counts line '2 1 0 0 0 0 V2000', naming line 4 and aaa", () => {
    expectNotFixed(refusedWith(withCounts("2 1 0 0 0 0 V2000")), 4, "counts aaa");
  });
});

describe("the chiral flag (owner answer, 2026-12-09: warn)", () => {
  const CHIRAL_TEXT = "Chiral flag 0 marks this molfile's stereo as relative (racemic); its wedges and hashes are shown as drawn.";
  const table = (ccc: number, bonds: string[]) =>
    mol([counts(4, bonds.length, { ccc }), atom(0, 0, "C"), atom(1.5, 0, "O"), atom(0, 1.5, "N"), atom(-1.5, 0, "F"), ...bonds, "M  END"]);
  const chiralWarnings = (graph: ParsedMolfileGraph) => graph.warnings.filter((warning) => warning.code === "clipboard.chiral_flag_relative");

  it("warns once for ccc 0 with one wedge, keeping the structure ccc 1 gives", () => {
    const relative = graphOf(table(0, [bond(1, 2, 1, 1)]));
    const absolute = graphOf(table(1, [bond(1, 2, 1, 1)]));
    expect(chiralWarnings(relative)).toEqual([{ code: "clipboard.chiral_flag_relative", message: CHIRAL_TEXT }]);
    expect(relative.warnings).toHaveLength(1);
    expect(relative.atoms).toEqual(absolute.atoms);
    expect(relative.bonds).toEqual(absolute.bonds);
    expect(relative.bonds[0]!.bondStyle).toBe("wedge");
    expect(absolute.warnings).toEqual([]);
  });

  it("warns for ccc 0 with a hash, and once for a wedge and a hash", () => {
    expect(graphOf(table(0, [bond(1, 2, 1, 6)])).warnings).toEqual([{ code: "clipboard.chiral_flag_relative", message: CHIRAL_TEXT }]);
    expect(graphOf(table(0, [bond(1, 2, 1, 1), bond(1, 3, 1, 6)])).warnings).toEqual([{ code: "clipboard.chiral_flag_relative", message: CHIRAL_TEXT }]);
  });

  it("is quiet for ccc 0 with no wedge or hash, and with only a wavy bond", () => {
    expect(graphOf(table(0, [bond(1, 2)])).warnings).toEqual([]);
    expect(graphOf(table(0, [bond(1, 2, 1, 4)])).warnings).toEqual([]);
  });
});

describe("the property hook", () => {
  const lines = mol([counts(3, 1), atom(0, 0, "H", { valence: 15 }), atom(1.5, 0, "N", { charge: 3 }), atom(3, 0, "C"), "  2  3  9  0",
    "M  CHG  1   1   1", "M  END"]).split("\n");

  it("reaches the hook with the first property line and the terminator", () => {
    const blocks: V2000PropertyBlock[] = [];
    const hook: V2000PropertyReader = (_lines, block) => {
      blocks.push(block);
      return { values: emptyV2000PropertyValues(), warnings: [], frame: {} };
    };
    record(readV2000Table(lines, { hasDepth: () => false, readProperties: hook }));
    expect(blocks).toEqual([{ start: 8, end: 9, atoms: 3, bonds: 1 }]);
  });

  it("refuses with the hook's issue, framed", () => {
    const issue = refusal(readV2000Table(lines, {
      hasDepth: () => false,
      readProperties: () => ({ issue: { code: "test.hook", prefix: "", detail: "hook", message: "hook", desktop: "hook" } })
    }));
    expect(issue.code).toBe("test.hook");
    expect(issue.frame?.header).toBe(true);
  });

  it("merges the frame facts of a hook refusal into the table's frame instead of replacing them", () => {
    const issue = refusal(readV2000Table(lines, {
      hasDepth: () => false,
      readProperties: () => ({
        issue: { code: "test.hook", prefix: "", detail: "hook", message: "hook", desktop: "hook" },
        frame: { groupTypes: ["SRU", "MUL"], queries: true }
      })
    }));
    expect(issue.code).toBe("test.hook");
    expect(issue.frame).toMatchObject({ header: true, z: [0, 0, 0], groupTypes: ["SRU", "MUL"], queries: true });
  });

  it("keeps the table's query fact when the hook's frame says nothing of queries", () => {
    const query = mol([counts(2, 1), atom(0, 0, "A"), atom(1.5, 0, "C"), bond(1, 2), "M  CHG  1   2   1", "M  END"]).split("\n");
    const issue = refusal(readV2000Table(query, {
      hasDepth: () => false,
      readProperties: () => ({ issue: { code: "test.hook", prefix: "", detail: "hook", message: "hook", desktop: "hook" }, frame: { groupTypes: ["DAT"] } })
    }));
    expect(issue.frame).toMatchObject({ queries: true, groupTypes: ["DAT"] });
  });

  it("hands the hook the sss Stext entries, two lines each, after the bond rows with the property lines after them", () => {
    const blocks: V2000PropertyBlock[] = [];
    const hook: V2000PropertyReader = (_lines, block) => {
      blocks.push(block);
      return { values: emptyV2000PropertyValues(), warnings: [], frame: {} };
    };
    const stext = mol([counts(2, 1, { sss: 2 }), atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), "    1.0000    2.0000", "a note",
      "   -1.0000    0.5000", "M  CHG  1   1   1", "M  CHG  1   1   1", "M  END"]).split("\n");
    record(readV2000Table(stext, { hasDepth: () => false, readProperties: hook }));
    expect(blocks).toEqual([{ start: 7, end: 12, atoms: 2, bonds: 1, stext: 4 }]);
    blocks.length = 0;
    const only = mol([counts(2, 1, { sss: 1 }), atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), "    1.0000    2.0000", "a note", "M  END"])
      .split("\n");
    record(readV2000Table(only, { hasDepth: () => false, readProperties: hook }));
    expect(blocks).toEqual([{ start: 7, end: 9, atoms: 2, bonds: 1, stext: 2 }]);
  });

  it("refuses an Stext coordinate line that is not x and y alone before calling the hook", () => {
    const hook: V2000PropertyReader = () => {
      throw new Error("the hook must not be called");
    };
    const lines = mol([counts(2, 1, { sss: 1 }), atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), "a note", "    1.0000    2.0000", "M  END"])
      .split("\n");
    const issue = refusal(readV2000Table(lines, { hasDepth: () => false, readProperties: hook }));
    expect(issue.code).toBe("clipboard.v2000_stext_coordinates_invalid");
    expect(issue.line).toBe(8);
    expect(issueField(issue)).toBe("x");
  });

  it("refuses text past column 20 on an Stext coordinate line that is no undeclared row, naming the extra columns", () => {
    // x and y read, but the V3000 tag in columns 35-39 keeps the line from being an atom row, so
    // only the extra text past the coordinates is at fault.
    const coordinates = "    1.0000    2.0000              V3000";
    const lines = mol([counts(2, 1, { sss: 1 }), atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), coordinates, "a note", "M  END"]);
    const issue = refusal(readOutsideMolText(lines));
    expect(issue.code).toBe("clipboard.v2000_stext_coordinates_invalid");
    expect(issue.line).toBe(8);
    expect(issueField(issue)).toBe("after column 20");
    expect(issue.message).toBe(`MOL paste refused: line 8 ("${coordinates}") is not the coordinate line of Stext entry 1 of 1: ` +
      "it is out of place at column 35, past the last column (20); an Stext entry's first line holds only x and y, " +
      "as fixed decimals in columns 1-10 and 11-20.");
  });

  it("reads an Stext text line that says M  END as text: the record continues to the real M  END", () => {
    const text = mol([counts(2, 1, { sss: 1 }), atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), "    1.0000    2.0000", "M  END",
      "M  CHG  1   1   1", "M  END"]);
    const result = record(readOutsideMolText(text));
    expect(result.graph.atoms.map((item) => [item.element, item.formalCharge])).toEqual([["C", 1], ["O", 0]]);
    expect(result.graph.warnings).toEqual([
      {
        code: "clipboard.presentation_field_not_kept",
        message: "V2000 Stext block: counts line field sss=1 (1 Stext entry) is not kept in the editable molecule."
      },
      {
        code: "clipboard.text_line_not_applied",
        message: 'V2000 properties: line 9 ("M  END"), the text line of Stext entry 1, looks like the M  END record; ' +
          "it was read as text and not applied."
      }
    ]);
    // The second entry's text line too; the M  END after both entries ends the record.
    const two = mol([counts(2, 1, { sss: 2 }), atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), "    1.0000    2.0000", "M  END",
      "    3.0000    4.0000", "M  END", "M  END"]);
    expect(record(readOutsideMolText(two)).graph.warnings.map((warning) => warning.code)).toEqual([
      "clipboard.presentation_field_not_kept", "clipboard.text_line_not_applied", "clipboard.text_line_not_applied"
    ]);
  });

  it("refuses the Stext count when an Stext text line says M  END and no M  END follows it", () => {
    const text = mol([counts(2, 1, { sss: 1 }), atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), "    1.0000    2.0000", "M  END"]);
    const issue = refusal(readOutsideMolText(text));
    expect(issue.code).toBe("clipboard.count_entries");
    expect(issue.message).toBe("V2000 header: counts line field sss declares 1 Stext entry (2 lines, two per entry) but only 1 line remains " +
      "before M  END; the counts must agree.");
  });

  it("reads an A or G record's text line that says M  END as text: the record continues to the real M  END, in the helpers too", () => {
    const alias = mol([counts(1, 0), atom(0, 0, "C"), "A    1", "M  END", "M  CHG  1   1   1", "M  END"]);
    const result = record(readOutsideMolText(alias));
    expect(result.graph.atoms.map((item) => [item.element, item.formalCharge])).toEqual([["C", 1]]);
    expect(result.metadata.aliases).toEqual([{ atom: 1, text: "M  END" }]);
    expect(result.graph.warnings).toEqual([{
      code: "clipboard.text_line_not_applied",
      message: 'V2000 properties: line 7 ("M  END"), the text line of the A record on line 6, looks like the M  END record; ' +
        "it was read as text and not applied."
    }]);
    const ctab = readMolfileCtab(alias);
    expect([ctab.begin, ctab.end]).toEqual([3, 8]);
    expect(ctab.records).toEqual([
      { line: 5, text: atom(0, 0, "C") }, { line: 6, text: "A    1" }, { line: 7, text: "M  END", data: true }, { line: 8, text: "M  CHG  1   1   1" }
    ]);
    expect(() => assertMolfilePasteCounts(alias, { atoms: [1], bonds: [] })).not.toThrow();
    // A text line that is itself `A  ` owns no text line: the M  END after it ends the table.
    const chained = mol([counts(1, 0), atom(0, 0, "C"), "A    1", "A    1", "M  END"]);
    expect(record(readOutsideMolText(chained)).metadata.aliases).toEqual([{ atom: 1, text: "A    1" }]);
    expect(readMolfileCtab(chained).end).toBe(7);
    const group = mol([counts(1, 0), atom(0, 0, "C"), "G    1  1", "M  END", "M  END"]);
    expect(record(readOutsideMolText(group)).graph.warnings.map((warning) => warning.code)).toEqual([
      "clipboard.presentation_field_not_kept", "clipboard.text_line_not_applied"
    ]);
    expect(readMolfileCtab(group).end).toBe(7);
  });

  it("refuses an A record whose text line is the only M  END, naming the A record, in the helpers too", () => {
    const text = mol([counts(1, 0), atom(0, 0, "C"), "A    1", "M  END"]);
    const issue = refusal(readOutsideMolText(text));
    expect([issue.code, issue.line, issue.message]).toEqual([
      "clipboard.record_unknown", 6,
      'MOL paste refused: line 6 ("A    1") is not a listed V2000 property record; the paste was refused rather than dropping it.'
    ]);
    for (const run of [() => readMolfileCtab(text), () => assertMolfilePasteCounts(text, { atoms: [1], bonds: [] })]) {
      const helper = helperIssue(run);
      expect(helper && [helper.code, helper.line, helper.message]).toEqual([issue.code, issue.line, issue.message]);
    }
  });

  it("refuses a second tagged table after a valid property record, in the helpers too; an alias text that reads as a counts line is text", () => {
    const text = mol([counts(1, 0), atom(0, 0, "C"), "M  CHG  1   1   1", counts(1, 0), atom(0, 0, "O"), "M  END"]);
    const issue = refusal(readOutsideMolText(text));
    expect([issue.code, issue.line, issue.message]).toEqual([
      "clipboard.multiple_ctabs", 7, "The MOL block contains multiple connection tables before its terminator."
    ]);
    for (const run of [() => readMolfileCtab(text), () => assertMolfilePasteCounts(text, { atoms: [1], bonds: [] })]) {
      const helper = helperIssue(run);
      expect(helper && [helper.code, helper.line, helper.message]).toEqual([issue.code, issue.line, issue.message]);
    }
    const aliased = mol([counts(1, 0), atom(0, 0, "C"), "A    1", counts(1, 0), "M  END"]);
    expect(record(readOutsideMolText(aliased)).metadata.aliases).toEqual([{ atom: 1, text: counts(1, 0) }]);
    expect(readMolfileCtab(aliased).records.at(-1)).toEqual({ line: 7, text: counts(1, 0), data: true });
  });

  it("applies hook charges and supersession before stated hydrogens", () => {
    const values = { ...emptyV2000PropertyValues(), charges: new Map([[1, 1]]), chargeLines: true, aliases: [{ atom: 2, text: "Nx" }] };
    const result = record(readV2000Table(lines, {
      hasDepth: () => false,
      readProperties: () => ({ values, warnings: [{ code: "test.property", message: "p" }], frame: { maps: true } })
    }));
    const [hydrogen, nitrogen] = result.graph.atoms;
    expect(hydrogen!.hydrogenCount).toBe(0);
    expect(hydrogen).toMatchObject({ element: "H", formalCharge: 1, hydrogenCount: 0 });
    expect(nitrogen!.formalCharge).toBe(0);
    expect(result.graph.warnings.map((warning) => warning.code)).toEqual([
      "clipboard.v2000_coordination_bond",
      "test.property",
      "clipboard.charge_code_superseded"
    ]);
    expect(result.graph.warnings[2]!.message).toBe("Atom 2 (N) has atom-block charge code 3 (+1), but an M  CHG line supersedes " +
      "the atom block's charge codes (as RDKit reads it), so it was read as charge 0.");
    expect(result.metadata.aliases).toEqual([{ atom: 2, text: "Nx" }]);
    expect(result.frame.maps).toBe(true);
  });

  it("applies hook radicals, isotopes and R-groups, and the radical supersession text, before stated hydrogens", () => {
    const text = mol([counts(3, 2), atom(0, 0, "C", { mass: 2, valence: 4 }), atom(1.5, 0, "C", { charge: 4 }), atom(3, 0, "C", { valence: 4 }),
      bond(1, 2), bond(2, 3), "M  ISO  1   1  13", "M  END"]).split("\n");
    const values = {
      ...emptyV2000PropertyValues(),
      isotopes: new Map([[1, 13]]),
      radicals: new Map([[3, 2]]),
      radicalLines: true,
      rGroups: [{ atom: 1, values: [1, 2] }]
    };
    const result = record(readV2000Table(text, { hasDepth: () => false, readProperties: () => ({ values, warnings: [], frame: {} }) }));
    const [first, second, third] = result.graph.atoms;
    expect(first).toMatchObject({ element: "C", isotope: 13, hydrogenCount: 3 });
    expect(second!.markRadicals).toBeUndefined();
    expect(third).toMatchObject({ element: "C", markRadicals: 1, hydrogenCount: 3 });
    expect(result.graph.warnings).toEqual([{
      code: "clipboard.radical_code_superseded",
      message: "Atom 2 (C) has atom-block charge code 4 (radical), but an M  RAD line supersedes the atom block's charge and radical codes " +
        "(as RDKit reads it), so it was read as an ordinary atom."
    }]);
    expect(result.metadata.rGroups).toEqual([{ atom: 1, values: [1, 2] }]);
  });
});

describe("parity with the release reader for valid tables without property lines", () => {
  const rich = mol([
    counts(11, 10, { ccc: 1 }),
    atom(0, 0, "C", { valence: 4 }),
    atom(1.5, 0, "C", { charge: 3 }),
    atom(3, 0, "N", { charge: 2 }),
    atom(4.5, 0, "O", { charge: 5 }),
    atom(6, 0, "C", { charge: 4 }),
    atom(7.5, 0, "Cl", { mass: 2 }),
    atom(9, 0, "Fe", { charge: 1 }),
    atom(0, 1.5, "C", { valence: 3, charge: 6 }),
    atom(1.5, 1.5, "S", { valence: 15, charge: 7 }),
    atom(3, 1.5, "H", { mass: 1 }),
    atom(4.5, 1.5, "Tc", { mass: -1 }),
    bond(1, 2, 1, 1),
    bond(2, 3, 2, 3),
    bond(3, 4, 3),
    bond(4, 5, 4),
    bond(5, 6, 1, 6),
    bond(6, 7, 9),
    bond(1, 8, 1, 4),
    bond(2, 9),
    bond(9, 10, 1),
    bond(10, 11, 2),
    "M  END"
  ]);

  const fixtures: [string, string][] = [
    ["methanol", mol(METHANOL_ROWS)],
    ["types 1-4 and 9, stereo 0/1/3/4/6, charge codes, mass differences and valences", rich],
    ["a headerless table", [counts(2, 1), atom(0, 0, "C"), atom(1, 0, "O"), bond(1, 2), "M  END"].join("\n")],
    ["a 100-atom ring", mol(["100100  0  0  0  0  0  0  0  0999 V2000", ...ring(100).atoms, ...ring(100).bonds, "M  END"])]
  ];

  it.each(fixtures)("reads %s as parseMolfileGraph does", (_name, text) => {
    expect(readOutsideMolfileGraph(text)).toEqual(parseMolfileGraph(text));
  });

  it("refuses the loose atoms the release reader reads under a short tagged counts line, naming line 4", () => {
    const text = ["  3  0  0  0  0  0  0  0  0999 V2000", "0 0 0 C 0 3 0", "1 0 0 O 0 0 0", "2 0 0 N 0 0 0 0 0 3", "M  END"].join("\n");
    expect(parseMolfileGraph(text).atoms).toHaveLength(3);
    expectNotFixed(refusedWith(text), 4, "counts aaa");
  });

  it("refuses the short headerless counts line the release reader reads, naming line 1 and its version", () => {
    const text = ["  2  1", atom(0, 0, "C"), atom(1, 0, "O"), bond(1, 2), "M  END"].join("\n");
    expect(parseMolfileGraph(text).atoms).toHaveLength(2);
    expectNotFixed(refusedWith(text), 1, "counts version");
  });

  it("reads depth as parseMolfileGraph does", () => {
    const text = mol([counts(2, 1), atom(0, 0, "C", { z: 1.25 }), atom(1, 0, "O", { z: -0.5 }), bond(1, 2), "M  END"]);
    expect(readOutsideMolfileGraph(text, { includeZ: true })).toEqual(parseMolfileGraph(text, { includeZ: true }));
  });

  it("throws refusals as OutsideReaderError carrying the issue", () => {
    let thrown: unknown;
    try {
      readOutsideMolfileGraph(mol([counts(1, 0), atom(0, 0, "Q"), "M  END"]));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(OutsideReaderError);
    const issue = (thrown as OutsideReaderError).issue;
    expect(issue.code).toBe("clipboard.query_atom_label");
    expect(issue.line).toBe(5);
    expect(issue.atom).toBe(1);
    expect(issueField(issue)).toBe("symbol");
  });
});

describe("review round 1 regressions", () => {
  it("refuses a counts-shaped line 1 directly over a labelled atom row, naming line 1 (a narrow guard, not a header proof)", () => {
    // The guard catches only this shape: a counts-shaped line 1 with a whole labelled atom row under
    // it. Any other line 1 is a title, as a CTfile-following reader takes it, so a headerless table
    // that escapes this shape is read by its header, never searched for.
    expectNotFixed(refusedWith(["  1  0", atom(0, 0, "C"), "M END", counts(1, 0), atom(0, 0, "O"), "M  END"].join("\n")), 1, "counts version");
  });

  it("reads a fixed bond slot by its columns even when an endpoint is 0", () => {
    const issue = refusedWith(mol([counts(100, 1), ...ring(100).atoms, "  0100  1  1", "M  END"]));
    expect(issue.code).toBe("clipboard.bond_endpoint_low");
    expect(issue.message).toBe("V2000 bond 1 refers to atom 0, but atom numbers start at 1.");
  });

  describe("counts-line fields by their columns (an early version tag stands in a field and is refused there)", () => {
    const methanol = (line: string) => mol([line, atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), "M  END"]);
    const invalid = (name: string, text: string, reason: string) =>
      `MOL paste refused: V2000 header: counts line field "${name}" has invalid value "${text}"; it must be ${reason}.`;

    it.each([
      ["  2  0999 V2000", "fff", "an integer"],
      ["  2  1  0  0999 V2000", "sss", "an integer"],
      ["  2  1  0999 V2000", "ccc", "0 or 1"]
    ])("refuses the short line %j by the field its tag stands in, %s", (line, name, reason) => {
      const issue = refusedWith(methanol(line));
      expect(issue.code).toBe("clipboard.field_invalid");
      expect(issue.message).toBe(invalid(name, "V2", reason));
      expect(issue.line).toBe(4);
      expect(issueField(issue)).toBe(name);
    });

    it("refuses a left-justified fff, never shifting it into another field", () => {
      const line = "  2  1" + "   " + "1  " + "  0".repeat(6) + "999 V2000";
      expectNotFixed(refusedWith(methanol(line)), 4, "counts fff");
    });
  });

  describe("tables cut short in the declared bond span", () => {
    it("keeps a tagged headerless 2/2 counts line whose one bond stands at line 4", () => {
      const text = [counts(2, 2), atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), "M  END"].join("\n");
      const flat = refusedWith(text);
      expect(flat.code).toBe("clipboard.count_mismatch");
      expect(flat.line).toBe(1);
      expect(flat.message).toBe("The V2000 counts line declares 2 atoms and 2 bonds, but the paste produced 2 atoms and 1 bond.");
      expect(refusedWith(text, true).message).toBe(
        "The V2000 counts line declares 2 atoms and 2 bonds, but the connection table contains 2 atoms and 1 bond."
      );
    });

    it("refuses a blank line inside the declared bond span, naming it, as in the atom span", () => {
      const text = mol([counts(3, 2), atom(0, 0, "C"), atom(1.5, 0, "O"), atom(3, 0, "N"), bond(1, 2), "", bond(2, 3), "M  END"]);
      for (const depth of [false, true]) {
        const issue = refusedWith(text, depth);
        expect(issue.code).toBe("clipboard.v2000_blank_declared_row");
        expect(issue.message).toBe("MOL paste refused: the counts line declares 2 bonds but only 1 bond rows were read.");
        expect(issue.line).toBe(9);
      }
    });
  });

  it("refuses a tab-separated row with an overflowing x coordinate, naming line 5 and x", () => {
    expectNotFixed(refusedWith(mol([counts(1, 0), "1" + "0".repeat(400) + "\t0\tC", "M  END"])), 5, "atom x");
  });

  it("refuses a loose row with an overflowing y coordinate by its x column", () => {
    expectNotFixed(refusedWith(mol([counts(1, 0), "0 1" + "0".repeat(400) + " C", "M  END"])), 5, "atom x");
  });

  it("refuses a loose row with a long atom-map number by its x column", () => {
    expectNotFixed(refusedWith(mol([counts(1, 0), "0 0 0 C" + " 0".repeat(9) + " 9007199254740993", "M  END"])), 5, "atom x");
  });

  it("refuses an undeclared fixed bond row that ends in V2000", () => {
    const issue = refusedWith(mol([counts(2, 0), atom(0, 0, "C"), atom(1.5, 0, "O"), "  1  2  1 V2000", "M  END"]));
    expect(issue.code).toBe("clipboard.v2000_undeclared_bond");
    expect(issue.message).toBe(`V2000 counts line (line 4, "${counts(2, 0)}") declares 2 atoms and 0 bonds, ` +
      "but an undeclared bond record follows them (line 7); refusing to drop it.");
  });

  it("refuses a token-layout row that ends in V2000 after the declared rows as an unknown record", () => {
    const issue = refusedWith(mol([counts(2, 0), atom(0, 0, "C"), atom(1.5, 0, "O"), "1 2 1 V2000", "M  END"]));
    expect(issue.code).toBe("clipboard.record_unknown");
    expect(issue.message).toBe('MOL paste refused: line 7 ("1 2 1 V2000") is not a listed V2000 record; the paste was refused rather than dropping it.');
  });
});

describe("review round 2 regressions", () => {
  const two = (row: string) => mol([counts(2, 1), atom(0, 0, "C"), atom(1.5, 0, "O"), row, "M  END"]);

  describe("a bond slot's layout comes from its shape", () => {
    it("refuses a fixed slot whose first column is blank, never reading it by tokens", () => {
      const issue = refusedWith(two("     1  2  1"));
      expect(issue.code).toBe("clipboard.bond_references_invalid");
      expect(issue.message).toBe("V2000 bond 1 has invalid atom references.");
      expect(issue.bond).toBe(1);
    });

    it("refuses '    99  1' by its blank first column", () => {
      const issue = refusedWith(mol([counts(100, 1), ...ring(100).atoms, "    99  1  0  0  0  0", "M  END"]));
      expect(issue.code).toBe("clipboard.bond_references_invalid");
      expect(issue.message).toBe("V2000 bond 1 has invalid atom references.");
    });

    it("refuses a loose slot '1 2 1 0 0 0' by its first atom column", () => {
      const issue = refusedWith(two("1 2 1 0 0 0"));
      expectNotFixed(issue, 7, "bond first atom");
      expect(issue.bond).toBe(1);
    });

    it("refuses a tab-separated slot, naming line 7 and the field holding the tab", () => {
      expectNotFixed(refusedWith(two("  1\t  2  1")), 7, "bond second atom");
    });

    it("refuses a slot with a blank type column, never reading order 0", () => {
      const issue = refusedWith(two("  1  2"));
      expect(issue.code).toBe("clipboard.bond_order_invalid");
      expect(issue.message).toBe('MOL paste refused: V2000 bond 1 has an invalid bond order "".');
    });
  });

  describe("an atom row's layout comes from its shape", () => {
    it("refuses a fixed row with a blank x column, never shifting y and z into x and y", () => {
      const row = " ".repeat(10) + atom(0, 1.5, "C").slice(10);
      const issue = refusedWith(mol([counts(1, 0), row, "M  END"]));
      expect(issue.code).toBe("clipboard.atom_coordinate_invalid");
      expect(issue.message).toBe("V2000 atom 1 has invalid coordinates.");
    });

    it("refuses a left-aligned fixed row with a blank y column by its x column", () => {
      const row = "1.5".padEnd(20) + "0.0".padEnd(10) + " C   0  0  0  0  0  0  0  0  0  0  0  0";
      expectNotFixed(refusedWith(mol([counts(1, 0), row, "M  END"])), 5, "atom x");
    });

    it("refuses a long loose row by its x column", () => {
      expectNotFixed(refusedWith(mol([counts(1, 0), "1.5000 2.5000 0.0000 N" + " 0".repeat(12), "M  END"])), 5, "atom x");
    });
  });

  describe("the first table is established before the terminator bound", () => {
    it("reads a headered table whose comment line is 'M END'", () => {
      const graph = graphOf(["methanol", "  Other", "M END", ...METHANOL_ROWS].join("\n"));
      expect(graph.atoms.map((entry) => entry.element)).toEqual(["C", "O"]);
      expect(graph.bonds).toHaveLength(1);
      expect(graph.warnings).toEqual([]);
    });

    it("refuses an untagged headerless '  2  2' counts line whose one bond stands at line 4, naming line 1", () => {
      const text = ["  2  2", atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), "M  END"].join("\n");
      expectNotFixed(refusedWith(text), 1, "counts version");
      expectNotFixed(refusedWith(text, true), 1, "counts version");
    });
  });

  describe("the legacy '999' counts layout", () => {
    const iiiWarning = {
      code: "clipboard.reaction_field_not_kept",
      message: "V2000 counts line field iii=999 is not kept in the editable molecule; reaction-specific atom/count semantics are not imported."
    };

    it("reads a headered '  2  1  0  0  0  0  0  0  0999' with iii=999", () => {
      const line = "  2  1  0  0  0  0  0  0  0999";
      expect(graphOf(mol([line, atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), "M  END"])).warnings).toEqual([iiiWarning]);
    });

    it("refuses a headered '  2  1  0  0  0  0  0  0  0999 V2000', its tag standing in mmm (read before the column validator)", () => {
      const issue = refusedWith(mol(["  2  1  0  0  0  0  0  0  0999 V2000", atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), "M  END"]));
      expect(issue.code).toBe("clipboard.field_invalid");
      expect(issue.message).toBe('MOL paste refused: V2000 header: counts line field "mmm" has invalid value "V2"; the reader accepts only 0 or 999 there.');
      expect(issue.line).toBe(4);
    });

    it.each([
      ["  2  1  0  0  0  0  0  0  0999", "counts version"],
      ["  2  1  0  0  0  0  0  1  0999 V2000", "counts mmm"]
    ])("refuses the headerless short line %j, naming line 1 and %s", (line, where) => {
      expectNotFixed(refusedWith([line, atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), "M  END"].join("\n")), 1, where);
    });
  });

  it("refuses the formerly kept headerless tagged '999' line, naming line 1 and mmm", () => {
    const text = ["  2  1  0  0  0  0  0  0  0999 V2000", atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), "M  END"].join("\n");
    expectNotFixed(refusedWith(text), 1, "counts mmm");
  });

  it("refuses the blank line in the declared bond span before a loose row after it, naming the blank line", () => {
    const text = mol([counts(3, 3), atom(0, 0, "C"), atom(1.5, 0, "O"), atom(3, 0, "N"), bond(1, 2), "", "1 3 1 bad", "M  END"]);
    for (const depth of [false, true]) {
      const issue = refusedWith(text, depth);
      expect(issue.code).toBe("clipboard.v2000_blank_declared_row");
      expect(issue.message).toBe("MOL paste refused: the counts line declares 3 bonds but only 1 bond rows were read.");
      expect(issue.line).toBe(9);
    }
  });

  it("refuses the token counts line '100 100 V2000' before a tagged last slot, naming line 4 and lll", () => {
    const macrocycle = ring(100);
    expectNotFixed(refusedWith(mol(["100 100 V2000", ...macrocycle.atoms, ...macrocycle.bonds.slice(0, 99), "1 3 1 V2000", "M  END"])), 4, "counts lll");
  });

  it("refuses the short tagged counts line '100100 V2000' by its lll column, its tag standing there", () => {
    const macrocycle = ring(100);
    const issue = refusedWith(mol(["100100 V2000", ...macrocycle.atoms, ...macrocycle.bonds.slice(0, 99), "1 3 1 V2000", "M  END"]));
    expect(issue.code).toBe("clipboard.field_invalid");
    expect(issue.message).toBe('MOL paste refused: V2000 header: counts line field "lll" has invalid value "V2"; it must be an integer.');
    expect(issue.line).toBe(4);
  });

  it("reads a tagged last slot '1 3 1 V2000' by its columns under standard counts", () => {
    const macrocycle = ring(100);
    const issue = refusedWith(mol([counts(100, 100), ...macrocycle.atoms, ...macrocycle.bonds.slice(0, 99), "1 3 1 V2000", "M  END"]));
    expectNotFixed(issue, 204, "bond first atom");
    expect(issue.bond).toBe(100);
  });

  it("derives a stated-zero hydrogen's count after the hook's radical", () => {
    const text = mol([counts(1, 0), atom(0, 0, "H", { valence: 15 }), "M  RAD  1   1   2", "M  END"]).split("\n");
    const values = { ...emptyV2000PropertyValues(), radicals: new Map([[1, 2]]), radicalLines: true };
    const result = record(readV2000Table(text, { hasDepth: () => false, readProperties: () => ({ values, warnings: [], frame: {} }) }));
    expect(result.graph.atoms[0]).toMatchObject({ element: "H", formalCharge: 0, markRadicals: 1, hydrogenCount: 0 });
  });
});

describe("review round 3 regressions (fixed columns only, owner ruling for 1.2.5)", () => {
  it("refuses '  1  21 2' in a 21-atom table as not fixed-column, never a 1-21 double bond", () => {
    // "21" ends in column 7, straddling the boundary of the second atom column.
    const issue = refusedWith(mol([counts(21, 1), ...ring(21).atoms, "  1  21 2", "M  END"]));
    expectNotFixed(issue, 26, "bond type");
    expect(issue.bond).toBe(1);
  });

  it("refuses a fixed atom row with '0 C' in the z column and a blank symbol column, never reading carbon", () => {
    const row = "    0.0000    1.5000" + "0 C".padStart(10) + "    " + "  0".repeat(12).slice(1);
    expect(row.length).toBe(69);
    expectNotFixed(refusedWith(mol([counts(1, 0), row, "M  END"])), 5, "atom z");
  });

  it.each(["1 2", "  1  2"])("keeps the valid counts line on line 4 after a %j title and an 'M END' comment line", (title) => {
    const lines = [title, "  Other", "M END", ...METHANOL_ROWS];
    expect(locateOutsideV2000Counts(lines)).toMatchObject({ index: 3, atoms: 2, bonds: 1, header: true });
    const graph = graphOf(lines.join("\n"));
    expect(graph.atoms.map((entry) => entry.element)).toEqual(["C", "O"]);
    expect(graph.bonds).toHaveLength(1);
  });

  it("refuses '   101  1  1' in a 101-atom table: its first fixed column is blank", () => {
    const issue = refusedWith(mol([counts(101, 1), ...ring(101).atoms, "   101  1  1", "M  END"]));
    expect(issue.code).toBe("clipboard.bond_references_invalid");
    expect(issue.message).toBe("V2000 bond 1 has invalid atom references.");
    expect(issue.line).toBe(106);
  });
});

describe("review round 4 regressions (counts line at a fixed place, owner ruling for 1.2.5)", () => {
  it("refuses the token counts line '100 100 V2000' with 100 atoms and 10 bonds, naming line 4 and lll", () => {
    const macrocycle = ring(100);
    expectNotFixed(refusedWith(mol(["100 100 V2000", ...macrocycle.atoms, ...macrocycle.bonds.slice(0, 10), "M  END"])), 4, "counts lll");
  });

  it("refuses a malformed first table naming line 2, never importing the valid table after it", () => {
    const issue = refusedWith([counts(1, 0), "0 0 0 C 0 0 0", "M  END", ...METHANOL_ROWS].join("\n"));
    expectNotFixed(issue, 2, "atom x");
    expect(issue.atom).toBe(1);
  });

  it("refuses an untagged token counts line '1 0' on line 4 as not fixed-column, naming line 4 and aaa", () => {
    expectNotFixed(refusedWith(mol(["1 0", atom(0, 0, "C"), "M  END"])), 4, "counts aaa");
  });

  it("refuses a tagged last slot '  1  3  1 V2000' under standard counts by its stereo column", () => {
    const macrocycle = ring(100);
    const issue = refusedWith(mol([counts(100, 100), ...macrocycle.atoms, ...macrocycle.bonds.slice(0, 99), "  1  3  1 V2000", "M  END"]));
    expect(issue.code).toBe("clipboard.field_invalid");
    expect(issue.message).toBe('MOL paste refused: V2000 bond block: bond 100 field "stereo" has invalid value "V2"; it must be an integer.');
    expect(issue.bond).toBe(100);
    expect(issue.line).toBe(204);
  });

  it("takes line 1 only when it is a standard tagged counts line, else line 4, never another line", () => {
    expect(locateOutsideV2000Counts([counts(1, 0), atom(0, 0, "C"), "M  END"])).toMatchObject({ index: 0, header: false });
    expect(locateOutsideV2000Counts(mol(METHANOL_ROWS).split("\n"))).toMatchObject({ index: 3, header: true });
    // A leading blank line moves the counts line off line 4, whose blank comment line is no counts
    // line: refused as missing, never searched for.
    const blank = refusedWith(["", ...mol(METHANOL_ROWS).split("\n")].join("\n"));
    expect(blank.code).toBe("clipboard.v2000_counts_missing");
    expect(blank.message).toBe("V2000 molfile is missing its atom/bond counts line.");
    expect(blank.line).toBe(4);
    // A headerless table must start with the standard tagged counts line.
    expectNotFixed(refusedWith(["  1  0  0  0  0  0  0  0  0  0999  V2000", atom(0, 0, "C"), "M  END"].join("\n")), 1, "counts version");
  });
});

describe("review round 5 regressions (counts line at a fixed place, owner ruling for 1.2.5)", () => {
  it("reads the methanol table under the title '123 V2000': a non-standard line 1 is a title", () => {
    const lines = ["123 V2000", "  ChemDraft         2D", "", ...METHANOL_ROWS];
    expect(locateOutsideV2000Counts(lines)).toMatchObject({ index: 3, atoms: 2, bonds: 1, header: true });
    const graph = graphOf(lines.join("\n"));
    expect(graph.atoms.map((entry) => entry.element)).toEqual(["C", "O"]);
    expect(graph.bonds).toHaveLength(1);
  });

  it("refuses the malformed atom on line 2 before a second table that starts without the first one's M  END", () => {
    const issue = refusedWith([counts(1, 0), "0 0 0 C 0 0 0", ...METHANOL_ROWS].join("\n"));
    expectNotFixed(issue, 2, "atom x");
    expect(issue.atom).toBe(1);
  });

  it("refuses an M  END on line 4 as a missing counts line, naming line 4", () => {
    const issue = refusedWith(["title", "  ChemDraft", "", "M  END"].join("\n"));
    expect(issue.code).toBe("clipboard.v2000_counts_missing");
    expect(issue.message).toBe("V2000 molfile is missing its atom/bond counts line.");
    expect(issue.line).toBe(4);
  });
});

describe("review round 6 regressions (fixed columns only, owner ruling for 1.2.5)", () => {
  const emptyHook: V2000PropertyReader = () => ({ values: emptyV2000PropertyValues(), warnings: [], frame: {} });

  describe("a bond row whose tokens straddle a fixed column boundary is refused, naming its line and field", () => {
    it.each([
      [101, "100 101  1  0  0  0", 106, "bond type"],
      [102, "100 102  3  0  0  0", 107, "bond type"],
      [102, "  102  1  0  0  0  0", 107, "bond second atom"],
      [102, "  102  1  1  0  0  0", 107, "bond second atom"],
      [12, "  12  1  1  0", 17, "bond second atom"],
      [12, "  12  1  0  0  0  0", 17, "bond second atom"]
    ])("in a %i-atom table, refuses %j naming line %i and %s", (size, row, line, where) => {
      const issue = refusedWith(mol([counts(size, 1), ...ring(size).atoms, row, "M  END"]));
      expectNotFixed(issue, line, where);
      expect(issue.bond).toBe(1);
    });

    it("reads the fixed bond row '100101  1  0  0  0  0' as a single bond 100-101", () => {
      const graph = graphOf(mol([counts(101, 1), ...ring(101).atoms, "100101  1  0  0  0  0", "M  END"]));
      expect(graph.bonds).toEqual([{ id: "bond_001", fromAtomId: "atom_100", toAtomId: "atom_101", order: "single" }]);
      expect(graph.warnings).toEqual([]);
    });
  });

  it("refuses an atom row whose fields stand one column right, never reading the charge as 0 and parity 3", () => {
    const base = atom(1.5, 0, "N", { charge: 3 });
    const shifted = base.slice(0, 36) + " " + base.slice(36, 68);
    expect(shifted.length).toBe(69);
    const issue = refusedWith(mol([counts(2, 1), atom(0, 0, "C"), shifted, bond(1, 2), "M  END"]));
    expectNotFixed(issue, 6, "atom parity");
    expect(issue.atom).toBe(2);
  });

  describe("a counts line with a 4-digit token", () => {
    it.each(["1000  0 V2000", "1000  0"])("refuses %j over 100 atoms, naming line 4 and bbb", (line) => {
      expectNotFixed(refusedWith(mol([line, ...ring(100).atoms, "M  END"])), 4, "counts bbb");
    });

    it.each([" 10 1000 V2000", " 10 1000"])("refuses %j over 10 atoms and 10 bonds, naming line 4 and lll", (line) => {
      const ten = ring(10);
      expectNotFixed(refusedWith(mol([line, ...ten.atoms, ...ten.bonds, "M  END"])), 4, "counts lll");
    });
  });

  describe("counts-line lll and sss with a property block", () => {
    it("refuses lll=1 by name, never skipping it", () => {
      const lines = mol(["  2  1  1  0  0  2  0  0  0  0999 V2000", atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), "M  CHG  1   1   1", "M  END"])
        .split("\n");
      const issue = refusal(readV2000Table(lines, { hasDepth: () => false, readProperties: emptyHook }));
      expect(issue.code).toBe("clipboard.count_entries");
      expect(issue.message).toBe("V2000 header: counts line field lll declares 1 entries, which ChemDraft 1.2.5 cannot check " +
        "against the property block; the paste was refused.");
      expect(issue.line).toBe(4);
    });

    it("refuses sss=2 by name when fewer lines than that remain before M  END", () => {
      const lines = mol([counts(2, 1, { sss: 2 }), atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), "M  CHG  1   1   1", "M  END"]).split("\n");
      const issue = refusal(readV2000Table(lines, { hasDepth: () => false, readProperties: emptyHook }));
      expect(issue.code).toBe("clipboard.count_entries");
      expect(issue.message).toBe("V2000 header: counts line field sss declares 2 Stext entries (4 lines, two per entry) but only 1 line remains " +
        "before M  END; the counts must agree.");
      expect(issue.line).toBe(4);
      expect(issueField(issue)).toBe("sss");
    });
  });

  describe("an atom row with its trailing spaces trimmed (32 or 33 characters)", () => {
    const c32 = "    0.0000    0.0000    0.0000 C";
    const o32 = "    1.5000    0.0000    0.0000 O";
    const cl33 = "    0.0000    0.0000    0.0000 Cl";

    it("refuses it under the headerless counts '  1  0', naming line 1 and its version", () => {
      expectNotFixed(refusedWith(["  1  0", c32, "M  END"].join("\n")), 1, "counts version");
    });

    it("refuses it under zero counts as atoms under zero counts", () => {
      const issue = refusedWith(mol(["  0  0  0  0  0  0  0  0  0  0999 V2000", c32, "M  END"]));
      expect(issue.code).toBe("clipboard.v2000_counts_zero_with_atoms");
      expect(issue.line).toBe(4);
    });

    it("refuses it after the declared rows as an undeclared atom, naming line 6", () => {
      const issue = refusedWith(mol([counts(1, 0), atom(0, 0, "C"), o32, "M  END"]));
      expect(issue.code).toBe("clipboard.v2000_undeclared_atom");
      expect(issue.line).toBe(6);
    });

    it("refuses a second table starting with it as a second connection table, naming line 6", () => {
      const issue = refusedWith(mol([counts(1, 0), atom(0, 0, "C"), counts(1, 0), cl33, "M  END"]));
      expect(issue.code).toBe("clipboard.second_ctab");
      expect(issue.message).toBe(`MOL paste refused: line 6 ("${counts(1, 0)}") starts a second connection table before the first one's M  END.`);
      expect(issue.line).toBe(6);
    });

    it("reads it as a declared atom row", () => {
      const graph = graphOf(mol([counts(2, 0), c32, cl33, "M  END"]));
      expect(graph.atoms).toEqual([
        { id: "atom_001", element: "C", x: 0, y: 0, formalCharge: 0 },
        { id: "atom_002", element: "Cl", x: 0, y: 0, formalCharge: 0 }
      ]);
    });
  });

  it("reads counts on line 4 under the title '123 V2000' and an atom-shaped program line with no atom label", () => {
    const program = "  12345678" + "1211261200" + "2D".padEnd(14);
    const lines = ["123 V2000", program, "", ...METHANOL_ROWS];
    expect(locateOutsideV2000Counts(lines)).toMatchObject({ index: 3, atoms: 2, bonds: 1, header: true });
    const graph = graphOf(lines.join("\n"));
    expect(graph.atoms.map((entry) => entry.element)).toEqual(["C", "O"]);
    expect(graph.bonds).toHaveLength(1);
    expect(graph.warnings).toEqual([]);
  });

  it("finds the version token of a counts line with a long field in one backward scan", () => {
    const line = "  2  1 " + "A".repeat(50000) + " V2000";
    const started = performance.now();
    const issue = refusedWith(mol([line, atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), "M  END"]));
    expect(performance.now() - started).toBeLessThan(1000);
    expect(issue.code).toBe("clipboard.field_invalid");
    expect(issue.message).toBe('MOL paste refused: V2000 header: counts line field "lll" has invalid value "AA"; it must be an integer.');
    expect(issue.line).toBe(4);
  });

  describe("declared rows are checked before the property block", () => {
    it("refuses a blank x column before M  CHG by its row", () => {
      const row = " ".repeat(10) + atom(0, 0, "C").slice(10);
      const issue = refusedWith(mol([counts(2, 1), row, atom(1.5, 0, "O"), bond(1, 2), "M  CHG  1   1   1", "M  END"]));
      expect(issue.code).toBe("clipboard.atom_coordinate_invalid");
      expect(issue.message).toBe("V2000 atom 1 has invalid coordinates.");
      expect(issue.line).toBe(5);
      expect(issue.atom).toBe(1);
    });

    // Before step P-05 this test asserted that a valid table followed by M  CHG
    // was refused as clipboard.outside_reader_incomplete. That refusal was the old
    // strict reader's limit (it could not read V2000 property lines yet), not a
    // rule of the format; P-05 reads M  CHG, so the charge is now read.
    it("reads a valid table followed by M  CHG through the property hook", () => {
      const graph = graphOf(mol([counts(2, 1), atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), "M  CHG  1   1   1", "M  END"]));
      expect(graph.atoms.map((entry) => [entry.element, entry.formalCharge])).toEqual([["C", 1], ["O", 0]]);
      expect(graph.bonds).toHaveLength(1);
      expect(graph.warnings).toEqual([]);
    });
  });

  it("sets no unknown-order frame fact for a refused blank-type bond", () => {
    const issue = refusedWith(mol([counts(2, 1), atom(0, 0, "C"), atom(1.5, 0, "O"), "  1  2", "M  END"]));
    expect(issue.code).toBe("clipboard.bond_order_invalid");
    expect(issue.frame?.unknownOrder).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// Every input of the round-7 reviews (Sol, Neon) and of the earlier Neon full review, with its
// exact result under the column validator. Rows are quoted as the reviews wrote them; `\t` and
// `\u00a0` are a tab and a nonbreaking space. Line numbers count the methanol record's lines.

const METHANOL_LINES = mol(METHANOL_ROWS).split("\n");
/** The methanol record with its line `n` (1-based) replaced. */
const methanolWith = (n: number, line: string) => METHANOL_LINES.map((entry, index) => (index === n - 1 ? line : entry)).join("\n");
/** A headerless methanol table under the counts line `line`. */
const headerless = (line: string) => [line, ...METHANOL_ROWS.slice(1)].join("\n");
const C_ROW = "    0.0000    0.0000    0.0000 C   ";

function expectRefusal(issue: ReaderIssue, code: string, line: number, field: string | undefined, message?: string): void {
  expect(issue.code).toBe(code);
  expect(issue.line).toBe(line);
  expect(issueField(issue)).toBe(field);
  if (message !== undefined) expect(issue.message).toBe(message);
}

/** The refusal of a counts-line field; `reason` follows "it must be", or stands alone when it starts "the reader". */
const countsInvalid = (name: string, text: string, reason: string) =>
  `MOL paste refused: V2000 header: counts line field "${name}" has invalid value "${text}"; ` +
  `${reason.startsWith("the reader") ? reason : `it must be ${reason}`}.`;
const MMM_REASON = "the reader accepts only 0 or 999 there";

describe("Sol round-7 review inputs", () => {
  describe("HIGH: misaligned counts fields on line 4", () => {
    it("refuses '  2  1 V2000', its tag standing in lll", () => {
      expectRefusal(refusedWith(methanolWith(4, "  2  1 V2000")), "clipboard.field_invalid", 4, "lll", countsInvalid("lll", "V2", "an integer"));
    });

    it("refuses '  2  1  0  0  0  0  0  0  0  0999  V2000', its tag in columns 36-40", () => {
      expectNotFixed(refusedWith(methanolWith(4, "  2  1  0  0  0  0  0  0  0  0999  V2000")), 4, "counts version");
    });

    it("refuses '  2  1  0  0 1   0  0  0  0  0999 V2000', never reading ccc=1", () => {
      expectNotFixed(refusedWith(methanolWith(4, "  2  1  0  0 1   0  0  0  0  0999 V2000")), 4, "counts ccc");
    });
  });

  describe("HIGH: shifted atom symbols and a tab on line 5", () => {
    it.each(["    0.0000    0.0000    0.0000  Cl", "    0.0000    0.0000    0.0000   C"])("refuses %j by its symbol column", (row) => {
      const issue = refusedWith(methanolWith(5, row));
      expectNotFixed(issue, 5, "atom symbol");
      expect(issue.atom).toBe(1);
    });

    it("refuses '    0.0000    0.0000    0.0000\\tC' by column 31", () => {
      expectNotFixed(refusedWith(methanolWith(5, "    0.0000    0.0000    0.0000\tC")), 5, "atom column 31");
    });
  });

  describe("HIGH: nonbreaking spaces hiding shifts", () => {
    it.each([
      [4, " 2\u00a0  1  0  0  0  0  0  0  0  0999 V2000", "counts aaa"],
      [5, "   0.0000\u00a0    0.0000    0.0000 C", "atom x"],
      [7, "  1  2 1\u00a0", "bond type"]
    ])("refuses line %i %j, naming %s", (n, line, where) => {
      expectNotFixed(refusedWith(methanolWith(n, line)), n, where);
    });
  });

  it("HIGH, changed by the master's 1.2.4 decision: reads a blank z '    0.0000    0.0000           C' as 0 when flat, refuses it under depth", () => {
    const text = methanolWith(5, "    0.0000    0.0000           C");
    expect(graphOf(text).atoms.map((entry) => [entry.element, entry.x, entry.y])).toEqual([["C", 0, 0], ["O", 1.5, 0]]);
    expectRefusal(refusedWith(text, true), "clipboard.atom_depth_invalid", 5, "z", "3D MOL paste refused: atom 1 has blank depth.");
  });

  describe("MEDIUM: header text and the counts line's place", () => {
    it("reads the counts line on line 4 under the title '123 V2000' and an atom-shaped program line with a label", () => {
      const lines = ["123 V2000", "    0.0000    0.0000    0.0000 C", "", ...METHANOL_ROWS];
      const graph = graphOf(lines.join("\n"));
      expect(graph.atoms.map((entry) => entry.element)).toEqual(["C", "O"]);
      expect(graph.bonds).toHaveLength(1);
      expect(graph.warnings).toEqual([]);
    });

    it("refuses the untagged headerless counts line '  1  0  0  0  0  0  0  0  0  0999' naming line 1, and reads it under a header", () => {
      const rows = ["  1  0  0  0  0  0  0  0  0  0999", atom(0, 0, "C"), "M  END"];
      expectNotFixed(refusedWith(rows.join("\n")), 1, "counts version");
      expect(graphOf(mol(rows)).atoms.map((entry) => entry.element)).toEqual(["C"]);
    });
  });

  describe("MEDIUM: refusals name the offending row or field", () => {
    it("refuses the methanol bond on line 7 replaced by a blank line, naming line 7", () => {
      expectRefusal(refusedWith(methanolWith(7, "")), "clipboard.v2000_blank_declared_row", 7, undefined,
        "MOL paste refused: the counts line declares 1 bond but only 0 bond rows were read.");
    });

    it("refuses the headerless '1 0\\n0 0 0 C\\nM  END' naming line 1 and aaa", () => {
      expectNotFixed(refusedWith("1 0\n0 0 0 C\nM  END"), 1, "counts aaa");
    });

    it("refuses lll through the public reader by name before the property block", () => {
      const text = [...METHANOL_LINES.slice(0, 3), "  2  1  1  0  0  0  0  0  0  0999 V2000", ...METHANOL_ROWS.slice(1, 4), "M  CHG  1   1   1", "M  END"]
        .join("\n");
      expectRefusal(refusedWith(text), "clipboard.count_entries", 4, "lll",
        "V2000 header: counts line field lll declares 1 entries, which ChemDraft 1.2.5 cannot check against the property block; " +
        "the paste was refused.");
    });

    it("refuses sss through the public reader by name when fewer lines than it declares remain before M  END", () => {
      const text = [...METHANOL_LINES.slice(0, 3), "  2  1  0  0  0  2  0  0  0  0999 V2000", ...METHANOL_ROWS.slice(1, 4), "M  CHG  1   1   1", "M  END"]
        .join("\n");
      expectRefusal(refusedWith(text), "clipboard.count_entries", 4, "sss",
        "V2000 header: counts line field sss declares 2 Stext entries (4 lines, two per entry) but only 1 line remains before M  END; " +
        "the counts must agree.");
    });
  });

  describe("coverage: boundary runs", () => {
    it("reads '  1201  1  0' in a 201-atom table as bond 1-201: those bytes are the fixed columns of 1 and 201", () => {
      const graph = graphOf(mol([counts(201, 1), ...ring(201).atoms, "  1201  1  0", "M  END"]));
      expect(graph.bonds).toEqual([{ id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_201", order: "single" }]);
    });

    it("refuses '  2  1000  0  0  0  0  0  0  0999 V2000' by its lll column, never reading lll=000", () => {
      expectNotFixed(refusedWith(methanolWith(4, "  2  1000  0  0  0  0  0  0  0999 V2000")), 4, "counts lll");
    });
  });
});

describe("Neon round-7 review inputs", () => {
  describe("1: counts-line fields after column 6 and the version tag", () => {
    it.each([
      ["  2  1  0  0  10  0  0  0  0  999 V2000", "counts sss"],
      ["  2  1  0  0  10  0  0  0  0  0 V2000", "counts sss"],
      ["  2  1   0  0  0  0  0  0  0  999 V2000", "counts fff"],
      ["  2  1  0  0 1   0  0  0  0  0999 V2000", "counts ccc"],
      ["  2  1   1    0  0  0  0  0  0999 V2000", "counts fff"],
      ["  2  1  0  0  0  0   1  0  0  999 V2000", "counts rrr"],
      ["  2  1  0  0  0  0  0  0  0  0999  V2000", "counts version"],
      ["  2  1  0  0  0  0  0  0  0  0999     V2000", "counts version"]
    ])("refuses line 4 %j, naming %s", (line, where) => {
      expectNotFixed(refusedWith(methanolWith(4, line)), 4, where);
    });

    it.each([
      ["  2  1  0  0  10  0  0  0  0  999 V2000", "counts sss"],
      ["  2  1   0  0  0  0  0  0  0  999 V2000", "counts fff"],
      ["  2  1  0  0 1   0  0  0  0  0999 V2000", "counts ccc"]
    ])("refuses the headerless line 1 %j, naming %s", (line, where) => {
      expectNotFixed(refusedWith(headerless(line)), 1, where);
    });

    it.each([
      ["  2  1 V2000", "lll", "an integer"],
      ["  2  1  0 V2000", "fff", "an integer"],
      ["  2  1  0  0  0  0  0  0  0999 V2000", "mmm", MMM_REASON]
    ])("refuses line 4 %j by the field its tag stands in, %s", (line, name, reason) => {
      expectRefusal(refusedWith(methanolWith(4, line)), "clipboard.field_invalid", 4, name, countsInvalid(name, "V2", reason));
    });
  });

  describe("2: tokens of four or more digits ending on a column boundary", () => {
    it.each([
      ["  1000  0  0  0  0  0  0  0  0999 V2000", "counts bbb"],
      ["  2001  0  0  0  0  0  0  0  0999 V2000", "counts bbb"],
      ["  2  1000  0  0  0  0  0  0  0999 V2000", "counts lll"]
    ])("refuses the counts line %j on line 4 and as headerless line 1, naming %s", (line, where) => {
      expectNotFixed(refusedWith(methanolWith(4, line)), 4, where);
      expectNotFixed(refusedWith(headerless(line)), 1, where);
    });

    it.each([
      ["  1002  1  0  0  0  0", "bond second atom"],
      ["  1002  1", "bond second atom"],
      [" 10002  1  0  0  0  0", "bond second atom"],
      ["  1  2  1001  0  0  0", "bond stereo"],
      ["  1  2  1001", "bond stereo"],
      ["  1  2  1006", "bond stereo"],
      ["  1  2  1000", "bond stereo"],
      ["  1  2  2003", "bond stereo"],
      ["  1  2  1  0000  0  0", "bond xxx"],
      ["  1  2  1  0  0001  0", "bond topology"],
      ["  1  2  1  0  0  0000", "bond reacting center"]
    ])("refuses the bond row %j, naming %s", (row, where) => {
      const issue = refusedWith(methanolWith(7, row));
      expectNotFixed(issue, 7, where);
      expect(issue.bond).toBe(1);
    });

    it.each([
      [C_ROW + "0003  0  0  0  0  0  0  0  0  0  0", "atom charge"],
      [C_ROW + "1000  0  0  0  0  0  0  0  0  0  0", "atom charge"],
      [C_ROW + "0  3000  0  0  0  0  0  0  0  0  0", "atom parity"],
      [C_ROW + "0  0  0  0  0  0  0  0  0  1000  0", "atom nnn"]
    ])("refuses the atom row %j, naming %s", (row, where) => {
      const issue = refusedWith(methanolWith(5, row));
      expectNotFixed(issue, 5, where);
      expect(issue.atom).toBe(1);
    });
  });

  it.each([
    "    0.0000    0.0000    0.0000  C",
    "    0.0000    0.0000    0.0000   C",
    "    0.0000    0.0000    0.0000  C  0  0  0  0  0  0  0  0  0  0  0  0",
    "    0.0000    0.0000    0.0000  Cl-1  0  0  0  0  0  0  0  0  0  0  0",
    "    0.0000    0.0000    0.0000   C-1  0  0  0  0  0  0  0  0  0  0  0"
  ])("3: refuses the right-shifted symbol %j by its symbol column", (row) => {
    expectNotFixed(refusedWith(methanolWith(5, row)), 5, "atom symbol");
  });

  it("4: refuses a tab at column 31 of a full atom row", () => {
    expectNotFixed(refusedWith(methanolWith(5, "    0.0000    0.0000    0.0000\tC   0  0  0  0  0  0  0  0  0  0  0  0")), 5, "atom column 31");
  });

  describe("5: an aligned untagged counts line with blank lll and fff", () => {
    const macrocycle = ring(100);
    const table = (line: string) => mol([line, ...macrocycle.atoms, ...macrocycle.bonds, "M  END"]);

    it("reads '100100        1               999' as 100 atoms, 100 bonds and chiral flag 1", () => {
      const graph = graphOf(table("100100        1               999"));
      expect(graph.atoms).toHaveLength(100);
      expect(graph.bonds).toHaveLength(100);
      expect(graph.warnings).toEqual([]);
    });

    it("refuses '  1100        1               999' over the same rows: one declared atom, then an undeclared bond on line 106", () => {
      expectRefusal(refusedWith(table("  1100        1               999")), "clipboard.v2000_undeclared_bond", 106, undefined);
    });
  });

  describe("6: the structure is refused before the property block is read", () => {
    const calls: V2000PropertyBlock[] = [];
    const hook: V2000PropertyReader = (_lines, block) => {
      calls.push(block);
      return { values: emptyV2000PropertyValues(), warnings: [], frame: {} };
    };
    const both = (text: string) => {
      calls.length = 0;
      const direct = refusal(readV2000Table(text.split("\n"), { hasDepth: () => false, readProperties: hook }));
      expect(calls).toEqual([]);
      const pub = refusedWith(text);
      expect(pub.code).toBe(direct.code);
      return pub;
    };
    const lines = (counts4: string, rows: string[], terminator = "M  END") =>
      [...METHANOL_LINES.slice(0, 3), counts4, ...rows, "M  CHG  1   1   1", terminator].join("\n");

    it("refuses a truncated bond block with M  CHG as a count mismatch", () => {
      expectRefusal(both(lines(counts(2, 1), METHANOL_ROWS.slice(1, 3))), "clipboard.count_mismatch", 4, "bbb",
        "The V2000 counts line declares 2 atoms and 1 bond, but the paste produced 2 atoms and 0 bonds.");
    });

    it("refuses a malformed terminator after M  CHG naming it", () => {
      expectRefusal(both(lines(counts(2, 1), METHANOL_ROWS.slice(1, 4), "M END")), "clipboard.v2000_end_invalid", 9, undefined);
    });

    it("refuses ccc=9 and lll=1 with M  CHG by name", () => {
      expectRefusal(both(lines("  2  1  0  0  9  0  0  0  0  0999 V2000", METHANOL_ROWS.slice(1, 4))), "clipboard.field_invalid", 4, "ccc",
        countsInvalid("ccc", "9", "0 or 1"));
      expectRefusal(both(lines("  2  1  1  0  0  0  0  0  0  0999 V2000", METHANOL_ROWS.slice(1, 4))), "clipboard.count_entries", 4, "lll");
    });

    it("refuses a malformed row with M  CHG by that row", () => {
      expectRefusal(both(lines(counts(2, 1), [atom(0, 0, "C", { parity: 4 }), ...METHANOL_ROWS.slice(2, 4)])), "clipboard.field_invalid", 5, "parity");
    });
  });

  describe("7: non-integer fields are refused by name", () => {
    it("refuses a valence 'x' instead of warning", () => {
      const row = atom(0, 0, "C").slice(0, 48) + "  x" + atom(0, 0, "C").slice(51);
      expectRefusal(refusedWith(methanolWith(5, row)), "clipboard.field_invalid", 5, "valence",
        'MOL paste refused: V2000 atom block: atom 1 field "valence" has invalid value "x"; it must be an integer.');
    });

    it.each([
      ["  2  1  0  0  0  x", "sss", "an integer"],
      ["  2  1  0  0  0  0  0  0  0  0  x", "mmm", MMM_REASON]
    ])("refuses the untagged counts line %j by its field %s, never as no molfile", (line, name, reason) => {
      expectRefusal(refusedWith(methanolWith(4, line)), "clipboard.field_invalid", 4, name, countsInvalid(name, "x", reason));
    });
  });
});

describe("Neon full review inputs", () => {
  // Findings 1-3, 5 and the shifted-bond part of 7 are the round 6 regressions above; finding 4 and 6
  // are in read.test.ts.
  it("7: refuses '1.5 0 bad O' by its x column, never by its z column", () => {
    expectNotFixed(refusedWith(mol([counts(1, 0), "1.5 0 bad O", "M  END"])), 5, "atom x");
  });

  it("8: names the line of an isotope that cannot be kept", () => {
    expectRefusal(refusedWith(mol([counts(1, 0), atom(0, 0, "H", { mass: -1 }), "M  END"])), "clipboard.isotope_invalid", 5, "mass difference");
  });
});

describe("round 9 review inputs", () => {
  const methanolRows = (rows: readonly string[]) => mol([counts(2, 1), ...rows, "M  END"]);

  describe("1: a bond row inside the declared atom span is refused naming its own line and field", () => {
    const bondAt = (line: number, atoms: number) =>
      `MOL paste refused: V2000 line ${line} ("${bond(1, 2)}") is a bond row where the counts line (line 4) declares atom ${line - 4} ` +
      `of ${atoms}; as an atom row it is not in the fixed-column layout at field "x" (columns 1-10).`;

    it("names line 7, where atom 3 is declared, never the counts line", () => {
      const issue = refusedWith(mol([counts(3, 1), atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), "M  END"]));
      expectRefusal(issue, "clipboard.v2000_bond_in_atom_span", 7, "x", bondAt(7, 3));
      expect(issue.atom).toBe(3);
    });

    it("names line 7, never the valid bond row after it as undeclared", () => {
      const issue = refusedWith(mol([counts(3, 0), atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), bond(2, 3), "M  END"]));
      expectRefusal(issue, "clipboard.v2000_bond_in_atom_span", 7, "x", bondAt(7, 3));
    });

    it("names the first bond row when the atom rows stop two atoms early", () => {
      const issue = refusedWith(mol([counts(3, 1), atom(0, 0, "C"), bond(1, 2), bond(1, 3), "M  END"]));
      expectRefusal(issue, "clipboard.v2000_bond_in_atom_span", 6, "x");
      expect(issue.message).toContain("declares atom 2 of 3");
    });
  });

  it("2: names the line and starting column of extra text after the last column", () => {
    const atomRow = `${atom(0, 0, "C")}    7`;
    const issue = refusedWith(methanolRows([atomRow, atom(1.5, 0, "O"), bond(1, 2)]));
    expectRefusal(issue, "clipboard.record_unknown", 5, "after column 69",
      `MOL paste refused: line 5 ("${atomRow}") has extra text "7" starting at column 74, past the last column (69) of its V2000 record; ` +
      "the paste was refused rather than dropping it.");
    const countsRow = `${counts(2, 1)}  x`;
    expectRefusal(refusedWith(mol([countsRow, atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), "M  END"])), "clipboard.record_unknown", 4,
      "after column 39",
      `MOL paste refused: line 4 ("${countsRow}") has extra text "x" starting at column 42, past the last column (39) of its V2000 record; ` +
      "the paste was refused rather than dropping it.");
  });

  describe("5: refused number forms say why", () => {
    it.each([
      ["   00.0000", '"00.0000" has a leading zero, which the reader refuses because the digit can belong to a shifted neighbouring field; ' +
        'the number is written "0.0000"'],
      ["  -01.5000", '"-01.5000" has a leading zero, which the reader refuses because the digit can belong to a shifted neighbouring field; ' +
        'the number is written "-1.5000"'],
      ["     .5000", '".5000" has no digit before its decimal point, which the reader refuses; the number is written "0.5000"'],
      ["    -.5000", '"-.5000" has no digit before its decimal point, which the reader refuses; the number is written "-0.5000"']
    ])("refuses the x coordinate %j, naming line 5, x and the reason", (x, reason) => {
      const row = x + atom(0, 0, "C").slice(10);
      expectRefusal(refusedWith(methanolRows([row, atom(1.5, 0, "O"), bond(1, 2)])), "clipboard.v2000_not_fixed_columns", 5, "x",
        `V2000 line 5 is not in the fixed-column layout at field "x" (columns 1-10): ${reason}; ChemDraft 1.2.5 reads only that layout.`);
    });

    it("refuses a leading-point y coordinate by its y field", () => {
      const row = atom(0, 0, "C").slice(0, 10) + "     .5000" + atom(0, 0, "C").slice(20);
      const issue = refusedWith(methanolRows([row, atom(1.5, 0, "O"), bond(1, 2)]));
      expectRefusal(issue, "clipboard.v2000_not_fixed_columns", 5, "y");
      expect(issue.message).toContain('".5000" has no digit before its decimal point');
    });

    it.each(["  1", "998", " 99"])("refuses mmm %j, saying the reader accepts only 0 or 999 there", (mmm) => {
      expectRefusal(refusedWith(mol([counts(2, 1, { mmm }), atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), "M  END"])),
        "clipboard.field_invalid", 4, "mmm", countsInvalid("mmm", mmm.trim(), MMM_REASON));
    });

    it("reads mmm 0 and 999", () => {
      for (const mmm of ["  0", "999"]) {
        expect(graphOf(mol([counts(2, 1, { mmm }), atom(0, 0, "C"), atom(1.5, 0, "O"), bond(1, 2), "M  END"])).atoms).toHaveLength(2);
      }
    });
  });

  describe("6: a line of only non-space whitespace is refused as misaligned, naming it", () => {
    const misaligned = (line: number, column: number, name: string) =>
      `V2000 line ${line} is not in the fixed-column layout at column ${column}: the line holds only whitespace, and ${name} there is ` +
      "not a plain space, so it is no blank line; ChemDraft 1.2.5 reads only that layout.";
    const WHITESPACE: [string, string, number, string][] = [
      ["a tab", "\t", 1, "a tab (U+0009)"],
      ["a nonbreaking space", "\u00a0", 1, "a nonbreaking space (U+00A0)"],
      ["U+2028", "\u2028", 1, "U+2028"],
      ["a byte-order mark after two spaces", "  \ufeff", 3, "a byte-order mark (U+FEFF)"],
      ["an em space after a tab", "\t\u2003", 1, "a tab (U+0009)"]
    ];

    it.each(WHITESPACE)("refuses %s in the counts line's place, naming line 4", (_name, text, column, name) => {
      expectRefusal(refusedWith(mol([text, atom(0, 0, "C"), "M  END"])), "clipboard.v2000_not_fixed_columns", 4, `column ${column}`,
        misaligned(4, column, name));
    });

    it.each(WHITESPACE)("refuses %s in an atom row's place, naming line 6", (_name, text, column, name) => {
      const issue = refusedWith(methanolRows([atom(0, 0, "C"), text, bond(1, 2)]));
      expectRefusal(issue, "clipboard.v2000_not_fixed_columns", 6, `column ${column}`, misaligned(6, column, name));
      expect(issue.atom).toBe(2);
    });

    it.each(WHITESPACE)("refuses %s in a bond row's place, naming line 7", (_name, text, column, name) => {
      const issue = refusedWith(methanolRows([atom(0, 0, "C"), atom(1.5, 0, "O"), text]));
      expectRefusal(issue, "clipboard.v2000_not_fixed_columns", 7, `column ${column}`, misaligned(7, column, name));
      expect(issue.bond).toBe(1);
    });

    it.each(WHITESPACE)("refuses %s between the rows and M  END, naming line 8", (_name, text, column, name) => {
      expectRefusal(refusedWith(mol([...METHANOL_ROWS.slice(0, -1), text, "M  END"])), "clipboard.v2000_not_fixed_columns", 8,
        `column ${column}`, misaligned(8, column, name));
      expectRefusal(refusedWith(mol([...METHANOL_ROWS.slice(0, -1), "", "   ", text, "M  END"])), "clipboard.v2000_not_fixed_columns", 10,
        `column ${column}`);
    });

    it("keeps plain-space lines blank and header lines 1-3 free text", () => {
      expect(graphOf(mol([...METHANOL_ROWS.slice(0, -1), "   ", "M  END"])).atoms).toHaveLength(2);
      for (const text of ["\t", "\u00a0", "\u2028", "\ufeff"]) {
        for (const line of [0, 1, 2]) {
          const header = [...HEADER];
          header[line] = text;
          expect(graphOf([...header, ...METHANOL_ROWS].join("\n")).atoms).toHaveLength(2);
        }
      }
    });
  });

  describe("7: M  END is written from column 1, followed only by spaces", () => {
    it.each([
      [" M  END", "a space (U+0020)", 1],
      ["   M  END", "a space (U+0020)", 1],
      ["\tM  END", "a tab (U+0009)", 1],
      ["\u00a0M  END", "a nonbreaking space (U+00A0)", 1],
      ["M  END\t", "a tab (U+0009)", 7],
      ["M  END  \u00a0", "a nonbreaking space (U+00A0)", 9],
      ["M  END\u2028", "U+2028", 7]
    ])("refuses %j, naming line 8", (terminator, name, column) => {
      const issue = refusedWith(mol([...METHANOL_ROWS.slice(0, -1), terminator]));
      expectRefusal(issue, "clipboard.v2000_end_invalid", 8, undefined,
        `MOL paste refused: line 8 ("${terminator.replace(/\s+$/, "")}") is not the M  END terminator: it has ${name} at column ${column}, ` +
        'but it must be written "M  END" from column 1, followed by nothing but spaces; the connection table is not read past it.');
    });

    it("reads M  END followed by trailing spaces", () => {
      expect(graphOf(mol([...METHANOL_ROWS.slice(0, -1), "M  END   "])).atoms).toHaveLength(2);
    });
  });

  describe("8: what follows M  END on the V2000 path (behaviour unchanged)", () => {
    it("refuses non-blank text after M  END as an unknown record, naming its line", () => {
      expectRefusal(refusedWith(mol([...METHANOL_ROWS, "", "trailing text"])), "clipboard.record_unknown", 10, undefined,
        'MOL paste refused: line 10 ("trailing text") is not a listed MOL record; the paste was refused rather than dropping it.');
      expectRefusal(refusedWith(mol([...METHANOL_ROWS, atom(0, 0, "N")])), "clipboard.record_unknown", 9, undefined);
    });

    it("refuses SD data after M  END as SD records the reader cannot read yet", () => {
      expect(refusedWith(mol([...METHANOL_ROWS, "> <NAME>", "methanol"])).code).toBe("clipboard.outside_reader_incomplete");
    });

    it("reads blank and whitespace-only lines after M  END", () => {
      expect(graphOf(mol([...METHANOL_ROWS, "", "   ", "\t"])).atoms).toHaveLength(2);
    });
  });

  it("9: refuses a row with a 200,000-space run quickly, with a bounded message", () => {
    const row = `${atom(0, 0, "C")}${" ".repeat(200_000)}x`;
    const started = performance.now();
    const issue = refusedWith(methanolRows([row, atom(1.5, 0, "O"), bond(1, 2)]));
    expect(performance.now() - started).toBeLessThan(500);
    expectRefusal(issue, "clipboard.record_unknown", 5, "after column 69");
    expect(issue.message).toContain("starting at column 200070");
    expect(issue.message.length).toBeLessThan(400);
  });

  describe("10: a molfile that lost a header line", () => {
    const missing = (counts: string) =>
      `MOL paste refused: line 3 ("${counts}") is a V2000 counts line one line early: a header line appears to be missing ` +
      "(a molfile has three header lines before its counts line, the title line often blank), so line 4 holds no counts line.";

    it("refuses methanol without its blank title line, naming line 3", () => {
      expectRefusal(refusedWith(["  ChemDraft         2D", "", ...METHANOL_ROWS].join("\n")), "clipboard.v2000_header_line_missing", 3,
        undefined, missing(counts(2, 1)));
      expectRefusal(refusedWith(["title", "  ChemDraft         2D", ...METHANOL_ROWS].join("\n")), "clipboard.v2000_header_line_missing", 3, undefined);
    });

    it("keeps the counts-line refusal when line 3 is no standard tagged counts line", () => {
      // Line 3 is untagged, so the atom row on line 4 is refused as the counts line it stands in for.
      expectNotFixed(refusedWith(["  ChemDraft", "  2  1", ...METHANOL_ROWS.slice(1)].join("\n")), 4, "counts aaa");
      // The counts line on line 2, two lines early, is not looked for: line 4 is refused by the counts columns.
      expectNotFixed(refusedWith(["  ChemDraft", counts(2, 1), "", ...METHANOL_ROWS.slice(1)].join("\n")), 4, "counts aaa");
    });
  });

  describe("11: message wording", () => {
    it("writes '1 atom and 1 bond' in the undeclared-record refusal", () => {
      const issue = refusedWith(mol([counts(1, 1), atom(0, 0, "C"), "  1  1  1", atom(1.5, 0, "O"), "M  END"]));
      expect(issue.code).toBe("clipboard.v2000_undeclared_atom");
      expect(issue.message).toContain("declares 1 atom and 1 bond, but");
    });

    it("places text past the last column at its first column, never 'at after column N'", () => {
      const issue = refusedWith(methanolRows([atom(0, 0, "C"), atom(1.5, 0, "O"), `${bond(1, 2)}  \t`]));
      expectRefusal(issue, "clipboard.v2000_not_fixed_columns", 7, "after column 21",
        "V2000 line 7 is not in the fixed-column layout at column 24, past the last column (21); ChemDraft 1.2.5 reads only that layout.");
      expect(issue.message).not.toContain("at after");
    });
  });

  describe("12: a mass difference outside -3..+4 is refused, never applied", () => {
    it.each([5, -4, 9, -9, 10])("refuses mass difference %d, naming line 5 and the field", (mass) => {
      const row = atom(0, 0, "C").slice(0, 34) + String(mass).padStart(2) + atom(0, 0, "C").slice(36);
      expectRefusal(refusedWith(methanolRows([row, atom(1.5, 0, "O"), bond(1, 2)])), "clipboard.v2000_mass_difference_invalid", 5,
        "mass difference",
        `MOL paste refused: V2000 atom 1 (C) on line 5 has mass difference ${mass} in field "mass difference" (columns 35-36); ` +
        "the V2000 field allows -3 to +4.");
    });

    it.each([[-3, 9], [4, 16]])("reads mass difference %d on carbon as isotope %d", (mass, isotope) => {
      expect(graphOf(methanolRows([atom(0, 0, "C", { mass }), atom(1.5, 0, "O"), bond(1, 2)])).atoms[0]).toMatchObject({ isotope });
    });
  });
});

// ---------------------------------------------------------------------------------------------
// The two V2000 shapes ChemDraft 1.2.4 pasted with the right chemistry, which the master decided
// the strict reader reads the same way, and their near misses, which it still refuses.

describe("ChemDraft 1.2.4 shapes", () => {
  const OXYGEN = atom(1.5, 0, "O", { z: 2 });
  /** apps/desktop/src/molPaste3d.test.ts blankDepthMappedRow: columns 21-30 blank, map 7 in columns 61-63. */
  const BLANK_DEPTH_MAPPED = OXYGEN.slice(0, 20) + " ".repeat(10) + OXYGEN.slice(30, 60) + "  7" + OXYGEN.slice(63);
  const blankDepth = (row: string) => mol([counts(2, 1), atom(0, 0, "C", { z: 2 }), row, bond(1, 2), "M  END"]);
  /** The flat rule of the app: depth only when the stated z values spread. */
  const spread = (atoms: readonly { z?: number }[]) => {
    const zs = atoms.flatMap((entry) => (entry.z === undefined ? [] : [entry.z]));
    return zs.length > 0 && Math.max(...zs) - Math.min(...zs) > 0.0001;
  };

  it("(i) reads a z field that is entirely blank as 0: C and O, map 7 on O", () => {
    const rec = record(readOutsideMolText(blankDepth(BLANK_DEPTH_MAPPED), { hasDepth: spread }));
    expect(rec.graph.atoms).toEqual([
      { id: "atom_001", element: "C", x: 0, y: 0, formalCharge: 0 },
      { id: "atom_002", element: "O", x: 1.5, y: 0, formalCharge: 0 }
    ]);
    expect(rec.graph.bonds).toEqual([{ id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" }]);
    expect(rec.graph.warnings).toEqual([]);
    expect(rec.atomMaps).toEqual([7]);
    expect(rec.frame).toMatchObject({ maps: true, z: [2, undefined] });
    expect(rec.depth).toBe(false);
  });

  it("(i) refuses the blank z under depth, naming the atom and its z field", () => {
    const issue = refusedWith(blankDepth(BLANK_DEPTH_MAPPED), true);
    expect(issue).toMatchObject({ code: "clipboard.atom_depth_invalid", message: "3D MOL paste refused: atom 2 has blank depth.", line: 6, atom: 2 });
    expect(issueField(issue)).toBe("z");
  });

  it.each([
    ["a partly blank z", OXYGEN.slice(0, 20) + "    2     " + OXYGEN.slice(30), "atom z"],
    ["a z of two decimals", OXYGEN.slice(0, 20) + "      2.00" + OXYGEN.slice(30), "atom z"],
    ["a blank z with a shifted symbol", OXYGEN.slice(0, 20) + " ".repeat(11) + " O" + OXYGEN.slice(33), "atom symbol"]
  ])("(i) still refuses %s, naming the row", (_name, row, where) => {
    expectNotFixed(refusedWith(blankDepth(row)), 6, where);
  });

  it("(i) still refuses a row that ends inside the blank z", () => {
    const issue = refusedWith(blankDepth("    1.5000    0.0000     "));
    expect(issue).toMatchObject({ code: "clipboard.atom_coordinate_invalid", message: "V2000 atom 2 has invalid coordinates.", line: 6 });
    expect(issueField(issue)).toBe("z");
  });

  /** apps/desktop/src/molPaste3d.test.ts: x, y and z, a tab in column 31, O, charge code 3, map 7. */
  const TABBED = "    0.0000".repeat(3) + "\tO    " + "  3  0" + " ".repeat(18) + "  7  0  0";

  it("(ii) reads the headerless '1 0 V2000' record with a tab in column 31: O, charge +1 (code 3), no isotope, map 7", () => {
    const rec = record(read(["1 0 V2000", TABBED, "M  END"].join("\n")));
    expect(rec.graph.atoms).toEqual([{ id: "atom_001", element: "O", x: 0, y: 0, formalCharge: 1 }]);
    expect(rec.graph.atoms[0]).not.toHaveProperty("isotope");
    expect(rec.graph.warnings).toEqual([]);
    expect(rec.atomMaps).toEqual([7]);
    expect(rec.frame).toMatchObject({ header: false, maps: true, z: [0] });
    expect(locateOutsideV2000Counts(["1 0 V2000", TABBED, "M  END"])).toMatchObject({ index: 0, atoms: 1, bonds: 0, header: false, release124: true });
  });

  it("(ii) reads every declared row of that shape, and the bond rows in their columns", () => {
    const second = "    1.5000" + TABBED.slice(10).replace("\tO", "\tC").replace("  3  0", "  0  0").replace("  7  0  0", "  0  0  0");
    const rec = record(read(["2 1 V2000", TABBED, second, bond(1, 2), "M  END"].join("\n")));
    expect(rec.graph.atoms.map((entry) => [entry.element, entry.x, entry.formalCharge])).toEqual([["O", 0, 1], ["C", 1.5, 0]]);
    expect(rec.graph.bonds).toEqual([{ id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" }]);
    expect(rec.atomMaps).toEqual([7]);
  });

  it.each([
    ["a tab elsewhere in the row (the charge field)", "    0.0000".repeat(3) + " O    " + "\t 3  0" + " ".repeat(18) + "  7  0  0"],
    ["two tabs", "    0.0000".repeat(3) + "\tO    " + "\t 3  0" + " ".repeat(18) + "  7  0  0"],
    ["a tab after the element", "    0.0000".repeat(3) + " O\t   " + "  3  0" + " ".repeat(18) + "  7  0  0"],
    ["a tab in column 31 and after the element", "    0.0000".repeat(3) + "\tO\t   " + "  3  0" + " ".repeat(18) + "  7  0  0"]
  ])("(ii) still refuses %s under '1 0 V2000', naming line 1", (_name, row) => {
    expectNotFixed(refusedWith(["1 0 V2000", row, "M  END"].join("\n")), 1, "counts aaa");
  });

  it("(ii) still refuses the counts line spaced otherwise, a second row of another shape, and the tab under a standard counts line", () => {
    expectNotFixed(refusedWith(["1  0 V2000", TABBED, "M  END"].join("\n")), 1, "counts aaa");
    expectNotFixed(refusedWith(["1 0 0 V2000", TABBED, "M  END"].join("\n")), 1, "counts aaa");
    // Four lines: the counts line's place is line 4, the terminator, so there is none.
    expect(refusedWith(["2 0 V2000", TABBED, atom(1.5, 0, "C"), "M  END"].join("\n"))).toMatchObject({
      code: "clipboard.v2000_counts_missing", message: "V2000 molfile is missing its atom/bond counts line."
    });
    const standard = refusedWith(["  1  0  0  0  0  0  0  0  0  0999 V2000", TABBED, "M  END"].join("\n"));
    expectNotFixed(standard, 2, "atom column 31");
  });

  it("(ii) reads a header whose title is '1 0 V2000' over such a row from its standard counts line at line 4", () => {
    const standardCounts = "  1  0  0  0  0  0  0  0  0  0999 V2000";
    const carbon = atom(0, 0, "C");
    const lines = ["1 0 V2000", TABBED, "", standardCounts, carbon, "M  END"];
    const rec = record(read(lines.join("\n")));
    expect(rec.graph.atoms).toEqual([{ id: "atom_001", element: "C", x: 0, y: 0, formalCharge: 0 }]);
    expect(rec.graph.bonds).toEqual([]);
    expect(rec.graph.warnings).toEqual([]);
    expect(rec.atomMaps).toEqual([]);
    expect(rec.frame).toMatchObject({ header: true, z: [0] });
    expect(rec.ctab).toEqual({ begin: 3, end: 5, records: [{ line: 5, text: carbon }] });
    const located = locateOutsideV2000Counts(lines);
    expect(located).toMatchObject({ index: 3, atoms: 1, bonds: 0, header: true });
    expect(located).not.toHaveProperty("release124");
    // Line 4 a bond row (it passes the counts columns) whose declared bond rows do not follow: the 1.2.4 reading stands.
    expect(locateOutsideV2000Counts(["1 0 V2000", TABBED, "", bond(1, 2), carbon, "M  END"])).toMatchObject({ index: 0, release124: true });
  });

  it("(ii) reads a header whose title is '1 0 V2000' over such a row from an untagged counts line at line 4", () => {
    const untagged = "  1  0  0  0  0  0  0  0  0  0999";
    const carbon = atom(0, 0, "C");
    const lines = ["1 0 V2000", TABBED, "", untagged, carbon, "M  END"];
    const rec = record(read(lines.join("\n")));
    expect(rec.graph.atoms).toEqual([{ id: "atom_001", element: "C", x: 0, y: 0, formalCharge: 0 }]);
    expect(rec.graph.warnings).toEqual([]);
    expect(rec.atomMaps).toEqual([]);
    expect(rec.frame).toMatchObject({ header: true });
    expect(rec.ctab).toEqual({ begin: 3, end: 5, records: [{ line: 5, text: carbon }] });
    const located = locateOutsideV2000Counts(lines);
    expect(located).toMatchObject({ index: 3, atoms: 1, bonds: 0, header: true });
    expect(located).not.toHaveProperty("release124");
    expect(readMolfileCtab(lines.join("\n"))).toMatchObject({ format: "molfile-v2000", begin: 3, end: 5 });
  });

  it("(ii) reads a header whose title is '1 0 V2000' over such a row from a V3000 header at line 4", () => {
    const lines = ["1 0 V2000", TABBED, "", "  0  0  0     0  0            999 V3000", "M  V30 BEGIN CTAB", "M  V30 COUNTS 1 0 0 0 0",
      "M  V30 BEGIN ATOM", "M  V30 1 N 1.5 0 0 0", "M  V30 END ATOM", "M  V30 END CTAB", "M  END"];
    const text = lines.join("\n");
    const rec = record(read(text));
    expect(rec.format).toBe("molfile-v3000");
    expect(rec.graph.atoms).toEqual([{ id: "atom_001", element: "N", x: 1.5, y: 0, formalCharge: 0 }]);
    expect(rec.atomMaps).toEqual([]);
    expect(locateOutsideV2000Counts(lines)).toBeUndefined();
    expect(readMolfileCtab(text)).toMatchObject({ format: "molfile-v3000", begin: 4, end: 10 });
  });

  it("(ii) still reads a headerless record whose line 4 is one of its tabbed atom rows, or a bond row over another bond row", () => {
    const second = "    1.5000" + TABBED.slice(10).replace("\tO", "\tC").replace("  3  0", "  0  0").replace("  7  0  0", "  0  0  0");
    const third = "    3.0000" + TABBED.slice(10).replace("\tO", "\tC").replace("  3  0", "  0  0").replace("  7  0  0", "  0  0  0");
    const lines = ["3 2 V2000", TABBED, second, third, bond(1, 2), bond(2, 3), "M  END"];
    expect(locateOutsideV2000Counts(lines)).toMatchObject({ index: 0, atoms: 3, bonds: 2, release124: true });
    const two = ["2 2 V2000", TABBED, second, bond(1, 2), bond(2, 1, 2), "M  END"];
    expect(locateOutsideV2000Counts(two)).toMatchObject({ index: 0, atoms: 2, bonds: 2, release124: true });
  });
});

// ---------------------------------------------------------------------------------------------
// Framing parity: every refusal fixture above (each text through `read`) whose refusal is a
// framing refusal is refused by readMolfileCtab and assertMolfilePasteCounts with the same code,
// line and message; and they refuse nothing the full reader reads.

/** The table framing's refusals: the counts line or BEGIN CTAB, the declared spans, the V3000 structure, second tables, the terminator. */
const FRAMING_CODES: ReadonlySet<string> = new Set([
  "clipboard.second_ctab",
  "clipboard.multiple_ctabs",
  "clipboard.v2000_end_invalid",
  "clipboard.v2000_counts_missing",
  "clipboard.v2000_counts_unreadable",
  "clipboard.v2000_header_line_missing",
  "clipboard.v2000_counts_zero_with_atoms",
  "clipboard.v2000_blank_declared_row",
  "clipboard.v2000_bond_in_atom_span",
  "clipboard.v2000_undeclared_atom",
  "clipboard.v2000_undeclared_bond",
  "clipboard.v2000_stext_coordinates_invalid",
  "clipboard.v3000_indented_record",
  "clipboard.v3000_continuation",
  "clipboard.v3000_record_before_ctab",
  "clipboard.v3000_counts_line_invalid",
  "clipboard.v3000_end_atom_missing",
  "clipboard.v3000_end_bond_missing",
  "clipboard.v3000_end_ctab_missing",
  "clipboard.v3000_end_block_missing"
]);

/** A framing refusal by its code; a V2000 record_unknown is no framing refusal (the helpers hand such lines on). */
const isFramingRefusal = (_text: string, issue: ReaderIssue) => FRAMING_CODES.has(issue.code);

const MIN_FRAMING_FIXTURES = 30;

type FramingFixture = { name: string; code: string; line: number; lines: readonly string[] };

/**
 * The framing refusal fixtures of this file, built before any test runs: the refusal the full
 * reader gives each (code and 1-based line), which readMolfileCtab and assertMolfilePasteCounts
 * must give too. The cases above read the same texts; the parity check below runs on this list
 * alone (with `-t`) as well as with every text they read.
 */
const FRAMING_FIXTURES: readonly FramingFixture[] = [
  { name: "refuses a missing counts line with the release text", code: "clipboard.v2000_counts_missing", line: 4, lines: [
    "title",
    "",
    "",
    "M  END",
    ""
  ] },
  { name: "refuses a tagged counts line with no readable counts", code: "clipboard.v2000_counts_unreadable", line: 4, lines: [
    ...HEADER,
    "  x  y  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "M  END"
  ] },
  { name: "refuses zero atoms followed by atom records, keeping leading whitespace in the quote", code: "clipboard.v2000_counts_zero_with_atoms", line: 4, lines: [
    ...HEADER,
    "  0  0  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "M  END"
  ] },
  { name: "refuses zero atoms followed by atom records, keeping leading whitespace in the quote (2)", code: "clipboard.v2000_counts_zero_with_atoms", line: 1, lines: [
    "  0  0  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "M  END"
  ] },
  { name: "refuses an undeclared atom and an undeclared bond after the declared rows", code: "clipboard.v2000_undeclared_atom", line: 6, lines: [
    ...HEADER,
    "  1  0  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "M  END"
  ] },
  { name: "refuses an undeclared atom and an undeclared bond after the declared rows (2)", code: "clipboard.v2000_undeclared_bond", line: 7, lines: [
    ...HEADER,
    "  2  0  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "M  END"
  ] },
  { name: "refuses a blank line in the declared atom span before any undeclared check", code: "clipboard.v2000_blank_declared_row", line: 6, lines: [
    ...HEADER,
    "  2  0  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "M  END"
  ] },
  { name: "refuses a blank line in the declared atom span before any undeclared check (2)", code: "clipboard.v2000_blank_declared_row", line: 5, lines: [
    ...HEADER,
    "  1  0  0  0  0  0  0  0  0  0999 V2000",
    "",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "M  END"
  ] },
  { name: "refuses an undeclared O row after a blank line under the standard tagged headerless counts, naming line 4", code: "clipboard.v2000_undeclared_atom", line: 4, lines: [
    "  1  0  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "M  END"
  ] },
  { name: "refuses at a single-space M END followed by a V2000 table", code: "clipboard.v2000_end_invalid", line: 8, lines: [
    ...HEADER,
    "  2  1  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "M END",
    "second",
    "  ChemDraft",
    "",
    "  2  1  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "M  END"
  ] },
  { name: "refuses at a single-space M END followed by a V3000 table", code: "clipboard.v2000_end_invalid", line: 8, lines: [
    ...HEADER,
    "  2  1  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "M END",
    "second",
    "  ChemDraft",
    "",
    "  0  0  0     0  0            999 V3000",
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 1 0 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 Cl 0 0 0 0",
    "M  V30 END ATOM",
    "M  V30 END CTAB",
    "M  END"
  ] },
  { name: "refuses a second V2000 table before the first one's M  END", code: "clipboard.second_ctab", line: 8, lines: [
    ...HEADER,
    "  2  1  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "  2  1  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "M  END"
  ] },
  { name: "refuses a V3000 header and table merged before one M  END", code: "clipboard.multiple_ctabs", line: 11, lines: [
    ...HEADER,
    "  2  1  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "second",
    "  ChemDraft",
    "",
    "  0  0  0     0  0            999 V3000",
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 1 0 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 Cl 0 0 0 0",
    "M  V30 END ATOM",
    "M  V30 END CTAB",
    "M  END"
  ] },
  { name: "refuses an indented M  V30 line, SD data and a zero-atom table", code: "clipboard.v3000_indented_record", line: 8, lines: [
    ...HEADER,
    "  2  1  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "  M  V30 COUNTS 1 0 0 0 0",
    "M  END"
  ] },
  { name: "refuses a blank line inside the declared bond span, naming it, as in the atom span", code: "clipboard.v2000_blank_declared_row", line: 9, lines: [
    ...HEADER,
    "  3  2  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "    3.0000    0.0000    0.0000 N   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "",
    "  2  3  1  0  0  0  0",
    "M  END"
  ] },
  { name: "refuses an undeclared fixed bond row that ends in V2000", code: "clipboard.v2000_undeclared_bond", line: 7, lines: [
    ...HEADER,
    "  2  0  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1 V2000",
    "M  END"
  ] },
  { name: "refuses the blank line in the declared bond span before a loose row after it, naming the blank line", code: "clipboard.v2000_blank_declared_row", line: 9, lines: [
    ...HEADER,
    "  3  3  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "    3.0000    0.0000    0.0000 N   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "",
    "1 3 1 bad",
    "M  END"
  ] },
  { name: "takes line 1 only when it is a standard tagged counts line, else line 4, never another line", code: "clipboard.v2000_counts_missing", line: 4, lines: [
    "",
    "title",
    "  ChemDraft         2D",
    "",
    "  2  1  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "M  END"
  ] },
  { name: "refuses an M  END on line 4 as a missing counts line, naming line 4", code: "clipboard.v2000_counts_missing", line: 4, lines: [
    "title",
    "  ChemDraft",
    "",
    "M  END"
  ] },
  { name: "refuses it under zero counts as atoms under zero counts", code: "clipboard.v2000_counts_zero_with_atoms", line: 4, lines: [
    ...HEADER,
    "  0  0  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C",
    "M  END"
  ] },
  { name: "refuses it after the declared rows as an undeclared atom, naming line 6", code: "clipboard.v2000_undeclared_atom", line: 6, lines: [
    ...HEADER,
    "  1  0  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O",
    "M  END"
  ] },
  { name: "refuses a second table starting with it as a second connection table, naming line 6", code: "clipboard.second_ctab", line: 6, lines: [
    ...HEADER,
    "  1  0  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  0  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 Cl",
    "M  END"
  ] },
  { name: "refuses the methanol bond on line 7 replaced by a blank line, naming line 7", code: "clipboard.v2000_blank_declared_row", line: 7, lines: [
    ...HEADER,
    "  2  1  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "",
    "M  END"
  ] },
  { name: "refuses a malformed terminator after M  CHG naming it", code: "clipboard.v2000_end_invalid", line: 9, lines: [
    ...HEADER,
    "  2  1  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "M  CHG  1   1   1",
    "M END"
  ] },
  { name: "names line 7, where atom 3 is declared, never the counts line", code: "clipboard.v2000_bond_in_atom_span", line: 7, lines: [
    ...HEADER,
    "  3  1  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "M  END"
  ] },
  { name: "names line 7, never the valid bond row after it as undeclared", code: "clipboard.v2000_bond_in_atom_span", line: 7, lines: [
    ...HEADER,
    "  3  0  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "  2  3  1  0  0  0  0",
    "M  END"
  ] },
  { name: "names the first bond row when the atom rows stop two atoms early", code: "clipboard.v2000_bond_in_atom_span", line: 6, lines: [
    ...HEADER,
    "  3  1  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "  1  3  1  0  0  0  0",
    "M  END"
  ] },
  { name: "refuses \" M  END\", naming line 8", code: "clipboard.v2000_end_invalid", line: 8, lines: [
    ...HEADER,
    "  2  1  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    " M  END"
  ] },
  { name: "refuses \"   M  END\", naming line 8", code: "clipboard.v2000_end_invalid", line: 8, lines: [
    ...HEADER,
    "  2  1  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "   M  END"
  ] },
  { name: "refuses \"\\tM  END\", naming line 8", code: "clipboard.v2000_end_invalid", line: 8, lines: [
    ...HEADER,
    "  2  1  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "\tM  END"
  ] },
  { name: "refuses \"\u00a0M  END\", naming line 8", code: "clipboard.v2000_end_invalid", line: 8, lines: [
    ...HEADER,
    "  2  1  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "\u00a0M  END"
  ] },
  { name: "refuses \"M  END\\t\", naming line 8", code: "clipboard.v2000_end_invalid", line: 8, lines: [
    ...HEADER,
    "  2  1  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "M  END\t"
  ] },
  { name: "refuses \"M  END  \u00a0\", naming line 8", code: "clipboard.v2000_end_invalid", line: 8, lines: [
    ...HEADER,
    "  2  1  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "M  END  \u00a0"
  ] },
  { name: "refuses \"M  END\u2028\", naming line 8", code: "clipboard.v2000_end_invalid", line: 8, lines: [
    ...HEADER,
    "  2  1  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "M  END\u2028"
  ] },
  { name: "refuses methanol without its blank title line, naming line 3", code: "clipboard.v2000_header_line_missing", line: 3, lines: [
    "  ChemDraft         2D",
    "",
    "  2  1  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "M  END"
  ] },
  { name: "refuses methanol without its blank title line, naming line 3 (2)", code: "clipboard.v2000_header_line_missing", line: 3, lines: [
    "title",
    "  ChemDraft         2D",
    "  2  1  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "M  END"
  ] },
  { name: "writes '1 atom and 1 bond' in the undeclared-record refusal", code: "clipboard.v2000_undeclared_atom", line: 7, lines: [
    ...HEADER,
    "  1  1  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  1  1",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "M  END"
  ] },
  { name: "(ii) still refuses the counts line spaced otherwise, a second row of another shape, and the tab under a standard counts line", code: "clipboard.v2000_counts_missing", line: 4, lines: [
    "2 0 V2000",
    "    0.0000    0.0000    0.0000\tO      3  0                    7  0  0",
    "    1.5000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "M  END"
  ] },
  // An alias record whose text line says M  END, with no real terminator after it.
  { name: "refuses an A record whose text line is the only M  END, naming the A record", code: "clipboard.record_unknown", line: 6, lines: [
    ...HEADER, counts(1, 0), atom(0, 0, "C"), "A    1", "M  END"
  ] },
  { name: "refuses a G record whose text line is the only M  END, naming the G record", code: "clipboard.record_unknown", line: 6, lines: [
    ...HEADER, counts(1, 0), atom(0, 0, "C"), "G    1  1", "M  END"
  ] },
  // A second tagged table after a valid property record.
  { name: "refuses a second V2000 table after an M  CHG record, naming its counts line", code: "clipboard.multiple_ctabs", line: 7, lines: [
    ...HEADER, counts(1, 0), atom(0, 0, "C"), "M  CHG  1   1   1", counts(1, 0), atom(0, 0, "O"), "M  END"
  ] },
  { name: "refuses a V3000 header after an alias record and its text, naming it", code: "clipboard.multiple_ctabs", line: 8, lines: [
    ...HEADER, counts(1, 0), atom(0, 0, "C"), "A    1", "Me", "  0  0  0     0  0            999 V3000", "M  END"
  ] }
];

describe("framing refusal fixtures", () => {
  it.each(FRAMING_FIXTURES)("$name: the full reader and both helpers refuse with $code on line $line", ({ code, line, lines }) => {
    const text = lines.join("\n");
    const full = refusal(readOutsideMolText(text));
    expect([full.code, full.line]).toEqual([code, line]);
    for (const run of [() => readMolfileCtab(text), () => assertMolfilePasteCounts(text, { atoms: [], bonds: [] })]) {
      const issue = helperIssue(run);
      expect(issue && [issue.code, issue.line, issue.message]).toEqual([full.code, full.line, full.message]);
    }
  });
});

function helperIssue(run: () => unknown): ReaderIssue | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    if (error instanceof OutsideReaderError) return error.issue;
    throw error;
  }
}

describe("framing parity with readMolfileCtab and assertMolfilePasteCounts", () => {
  it("refuses every framing refusal fixture of this file as the full reader does, and nothing it reads", () => {
    const facts = (issue: ReaderIssue | undefined) => issue && [issue.code, issue.line, issue.message];
    let framing = 0;
    for (const text of new Set([...FRAMING_FIXTURES.map((fixture) => fixture.lines.join("\n")), ...READ_TEXTS])) {
      const full = readOutsideMolText(text);
      const ctab = helperIssue(() => readMolfileCtab(text));
      const counts = helperIssue(() => assertMolfilePasteCounts(text, { atoms: [], bonds: [] }));
      if (full.kind !== "refusal") {
        expect(ctab, text).toBeUndefined();
        continue;
      }
      if (isFramingRefusal(text, full.issue)) {
        framing += 1;
        expect(facts(ctab), text).toEqual(facts(full.issue));
        expect(facts(counts), text).toEqual(facts(full.issue));
      } else if (ctab) {
        // The helpers refuse only by the full reader's framing: the same refusal, or a second table
        // the full reader names only after a malformed row of the first table (an earlier line).
        if (ctab.code === "clipboard.second_ctab" && full.issue.code !== ctab.code) {
          expect(full.issue.line ?? Infinity, text).toBeLessThan(ctab.line ?? 0);
        } else {
          expect(facts(ctab), text).toEqual(facts(full.issue));
        }
      }
    }
    expect(framing).toBeGreaterThanOrEqual(MIN_FRAMING_FIXTURES);
  });
});
