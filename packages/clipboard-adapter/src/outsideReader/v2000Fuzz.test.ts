import { describe, expect, it } from "vitest";
import { readOutsideMolText } from "./read";
import type { OutsideReadResult } from "./result";
import { versionColumns } from "./v2000Columns";

// Mutation fuzz of the V2000 column validator. Every valid fixture below is read once; then, with
// a fixed seed and a fixed number of cases, its counts line, atom rows, bond rows and M  END line
// are mutated, each region picked in turn so that every region is mutated:
//
// - single edits that move columns: a character shifted one column left or right, a space
//   inserted or deleted, a space replaced by a tab or a nonbreaking space, a digit added;
// - single in-place edits: one character replaced by one that no V2000 column holds (a tab, an
//   NBSP, an em space, U+2028, a BOM, a non-ASCII letter, "?");
// - line-level edits: a line deleted, duplicated, or swapped with a line of another region;
// - multi-edits: two or three single or in-place edits on different lines.
//
// A single or in-place edit must be refused naming exactly the line it changed, or read back as
// the original when all it changed is trailing ASCII spaces (U+0020). A multi-edit must be refused
// naming one of the lines it changed; when it broke both M  END and every V2000 tag, so that no
// line marks the text as a molfile, it may instead be refused as no molfile at all, naming no line.
// A line-level edit must be refused naming a line at or after the first line it moved (the line
// before a deleted one included), or the counts line for a count mismatch. Nothing else is read.
//
// One exception, by design (the counts line stands at a fixed place): a headerless record's line 1
// is its counts line only while its columns 34-39 read " V2000". An edit there that breaks the tag
// makes line 1 a title line, and the record is refused at line 4, the counts line's place after a
// header (or at line 1 by the headerless guard).

const SEED = 0x20261211;
const COLUMN_CASES = 800;
const IN_PLACE_CASES = 600;
const LINE_CASES = 300;
const MULTI_CASES = 300;

/** mulberry32: a small seeded PRNG, so every run mutates the same way. */
function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type AtomOptions = { z?: number; mass?: number; charge?: number; parity?: number; valence?: number; map?: number };

const f3 = (value: number | string) => String(value).padStart(3);

function atom(x: number, y: number, symbol: string, options: AtomOptions = {}): string {
  const o = { z: 0, mass: 0, charge: 0, parity: 0, valence: 0, map: 0, ...options };
  return `${x.toFixed(4).padStart(10)}${y.toFixed(4).padStart(10)}${o.z.toFixed(4).padStart(10)} ${symbol.padEnd(3)}` +
    `${String(o.mass).padStart(2)}${f3(o.charge)}${f3(o.parity)}  0  0${f3(o.valence)}  0  0  0${f3(o.map)}  0  0`;
}

const bond = (from: number, to: number, type = 1, stereo = 0) => `${f3(from)}${f3(to)}${f3(type)}${f3(stereo)}  0  0  0`;

function counts(atoms: number, bonds: number, ccc = 0): string {
  return `${f3(atoms)}${f3(bonds)}  0  0${f3(ccc)}  0  0  0  0  0999 V2000`;
}

const HEADER = ["fuzz", "  ChemDraft12112607002D", ""];

const REGIONS = ["counts", "atom", "bond", "end"] as const;
type Region = (typeof REGIONS)[number];

type Fixture = {
  name: string;
  lines: string[];
  /** The 0-based indices of each region's lines: the lines mutated. */
  regions: Record<Region, number[]>;
  header: boolean;
  depth: boolean;
};

/** A fixture of the header (unless headerless), the counts line, the atom and bond rows and `M  END`. */
function fixture(name: string, countsLine: string, atoms: string[], bonds: string[], { header = true, depth = false } = {}): Fixture {
  const lines = [...(header ? HEADER : []), countsLine, ...atoms, ...bonds, "M  END"];
  const first = header ? HEADER.length : 0;
  const range = (from: number, length: number) => Array.from({ length }, (_, index) => from + index);
  return {
    name,
    lines,
    regions: {
      counts: [first],
      atom: range(first + 1, atoms.length),
      bond: range(first + 1 + atoms.length, bonds.length),
      end: [lines.length - 1]
    },
    header,
    depth
  };
}

function ring(size: number): { atoms: string[]; bonds: string[] } {
  const atoms = Array.from({ length: size }, (_, index) =>
    atom(Math.cos((2 * Math.PI * index) / size) * size * 0.25, Math.sin((2 * Math.PI * index) / size) * size * 0.25, "C"));
  const bonds = Array.from({ length: size }, (_, index) => bond(index + 1, index === size - 1 ? 1 : index + 2));
  return { atoms, bonds };
}

const macrocycle = ring(100);

const FIXTURES: Fixture[] = [
  fixture("methanol", counts(2, 1), [atom(0, 0, "C"), atom(1.5, 0, "O")], [bond(1, 2)]),
  fixture("charges, isotopes, radicals and maps", counts(9, 7), [
    atom(0, 0, "C", { valence: 4, map: 12 }),
    atom(1.5, 0, "C", { charge: 3 }),
    atom(3, 0, "N", { charge: 2 }),
    atom(4.5, 0, "O", { charge: 5 }),
    atom(6, 0, "C", { charge: 4 }),
    atom(7.5, 0, "Cl", { mass: 2 }),
    atom(9, 0, "Fe", { charge: 1 }),
    atom(0, 1.5, "H", { mass: 1 }),
    atom(1.5, 1.5, "Tc", { mass: -1 })
  ], [bond(1, 2), bond(2, 3, 2), bond(3, 4, 3), bond(4, 5, 4), bond(5, 6), bond(6, 7, 9), bond(1, 8)]),
  fixture("3D coordinates", counts(4, 3), [
    atom(-1.2345, 0.5678, "C", { z: 2.25 }),
    atom(10, -20.5, "O", { z: -3.125 }),
    atom(123.4567, -1234.5678, "N", { z: 0.0001 }),
    atom(0, 0, "S", { z: -99.9999 })
  ], [bond(1, 2), bond(1, 3, 2), bond(3, 4)], { depth: true }),
  fixture("wedge, hash, wavy and either bonds with parity", counts(5, 4, 1), [
    atom(0, 0, "C", { parity: 1 }),
    atom(1.5, 0, "C"),
    atom(0, 1.5, "O"),
    atom(-1.5, 0, "N"),
    atom(1.5, 1.5, "C")
  ], [bond(1, 2, 1, 1), bond(1, 3, 1, 6), bond(1, 4, 1, 4), bond(2, 5, 2, 3)]),
  fixture("a headerless table", counts(2, 1), [atom(0, 0, "C"), atom(1.5, 0, "Br")], [bond(1, 2, 2)], { header: false }),
  fixture("short rows under the untagged counts '  3  2'", "  3  2", [
    "    0.0000    0.0000    0.0000 C",
    "    1.5000    0.0000    0.0000 Cl",
    "   -1.5000    0.0000    0.0000 O"
  ], ["  1  2  1", "  1  3  2"]),
  fixture("rows cut after different fields", "  3  2  0  0  1", [
    "    0.0000    0.0000    0.0000 N   0  3",
    "    1.5000    0.0000    0.0000 C   0  0  1",
    "    0.0000    1.5000    0.0000 O"
  ], ["  1  2  1  1", "  1  3  2"]),
  fixture("a 100-atom ring with three-digit fields side by side", "100100  0  0  0  0  0  0  0  0999 V2000", macrocycle.atoms, macrocycle.bonds),
  fixture("a 100-atom ring of trimmed rows", "100100", macrocycle.atoms.map((row) => row.slice(0, 32)), macrocycle.bonds.map((row) => row.slice(0, 9)))
];

const COLUMN_EDITS = ["shift", "insert space", "delete space", "tab", "nbsp", "add digit"] as const;
/** Characters no V2000 column holds: replacing any character with one breaks its line's layout. */
const FOREIGN = ["\t", " ", " ", " ", "﻿", "é", "?"] as const;
const LINE_EDITS = ["delete", "duplicate", "swap"] as const;

type Random = () => number;
const pick = <T>(random: Random, items: readonly T[]): T | undefined =>
  (items.length === 0 ? undefined : items[Math.floor(random() * items.length)]);

const spaceIndices = (row: string) => [...row].flatMap((character, index) => (character === " " ? [index] : []));

/** One column-moving edit of a row, or undefined when the row offers no place for it. */
function columnEdit(row: string, edit: (typeof COLUMN_EDITS)[number], random: Random): string | undefined {
  switch (edit) {
    case "shift": {
      // A character moves one column into a neighboring space (or past the end of the line).
      const moves = [...row].flatMap((character, index) => {
        if (character === " ") return [];
        const found: [number, number][] = [];
        if (index > 0 && row[index - 1] === " ") found.push([index, -1]);
        if (index + 1 >= row.length || row[index + 1] === " ") found.push([index, 1]);
        return found;
      });
      const move = pick(random, moves);
      if (!move) return undefined;
      const [index, direction] = move;
      const characters = [...row];
      if (index + direction >= characters.length) characters.push(" ");
      [characters[index], characters[index + direction]] = [characters[index + direction]!, characters[index]!];
      return characters.join("");
    }
    case "insert space": {
      const index = Math.floor(random() * (row.length + 1));
      return row.slice(0, index) + " " + row.slice(index);
    }
    case "delete space": {
      const index = pick(random, spaceIndices(row));
      return index === undefined ? undefined : row.slice(0, index) + row.slice(index + 1);
    }
    case "tab":
    case "nbsp": {
      const index = pick(random, spaceIndices(row));
      return index === undefined ? undefined : row.slice(0, index) + (edit === "tab" ? "\t" : " ") + row.slice(index + 1);
    }
    case "add digit": {
      const index = Math.floor(random() * (row.length + 1));
      return row.slice(0, index) + String(Math.floor(random() * 10)) + row.slice(index);
    }
  }
}

/** One character of a row replaced, in place, by a character no column holds. */
function inPlaceEdit(row: string, random: Random): string {
  const index = Math.floor(random() * row.length);
  return row.slice(0, index) + pick(random, FOREIGN)! + row.slice(index + 1);
}

/** A row with its trailing ASCII spaces (U+0020 only) removed. */
function withoutTrailingSpaces(row: string): string {
  let end = row.length;
  while (end > 0 && row.charCodeAt(end - 1) === 0x20) end -= 1;
  return row.slice(0, end);
}

/** Everything a read gives the editor, as one comparable text. */
function readBack(result: OutsideReadResult): string {
  if (result.kind !== "mol") throw new Error(`expected a MOL record, got ${result.kind}`);
  const { graph, depthGraph, depth, atomMaps, metadata, frame } = result.record;
  return JSON.stringify({ graph, depthGraph, depth, atomMaps, metadata, frame });
}

type Case = {
  family: "column" | "in place" | "line" | "multi";
  edit: string;
  lines: string[];
  /** The 0-based lines changed in place. */
  changed: number[];
  /** The 1-based lines a refusal may name. */
  expected: Set<number>;
  /** Whether a read back as the original is allowed: only trailing spaces changed. */
  mayRead: boolean;
  regions: Region[];
};

/** The 1-based lines a refusal of an in-place change of `index` may name: that line, or the headerless exception. */
function lineExpectation(entry: Fixture, index: number, mutated: string): number[] {
  if (!entry.header && index === 0 && versionColumns(mutated) !== "V2000") return [1, 4];
  return [index + 1];
}

function regionLine(entry: Fixture, random: Random, region: Region): number {
  return pick(random, entry.regions[region])!;
}

/** One in-place or column edit of a line of `region`, or undefined when that line offers no place for it. */
function singleEdit(entry: Fixture, lines: readonly string[], random: Random, region: Region, family: "column" | "in place"):
  { index: number; row: string; edit: string } | undefined {
  const index = regionLine(entry, random, region);
  const original = lines[index]!;
  if (family === "in place") return { index, row: inPlaceEdit(original, random), edit: "replace" };
  const edit = pick(random, COLUMN_EDITS)!;
  const row = columnEdit(original, edit, random);
  return row === undefined ? undefined : { index, row, edit };
}

function makeCase(entry: Fixture, family: Case["family"], random: Random, region: Region): Case | undefined {
  if (family === "column" || family === "in place") {
    const single = singleEdit(entry, entry.lines, random, region, family);
    if (!single) return undefined;
    const lines = entry.lines.map((raw, at) => (at === single.index ? single.row : raw));
    return {
      family,
      edit: single.edit,
      lines,
      changed: [single.index],
      expected: new Set(lineExpectation(entry, single.index, single.row)),
      mayRead: withoutTrailingSpaces(single.row) === withoutTrailingSpaces(entry.lines[single.index]!),
      regions: [region]
    };
  }
  if (family === "multi") {
    const count = 2 + Math.floor(random() * 2);
    const lines = [...entry.lines];
    const changed: number[] = [];
    const regions: Region[] = [];
    const expected = new Set<number>();
    for (let attempt = 0; changed.length < count && attempt < 20; attempt += 1) {
      const where = attempt === 0 ? region : pick(random, REGIONS)!;
      const single = singleEdit(entry, lines, random, where, random() < 0.5 ? "column" : "in place");
      if (!single || changed.includes(single.index)) continue;
      lines[single.index] = single.row;
      changed.push(single.index);
      regions.push(where);
      for (const line of lineExpectation(entry, single.index, single.row)) expected.add(line);
    }
    if (changed.length < 2) return undefined;
    const mayRead = changed.every((index) => withoutTrailingSpaces(lines[index]!) === withoutTrailingSpaces(entry.lines[index]!));
    return { family, edit: `${changed.length} edits`, lines, changed, expected, mayRead, regions };
  }
  // Line-level: everything from the first moved line to the end of the record shifts or changes.
  const edit = pick(random, LINE_EDITS)!;
  const index = regionLine(entry, random, region);
  const lines = [...entry.lines];
  let from = index;
  if (edit === "delete") {
    lines.splice(index, 1);
    from = Math.max(0, index - 1);
  } else if (edit === "duplicate") {
    lines.splice(index + 1, 0, lines[index]!);
    from = index + 1;
  } else {
    const other = pick(random, REGIONS.filter((name) => name !== region))!;
    const target = regionLine(entry, random, other);
    [lines[index], lines[target]] = [lines[target]!, lines[index]!];
    from = Math.min(index, target);
  }
  const expected = new Set<number>();
  for (let line = from; line < lines.length; line += 1) expected.add(line + 1);
  return { family: "line", edit, lines, changed: [], expected, mayRead: false, regions: [region] };
}

describe("V2000 column validator mutation fuzz", () => {
  const read = (text: string, depth: boolean) => readOutsideMolText(text, { hasDepth: () => depth });

  it.each(FIXTURES.map((entry) => [entry.name, entry] as const))("reads the fixture '%s'", (_name, entry) => {
    const result = read(entry.lines.join("\n"), entry.depth);
    expect(result.kind === "refusal" ? result.issue.message : result.kind).toBe("mol");
  });

  it("strips only U+0020 when comparing rows", () => {
    expect(withoutTrailingSpaces("  1  2  1   ")).toBe("  1  2  1");
    expect(withoutTrailingSpaces("  1  2  1\t")).toBe("  1  2  1\t");
    expect(withoutTrailingSpaces("  1  2  1  ")).toBe("  1  2  1 ");
  });

  const families: [Case["family"], number][] = [["column", COLUMN_CASES], ["in place", IN_PLACE_CASES], ["line", LINE_CASES], ["multi", MULTI_CASES]];
  const total = FIXTURES.length * families.reduce((sum, [, cases]) => sum + cases, 0);

  it(`refuses every mutation naming the line it changed, or reads it back unchanged: ${total} cases (seed ${SEED})`, () => {
    const random = prng(SEED);
    const failures: string[] = [];
    const tally = { refused: 0, unchanged: 0 };
    const coverage: Record<string, number> = {};
    const byEdit: Record<string, number> = {};
    const tallyKey = (table: Record<string, number>, key: string) => { table[key] = (table[key] ?? 0) + 1; };
    let index = 0;
    for (const entry of FIXTURES) {
      const original = readBack(read(entry.lines.join("\n"), entry.depth));
      for (const [family, cases] of families) {
        for (let count = 0; count < cases; count += 1, index += 1) {
          const region = REGIONS[count % REGIONS.length]!;
          let mutation: Case | undefined;
          while (mutation === undefined) mutation = makeCase(entry, family, random, region);
          for (const name of mutation.regions) tallyKey(coverage, `${family} ${name}`);
          tallyKey(byEdit, `${family}: ${mutation.edit}`);
          const text = mutation.lines.join("\n");
          const result = read(text, entry.depth);
          const describe = () =>
            `seed ${SEED}, case ${index} (${entry.name}, ${family} ${mutation!.edit}, lines ${mutation!.changed.map((at) => at + 1).join(",")}, ` +
            `expected one of ${[...mutation!.expected].slice(0, 6).join(",")}): ${JSON.stringify(text.length > 600 ? text.slice(0, 600) : text)}`;
          if (result.kind === "refusal") {
            tally.refused += 1;
            const { line, code } = result.issue;
            // A count mismatch is a disagreement of the rows with the counts line, named there.
            const countsLine = family === "line" && code === "clipboard.count_mismatch" && line === entry.regions.counts[0]! + 1;
            // No line left marks the text as a molfile: refused as none, before any line is read.
            const noMolfile = family === "multi" && code === "clipboard.not_molfile" && line === undefined &&
              mutation.changed.includes(entry.regions.end[0]!) &&
              !mutation.lines.some((raw) => raw.trim() === "M  END" || /\bV2000\b/i.test(raw));
            if (noMolfile) continue;
            if (line === undefined) failures.push(`refused without naming a line (${code}): ${describe()}`);
            else if (!mutation.expected.has(line) && !countsLine) {
              failures.push(`refused naming line ${line} (${code}: ${result.issue.message.slice(0, 200)}): ${describe()}`);
            }
            continue;
          }
          if (!mutation.mayRead) {
            failures.push(`read a mutation that changed more than trailing spaces: ${describe()}`);
            continue;
          }
          if (result.kind !== "mol" || readBack(result) !== original) {
            failures.push(`read differently from the original: ${describe()}`);
            continue;
          }
          tally.unchanged += 1;
        }
      }
    }
    expect(failures.slice(0, 20)).toEqual([]);
    expect(failures).toHaveLength(0);
    expect(index).toBe(total);
    expect(tally.refused + tally.unchanged).toBe(index);
    // Both outcomes occur: trailing spaces are read back unchanged, everything else is refused.
    expect(tally.refused).toBeGreaterThan(0);
    expect(tally.unchanged).toBeGreaterThan(0);
    // Every family mutates every region: the counts line, atom rows, bond rows and M  END.
    for (const [family, cases] of families) {
      for (const region of REGIONS) expect(coverage[`${family} ${region}`] ?? 0).toBeGreaterThanOrEqual((FIXTURES.length * cases) / 4);
    }
    for (const edit of COLUMN_EDITS) expect(byEdit[`column: ${edit}`] ?? 0).toBeGreaterThan(800);
    for (const edit of LINE_EDITS) expect(byEdit[`line: ${edit}`] ?? 0).toBeGreaterThan(600);
    expect(byEdit["multi: 2 edits"] ?? 0).toBeGreaterThan(900);
    expect(byEdit["multi: 3 edits"] ?? 0).toBeGreaterThan(900);
  });
});
