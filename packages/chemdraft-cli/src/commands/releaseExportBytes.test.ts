// MOL, SDF and SMILES export write, byte for byte, what release 1.2.5 (3ada4f8a) writes for
// `pnpm -s chemdraft export --smiles <S> --out x.{mol,sdf,smi}`: every expected file below was taken from
// release's own output. A metal's `M  RAD` line is kept: the drawn-radical rule is desktop paste only.
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { installNodeEngines } from "../engine";
import { runExportCommand } from "./export";

vi.setConfig({ testTimeout: 60_000 });

let directory: string;
beforeAll(async () => {
  installNodeEngines();
  directory = await mkdtemp(join(tmpdir(), "chemdraft-release-export-bytes-"));
});
afterAll(async () => { await rm(directory, { recursive: true, force: true }); });

const TEMPO = "CC1(C)CCCC(C)(C)N1[O]";
const atom = (x: string, y: string, element: string) => `${x.padStart(10)}${y.padStart(10)}    0.0000 ${element.padEnd(3)} 0  0  0  0  0  0  0  0  0  0  0  0`;

/** Release's connection table, from the counts line to `M  END`, and the SMILES it writes. */
const RELEASE: Record<string, { ctab: string[]; smiles: string }> = {
  "[Na]": { smiles: "[Na]", ctab: [
    "  1  0  0  0  0  0  0  0  0  0999 V2000", atom("21.8571", "-28.2857", "Na"), "M  RAD  1   1   2", "M  END"] },
  "Cl[Sn]Cl": { smiles: "[Cl][Sn][Cl]", ctab: [
    "  3  2  0  0  0  0  0  0  0  0999 V2000",
    atom("20.5581", "-28.6607", "Cl"), atom("21.8571", "-27.9107", "Sn"), atom("23.1562", "-28.6607", "Cl"),
    "  1  2  1  0  0  0  0", "  2  3  1  0  0  0  0", "M  RAD  1   2   3", "M  END"] },
  "[Pb+2]": { smiles: "[Pb+2]", ctab: [
    "  1  0  0  0  0  0  0  0  0  0999 V2000", atom("21.8571", "-28.2857", "Pb"), "M  CHG  1   1   2", "M  RAD  1   1   3", "M  END"] },
  "[Bi+3]": { smiles: "[Bi+3]", ctab: [
    "  1  0  0  0  0  0  0  0  0  0999 V2000", atom("21.8571", "-28.2857", "Bi"), "M  CHG  1   1   3", "M  RAD  1   1   3", "M  END"] },
  "[Cu+2]": { smiles: "[Cu+2]", ctab: [
    "  1  0  0  0  0  0  0  0  0  0999 V2000", atom("21.8571", "-28.2857", "Cu"), "M  CHG  1   1   2", "M  RAD  1   1   2", "M  END"] },
  "[Fe+3]": { smiles: "[Fe+3]", ctab: [
    "  1  0  0  0  0  0  0  0  0  0999 V2000", atom("21.8571", "-28.2857", "Fe"), "M  CHG  1   1   3", "M  RAD  1   1   2", "M  END"] },
  "[Cu+2].[CH3]": { smiles: "[CH3].[Cu+2]", ctab: [
    "  2  0  0  0  0  0  0  0  0  0999 V2000", atom("22.3571", "-28.2857", "Cu"), atom("21.3571", "-28.2857", "C"),
    "M  CHG  1   1   2", "M  RAD  2   1   2   2   2", "M  END"] },
  [TEMPO]: { smiles: TEMPO, ctab: [
    " 11 11  0  0  0  0  0  0  0  0999 V2000",
    atom("24.2615", "-28.0602", "C"), atom("23.1124", "-29.0244", "C"), atom("24.2615", "-29.9886", "C"),
    atom("22.3624", "-30.3234", "C"), atom("20.8624", "-30.3234", "C"), atom("20.1124", "-29.0244", "C"),
    atom("20.8624", "-27.7254", "C"), atom("19.4529", "-27.2123", "C"), atom("21.1229", "-26.2482", "C"),
    atom("22.3624", "-27.7254", "N"), atom("23.1124", "-26.4263", "O"),
    "  1  2  1  0  0  0  0", "  2  3  1  0  0  0  0", "  2  4  1  0  0  0  0", "  4  5  1  0  0  0  0",
    "  5  6  1  0  0  0  0", "  6  7  1  0  0  0  0", "  7  8  1  0  0  0  0", "  7  9  1  0  0  0  0",
    "  7 10  1  0  0  0  0", " 10 11  1  0  0  0  0", " 10  2  1  0  0  0  0", "M  RAD  1  11   2", "M  END"] }
};

/** Release's whole file for `smiles` exported as `name.format`. */
function releaseFile(smiles: string, name: string, format: "sdf" | "mol" | "smi"): string {
  const { ctab, smiles: written } = RELEASE[smiles]!;
  if (format === "smi") return `${written}\t${name}\n`;
  const molfile = `\n  ChemDraft\n\n${ctab.join("\n")}\n`;
  if (format === "mol") return molfile;
  return `${name}${molfile}> <SMILES>\n${written}\n\n> <Index>\n1\n\n> <Name>\n${name}\n\n$$$$\n`;
}

const cases = Object.keys(RELEASE).flatMap(smiles => (["mol", "sdf", "smi"] as const).map(format => ({ smiles, format })));

describe("MOL, SDF and SMILES export write release 1.2.5's bytes, metal radicals included", () => {
  it.each(cases)("$smiles to .$format", async ({ smiles, format }) => {
    const out = join(directory, `${cases.findIndex(entry => entry.smiles === smiles && entry.format === format)}`, `x.${format}`);
    await mkdir(dirname(out), { recursive: true });
    const lines: string[] = [];
    const io = { stdout: (line: string) => lines.push(line), stderr: () => {} };
    expect(await runExportCommand(["--smiles", smiles, "--out", out], io), lines.join("\n")).toBe(0);
    expect(await readFile(out, "utf8")).toBe(releaseFile(smiles, "x", format));
  });
});
