import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { resetRdkitForTesting } from "@chemdraft/rdkit-adapter";

import type { CliIo } from "../output";
import { NMR_PLUGIN_DIR_ENV, NMR_PLUGIN_ID, nmrHelp, nmrHelpText, resolveNmrPluginDir, runNmrCommand } from "./nmr";

interface Resonance {
  nucleus: "1H" | "13C";
  atomIndices: number[];
  shiftPpm: number;
  multiplicity: string | null;
  jHz: number[];
  estimated: boolean;
  nEquivalent: number;
  source: string;
  flags: string[];
}

interface Line {
  name: string;
  ok: boolean;
  smiles: string;
  error?: string;
  resonances?: Resonance[];
  warnings?: string[];
  spectrum?: string[];
  database?: { license: string | null };
}

function captureIo(): { io: CliIo; stdout: string[]; stderr: string[] } {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return { io: { stdout: (line) => stdout.push(line), stderr: (line) => stderr.push(line) }, stdout, stderr };
}

// The trust file these tests load plugins under; written in beforeAll, listing the CI fixture and
// (when present) the real plugin checkout.
let trustConfigPath: string;

async function run(
  argv: string[],
  configPath: string = trustConfigPath
): Promise<{ code: number; lines: Line[]; stderr: string[] }> {
  const { io, stdout, stderr } = captureIo();
  const code = await runNmrCommand(argv, io, { trustConfigPath: configPath });
  return { code, lines: stdout.map((line) => JSON.parse(line) as Line), stderr };
}

async function withPluginDir<T>(dir: string, body: () => Promise<T>): Promise<T> {
  const previous = process.env[NMR_PLUGIN_DIR_ENV];
  process.env[NMR_PLUGIN_DIR_ENV] = dir;
  try {
    return await body();
  } finally {
    if (previous === undefined) delete process.env[NMR_PLUGIN_DIR_ENV];
    else process.env[NMR_PLUGIN_DIR_ENV] = previous;
  }
}

/** A valid manifest for a plugin directory under test: same shape as the CI fixture's. */
async function writeValidManifest(pluginDir: string): Promise<void> {
  await mkdir(join(pluginDir, "src"), { recursive: true });
  await writeFile(
    join(pluginDir, "src", "manifest.ts"),
    `export const nmrPredictorManifest = ${JSON.stringify({
      id: NMR_PLUGIN_ID,
      name: "NMR Shift Predictor (test fixture)",
      version: "0.0.0",
      apiVersion: "^0.1.0",
      entry: "src/index.ts",
      permissions: ["selection.read", "analysis.write"]
    })};\n`
  );
}

/** A trust file naming only `pluginDir` under {@link NMR_PLUGIN_ID}, written the same way as the branch's "not listed" test. */
async function trustFileFor(pluginDir: string, name: string): Promise<string> {
  const path = join(outputDirectory, name);
  await writeFile(path, JSON.stringify({ version: 1, trustedPlugins: [{ id: NMR_PLUGIN_ID, dir: pluginDir }] }));
  return path;
}

const pluginDir = resolveNmrPluginDir();
const fixturePluginDir = fileURLToPath(new URL("./__fixtures__/nmr-plugin", import.meta.url));
const pluginPresent = existsSync(join(pluginDir, "src", "index.ts"));
if (!pluginPresent) {
  console.log(
    `Skipping chemdraft nmr prediction tests: no NMR predictor plugin at ${pluginDir} (set ${NMR_PLUGIN_DIR_ENV}).`
  );
}

let outputDirectory: string;

beforeAll(async () => {
  outputDirectory = await mkdtemp(join(tmpdir(), "chemdraft-nmr-cli-"));
  trustConfigPath = join(outputDirectory, "trusted-plugins.json");
  await writeFile(trustConfigPath, JSON.stringify({
    version: 1,
    trustedPlugins: [
      { id: NMR_PLUGIN_ID, dir: fixturePluginDir },
      ...(pluginPresent ? [{ id: NMR_PLUGIN_ID, dir: pluginDir }] : [])
    ]
  }));
});

afterAll(async () => {
  resetRdkitForTesting();
  await rm(outputDirectory, { recursive: true, force: true });
});

describe("chemdraft nmr without the plugin", () => {
  it("prints help that carries the scientific-claim rules", async () => {
    const { io, stdout } = captureIo();
    expect(await runNmrCommand(["--help"], io)).toBe(0);
    const help = stdout.join("\n");
    expect(help).toBe(nmrHelp);
    expect(help).toContain("HOSE-fragment lookup");
    expect(help).toContain("NMRShiftDB2");
    expect(help).toMatch(/first-order estimates/);
    expect(help).toContain("not an integration");
    expect(help).toContain("No shift is ever invented");
    expect(help).toContain("No confidence percentages");
    expect(help).toContain("nmrshiftdb2 Database License");
    expect(help).toContain(NMR_PLUGIN_DIR_ENV);
    expect(help).not.toMatch(/synthetic|fixture-backed/i);
  });

  it("names the trust file in help, or why its location is unknown — never an empty path", async () => {
    const found = captureIo();
    await runNmrCommand(["--help"], found.io, { accountHomeLookup: () => ({ homedir: "/Users/someone" }) });
    const foundHelp = found.stdout.join("\n");
    expect(foundHelp).toContain(
      `plugin trust file ${join("/Users/someone", ".config", "chemdraft", "trusted-plugins.json")}:`);
    expect(foundHelp).not.toContain("trust file location unavailable");

    for (const lookup of [
      () => { throw new Error("no passwd entry for uid 501"); },
      () => ({ homedir: "" })
    ]) {
      const { io, stdout } = captureIo();
      expect(await runNmrCommand(["--help"], io, { accountHomeLookup: lookup })).toBe(0);
      const help = stdout.join("\n");
      expect(help).toMatch(/^trust file location unavailable: Could not determine the ChemDraft plugin trust file's default location: .+$/m);
      expect(help).not.toMatch(/trust file\s*:/);
      expect(help).toContain(`"id":"${NMR_PLUGIN_ID}"`);
    }
    expect(nmrHelpText(() => { throw new Error("no passwd entry for uid 501"); }))
      .toContain("home directory lookup failed (no passwd entry for uid 501)");
  });

  it("reports a missing plugin directory as ok:false naming the environment variable", async () => {
    const missing = join(outputDirectory, "no-such-plugin");
    const { code, lines } = await withPluginDir(missing, () => run(["--smiles", "CCO"]));
    expect(code).toBe(1);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ ok: false, smiles: "CCO" });
    expect(lines[0]!.error).toContain(NMR_PLUGIN_DIR_ENV);
    expect(lines[0]!.error).toContain(join(missing, "src", "index.ts"));
  });

  it("refuses a plugin directory the trust file does not list, naming the trust file", async () => {
    const emptyTrust = join(outputDirectory, "empty-trust.json");
    await writeFile(emptyTrust, JSON.stringify({ version: 1, trustedPlugins: [] }));
    const { code, lines } = await withPluginDir(fixturePluginDir, () => run(["--smiles", "CCO"], emptyTrust));
    expect(code).toBe(1);
    expect(lines[0]).toMatchObject({ ok: false, smiles: "CCO" });
    expect(lines[0]!.error).toContain(emptyTrust);
    expect(lines[0]!.error).toContain("not listed");
  });

  it("refuses a plugin checkout missing one required capability and gives safe update guidance", async () => {
    const oldPluginDir = join(outputDirectory, "old plugin's checkout");
    await mkdir(join(oldPluginDir, "src"), { recursive: true });
    await writeFile(
      join(oldPluginDir, "src", "index.ts"),
      "export const NMR_PLUGIN_CAPABILITIES = ['constitutional-equivalence-grouping', 'diastereotopic-disclosure'];\n" +
      "export class OclHosePredictor {}\nexport function renderStickSpectrumSvg() { return '<svg></svg>'; }\n"
    );
    await writeValidManifest(oldPluginDir);
    const trustPath = await trustFileFor(oldPluginDir, "old-plugin-trust.json");
    const { code, lines } = await withPluginDir(oldPluginDir, () => run(["--smiles", "CCO"], trustPath));
    expect(code).toBe(1);
    expect(lines[0]).toMatchObject({ ok: false, smiles: "CCO" });
    expect(lines[0]!.error).toContain("truthful-spectrum-caption");
    expect(lines[0]!.error).toContain(oldPluginDir);
    expect(lines[0]!.error).toContain(`cd '${oldPluginDir.replace(/'/g, "'\\''")}' && git pull`);
    expect(lines[0]!.error).toContain(NMR_PLUGIN_DIR_ENV);
    expect(lines[0]!.error).toContain("restart");
    expect(lines[0]!.error).toContain("CLI picks up");
  });

  it("refuses a plugin whose capabilities export is not an array", async () => {
    const invalidPluginDir = join(outputDirectory, "non-array-capabilities-plugin");
    await mkdir(join(invalidPluginDir, "src"), { recursive: true });
    await writeFile(
      join(invalidPluginDir, "src", "index.ts"),
      "export const NMR_PLUGIN_CAPABILITIES = 'constitutional-equivalence-grouping';\n" +
      "export class OclHosePredictor {}\nexport function renderStickSpectrumSvg() { return '<svg></svg>'; }\n"
    );
    await writeValidManifest(invalidPluginDir);
    const trustPath = await trustFileFor(invalidPluginDir, "non-array-capabilities-trust.json");
    const { code, lines } = await withPluginDir(invalidPluginDir, () => run(["--smiles", "CCO"], trustPath));
    expect(code).toBe(1);
    expect(lines[0]).toMatchObject({ ok: false, smiles: "CCO" });
    expect(lines[0]!.error).toContain("constitutional-equivalence-grouping");
    expect(lines[0]!.error).toContain("diastereotopic-disclosure");
    expect(lines[0]!.error).toContain("truthful-spectrum-caption");
  });

  it("retries a failed plugin load after its entry is created at the same path", async () => {
    const retriedPluginDir = join(outputDirectory, "retry-plugin");
    // Trusted up front: the directory does not exist yet, so the first run's failure must come from
    // the missing entry file (checked before the trust gate), not from the plugin being untrusted.
    const trustPath = await trustFileFor(retriedPluginDir, "retry-plugin-trust.json");

    const failed = await withPluginDir(retriedPluginDir, () => run(["--smiles", "CCO"], trustPath));
    expect(failed.code).toBe(1);
    expect(failed.lines[0]).toMatchObject({ ok: false, smiles: "CCO" });
    // Prove which step failed: the entry-existence check, not the trust gate.
    expect(failed.lines[0]!.error).toContain("NMR predictor plugin not found");
    expect(failed.lines[0]!.error).toContain(join(retriedPluginDir, "src", "index.ts"));

    // The initial failure happens before import: Node may cache a module at a stable file URL.
    // Writing the valid fixture afterward proves the rejected cache key is retried at this path.
    await cp(fixturePluginDir, retriedPluginDir, { recursive: true });

    const retried = await withPluginDir(retriedPluginDir, () => run(["--smiles", "CCO", "--nuclei", "1H"], trustPath));
    expect(retried.code).toBe(0);
    expect(retried.lines[0]).toMatchObject({ ok: true, smiles: "CCO" });
  });

  it("expands ~ in the plugin directory", () => {
    expect(resolveNmrPluginDir({ [NMR_PLUGIN_DIR_ENV]: "~/somewhere" })).not.toContain("~");
  });

  it("rejects bad arguments with exit code 2", async () => {
    expect((await run(["--smiles", "CCO", "--nuclei", "19F"])).code).toBe(2);
    expect((await run([])).code).toBe(2);
    expect((await run(["--smiles", "CCO", "--spectrum", "out.pdf"])).code).toBe(2);
  });
});

describe("chemdraft nmr with the CI fixture plugin", () => {
  it("formats resonances, warns on atom-order drift, and adds the stick-height note", async () => {
    const spectrum = join(outputDirectory, "fixture-spectrum.svg");
    const { code, lines } = await withPluginDir(fixturePluginDir, () => run([
      "--smiles", "CCO",
      "--nuclei", "1H",
      "--spectrum", spectrum
    ]));
    expect(code).toBe(0);
    expect(lines[0]!.resonances).toEqual([expect.objectContaining({
      nucleus: "1H",
      atomIndices: [1],
      shiftPpm: 3.62,
      multiplicity: "q",
      jHz: [7.1],
      estimated: true,
      nEquivalent: 2,
      source: "hose-fragment"
    })]);
    expect(lines[0]!.warnings).toEqual(expect.arrayContaining([
      expect.stringContaining("NMR_FIXTURE"),
      "NMR_FIXTURE_MODEL: bundled test model bytes",
      expect.stringContaining("NMR_ATOM_ORDER_MISMATCH")
    ]));
    expect(lines[0]!.spectrum).toEqual([spectrum]);
    const svg = await readFile(spectrum, "utf8");
    // The plugin's own caption passes through unchanged; the CLI only adds the stick-height note.
    expect(svg).toContain("1H δ (ppm) — synthetic fixture");
    expect(svg).toContain("not integration");
  });

  it("passes grouped toluene 13C resonances through unchanged", async () => {
    const { code, lines } = await withPluginDir(fixturePluginDir, () => run([
      "--smiles", "Cc1ccccc1", "--nuclei", "13C"
    ]));
    expect(code).toBe(0);
    const resonances = lines[0]!.resonances!;
    expect(resonances).toHaveLength(5);
    const byFirstAtom = [...resonances].sort((left, right) => left.atomIndices[0]! - right.atomIndices[0]!);
    expect(byFirstAtom.map((resonance) => resonance.nEquivalent)).toEqual([1, 1, 2, 2, 1]);
    expect(byFirstAtom[2]!.atomIndices).toEqual([2, 6]);
    expect(byFirstAtom[3]!.atomIndices).toEqual([3, 5]);
  });

  it.each([
    ["CC1(C)CCCC(C)(C)N1[O]", "Atom 11 carries 1 radical electron; this command does not accept radicals."],
    ["[H]", "Atom 1 carries 1 radical electron; this command does not accept radicals."]
  ])("refuses the radical %s before predicting", async (smiles, error) => {
    const { code, lines } = await withPluginDir(fixturePluginDir, () => run(["--smiles", smiles, "--nuclei", "1H"]));
    expect(code).toBe(1);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ ok: false, smiles });
    expect(lines[0]!.error).toContain(error);
    expect(lines[0]!.resonances).toBeUndefined();
  });
});

describe.skipIf(!pluginPresent)("chemdraft nmr with the predictor plugin", () => {
  it("predicts three 1H environments for ethanol with estimated multiplicity and J", async () => {
    const { code, lines } = await run(["--smiles", "CCO", "--nuclei", "1H"]);
    expect(code).toBe(0);
    const line = lines[0]!;
    expect(line.ok).toBe(true);
    const resonances = line.resonances!;
    resonances.forEach((resonance) => {
      expect(resonance.nucleus).toBe("1H");
      expect(resonance.estimated).toBe(true);
    });

    // Atom order follows the SMILES: C0 (CH3), C1 (OCH2), O2 (OH).
    const methyl = resonances.find((resonance) => resonance.atomIndices.includes(0))!;
    const methylene = resonances.find((resonance) => resonance.atomIndices.includes(1))!;
    const hydroxyl = resonances.find((resonance) => resonance.atomIndices.includes(2));
    expect(methyl.shiftPpm).toBeGreaterThan(0.9);
    expect(methyl.shiftPpm).toBeLessThan(1.45);
    expect(methyl.nEquivalent).toBe(3);
    expect(methyl.multiplicity).toBe("t");
    expect(methyl.jHz.length).toBeGreaterThan(0);
    expect(methylene.shiftPpm).toBeGreaterThan(3.3);
    expect(methylene.shiftPpm).toBeLessThan(4.0);
    expect(methylene.nEquivalent).toBe(2);
    if (hydroxyl) {
      expect(hydroxyl.nEquivalent).toBe(1);
      expect(resonances).toHaveLength(3);
    } else {
      expect(line.warnings!.some((warning) => /NMR_(LABILE_PROTON_OMITTED|NO_FRAGMENT_MATCH)/.test(warning))).toBe(true);
    }
    expect(line.database!.license).toMatch(/nmrshiftdb2/i);
  }, 60_000);

  it("predicts two 13C environments for ethanol", async () => {
    const { code, lines } = await run(["--smiles", "CCO", "--nuclei", "13C"]);
    expect(code).toBe(0);
    const resonances = lines[0]!.resonances!;
    expect(resonances).toHaveLength(2);
    const methyl = resonances.find((resonance) => resonance.atomIndices.includes(0))!;
    const oxygenated = resonances.find((resonance) => resonance.atomIndices.includes(1))!;
    expect(methyl.shiftPpm).toBeGreaterThan(8);
    expect(methyl.shiftPpm).toBeLessThan(25);
    expect(oxygenated.shiftPpm).toBeGreaterThan(50);
    expect(oxygenated.shiftPpm).toBeLessThan(70);
    resonances.forEach((resonance) => expect(resonance.multiplicity).toBeNull());
  }, 60_000);

  it("omits an unmatched environment with a warning instead of a number", async () => {
    // Ethyl methyl selenide: the Se-bound CH2 has neither a database match nor an applicable rule.
    const { code, lines } = await run(["--smiles", "CC[Se]C", "--nuclei", "1H"]);
    expect(code).toBe(0);
    const line = lines[0]!;
    expect(line.resonances!.some((resonance) => resonance.atomIndices.includes(1))).toBe(false);
    expect(line.warnings!.some((warning) => warning.startsWith("NMR_NO_FRAGMENT_MATCH"))).toBe(true);
    expect(line.warnings!.some((warning) => warning.startsWith("NMR_PARTIAL_PREDICTION"))).toBe(true);
  }, 60_000);

  it("groups toluene's symmetry-equivalent carbons into one resonance each", async () => {
    const { code, lines } = await run(["--smiles", "Cc1ccccc1", "--nuclei", "13C"]);
    expect(code).toBe(0);
    const resonances = lines[0]!.resonances!;
    expect(resonances).toHaveLength(5);
    const ortho = resonances.find((resonance) => resonance.atomIndices.includes(2));
    const meta = resonances.find((resonance) => resonance.atomIndices.includes(3));
    expect(ortho!.atomIndices).toEqual(expect.arrayContaining([2, 6]));
    expect(ortho!.nEquivalent).toBe(2);
    expect(meta!.atomIndices).toEqual(expect.arrayContaining([3, 5]));
    expect(meta!.nEquivalent).toBe(2);
  }, 60_000);

  it("reports an unparseable SMILES as ok:false naming it", async () => {
    const { code, lines } = await run(["--smiles", "C1CC("]);
    expect(code).toBe(1);
    expect(lines[0]).toMatchObject({ ok: false, smiles: "C1CC(" });
    expect(lines[0]!.error).toContain('"C1CC("');
  });

  it("writes one stick spectrum per nucleus with the stick-height note", async () => {
    const base = join(outputDirectory, "ethanol.svg");
    const { code, lines } = await run(["--smiles", "CCO", "--spectrum", base]);
    expect(code).toBe(0);
    expect(lines[0]!.spectrum).toEqual([join(outputDirectory, "ethanol-1H.svg"), join(outputDirectory, "ethanol-13C.svg")]);
    for (const nucleus of ["1H", "13C"] as const) {
      const svg = await readFile(join(outputDirectory, `ethanol-${nucleus}.svg`), "utf8");
      expect(svg.startsWith("<svg")).toBe(true);
      expect(svg).toContain("δ (ppm) — predicted");
      expect(svg.match(/Stick height = predicted equivalent nuclei, not integration/g)).toHaveLength(1);
    }
  }, 60_000);

  it("runs a batch with a PNG spectrum directory", async () => {
    const jobsFile = join(outputDirectory, "jobs.json");
    await writeFile(jobsFile, JSON.stringify([
      { name: "ethanol", smiles: "CCO" },
      { name: "broken", smiles: "C1CC(" }
    ]));
    const spectrumDir = join(outputDirectory, "spectra");
    const { code, lines } = await run([
      "--batch", jobsFile, "--nuclei", "13C", "--spectrum-dir", spectrumDir, "--spectrum-format", "png"
    ]);
    expect(code).toBe(1);
    expect(lines.map((line) => [line.name, line.ok])).toEqual([["ethanol", true], ["broken", false]]);
    const png = await readFile(join(spectrumDir, "ethanol-13C.png"));
    expect(Array.from(png.subarray(0, 4))).toEqual([137, 80, 78, 71]);
  }, 60_000);
});
