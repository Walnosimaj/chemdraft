import { describe, expect, it } from "vitest";
import { normalizeOutsideText } from "./normalize";

const FLUORINE = [
  "fluorine10",
  "  ChemDraft         2D",
  "comment of 13",
  "  1  0  0  0  0  0  0  0  0  0999 V2000",
  "    0.0000    0.0000    0.0000 F   0  0  0  0  0  0  0  0  0  0  0  0",
  "M  END"
];

// "A" is 65 and "B" 66: read as a length-prefixed stream this line would parse exactly into two
// records holding V2000. It is ordinary text and is never cut.
const PROSE_AB =
  "A long note on an export: its V2000 counts were all checked; then " +
  "Bob saw every atom row of the table matched its drawing in red ink.";

function controlRefusal(line: number, character: string) {
  const detail =
    `Clipboard text holds a control character (${character}) in line ${line}; ` +
    "text with control characters other than tab and line breaks is not read.";
  return {
    issue: { code: "clipboard.outside_control_characters", prefix: "", detail, message: detail, desktop: detail, line }
  };
}

describe("normalizeOutsideText", () => {
  it("returns a plain molfile unchanged", () => {
    const text = FLUORINE.join("\n");
    expect(normalizeOutsideText(text)).toEqual({ text });
  });

  it("folds CRLF and lone CR to LF", () => {
    expect(normalizeOutsideText("a\r\nb\rc\nd")).toEqual({ text: "a\nb\nc\nd" });
    expect(normalizeOutsideText(FLUORINE.join("\r\n"))).toEqual({ text: FLUORINE.join("\n") });
    expect(normalizeOutsideText("title\r\n  1  0 V2000\r\nM  END\r\n")).toEqual({ text: "title\n  1  0 V2000\nM  END\n" });
  });

  it("keeps a tab", () => {
    expect(normalizeOutsideText("title\tname\nM  END")).toEqual({ text: "title\tname\nM  END" });
  });

  it("refuses text with a NUL in line 3, naming line 3", () => {
    const text = [FLUORINE[0], FLUORINE[1], "comment\0of 13", ...FLUORINE.slice(3)].join("\r\n");
    expect(normalizeOutsideText(text)).toEqual(controlRefusal(3, "U+0000"));
  });

  it("refuses a control length character at the start of line 1, naming line 1", () => {
    const text = "\u0005" + FLUORINE.join("\n");
    expect(normalizeOutsideText(text)).toEqual(controlRefusal(1, "U+0005"));
  });

  it("counts a lone CR as a line break when naming the line", () => {
    expect(normalizeOutsideText("a\rb\r\nc\x7f")).toEqual(controlRefusal(3, "U+007F"));
  });

  it.each([
    ["U+0008", "\u0008"],
    ["U+000B", "\u000B"],
    ["U+000C", "\u000C"],
    ["U+000E", "\u000E"],
    ["U+001F", "\u001F"],
    ["U+007F", "\u007F"]
  ])("refuses %s", (name, character) => {
    expect(normalizeOutsideText(`title\nab${character}c`)).toEqual(controlRefusal(2, name));
  });

  it("returns the A/B 65/66 prose line unchanged", () => {
    expect(PROSE_AB.charCodeAt(0)).toBe(65);
    expect(PROSE_AB.charCodeAt(66)).toBe(66);
    expect(PROSE_AB).toHaveLength(1 + 65 + 1 + 66);
    expect(normalizeOutsideText(PROSE_AB)).toEqual({ text: PROSE_AB });
  });

  it("refuses the A/B 65/66 prose line with one interior space a NUL, naming line 1", () => {
    const withNul = PROSE_AB.slice(0, 6) + "\0" + PROSE_AB.slice(7);
    expect(normalizeOutsideText(withNul)).toEqual(controlRefusal(1, "U+0000"));
  });

  // The same A/B shape with V2000 ending the first 65-unit payload instead of sitting inside it.
  const PROSE_AB_MARKER_END =
    "A long note on an export: its counts lines were all read as: V2000" +
    "Bob saw every atom row of the table matched its drawing in red ink.";

  it("returns the A/B 65/66 prose line with V2000 ending the first payload unchanged", () => {
    expect(PROSE_AB_MARKER_END.charCodeAt(0)).toBe(65);
    expect(PROSE_AB_MARKER_END.charCodeAt(66)).toBe(66);
    expect(PROSE_AB_MARKER_END).toHaveLength(1 + 65 + 1 + 66);
    expect(PROSE_AB_MARKER_END.slice(1, 66).endsWith("V2000")).toBe(true);
    expect(normalizeOutsideText(PROSE_AB_MARKER_END)).toEqual({ text: PROSE_AB_MARKER_END });
  });

  it("refuses the marker-at-end A/B prose line with one interior NUL, naming line 1", () => {
    const withNul = PROSE_AB_MARKER_END.slice(0, 6) + "\0" + PROSE_AB_MARKER_END.slice(7);
    expect(normalizeOutsideText(withNul)).toEqual(controlRefusal(1, "U+0000"));
  });

  it("returns a short line of prose naming V3000 unchanged", () => {
    const line = "just a V3000 mention";
    expect(normalizeOutsideText(line)).toEqual({ text: line });
  });

  it("returns text whose visible characters read as record lengths unchanged", () => {
    // Read as a stream this would be two records, the second ending in V2000; it is ordinary text.
    const records = ["title".padEnd(32), "  1  0  0  0  0  0  0  0  0  0999 V2000"];
    const raw = records.map((l) => String.fromCharCode(l.length) + l).join("");
    expect(raw).not.toMatch(/[\0-\x1f]/);
    expect(normalizeOutsideText(raw)).toEqual({ text: raw });
  });

  it("refuses a NUL-separated length-prefixed stream, naming line 1", () => {
    const stream = FLUORINE.map((l) => "\0" + String.fromCharCode(l.length) + l).join("");
    // The length of the 10-unit title is LF, so the NUL before it is still in line 1.
    expect(normalizeOutsideText(stream)).toEqual(controlRefusal(1, "U+0000"));
  });
});
