// The label glyph ink table (`labelGlyphInk.generated.ts`, #655 b r13) is read from exactly two sources: Adobe's
// Core14 Helvetica AFM boxes (as `atomLabelInk.fixture.ts` transcribes them) and Liberation Sans Regular's outlines,
// by `scripts/generate-label-glyph-ink.mjs`. These checks hold for any table that generator writes.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { atomLabelReferenceGlyphBox } from "./atomLabelInk.fixture";
import { sansSerifLabelFontInk, sansSerifLabelGlyphInk } from "./labelGlyphInk.generated";

const labelCharacters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-";
const source = readFileSync(new URL("./labelGlyphInk.generated.ts", import.meta.url), "utf8");
const header = source.slice(0, source.indexOf("*/"));

describe("the label glyph ink table", () => {
  it("has every label character and nothing else, in both tables", () => {
    expect(Object.keys(sansSerifLabelGlyphInk).sort()).toEqual([...labelCharacters].sort());
    expect(Object.keys(sansSerifLabelFontInk).sort()).toEqual([...labelCharacters].sort());
  });

  it("gives every character a box holding its Core14 AFM box and Liberation Sans's ink", () => {
    for (const character of labelCharacters) {
      const [left, bottom, right, top] = sansSerifLabelGlyphInk[character]!;
      const afm = atomLabelReferenceGlyphBox("helvetica", character)!;
      expect(afm, character).toBeDefined();
      expect(left, character).toBeLessThanOrEqual(afm.llx / 1000);
      expect(bottom, character).toBeLessThanOrEqual(afm.lly / 1000);
      expect(right, character).toBeGreaterThanOrEqual(afm.urx / 1000);
      expect(top, character).toBeGreaterThanOrEqual(afm.ury / 1000);
      // The font's own ink, rounded to 0.0001 em, inside the box rounded outward to 0.001 em.
      const [inkLeft, inkBottom, inkRight, inkTop] = sansSerifLabelFontInk[character]!;
      expect(inkLeft, character).toBeLessThan(inkRight);
      expect(inkBottom, character).toBeLessThan(inkTop);
      expect(left, character).toBeLessThanOrEqual(inkLeft + 1e-4);
      expect(bottom, character).toBeLessThanOrEqual(inkBottom + 1e-4);
      expect(right, character).toBeGreaterThanOrEqual(inkRight - 1e-4);
      expect(top, character).toBeGreaterThanOrEqual(inkTop - 1e-4);
      // And no more: each side is the AFM box's or the font ink's, rounded outward by under 0.001 em.
      expect(left, character).toBeGreaterThan(Math.min(afm.llx / 1000, inkLeft) - 0.0011);
      expect(top, character).toBeLessThan(Math.max(afm.ury / 1000, inkTop) + 0.0011);
    }
  });

  it("rounds no corner by more than its box allows", () => {
    for (const character of labelCharacters) {
      const [left, bottom, right, top, topLeft, topRight, bottomRight, bottomLeft] = sansSerifLabelGlyphInk[character]!;
      const width = right - left;
      const height = top - bottom;
      for (const radius of [topLeft, topRight, bottomRight, bottomLeft]) {
        expect(radius, character).toBeGreaterThanOrEqual(0);
        expect(radius, character).toBeLessThanOrEqual(Math.min(width, height) / 2 + 1e-9);
      }
      // Two corners on one side never round past each other.
      expect(topLeft! + topRight!, character).toBeLessThanOrEqual(width + 1e-9);
      expect(bottomLeft! + bottomRight!, character).toBeLessThanOrEqual(width + 1e-9);
      expect(topLeft! + bottomLeft!, character).toBeLessThanOrEqual(height + 1e-9);
      expect(topRight! + bottomRight!, character).toBeLessThanOrEqual(height + 1e-9);
    }
  });

  it("keeps Adobe's notices and permission paragraph intact, as the text metrics table carries them", () => {
    const metrics = readFileSync(new URL("./textMetrics.generated.ts", import.meta.url), "utf8");
    const adobe = metrics.match(/^\/\*\n([\s\S]*?)\n\nModified:/)![1]!;
    expect(adobe).toContain("Adobe Systems Incorporated");
    expect(header.startsWith(`/*\n${adobe}\n\nModified:`)).toBe(true);
    expect(header).toContain("This file and the 14 PostScript(R) AFM files it accompanies may be used, copied,\n"
      + "and distributed for any purpose and without charge, with or without modification,\n"
      + "provided that all copyright notices are retained; that the AFM files are not\n"
      + "distributed without this file; that all modifications to this file or any of\n"
      + "the AFM files are prominently noted in the modified file(s); and that this\n"
      + "paragraph is not modified. Adobe Systems has no responsibility or obligation\n"
      + "to support the use of the AFM files.");
    expect(header.match(/Adobe Systems Incorporated/g)).toHaveLength(5);
  });

  it("names its one font, by version, SHA-256 and licence, and no other", () => {
    expect(header).toContain("Liberation Sans Regular");
    expect(header).toContain("SHA-256: 76d04c18ea243f426b7de1f3ad208e927008f961dc5945e5aad352d0dfde8ee8");
    expect(header).toContain("Name-table version: Version 2.1.5\n");
    expect(header).toContain("Name-table licence description: Licensed under the SIL Open Font License, Version 1.1\n");
    expect(header).toContain("Licence: SIL Open Font License, Version 1.1\n");
    // Only 2.1.5, under the OFL: no other release, licence or file.
    expect(header).toContain("File: LiberationSans-Regular.ttf, Liberation Fonts 2.1.5\n");
    expect([...header.matchAll(/\b\d+\.\d+\.\d+\b/g)].map((match) => match[0])).toEqual(["2.1.5", "2.1.5"]);
    expect(header).not.toMatch(/GPL|exception/i);
    expect(header).toContain("Copyright (c) 2012 Red Hat, Inc.");
    expect(header).toContain("Digitized data copyright (c) 2010 Google Corporation");
    expect(header).not.toMatch(/Arial|Apple|Helvetica\.ttc/);
  });

  it("is generated from Liberation Sans Regular 2.1.5 alone, pinned, and every notice names that release and licence", () => {
    const generator = readFileSync(new URL("../scripts/generate-label-glyph-ink.mjs", import.meta.url), "utf8");
    expect(generator).toContain('sha256: "76d04c18ea243f426b7de1f3ad208e927008f961dc5945e5aad352d0dfde8ee8"');
    expect(generator).toContain('version: "Version 2.1.5"');
    const notices = {
      generator,
      notice: readFileSync(new URL("../../../NOTICE", import.meta.url), "utf8"),
      inventory: readFileSync(new URL("../../../docs/architecture/dependency-inventory.md", import.meta.url), "utf8"),
      readme: readFileSync(new URL("../README.md", import.meta.url), "utf8")
    };
    // Where each names the font: NOTICE's paragraph, the inventory's row, the README's section, the generator.
    const sections = {
      generator,
      notice: notices.notice.slice(notices.notice.indexOf("\nLiberation Sans Regular")).split("\n\n")[0]!,
      inventory: notices.inventory.split("\n").find((line) => line.startsWith("| Liberation Sans Regular"))!,
      readme: notices.readme.slice(notices.readme.indexOf("### Label glyph ink"), notices.readme.indexOf("### Editor allowance"))
    };
    for (const [name, text] of Object.entries(sections)) {
      expect(text, name).toMatch(/Liberation Sans Regular[^\n]*2\.1\.5|Version 2\.1\.5/);
      // No other release, file or licence of it: every version is 2.1.5, every SHA-256 the pinned one.
      for (const [version] of text.matchAll(/\b\d+\.\d+\.\d+\b/g)) expect(version, name).toBe("2.1.5");
      for (const [hash] of text.matchAll(/\b[0-9a-f]{64}\b/g)) expect(hash, name).toBe("76d04c18ea243f426b7de1f3ad208e927008f961dc5945e5aad352d0dfde8ee8");
      expect(text, name).toContain("76d04c18ea243f426b7de1f3ad208e927008f961dc5945e5aad352d0dfde8ee8");
      expect(text, name).not.toMatch(/GPL|font exception|Liberation Fonts license/i);
    }
    for (const name of ["notice", "inventory", "readme"] as const) expect(sections[name], name).toContain("SIL Open Font License 1.1");
    // NOTICE and the inventory point to the OFL 1.1 text, and say what is passed on with the same verb.
    for (const name of ["notice", "inventory"] as const) {
      expect(sections[name], name).toContain("Full licence text: the OFL 1.1 in the Liberation Fonts licence file");
      expect(sections[name], name).toContain("https://openfontlicense.org");
      expect(sections[name], name).toMatch(/Only numbers[^.]* are redistributed/);
      expect(sections[name], name).not.toMatch(/are shipped/);
    }
  });
});
