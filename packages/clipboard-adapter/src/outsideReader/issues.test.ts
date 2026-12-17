import { describe, expect, it } from "vitest";
import { countNoun, OutsideReaderError, outsideReaderIncomplete, readerIssue } from "./issues";
import { emptyFrameFacts } from "./result";

describe("issues", () => {
  it("builds the message from prefix and detail, and the desktop text from the message", () => {
    const issue = readerIssue({ code: "clipboard.x", prefix: "MOL paste refused: ", detail: "line 3 is odd.", line: 3 });
    expect(issue).toEqual({
      code: "clipboard.x",
      prefix: "MOL paste refused: ",
      detail: "line 3 is odd.",
      message: "MOL paste refused: line 3 is odd.",
      desktop: "MOL paste refused: line 3 is odd.",
      line: 3
    });
    expect(Object.keys(issue)).not.toContain("atom");
  });

  it("keeps a given desktop text and every location", () => {
    const cause = readerIssue({ code: "clipboard.inner", prefix: "", detail: "inner." });
    const frame = emptyFrameFacts();
    const issue = readerIssue({
      code: "clipboard.y",
      prefix: "3D MOL paste refused: ",
      detail: "atom 2 has no depth.",
      desktop: "Short text.",
      atom: 2,
      bond: 1,
      record: { ordinal: 2, total: 3 },
      block: { ordinal: 1, label: "reactant 1" },
      frame,
      cause
    });
    expect(issue.message).toBe("3D MOL paste refused: atom 2 has no depth.");
    expect(issue.desktop).toBe("Short text.");
    expect(issue).toMatchObject({ atom: 2, bond: 1, record: { ordinal: 2, total: 3 }, block: { ordinal: 1, label: "reactant 1" } });
    expect(issue.frame).toBe(frame);
    expect(issue.cause).toBe(cause);
  });

  it("throws an error whose message is the issue's message", () => {
    const issue = readerIssue({ code: "clipboard.z", prefix: "", detail: "Clipboard text is odd." });
    const error = new OutsideReaderError(issue);
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe(issue.message);
    expect(error.issue).toBe(issue);
  });

  it("counts nouns", () => {
    expect(countNoun(1, "atom", "atoms")).toBe("1 atom");
    expect(countNoun(0, "atom", "atoms")).toBe("0 atoms");
    expect(countNoun(2, "atom", "atoms")).toBe("2 atoms");
  });

  it("names the family the strict reader cannot read yet", () => {
    expect(outsideReaderIncomplete("V2000 tables")).toEqual({
      code: "clipboard.outside_reader_incomplete",
      prefix: "MOL paste refused: ",
      detail: "the strict MOL reader cannot read V2000 tables yet.",
      message: "MOL paste refused: the strict MOL reader cannot read V2000 tables yet.",
      desktop: "MOL paste refused: the strict MOL reader cannot read V2000 tables yet."
    });
    expect(outsideReaderIncomplete("checked 3D paste").message).toBe(
      "MOL paste refused: the strict MOL reader cannot read checked 3D paste yet."
    );
  });
});
