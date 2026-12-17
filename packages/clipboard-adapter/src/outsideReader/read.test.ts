import { describe, expect, it } from "vitest";
import { readOutsideMolfileGraph } from "./api";
import { OutsideReaderError } from "./issues";
import { buildOutsideMolRecord, outsideRecordFormat, placeholderDepthTable, readOutsideMolText } from "./read";
import { emptyFrameFacts, type OutsideReadResult, type ReaderIssue } from "./result";

// Only lasting results are pinned here: these tests must still pass when the V2000, V3000, SD
// and RXN table readers land. The exceptions are marked transitional and name the package that
// replaces them.

const X = [
  "chlorine",
  "  ChemDraft         2D",
  "",
  "  0  0  0     0  0            999 V3000",
  "M  V30 BEGIN CTAB",
  "M  V30 COUNTS 1 0 0 0 0",
  "M  V30 BEGIN ATOM",
  "M  V30 1 Cl 0 0 0 0",
  "M  V30 END ATOM",
  "M  V30 END CTAB",
  "M  END"
];

const METHANOL = [
  "methanol",
  "  ChemDraft         2D",
  "",
  "  2  1  0  0  0  0  0  0  0  0999 V2000",
  "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
  "  1  2  1  0  0  0  0",
  "M  END"
];

const RXN = ["$RXN", "", "  ChemDraft", "", "  1  1", "$MOL", ...METHANOL, "$MOL", ...METHANOL].join("\n");
const SDF = [...METHANOL, "> <NAME>", "methanol", "", "$$$$", ...METHANOL, "$$$$", ""].join("\n");

function refusal(result: OutsideReadResult): ReaderIssue {
  if (result.kind !== "refusal") throw new Error(`expected a refusal, got ${result.kind}`);
  return result.issue;
}

/** What the call throws; fails the test when it returns. */
function thrown(call: () => unknown): unknown {
  try {
    call();
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to throw");
}

function expectWellFormed(result: OutsideReadResult): void {
  if (result.kind === "refusal") expect(result.issue.message).toBe(result.issue.prefix + result.issue.detail);
}

describe("readOutsideMolText", () => {
  it("refuses prose with the release text", () => {
    const issue = refusal(readOutsideMolText("just some prose\nabout a V3000 spectrometer\n"));
    expect(issue.code).toBe("clipboard.not_molfile");
    expect(issue.prefix).toBe("");
    expect(issue.message).toBe("Clipboard text is not a supported V2000 or V3000 molfile.");
  });

  it.each([
    ["a continuation not followed by an M  V30 line", [...X.slice(0, 5), "M  V30 COUNTS 2 -", "plain text", ...X.slice(6)], "clipboard.v3000_continuation"],
    ["an indented M  V30 line", [...X.slice(0, 8), "  M  V30 2 F 1.5 0 0 0", ...X.slice(8)], "clipboard.v3000_indented_record"],
    ["trailing text after M  END", [...X, "chlorine"], "clipboard.record_unknown"]
  ])("refuses %s", (_name, lines, code) => {
    const result = readOutsideMolText(lines.join("\n"));
    expect(refusal(result).code).toBe(code);
    expectWellFormed(result);
  });

  it.each([
    ["a malformed terminator", [...X.slice(0, 10), " M END "], 11, " M END"],
    ["a missing terminator", X.slice(0, 10), 10, "M  V30 END CTAB"]
  ])("refuses %s, naming its line", (_name, lines, n, quoted) => {
    const result = readOutsideMolText(lines.join("\n"));
    const issue = refusal(result);
    expect(issue.code).toBe("clipboard.v2000_end_invalid");
    expect(issue.detail).toBe(
      `line ${n} ("${quoted}") is not the M  END terminator (written "M  END", with two spaces); the connection table is not read past it.`
    );
    expectWellFormed(result);
  });

  it("refuses a length-prefixed stream for its control characters, naming line 1", () => {
    const stream = METHANOL.filter((line) => line !== "")
      .map((line) => "\0" + String.fromCharCode(line.length) + line)
      .join("");
    const result = readOutsideMolText(stream);
    const issue = refusal(result);
    expect(issue.code).toBe("clipboard.outside_control_characters");
    expect(issue.line).toBe(1);
    expectWellFormed(result);
  });

  it("refuses a newline-delimited V2000 molfile with an interior control character, naming its line", () => {
    const clean = METHANOL.join("\n");
    const dirty = ["meth\u0005anol", ...METHANOL.slice(1)].join("\n");
    const result = readOutsideMolText(dirty);
    const issue = refusal(result);
    expect(issue.code).toBe("clipboard.outside_control_characters");
    expect(issue.line).toBe(1);
    expectWellFormed(result);
    expect(outsideRecordFormat(dirty)).toBeUndefined();
    expect(outsideRecordFormat(clean)).toBe("molfile-v2000");
  });

  it.each([
    ["V2000", METHANOL.join("\n")],
    ["V2000 with CRLF", METHANOL.join("\r\n")]
  ])("reads %s text as a MOL record", (_name, text) => {
    const result = readOutsideMolText(text);
    expect(result.kind === "refusal" ? result.issue.message : result.kind).toBe("mol");
  });

  it.each([
    ["V3000", X.join("\n")],
    ["RXN", RXN],
    ["SD", SDF]
  ])("does not refuse %s text as not a molfile", (_name, text) => {
    const result = readOutsideMolText(text);
    expect(result.kind === "refusal" && result.issue.code).not.toBe("clipboard.not_molfile");
    expectWellFormed(result);
  });

  it("reads V2000 with CRLF line ends as the same record as with LF", () => {
    const crlf = readOutsideMolText(METHANOL.join("\r\n"));
    const lf = readOutsideMolText(METHANOL.join("\n"));
    if (crlf.kind !== "mol" || lf.kind !== "mol") throw new Error(`expected MOL records, got ${crlf.kind} and ${lf.kind}`);
    expect(crlf.record.graph).toEqual(lf.record.graph);
    expect(crlf.record.graph.atoms).toEqual([
      { id: "atom_001", element: "C", x: 0, y: 0, formalCharge: 0 },
      { id: "atom_002", element: "O", x: 1.5, y: 0, formalCharge: 0 }
    ]);
    expect(crlf.record.graph.bonds).toEqual([{ id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" }]);
    expect(crlf.record.graph.warnings).toEqual([]);
  });

  it("reads a V3000 molfile titled '123 V2000' as V3000, never refusing its line 1", () => {
    const text = ["123 V2000", ...X.slice(1)].join("\n");
    expect(outsideRecordFormat(text)).toBe("molfile-v3000");
    const result = readOutsideMolText(text);
    if (result.kind !== "mol") throw new Error(`expected a MOL record, got ${result.kind}`);
    expect(result.record.graph.atoms.map((atom) => [atom.element, atom.formalCharge])).toEqual([["Cl", 0]]);
    expect(result.record.graph.bonds).toHaveLength(0);
  });

  it("takes a title that is a standard V2000 counts line as the counts line, so a V3000 record under it is refused as V2000", () => {
    // The counts line is found by position only: line 1, being the standard tagged counts line, is
    // a headerless table's counts line, and its version columns say V2000.
    const text = ["  2  1  0  0  0  0  0  0  0  0999 V2000", ...X.slice(1)].join("\n");
    expect(outsideRecordFormat(text)).toBe("molfile-v2000");
    const issue = refusal(readOutsideMolText(text));
    expect(issue.code).toBe("clipboard.v2000_blank_declared_row");
    expect(issue.message).toBe("MOL paste refused: the counts line declares 2 atoms but only 1 atom rows were read.");
    expect(issue.line).toBe(3);
  });

  it.each([
    ["a blank line 4", ["123 V2000", "  ChemDraft", "", "", "M  END"]],
    ["an M  END line 4", ["123 V2000", "  ChemDraft", "", "M  END"]]
  ])("refuses the title '123 V2000' over %s as a missing counts line, naming line 4", (_name, lines) => {
    const issue = refusal(readOutsideMolText(lines.join("\n")));
    expect(issue.code).toBe("clipboard.v2000_counts_missing");
    expect(issue.message).toBe("V2000 molfile is missing its atom/bond counts line.");
    expect(issue.line).toBe(4);
  });

  it("refuses prose whose line 4 starts with two fixed-column counts as no molfile", () => {
    const text = "Notes\n2026\n\n  2  1 apples and oranges were bought";
    expect(outsideRecordFormat(text)).toBeUndefined();
    const issue = refusal(readOutsideMolText(text));
    expect(issue.code).toBe("clipboard.not_molfile");
    expect(issue.message).toBe("Clipboard text is not a supported V2000 or V3000 molfile.");
  });

  it("refuses an untagged counts line with no other MOL evidence as no molfile", () => {
    const text = "title\nprogram\ncomment\n  1  0\n";
    expect(outsideRecordFormat(text)).toBeUndefined();
    const issue = refusal(readOutsideMolText(text));
    expect(issue.code).toBe("clipboard.not_molfile");
    expect(issue.message).toBe("Clipboard text is not a supported V2000 or V3000 molfile.");
    // A complete untagged fixed-column table is still read.
    const untagged = ["methanol", "  ChemDraft", "", "  2  1", ...METHANOL.slice(4)].join("\n");
    expect(outsideRecordFormat(untagged)).toBe("molfile-v2000");
    expect(readOutsideMolText(untagged).kind).toBe("mol");
  });

  it("reads a V2000 methanol table as a MOL record", () => {
    const result = readOutsideMolText(METHANOL.join("\n"));
    if (result.kind !== "mol") throw new Error(`expected a MOL record, got ${result.kind}`);
    expect(result.record.format).toBe("molfile-v2000");
    expect(result.record.graph.atoms.map((atom) => atom.element)).toEqual(["C", "O"]);
    expect(result.record.graph.bonds).toHaveLength(1);
    expect(result.record.graph.warnings).toEqual([]);
  });

  it("reads without options, and with a depth rule", () => {
    const flat = readOutsideMolText(METHANOL.join("\n"));
    if (flat.kind !== "mol") throw new Error(`expected a MOL record, got ${flat.kind}`);
    expect(flat.record.depth).toBe(false);
    expect(flat.record.depthGraph).toBeUndefined();
    const deep = readOutsideMolText(METHANOL.join("\n"), { hasDepth: () => true });
    if (deep.kind !== "mol") throw new Error(`expected a MOL record, got ${deep.kind}`);
    expect(deep.record.depth).toBe(true);
    expect(deep.record.depthGraph?.atoms.map((atom) => atom.z)).toEqual([0, 0]);
    expect(readOutsideMolfileGraph(METHANOL.join("\n")).atoms.map((atom) => atom.z)).toEqual([undefined, undefined]);
    expect(readOutsideMolfileGraph(METHANOL.join("\n"), { includeZ: true }).atoms.map((atom) => atom.z)).toEqual([0, 0]);
  });
});

describe("outsideRecordFormat", () => {
  it("gives the format the table choice picks", () => {
    expect(outsideRecordFormat(X.join("\n"))).toBe("molfile-v3000");
    expect(outsideRecordFormat(["0 0", ...X.slice(4)].join("\n"))).toBe("molfile-v3000");
    expect(outsideRecordFormat(METHANOL.join("\n"))).toBe("molfile-v2000");
    expect(outsideRecordFormat(SDF)).toBe("molfile-v2000");
  });

  it("gives undefined for prose and RXN text", () => {
    expect(outsideRecordFormat("just some prose")).toBeUndefined();
    expect(outsideRecordFormat(RXN)).toBeUndefined();
    expect(outsideRecordFormat(`  ${RXN}`)).toBeUndefined();
  });
});

// Transitional: the placeholder depth table lives until P-07 (V3000 blocks and depth) composes
// the real one, and these two tests go with it.
describe("buildOutsideMolRecord", () => {
  it("adds the line offset and a placeholder depth table", () => {
    const graph = { format: "molfile-v2000" as const, atoms: [], bonds: [], warnings: [] };
    const record = buildOutsideMolRecord({
      format: "molfile-v2000",
      text: METHANOL.join("\n"),
      graph,
      depth: false,
      atomMaps: [],
      metadata: { rGroups: [], aliases: [] },
      frame: emptyFrameFacts(),
      ctab: { begin: 3, end: 7, records: [] }
    });
    expect(record.lineOffset).toBe(0);
    expect(record.graph).toBe(graph);
    expect(record.table).toMatchObject({
      format: "molfile-v2000",
      atoms: [],
      bonds: [],
      unreadRecords: true,
      countMismatch: false,
      source: undefined
    });
  });

  it("refuses the stereo witness of the placeholder table", () => {
    const table = placeholderDepthTable("molfile-v3000");
    for (const call of [() => table.stereoWitness(), () => table.stereoWitness(1)]) {
      const error = thrown(call);
      expect(error).toBeInstanceOf(OutsideReaderError);
      expect((error as OutsideReaderError).issue.code).toBe("clipboard.outside_reader_incomplete");
      expect((error as OutsideReaderError).issue.detail).toBe("the strict MOL reader cannot read checked 3D paste yet.");
    }
  });
});
