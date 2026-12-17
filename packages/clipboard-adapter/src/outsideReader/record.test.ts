import { describe, expect, it } from "vitest";
import {
  checkAfterTerminator,
  chooseMolTable,
  frameV3000,
  scanCtab,
  terminatorRefusal,
  type CtabScan
} from "./record";
import type { ReaderIssue } from "./result";

// The V3000 chlorine every framing case starts from (11 lines; M  END is line 11).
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

const V2000_METHANOL = [
  "methanol",
  "  ChemDraft         2D",
  "",
  "  2  1  0  0  0  0  0  0  0  0999 V2000",
  "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
  "    1.5000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
  "  1  2  1  0  0  0  0",
  "M  END"
];

/** The first line index, not an M  V30 line, ending in the word V2000. */
const findTaggedV2000 = (lines: readonly string[]) => {
  const index = lines.findIndex((line) => !/^M {2}V30(?:[ \t]|$)/.test(line) && /\bV2000$/.test(line.trimEnd()));
  return index === -1 ? undefined : index;
};

function replaceLine(index: number, ...replacement: string[]): string[] {
  return [...X.slice(0, index), ...replacement, ...X.slice(index + 1)];
}

function insertBefore(index: number, ...inserted: string[]): string[] {
  return [...X.slice(0, index), ...inserted, ...X.slice(index)];
}

function scanIssue(lines: readonly string[], joinV3000 = true): ReaderIssue {
  const scan = scanCtab(lines, 5, { joinV3000 });
  if (!("issue" in scan)) throw new Error(`expected a refusal, got terminator ${scan.terminator}`);
  return scan.issue;
}

function scanResult(lines: readonly string[]): CtabScan {
  const scan = scanCtab(lines, 5, { joinV3000: true });
  if ("issue" in scan) throw new Error(`unexpected refusal: ${scan.issue.message}`);
  return scan;
}

const continuationDetail = (n: number, text: string) =>
  `line ${n} ends with "-", continuing a V3000 record, but the next line, line ${n + 1} ("${text}"), is not an M  V30 line.`;
const indentedDetail = (n: number, text: string) =>
  `line ${n} ("${text}") is an M  V30 record indented with whitespace inside the connection table; it is neither read nor skipped.`;

describe("scanCtab", () => {
  it("reads the chlorine to its exact terminator and joins its records", () => {
    const scan = scanResult(X);
    expect(scan.end).toBe(10);
    expect(scan.terminator).toBe("exact");
    expect(scan.records).toEqual([
      { line: 6, text: "COUNTS 1 0 0 0 0" },
      { line: 7, text: "BEGIN ATOM" },
      { line: 8, text: "1 Cl 0 0 0 0" },
      { line: 9, text: "END ATOM" },
      { line: 10, text: "END CTAB" }
    ]);
  });

  it("gives no records without joinV3000", () => {
    const scan = scanCtab(X, 5, { joinV3000: false });
    expect(scan).toEqual({ end: 10, terminator: "exact", records: [] });
  });

  it.each([
    ["plain text", 'plain text'],
    ["  M  V30 1 0 0 0", "  M  V30 1 0 0 0"],
    ["", ""]
  ])("refuses a continuation followed by %j", (next, quoted) => {
    const issue = scanIssue(replaceLine(5, "M  V30 COUNTS 2 -", next));
    expect(issue.code).toBe("clipboard.v3000_continuation");
    expect(issue.prefix).toBe("MOL paste refused: ");
    expect(issue.detail).toBe(continuationDetail(6, quoted));
    expect(issue.message).toBe(`MOL paste refused: ${continuationDetail(6, quoted)}`);
    expect(issue.line).toBe(6);
    expect(issue.frame).toBeUndefined();
  });

  it("refuses a continuation on line 8 followed directly by M  END", () => {
    const lines = [...X.slice(0, 7), "M  V30 1 Cl 0 0 0 0 -", "M  END"];
    const issue = scanIssue(lines);
    expect(issue.code).toBe("clipboard.v3000_continuation");
    expect(issue.detail).toBe(continuationDetail(8, "M  END"));
  });

  it("counts a missing line after a continuation as an empty line", () => {
    const lines = [...X.slice(0, 7), "M  V30 1 Cl 0 0 0 0 -"];
    expect(scanIssue(lines).detail).toBe(continuationDetail(8, ""));
  });

  it("does not check continuations without joinV3000", () => {
    const scan = scanCtab(replaceLine(5, "M  V30 COUNTS 2 -", "plain text"), 5, { joinV3000: false });
    expect("issue" in scan).toBe(false);
  });

  it.each([
    ["  M  V30 2 F 1.5 0 0 0", "  M  V30 2 F 1.5 0 0 0"],
    ["\tM  V30 2 F 1.5 0 0 0", "\tM  V30 2 F 1.5 0 0 0"],
    [" M  V30 2 F 1.5 0 0 0", " M  V30 2 F 1.5 0 0 0"],
    ["  M  V30", "  M  V30"],
    ["\tM  V30", "\tM  V30"],
    [" M  V30  ", " M  V30"]
  ])("refuses the indented V3000 line %j at line 9", (inserted, quoted) => {
    for (const joinV3000 of [true, false]) {
      const issue = scanIssue(insertBefore(8, inserted), joinV3000);
      expect(issue.code).toBe("clipboard.v3000_indented_record");
      expect(issue.prefix).toBe("MOL paste refused: ");
      expect(issue.detail).toBe(indentedDetail(9, quoted));
      expect(issue.line).toBe(9);
      expect(issue.frame).toBeUndefined();
    }
  });

  it("reports a malformed terminator and stops there", () => {
    const lines = [...X.slice(0, 10), " M END ", ...V2000_METHANOL];
    const scan = scanResult(lines);
    expect(scan.terminator).toBe("malformed");
    expect(scan.end).toBe(10);
  });

  it("reports a missing terminator", () => {
    const scan = scanResult(X.slice(0, 10));
    expect(scan.terminator).toBe("missing");
    expect(scan.end).toBe(10);
  });
});

describe("terminatorRefusal", () => {
  it("names the malformed terminator line", () => {
    const lines = [...X.slice(0, 10), " M END ", ...V2000_METHANOL];
    const issue = terminatorRefusal(lines, scanResult(lines));
    expect(issue?.code).toBe("clipboard.v2000_end_invalid");
    expect(issue?.prefix).toBe("MOL paste refused: ");
    expect(issue?.detail).toBe(
      'line 11 (" M END") is not the M  END terminator (written "M  END", with two spaces); the connection table is not read past it.'
    );
    expect(issue?.line).toBe(11);
  });

  it("names the last nonblank line when the terminator is missing", () => {
    const lines = [...X.slice(0, 10), "", "  "];
    const issue = terminatorRefusal(lines, scanResult(lines));
    expect(issue?.code).toBe("clipboard.v2000_end_invalid");
    expect(issue?.detail).toBe(
      'line 10 ("M  V30 END CTAB") is not the M  END terminator (written "M  END", with two spaces); the connection table is not read past it.'
    );
  });

  it("gives nothing for an exact terminator", () => {
    expect(terminatorRefusal(X, scanResult(X))).toBeUndefined();
  });
});

describe("frameV3000", () => {
  it("frames the chlorine with its counts line as header", () => {
    const framed = frameV3000(X);
    if (!framed || "issue" in framed) throw new Error("expected a frame");
    expect(framed.begin).toBe(4);
    expect(framed.countsLine).toBe(3);
    expect(framed.frame.header).toBe(true);
    expect(framed.scan.terminator).toBe("exact");
    expect(framed.scan.end).toBe(10);
  });

  it("frames the headerless V3000 with its integer line as header", () => {
    const framed = frameV3000(["0 0", ...X.slice(4)]);
    if (!framed || "issue" in framed) throw new Error("expected a frame");
    expect(framed.begin).toBe(1);
    expect(framed.countsLine).toBe(0);
    expect(framed.frame.header).toBe(true);
  });

  it("takes a nearest nonblank line ending in the word V3000 as header", () => {
    const framed = frameV3000(["title", "counts:V3000", ...X.slice(4)]);
    if (!framed || "issue" in framed) throw new Error("expected a frame");
    expect(framed.countsLine).toBe(1);
    expect(framed.frame.header).toBe(true);
    const unworded = frameV3000(["title", "countsV3000", ...X.slice(4)]);
    if (!unworded || "issue" in unworded) throw new Error("expected a frame");
    expect(unworded.frame.header).toBe(false);
  });

  it("has no header when the nearest nonblank line is neither a V3000 tag nor integers", () => {
    const framed = frameV3000(["title", "  ChemDraft         2D", "", ...X.slice(4)]);
    if (!framed || "issue" in framed) throw new Error("expected a frame");
    expect(framed.countsLine).toBeUndefined();
    expect(framed.frame.header).toBe(false);
  });

  it("passes the scan's refusal through", () => {
    const framed = frameV3000(replaceLine(5, "M  V30 COUNTS 2 -", "plain text"));
    if (!framed || !("issue" in framed)) throw new Error("expected a refusal");
    expect(framed.issue.code).toBe("clipboard.v3000_continuation");
  });

  it("gives undefined without a column-1 BEGIN CTAB line", () => {
    expect(frameV3000(V2000_METHANOL)).toBeUndefined();
    expect(frameV3000(["  M  V30 BEGIN CTAB"])).toBeUndefined();
  });
});

describe("checkAfterTerminator", () => {
  it("accepts blank lines after the terminator", () => {
    expect(checkAfterTerminator([...X, "", "  "], 10)).toEqual({});
  });

  it("refuses trailing text after M  END as an unknown record", () => {
    const result = checkAfterTerminator([...X, "chlorine"], 10);
    if (!("issue" in result)) throw new Error("expected a refusal");
    expect(result.issue.code).toBe("clipboard.record_unknown");
    expect(result.issue.prefix).toBe("MOL paste refused: ");
    expect(result.issue.detail).toBe(
      'line 12 ("chlorine") is not a listed MOL record; the paste was refused rather than dropping it.'
    );
    expect(result.issue.line).toBe(12);
  });

  it.each(["> <NAME>", ">  <NAME>", ">\t<NAME>", "><NAME>"])("reports %j as SD data", (header) => {
    expect(checkAfterTerminator([...X, "", header, "chlorine"], 10)).toEqual({ dataLine: 12 });
  });

  it("does not take > followed by a letter as SD data", () => {
    const result = checkAfterTerminator([...X, ">NAME"], 10);
    expect("issue" in result && result.issue.code).toBe("clipboard.record_unknown");
  });
});

describe("chooseMolTable", () => {
  it("chooses V3000 for the chlorine and the headerless V3000", () => {
    expect(chooseMolTable(X, findTaggedV2000)).toBe("molfile-v3000");
    expect(chooseMolTable(["0 0", ...X.slice(4)], findTaggedV2000)).toBe("molfile-v3000");
  });

  it("chooses V2000 for a tagged V2000 table", () => {
    expect(chooseMolTable(V2000_METHANOL, findTaggedV2000)).toBe("molfile-v2000");
  });

  it("chooses V2000 for a V2000 table whose alias text reads M  V30 BEGIN CTAB", () => {
    const lines = [...V2000_METHANOL.slice(0, 7), "A    1", "M  V30 BEGIN CTAB", "M  END"];
    expect(chooseMolTable(lines, findTaggedV2000)).toBe("molfile-v2000");
  });

  it("chooses V3000 when the V2000 start lies at or after the V3000 table's start", () => {
    expect(chooseMolTable(X, () => 3)).toBe("molfile-v3000");
    expect(chooseMolTable(X, () => 8)).toBe("molfile-v3000");
    expect(chooseMolTable(X, () => 2)).toBe("molfile-v2000");
  });

  it("without either table, chooses V2000 on an M  END line or the word V2000, else none", () => {
    expect(chooseMolTable(["title", "", "", "M  END"], () => undefined)).toBe("molfile-v2000");
    expect(chooseMolTable(["title", "  1  0 V2000 "], () => undefined)).toBe("molfile-v2000");
    expect(chooseMolTable(["just some prose", "about V3000 and V2000s"], () => undefined)).toBeUndefined();
  });
});
