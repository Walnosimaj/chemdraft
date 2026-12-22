import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_TEXT_FONT_MESSAGE, type RasterFontOptionsRequest, type ResvgFontOptions } from "./rasterFonts";

/** What the process-wide `rasterFontOptions` answers, set per test; and every option set Resvg was built with. */
const wiring = vi.hoisted(() => ({
  fontOptions: (_svg: string, _request?: RasterFontOptionsRequest): ResvgFontOptions | undefined => undefined,
  resvgOptions: [] as unknown[]
}));

vi.mock("./rasterFonts", async (importOriginal) => ({
  ...await importOriginal<typeof import("./rasterFonts")>(),
  rasterFontOptions: (svg: string, request?: RasterFontOptionsRequest) => wiring.fontOptions(svg, request)
}));

vi.mock("@resvg/resvg-js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@resvg/resvg-js")>();
  class Resvg extends actual.Resvg {
    constructor(svg: string | Buffer, options?: ConstructorParameters<typeof actual.Resvg>[1]) {
      wiring.resvgOptions.push(options);
      super(svg, options);
    }
  }
  return { ...actual, Resvg };
});

const { renderSmilesToAssets, svgToPng } = await import("./document");
const { runRenderCommand } = await import("./commands/render");
const { runGridCommand } = await import("./commands/grid");

const PYRIDINE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><text x="0" y="9" font-family="Arial, Helvetica, sans-serif">N</text></svg>';
const STAND_IN = { sansSerifFamily: "Liberation Sans", serifFamily: "Liberation Sans", defaultFontFamily: "Liberation Sans" };

function refuseWithoutFont(_svg: string, request?: RasterFontOptionsRequest): undefined {
  if (request?.refuseWithoutFont !== false) throw new Error(NO_TEXT_FONT_MESSAGE);
  return undefined;
}

function memoryIo() {
  const stdout: string[] = [];
  return { stdout, io: { stdout: (line: string) => { stdout.push(line); }, stderr: () => undefined } };
}

let outputDirectory = "";
beforeEach(async () => {
  wiring.resvgOptions.length = 0;
  wiring.fontOptions = () => undefined;
  outputDirectory = await mkdtemp(join(tmpdir(), "chemdraft-raster-fonts-"));
});
afterEach(async () => {
  await rm(outputDirectory, { recursive: true, force: true });
});

describe("svgToPng", () => {
  it("passes the chosen family to Resvg in both figure styles", () => {
    wiring.fontOptions = () => STAND_IN;
    svgToPng(PYRIDINE_SVG, 40);
    svgToPng(PYRIDINE_SVG, 40, "document", 300);
    expect(wiring.resvgOptions).toEqual([
      { fitTo: { mode: "width", value: 40 }, font: STAND_IN },
      { dpi: 300, font: STAND_IN }
    ]);
  });

  it("leaves Resvg's font options alone when nothing was chosen", () => {
    svgToPng(PYRIDINE_SVG, 40);
    expect(wiring.resvgOptions).toEqual([{ fitTo: { mode: "width", value: 40 } }]);
  });
});

describe("SVG output on a computer with no font", () => {
  it("renderSmilesToAssets refuses only the PNG, when it is read", async () => {
    wiring.fontOptions = refuseWithoutFont;
    const rendered = await renderSmilesToAssets("c1ccncc1");
    expect(rendered.svg).toContain("<text");
    expect(() => rendered.png).toThrow(NO_TEXT_FONT_MESSAGE);
  });

  it("render writes an SVG and refuses a PNG", async () => {
    wiring.fontOptions = refuseWithoutFont;
    const svgOut = join(outputDirectory, "pyridine.svg");
    const svg = memoryIo();
    await expect(runRenderCommand(["--smiles", "c1ccncc1", "--out", svgOut], svg.io)).resolves.toBe(0);
    expect(await readFile(svgOut, "utf8")).toContain("<text");

    const png = memoryIo();
    await expect(runRenderCommand(["--smiles", "c1ccncc1", "--out", join(outputDirectory, "pyridine.png")], png.io)).resolves.toBe(1);
    expect(JSON.parse(png.stdout[0]!)).toMatchObject({ ok: false, error: expect.stringContaining(NO_TEXT_FONT_MESSAGE) });
  });

  it("grid writes an SVG and refuses a PNG", async () => {
    wiring.fontOptions = refuseWithoutFont;
    const jobs = join(outputDirectory, "jobs.json");
    await writeFile(jobs, JSON.stringify([{ name: "a", smiles: "c1ccncc1" }, { name: "b", smiles: "CCN" }]));
    const svgOut = join(outputDirectory, "grid.svg");
    await expect(runGridCommand(["--batch", jobs, "--out", svgOut], memoryIo().io)).resolves.toBe(0);
    expect(await readFile(svgOut, "utf8")).toContain("<text");

    const png = memoryIo();
    await expect(runGridCommand(["--batch", jobs, "--out", join(outputDirectory, "grid.png")], png.io)).resolves.toBe(1);
    expect(png.stdout.join("\n")).toContain(NO_TEXT_FONT_MESSAGE);
  });
});
