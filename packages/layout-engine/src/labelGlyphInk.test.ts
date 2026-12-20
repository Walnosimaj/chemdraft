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
    expect(header).toContain("SHA-256: f8ace1f892b2bd9dc1792ba7f097fa7588f84fed48321480e04de5390828221f");
    expect(header).toMatch(/Name-table version: Version \d+\.\d+/);
    expect(header).toContain("SIL Open Font License, Version 1.1");
    expect(header).toContain("Copyright (c) 2012 Red Hat, Inc.");
    expect(header).toContain("Digitized data copyright (c) 2010 Google Corporation");
    expect(header).not.toMatch(/Arial|Apple|Helvetica\.ttc/);
  });
});
