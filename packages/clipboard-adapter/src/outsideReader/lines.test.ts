import { describe, expect, it } from "vitest";
import {
  isIndentedV3000Line,
  isV3000RecordLine,
  joinV3000Records,
  QUOTE_LIMIT,
  quoteLine,
  splitOutsideLines,
  terminatorKind
} from "./lines";

describe("lines", () => {
  it("splits on LF only", () => {
    expect(splitOutsideLines("a\nb\n\nc")).toEqual(["a", "b", "", "c"]);
  });

  it("quotes a line with trailing whitespace removed and leading whitespace kept", () => {
    expect(quoteLine(" M END ")).toBe(" M END");
    expect(quoteLine("\tM  V30 \t")).toBe("\tM  V30");
  });

  it("quotes a long line cut at QUOTE_LIMIT, with an ellipsis and its length", () => {
    const long = "x".repeat(QUOTE_LIMIT + 20);
    expect(quoteLine(long)).toBe(`${"x".repeat(QUOTE_LIMIT)}… (${QUOTE_LIMIT + 20} characters)`);
    expect(quoteLine("y".repeat(QUOTE_LIMIT) + "   ")).toBe("y".repeat(QUOTE_LIMIT));
  });

  it("quotes a 200,000-character row with a long inner whitespace run in linear time, with a bounded result", () => {
    const row = `  1  2${" ".repeat(200_000)}x  \t`;
    const started = performance.now();
    const quoted = quoteLine(row);
    expect(performance.now() - started).toBeLessThan(200);
    expect(quoted.length).toBeLessThan(QUOTE_LIMIT + 40);
    expect(quoted).toBe(`  1  2${" ".repeat(QUOTE_LIMIT - 6)}… (200007 characters)`);
    // The same run with no text after it is all trailing whitespace.
    expect(quoteLine(`  1  2${" \t\u00a0".repeat(70_000)}`)).toBe("  1  2");
  });

  it("recognizes column-1 and indented V3000 record lines", () => {
    for (const line of ["M  V30", "M  V30 1 C 0 0 0 0", "M  V30\tCOUNTS"]) {
      expect(isV3000RecordLine(line)).toBe(true);
      expect(isIndentedV3000Line(line)).toBe(false);
    }
    for (const line of [" M  V30", "  M  V30 2 F 1.5 0 0 0", "\tM  V30", " \tM  V30 x"]) {
      expect(isV3000RecordLine(line)).toBe(false);
      expect(isIndentedV3000Line(line)).toBe(true);
    }
    for (const line of ["M  V301", "M V30 1", "M  V3", "", "M  END"]) {
      expect(isV3000RecordLine(line)).toBe(false);
      expect(isIndentedV3000Line(` ${line}`)).toBe(false);
    }
  });

  it("classifies terminators", () => {
    expect(terminatorKind("M  END")).toBe("exact");
    expect(terminatorKind("  M  END  ")).toBe("exact");
    expect(terminatorKind("M END")).toBe("malformed");
    expect(terminatorKind("M   END")).toBe("malformed");
    expect(terminatorKind("M\tEND")).toBe("malformed");
    expect(terminatorKind(" M END ")).toBe("malformed");
    expect(terminatorKind("M  ENDS")).toBeUndefined();
    expect(terminatorKind("MEND")).toBeUndefined();
    expect(terminatorKind("M  V30 END CTAB")).toBeUndefined();
  });

  it("joins V3000 continuations", () => {
    expect(joinV3000Records(["M  V30 1 Cl 0 0 0 0 -", "M  V30 CHG=-1"], 0, 2)).toEqual([
      { line: 1, text: "1 Cl 0 0 0 0 CHG=-1" }
    ]);
    expect(joinV3000Records(["M  V30 COU-", "M  V30 NTS 1 0 0 0 0"], 0, 2)).toEqual([
      { line: 1, text: "COUNTS 1 0 0 0 0" }
    ]);
    expect(joinV3000Records(["M  V30 A -", "M  V30 B -", "M  V30  C  "], 0, 3)).toEqual([
      { line: 1, text: "A B  C" }
    ]);
  });

  it("continues only where the physical line just read ends with a hyphen", () => {
    expect(joinV3000Records(["M  V30 FOO--", "M  V30", "M  V30 END ATOM"], 0, 3)).toEqual([
      { line: 1, text: "FOO-" },
      { line: 3, text: "END ATOM" }
    ]);
  });

  it("gives no record for a V3000 line without text and skips other lines", () => {
    expect(
      joinV3000Records(["title", "M  V30", "M  V30   ", "M  V30  BEGIN CTAB  ", "M  END"], 0, 5)
    ).toEqual([{ line: 4, text: "BEGIN CTAB" }]);
  });

  it("joins only the lines in [from, to)", () => {
    const lines = ["M  V30 A", "M  V30 B", "M  V30 C"];
    expect(joinV3000Records(lines, 1, 2)).toEqual([{ line: 2, text: "B" }]);
  });
});
