import { describe, expect, it } from "vitest";
import { readerIssue } from "./issues";
import {
  ATOM_LAYOUT,
  BOND_LAYOUT,
  COUNTS_LAYOUT,
  faultPlace,
  issueField,
  validateColumns,
  versionColumns,
  withField,
  type ColumnCheck,
  type ColumnFault,
  type ColumnLayout,
  type ColumnReading
} from "./v2000Columns";

// The CTfile V2000 column strings the layouts are written from.
const COUNTS_LINE = "aaabbblllfffcccsssxxxrrrpppiiimmmvvvvvv";
const ATOM_LINE = "xxxxx.xxxxyyyyy.yyyyzzzzz.zzzz aaaddcccssshhhbbbvvvHHHrrriiimmmnnneee";
const BOND_LINE = "111222tttsssxxxrrrccc";

/** The [start, end) runs of a column string; a decimal point belongs to its number's run, a space is no run. */
function runs(spec: string): [number, number][] {
  const found: [number, number][] = [];
  for (let start = 0; start < spec.length;) {
    if (spec[start] === " ") {
      start += 1;
      continue;
    }
    let end = start + 1;
    while (end < spec.length && (spec[end] === spec[start] || spec[end] === ".")) end += 1;
    found.push([start, end]);
    start = end;
  }
  return found;
}

const spans = (layout: ColumnLayout) => layout.fields.map((field): [number, number] => [field.start, field.end]);

function reading<N extends string>(check: ColumnCheck<N>): ColumnReading<N> {
  if ("fault" in check) throw new Error(`expected a reading, got the fault ${JSON.stringify(check.fault)}`);
  return check;
}

function fault<N extends string>(check: ColumnCheck<N>): ColumnFault {
  if (!("fault" in check)) throw new Error("expected a fault");
  return check.fault;
}

const BOND = "  1  2  1  0  0  0  0";
const ATOM = "    0.0000    1.5000   -0.2500 Cl  0  0  0  0  0  0  0  0  0  0  0  0";
const COUNTS = "  2  1  0  0  0  0  0  0  0  0999 V2000";

describe("the layouts, from the CTfile column table", () => {
  it("puts every counts field where the counts line puts it, the version tag after column 34's space", () => {
    const expected = runs(COUNTS_LINE);
    expected[expected.length - 1] = [34, 39];
    expect(spans(COUNTS_LAYOUT)).toEqual(expected);
    expect(COUNTS_LAYOUT.fields.map((field) => field.name)).toEqual(
      ["aaa", "bbb", "lll", "fff", "ccc", "sss", "xxx", "rrr", "ppp", "iii", "mmm", "version"]
    );
    expect(COUNTS_LAYOUT.width).toBe(39);
  });

  it("puts every atom field where the atom line puts it, column 31 a space and the decimal points at columns 6, 16 and 26", () => {
    expect(spans(ATOM_LAYOUT)).toEqual(runs(ATOM_LINE));
    expect(ATOM_LAYOUT.width).toBe(69);
    for (const field of ATOM_LAYOUT.fields.filter((entry) => entry.kind === "decimal")) {
      expect(ATOM_LINE[field.end - (field.decimals ?? 0) - 1]).toBe(".");
    }
    expect(ATOM_LAYOUT.fields.filter((field) => field.required).map((field) => field.name)).toEqual(["x", "y", "z", "symbol"]);
  });

  it("puts every bond field where the bond line puts it", () => {
    expect(spans(BOND_LAYOUT)).toEqual(runs(BOND_LINE));
    expect(BOND_LAYOUT.fields.filter((field) => field.required).map((field) => field.name)).toEqual(["first atom", "second atom", "type"]);
  });
});

describe("validateColumns", () => {
  it("reads every field of valid lines by its columns", () => {
    expect(reading(validateColumns(BOND_LAYOUT, BOND)).values).toEqual({
      "first atom": 1, "second atom": 2, type: 1, stereo: 0, xxx: 0, topology: 0, "reacting center": 0
    });
    const atom = reading(validateColumns(ATOM_LAYOUT, ATOM));
    expect(atom.values).toMatchObject({ x: 0, y: 1.5, z: -0.25, charge: 0, eee: 0 });
    expect(atom.text.symbol).toBe("Cl");
    const counts = reading(validateColumns(COUNTS_LAYOUT, COUNTS));
    expect(counts.values).toMatchObject({ aaa: 2, bbb: 1, mmm: 999 });
    expect(counts.text.version).toBe("V2000");
  });

  it("reads three-digit fields standing side by side", () => {
    expect(reading(validateColumns(BOND_LAYOUT, "100101  1")).values).toMatchObject({ "first atom": 100, "second atom": 101 });
    expect(reading(validateColumns(COUNTS_LAYOUT, "100100")).values).toMatchObject({ aaa: 100, bbb: 100 });
  });

  it("trims trailing spaces, and lets a line stop where only optional fields follow", () => {
    expect(reading(validateColumns(BOND_LAYOUT, "  1  2  1   ")).values).toMatchObject({ type: 1, stereo: undefined });
    expect(reading(validateColumns(ATOM_LAYOUT, ATOM.slice(0, 33))).text.symbol).toBe("Cl");
    expect(reading(validateColumns(COUNTS_LAYOUT, "  2  1")).text.version).toBe("");
  });

  it("refuses a required field that is blank or cut off, naming it", () => {
    expect(fault(validateColumns(BOND_LAYOUT, "  1  2"))).toMatchObject({ kind: "blank", field: "type", absent: true });
    expect(fault(validateColumns(BOND_LAYOUT, "     2  1"))).toMatchObject({ kind: "blank", field: "first atom" });
    expect(fault(validateColumns(ATOM_LAYOUT, "    0.0000    0.0000           C"))).toMatchObject({ kind: "blank", field: "z" });
    expect(fault(validateColumns(ATOM_LAYOUT, "    0.0000    0.0000"))).toMatchObject({ kind: "blank", field: "z", absent: true });
    expect(fault(validateColumns(ATOM_LAYOUT, ATOM.slice(0, 31)))).toMatchObject({ kind: "blank", field: "symbol" });
  });

  describe("right-justified integers", () => {
    it.each([
      ["a value one column left", " 1   2  1", "first atom"],
      ["a value cut off by the end of the line", "  1  2  1  0  0  0 0", "reacting center"],
      ["a leading zero (a 4-digit token split by the columns)", "  1002  1", "second atom"],
      ["a lone zero after a digit", "  1  2  1000", "stereo"],
      ["a negative leading zero", "  1  2  1-01", "stereo"],
      ["a space inside", "1 2  2  1", "first atom"]
    ])("refuse %s as out of alignment", (_name, line, field) => {
      expect(fault(validateColumns(BOND_LAYOUT, line))).toMatchObject({ kind: "alignment", field });
    });

    it.each([["x"], ["+1"], ["-0"], ["-"], ["1.0"]])("refuse %j as an invalid value", (text) => {
      expect(fault(validateColumns(BOND_LAYOUT, `  1  2${text.padStart(3)}`))).toMatchObject({ kind: "value", field: "type", text });
    });

    it("read a lone 0 and a negative value", () => {
      expect(reading(validateColumns(BOND_LAYOUT, "  1  2  0 -1")).values).toMatchObject({ type: 0, stereo: -1 });
    });
  });

  describe("fixed-decimal numbers", () => {
    it.each([
      ["a shifted number", "   0.0000     1.5000"],
      ["too few decimals", "       1.5    1.5000"],
      ["too many decimals", "   0.00000    1.5000"],
      ["no decimal point", "         0    1.5000"],
      ["a leading zero", "   00.0000    1.5000"],
      ["a space inside", "  1 0.0000    1.5000"]
    ])("refuse %s as out of alignment", (_name, line) => {
      expect(fault(validateColumns(ATOM_LAYOUT, line, 2))).toMatchObject({ kind: "alignment", field: "x" });
    });

    it.each([
      ["   00.0000", '"00.0000" has a leading zero'],
      ["  -00.5000", '"-00.5000" has a leading zero'],
      ["     .5000", '".5000" has no digit before its decimal point'],
      ["    -.5000", '"-.5000" has no digit before its decimal point']
    ])("refuse %j as out of alignment, saying why", (text, why) => {
      const found = fault(validateColumns(ATOM_LAYOUT, `${text}    1.5000`, 2));
      expect(found).toMatchObject({ kind: "alignment", field: "x" });
      expect(found.reason).toContain(why);
    });

    it("give no reason for a shifted number, whose fault names it", () => {
      expect(fault(validateColumns(ATOM_LAYOUT, "   0.00000    1.5000", 2)).reason).toBeUndefined();
    });

    it.each(["       bad", "  Infinity", "     1.0e0", "   +1.0000"])("refuse %j as an invalid value", (text) => {
      expect(fault(validateColumns(ATOM_LAYOUT, `${text}    1.5000`, 2))).toMatchObject({ kind: "value", field: "x" });
    });

    it("read negative numbers and a negative zero", () => {
      expect(reading(validateColumns(ATOM_LAYOUT, "   -0.5000-1234.5678", 2)).values).toMatchObject({ x: -0.5, y: -1234.5678 });
    });
  });

  describe("left-justified symbols", () => {
    it.each([
      ["a symbol one column right", " C"],
      ["a symbol two columns right", "  C"],
      ["a space inside", "C l"]
    ])("refuse %s as out of alignment", (_name, symbol) => {
      expect(fault(validateColumns(ATOM_LAYOUT, ATOM.slice(0, 31) + symbol))).toMatchObject({ kind: "alignment", field: "symbol" });
    });
  });

  describe("characters", () => {
    it.each([
      ["a tab", "\t"],
      ["a nonbreaking space", "\u00a0"],
      ["an em space", "\u2003"],
      ["an ideographic space", "\u3000"],
      ["a non-ASCII letter", "\u00e9"]
    ])("refuse %s in a field or between fields", (_name, character) => {
      expect(fault(validateColumns(BOND_LAYOUT, `  1${character} 2  1`))).toMatchObject({ kind: "character", field: "second atom" });
      expect(fault(validateColumns(ATOM_LAYOUT, ATOM.slice(0, 30) + character + ATOM.slice(31)))).toMatchObject({
        kind: "character",
        field: "column 31",
        columns: [31, 31]
      });
    });

    it("refuses text in column 31 and in column 34 of the counts line as out of alignment", () => {
      expect(fault(validateColumns(ATOM_LAYOUT, ATOM.slice(0, 30) + "x" + ATOM.slice(31)))).toMatchObject({ kind: "alignment", field: "column 31" });
      expect(fault(validateColumns(COUNTS_LAYOUT, COUNTS.slice(0, 33) + "VV2000"))).toMatchObject({ kind: "alignment", field: "column 34" });
    });

    it("refuses text after the last column, and a trailing tab, naming what follows it", () => {
      expect(fault(validateColumns(BOND_LAYOUT, `${BOND}  5`))).toMatchObject({ kind: "extra", field: "after column 21", text: "5" });
      expect(fault(validateColumns(BOND_LAYOUT, `${BOND}\t`))).toMatchObject({ kind: "character", field: "after column 21" });
      expect(fault(validateColumns(COUNTS_LAYOUT, `${COUNTS}0`))).toMatchObject({ kind: "extra", field: "after column 39" });
    });

    it("places text after the last column from its first character that is not a space", () => {
      expect(fault(validateColumns(BOND_LAYOUT, `${BOND}  5 6`)).columns).toEqual([24, 26]);
      expect(fault(validateColumns(BOND_LAYOUT, `${BOND}   \t`)).columns).toEqual([25, 25]);
      expect(fault(validateColumns(COUNTS_LAYOUT, `${COUNTS}0`)).columns).toEqual([40, 40]);
    });
  });

  it("gives a reading of values and texts only", () => {
    expect(Object.keys(reading(validateColumns(BOND_LAYOUT, BOND))).sort()).toEqual(["text", "values"]);
  });

  it("validates only the leading fields when asked, never looking past them", () => {
    expect(reading(validateColumns(BOND_LAYOUT, "  1  2 x\tjunk", 2)).values).toEqual({ "first atom": 1, "second atom": 2 });
    expect(fault(validateColumns(BOND_LAYOUT, "  1  2 x\tjunk"))).toMatchObject({ kind: "character", field: "type" });
    expect(fault(validateColumns(BOND_LAYOUT, "  1  2 x junk"))).toMatchObject({ kind: "alignment", field: "type" });
  });

  it("gives the texts of the fields read before a fault", () => {
    expect(fault(validateColumns(ATOM_LAYOUT, ATOM.slice(0, 36) + " +x"))).toMatchObject({ field: "charge", before: { symbol: "Cl" } });
  });

  it("reads a long line in one pass", () => {
    const started = performance.now();
    const line = "  1" + " ".repeat(200000) + "x";
    expect(fault(validateColumns(BOND_LAYOUT, line))).toMatchObject({ kind: "blank", field: "second atom" });
    expect(fault(validateColumns(BOND_LAYOUT, BOND + " ".repeat(200000) + "x"))).toMatchObject({ kind: "extra" });
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("versionColumns", () => {
  it("reads only columns 34-39", () => {
    expect(versionColumns(COUNTS)).toBe("V2000");
    expect(versionColumns("  0  0  0     0  0            999 V3000")).toBe("V3000");
    expect(versionColumns("  2  1  0  0  0  0  0  0  0  0999  V2000")).toBeUndefined();
    expect(versionColumns("  2  1 V2000")).toBeUndefined();
    expect(versionColumns("123 V2000")).toBeUndefined();
    expect(versionColumns(undefined)).toBeUndefined();
  });
});

describe("faultPlace and the field of an issue", () => {
  it("names a field by its columns and a column between fields by its number", () => {
    expect(faultPlace(fault(validateColumns(BOND_LAYOUT, " 1   2  1")))).toBe('field "first atom" (columns 1-3)');
    expect(faultPlace(fault(validateColumns(ATOM_LAYOUT, ATOM.slice(0, 30) + "x" + ATOM.slice(31))))).toBe("column 31");
    // Text past the last column is placed from its first character: never "at after column 21".
    expect(faultPlace(fault(validateColumns(BOND_LAYOUT, `${BOND}  5`)))).toBe("column 24, past the last column (21)");
    expect(faultPlace(fault(validateColumns(BOND_LAYOUT, `${BOND}\t`)))).toBe("column 22, past the last column (21)");
  });

  it("carries the field on the issue", () => {
    const issue = readerIssue({ code: "test.code", prefix: "", detail: "detail", line: 4 });
    expect(issueField(issue)).toBeUndefined();
    const named = withField(issue, "lll");
    expect(issueField(named)).toBe("lll");
    expect(named).toMatchObject({ code: "test.code", line: 4, field: "lll" });
  });
});
