import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  NO_TEXT_FONT_MESSAGE, chooseRasterFont, createRasterFontOptions, createResvgFontProbe, svgHasText, type RasterFontProbe
} from "./rasterFonts";

/**
 * A fake resvg-js 2.6: `installed` in the order fonts load. A missing family draws in the fallback, which
 * is `fallbackFamily` when installed and otherwise the first font loaded, as resvg-js does. `looks` maps
 * a family to how it draws (fonts with the same outlines draw alike).
 */
function fakeProbe(installed: string[], looks: Record<string, string> = {}) {
  const calls: Array<{ families: readonly string[]; fallbackFamily: string | undefined }> = [];
  const probe: RasterFontProbe = (families, fallbackFamily) => {
    calls.push({ families, fallbackFamily });
    const fallback = fallbackFamily !== undefined && installed.includes(fallbackFamily) ? fallbackFamily : installed[0];
    return families.map((family) => {
      const drawn = installed.includes(family) ? family : fallback;
      return drawn === undefined ? "" : `drawn in ${looks[drawn] ?? drawn}`;
    });
  };
  return { probe, calls };
}

const PYRIDINE_SVG = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0L9 9"/><text x="0" y="9" font-family="Arial, Helvetica, sans-serif"><tspan>N</tspan></text></svg>';
const BENZENE_SVG = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0L9 9"/><text x="0" y="9"> <tspan> </tspan></text></svg>';

describe("chooseRasterFont", () => {
  it("keeps the options unchanged when Arial is installed, after one probe", () => {
    const { probe, calls } = fakeProbe(["Apple Symbols", "Arial", "Liberation Sans"]);
    expect(chooseRasterFont(probe)).toEqual({ kind: "unchanged" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.fallbackFamily).toBeUndefined();
  });

  it("keeps the options unchanged when Arial is the first font loaded", () => {
    expect(chooseRasterFont(fakeProbe(["Arial", "Times New Roman"]).probe)).toEqual({ kind: "unchanged" });
    expect(chooseRasterFont(fakeProbe(["Arial", "Noto Sans", "Liberation Sans"]).probe)).toEqual({ kind: "unchanged" });
  });

  it("keeps the options unchanged when the first font only looks like Arial", () => {
    const { probe } = fakeProbe(["Arial Unicode MS", "Arial", "Open Sans"], { "Arial Unicode MS": "Arial" });
    expect(chooseRasterFont(probe)).toEqual({ kind: "unchanged" });
  });

  it("picks Liberation Sans over a decoy icon font loaded first", () => {
    const { probe } = fakeProbe(["Wingdings", "DejaVu Sans", "Liberation Sans", "Liberation Sans Bold"]);
    expect(chooseRasterFont(probe)).toEqual({ kind: "stand-in", family: "Liberation Sans" });
  });

  it("picks DejaVu Sans when it is the only text font", () => {
    expect(chooseRasterFont(fakeProbe(["Wingdings", "DejaVu Sans"]).probe)).toEqual({ kind: "stand-in", family: "DejaVu Sans" });
  });

  it("prefers an earlier candidate that is itself the first font loaded", () => {
    const { probe, calls } = fakeProbe(["DejaVu Sans", "Cantarell", "Noto Sans"]);
    expect(chooseRasterFont(probe)).toEqual({ kind: "stand-in", family: "DejaVu Sans" });
    expect(calls).toHaveLength(2);
    expect(calls[1]!.fallbackFamily).toBe("Noto Sans");
  });

  it("reports no font when nothing draws", () => {
    expect(chooseRasterFont(fakeProbe([]).probe)).toEqual({ kind: "none" });
  });
});

describe("createRasterFontOptions", () => {
  it("passes the stand-in as the sans-serif, serif and default family, probing once per process", () => {
    const { probe, calls } = fakeProbe(["Wingdings", "Liberation Sans"]);
    const options = createRasterFontOptions(probe);
    const expected = { sansSerifFamily: "Liberation Sans", serifFamily: "Liberation Sans", defaultFontFamily: "Liberation Sans" };
    expect(options(PYRIDINE_SVG)).toEqual(expected);
    expect(options(PYRIDINE_SVG)).toEqual(expected);
    expect(calls).toHaveLength(2);
  });

  it("leaves the options as they are when Arial is installed or the drawing has no text", () => {
    const { probe, calls } = fakeProbe(["Arial"]);
    const options = createRasterFontOptions(probe);
    expect(options(BENZENE_SVG)).toBeUndefined();
    expect(calls).toHaveLength(0);
    expect(options(PYRIDINE_SVG)).toBeUndefined();
  });

  it("refuses text when no font draws it, but not a drawing without text", () => {
    const options = createRasterFontOptions(fakeProbe([]).probe);
    expect(() => options(PYRIDINE_SVG)).toThrow(NO_TEXT_FONT_MESSAGE);
    expect(NO_TEXT_FONT_MESSAGE).toBe("Could not export PNG: no font for text is installed. Install a font such as Liberation Sans and try again.");
    expect(options(BENZENE_SVG)).toBeUndefined();
    expect(options(PYRIDINE_SVG, { refuseWithoutFont: false })).toBeUndefined();
  });
});

describe("createRasterFontOptions in a long-running process", () => {
  it("probes again after finding no font, and finds a font installed later", () => {
    const installed: string[] = [];
    const calls: string[][] = [];
    const probe: RasterFontProbe = (families, fallbackFamily) => {
      calls.push([...families]);
      return fakeProbe(installed).probe(families, fallbackFamily);
    };
    const options = createRasterFontOptions(probe);
    expect(() => options(PYRIDINE_SVG)).toThrow(NO_TEXT_FONT_MESSAGE);
    expect(() => options(PYRIDINE_SVG)).toThrow(NO_TEXT_FONT_MESSAGE);
    expect(calls).toHaveLength(2);
    installed.push("Wingdings", "Liberation Sans");
    expect(options(PYRIDINE_SVG)).toEqual({ sansSerifFamily: "Liberation Sans", serifFamily: "Liberation Sans", defaultFontFamily: "Liberation Sans" });
    const probes = calls.length;
    options(PYRIDINE_SVG);
    expect(calls).toHaveLength(probes);
  });

  it("treats a probe that throws as Arial present, keeping resvg-js's defaults", () => {
    let probes = 0;
    const options = createRasterFontOptions(() => {
      probes += 1;
      throw new Error("probe failed");
    });
    expect(options(PYRIDINE_SVG)).toBeUndefined();
    expect(options(PYRIDINE_SVG)).toBeUndefined();
    expect(probes).toBe(1);
  });
});

describe("svgHasText", () => {
  it("finds non-blank text only", () => {
    expect(svgHasText(PYRIDINE_SVG)).toBe(true);
    expect(svgHasText(BENZENE_SVG)).toBe(false);
    expect(svgHasText('<svg><text x="1"/><textPath/></svg>')).toBe(false);
    expect(svgHasText('<svg><text>&#160;</text></svg>')).toBe(true);
  });
});

describe("createResvgFontProbe", () => {
  // A font committed to the repository, so the result does not depend on this computer's fonts.
  const fontFiles = [fileURLToPath(new URL("../../../apps/desktop/src/assets/fonts/PatrickHand-Regular.ttf", import.meta.url))];

  it("draws a missing family in the fallback and nothing without fonts", () => {
    const probe = createResvgFontProbe({ loadSystemFonts: false, fontFiles });
    const [missing, arial, patrick] = probe(["No Such Family", "Arial", "Patrick Hand"], undefined);
    expect(missing).not.toBe("");
    expect(arial).toBe(missing);
    expect(patrick).toBe(missing);
    expect(probe(["No Such Family", "Arial"], "Patrick Hand")).toEqual([missing, missing]);

    expect(createResvgFontProbe({ loadSystemFonts: false })(["Arial", "Patrick Hand"], undefined)).toEqual(["", ""]);
    expect(chooseRasterFont(createResvgFontProbe({ loadSystemFonts: false }))).toEqual({ kind: "none" });
  });
});
