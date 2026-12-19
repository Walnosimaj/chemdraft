import { describe, it, expect } from "vitest";
import { formulaSpansFromText } from "./formulaText";

const spans = (formula: string) =>
  formulaSpansFromText(formula).map((span) => `${span.text}:${span.script}`);

describe("formula text: bracketed ions and counts after closing brackets", () => {
  it("reads the digit after a closing bracket as the charge magnitude when a sign ends the text", () => {
    expect(spans("[Fe(CN)6]3-")).toEqual(["[Fe(CN):normal", "6:subscript", "]:normal", "3-:superscript"]);
    expect(spans("[Fe(CN)6]4-")).toEqual(["[Fe(CN):normal", "6:subscript", "]:normal", "4-:superscript"]);
    expect(spans("[Cu(NH3)4]2+")).toEqual([
      "[Cu(NH:normal", "3:subscript", "):normal", "4:subscript", "]:normal", "2+:superscript"
    ]);
  });

  it("keeps a count after a closing bracket a subscript when no charge follows", () => {
    expect(spans("[Co(NH3)6]Cl3")).toEqual([
      "[Co(NH:normal", "3:subscript", "):normal", "6:subscript", "]Cl:normal", "3:subscript"
    ]);
    expect(spans("Ca3(PO4)2")).toEqual([
      "Ca:normal", "3:subscript", "(PO:normal", "4:subscript", "):normal", "2:subscript"
    ]);
    expect(spans("(CH3)3N")).toEqual(["(CH:normal", "3:subscript", "):normal", "3:subscript", "N:normal"]);
  });

  it("keeps the existing reading of simple ions", () => {
    expect(spans("NH4+")).toEqual(["NH:normal", "4:subscript", "+:superscript"]);
    expect(spans("Fe3+")).toEqual(["Fe:normal", "3+:superscript"]);
  });
});
