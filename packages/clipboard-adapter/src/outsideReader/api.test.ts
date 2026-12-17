import { describe, expect, it } from "vitest";
import { assertMolfilePasteCounts, detectOutsideMolfileFormat, readMolfileCtab, readOutsideMolfileGraph, readOutsideMolText } from "./api";
import { OutsideReaderError } from "./issues";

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
const PROSE = "just some prose\nabout molfiles\n";

function thrown(run: () => unknown): OutsideReaderError {
  try {
    run();
  } catch (error) {
    if (error instanceof OutsideReaderError) return error;
    throw error;
  }
  throw new Error("expected an OutsideReaderError");
}

describe("readOutsideMolfileGraph", () => {
  it("throws a framing refusal as an OutsideReaderError carrying the issue", () => {
    const text = [...X.slice(0, 5), "M  V30 COUNTS 2 -", "plain text", ...X.slice(6)].join("\n");
    const error = thrown(() => readOutsideMolfileGraph(text));
    expect(error.issue.code).toBe("clipboard.v3000_continuation");
    expect(error.message).toBe(error.issue.message);
    expect(error.message).toBe(
      'MOL paste refused: line 6 ends with "-", continuing a V3000 record, but the next line, line 7 ("plain text"), is not an M  V30 line.'
    );
  });

  it.each([
    ["prose", PROSE],
    ["RXN text", RXN],
    ["RXN text after blank lines and spaces", `\n\n   ${RXN}`],
    ["RXN text with CRLF", RXN.replace(/\n/g, "\r\n")]
  ])("refuses %s as not a molfile", (_name, text) => {
    for (const includeZ of [false, true]) {
      const error = thrown(() => readOutsideMolfileGraph(text, { includeZ }));
      expect(error.issue.code).toBe("clipboard.not_molfile");
      expect(error.message).toBe("Clipboard text is not a supported V2000 or V3000 molfile.");
    }
  });

  it("names each R-group number the graph cannot hold, flat and with depth, and keeps it in the record's metadata", () => {
    const rSharp = [...X.slice(0, 5), "M  V30 COUNTS 2 0 0 0 0", "M  V30 BEGIN ATOM", "M  V30 1 Cl 0 0 0 0",
      "M  V30 2 R# 1.5 0 0 0 RGROUPS=(1 7)", ...X.slice(8)].join("\n");
    const warning = {
      code: "clipboard.rgroup_not_kept",
      message: "V3000 atom 2 has R-group 7; the R-group number is not kept in the editable molecule."
    };
    const flat = readOutsideMolfileGraph(rSharp);
    expect(flat.atoms.map((atom) => atom.element)).toEqual(["Cl", "R#"]);
    expect(flat.warnings).toEqual([warning]);
    const depth = readOutsideMolfileGraph(rSharp, { includeZ: true });
    expect(depth.atoms[1]).toMatchObject({ element: "R#", z: 0 });
    expect(depth.warnings).toEqual([warning]);
    const full = readOutsideMolText(rSharp);
    if (full.kind !== "mol") throw new Error(`expected a MOL record, got ${full.kind}`);
    expect(full.record.metadata.rGroups).toEqual([{ atom: 2, values: [7] }]);
    expect(full.record.graph.warnings).toEqual([]);
    // Several numbers, and the V2000 M  RGP record.
    const several = rSharp.replace("RGROUPS=(1 7)", "RGROUPS=(2 1 32)");
    expect(readOutsideMolfileGraph(several).warnings.map((entry) => entry.message)).toEqual([
      "V3000 atom 2 has R-groups 1, 32; the R-group number is not kept in the editable molecule."
    ]);
    const v2000 = [...METHANOL.slice(0, 4), METHANOL[4], METHANOL[5]!.replace(" O  ", " R# "), METHANOL[6], "M  RGP  1   2   3", "M  END"].join("\n");
    expect(readOutsideMolfileGraph(v2000).warnings).toEqual([{
      code: "clipboard.rgroup_not_kept",
      message: "V2000 atom 2 has R-group 3; the R-group number is not kept in the editable molecule."
    }]);
    expect(readOutsideMolfileGraph(METHANOL.join("\n")).warnings).toEqual([]);
  });

  it("re-exports the read entry", () => {
    expect(readOutsideMolText(PROSE)).toMatchObject({ kind: "refusal", issue: { code: "clipboard.not_molfile" } });
  });
});

describe("detectOutsideMolfileFormat", () => {
  it("detects V3000 for the chlorine and the headerless V3000", () => {
    expect(detectOutsideMolfileFormat(X.join("\n"))).toBe("molfile-v3000");
    expect(detectOutsideMolfileFormat(["0 0", ...X.slice(4)].join("\n"))).toBe("molfile-v3000");
  });

  it("detects V2000 for a tagged methanol, also when its alias text reads M  V30 BEGIN CTAB", () => {
    expect(detectOutsideMolfileFormat(METHANOL.join("\n"))).toBe("molfile-v2000");
    const aliased = [...METHANOL.slice(0, 7), "A    1", "M  V30 BEGIN CTAB", "M  END"].join("\n");
    expect(detectOutsideMolfileFormat(aliased)).toBe("molfile-v2000");
  });

  it("gives undefined for prose and RXN text", () => {
    expect(detectOutsideMolfileFormat(PROSE)).toBeUndefined();
    expect(detectOutsideMolfileFormat(RXN)).toBeUndefined();
  });
});

describe("readMolfileCtab", () => {
  it("gives the V3000 table's place and joined records, without M  V30, blank and prefix-only lines none", () => {
    const text = [...X.slice(0, 7), "M  V30 1 Cl 0 0 0 0 -", "M  V30 CHG=-1", "", "M  V30", ...X.slice(8)].join("\n");
    const ctab = readMolfileCtab(text);
    expect(ctab.format).toBe("molfile-v3000");
    expect([ctab.begin, ctab.end]).toEqual([4, 13]);
    expect(ctab.records.map((record) => [record.line, record.text])).toEqual([
      [6, "COUNTS 1 0 0 0 0"], [7, "BEGIN ATOM"], [8, "1 Cl 0 0 0 0 CHG=-1"], [12, "END ATOM"], [13, "END CTAB"]
    ]);
  });

  it("gives the V2000 table's place and verbatim records, the text after an alias record as data", () => {
    const text = [...METHANOL.slice(0, 7), "A    1", "M  V30 BEGIN CTAB", "M  END"].join("\n");
    const ctab = readMolfileCtab(text);
    expect(ctab.format).toBe("molfile-v2000");
    expect([ctab.begin, ctab.end]).toEqual([3, 9]);
    expect(ctab.records.map((record) => record.text)).toEqual([...METHANOL.slice(4, 7), "A    1", "M  V30 BEGIN CTAB"]);
    expect(ctab.records.at(-1)).toEqual({ line: 9, text: "M  V30 BEGIN CTAB", data: true });
  });

  it("runs framing only: a count or field the reader refuses is no refusal here", () => {
    const text = [...X.slice(0, 5), "M  V30 COUNTS 3 0 0 0 0", "M  V30 BEGIN ATOM", "M  V30 1 Cl 0 0 0 0 CHG=+x", ...X.slice(8)].join("\n");
    expect(readMolfileCtab(text).records).toHaveLength(5);
  });

  it("throws framing refusals as OutsideReaderErrors", () => {
    const continued = [...X.slice(0, 5), "M  V30 COUNTS 2 -", "plain text", ...X.slice(6)].join("\n");
    expect(thrown(() => readMolfileCtab(continued)).issue.code).toBe("clipboard.v3000_continuation");
    const indented = [...X.slice(0, 8), "  M  V30 2 F 1.5 0 0 0", ...X.slice(8)].join("\n");
    expect(thrown(() => readMolfileCtab(indented)).issue.code).toBe("clipboard.v3000_indented_record");
    const singleSpace = [...METHANOL.slice(0, 7), "M END"].join("\n");
    expect(thrown(() => readMolfileCtab(singleSpace)).message).toBe(
      'MOL paste refused: line 8 ("M END") is not the M  END terminator (written "M  END", with two spaces); the connection table is not read past it.'
    );
    expect(thrown(() => readMolfileCtab(PROSE)).issue.code).toBe("clipboard.not_molfile");
    expect(thrown(() => readMolfileCtab(RXN)).issue.code).toBe("clipboard.not_molfile");
  });

  it("refuses SD text with the internal refusal until the SD package reads it", () => {
    const error = thrown(() => readMolfileCtab([...METHANOL, "$$$$", ""].join("\n")));
    expect(error.issue).toMatchObject({ code: "clipboard.outside_reader_incomplete", detail: "the strict MOL reader cannot read SD records yet." });
  });
});

describe("assertMolfilePasteCounts", () => {
  it("passes equal counts, whichever reader built the molecule", () => {
    expect(() => assertMolfilePasteCounts(X.join("\n"), { atoms: [1], bonds: [] })).not.toThrow();
    expect(() => assertMolfilePasteCounts(METHANOL.join("\n"), { atoms: ["C", "O"], bonds: ["C-O"] })).not.toThrow();
  });

  it("throws the count text for unequal counts", () => {
    expect(thrown(() => assertMolfilePasteCounts(X.join("\n"), { atoms: [1, 2], bonds: [1] })).message)
      .toBe("The V3000 counts line declares 1 atom and 0 bonds, but the paste produced 2 atoms and 1 bond.");
    const error = thrown(() => assertMolfilePasteCounts(METHANOL.join("\n"), { atoms: [1], bonds: [] }));
    expect(error.issue.code).toBe("clipboard.count_mismatch");
    expect(error.message).toBe("The V2000 counts line declares 2 atoms and 1 bond, but the paste produced 1 atom and 0 bonds.");
  });

  it("throws the framing and COUNTS refusals", () => {
    const indented = [...X.slice(0, 8), "\tM  V30 2 F 1.5 0 0 0", ...X.slice(8)].join("\n");
    expect(thrown(() => assertMolfilePasteCounts(indented, { atoms: [1], bonds: [] })).issue.code).toBe("clipboard.v3000_indented_record");
    const badCounts = X.join("\n").replace("COUNTS 1 0 0 0 0", "COUNTS x 0 0 0 0");
    expect(thrown(() => assertMolfilePasteCounts(badCounts, { atoms: [1], bonds: [] })).message)
      .toBe('MOL paste refused: V3000 CTAB: COUNTS field "na" has invalid value "x"; it must be an integer.');
    const noCounts = X.join("\n").replace("M  V30 COUNTS 1 0 0 0 0\n", "");
    expect(thrown(() => assertMolfilePasteCounts(noCounts, { atoms: [1], bonds: [] })).issue.code).toBe("clipboard.record_unknown");
  });
});

describe("readMolfileCtab and assertMolfilePasteCounts agree with the full reader", () => {
  // v2000Table.test.ts: an Stext entry whose text line says M  END; the real terminator follows a charge.
  const STEXT = [
    "methanol", "  ChemDraft         2D", "",
    "  2  1  0  0  0  1  0  0  0  0999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
    "  1  2  1  0  0  0  0",
    "    1.0000    2.0000",
    "M  END",
    "M  CHG  1   1   1",
    "M  END"
  ];

  it("takes an Stext text line that says M  END for text, as the table reader does", () => {
    const text = STEXT.join("\n");
    const graph = readOutsideMolfileGraph(text);
    expect(graph.atoms.map((atom) => [atom.element, atom.formalCharge])).toEqual([["C", 1], ["O", 0]]);
    const ctab = readMolfileCtab(text);
    expect([ctab.begin, ctab.end]).toEqual([3, 10]);
    expect(ctab.records.map((record) => [record.line, record.text, record.data ?? false])).toEqual([
      [5, STEXT[4], false], [6, STEXT[5], false], [7, STEXT[6], false],
      [8, "    1.0000    2.0000", false], [9, "M  END", true], [10, "M  CHG  1   1   1", false]
    ]);
    expect(() => assertMolfilePasteCounts(text, graph)).not.toThrow();
    expect(thrown(() => assertMolfilePasteCounts(text, { atoms: [1], bonds: [1] })).message)
      .toBe("The V2000 counts line declares 2 atoms and 1 bond, but the paste produced 1 atom and 1 bond.");
  });

  it("refuses that record with its real terminator removed, with the full reader's Stext count refusal", () => {
    const text = STEXT.slice(0, -1).join("\n");
    const message = "V2000 header: counts line field sss declares 1 Stext entry (2 lines, two per entry) but only 1 line remains " +
      "before M  END; the counts must agree.";
    const full = readOutsideMolText(text);
    expect(full.kind === "refusal" ? [full.issue.code, full.issue.message] : full.kind).toEqual(["clipboard.count_entries", message]);
    for (const run of [() => readMolfileCtab(text), () => assertMolfilePasteCounts(text, { atoms: [1, 2], bonds: [1] })]) {
      const error = thrown(run);
      expect(error.issue).toMatchObject({ code: "clipboard.count_entries", line: 4 });
      expect(error.message).toBe(message);
    }
  });

  it("refuses an M  V30 record before BEGIN CTAB and an outer counts line that is none, as the table reader does", () => {
    const record = [...X.slice(0, 4), "M  V30 99 N 9 9 0 0 CHG=1", ...X.slice(4)].join("\n");
    const message = 'MOL paste refused: line 5 ("M  V30 99 N 9 9 0 0 CHG=1") is an M  V30 record before M  V30 BEGIN CTAB; it is neither read nor skipped.';
    for (const run of [() => readOutsideMolfileGraph(record), () => readMolfileCtab(record), () => assertMolfilePasteCounts(record, { atoms: [1], bonds: [] })]) {
      const error = thrown(run);
      expect(error.issue).toMatchObject({ code: "clipboard.v3000_record_before_ctab", line: 5 });
      expect(error.message).toBe(message);
    }
    const counts = X.join("\n").replace("  0  0  0     0  0            999 V3000", "not a counts line V3000");
    for (const run of [() => readOutsideMolfileGraph(counts), () => readMolfileCtab(counts)]) {
      expect(thrown(run).message).toBe('MOL paste refused: line 4 ("not a counts line V3000") is not a V3000 counts line: it must hold only integers, then V3000.');
    }
  });

  /** The full reader's refusal of the text: code, line and message. */
  function fullRefusal(text: string): [string, number | undefined, string] {
    const full = readOutsideMolText(text);
    if (full.kind !== "refusal") throw new Error(`expected a refusal, got ${full.kind}`);
    return [full.issue.code, full.issue.line, full.issue.message];
  }
  const helpers = (text: string) => [() => readMolfileCtab(text), () => assertMolfilePasteCounts(text, { atoms: [1], bonds: [] })];
  const helperRefusal = (run: () => unknown) => { const { issue } = thrown(run); return [issue.code, issue.line, issue.message]; };

  it("refuses a second BEGIN CTAB and an ATOM block without its END, as the table reader's structure check does", () => {
    const head = ["0 0", "M  V30 BEGIN CTAB", "M  V30 COUNTS 1 0 0 0 0", "M  V30 BEGIN ATOM", "M  V30 1 O 0 0 0 0"];
    const second = [...head, "M  V30 BEGIN CTAB", "M  V30 END ATOM", "M  V30 END CTAB", "M  END"].join("\n");
    const secondNoEnd = [...head, "M  V30 BEGIN CTAB", "M  V30 END CTAB", "M  END"].join("\n");
    const noEnd = [...head, "M  V30 END CTAB", "M  END"].join("\n");
    expect(fullRefusal(second).slice(0, 2)).toEqual(["clipboard.second_ctab", 6]);
    expect(fullRefusal(secondNoEnd).slice(0, 2)).toEqual(["clipboard.second_ctab", 6]);
    expect(fullRefusal(noEnd).slice(0, 2)).toEqual(["clipboard.v3000_end_atom_missing", 6]);
    for (const text of [second, secondNoEnd, noEnd]) {
      for (const run of helpers(text)) expect(helperRefusal(run)).toEqual(fullRefusal(text));
    }
  });

  const N = "  1  0  0  0  0  0  0  0  0  0999 V2000";
  const C = "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0";
  const O = C.replace(" C ", " O ");

  it("refuses a second V2000 table before M  END and an indented terminator, as the table reader does", () => {
    const second = ["t", "p", "c", N, C, N, O, "M  END"].join("\n");
    const indented = ["t", "p", "c", N, C, " M  END"].join("\n");
    const blankThenAtom = ["t", "p", "c", N, C, "", O, "M  END"].join("\n");
    expect(fullRefusal(second)).toEqual([
      "clipboard.second_ctab", 6, `MOL paste refused: line 6 ("${N}") starts a second connection table before the first one's M  END.`
    ]);
    expect(fullRefusal(indented)).toEqual([
      "clipboard.v2000_end_invalid", 6,
      'MOL paste refused: line 6 (" M  END") is not the M  END terminator: it has a space (U+0020) at column 1, ' +
        'but it must be written "M  END" from column 1, followed by nothing but spaces; the connection table is not read past it.'
    ]);
    expect(fullRefusal(blankThenAtom).slice(0, 2)).toEqual(["clipboard.v2000_undeclared_atom", 7]);
    for (const text of [second, indented, blankThenAtom]) {
      for (const run of helpers(text)) expect(helperRefusal(run)).toEqual(fullRefusal(text));
    }
    // The table without them still frames and passes its counts.
    const plain = ["t", "p", "c", N, C, "M  END"].join("\n");
    expect(readMolfileCtab(plain).records).toEqual([{ line: 5, text: C }]);
    expect(() => assertMolfilePasteCounts(plain, { atoms: [1], bonds: [] })).not.toThrow();
  });
});
