// jsdom does no layout, so this reads App.css: Main's 64px cap (two-row Style Controls) must not
// apply once the three-row Text Style widget shares the bar, or its third row is clipped.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("apps/desktop/src/App.css", "utf8");

function capFor(selector: string): number | undefined {
  const match = new RegExp(`(?:^|\\n)${selector.replace(/[.]/g, "\\.")}\\s*(?:,[^{]*)?\\{[^}]*max-height:\\s*(\\d+)px`).exec(css);
  return match ? Number(match[1]) : undefined;
}

describe("Main toolbar height with the Text Style widget", () => {
  it("keeps the 64px cap for Style Controls alone", () => {
    expect(capFor(".tool-palette.horizontal.main-style-palette")).toBe(64);
  });
  it("lets the bar be as tall as three 24px rows, two 4px gaps and 7px padding", () => {
    const needed = 3 * 24 + 2 * 4 + 3 + 4;
    expect(capFor(".tool-palette.horizontal.main-style-palette.text-style-palette")).toBeGreaterThanOrEqual(needed);
    expect(capFor(".tool-palette.floating.horizontal.main-style-palette.text-style-palette")).toBeGreaterThanOrEqual(needed);
  });
});
