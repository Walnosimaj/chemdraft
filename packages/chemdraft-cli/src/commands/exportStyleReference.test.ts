import * as fs from "node:fs";
import * as fsPromises from "node:fs/promises";
import { mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { openChemDraftPayload, readCdxmlDocumentStyle } from "@chemdraft/cdx-compat";
import { resolveStructureTemplateName } from "@chemdraft/document-workflow-core";
import { applyPatches, createPageLayout, type MoleculeObject } from "@chemdraft/chem-core";
import { resetRdkitForTesting } from "@chemdraft/rdkit-adapter";

import { buildSmilesDocument, canonicalSmiles } from "../document";
import {
  CDXML_STYLE_REFERENCE_ENV,
  loadStyleReference,
  refuseNonLocalWindowsPath,
  resolveStyleReference,
  validateStyleReferenceArgumentPath
} from "../styleReference";
import { exportPerJobFormat, runExportCommand } from "./export";

vi.setConfig({ testTimeout: 60_000 });

// Every filesystem function of both modules styleReference.ts imports (node:fs for `constants`,
// node:fs/promises for lstat, stat and open) is wrapped, so a test can prove a refused path reached
// none of them. The positive-control test below proves the wrapper sees the module's own calls.
async function wrapFilesystemModule<T extends object>(importOriginal: () => Promise<T>): Promise<T & { default: unknown }> {
  const actual = await importOriginal();
  const wrapped: Record<string, unknown> = { ...(actual as Record<string, unknown>) };
  for (const [name, value] of Object.entries(actual)) {
    if (typeof value === "function") wrapped[name] = vi.fn(value as (...args: never[]) => unknown);
  }
  return { ...(wrapped as T), default: wrapped };
}

vi.mock("node:fs/promises", async (importOriginal) => wrapFilesystemModule(importOriginal<typeof import("node:fs/promises")>));
vi.mock("node:fs", async (importOriginal) => wrapFilesystemModule(importOriginal<typeof import("node:fs")>));

function filesystemCalls(): string[] {
  return [["fs", fs], ["fs/promises", fsPromises]].flatMap(([label, module]) =>
    Object.entries(module as Record<string, unknown>)
      .filter(([, value]) => vi.isMockFunction(value) && value.mock.calls.length > 0)
      .map(([name]) => `${label as string}.${name}`)
  );
}

function resetFilesystemCalls(): void {
  for (const module of [fs, fsPromises] as Array<Record<string, unknown>>) {
    for (const value of Object.values(module)) if (vi.isMockFunction(value)) value.mockClear();
  }
}

const CAFFEINE = "CN1C=NC2=C1C(=O)N(C(=O)N2C)C";
const L_ALANINE = "C[C@H](N)C(=O)O";

/** Synthetic document-style reference: 14.4 pt bonds and 10 pt Helvetica labels. */
const REFERENCE = [
  '<?xml version="1.0" encoding="UTF-8" ?>',
  '<CDXML CreationProgram="Reference" LabelFont="21" LabelSize="10" LabelFace="96" HashSpacing="2.83"',
  ' MarginWidth="1" LineWidth="0.90" BoldWidth="2" BondLength="14.40" BondSpacing="14" ChainAngle="120">',
  '<fonttable><font id="21" charset="x-mac-roman" name="Helvetica"/></fonttable>',
  '<page id="1"/>',
  "</CDXML>"
].join("\n");

let directory: string;
let reference: string;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "chemdraft-export-style-"));
  reference = join(directory, "reference.cdxml");
  await writeFile(reference, REFERENCE);
});

afterAll(async () => {
  resetRdkitForTesting();
  await rm(directory, { recursive: true, force: true });
});

function collectIo() {
  const stdoutLines: string[] = [];
  const stderrLines: string[] = [];
  return {
    stdoutLines,
    stderrLines,
    stdout: (line: string) => stdoutLines.push(line),
    stderr: (line: string) => stderrLines.push(line)
  };
}

/** Visible-layer bond lengths in points, read straight from the CDXML a reader would draw. CDXML
 *  coordinates carry four decimals, so lengths match the target to about 0.001 pt. */
function visibleBondLengths(contents: string): number[] {
  const points = new Map<string, [number, number]>();
  for (const match of contents.matchAll(/<n id="(\d+)" p="([-\d.]+) ([-\d.]+)"/g)) {
    points.set(match[1]!, [Number(match[2]), Number(match[3])]);
  }
  return [...contents.matchAll(/<b id="\d+" B="(\d+)" E="(\d+)"/g)].map((match) => {
    const [x1, y1] = points.get(match[1]!)!;
    const [x2, y2] = points.get(match[2]!)!;
    return Math.hypot(x2 - x1, y2 - y1);
  });
}

/** The chemical records another CDXML reader sees, without consulting the embedded native payload. */
function visibleChemistry(contents: string) {
  const attributes = (record: string): Record<string, string> => {
    const result: Record<string, string> = {};
    for (const match of record.matchAll(/ ([A-Za-z_][\w.:-]*)="([^"]*)"/g)) result[match[1]!] = match[2]!;
    return result;
  };
  const atoms = [...contents.matchAll(/<n\b[^>]*>/g)].map(match => {
    const atom = attributes(match[0]);
    return { id: atom.id, element: atom.Element, charge: atom.Charge, isotope: atom.Isotope };
  });
  const bonds = [...contents.matchAll(/<b\b[^>]*>/g)].map(match => {
    const bond = attributes(match[0]);
    return { order: bond.Order, display: bond.Display, display2: bond.Display2, begin: bond.B, end: bond.E };
  });
  return { atoms, bonds };
}

function reopenedMolecule(contents: string): MoleculeObject {
  const opened = openChemDraftPayload(contents);
  expect(opened.source).toBe("native-payload");
  expect(opened.conflict).toBeUndefined();
  return opened.document!.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
}

it("resolves a flag, then an argument, then the explicit environment variable", () => {
  const env = { [CDXML_STYLE_REFERENCE_ENV]: reference };
  expect(resolveStyleReference({ flag: "flag.cdxml", argument: "argument.cdxml", env })).toEqual({
    path: "flag.cdxml", source: "flag"
  });
  expect(resolveStyleReference({ argument: "argument.cdxml", env })).toEqual({
    path: "argument.cdxml", source: "argument"
  });
  expect(resolveStyleReference({ env })).toEqual({ path: reference, source: "environment" });
  expect(resolveStyleReference({ env: { [CDXML_STYLE_REFERENCE_ENV]: " " } })).toBeUndefined();
});

describe("chemdraft export --style-reference", () => {
  it("draws CDXML at the reference's bond length and declares its settings", async () => {
    const out = join(directory, "caffeine.cdxml");
    const io = collectIo();
    expect(await runExportCommand(["--smiles", CAFFEINE, "--out", out, "--style-reference", reference], io, {})).toBe(0);

    const contents = await readFile(out, "utf8");
    for (const length of visibleBondLengths(contents)) expect(length).toBeCloseTo(14.4, 2);
    expect(readCdxmlDocumentStyle(contents).style).toMatchObject({
      bondLengthPt: 14.4, labelSizePt: 10, labelFontName: "Helvetica", lineWidthPt: 0.9, boldWidthPt: 2
    });

    const molecule = reopenedMolecule(contents);
    expect(molecule.atoms).toHaveLength(14);
    expect(molecule.bonds).toHaveLength(15);
    expect(molecule.style).toMatchObject({ bondLengthPx: 19.2, atomLabelFontSizePx: 13.3333, bondStrokeWidthPx: 1.2 });
    expect(JSON.parse(io.stdoutLines[0]!)).toMatchObject({
      ok: true, format: "cdxml", styleReference: { path: reference, source: "flag" }, warnings: []
    });
  });

  it("keeps stereochemistry: the identity check still runs on the styled file", async () => {
    const out = join(directory, "l-alanine.cdxml");
    const io = collectIo();
    expect(await runExportCommand(["--smiles", L_ALANINE, "--out", out, "--style-reference", reference], io, {})).toBe(0);
    expect(JSON.parse(io.stdoutLines[0]!)).toMatchObject({ ok: true, smiles: L_ALANINE });
    for (const length of visibleBondLengths(await readFile(out, "utf8"))) expect(length).toBeCloseTo(14.4, 2);

    const plainOut = join(directory, "l-alanine-unstyled.cdxml");
    const plainIo = collectIo();
    expect(await runExportCommand(["--smiles", L_ALANINE, "--out", plainOut], plainIo, {})).toBe(0);
    const styledChemistry = visibleChemistry(await readFile(out, "utf8"));
    const plainChemistry = visibleChemistry(await readFile(plainOut, "utf8"));
    expect(styledChemistry.atoms.length).toBeGreaterThan(0);
    expect(styledChemistry.bonds.some(bond => bond.display?.toLowerCase().includes("wedge") || bond.display?.toLowerCase().includes("hash"))).toBe(true);
    expect(styledChemistry).toEqual(plainChemistry);
  });

  it("styles every structure in a CDXML batch", async () => {
    const jobs = join(directory, "jobs.json");
    const outDir = join(directory, "batch");
    await writeFile(jobs, JSON.stringify([{ name: "caffeine", smiles: CAFFEINE }, { name: "ethanol", smiles: "CCO" }]));
    const io = collectIo();
    expect(await runExportCommand(
      ["--batch", jobs, "--out-dir", outDir, "--format", "cdxml", "--style-reference", reference], io, {}
    )).toBe(0);
    for (const name of ["caffeine", "ethanol"]) {
      const contents = await readFile(join(outDir, `${name}.cdxml`), "utf8");
      expect(contents).toContain('BondLength="14.4"');
      for (const length of visibleBondLengths(contents)) expect(length).toBeCloseTo(14.4, 2);
    }
    expect(io.stdoutLines.map(line => JSON.parse(line).styleReference)).toEqual([
      { path: reference, source: "flag" }, { path: reference, source: "flag" }
    ]);
    expect(io.stderrLines).toContain("Exporting caffeine…");
  });

  it("includes the selected reference in a failed CDXML job record", async () => {
    const io = collectIo();
    const out = join(directory, "invalid-structure.cdxml");
    expect(await runExportCommand(["--smiles", "C1CC", "--out", out, "--style-reference", reference], io)).toBe(1);
    expect(JSON.parse(io.stdoutLines[0]!)).toMatchObject({
      ok: false, styleReference: { path: reference, source: "flag" }
    });
    await expect(readFile(out)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it(`uses and reports the reference named by ${CDXML_STYLE_REFERENCE_ENV}`, async () => {
    const out = join(directory, "from-env.cdxml");
    const io = collectIo();
    vi.stubEnv(CDXML_STYLE_REFERENCE_ENV, reference);
    try {
      expect(await runExportCommand(["--smiles", "CCO", "--out", out], io)).toBe(0);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(await readFile(out, "utf8")).toContain('BondLength="14.4"');
    expect(JSON.parse(io.stdoutLines[0]!)).toMatchObject({
      ok: true, styleReference: { path: reference, source: "environment" }
    });
  });

  it("lets --style-reference override the reference named in the environment", async () => {
    const other = join(directory, "other.cdxml");
    await writeFile(other, REFERENCE.replace('BondLength="14.40"', 'BondLength="20"'));
    const out = join(directory, "override.cdxml");
    const io = collectIo();
    expect(await runExportCommand(
      ["--smiles", "CCO", "--out", out, "--style-reference", other],
      io, { env: { [CDXML_STYLE_REFERENCE_ENV]: reference } }
    )).toBe(0);
    expect(JSON.parse(io.stdoutLines[0]!).styleReference).toEqual({ path: other, source: "flag" });
    for (const length of visibleBondLengths(await readFile(out, "utf8"))) expect(length).toBeCloseTo(20, 2);
  });

  it("ignores the environment reference for formats other than CDXML", async () => {
    const out = join(directory, "plain.mol");
    const io = collectIo();
    expect(await runExportCommand(["--smiles", "CCO", "--out", out], io, {
      env: { [CDXML_STYLE_REFERENCE_ENV]: join(directory, "missing.cdxml") }
    })).toBe(0);
    expect(JSON.parse(io.stdoutLines[0]!)).not.toHaveProperty("styleReference");
  });

  it("omits the report and uses the built-in style even when a file exists in the home config directory", async () => {
    const out = join(directory, "unstyled.cdxml");
    const home = join(directory, "home");
    const config = join(home, ".config", "chemdraft");
    await mkdir(config, { recursive: true });
    await writeFile(join(config, "cdxml-style.cdxml"), REFERENCE);
    const io = collectIo();
    vi.stubEnv("HOME", home);
    vi.stubEnv("USERPROFILE", home);
    vi.stubEnv("XDG_CONFIG_HOME", join(home, ".config"));
    vi.stubEnv(CDXML_STYLE_REFERENCE_ENV, undefined);
    try {
      expect(await runExportCommand(["--smiles", "CCO", "--out", out], io)).toBe(0);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(JSON.parse(io.stdoutLines[0]!)).not.toHaveProperty("styleReference");
    // The root keeps only what an unstyled export always writes (the visible-hash version and the
    // page setup); no style attribute and no font table appear.
    const contents = await readFile(out, "utf8");
    expect(contents).toMatch(/<CDXML CreationProgram="ChemDraft"[^>]*>/);
    expect(contents).not.toMatch(/<CDXML [^>]*(?:LabelFont|LabelSize|BondLength|LineWidth)=/);
  });

  it("warns about structure settings the reference leaves unset", async () => {
    const partial = join(directory, "partial.cdxml");
    await writeFile(partial, '<?xml version="1.0"?><CDXML BondLength="14.4"><page id="1"/></CDXML>');
    const io = collectIo();
    expect(await runExportCommand(["--smiles", "CCO", "--out", join(directory, "partial-out.cdxml"), "--style-reference", partial], io, {})).toBe(0);
    const [warning] = (JSON.parse(io.stdoutLines[0]!) as { warnings: string[] }).warnings;
    expect(warning).toContain("sets no LineWidth, BoldWidth");
    expect(warning).toContain("ChemDraft's own values were kept");
  });

  it("refuses --style-reference with a format other than CDXML", async () => {
    const io = collectIo();
    expect(await runExportCommand(["--smiles", "CCO", "--out", join(directory, "x.pdf"), "--style-reference", reference], io, {})).toBe(2);
    expect(io.stderrLines.join("\n")).toContain("--style-reference applies only to CDXML exports, not --format pdf");
  });

  it.each([
    ["a missing file", () => join(directory, "nope.cdxml"), "ENOENT"],
    ["a directory", () => directory, "it is not a regular file"]
  ])("fails the run with exit 2 for %s", async (_name, path, reason) => {
    const io = collectIo();
    const out = join(directory, "never.cdxml");
    expect(await runExportCommand(["--smiles", "CCO", "--out", out, "--style-reference", path()], io, {})).toBe(2);
    expect(io.stderrLines.join("\n")).toContain(reason);
    await expect(readFile(out)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("names the environment variable when its reference is unusable", async () => {
    const broken = join(directory, "broken.cdxml");
    await writeFile(broken, '<?xml version="1.0"?><CDXML BondLength="0"/>');
    const io = collectIo();
    expect(await runExportCommand(["--smiles", "CCO", "--out", join(directory, "never2.cdxml")], io, {
      env: { [CDXML_STYLE_REFERENCE_ENV]: broken }
    })).toBe(2);
    const message = io.stderrLines.join("\n");
    expect(message).toContain(CDXML_STYLE_REFERENCE_ENV);
    expect(message).toContain('BondLength="0" is not a usable value');
  });
});

describe("CDXML style reference round trip", () => {
  it("re-imports a styled export: root settings merged with page setup, one font table, identity kept", async () => {
    const loaded = await loadStyleReference({ path: reference, source: "flag" });
    const built = await buildSmilesDocument(CAFFEINE, { name: "caffeine", drawingStyle: loaded.drawingStyle });
    // A landscape page is not the plain default page, so the root also carries page setup (PrintMargins).
    const document = applyPatches(built.document, [
      { op: "updatePageLayout", pageId: built.document.pages[0]!.id, layout: createPageLayout("letter", "landscape") }
    ]);
    // exportPerJobFormat reopens the written file and checks its canonical SMILES against the input; it throws on a mismatch.
    const exported = await exportPerJobFormat("cdxml", { ...built, document }, loaded.style);
    const contents = exported.contents as string;

    const root = /<CDXML [^>]*>/.exec(contents)![0];
    const rootNames = [...root.matchAll(/ ([A-Za-z_][\w.:-]*)="/g)].map((match) => match[1]!);
    expect(new Set(rootNames).size).toBe(rootNames.length);
    expect(rootNames).toEqual(expect.arrayContaining([
      "CreationProgram", "PrintMargins", "LabelFont", "LabelSize", "LabelFace", "HashSpacing", "MarginWidth",
      "LineWidth", "BoldWidth", "BondLength", "BondSpacing", "ChainAngle"
    ]));

    const fontTables = contents.match(/<fonttable>[\s\S]*?<\/fonttable>/g) ?? [];
    expect(fontTables).toHaveLength(1);
    const fontIds = new Map([...fontTables[0]!.matchAll(/<font id="(\d+)"[^>]* name="([^"]*)"/g)].map((match) => [match[1]!, match[2]!]));
    expect(fontIds.size).toBe(fontTables[0]!.match(/<font /g)!.length);
    expect(fontIds.get(/ LabelFont="(\d+)"/.exec(root)![1]!)).toBe("Helvetica");
    for (const match of contents.matchAll(/ font="(\d+)"/g)) expect(fontIds.has(match[1]!)).toBe(true);

    expect(readCdxmlDocumentStyle(contents).style).toEqual(loaded.style);
    const molecule = reopenedMolecule(contents);
    expect(molecule.style).toMatchObject({ bondLengthPx: 19.2, atomLabelFontFamily: "Helvetica, Arial, sans-serif" });
    expect(await canonicalSmiles(molecule.structure, "re-imported structure")).toBe(await canonicalSmiles(CAFFEINE, "input"));
  });
});

describe("styleReference argument: an input path, checked as an input", () => {
  const argument = (path: string) => ({ path, source: "argument" as const });

  it.each([
    ["win32", "C:\\TEMP\\STYLE~1.CDXML"],
    ["win32", "C:\\TEMP\\STYLE~1.CDX"],
    ["win32", "C:\\Users\\Ana María\\Styles\\ACS 1996, journal.cdxml"],
    ["win32", "C:/TEMP/STYLE~1.CDXML"],
    ["win32", "styles\\house style.cdxml"],
    ["win32", "\\TEMP\\style.cdxml"],
    ["darwin", "//tmp/x.cdxml"],
    ["linux", "//tmp/x.cdxml"],
    ["darwin", "/Users/ana/Styles/ACS 1996, journal.cdxml"],
    ["darwin", "/tmp/STYLE~1.CDX"],
    ["linux", "/home/ana/styles/house+style (v2).CDXML"]
  ] as const)("accepts the %s input path %s before reading it", (platform, path) => {
    expect(() => validateStyleReferenceArgumentPath(argument(path), platform)).not.toThrow();
  });

  it.each([
    ["win32", "C:\\TEMP\\NUL.cdxml", "Windows device name"],
    ["win32", "C:\\TEMP\\..\\style.cdxml", "parent traversal"],
    ["darwin", "/tmp/../style.cdxml", "parent traversal"],
    ["darwin", "/tmp/style\0.cdxml", "NUL character"],
    ["win32", "C:\\TEMP\\style.txt", "does not have a .cdxml extension"],
    ["darwin", "/tmp/reference.cdx", "does not have a .cdxml extension"],
    ["win32", "C:\\TEMP\\LONGSTYLE1.CDX", "does not have a .cdxml extension"]
  ] as const)("refuses the %s input path %s", (platform, path, reason) => {
    expect(() => validateStyleReferenceArgumentPath(argument(path), platform)).toThrow(reason);
  });

  it("loads a CDXML reference through an 8.3 short name with a truncated .CDX extension", async () => {
    const short = join(directory, "STYLE~1.CDX");
    await writeFile(short, REFERENCE);
    const loaded = await loadStyleReference(argument(short));
    expect(loaded.style.bondLengthPt).toBe(14.4);
  });

  it("refuses a short-name .CDX file whose content is not CDXML", async () => {
    const binary = join(directory, "BINARY~1.CDX");
    await writeFile(binary, Buffer.from([0x56, 0x6a, 0x43, 0x44, 0x30, 0x31, 0x30, 0x30, 0x04, 0x03, 0x02, 0x01, 0x00]));
    await expect(loadStyleReference(argument(binary))).rejects.toThrow("accepted only as the 8.3 short name of a CDXML file");
  });

  it("accepts a name the output-filename rules would refuse", async () => {
    const named = join(directory, "ACS 1996, house style.CDXML");
    await writeFile(named, REFERENCE);
    expect((await loadStyleReference(argument(named))).style.bondLengthPt).toBe(14.4);
  });
});

/** Shapes Windows would send to the network or to the device namespace. */
const NETWORK_PATHS = [
  ["\\\\host\\share\\x.cdxml", "network (UNC)"],
  ["//host/share/x.cdxml", "network (UNC)"],
  ["\\/host/share/x.cdxml", "network (UNC)"],
  ["/\\host\\share\\x.cdxml", "network (UNC)"],
  ["\\\\.\\pipe\\x.cdxml", "device-namespace"],
  ["\\\\?\\C:\\x.cdxml", "device-namespace"],
  ["\\\\?\\UNC\\host\\share\\x.cdxml", "network (UNC)"],
  ["//?/UNC/host/share/x.cdxml", "network (UNC)"],
  ["\\\\.\\UNC\\host\\share\\x.cdxml", "network (UNC)"],
  ["\\\\.\\C:\\x.cdxml", "device-namespace"],
  ["//./pipe/x.cdxml", "device-namespace"],
  ["//?/C:/x.cdxml", "device-namespace"]
] as const;

describe("style references: network (UNC) and device-namespace paths are refused by shape", () => {
  it.each(NETWORK_PATHS)("refuses %s on win32 for the MCP argument without touching the filesystem", async (path, kind) => {
    resetFilesystemCalls();
    const reference = { path, source: "argument" as const };
    expect(() => validateStyleReferenceArgumentPath(reference, "win32")).toThrow(kind);
    await expect(loadStyleReference(reference, { platform: "win32" })).rejects.toThrow(kind);
    expect(filesystemCalls()).toEqual([]);
  });

  it.each(NETWORK_PATHS)("refuses %s on win32 for the --style-reference flag without touching the filesystem", async (path, kind) => {
    resetFilesystemCalls();
    const resolved = resolveStyleReference({ flag: path }, "win32")!;
    expect(resolved.source).toBe("flag");
    await expect(loadStyleReference(resolved, { platform: "win32" })).rejects.toThrow(kind);
    expect(filesystemCalls()).toEqual([]);
  });

  it.each(NETWORK_PATHS)("refuses %s on win32 for the environment variable without touching the filesystem", async (path, kind) => {
    resetFilesystemCalls();
    const env = { [CDXML_STYLE_REFERENCE_ENV]: path };
    // The environment lookup resolves the path first, and the written text is checked immediately
    // afterward, so a POSIX host standing in for Windows cannot turn the UNC path into something harmless.
    expect(() => resolveStyleReference({ env }, "win32")).toThrow(kind);
    expect(filesystemCalls()).toEqual([]);
  });

  it.each(NETWORK_PATHS)("refuses %s from the export command's flag and environment on win32", async (path, kind) => {
    resetFilesystemCalls();
    const out = join(directory, "never-written.cdxml");
    for (const options of [{ flag: ["--style-reference", path], env: {} }, { flag: [], env: { [CDXML_STYLE_REFERENCE_ENV]: path } }]) {
      const io = collectIo();
      const code = await runExportCommand(
        ["--smiles", "CCO", "--out", out, ...options.flag],
        io, { env: options.env, platform: "win32" }
      );
      expect(code).not.toBe(0);
      expect(io.stderrLines.join("\n")).toContain(kind);
    }
    expect(filesystemCalls()).toEqual([]);
  });

  it("refuses a path whose win32 resolved form is a network path", () => {
    // Backslash-rooted paths resolve against the current drive; a resolution that begins with two
    // separators is refused the same way. Simulated through a cwd that is itself a UNC share.
    const cwd = vi.spyOn(process, "cwd").mockReturnValue("\\\\host\\share\\work");
    try {
      expect(() => validateStyleReferenceArgumentPath({ path: "styles\\x.cdxml", source: "argument" }, "win32")).toThrow("network (UNC)");
    } finally {
      cwd.mockRestore();
    }
  });

  it("checks a ~ path from the environment after expanding it, with a local home and a share working directory", () => {
    // `~/x.cdxml` names a file in the home directory; the working directory plays no part in it.
    const home = ["C:", "home", "tester"].join(win32.sep);
    vi.stubEnv("HOME", home);
    vi.stubEnv("USERPROFILE", home);
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(win32.sep + win32.sep + ["host", "share", "work"].join(win32.sep));
    try {
      expect(resolveStyleReference({ env: { [CDXML_STYLE_REFERENCE_ENV]: "~/x.cdxml" } }, "win32")?.source).toBe("environment");
      const resolved = resolveStyleReference({ env: { [CDXML_STYLE_REFERENCE_ENV]: "~/x.cdxml" } }, "win32");
      expect(resolved?.path).toBe(win32.join(home, "x.cdxml"));
      expect(() => refuseNonLocalWindowsPath(resolved!, "win32")).not.toThrow();
    } finally {
      cwd.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it("refuses a ~ path from the environment at resolve time when the home directory is a share", () => {
    const home = win32.sep + win32.sep + ["server", "home", "tester"].join(win32.sep);
    vi.stubEnv("HOME", home);
    vi.stubEnv("USERPROFILE", home);
    try {
      expect(() => resolveStyleReference({ env: { [CDXML_STYLE_REFERENCE_ENV]: "~/x.cdxml" } }, "win32")).toThrow("network (UNC)");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("does not refuse a leading // on POSIX, where it is an ordinary path", () => {
    // Pure shape assertions only: these touch no filesystem, so they run on every host.
    for (const platform of ["linux", "darwin"] as const) {
      expect(() => validateStyleReferenceArgumentPath({ path: "//tmp/x.cdxml", source: "argument" }, platform)).not.toThrow();
      expect(resolveStyleReference({ env: { [CDXML_STYLE_REFERENCE_ENV]: "//tmp/x.cdxml" } }, platform)?.source).toBe("environment");
    }
  });

  // loadStyleReference's filesystem calls run on the HOST whatever platform is passed, so on a
  // Windows host `//tmp/...` would be a real UNC lookup of a machine named `tmp`. Run it elsewhere only.
  it.skipIf(process.platform === "win32")("a leading // on POSIX fails past the shape rule for the ordinary reason", async () => {
    for (const platform of ["linux", "darwin"] as const) {
      await expect(loadStyleReference({ path: "//tmp/chemdraft-no-such-dir/x.cdxml", source: "flag" }, { platform }))
        .rejects.toThrow("no such file");
    }
  });

  it("positive control: an ordinary local path registers calls through the same filesystem spy", async () => {
    resetFilesystemCalls();
    const loaded = await loadStyleReference({ path: reference, source: "flag" });
    expect(loaded.style.bondLengthPt).toBe(14.4);
    // If the spy could not see the module, the "refused without touching the filesystem" tests
    // above would pass vacuously; here the same spy must observe the module's own calls.
    expect(filesystemCalls()).toEqual(expect.arrayContaining(["fs/promises.stat", "fs/promises.open"]));
    resetFilesystemCalls();
  });

  it("still accepts ordinary drive and relative paths on win32", () => {
    for (const path of ["C:\\TEMP\\STYLE~1.CDXML", "C:/TEMP/style.cdxml", "style.cdxml", ".\\style.cdxml", "sub\\style.cdxml"]) {
      expect(() => validateStyleReferenceArgumentPath({ path, source: "argument" }, "win32")).not.toThrow();
      expect(resolveStyleReference({ flag: path }, "win32")?.path).toBe(path);
    }
  });
});

describe("style references: reserved Windows device names", () => {
  it.each(["argument", "flag", "environment"] as const)("refuses a reserved name from the %s on win32 without touching the filesystem", async (source) => {
    resetFilesystemCalls();
    const path = "C:\\TEMP\\NUL.cdxml";
    if (source === "environment") {
      expect(() => resolveStyleReference({ env: { [CDXML_STYLE_REFERENCE_ENV]: path } }, "win32")).toThrow("Windows device name");
    } else {
      await expect(loadStyleReference({ path, source }, { platform: "win32" })).rejects.toThrow("Windows device name");
    }
    expect(filesystemCalls()).toEqual([]);
  });
});

describe("style references: every resolved Windows path part is a plain name", () => {
  it.each([
    ["argument", "NUL:", 'the path part "NUL:" is not a plain Windows file or folder name.'],
    ["flag", "C:\\styles\\NUL\\.", '"NUL" is a Windows device name, not a file.'],
    ["flag", "C:\\styles\\AUX .templates\\acs.cdxml", '"AUX .templates" is a Windows device name, not a file.'],
    ["environment", "C:\\styles\\aux\\acs.cdxml", '"aux" is a Windows device name, not a file.'],
    ["argument", "C:\\styles\\acs.cdxml:1", 'the path part "acs.cdxml:1" is not a plain Windows file or folder name.'],
    ["flag", "C:\\styles\\acs.cdxml.", 'the path part "acs.cdxml." is not a plain Windows file or folder name.'],
    ["argument", "C:\\styles\\acs.cdxml ", 'the path part "acs.cdxml " is not a plain Windows file or folder name.'],
    ["environment", "C:\\styles\\bad\u0001name.cdxml", `the path part ${JSON.stringify("bad\u0001name.cdxml")} is not a plain Windows file or folder name.`]
  ] as const)("refuses %s path %s on win32 without touching the filesystem", async (source, path, reason) => {
    resetFilesystemCalls();
    if (source === "environment") {
      expect(() => resolveStyleReference({ env: { [CDXML_STYLE_REFERENCE_ENV]: path } }, "win32")).toThrow(reason);
    } else {
      await expect(loadStyleReference({ path, source }, { platform: "win32" })).rejects.toThrow(reason);
    }
    expect(filesystemCalls()).toEqual([]);
  });

  it("accepts plain Windows names with spaces, commas, parentheses and non-ASCII letters", async () => {
    resetFilesystemCalls();
    const path = "C:\\chemdraft-no-such-style-reference\\ACS 1996, journal (résumé)\\House Style, final (v2).cdxml";
    await expect(loadStyleReference({ path, source: "flag" }, { platform: "win32" }))
      .rejects.toThrow("no such file (ENOENT).");
    expect(filesystemCalls()).toEqual(["fs/promises.stat"]);
    resetFilesystemCalls();
  });

  it("accepts Windows names with a non-ASCII space after a device name", async () => {
    resetFilesystemCalls();
    const path = "C:\\chemdraft-no-such-style-reference\\AUX\u00a0.templates\\NUL\u00a0.cdxml";
    await expect(loadStyleReference({ path, source: "flag" }, { platform: "win32" }))
      .rejects.toThrow("no such file (ENOENT).");
    expect(filesystemCalls()).toEqual(["fs/promises.stat"]);
    resetFilesystemCalls();
    expect(() => resolveStyleReference({ env: { [CDXML_STYLE_REFERENCE_ENV]: path } }, "win32")).not.toThrow();
  });

  it.each(["darwin", "linux"] as const)("leaves Windows-only path-part rules unused on %s", (platform) => {
    const path = "/tmp/NUL:/house style, résumé (v2).cdxml. ";
    expect(() => refuseNonLocalWindowsPath({ path, source: "flag" }, platform)).not.toThrow();
  });
});

describe("styleReference argument: symbolic links and file identity", () => {
  it("refuses a Windows argument whose final component is a link with the final-link message", async () => {
    const fileInfo = await fsPromises.lstat(reference, { bigint: true });
    resetFilesystemCalls();
    const path = "C:\\styles\\ordinary\\linked.cdxml";
    const lstatMock = vi.mocked(fsPromises.lstat);
    const originalLstat = lstatMock.getMockImplementation()!;
    lstatMock.mockImplementation(async component => String(component) === path
      ? { ...fileInfo, isSymbolicLink: () => true }
      : fileInfo);
    try {
      await expect(loadStyleReference({ path, source: "argument" }, { platform: "win32" }))
        .rejects.toThrow("it is a symbolic link; an agent-supplied style reference must name the file itself");
      expect(lstatMock.mock.calls.map(([component]) => String(component))).toEqual([
        "C:\\", "C:\\styles", "C:\\styles\\ordinary", path
      ]);
      expect(filesystemCalls()).toEqual(["fs/promises.lstat"]);
    } finally {
      lstatMock.mockReset();
      lstatMock.mockImplementation(originalLstat);
      resetFilesystemCalls();
    }
  });

  it("refuses an argument when any Windows path component is a link, before following it", async () => {
    const fileInfo = await fsPromises.lstat(reference, { bigint: true });
    resetFilesystemCalls();
    const path = "C:\\styles\\linked\\reference.cdxml";
    const linkedDirectory = "C:\\styles\\linked";
    const lstatMock = vi.mocked(fsPromises.lstat);
    const originalLstat = lstatMock.getMockImplementation()!;
    lstatMock.mockImplementation(async component => String(component) === linkedDirectory
      ? { ...fileInfo, isSymbolicLink: () => true }
      : fileInfo);
    try {
      await expect(loadStyleReference({ path, source: "argument" }, { platform: "win32" }))
        .rejects.toThrow("passes through a link; an agent-supplied style reference must name the file by its real location");
      expect(lstatMock.mock.calls.map(([component]) => String(component))).toEqual([
        "C:\\", "C:\\styles", linkedDirectory
      ]);
      expect(filesystemCalls()).toEqual(["fs/promises.lstat"]);
    } finally {
      lstatMock.mockReset();
      lstatMock.mockImplementation(originalLstat);
      resetFilesystemCalls();
    }
  });

  it("loads a Windows argument with no link component", async () => {
    const fileInfo = await fsPromises.lstat(reference, { bigint: true });
    const handle = await fsPromises.open(reference, "r");
    resetFilesystemCalls();
    const path = "C:\\styles\\ordinary\\reference.cdxml";
    const lstatMock = vi.mocked(fsPromises.lstat);
    const openMock = vi.mocked(fsPromises.open);
    const originalLstat = lstatMock.getMockImplementation()!;
    const originalOpen = openMock.getMockImplementation()!;
    lstatMock.mockImplementation(async () => fileInfo);
    openMock.mockImplementation(async () => handle);
    try {
      expect((await loadStyleReference({ path, source: "argument" }, { platform: "win32" })).style.bondLengthPt).toBe(14.4);
      expect(lstatMock.mock.calls.map(([component]) => String(component))).toEqual([
        "C:\\", "C:\\styles", "C:\\styles\\ordinary", path
      ]);
    } finally {
      lstatMock.mockReset();
      lstatMock.mockImplementation(originalLstat);
      openMock.mockReset();
      openMock.mockImplementation(originalOpen);
      resetFilesystemCalls();
    }
  });

  it("still loads the same linked Windows path named by the flag", async () => {
    const fileInfo = await fsPromises.lstat(reference, { bigint: true });
    const handle = await fsPromises.open(reference, "r");
    resetFilesystemCalls();
    const path = "C:\\styles\\linked\\reference.cdxml";
    const lstatMock = vi.mocked(fsPromises.lstat);
    const statMock = vi.mocked(fsPromises.stat);
    const openMock = vi.mocked(fsPromises.open);
    const originalLstat = lstatMock.getMockImplementation()!;
    const originalStat = statMock.getMockImplementation()!;
    const originalOpen = openMock.getMockImplementation()!;
    lstatMock.mockImplementation(async () => ({ ...fileInfo, isSymbolicLink: () => true }));
    statMock.mockImplementation(async () => fileInfo);
    openMock.mockImplementation(async () => handle);
    try {
      expect((await loadStyleReference({ path, source: "flag" }, { platform: "win32" })).style.bondLengthPt).toBe(14.4);
      expect(lstatMock).not.toHaveBeenCalled();
      expect(statMock).toHaveBeenCalledOnce();
    } finally {
      lstatMock.mockReset();
      lstatMock.mockImplementation(originalLstat);
      statMock.mockReset();
      statMock.mockImplementation(originalStat);
      openMock.mockReset();
      openMock.mockImplementation(originalOpen);
      resetFilesystemCalls();
    }
  });

  async function symlinkOrSkip(target: string, link: string): Promise<boolean> {
    try {
      await symlink(target, link);
      return true;
    } catch (error) {
      // Windows without Developer Mode or the SeCreateSymbolicLink privilege refuses symlink(2).
      if (["EPERM", "EACCES", "ENOSYS"].includes((error as NodeJS.ErrnoException).code ?? "")) return false;
      throw error;
    }
  }

  it("refuses an argument whose final component is a symbolic link, naming it", async (context) => {
    const link = join(directory, "linked.cdxml");
    if (!await symlinkOrSkip(reference, link)) {
      context.skip("this platform cannot create symbolic links without extra privileges (Windows without Developer Mode)");
    }
    await expect(loadStyleReference({ path: link, source: "argument" })).rejects.toThrow(
      `CDXML style reference "${link}" (styleReference argument) cannot be used: it is a symbolic link`
    );
    // The CLI flag and the environment variable name a file the user chose; a link there is followed.
    expect((await loadStyleReference({ path: link, source: "flag" })).style.bondLengthPt).toBe(14.4);
  });

  it("refuses a symbolic link to a non-CDXML file without reading it", async (context) => {
    const secret = join(directory, "secret.txt");
    await writeFile(secret, "not for agents");
    const link = join(directory, "secret-link.cdxml");
    if (!await symlinkOrSkip(secret, link)) {
      context.skip("this platform cannot create symbolic links without extra privileges (Windows without Developer Mode)");
    }
    // Refused on the link itself: the message is the link's, not a parse error from the target.
    await expect(loadStyleReference({ path: link, source: "argument" })).rejects.toThrow(/cannot be used: it is a symbolic link/);
  });

  it("refuses a file that was replaced between the check and the open", async () => {
    const swapped = join(directory, "swapped.cdxml");
    const replacement = join(directory, "replacement.cdxml");
    await writeFile(swapped, REFERENCE);
    await writeFile(replacement, REFERENCE);
    await expect(loadStyleReference({ path: swapped, source: "argument" }, {
      afterCheck: () => rename(replacement, swapped)
    })).rejects.toThrow("it changed between the check and the read");
  });
});

describe("built-in structure templates with a style reference", () => {
  // A SMILES that matches a built-in template takes the template's authored layout, drawn at the CLI
  // default bond length (28 px); the reference's bond length must still rescale it.
  const template = resolveStructureTemplateName("beta-cyclodextrin")!;
  const meanBondLength = (molecule: MoleculeObject) => {
    const atoms = new Map(molecule.atoms.map(atom => [atom.id, atom]));
    const lengths = molecule.bonds.map(bond => {
      const a = atoms.get(bond.fromAtomId)!, b = atoms.get(bond.toAtomId)!;
      return Math.hypot(a.x - b.x, a.y - b.y);
    });
    return lengths.reduce((sum, length) => sum + length, 0) / lengths.length;
  };

  it("rescales the template to the reference bond length", async () => {
    const loaded = await loadStyleReference({ path: reference, source: "flag" });
    const plain = await buildSmilesDocument(template.smiles);
    expect(plain.layout).toBe(`template:${template.id}`);
    expect(meanBondLength(plain.molecule)).toBeCloseTo(28, 4);

    const styled = await buildSmilesDocument(template.smiles, { drawingStyle: loaded.drawingStyle });
    expect(styled.layout).toBe(`template:${template.id}`);
    expect(meanBondLength(styled.molecule)).toBeCloseTo(19.2, 4);
    expect(styled.molecule.style).toMatchObject({ bondLengthPx: 19.2 });
  });

  it("exports the template's CDXML with the typical bond at the reference BondLength", async () => {
    const out = join(directory, "cyclodextrin.cdxml");
    const io = collectIo();
    expect(await runExportCommand(["--smiles", template.smiles, "--out", out, "--style-reference", reference], io, {})).toBe(0);
    expect(JSON.parse(io.stdoutLines[0]!)).toMatchObject({ ok: true, layout: `template:${template.id}` });
    const lengths = visibleBondLengths(await readFile(out, "utf8")).sort((a, b) => a - b);
    expect(lengths.length).toBeGreaterThan(50);
    expect(lengths[Math.floor(lengths.length / 2)]!).toBeCloseTo(14.4, 1);
    expect(lengths.reduce((sum, length) => sum + length, 0) / lengths.length).toBeCloseTo(14.4, 2);
  });
});
