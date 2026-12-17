import { describe, expect, it } from "vitest";
import type { ParsedMolfileGraph } from "../index";
import { assertMolfilePasteCounts, detectOutsideMolfileFormat, readMolfileCtab } from "./api";
import { OutsideReaderError } from "./issues";
import { readOutsideMolText } from "./read";
import type { OutsideMolRecord, OutsideReadResult, ReaderIssue } from "./result";
import { readV3000Table, type V3000BlockReader } from "./v3000Table";

// Hand-written V3000 fixtures. Line numbers in texts are 1-based in the record.

const P = "MOL paste refused: ";
const HEAD = ["t", "  ChemDraft", "", "  0  0  0     0  0            999 V3000"];

/** A table with `counts` (default: the rows' counts and the chiral flag), every row prefixed `M  V30 `. */
function T(atoms: readonly string[], bonds: readonly string[] = [], chiral = 0, counts?: string): string {
  return [
    ...HEAD,
    "M  V30 BEGIN CTAB",
    `M  V30 COUNTS ${counts ?? `${atoms.length} ${bonds.length} 0 0 ${chiral}`}`,
    "M  V30 BEGIN ATOM",
    ...atoms.map((row) => `M  V30 ${row}`),
    "M  V30 END ATOM",
    ...(bonds.length > 0 ? ["M  V30 BEGIN BOND", ...bonds.map((row) => `M  V30 ${row}`), "M  V30 END BOND"] : []),
    "M  V30 END CTAB",
    "M  END"
  ].join("\n");
}

const C = "1 C 0 0 0 0";
const O = "2 O 1.5 0 0 0";
const CO_BOND = "1 1 1 2";
/** The C-O table with atom 2's row replaced. */
const withO = (row: string, bonds: readonly string[] = [CO_BOND], chiral = 0) => T([C, row], bonds, chiral);
/** The C-O table with its bond row replaced. */
const withBond = (row: string, chiral = 0) => T([C, O], [row], chiral);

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
const read = (text: string) => {
  READ_TEXTS.push(text);
  return readOutsideMolText(text);
};
const refused = (text: string) => refusal(read(text));
const graphOf = (text: string): ParsedMolfileGraph => record(read(text)).graph;
const codes = (graph: ParsedMolfileGraph) => graph.warnings.map((warning) => warning.code);

function expectRefusal(text: string, code: string, message?: string): ReaderIssue {
  const issue = refused(text);
  expect(issue.code).toBe(code);
  if (message !== undefined) expect(issue.message).toBe(message);
  return issue;
}

describe("V3000 table: the plain C-O table", () => {
  it("reads atoms, charges, isotopes, radicals, hydrogen counts, the bond, counts and frame", () => {
    const rec = record(read(T([C, O], [CO_BOND])));
    expect(rec.format).toBe("molfile-v3000");
    expect(rec.graph.atoms).toEqual([
      { id: "atom_001", element: "C", x: 0, y: 0, formalCharge: 0 },
      { id: "atom_002", element: "O", x: 1.5, y: 0, formalCharge: 0 }
    ]);
    expect(rec.graph.bonds).toEqual([{ id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" }]);
    expect(rec.graph.warnings).toEqual([]);
    expect(rec.atomMaps).toEqual([]);
    expect(rec.metadata).toEqual({ rGroups: [], aliases: [] });
    expect(rec.frame).toMatchObject({ header: true, maps: false, queries: false, unknownOrder: false, multicenter: false, z: [0, 0] });
    expect(rec.depth).toBe(false);
    expect(rec.depthGraph).toBeUndefined();
    expect(rec.ctab.begin).toBe(4);
    expect(rec.ctab.end).toBe(14);
    expect(rec.ctab.records[0]).toEqual({ line: 6, text: "COUNTS 2 1 0 0 0" });
  });

  it("reads depth only through hasDepth: z stays out of the flat graph", () => {
    const text = withO("2 O 1.5 0 0.75 0");
    expect(graphOf(text).atoms[1]).not.toHaveProperty("z");
    expect(record(read(text)).frame.z).toEqual([0, 0.75]);
    const deep = record(readOutsideMolText(text, { hasDepth: (atoms) => atoms.some((atom) => (atom.z ?? 0) !== 0) }));
    expect(deep.depth).toBe(true);
    expect(deep.depthGraph?.atoms.map((atom) => atom.z)).toEqual([0, 0.75]);
    expect(deep.graph.atoms[1]).not.toHaveProperty("z");
  });

  it("accepts the headerless 0 0 outer counts line", () => {
    const text = ["0 0", "M  V30 BEGIN CTAB", "M  V30 COUNTS 1 0 0 0 0", "M  V30 BEGIN ATOM", "M  V30 1 O 0 0 0 7",
      "M  V30 END ATOM", "M  V30 END CTAB", "M  END"].join("\n");
    const rec = record(read(text));
    expect(rec.graph.atoms).toEqual([{ id: "atom_001", element: "O", x: 0, y: 0, formalCharge: 0 }]);
    expect(rec.graph.atoms[0]).not.toHaveProperty("isotope");
    expect(rec.atomMaps).toEqual([7]);
    expect(rec.frame.header).toBe(true);
    expect(rec.frame.maps).toBe(true);
  });

  it("reads on without an outer counts line, header false", () => {
    const text = ["t", "  ChemDraft", "", ...T([C, O], [CO_BOND]).split("\n").slice(4)].join("\n");
    const rec = record(read(text));
    expect(rec.graph.atoms.map((atom) => atom.element)).toEqual(["C", "O"]);
    expect(rec.frame.header).toBe(false);
  });

  it("keeps sparse atom ids", () => {
    const graph = graphOf(T(["5 C 0 0 0 0", "9 O 1.5 0 0 0"], ["3 2 5 9"]));
    expect(graph.atoms.map((atom) => atom.id)).toEqual(["atom_005", "atom_009"]);
    expect(graph.bonds).toEqual([{ id: "bond_003", fromAtomId: "atom_005", toAtomId: "atom_009", order: "double" }]);
  });

  it("joins continued records before reading their values", () => {
    const text = T([C, "2 O 1.5 0 0 0 -"], [CO_BOND]).replace("M  V30 2 O 1.5 0 0 0 -", "M  V30 2 O 1.5 0 0 0 -\nM  V30 CHG=-1");
    expect(graphOf(text).atoms[1]?.formalCharge).toBe(-1);
  });
});

describe("V3000 table: structure of the CTAB", () => {
  const lines = (text: string) => text.split("\n");
  const insertAt = (text: string, index: number, ...added: string[]) => {
    const all = lines(text);
    all.splice(index, 0, ...added);
    return all.join("\n");
  };

  it("refuses a line that is no M  V30 record inside the CTAB, naming it", () => {
    expectRefusal(insertAt(T([C, O], [CO_BOND]), 8, "plain text"), "clipboard.record_unknown",
      `${P}line 9 ("plain text") is not a listed V3000 CTAB record; the paste was refused rather than dropping it.`);
  });

  it.each([
    ["a nested BEGIN BOND in the atom block", (text: string) => insertAt(text, 8, "M  V30 BEGIN BOND"), 9, "M  V30 BEGIN BOND"],
    ["a second COUNTS", (text: string) => insertAt(text, 6, "M  V30 COUNTS 2 1 0 0 0"), 7, "M  V30 COUNTS 2 1 0 0 0"],
    ["a bond block before the atom block", (text: string) => text.replace("M  V30 BEGIN ATOM", "M  V30 BEGIN BOND"), 7, "M  V30 BEGIN BOND"],
    ["a second atom block", (text: string) => insertAt(text, 10, "M  V30 BEGIN ATOM"), 11, "M  V30 BEGIN ATOM"],
    ["an unknown record in the CTAB after the blocks", (text: string) => insertAt(text, 13, "M  V30 FOO 1"), 14, "M  V30 FOO 1"],
    ["an unknown record after END CTAB", (text: string) => insertAt(text, 14, "M  V30 FOO 1"), 15, "M  V30 FOO 1"],
    ["a bond block after a container", (text: string) => insertAt(text.replace("M  V30 BEGIN BOND", "M  V30 BEGIN SGROUP\nM  V30 END SGROUP\nM  V30 BEGIN BOND"), 0), 13, "M  V30 BEGIN BOND"]
  ])("refuses %s as record_unknown", (_name, edit, line, quoted) => {
    expectRefusal(edit(T([C, O], [CO_BOND])), "clipboard.record_unknown",
      `${P}line ${line} ("${quoted}") is not a listed V3000 CTAB record; the paste was refused rather than dropping it.`);
  });

  it("refuses a table whose atom block never ends, naming the missing END ATOM and its BEGIN ATOM", () => {
    const text = lines(T([C, O], [CO_BOND])).filter((line) => line !== "M  V30 END ATOM").join("\n");
    const issue = expectRefusal(text, "clipboard.v3000_end_atom_missing",
      `${P}the V3000 ATOM block opened on line 7 is not closed: M  V30 END ATOM is missing before line 10 ("M  V30 BEGIN BOND").`);
    expect(issue.line).toBe(10);
  });

  it.each([[14, "after END CTAB"], [13, "inside the CTAB"], [8, "inside the atom block"]])("refuses a second BEGIN CTAB (%s)", (at) => {
    expectRefusal(insertAt(T([C, O], [CO_BOND]), at, "M  V30 BEGIN CTAB"), "clipboard.second_ctab",
      `${P}line ${at + 1} ("M  V30 BEGIN CTAB") starts a second connection table before the first one's M  END.`);
  });

  it("refuses a counts line after END CTAB as multiple tables", () => {
    const issue = expectRefusal(insertAt(T([C, O], [CO_BOND]), 14, "  1  0  0  0  0  0  0  0  0  0999 V2000"), "clipboard.multiple_ctabs",
      "The MOL block contains multiple connection tables before its terminator.");
    expect(issue.line).toBe(15);
  });

  it("refuses a single-space M END before a later table", () => {
    const text = [...lines(T([C, O], [CO_BOND])).slice(0, -1), "M END", ...lines(T([C]))].join("\n");
    expectRefusal(text, "clipboard.v2000_end_invalid",
      `${P}line 15 ("M END") is not the M  END terminator (written "M  END", with two spaces); the connection table is not read past it.`);
  });

  it.each([["a blank line", ""], ["a prefix-only M  V30", "M  V30"], ["a padded prefix-only M  V30", "M  V30   "]])(
    "never counts %s as a record and gives no warning", (_name, line) => {
      const text = insertAt(T([C, O], [CO_BOND]), 8, line);
      const graph = graphOf(text);
      expect(graph.atoms).toHaveLength(2);
      expect(graph.warnings).toEqual([]);
      // Declared three, it is still two atoms read.
      expectRefusal(insertAt(T([C, O], [CO_BOND], 0, "3 1 0 0 0"), 8, line), "clipboard.count_mismatch",
        "The V3000 counts line declares 3 atoms and 1 bond, but the paste produced 2 atoms and 1 bond.");
    });

  it.each([
    // Inside the CTAB, after the bond block; the S-group the COUNTS record declares.
    ["SGROUP", ["M  V30 BEGIN SGROUP", "M  V30 1 SUP 0 ATOMS=(1 1)", "M  V30 END SGROUP"], 13, 1],
    ["COLLECTION", ["M  V30 BEGIN COLLECTION", "M  V30 MDLV30/STEABS ATOMS=(1 1)", "M  V30 END COLLECTION"], 13, 0],
    ["LINKNODE", ["M  V30 LINKNODE 1 3 2 1 2 1 3"], 13, 0],
    // After END CTAB, before the terminator.
    ["RGROUP", ["M  V30 BEGIN RGROUP 1", "M  V30 RLOGIC 0 0 \"\"", "M  V30 END RGROUP"], 14, 0],
    ["TEMPLATE", ["M  V30 BEGIN TEMPLATE", "M  V30 TEMPLATE 1 AA/Gly/G", "M  V30 END TEMPLATE"], 14, 0]
  ])("hands a %s block to the block reader, which read.ts sets to the internal refusal", (kind, block, at, nsg) => {
    const text = insertAt(T([C, O], [CO_BOND], 0, `2 1 ${nsg} 0 0`), at, ...block);
    const issue = expectRefusal(text, "clipboard.outside_reader_incomplete",
      `${P}the strict MOL reader cannot read V3000 groups and containers yet.`);
    expect(issue.frame).toMatchObject({ header: true, z: [0, 0] });
    const seen: { kind: string; records: { line: number; text: string }[]; counts: number[]; ids: number[][] }[] = [];
    const readBlocks: V3000BlockReader = (blockKind, records, context) => {
      seen.push({ kind: blockKind, records: [...records], counts: [context.atoms, context.bonds, context.nsg], ids: [[...context.atomIds], [...context.bondIds]] });
      return { warnings: [{ code: "test.block", message: "block read" }], frame: { groupTypes: ["SUP"] } };
    };
    const rec = record(readV3000Table(text.split("\n"), { hasDepth: () => false, readBlocks }));
    expect(seen).toEqual([{
      kind,
      records: block.map((line, index) => ({ line: at + 1 + index, text: line.slice("M  V30 ".length) })),
      counts: [2, 1, nsg],
      ids: [[1, 2], [1]]
    }]);
    expect(codes(rec.graph)).toEqual(["test.block"]);
    expect(rec.frame.groupTypes).toEqual(["SUP"]);
  });

  it("gives a block reader's refusal with the table's frame", () => {
    const text = insertAt(T([C, O], [CO_BOND]), 13, "M  V30 BEGIN SGROUP", "M  V30 END SGROUP");
    const result = readV3000Table(text.split("\n"), {
      hasDepth: () => false,
      readBlocks: () => ({ issue: { code: "test.refused", prefix: "", detail: "no", message: "no", desktop: "no" } })
    });
    expect(refusal(result)).toMatchObject({ code: "test.refused", frame: { header: true, z: [0, 0] } });
  });
});

describe("V3000 table: COUNTS", () => {
  it("warns about a nonzero n3d", () => {
    const graph = graphOf(T([C, O], [CO_BOND], 0, "2 1 0 1 0"));
    expect(graph.warnings).toEqual([{
      code: "clipboard.obsolete_field_nonzero",
      message: "V3000 CTAB: COUNTS field n3d=1 is obsolete; it is not kept in the editable molecule."
    }]);
  });

  it.each([
    ["chiral 2", "2 1 0 0 2", `${P}V3000 CTAB: COUNTS field "chiral" has invalid value "2"; it must be 0 or 1.`],
    ["atoms x", "x 1 0 0 0", `${P}V3000 CTAB: COUNTS field "na" has invalid value "x"; it must be an integer.`],
    ["a missing chiral flag", "2 1 0 0", `${P}V3000 CTAB: COUNTS field "chiral" has invalid value ""; it is missing.`]
  ])("refuses %s", (_name, counts, message) => {
    expectRefusal(T([C, O], [CO_BOND], 0, counts), "clipboard.field_invalid", message);
  });

  it("refuses declared counts that differ from the rows read, with the depth wording under depth", () => {
    const text = T([C, O], [CO_BOND], 0, "3 1 0 0 0");
    const issue = expectRefusal(text, "clipboard.count_mismatch",
      "The V3000 counts line declares 3 atoms and 1 bond, but the paste produced 2 atoms and 1 bond.");
    expect(issue.line).toBe(6);
    expect(refusal(readOutsideMolText(text, { hasDepth: () => true })).message)
      .toBe("The V3000 counts line declares 3 atoms and 1 bond, but the connection table contains 2 atoms and 1 bond.");
    expectRefusal(T([C, O], [CO_BOND], 0, "2 0 0 0 0"), "clipboard.count_mismatch",
      "The V3000 counts line declares 2 atoms and 0 bonds, but the paste produced 2 atoms and 1 bond.");
  });

  it("refuses a table of no atoms", () => {
    expectRefusal(T([]), "clipboard.molfile_insert_empty", "Cannot paste MOL payload: no atoms were found.");
  });
});

describe("V3000 table: atom rows", () => {
  it.each([
    ["0 C 0 0 0 0", `${P}V3000 ATOM block: atom 1 field "id" has invalid value "0"; it must be a positive integer.`],
    ["x C 0 0 0 0", `${P}V3000 ATOM block: atom 1 field "id" has invalid value "x"; it must be a positive integer.`]
  ])("refuses the atom id in %j", (row, message) => {
    expectRefusal(T([row, O]), "clipboard.field_invalid", message);
  });

  it("refuses a repeated atom id", () => {
    expectRefusal(T([C, "1 O 1.5 0 0 0"]), "clipboard.v3000_id_repeated",
      `${P}V3000 atom 1 repeats the number of the atom 1 on line 8; the paste was refused rather than choosing one.`);
  });

  it.each([
    ['2 " O " 1.5 0 0 0', "O"],
    ['2 "O" 1.5 0 0 0', "O"],
    ["2 D 1.5 0 0 0", "D"],
    ["2 T 1.5 0 0 0", "T"],
    ["2 * 1.5 0 0 0", "*"],
    ["2 R# 1.5 0 0 0", "R#"],
    ["2 A 1.5 0 0 0", "A"]
  ])("reads the atom type of %j", (row, element) => {
    const rec = record(read(withO(row)));
    expect(rec.graph.atoms[1]).toMatchObject({ element, formalCharge: 0 });
    expect(rec.frame.queries).toBe(element === "A");
  });

  it.each(["Q", "L"])("refuses the query label %s", (label) => {
    const issue = expectRefusal(withO(`2 ${label} 1.5 0 0 0`), "clipboard.query_atom_label",
      `${P}V3000 atom 2 uses query label ${label}, which ChemDraft cannot represent.`);
    expect(issue.frame?.queries).toBe(true);
  });

  it.each([
    ['2 "[C,N]" 1.5 0 0 0', "[C,N]"],
    ["2 [C,N] 1.5 0 0 0", "[C,N]"],
    ['2 "NOT [C,N]" 1.5 0 0 0', "NOT [C,N]"],
    ["2 NOT [C,N] 1.5 0 0 0", "NOT [C,N]"]
  ])("refuses the query atom list in %j", (row, list) => {
    expectRefusal(withO(row), "clipboard.query_atom_list", `V3000 atom 2 is a query atom list ("${list}"), which ChemDraft cannot represent.`);
  });

  it("refuses an unreferenced query atom list whose positions cannot be read: the type is read first", () => {
    expectRefusal(T([C, O, '10 "NOT [C,N]" "" 1 0 0'], [CO_BOND]), "clipboard.query_atom_list",
      'V3000 atom 10 is a query atom list ("NOT [C,N]"), which ChemDraft cannot represent.');
  });

  it("refuses text after a query atom list's closing bracket", () => {
    expectRefusal(withO('2 "[C,N]x" 1.5 0 0 0'), "clipboard.query_atom_list_suffix",
      'V3000 atom 2 has an invalid query atom list "[C,N]x": text follows the closing "]".');
  });

  it("refuses an atom label it cannot read, naming the label, with the desktop text", () => {
    const issue = expectRefusal(withO("2 42 1.5 0 0 0"), "clipboard.atom_label_invalid", `${P}V3000 atom 2 has an unreadable atom label "42".`);
    expect(issue.desktop).toBe("V3000 atom 2 has an unreadable atom label.");
  });

  describe("positions", () => {
    it("refuses three position values ending in a nonzero integer", () => {
      expectRefusal(withO("2 O 1.5 0 2"), "clipboard.v3000_position_ambiguous",
        `${P}V3000 atom 2 has three position values ("1.5 0 2"); the third could be a depth or an atom-map number.`);
    });

    it("reads three values ending in integer zero as neither depth nor map", () => {
      const rec = record(read(withO("2 O 1.5 0 0")));
      expect(rec.graph.atoms[1]).toMatchObject({ element: "O", x: 1.5, y: 0 });
      expect(rec.atomMaps).toEqual([]);
      expect(rec.frame.z).toEqual([0, undefined]);
    });

    it("reads three values ending in a decimal as depth", () => {
      const rec = record(read(withO("2 O 1.5 0 2.0")));
      expect(rec.frame.z).toEqual([0, 2]);
      expect(rec.atomMaps).toEqual([]);
    });

    it("reads four values as depth, then map; never a map from depth", () => {
      const rec = record(read(T([C, "2 O 1.5 0 7 0", "3 N 3 0 0 7"], ["1 1 1 2"])));
      expect(rec.atomMaps).toEqual([7]);
      expect(rec.frame.z).toEqual([0, 7, 0]);
      expect(rec.frame.maps).toBe(true);
    });

    it("refuses an unreadable depth", () => {
      expectRefusal(withO("2 O 1.5 0 bad 0"), "clipboard.atom_coordinate_invalid", 'V3000 atom 2 has invalid coordinates: its z coordinate "bad" is not a number.');
    });

    it("refuses an atom without depth under depth", () => {
      const issue = refusal(readOutsideMolText(withO("2 O 1.5 0"), { hasDepth: () => true }));
      expect(issue).toMatchObject({ code: "clipboard.atom_depth_invalid", message: "3D MOL paste refused: atom 2 has missing depth." });
    });
  });

  describe("unreadable rows: a bond naming one, a shortfall, or itself", () => {
    it.each([
      ['2 "" 1.5 0 0 0', "its atom type is blank"],
      ['2 "O"x 1.5 0 0 0', "its quoted atom type is not followed by a space or the end of the line"],
      ['2 "NOT [C,N" 1.5 0 0 0', 'its quoted atom type "NOT [C,N" opens a query atom list that is never closed'],
      ["2 O", "it has no x coordinate"],
      ["2 O bad 0 0 0", 'its x coordinate "bad" is not a number'],
      ["2 O 1.5", "it has no y coordinate"]
    ])("refuses a bond to the unreadable row %j", (row, reason) => {
      expectRefusal(withO(row), "clipboard.bond_atom_unreadable", `V3000 bond 1 refers to atom 2, but atom 2's line could not be read: ${reason}.`);
    });

    it("refuses an unreferenced unreadable row through the count text, with its atom clause", () => {
      expectRefusal(T([C, O, '10 " " 2 1 0 0'], [CO_BOND]), "clipboard.count_mismatch",
        "The V3000 counts line declares 3 atoms and 1 bond, but the paste produced 2 atoms and 1 bond. Atom 10 could not be read: its atom type is blank.");
      expectRefusal(T([C, O, '10 " " 2 1 0 0'], [CO_BOND], 0, "4 1 0 0 0"), "clipboard.count_mismatch",
        "The V3000 counts line declares 4 atoms and 1 bond, but the paste produced 2 atoms and 1 bond; atom 10 could not be read: its atom type is blank.");
    });

    it.each([
      ['10 " " 2 1 0 0', "clipboard.atom_label_invalid", `${P}V3000 atom 10 has an unreadable atom label.`],
      ['10 "[C,N" 2 1 0 0', "clipboard.query_atom_list_unclosed", `${P}V3000 atom 10 has an invalid query atom list "[C,N": the closing "]" is missing.`],
      ["10 C bad 1 0 0", "clipboard.atom_coordinate_invalid", 'V3000 atom 10 has invalid coordinates: its x coordinate "bad" is not a number.']
    ])("refuses an unreadable row %j the counts account for with its own code", (row, code, message) => {
      expectRefusal(T([C, O, row], [CO_BOND], 0, "2 1 0 0 0"), code, message);
    });
  });

  describe("maps", () => {
    it("refuses an invalid map number, with the desktop text", () => {
      const issue = expectRefusal(withO("2 O 1.5 0 0 bad"), "clipboard.atom_map_invalid", `${P}V3000 atom 2 has an invalid atom-map number.`);
      expect(issue.desktop).toBe("V3000 atom 2 has an invalid atom-map number.");
    });

    it("reads AAMAP as the map, agreeing with an equal positional map", () => {
      expect(record(read(withO("2 O 1.5 0 0 0 AAMAP=7"))).atomMaps).toEqual([7]);
      expect(record(read(withO("2 O 1.5 0 0 7 AAMAP=7"))).atomMaps).toEqual([7]);
      expect(record(read(withO("2 O 1.5 0 0 7 AAMAP=0"))).atomMaps).toEqual([7]);
    });

    it("refuses an AAMAP that is no integer, with the desktop text", () => {
      const issue = expectRefusal(withO("2 O 1.5 0 0 0 AAMAP=3x"), "clipboard.v3000_aamap_invalid", `${P}V3000 atom 2 has an invalid AAMAP field.`);
      expect(issue.desktop).toBe("V3000 atom 2 has an invalid AAMAP field.");
    });

    it("refuses a map and AAMAP that differ", () => {
      expectRefusal(withO("2 O 1.5 0 0 7 AAMAP=5"), "clipboard.atom_map_conflict",
        `${P}V3000 atom 2 has conflicting atom-map or R-group values "7" and "5".`);
    });
  });

  describe("CHG, MASS, RAD, VAL", () => {
    it("reads CHG, spaced or not", () => {
      expect(graphOf(withO("2 O 1.5 0 0 0 CHG=-1")).atoms[1]?.formalCharge).toBe(-1);
      expect(graphOf(withO("2 O 1.5 0 0 0 CHG = -1")).atoms[1]?.formalCharge).toBe(-1);
      expect(graphOf(withO("2 O 1.5 0 0 0 CHG= +1")).atoms[1]?.formalCharge).toBe(1);
    });

    it.each([
      ["CHG=+x", `${P}V3000 atom 2 has an invalid CHG field.`],
      ["CHG=-1.5", `${P}V3000 atom 2 (O) has CHG=-1.5; the charge must be an integer.`],
      ["CHG=", `${P}V3000 atom 2 has an invalid CHG field.`]
    ])("refuses %s, the desktop text always the generic one", (field, message) => {
      const issue = expectRefusal(withO(`2 O 1.5 0 0 0 ${field}`), "clipboard.v3000_chg_invalid", message);
      expect(issue.desktop).toBe("V3000 atom 2 has an invalid CHG field.");
    });

    it("reads MASS through the isotope rule", () => {
      expect(graphOf(withO("2 O 1.5 0 0 0 MASS=18")).atoms[1]).toMatchObject({ element: "O", isotope: 18 });
      expect(graphOf(withO("2 O 1.5 0 0 0 MASS = 17")).atoms[1]).toMatchObject({ element: "O", isotope: 17 });
      const deuterium = graphOf(withO("2 H 1.5 0 0 0 MASS=2")).atoms[1];
      expect(deuterium?.element).toBe("D");
      expect(deuterium).not.toHaveProperty("isotope");
      expect(graphOf(withO("2 D 1.5 0 0 0 MASS=2")).atoms[1]).not.toHaveProperty("isotope");
    });

    it.each(["MASS=", "MASS=37x", "MASS=0", "MASS=-2"])("refuses %s, with the desktop text", (field) => {
      const issue = expectRefusal(withO(`2 O 1.5 0 0 0 ${field}`), "clipboard.v3000_mass_invalid", `${P}V3000 atom 2 has an invalid MASS field.`);
      expect(issue.desktop).toBe("V3000 atom 2 has an invalid MASS field.");
    });

    it("refuses a D or T with another mass as inconsistent", () => {
      expectRefusal(withO("2 D 1.5 0 0 0 MASS=3"), "clipboard.isotope_inconsistent");
    });

    it("reads RAD 2 and 3 as radicals and warns about a singlet", () => {
      expect(graphOf(withO("2 O 1.5 0 0 0 RAD=2")).atoms[1]?.markRadicals).toBe(1);
      expect(graphOf(withO("2 O 1.5 0 0 0 RAD=3")).atoms[1]?.markRadicals).toBe(2);
      const singlet = graphOf(withO("2 O 1.5 0 0 0 RAD=1"));
      expect(singlet.atoms[1]).not.toHaveProperty("markRadicals");
      expect(codes(singlet)).toEqual(["clipboard.radical_singlet_unsupported"]);
      expect(graphOf(withO("2 O 1.5 0 0 0 RAD=0")).atoms[1]).not.toHaveProperty("markRadicals");
    });

    it.each(["RAD=4", "RAD=x", "RAD=2.5"])("refuses %s", (field) => {
      expectRefusal(withO(`2 O 1.5 0 0 0 ${field}`), "clipboard.v3000_rad_invalid", "V3000 atom 2 has an invalid RAD= radical code.");
    });

    it("reads VAL as stated hydrogens: 0 unstated, -1 zero", () => {
      expect(graphOf(withO("2 O 1.5 0 0 0 VAL=2")).atoms[1]?.hydrogenCount).toBe(1);
      expect(graphOf(withO("2 O 1.5 0 0 0 VAL=0")).atoms[1]).not.toHaveProperty("hydrogenCount");
      expect(graphOf(T(["1 N 0 0 0 0 VAL=-1"])).atoms[0]?.hydrogenCount).toBe(0);
    });

    it.each(["VAL=15", "VAL=-2", "VAL=x"])("warns about %s and reads no hydrogens", (field) => {
      const graph = graphOf(withO(`2 O 1.5 0 0 0 ${field}`));
      expect(codes(graph)).toEqual(["clipboard.valence_not_read"]);
      expect(graph.atoms[1]).not.toHaveProperty("hydrogenCount");
    });
  });

  describe("other atom fields", () => {
    it("ignores atom CFG, warning by name as the V2000 reader does: placed, with and without a wedge or hash, and with every coordinate zero", () => {
      const placed = graphOf(withO("2 O 1.5 0 0 0 CFG=1"));
      expect(placed.atoms[1]).toEqual({ id: "atom_002", element: "O", x: 1.5, y: 0, formalCharge: 0 });
      expect(placed.bonds[0]).not.toHaveProperty("bondStyle");
      expect(placed.warnings).toEqual([{
        code: "clipboard.atom_parity_ignored",
        message: "V3000 atom 2 has stereo parity 1 and no wedge or hash bond starts at it; parity is ignored on reading, so that stereo assertion is lost."
      }]);
      const wedged = graphOf(T(["1 C 0 0 0 0 CFG=2", O], ["1 1 1 2 CFG=1"], 1));
      expect(wedged.bonds[0]).toMatchObject({ bondStyle: "wedge" });
      expect(wedged.warnings).toEqual([{
        code: "clipboard.atom_parity_ignored",
        message: "V3000 atom 1 has stereo parity 2 and a wedge or hash bond starts at it; parity is ignored on reading, so only the drawn wedge or hash is kept."
      }]);
      // A wedge ending at the atom does not start at it.
      expect(graphOf(T([C, "2 O 1.5 0 0 0 CFG=3"], ["1 1 1 2 CFG=3"], 1)).warnings.map((warning) => warning.message)).toEqual([
        "V3000 atom 2 has stereo parity 3 and no wedge or hash bond starts at it; parity is ignored on reading, so that stereo assertion is lost."
      ]);
      expect(graphOf(withO("2 O 1.5 0 0 0 CFG=0")).warnings).toEqual([]);
      const flat = graphOf(T(["1 C 0 0 0 0 CFG=2", "2 O 0 0 0 0"], [CO_BOND]));
      expect(flat.warnings).toEqual([{
        code: "clipboard.atom_parity_ignored",
        message: "V3000 atom 1 has stereo parity 2 with every coordinate zero; parity is ignored on reading, so that stereo assertion is lost."
      }]);
    });

    it("warns about every CFG atom by whether a wedge or hash bond starts at it, in atom order", () => {
      const graph = graphOf(T(
        ["1 C 0 0 0 0 CFG=1", "2 C 1.5 0 0 0 CFG=2", "3 O 3 0 0 0 CFG=1", "4 N 4.5 0 0 0"],
        ["1 1 1 2 CFG=3", "2 1 2 3 CFG=1", "3 1 3 4 CFG=2"],
        1
      ));
      expect(graph.bonds.map((entry) => entry.bondStyle)).toEqual(["hashed", "wedge", "wavy"]);
      expect(graph.warnings).toEqual([
        {
          code: "clipboard.atom_parity_ignored",
          message: "V3000 atom 1 has stereo parity 1 and a wedge or hash bond starts at it; parity is ignored on reading, so only the drawn wedge or hash is kept."
        },
        {
          code: "clipboard.atom_parity_ignored",
          message: "V3000 atom 2 has stereo parity 2 and a wedge or hash bond starts at it; parity is ignored on reading, so only the drawn wedge or hash is kept."
        },
        {
          code: "clipboard.atom_parity_ignored",
          message: "V3000 atom 3 has stereo parity 1 and no wedge or hash bond starts at it; parity is ignored on reading, so that stereo assertion is lost."
        }
      ]);
      // At chiral flag 0 the same wedges are relative, warned once after the parity warnings.
      const relative = graphOf(T(["1 C 0 0 0 0 CFG=1", "2 O 1.5 0 0 0"], ["1 1 1 2 CFG=1"]));
      expect(codes(relative)).toEqual(["clipboard.atom_parity_ignored", "clipboard.chiral_flag_relative"]);
    });

    it("keeps RGROUPS values in the metadata and refuses a miscounted list", () => {
      const rec = record(read(withO("2 R# 1.5 0 0 0 RGROUPS=(2 1 3)")));
      expect(rec.metadata.rGroups).toEqual([{ atom: 2, values: [1, 3] }]);
      expectRefusal(withO("2 R# 1.5 0 0 0 RGROUPS=(2 1)"), "clipboard.count_entries",
        "V3000 ATOM block: atom 2 declares 2 entries but contains 1; the counts must agree.");
    });

    it("reads HCOUNT=0 and INVRET=0", () => {
      expect(graphOf(withO("2 O 1.5 0 0 0 HCOUNT=0 INVRET=0")).warnings).toEqual([]);
    });

    it.each(["HCOUNT=2", "SUBST=1", "UNSAT=1", "RBCNT=2"])("refuses the query property %s", (field) => {
      expectRefusal(withO(`2 O 1.5 0 0 0 ${field}`), "clipboard.query_atom_label",
        `${P}V3000 atom 2 uses query property ${field}, which ChemDraft cannot represent.`);
    });

    it("refuses an attachment point, which is no query property", () => {
      const issue = expectRefusal(withO("2 O 1.5 0 0 0 ATTCHPT=1"), "clipboard.v3000_attachment_point",
        `${P}V3000 atom 2 has attachment point ATTCHPT=1, which ChemDraft cannot represent.`);
      expect(issue.desktop).toBe("V3000 atom 2 has attachment point ATTCHPT=1, which ChemDraft cannot represent.");
    });

    it("warns about a nonzero INVRET and about REGNO", () => {
      expect(graphOf(withO("2 O 1.5 0 0 0 INVRET=1")).warnings).toEqual([{
        code: "clipboard.reaction_field_not_kept",
        message: "V3000 atom 2 field INVRET=1 is not kept in the editable molecule; reaction-specific atom/count semantics are not imported."
      }]);
      expect(graphOf(withO("2 O 1.5 0 0 0 REGNO=12")).warnings).toEqual([{
        code: "clipboard.presentation_field_not_kept",
        message: "V3000 ATOM block: atom 2 field REGNO=12 is not kept in the editable molecule."
      }]);
    });

    it.each(["EXACHG", "FOO"])("refuses the unlisted key %s", (key) => {
      expectRefusal(withO(`2 O 1.5 0 0 0 ${key}=1`), "clipboard.field_unknown",
        `${P}V3000 ATOM block: atom 2 field "${key}" is not listed; the paste was refused rather than dropping chemistry.`);
    });

    it("reads an identical repeated key once, with a warning, and refuses a conflicting one", () => {
      const graph = graphOf(withO("2 O 1.5 0 0 0 CHG=-1 CHG=-1"));
      expect(graph.atoms[1]?.formalCharge).toBe(-1);
      expect(graph.warnings).toEqual([{ code: "clipboard.duplicate_property", message: "V3000 atom 2 repeats CHG=-1; the identical duplicate is read once." }]);
      expectRefusal(withO("2 O 1.5 0 0 0 CHG=-1 CHG=1"), "clipboard.duplicate_property_conflict",
        `${P}V3000 atom 2 repeats CHG with conflicting values "-1" and "1".`);
    });
  });
});

describe("V3000 table: bond rows", () => {
  it("lets an endpoint naming no atom win over the row's other fields, naming an unreadable other endpoint", () => {
    expectRefusal(withBond("1 x 1 99"), "clipboard.bond_endpoint_missing",
      "V3000 bond 1 refers to atom 99, but the molfile has no atom 99 (it has 2 atoms).");
    expectRefusal(T([C, O], [CO_BOND, '2 1 "1"2 99']), "clipboard.bond_endpoint_missing",
      'V3000 bond 2 refers to atom 99, but the molfile has no atom 99 (it has 2 atoms). The other endpoint is ""1"2".');
    expectRefusal(T(["1 C 0 0 0 0"], ["1 1 1 2"]), "clipboard.bond_endpoint_missing",
      "V3000 bond 1 refers to atom 2, but the molfile has no atom 2 (it has 1 atom).");
  });

  it("refuses an endpoint below 1, unreadable endpoints, a self bond and a repeated pair", () => {
    expectRefusal(withBond("1 1 0 2"), "clipboard.bond_endpoint_low", "V3000 bond 1 refers to atom 0, but atom numbers start at 1.");
    expectRefusal(withBond("1 1 x 2"), "clipboard.bond_references_invalid", "V3000 bond 1 has invalid atom references.");
    expectRefusal(withBond("x 1 1 y"), "clipboard.bond_references_invalid", "V3000 bond 1 has invalid atom references.");
    expectRefusal(withBond("1 1 2 2"), "clipboard.bond_self", "V3000 bond 1 joins atom 2 to itself.");
    expectRefusal(T([C, O], [CO_BOND, "2 2 2 1"]), "clipboard.bond_duplicate", `${P}V3000 bond 2 duplicates the endpoint pair of bond 1.`);
  });

  it("refuses an invalid or repeated bond id", () => {
    expectRefusal(withBond("0 1 1 2"), "clipboard.field_invalid",
      `${P}V3000 BOND block: bond 0 field "id" has invalid value "0"; it must be a positive integer.`);
    expectRefusal(T([C, O, "3 N 3 0 0 0"], [CO_BOND, "1 1 2 3"]), "clipboard.v3000_id_repeated",
      `${P}V3000 bond 1 repeats the number of the bond 1 on line 13; the paste was refused rather than choosing one.`);
  });

  it.each([
    ["2", "double"],
    ["3", "triple"],
    ["4", "aromatic"]
  ])("reads order %s", (order, expected) => {
    expect(graphOf(withBond(`1 ${order} 1 2`)).bonds[0]).toEqual({ id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: expected });
  });

  it("reads order 0 and 5-8 as unknown, warning", () => {
    const zero = record(read(withBond("1 0 1 2")));
    expect(zero.graph.bonds[0]?.order).toBe("unknown");
    expect(zero.graph.warnings).toEqual([{ code: "clipboard.bond_order_unknown", message: "V3000 bond 1 has bond order 0; read as an unknown-order bond." }]);
    expect(zero.frame.unknownOrder).toBe(true);
    for (const order of [5, 6, 7, 8]) {
      const query = record(read(withBond(`1 ${order} 1 2`)));
      expect(query.graph.bonds[0]?.order).toBe("unknown");
      expect(query.graph.warnings).toEqual([{ code: "clipboard.query_bond_unknown", message: `V3000 bond 1 uses query bond type ${order}; read as an unknown-order bond.` }]);
      expect(query.frame.queries).toBe(true);
    }
  });

  it("reads order 9 as a dashed single bond with its endpoints in order", () => {
    const graph = graphOf(withBond("1 9 2 1"));
    expect(graph.bonds[0]).toEqual({ id: "bond_001", fromAtomId: "atom_002", toAtomId: "atom_001", order: "single", bondStyle: "dashed" });
    expect(graph.warnings).toEqual([]);
  });

  it.each(['"2"x', '""', '"2"', "-1", "1.0"])("refuses the bond order %s", (order) => {
    expectRefusal(withBond(`1 ${order} 1 2`), "clipboard.bond_order_invalid", `${P}V3000 bond 1 has an invalid bond order "${order}".`);
  });

  it.each(["10", "99"])("refuses bond type %s as a type the format does not list", (order) => {
    expectRefusal(withBond(`1 ${order} 1 2`), "clipboard.bond_order_invalid",
      `${P}V3000 bond 1 has bond type ${order}, which is not a listed V3000 bond type (0 to 9).`);
  });

  it("reads CFG as stereo on single bonds and as either on double", () => {
    const style = (row: string) => graphOf(withBond(row, 1)).bonds[0];
    expect(style("1 1 1 2 CFG=0")).not.toHaveProperty("bondStyle");
    expect(style("1 2 1 2 CFG=0")).toEqual({ id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "double" });
    expect(style("1 1 1 2 CFG=1")).toMatchObject({ order: "single", bondStyle: "wedge" });
    expect(style("1 1 1 2 CFG = 1")).toMatchObject({ order: "single", bondStyle: "wedge" });
    expect(style("1 1 1 2 CFG=3")).toMatchObject({ order: "single", bondStyle: "hashed" });
    expect(style("1 1 1 2 CFG=2")).toMatchObject({ order: "single", bondStyle: "wavy" });
    expect(style("1 2 1 2 CFG=2")).toEqual({ id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "double", stereo: "either" });
  });

  it.each([["1 2 1 2 CFG=1", 1, 2], ["1 1 1 2 CFG=4", 4, 1], ["1 4 1 2 CFG=3", 3, 4], ["1 9 1 2 CFG=1", 1, 9]])(
    "refuses the stereo and order pair of %j", (row, code, order) => {
      expectRefusal(withBond(row, 1), "clipboard.bond_stereo_invalid", `${P}V3000 bond 1 has stereo ${code} with order ${order}; that combination cannot be kept.`);
    });

  it("checks an ENDPTS list, then refuses the multicenter bond; ATTACH alone too", () => {
    const atoms = [C, O, "3 N 3 0 0 0", "4 * 1 1 0 0"];
    const issue = expectRefusal(T(atoms, ["1 1 1 4 ENDPTS=(3 1 2 3) ATTACH=ALL"]), "clipboard.v3000_multicenter",
      'V3000 bond 1 is a bond with several end points ("ENDPTS=(3 1 2 3)"), which ChemDraft cannot represent.');
    expect(issue.frame?.multicenter).toBe(true);
    expectRefusal(T(atoms, ["1 1 1 4 ENDPTS=(3 1 2)"]), "clipboard.v3000_endpts_invalid",
      'V3000 bond 1 has an invalid ENDPTS list ("ENDPTS=(3 1 2)").');
    expectRefusal(T(atoms, ["1 1 1 4 ENDPTS=(2 1 9)"]), "clipboard.bond_endpoint_missing",
      'V3000 bond 1 ("ENDPTS=(2 1 9)") refers to atom 9, but the molfile has no atom 9 (it has 4 atoms).');
    expectRefusal(T(atoms, ["1 1 1 4 ATTACH=ANY"]), "clipboard.v3000_multicenter",
      'V3000 bond 1 is a bond with several end points ("ATTACH=ANY"), which ChemDraft cannot represent.');
  });

  it("reads TOPO, RXCTR and STBOX at zero, warns when nonzero and refuses a non-integer", () => {
    expect(graphOf(withBond("1 1 1 2 TOPO=0 RXCTR=0 STBOX=0")).warnings).toEqual([]);
    expect(graphOf(withBond("1 1 1 2 TOPO=1")).warnings).toEqual([
      { code: "clipboard.bond_property_not_kept", message: "V3000 bond 1 property TOPO=1 is not kept in the editable molecule." }
    ]);
    expectRefusal(withBond("1 1 1 2 RXCTR=x"), "clipboard.field_invalid",
      `${P}V3000 BOND block: bond 1 field "RXCTR" has invalid value "x"; it must be an integer.`);
  });

  it("refuses an unlisted bond key", () => {
    expectRefusal(withBond("1 1 1 2 DISP=COMPLEX"), "clipboard.field_unknown",
      `${P}V3000 BOND block: bond 1 field "DISP" is not listed; the paste was refused rather than dropping chemistry.`);
  });
});

describe("V3000 table: the chiral flag", () => {
  const RELATIVE = {
    code: "clipboard.chiral_flag_relative",
    message: "Chiral flag 0 marks this molfile's stereo as relative (racemic); its wedges and hashes are shown as drawn."
  };
  const relative = (graph: ParsedMolfileGraph) => graph.warnings.filter((warning) => warning.code === RELATIVE.code);

  it.each(["CFG=1", "CFG=3", "CFG = 1"])("warns once under 0 for a bond read with %s, keeping it as under 1", (cfg) => {
    const zero = graphOf(T([C, O, "3 N 3 0 0 0"], [`1 1 1 2 ${cfg}`, `2 1 2 3 ${cfg}`], 0));
    const one = graphOf(T([C, O, "3 N 3 0 0 0"], [`1 1 1 2 ${cfg}`, `2 1 2 3 ${cfg}`], 1));
    expect(relative(zero)).toEqual([RELATIVE]);
    expect(relative(one)).toEqual([]);
    expect(zero.atoms).toHaveLength(3);
    expect(zero.bonds).toEqual(one.bonds);
    const single = graphOf(withBond(`1 1 1 2 ${cfg}`, 0));
    expect(single.atoms).toHaveLength(2);
    expect(single.bonds).toHaveLength(1);
    expect(single.bonds[0]?.bondStyle).toBe(graphOf(withBond(`1 1 1 2 ${cfg}`, 1)).bonds[0]?.bondStyle);
    expect(relative(single)).toEqual([RELATIVE]);
  });

  it("gives no such warning under 1, without wedges or hashes, or for a wavy bond", () => {
    expect(codes(graphOf(withBond("1 1 1 2 CFG=1", 1)))).not.toContain(RELATIVE.code);
    expect(codes(graphOf(withBond("1 1 1 2", 0)))).not.toContain(RELATIVE.code);
    expect(codes(graphOf(withBond("1 1 1 2 CFG=2", 0)))).not.toContain(RELATIVE.code);
    expect(codes(graphOf(withBond("1 2 1 2 CFG=2", 0)))).not.toContain(RELATIVE.code);
  });
});

describe("V3000 table: inputs of the not-adopted molfileAtomMapNumbers tests", () => {
  // (a) and (b) are controls of the V2000 reader. By the master's decision it reads (a), a blank
  // depth column, as ChemDraft 1.2.4 did; (b), a table not in the fixed-column layout, it refuses.
  it("(a) reads the V2000 row with a blank depth column: C, then O with map 7", () => {
    const text = ["t", "  ChemDraft", "", "  2  0  0  0  0  0  0  0  0  0999 V2000",
      "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "    1.5000    0.0000           O   0  0  0  0  0  0  0  0  0  7  0  0", "M  END"].join("\n");
    const rec = record(read(text));
    expect(rec.graph.atoms).toEqual([
      { id: "atom_001", element: "C", x: 0, y: 0, formalCharge: 0 },
      { id: "atom_002", element: "O", x: 1.5, y: 0, formalCharge: 0 }
    ]);
    expect(rec.atomMaps).toEqual([7]);
    expect(rec.frame.z).toEqual([0, undefined]);
  });

  it("(b) refuses the headerless table that is not in the fixed-column layout", () => {
    const text = ["5 0 0 0 0 0", "0 0 0 C 0 0 0 0 0 0 0 0 0 7 0 0", "1 0 0 O 0 0 0", "2 0 0 N 0 0 0", "3 0 0 C 0 0 0", "4 0 0 C 0 0 0", "M  END"].join("\n");
    expect(refused(text).code).toBe("clipboard.v2000_not_fixed_columns");
  });

  const v2000Then = (line: string) => ["", "", "", "  1  0  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  5  0  0", line,
    ...(line === "M  V30 BEGIN CTAB" ? [] : ["M  V30 BEGIN CTAB"]),
    "M  V30 COUNTS 1 0 0 0 0", "M  V30 BEGIN ATOM", "M  V30 1 O 0 0 0 7", "M  V30 END ATOM", "M  V30 END CTAB", "M  END"].join("\n");

  it.each([["(c)", "M  FOO"], ["(d)", "M  V30 BEGIN CTAB"]])("%s refuses a V2000 row followed by %j and a V3000 table, never mapping 5", (_name, line) => {
    const result = read(v2000Then(line));
    expect(result.kind).toBe("refusal");
    expect(refusal(result).code).not.toBe("clipboard.outside_reader_incomplete");
  });
});

// ---------------------------------------------------------------------------------------------
// Round 2: the reviews' findings on round 1, each with its values.

describe("V3000 table: what stands before BEGIN CTAB", () => {
  const before = (...added: string[]) => {
    const all = T([C, O], [CO_BOND]).split("\n");
    all.splice(4, 0, ...added);
    return all.join("\n");
  };

  it.each([
    ["an atom record", "M  V30 99 N 9 9 0 0 CHG=1"],
    ["a COUNTS record", "M  V30 COUNTS 1 0 0 0 0"],
    ["an indented record", "  M  V30 99 N 9 9 0 0"]
  ])("refuses %s between the outer counts line and BEGIN CTAB, naming its line", (_name, line) => {
    const issue = expectRefusal(before(line), "clipboard.v3000_record_before_ctab",
      `${P}line 5 ("${line}") is an M  V30 record before M  V30 BEGIN CTAB; it is neither read nor skipped.`);
    expect(issue.line).toBe(5);
  });

  it("refuses an M  V30 record further up, after a blank line, too", () => {
    expectRefusal(before("M  V30 99 N 9 9 0 0 CHG=1", ""), "clipboard.v3000_record_before_ctab",
      `${P}line 5 ("M  V30 99 N 9 9 0 0 CHG=1") is an M  V30 record before M  V30 BEGIN CTAB; it is neither read nor skipped.`);
  });

  it.each(["not a counts line V3000", "  0  0  x  V3000", "V3000"])("refuses the outer counts line %j", (line) => {
    const text = T([C, O], [CO_BOND]).replace("  0  0  0     0  0            999 V3000", line);
    const issue = expectRefusal(text, "clipboard.v3000_counts_line_invalid",
      `${P}line 4 ("${line}") is not a V3000 counts line: it must hold only integers, then V3000.`);
    expect(issue.line).toBe(4);
  });

  it("still reads the standard and the headerless outer counts lines", () => {
    expect(graphOf(T([C, O], [CO_BOND])).atoms.map((atom) => atom.element)).toEqual(["C", "O"]);
    const headerless = ["0 0", ...T([C, O], [CO_BOND]).split("\n").slice(4)].join("\n");
    expect(graphOf(headerless).atoms.map((atom) => atom.element)).toEqual(["C", "O"]);
  });
});

describe("V3000 table: integers a number does not hold exactly", () => {
  const BIG = "9007199254740993";
  const unsafe = (block: string, record: string, name: string, value: string) =>
    `${P}${block}: ${record} field "${name}" has value "${value}", beyond the integers ChemDraft reads exactly ` +
    "(-9007199254740991 to 9007199254740991); the paste was refused rather than rounding it.";

  it.each([
    ["the positional map", withO(`2 O 1.5 0 0 ${BIG}`), "V3000 ATOM block", "atom 2", "map", 9],
    ["CHG", withO(`2 O 1.5 0 0 0 CHG=${BIG}`), "V3000 ATOM block", "atom 2", "CHG", 9],
    ["a negative CHG", withO(`2 O 1.5 0 0 0 CHG=-${BIG}`), "V3000 ATOM block", "atom 2", "CHG", 9],
    ["MASS", withO(`2 O 1.5 0 0 0 MASS=${BIG}`), "V3000 ATOM block", "atom 2", "MASS", 9],
    ["RAD", withO(`2 O 1.5 0 0 0 RAD=${BIG}`), "V3000 ATOM block", "atom 2", "RAD", 9],
    ["VAL", withO(`2 O 1.5 0 0 0 VAL=${BIG}`), "V3000 ATOM block", "atom 2", "VAL", 9],
    ["CFG", withO(`2 O 1.5 0 0 0 CFG=${BIG}`), "V3000 ATOM block", "atom 2", "CFG", 9],
    ["AAMAP", withO(`2 O 1.5 0 0 0 AAMAP=${BIG}`), "V3000 ATOM block", "atom 2", "AAMAP", 9],
    ["INVRET", withO(`2 O 1.5 0 0 0 INVRET=${BIG}`), "V3000 ATOM block", "atom 2", "INVRET", 9],
    ["an RGROUPS entry", withO(`2 R# 1.5 0 0 0 RGROUPS=(1 ${BIG})`), "V3000 ATOM block", "atom 2", "RGROUPS", 9],
    ["the atom id", T([C, `${BIG} O 1.5 0 0 0`]), "V3000 ATOM block", "atom 2", "id", 9],
    ["the bond id", withBond(`${BIG} 1 1 2`), "V3000 BOND block", "bond 1", "id", 12],
    ["a bond endpoint", withBond(`1 1 1 ${BIG}`), "V3000 BOND block", "bond 1", "second atom", 12],
    ["the bond order", withBond(`1 ${BIG} 1 2`), "V3000 BOND block", "bond 1", "order", 12],
    ["bond CFG", withBond(`1 1 1 2 CFG=${BIG}`), "V3000 BOND block", "bond 1", "CFG", 12],
    ["an ENDPTS entry", withBond(`1 1 1 2 ENDPTS=(2 1 ${BIG})`), "V3000 BOND block", "bond 1", "ENDPTS", 12],
    ["TOPO", withBond(`1 1 1 2 TOPO=${BIG}`), "V3000 BOND block", "bond 1", "TOPO", 12],
    ["COUNTS na", T([C, O], [CO_BOND], 0, `${BIG} 1 0 0 0`), "V3000 CTAB", "COUNTS", "na", 6],
    ["COUNTS nsg", T([C, O], [CO_BOND], 0, `2 1 ${BIG} 0 0`), "V3000 CTAB", "COUNTS", "nsg", 6],
    ["COUNTS REGNO", T([C, O], [CO_BOND], 0, `2 1 0 0 0 REGNO=${BIG}`), "V3000 CTAB", "COUNTS", "REGNO", 6]
  ])("refuses %s beyond the exact integers, naming the field", (_name, text, block, record, name, line) => {
    const value = text.includes(`-${BIG}`) ? `-${BIG}` : BIG;
    const issue = expectRefusal(text, "clipboard.integer_unsafe", unsafe(block, record, name, value));
    expect(issue.line).toBe(line);
  });

  it("refuses the probe bond '1 1 1 9007199254740993' at its atom 9007199254740992, never attaching it", () => {
    const text = T([C, "9007199254740992 O 1.5 0 0 0"], ["1 1 1 9007199254740993"]);
    const issue = expectRefusal(text, "clipboard.integer_unsafe", unsafe("V3000 ATOM block", "atom 2", "id", "9007199254740992"));
    expect(issue).toMatchObject({ line: 9, atom: 2 });
  });

  it("refuses a 400-digit CHG, quoting it capped", () => {
    const digits = "1".repeat(400);
    expectRefusal(withO(`2 O 1.5 0 0 0 CHG=${digits}`), "clipboard.integer_unsafe",
      unsafe("V3000 ATOM block", "atom 2", "CHG", `${"1".repeat(80)}… (400 characters)`));
  });

  it("reads the largest exact integers", () => {
    const rec = record(read(T(["9007199254740991 C 0 0 0 0", "2 O 1.5 0 0 9007199254740991"], ["9007199254740991 1 9007199254740991 2"])));
    expect(rec.graph.atoms.map((atom) => atom.id)).toEqual(["atom_9007199254740991", "atom_002"]);
    expect(rec.atomMaps).toEqual([9007199254740991]);
  });
});

describe("V3000 table: numbers that are not finite", () => {
  it.each([
    ["x", "2 O 1e999 0 0 0", 'its x coordinate "1e999" is not a number'],
    ["y", "2 O 1.5 -1e999 0 0", 'its y coordinate "-1e999" is not a number']
  ])("reads an infinite %s as an unreadable row, as the release reader does", (_name, row, reason) => {
    expectRefusal(withO(row), "clipboard.bond_atom_unreadable", `V3000 bond 1 refers to atom 2, but atom 2's line could not be read: ${reason}.`);
    expectRefusal(T([C, O, `3${row.slice(1)}`], [CO_BOND], 0, "2 1 0 0 0"), "clipboard.atom_coordinate_invalid",
      `V3000 atom 3 has invalid coordinates: ${reason}.`);
  });

  it.each(["2 O 1.5 0 1e999 0", "2 O 1.5 0 1e999"])("refuses an infinite z in %j", (row) => {
    expectRefusal(withO(row), "clipboard.atom_coordinate_invalid", 'V3000 atom 2 has invalid coordinates: its z coordinate "1e999" is not a number.');
  });

  it("refuses CHG=1e999 as no integer charge", () => {
    expectRefusal(withO("2 O 1.5 0 0 0 CHG=1e999"), "clipboard.v3000_chg_invalid", `${P}V3000 atom 2 has an invalid CHG field.`);
  });

  it("caps a long unreadable coordinate in the reason, and reads a 40,000-digit field in linear time", () => {
    const long = "1".repeat(40_000) + "x";
    const started = Date.now();
    expectRefusal(withO(`2 O ${long} 0 0 0`), "clipboard.bond_atom_unreadable",
      `V3000 bond 1 refers to atom 2, but atom 2's line could not be read: its x coordinate "${"1".repeat(80)}… (40001 characters)" is not a number.`);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe("V3000 table: CHG and RGROUPS ranges", () => {
  it.each(["16", "-16", "+99"])("refuses CHG=%s outside -15 to 15", (value) => {
    expectRefusal(withO(`2 O 1.5 0 0 0 CHG=${value}`), "clipboard.v3000_chg_out_of_range",
      `${P}V3000 atom 2 has CHG charge "${value}"; the charge must be an integer from -15 to 15.`);
  });

  it("reads CHG at -15 and 15", () => {
    expect(graphOf(withO("2 O 1.5 0 0 0 CHG=15")).atoms[1]?.formalCharge).toBe(15);
    expect(graphOf(withO("2 O 1.5 0 0 0 CHG=-15")).atoms[1]?.formalCharge).toBe(-15);
  });

  it.each(["(1 33)", "(1 0)", "(2 1 -3)"])("refuses RGROUPS=%s outside R1 to R32", (value) => {
    expectRefusal(withO(`2 R# 1.5 0 0 0 RGROUPS=${value}`), "clipboard.field_invalid",
      `${P}V3000 ATOM block: atom 2 field "RGROUPS" has invalid value "${value}"; it must be an R-group number from 1 to 32.`);
  });

  it("reads RGROUPS=(2 1 32) on R#, and refuses RGROUPS on an atom that is not R#", () => {
    expect(record(read(withO("2 R# 1.5 0 0 0 RGROUPS=(2 1 32)"))).metadata.rGroups).toEqual([{ atom: 2, values: [1, 32] }]);
    expectRefusal(withO("2 O 1.5 0 0 0 RGROUPS=(1 1)"), "clipboard.field_invalid",
      `${P}V3000 ATOM block: atom 2 field "RGROUPS" is allowed only on an R# atom, but atom 2 is O.`);
  });
});

describe("V3000 table: the declared S-groups", () => {
  const sgroup = (nsg: number, ...records: string[]) => {
    const all = T([C, O], [CO_BOND], 0, `2 1 ${nsg} 0 0`).split("\n");
    if (records.length > 0) all.splice(13, 0, "M  V30 BEGIN SGROUP", ...records.map((row) => `M  V30 ${row}`), "M  V30 END SGROUP");
    return all.join("\n");
  };

  it("refuses an nsg with no SGROUP block, naming the COUNTS line", () => {
    const issue = expectRefusal(sgroup(1), "clipboard.count_mismatch",
      "The V3000 counts line declares 1 S-group, but the connection table contains 0 S-groups.");
    expect(issue.line).toBe(6);
  });

  it("refuses S-groups the COUNTS record does not declare, and a miscount", () => {
    expectRefusal(sgroup(0, "1 SUP 0 ATOMS=(1 1)"), "clipboard.count_mismatch",
      "The V3000 counts line declares 0 S-groups, but the connection table contains 1 S-group.");
    expectRefusal(sgroup(3, "1 SUP 0 ATOMS=(1 1)", "2 SUP 0 ATOMS=(1 2)"), "clipboard.count_mismatch",
      "The V3000 counts line declares 3 S-groups, but the connection table contains 2 S-groups.");
  });

  it("hands agreeing S-groups to the hook with nsg", () => {
    const counts: number[] = [];
    const readBlocks: V3000BlockReader = (_kind, _records, context) => {
      counts.push(context.nsg);
      return { warnings: [], frame: {} };
    };
    const text = sgroup(2, "1 SUP 0 ATOMS=(1 1)", "2 SUP 0 ATOMS=(1 2)");
    expect(record(readV3000Table(text.split("\n"), { hasDepth: () => false, readBlocks })).graph.atoms).toHaveLength(2);
    expect(counts).toEqual([2]);
  });
});

describe("V3000 table: BEGIN CTAB inside a container", () => {
  it.each([
    ["RGROUP", ["M  V30 BEGIN RGROUP 1", "M  V30 BEGIN CTAB", "M  V30 COUNTS 1 0 0 0 0", "M  V30 END CTAB", "M  V30 END RGROUP"]],
    ["TEMPLATE", ["M  V30 BEGIN TEMPLATE", "M  V30 TEMPLATE 1 AA/Gly/G", "M  V30 BEGIN CTAB", "M  V30 END CTAB", "M  V30 END TEMPLATE"]]
  ])("refuses a BEGIN CTAB inside %s as the second connection table, never as a block", (_kind, block) => {
    const all = T([C, O], [CO_BOND]).split("\n");
    all.splice(14, 0, ...block);
    const line = 15 + block.indexOf("M  V30 BEGIN CTAB");
    const issue = expectRefusal(all.join("\n"), "clipboard.second_ctab",
      `${P}line ${line} ("M  V30 BEGIN CTAB") starts a second connection table before the first one's M  END.`);
    expect(issue.line).toBe(line);
  });
});

describe("V3000 table: a missing END", () => {
  const without = (line: string) => T([C, O], [CO_BOND]).split("\n").filter((entry) => entry !== line).join("\n");
  const inserted = (at: number, ...added: string[]) => {
    const all = T([C, O], [CO_BOND], 0, "2 1 1 0 0").split("\n");
    all.splice(at, 0, ...added);
    return all.join("\n");
  };

  it("refuses an END BOND where END ATOM belongs as END ATOM missing", () => {
    const text = T([C, O], [CO_BOND]).replace("M  V30 END ATOM", "M  V30 END BOND");
    expectRefusal(text, "clipboard.v3000_end_atom_missing",
      `${P}the V3000 ATOM block opened on line 7 is not closed: M  V30 END ATOM is missing before line 10 ("M  V30 END BOND").`);
  });

  it("refuses a missing END BOND, naming the END CTAB it reached", () => {
    const issue = expectRefusal(without("M  V30 END BOND"), "clipboard.v3000_end_bond_missing",
      `${P}the V3000 BOND block opened on line 11 is not closed: M  V30 END BOND is missing before line 13 ("M  V30 END CTAB").`);
    expect(issue.line).toBe(13);
  });

  it("refuses a missing END CTAB, naming the terminator, never the valid BEGIN BOND", () => {
    const issue = expectRefusal(without("M  V30 END CTAB"), "clipboard.v3000_end_ctab_missing",
      `${P}the V3000 CTAB opened on line 5 is not closed: M  V30 END CTAB is missing before line 14 ("M  END").`);
    expect(issue.line).toBe(14);
    expectRefusal(T([C]).split("\n").filter((entry) => entry !== "M  V30 END CTAB").join("\n"), "clipboard.v3000_end_ctab_missing",
      `${P}the V3000 CTAB opened on line 5 is not closed: M  V30 END CTAB is missing before line 10 ("M  END").`);
  });

  it("refuses an unclosed SGROUP block at the END CTAB it reached, and an unclosed RGROUP at the terminator", () => {
    expectRefusal(inserted(13, "M  V30 BEGIN SGROUP", "M  V30 1 SUP 0 ATOMS=(1 1)"), "clipboard.v3000_end_block_missing",
      `${P}the V3000 SGROUP block opened on line 14 is not closed: M  V30 END SGROUP is missing before line 16 ("M  V30 END CTAB").`);
    expectRefusal(inserted(14, "M  V30 BEGIN RGROUP 1", 'M  V30 RLOGIC 0 0 ""'), "clipboard.v3000_end_block_missing",
      `${P}the V3000 RGROUP block opened on line 15 is not closed: M  V30 END RGROUP is missing before line 17 ("M  END").`);
  });

  it("refuses an END CTAB inside an open SGROUP block though its END SGROUP follows, in the helpers too; END SGROUP then END CTAB frames", () => {
    const text = inserted(13, "M  V30 BEGIN SGROUP", "M  V30 1 SUP 0 ATOMS=(1 1)", "M  V30 END CTAB", "M  V30 END SGROUP");
    const message = `${P}the V3000 SGROUP block opened on line 14 is not closed: M  V30 END SGROUP is missing before line 16 ("M  V30 END CTAB").`;
    expect(expectRefusal(text, "clipboard.v3000_end_block_missing", message).line).toBe(16);
    for (const run of [() => readMolfileCtab(text), () => assertMolfilePasteCounts(text, { atoms: [], bonds: [] })]) {
      expect(helperIssue(run)).toMatchObject({ code: "clipboard.v3000_end_block_missing", line: 16, message });
    }
    const closed = inserted(13, "M  V30 BEGIN SGROUP", "M  V30 1 SUP 0 ATOMS=(1 1)", "M  V30 END SGROUP");
    const ctab = readMolfileCtab(closed);
    expect([ctab.begin, ctab.end]).toEqual([4, 17]);
    expect(ctab.records.slice(-4).map((entry) => [entry.line, entry.text])).toEqual([
      [14, "BEGIN SGROUP"], [15, "1 SUP 0 ATOMS=(1 1)"], [16, "END SGROUP"], [17, "END CTAB"]
    ]);
  });

  it("still refuses a misplaced block record whose END follows as record_unknown", () => {
    const all = T([C, O], [CO_BOND]).split("\n");
    all.splice(8, 0, "M  V30 BEGIN BOND");
    expectRefusal(all.join("\n"), "clipboard.record_unknown",
      `${P}line 9 ("M  V30 BEGIN BOND") is not a listed V3000 CTAB record; the paste was refused rather than dropping it.`);
  });
});

describe("V3000 table: a quote or list left open", () => {
  const open = (line: number, text: string, what: string) =>
    `${P}line ${line}: the V3000 record "${text}" opens a ${what} that is never closed; ` +
    "the paste was refused rather than reading the rest of the record as one value.";

  it("refuses an atom whose REGNO quote never closes, never reading it as neutral O", () => {
    const row = '2 O 1.5 0 0 0 REGNO="12 CHG=-1';
    const issue = expectRefusal(withO(row), "clipboard.v3000_unterminated", open(9, row, "quote"));
    expect(issue).toMatchObject({ line: 9, atom: 2 });
  });

  it("refuses an unterminated quoted atom type and an unterminated list on an atom", () => {
    expectRefusal(withO('2 "O 1.5 0 0 0'), "clipboard.v3000_unterminated", open(9, '2 "O 1.5 0 0 0', "quote"));
    expectRefusal(withO("2 R# 1.5 0 0 0 RGROUPS=(1 1"), "clipboard.v3000_unterminated", open(9, "2 R# 1.5 0 0 0 RGROUPS=(1 1", "parenthesis"));
  });

  it("refuses an unterminated COUNTS REGNO and an unterminated ENDPTS list", () => {
    expectRefusal(T([C, O], [CO_BOND], 0, '2 1 0 0 0 REGNO="unterminated'), "clipboard.v3000_unterminated",
      open(6, 'COUNTS 2 1 0 0 0 REGNO="unterminated', "quote"));
    const issue = expectRefusal(withBond("1 1 1 2 ENDPTS=(2 1 2"), "clipboard.v3000_unterminated", open(12, "1 1 1 2 ENDPTS=(2 1 2", "parenthesis"));
    expect(issue).toMatchObject({ line: 12, bond: 1 });
  });

  it("refuses a quote left open inside a list, never closing the list at the quoted \")\"", () => {
    const row = '2 O 1.5 0 0 0 REGNO=("12) CHG=-1';
    const issue = expectRefusal(withO(row), "clipboard.v3000_unterminated", open(9, row, "quote"));
    expect(issue).toMatchObject({ line: 9, atom: 2 });
    // A field the table reader refuses: the framing helpers hand the record on.
    expect(helperIssue(() => readMolfileCtab(withO(row)))).toBeUndefined();
  });

  it("reads a \")\" inside a closed quote in a list as part of the list, and the fields after it", () => {
    const graph = graphOf(withO('2 O 1.5 0 0 0 REGNO=("1)2" 3) CHG=-1'));
    expect(graph.atoms[1]).toEqual({ id: "atom_002", element: "O", x: 1.5, y: 0, formalCharge: -1 });
    expect(graph.warnings).toEqual([{
      code: "clipboard.presentation_field_not_kept",
      message: 'V3000 ATOM block: atom 2 field REGNO=("1)2" 3) is not kept in the editable molecule.'
    }]);
    expect(record(read(withO('2 R# 1.5 0 0 0 RGROUPS=(2 1 7) REGNO=("a""b)")'))).metadata.rGroups).toEqual([{ atom: 2, values: [1, 7] }]);
  });

  it("still reads closed quotes, doubled quotes and lists", () => {
    expect(graphOf(withO('2 O 1.5 0 0 0 REGNO="1""2" CHG=-1')).atoms[1]?.formalCharge).toBe(-1);
    expect(record(read(withO("2 R# 1.5 0 0 0 RGROUPS=(1 2)"))).metadata.rGroups).toEqual([{ atom: 2, values: [2] }]);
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

/**
 * A framing refusal; record_unknown is one in a V3000 table up to its M  END (the V3000 structure),
 * not after it, and not in a V2000 table (whose property reader refuses an unknown record).
 */
function isFramingRefusal(text: string, issue: ReaderIssue): boolean {
  if (FRAMING_CODES.has(issue.code)) return true;
  if (issue.code !== "clipboard.record_unknown" || detectOutsideMolfileFormat(text) !== "molfile-v3000") return false;
  const end = text.split("\n").findIndex((line) => line.trim() === "M  END");
  return end !== -1 && (issue.line ?? Infinity) <= end + 1;
}

const MIN_FRAMING_FIXTURES = 25;

type FramingFixture = { name: string; code: string; line: number; lines: readonly string[] };

/**
 * The framing refusal fixtures of this file, built before any test runs: the refusal the full
 * reader gives each (code and 1-based line), which readMolfileCtab and assertMolfilePasteCounts
 * must give too. The cases above read the same texts; the parity check below runs on this list
 * alone (with `-t`) as well as with every text they read.
 */
const FRAMING_FIXTURES: readonly FramingFixture[] = [
  { name: "refuses a line that is no M  V30 record inside the CTAB, naming it", code: "clipboard.record_unknown", line: 9, lines: [
    ...HEAD,
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "plain text",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 END CTAB",
    "M  END"
  ] },
  { name: "still refuses a misplaced block record whose END follows as record_unknown", code: "clipboard.record_unknown", line: 9, lines: [
    ...HEAD,
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 BEGIN BOND",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 END CTAB",
    "M  END"
  ] },
  { name: "refuses a second COUNTS as record_unknown", code: "clipboard.record_unknown", line: 7, lines: [
    ...HEAD,
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 END CTAB",
    "M  END"
  ] },
  { name: "refuses a bond block before the atom block as record_unknown", code: "clipboard.record_unknown", line: 7, lines: [
    ...HEAD,
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN BOND",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 END CTAB",
    "M  END"
  ] },
  { name: "refuses a second atom block as record_unknown", code: "clipboard.record_unknown", line: 11, lines: [
    ...HEAD,
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 END CTAB",
    "M  END"
  ] },
  { name: "refuses an unknown record in the CTAB after the blocks as record_unknown", code: "clipboard.record_unknown", line: 14, lines: [
    ...HEAD,
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 FOO 1",
    "M  V30 END CTAB",
    "M  END"
  ] },
  { name: "refuses an unknown record after END CTAB as record_unknown", code: "clipboard.record_unknown", line: 15, lines: [
    ...HEAD,
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 END CTAB",
    "M  V30 FOO 1",
    "M  END"
  ] },
  { name: "refuses a bond block after a container as record_unknown", code: "clipboard.record_unknown", line: 13, lines: [
    ...HEAD,
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN SGROUP",
    "M  V30 END SGROUP",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 END CTAB",
    "M  END"
  ] },
  { name: "refuses a table whose atom block never ends, naming the missing END ATOM and its BEGIN ATOM", code: "clipboard.v3000_end_atom_missing", line: 10, lines: [
    ...HEAD,
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 END CTAB",
    "M  END"
  ] },
  { name: "refuses a second BEGIN CTAB (14)", code: "clipboard.second_ctab", line: 15, lines: [
    ...HEAD,
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 END CTAB",
    "M  V30 BEGIN CTAB",
    "M  END"
  ] },
  { name: "refuses a second BEGIN CTAB (13)", code: "clipboard.second_ctab", line: 14, lines: [
    ...HEAD,
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 BEGIN CTAB",
    "M  V30 END CTAB",
    "M  END"
  ] },
  { name: "refuses a second BEGIN CTAB (8)", code: "clipboard.second_ctab", line: 9, lines: [
    ...HEAD,
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 BEGIN CTAB",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 END CTAB",
    "M  END"
  ] },
  { name: "refuses a counts line after END CTAB as multiple tables", code: "clipboard.multiple_ctabs", line: 15, lines: [
    ...HEAD,
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 END CTAB",
    "  1  0  0  0  0  0  0  0  0  0999 V2000",
    "M  END"
  ] },
  { name: "refuses a single-space M END before a later table", code: "clipboard.v2000_end_invalid", line: 15, lines: [
    ...HEAD,
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 END CTAB",
    "M END",
    "t",
    "  ChemDraft",
    "",
    "  0  0  0     0  0            999 V3000",
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 1 0 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 END ATOM",
    "M  V30 END CTAB",
    "M  END"
  ] },
  { name: "(d) refuses a V2000 row followed by \"M  V30 BEGIN CTAB\" and a V3000 table, never mapping 5", code: "clipboard.multiple_ctabs", line: 6, lines: [
    "",
    "",
    "",
    "  1  0  0  0  0  0  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  5  0  0",
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 1 0 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 O 0 0 0 7",
    "M  V30 END ATOM",
    "M  V30 END CTAB",
    "M  END"
  ] },
  { name: "refuses an atom record between the outer counts line and BEGIN CTAB, naming its line", code: "clipboard.v3000_record_before_ctab", line: 5, lines: [
    ...HEAD,
    "M  V30 99 N 9 9 0 0 CHG=1",
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 END CTAB",
    "M  END"
  ] },
  { name: "refuses a COUNTS record between the outer counts line and BEGIN CTAB, naming its line", code: "clipboard.v3000_record_before_ctab", line: 5, lines: [
    ...HEAD,
    "M  V30 COUNTS 1 0 0 0 0",
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 END CTAB",
    "M  END"
  ] },
  { name: "refuses an indented record between the outer counts line and BEGIN CTAB, naming its line", code: "clipboard.v3000_record_before_ctab", line: 5, lines: [
    ...HEAD,
    "  M  V30 99 N 9 9 0 0",
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 END CTAB",
    "M  END"
  ] },
  { name: "refuses an M  V30 record further up, after a blank line, too", code: "clipboard.v3000_record_before_ctab", line: 5, lines: [
    ...HEAD,
    "M  V30 99 N 9 9 0 0 CHG=1",
    "",
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 END CTAB",
    "M  END"
  ] },
  { name: "refuses the outer counts line \"not a counts line V3000\"", code: "clipboard.v3000_counts_line_invalid", line: 4, lines: [
    "t",
    "  ChemDraft",
    "",
    "not a counts line V3000",
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 END CTAB",
    "M  END"
  ] },
  { name: "refuses the outer counts line \"  0  0  x  V3000\"", code: "clipboard.v3000_counts_line_invalid", line: 4, lines: [
    "t",
    "  ChemDraft",
    "",
    "  0  0  x  V3000",
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 END CTAB",
    "M  END"
  ] },
  { name: "refuses the outer counts line \"V3000\"", code: "clipboard.v3000_counts_line_invalid", line: 4, lines: [
    "t",
    "  ChemDraft",
    "",
    "V3000",
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 END CTAB",
    "M  END"
  ] },
  { name: "refuses a BEGIN CTAB inside RGROUP as the second connection table, never as a block", code: "clipboard.second_ctab", line: 16, lines: [
    ...HEAD,
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 END CTAB",
    "M  V30 BEGIN RGROUP 1",
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 1 0 0 0 0",
    "M  V30 END CTAB",
    "M  V30 END RGROUP",
    "M  END"
  ] },
  { name: "refuses a BEGIN CTAB inside TEMPLATE as the second connection table, never as a block", code: "clipboard.second_ctab", line: 17, lines: [
    ...HEAD,
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 END CTAB",
    "M  V30 BEGIN TEMPLATE",
    "M  V30 TEMPLATE 1 AA/Gly/G",
    "M  V30 BEGIN CTAB",
    "M  V30 END CTAB",
    "M  V30 END TEMPLATE",
    "M  END"
  ] },
  { name: "refuses an END BOND where END ATOM belongs as END ATOM missing", code: "clipboard.v3000_end_atom_missing", line: 10, lines: [
    ...HEAD,
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END BOND",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 END CTAB",
    "M  END"
  ] },
  { name: "refuses a missing END BOND, naming the END CTAB it reached", code: "clipboard.v3000_end_bond_missing", line: 13, lines: [
    ...HEAD,
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END CTAB",
    "M  END"
  ] },
  { name: "refuses a missing END CTAB, naming the terminator, never the valid BEGIN BOND", code: "clipboard.v3000_end_ctab_missing", line: 14, lines: [
    ...HEAD,
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  END"
  ] },
  { name: "refuses a missing END CTAB, naming the terminator, never the valid BEGIN BOND (2)", code: "clipboard.v3000_end_ctab_missing", line: 10, lines: [
    ...HEAD,
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 1 0 0 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 END ATOM",
    "M  END"
  ] },
  { name: "refuses an unclosed SGROUP block at the END CTAB it reached, and an unclosed RGROUP at the terminator", code: "clipboard.v3000_end_block_missing", line: 16, lines: [
    ...HEAD,
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 1 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 BEGIN SGROUP",
    "M  V30 1 SUP 0 ATOMS=(1 1)",
    "M  V30 END CTAB",
    "M  END"
  ] },
  { name: "refuses an unclosed SGROUP block at the END CTAB it reached, and an unclosed RGROUP at the terminator (2)", code: "clipboard.v3000_end_block_missing", line: 17, lines: [
    ...HEAD,
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 2 1 1 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 C 0 0 0 0",
    "M  V30 2 O 1.5 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN BOND",
    "M  V30 1 1 1 2",
    "M  V30 END BOND",
    "M  V30 END CTAB",
    "M  V30 BEGIN RGROUP 1",
    "M  V30 RLOGIC 0 0 \"\"",
    "M  END"
  ] },
  // END CTAB inside an open SGROUP block, though an END SGROUP follows it.
  { name: "refuses an END CTAB inside an open SGROUP block whose END SGROUP follows, naming the END CTAB", code: "clipboard.v3000_end_block_missing", line: 12, lines: [
    ...HEAD,
    "M  V30 BEGIN CTAB",
    "M  V30 COUNTS 1 0 1 0 0",
    "M  V30 BEGIN ATOM",
    "M  V30 1 O 0 0 0 0",
    "M  V30 END ATOM",
    "M  V30 BEGIN SGROUP",
    "M  V30 1 SUP 0 ATOMS=(1 1)",
    "M  V30 END CTAB",
    "M  V30 END SGROUP",
    "M  V30 END CTAB",
    "M  END"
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
