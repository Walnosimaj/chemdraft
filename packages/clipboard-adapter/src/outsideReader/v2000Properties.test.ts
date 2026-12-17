import { describe, expect, it } from "vitest";
import { readOutsideMolText } from "./read";
import type { OutsideMolRecord, OutsideReadResult, ReaderIssue } from "./result";
import { issueField } from "./v2000Columns";

// The cyclopropane fixture of index.test.ts (C, O, N; bonds 1-2, 2-3 double, 3-1) with its M  CHG
// line replaced by the property lines of each case, which start at line 11.
const C_ROW = "    0.0000    1.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0";
const O_ROW = "   -0.8660   -0.5000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0";
const N_ROW = "    0.8660   -0.5000    0.0000 N   0  0  0  0  0  0  0  0  0  0  0  0";
const HEADER = ["ChemDraft test", "  ChemDraft", "", "  3  3  0  0  0  0            999 V2000"];
const BONDS = ["  1  2  1  0  0  0  0", "  2  3  2  0  0  0  0", "  3  1  1  0  0  0  0"];

type Rows = { c?: string; o?: string; n?: string };

function textOf(properties: readonly string[], rows: Rows = {}): string {
  return [...HEADER, rows.c ?? C_ROW, rows.o ?? O_ROW, rows.n ?? N_ROW, ...BONDS, ...properties, "M  END"].join("\n");
}

function recordOf(result: OutsideReadResult): OutsideMolRecord {
  if (result.kind !== "mol") throw new Error(`expected a MOL record, got ${result.kind}: ${JSON.stringify(result)}`);
  return result.record;
}

function issueOf(result: OutsideReadResult): ReaderIssue {
  if (result.kind !== "refusal") throw new Error(`expected a refusal, got ${result.kind}`);
  return result.issue;
}

const read = (properties: readonly string[], rows: Rows = {}) => recordOf(readOutsideMolText(textOf(properties, rows)));
const refused = (properties: readonly string[], rows: Rows = {}) => issueOf(readOutsideMolText(textOf(properties, rows)));

/** The chemistry of a record: per atom, then the bond count and the warnings. */
function chemistry(record: OutsideMolRecord) {
  return {
    atoms: record.graph.atoms.map((atom) => ({
      element: atom.element,
      formalCharge: atom.formalCharge,
      isotope: atom.isotope,
      markRadicals: atom.markRadicals,
      hydrogenCount: atom.hydrogenCount
    })),
    bonds: record.graph.bonds.length,
    warnings: record.graph.warnings.map((warning) => warning.code)
  };
}

type AtomFacts = { element: string; formalCharge?: number; isotope?: number; markRadicals?: number; hydrogenCount?: number };

function atoms(...facts: AtomFacts[]) {
  return facts.map((fact) => ({
    element: fact.element,
    formalCharge: fact.formalCharge ?? 0,
    isotope: fact.isotope,
    markRadicals: fact.markRadicals,
    hydrogenCount: fact.hydrogenCount
  }));
}

const PLAIN = atoms({ element: "C" }, { element: "O" }, { element: "N" });

/** A row with its charge code (columns 37-39) or mass difference (columns 35-36) replaced. */
const withCharge = (row: string, code: number) => row.slice(0, 36) + String(code).padStart(3) + row.slice(39);
const withMass = (row: string, difference: number) => row.slice(0, 34) + String(difference).padStart(2) + row.slice(36);

function expectRefusal(issue: ReaderIssue, code: string, message: string, line = 11) {
  expect(issue.code).toBe(code);
  expect(issue.message).toBe(message);
  expect(issue.line).toBe(line);
}

const P = "MOL paste refused: ";

describe("M  CHG", () => {
  it("reads one charge, leaving the other atoms neutral", () => {
    expect(chemistry(read(["M  CHG  1   3   1"]))).toEqual({
      atoms: atoms({ element: "C" }, { element: "O" }, { element: "N", formalCharge: 1 }),
      bonds: 3,
      warnings: []
    });
  });

  it("reads two pairs on one line and charges over two lines", () => {
    expect(chemistry(read(["M  CHG  2   1  -1   3   1"])).atoms).toEqual(
      atoms({ element: "C", formalCharge: -1 }, { element: "O" }, { element: "N", formalCharge: 1 }));
    expect(chemistry(read(["M  CHG  1   1  -1", "M  CHG  1   2   2"])).atoms).toEqual(
      atoms({ element: "C", formalCharge: -1 }, { element: "O", formalCharge: 2 }, { element: "N" }));
  });

  it("refuses an entry count that is not an integer", () => {
    expectRefusal(refused(["M  CHG  nope   3   1"]), "clipboard.v2000_chg_count_invalid",
      `${P}V2000 M  CHG entry count "nope" is invalid; atom charges cannot be read.`);
  });

  it.each(["0", "9"])("refuses the entry count %s", (count) => {
    expectRefusal(refused([`M  CHG  ${count}   3   1`]), "clipboard.v2000_chg_count_invalid",
      `${P}V2000 M  CHG entry count "${count}" is invalid; atom charges cannot be read.`);
  });

  it("refuses two pairs under the count 1, never dropping the second, naming the line", () => {
    expectRefusal(refused(["M  CHG  1   3   1   2  -1"]), "clipboard.v2000_chg_count_invalid",
      `${P}line 11 ("M  CHG  1   3   1   2  -1") declares 1 M  CHG entry, taking 2 fields after the count, but it has 4; ` +
      "the fields must match the count.");
  });

  it("refuses one pair under the count 2", () => {
    expectRefusal(refused(["M  CHG  2   3   1"]), "clipboard.v2000_chg_count_invalid",
      `${P}line 11 ("M  CHG  2   3   1") declares 2 M  CHG entries, taking 4 fields after the count, but it has 2; ` +
      "the fields must match the count.");
  });

  it.each([
    ["M  CHG  2   3   1   1", 3],
    ["M  CHG  2   3   1   1  -1   2", 5]
  ])("refuses %j (count 2 with %i fields), naming the line, never reading a charge", (line, have) => {
    const issue = refused([line]);
    expectRefusal(issue, "clipboard.v2000_chg_count_invalid",
      `${P}line 11 ("${line}") declares 2 M  CHG entries, taking 4 fields after the count, but it has ${have}; the fields must match the count.`);
    expect(issueField(issue)).toBe("count");
  });

  it("reads the charges -15 and 15, the ends of the format's range", () => {
    expect(chemistry(read(["M  CHG  2   1 -15   3  15"])).atoms)
      .toEqual(atoms({ element: "C", formalCharge: -15 }, { element: "O" }, { element: "N", formalCharge: 15 }));
  });

  it.each([
    ["16", "16"],
    ["-16", "-16"],
    ["9007199254740993", "9007199254740993"],
    ["9".repeat(400), `${"9".repeat(80)}… (400 characters)`]
  ])("refuses the charge %s outside -15 to 15, naming the atom and the value (capped)", (charge, quoted) => {
    const issue = refused([`M  CHG  1   3 ${charge.padStart(3)}`]);
    expectRefusal(issue, "clipboard.v2000_chg_out_of_range",
      `${P}V2000 atom 3 has M  CHG charge "${quoted}"; the charge must be an integer from -15 to 15.`);
    expect(issue.atom).toBe(3);
  });

  it("refuses a fractional charge as not an integer", () => {
    const issue = refused(["M  CHG  1   3 1.5"]);
    expectRefusal(issue, "clipboard.v2000_chg_invalid", `${P}V2000 atom 3 has M  CHG charge "1.5"; the charge must be an integer.`);
    expect(issue.atom).toBe(3);
  });

  it.each([["3", "?"], ["1", "?"]])("refuses atom %s with the charge %s as invalid; desktop shows it without the prefix", (atom, charge) => {
    const issue = refused([`M  CHG  1   ${atom}   ${charge}`]);
    expectRefusal(issue, "clipboard.v2000_chg_field_invalid", `${P}V2000 atom ${atom} has an invalid M CHG charge.`);
    expect(issue.desktop).toBe(`V2000 atom ${atom} has an invalid M CHG charge.`);
  });

  it("refuses a missing atom", () => {
    expectRefusal(refused(["M  CHG  1   4   1"]), "clipboard.field_invalid",
      `${P}V2000 properties: M  CHG field "aaa" has invalid value "4"; it must be an atom number from 1 to 3.`);
  });

  it("warns on the same atom with the same charge and refuses another charge", () => {
    const record = read(["M  CHG  1   3   1", "M  CHG  1   3   1"]);
    expect(chemistry(record).atoms[2]!.formalCharge).toBe(1);
    expect(record.graph.warnings).toEqual([
      { code: "clipboard.duplicate_property", message: "V2000 atom 3 repeats M  CHG=1; the identical duplicate is read once." }
    ]);
    const issue = refused(["M  CHG  1   3   1", "M  CHG  1   3  -1"]);
    expectRefusal(issue, "clipboard.duplicate_property_conflict",
      `${P}V2000 atom 3 repeats M  CHG with conflicting values "1" and "-1".`, 12);
    expect(issue.atom).toBe(3);
  });
});

describe("M  ISO", () => {
  it("reads a mass, and any M  ISO line supersedes every atom-row mass difference, warning for each one discarded", () => {
    // C's row gives 13C, but M  ISO names only O: C's mass difference is discarded, as is O's (17O) for 18.
    const record = read(["M  ISO  1   2  18"], { c: withMass(C_ROW, 1), o: withMass(O_ROW, 1) });
    expect(chemistry(record).atoms).toEqual(atoms({ element: "C" }, { element: "O", isotope: 18 }, { element: "N" }));
    expect(record.graph.warnings).toEqual([
      {
        code: "clipboard.mass_difference_superseded",
        message: "Atom 1 (C) has atom-block mass difference 1, but an M  ISO line supersedes the atom block's mass differences " +
          "(as the CTfile format states), so it was read with no isotope."
      },
      {
        code: "clipboard.mass_difference_superseded",
        message: "Atom 2 (O) has atom-block mass difference 1, but an M  ISO line supersedes the atom block's mass differences " +
          "(as the CTfile format states), so it was read as mass 18."
      }
    ]);
  });

  it("discards a row mass difference on an atom M  ISO does not name, with the warning", () => {
    const record = read(["M  ISO  1   3  15"], { c: withMass(C_ROW, -1) });
    expect(chemistry(record).atoms).toEqual(atoms({ element: "C" }, { element: "O" }, { element: "N", isotope: 15 }));
    expect(record.graph.warnings).toEqual([{
      code: "clipboard.mass_difference_superseded",
      message: "Atom 1 (C) has atom-block mass difference -1, but an M  ISO line supersedes the atom block's mass differences " +
        "(as the CTfile format states), so it was read with no isotope."
    }]);
  });

  // C and a second atom: the second atom's row has mass difference -3, and M  ISO names only C.
  const isoPair = (element: string) => recordOf(readOutsideMolText([
    "iso", "  ChemDraft", "", "  2  1  0  0  0  0            999 V2000",
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
    `    1.5000    0.0000    0.0000 ${element.padEnd(3)}-3  0  0  0  0  0  0  0  0  0  0  0`,
    "  1  2  1  0  0  0  0", "M  ISO  1   1  13", "M  END"].join("\n")));
  const discarded = (element: string) => ({
    code: "clipboard.mass_difference_superseded",
    message: `Atom 2 (${element}) has atom-block mass difference -3, but an M  ISO line supersedes the atom block's mass differences ` +
      "(as the CTfile format states), so it was read with no isotope."
  });

  it("warns on a discarded row mass difference of an element with no MDL default mass (U)", () => {
    const record = isoPair("U");
    expect(chemistry(record).atoms).toEqual(atoms({ element: "C", isotope: 13 }, { element: "U" }));
    expect(record.graph.warnings).toEqual([discarded("U")]);
  });

  it("warns alike on a discarded row mass difference of an element with an MDL default mass (O)", () => {
    const record = isoPair("O");
    expect(chemistry(record).atoms).toEqual(atoms({ element: "C", isotope: 13 }, { element: "O" }));
    expect(record.graph.warnings).toEqual([discarded("O")]);
  });

  it("does not warn when M  ISO states the mass the row's mass difference gives", () => {
    const record = read(["M  ISO  1   1  13"], { c: withMass(C_ROW, 1) });
    expect(chemistry(record)).toEqual({ atoms: atoms({ element: "C", isotope: 13 }, { element: "O" }, { element: "N" }), bonds: 3, warnings: [] });
  });

  it("(control) reads a row mass difference without any M  ISO line", () => {
    expect(chemistry(read(["M  CHG  1   3   1"], { c: withMass(C_ROW, 1) })).atoms)
      .toEqual(atoms({ element: "C", isotope: 13 }, { element: "O" }, { element: "N", formalCharge: 1 }));
  });

  it("reads H with mass 2 or 3 as D or T", () => {
    const h = ["h", "  ChemDraft", "", "  1  0  0  0  0  0            999 V2000",
      "    0.0000    0.0000    0.0000 H   0  0  0  0  0  0  0  0  0  0  0  0"];
    const d = recordOf(readOutsideMolText([...h, "M  ISO  1   1   2", "M  END"].join("\n")));
    expect(chemistry(d).atoms).toEqual(atoms({ element: "D" }));
    const t = recordOf(readOutsideMolText([...h, "M  ISO  1   1   3", "M  END"].join("\n")));
    expect(chemistry(t).atoms).toEqual(atoms({ element: "T" }));
  });

  it.each([
    ["D", 3, 2],
    ["T", 2, 3]
  ])("refuses %s with the mass %i as clipboard.isotope_inconsistent, never reading it", (label, mass, expected) => {
    const text = ["d", "  ChemDraft", "", "  1  0  0  0  0  0            999 V2000",
      `    0.0000    0.0000    0.0000 ${label}   0  0  0  0  0  0  0  0  0  0  0  0`, `M  ISO  1   1   ${mass}`, "M  END"].join("\n");
    const issue = issueOf(readOutsideMolText(text));
    expect(issue.code).toBe("clipboard.isotope_inconsistent");
    expect(issue.message).toBe(`V2000 atom 1 on line 5: Atom atom_001 (${label}) has isotope mass ${mass}; expected ${expected}.`);
    expect(issue.line).toBe(5);
    expect(issue.atom).toBe(1);
  });

  it("still refuses a mass no isotope has as clipboard.isotope_invalid", () => {
    const text = ["h", "  ChemDraft", "", "  1  0  0  0  0  0            999 V2000",
      "    0.0000    0.0000    0.0000 H  -1  0  0  0  0  0  0  0  0  0  0  0", "M  END"].join("\n");
    expect(issueOf(readOutsideMolText(text)).code).toBe("clipboard.isotope_invalid");
  });

  it.each(["0", "x"])("refuses the entry count %s", (count) => {
    expectRefusal(refused([`M  ISO  ${count}   2  18`]), "clipboard.v2000_iso_count_invalid", "V2000 M ISO line has an invalid entry count.");
  });

  it("refuses two pairs under the count 1, naming the line", () => {
    expectRefusal(refused(["M  ISO  1   2  18   3  15"]), "clipboard.v2000_iso_count_invalid",
      `${P}line 11 ("M  ISO  1   2  18   3  15") declares 1 M  ISO entry, taking 2 fields after the count, but it has 4; ` +
      "the fields must match the count.");
  });

  it("refuses a missing atom", () => {
    expectRefusal(refused(["M  ISO  1   0  18"]), "clipboard.v2000_iso_ref_invalid", "V2000 M ISO line has an invalid atom reference.");
  });

  it.each(["0", "1000", "1.5", "-2"])("refuses the mass %s", (mass) => {
    const issue = refused([`M  ISO  1   2 ${mass.padStart(3)}`]);
    expectRefusal(issue, "clipboard.v2000_iso_invalid", `${P}V2000 atom 2 has an invalid M ISO mass.`);
    expect(issue.atom).toBe(2);
  });

  it("refuses the mass ?, and desktop shows it without the prefix", () => {
    const issue = refused(["M  ISO  1   1   ?"]);
    expectRefusal(issue, "clipboard.v2000_iso_invalid", `${P}V2000 atom 1 has an invalid M ISO mass.`);
    expect(issue.desktop).toBe("V2000 atom 1 has an invalid M ISO mass.");
  });

  it("refuses conflicting masses for one atom", () => {
    expectRefusal(refused(["M  ISO  2   2  18   2  17"]), "clipboard.duplicate_property_conflict",
      `${P}V2000 atom 2 repeats M  ISO with conflicting values "18" and "17".`);
  });
});

describe("M  RAD", () => {
  it("reads doublet and triplet radicals", () => {
    expect(chemistry(read(["M  RAD  2   1   2   3   3"]))).toEqual({
      atoms: atoms({ element: "C", markRadicals: 1 }, { element: "O" }, { element: "N", markRadicals: 2 }),
      bonds: 3,
      warnings: []
    });
  });

  it("warns on a singlet through the release helper", () => {
    const record = read(["M  RAD  1   1   1"]);
    expect(chemistry(record).atoms).toEqual(PLAIN);
    expect(record.graph.warnings).toEqual([{
      code: "clipboard.radical_singlet_unsupported",
      message: "Atom 1 (C) is marked as a singlet radical (paired electrons); ChemDraft cannot represent that, " +
        "so it was read as an ordinary atom and its hydrogen count may differ."
    }]);
  });

  it("refuses an invalid count, a missing atom and a code outside 0 to 3", () => {
    expectRefusal(refused(["M  RAD  9   1   2"]), "clipboard.v2000_rad_count_invalid", "V2000 M RAD line has an invalid entry count.");
    expectRefusal(refused(["M  RAD  1   1"]), "clipboard.v2000_rad_count_invalid",
      `${P}line 11 ("M  RAD  1   1") declares 1 M  RAD entry, taking 2 fields after the count, but it has 1; the fields must match the count.`);
    expectRefusal(refused(["M  RAD  1   5   2"]), "clipboard.v2000_rad_ref_invalid", "V2000 M RAD line has an invalid atom reference.");
    expectRefusal(refused(["M  RAD  1   2   4"]), "clipboard.v2000_rad_invalid", "V2000 M RAD line has an invalid radical code for atom 2.");
  });
});

describe("supersession: any M  CHG or M  RAD line cancels every atom-row charge code", () => {
  const rows = { c: withCharge(C_ROW, 3), n: withCharge(N_ROW, 4) };

  it("keeps atom-row charge codes without such a line", () => {
    expect(chemistry(read(["M  ISO  1   2  18"], rows))).toEqual({
      atoms: atoms({ element: "C", formalCharge: 1 }, { element: "O", isotope: 18 }, { element: "N", markRadicals: 1 }),
      bonds: 3,
      warnings: []
    });
  });

  it("cancels them under M  CHG with the release warnings", () => {
    const record = read(["M  CHG  1   2  -1"], rows);
    expect(chemistry(record).atoms).toEqual(atoms({ element: "C" }, { element: "O", formalCharge: -1 }, { element: "N" }));
    expect(record.graph.warnings).toEqual([
      {
        code: "clipboard.charge_code_superseded",
        message: "Atom 1 (C) has atom-block charge code 3 (+1), but an M  CHG line supersedes the atom block's charge codes " +
          "(as RDKit reads it), so it was read as charge 0."
      },
      {
        code: "clipboard.radical_code_superseded",
        message: "Atom 3 (N) has atom-block charge code 4 (radical), but an M  CHG line supersedes the atom block's charge and " +
          "radical codes (as RDKit reads it), so it was read as an ordinary atom."
      }
    ]);
  });

  it("cancels them under M  RAD", () => {
    const record = read(["M  RAD  1   2   2"], rows);
    expect(chemistry(record).atoms).toEqual(atoms({ element: "C" }, { element: "O", markRadicals: 1 }, { element: "N" }));
    expect(record.graph.warnings.map((warning) => warning.message)).toEqual([
      "Atom 1 (C) has atom-block charge code 3 (+1), but an M  RAD line supersedes the atom block's charge codes " +
        "(as RDKit reads it), so it was read as charge 0.",
      "Atom 3 (N) has atom-block charge code 4 (radical), but an M  RAD line supersedes the atom block's charge and " +
        "radical codes (as RDKit reads it), so it was read as an ordinary atom."
    ]);
  });

  it("names both lines when both stand", () => {
    const record = read(["M  CHG  1   2  -1", "M  RAD  1   2   2"], rows);
    expect(chemistry(record).atoms).toEqual(atoms({ element: "C" }, { element: "O", formalCharge: -1, markRadicals: 1 }, { element: "N" }));
    expect(record.graph.warnings[0]!.message).toContain("but M  CHG and M  RAD lines supersede the atom block's charge codes");
  });
});

describe("stated hydrogens are worked out after the properties", () => {
  const h = ["h", "  ChemDraft", "", "  1  0  0  0  0  0            999 V2000",
    "    0.0000    0.0000    0.0000 H   0  0  0  0  0 15  0  0  0  0  0  0"];

  it("gives the radical H markRadicals 1 and hydrogenCount 0", () => {
    const record = recordOf(readOutsideMolText([...h, "M  RAD  1   1   2", "M  END"].join("\n")));
    expect(chemistry(record)).toEqual({ atoms: atoms({ element: "H", markRadicals: 1, hydrogenCount: 0 }), bonds: 0, warnings: [] });
  });

  it("(control) gives no hydrogenCount without M  RAD", () => {
    const record = recordOf(readOutsideMolText([...h, "M  END"].join("\n")));
    expect(chemistry(record).atoms).toEqual(atoms({ element: "H" }));
  });
});

describe("M  RGP", () => {
  it("returns R-group values to record.metadata, the atoms unchanged", () => {
    const record = read(["M  RGP  1   1   2"]);
    expect(record.metadata.rGroups).toEqual([{ atom: 1, values: [2] }]);
    expect(chemistry(record)).toEqual({ atoms: PLAIN, bonds: 3, warnings: [] });
    expect(read(["M  RGP  2   3   1   1   2"]).metadata.rGroups).toEqual([{ atom: 3, values: [1] }, { atom: 1, values: [2] }]);
  });

  it("refuses a count that does not match its pairs", () => {
    const issue = refused(["M  RGP  2   1   2"]);
    expectRefusal(issue, "clipboard.count_entries",
      `${P}line 11 ("M  RGP  2   1   2") declares 2 M  RGP entries, taking 4 fields after the count, but it has 2; the fields must match the count.`);
    expect(refused(["M  RGP  1   1   2   2   3"]).message)
      .toBe(`${P}line 11 ("M  RGP  1   1   2   2   3") declares 1 M  RGP entry, taking 2 fields after the count, but it has 4; ` +
        "the fields must match the count.");
  });

  it("refuses a missing atom and an R number outside the format's R1 to R32", () => {
    expectRefusal(refused(["M  RGP  1   4   2"]), "clipboard.field_invalid",
      `${P}V2000 properties: M  RGP field "aaa" has invalid value "4"; it must be an atom number from 1 to 3.`);
    for (const value of ["0", "33", "-1", "9007199254740993"]) {
      const issue = refused([`M  RGP  1   1 ${value.padStart(3)}`]);
      expectRefusal(issue, "clipboard.field_invalid",
        `${P}V2000 properties: M  RGP field "rrr" has invalid value "${value}"; it must be an R-group number from 1 to 32.`);
      expect(issue.atom).toBe(1);
    }
    expect(refused([`M  RGP  1   1 ${"7".repeat(200)}`]).message).toBe(
      `${P}V2000 properties: M  RGP field "rrr" has invalid value "${"7".repeat(80)}… (200 characters)"; it must be an R-group number from 1 to 32.`);
    expect(read(["M  RGP  2   1   1   3  32"]).metadata.rGroups).toEqual([{ atom: 1, values: [1] }, { atom: 3, values: [32] }]);
  });

  it("warns on a repeated value and refuses a conflicting one as an atom-map conflict", () => {
    const record = read(["M  RGP  1   1   2", "M  RGP  1   1   2"]);
    expect(record.metadata.rGroups).toEqual([{ atom: 1, values: [2] }]);
    expect(record.graph.warnings.map((warning) => warning.message))
      .toEqual(["V2000 atom 1 repeats M  RGP=2; the identical duplicate is read once."]);
    expectRefusal(refused(["M  RGP  2   1   2   1   3"]), "clipboard.atom_map_conflict",
      `${P}V2000 atom 1 has conflicting atom-map or R-group values "2" and "3".`);
  });
});

describe("query records are refused by name after their own checks", () => {
  it("refuses M  ALS as a query atom list and sets FrameFacts.queries", () => {
    const issue = refused(["M  ALS   1  2 F C   N   "]);
    expectRefusal(issue, "clipboard.query_atom_list", `${P}V2000 atom 1 is a query atom list, which ChemDraft cannot represent.`);
    expect(issue.atom).toBe(1);
    expect(issue.frame?.queries).toBe(true);
  });

  it("checks M  ALS's atom and count first", () => {
    expectRefusal(refused(["M  ALS   4  2 F C   N   "]), "clipboard.field_invalid",
      `${P}V2000 properties: M  ALS field "aaa" has invalid value "4"; it must be an atom number from 1 to 3.`);
    expectRefusal(refused(["M  ALS   1  3 F C   N   "]), "clipboard.count_entries",
      `${P}line 11 ("M  ALS   1  3 F C   N") declares 3 M  ALS entries, taking 4 fields after the count, but it has 3; ` +
      "the fields must match the count.");
  });

  it.each([
    ["RBC", "M  RBC  1   2   2", 2, "property RBC=2"],
    ["RBD", "M  RBD  1   1   3", 1, "property RBD=3"],
    ["SUB", "M  SUB  1   3  -2", 3, "property SUB=-2"],
    ["APO", "M  APO  1   1   1", 1, "property APO=1"],
    ["AAL", "M  AAL   1  1   2   1", 1, "property AAL=1"]
  ])("refuses M  %s as a query label", (_name, line, atom, detail) => {
    const issue = refused([line]);
    expectRefusal(issue, "clipboard.query_atom_label", `${P}V2000 atom ${atom} uses query ${detail}, which ChemDraft cannot represent.`);
    expect(issue.atom).toBe(atom);
    expect(issue.frame?.queries).toBe(false);
  });

  it("checks a query label's atom before refusing it as a query", () => {
    expect(refused(["M  RBC  1   7   2"]).code).toBe("clipboard.field_invalid");
    expect(refused(["M  SUB  2   1   2"]).code).toBe("clipboard.count_entries");
  });

  it.each(["M  UNS  1", "M  UNS  1   2   1"])("refuses %j as an unsupported query record without setting FrameFacts.queries", (line) => {
    const issue = refused([line]);
    expectRefusal(issue, "clipboard.query_record_unsupported", `${P}line 11 ("${line}") is an M  UNS query record, which ChemDraft cannot represent.`);
    expect(issue.desktop).toBe(`line 11 ("${line}") is an M  UNS query record, which ChemDraft cannot represent.`);
    expect(issue.frame?.queries).toBe(false);
  });
});

describe("unlisted records", () => {
  it.each(["M  FOO  1   1   1", "M  LOG  1   1   0   0   0", "M  SBT  1   1   1", "M  LIN  1   1   2   2   3", "free comment",
    "S  XYZ  1", "M   CHG  1   3   1"])("refuses %j by name", (line) => {
    expectRefusal(refused(["M  CHG  1   3   1", line]), "clipboard.record_unknown",
      `${P}line 12 ("${line}") is not a listed V2000 property record; the paste was refused rather than dropping it.`, 12);
  });

  it("refuses M  FOO as the first property line", () => {
    expectRefusal(refused(["M  FOO  1   1   1"]), "clipboard.record_unknown",
      `${P}line 11 ("M  FOO  1   1   1") is not a listed V2000 property record; the paste was refused rather than dropping it.`);
  });

  it("refuses M  V30 BEGIN CTAB as a second table, another M  V30 line as unknown and a tagged counts line as multiple tables", () => {
    expectRefusal(refused(["M  CHG  1   3   1", "M  V30 BEGIN CTAB"]), "clipboard.second_ctab",
      `${P}line 12 ("M  V30 BEGIN CTAB") starts a second connection table before the first one's M  END.`, 12);
    expect(refused(["M  CHG  1   3   1", "M  V30 COUNTS 1 0 0 0 0"]).code).toBe("clipboard.record_unknown");
    expectRefusal(refused(["M  CHG  1   3   1", HEADER[3]!]), "clipboard.multiple_ctabs",
      "The MOL block contains multiple connection tables before its terminator.", 12);
  });

  it("reads blank lines between records as nothing", () => {
    expect(chemistry(read(["M  CHG  1   3   1", "", "M  CHG  1   1  -1"])).atoms)
      .toEqual(atoms({ element: "C", formalCharge: -1 }, { element: "O" }, { element: "N", formalCharge: 1 }));
  });
});

describe("aliases, atom values and group abbreviations", () => {
  it("reads an alias text line as data, never as a record, warning when it looks like one", () => {
    const record = read(["A    1", "M  CHG  1   1   1"]);
    expect(chemistry(record).atoms).toEqual(PLAIN);
    expect(record.metadata.aliases).toEqual([{ atom: 1, text: "M  CHG  1   1   1" }]);
    expect(record.graph.warnings).toEqual([{
      code: "clipboard.text_line_not_applied",
      message: 'V2000 properties: line 12 ("M  CHG  1   1   1"), the text line of the A record on line 11, looks like the M  CHG record; ' +
        "it was read as text and not applied."
    }]);
    expect(read(["A    2", "M  V30 BEGIN CTAB"]).metadata.aliases).toEqual([{ atom: 2, text: "M  V30 BEGIN CTAB" }]);
  });

  it.each([
    [N_ROW, "an atom row"],
    ["  1  3  1  0  0  0  0", "a bond row"]
  ])("warns that an alias text line shaped as %j (%s) was read as text, not applied", (line, shape) => {
    const record = read(["A    1", line]);
    expect(chemistry(record)).toEqual({ atoms: PLAIN, bonds: 3, warnings: ["clipboard.text_line_not_applied"] });
    expect(record.graph.warnings[0]!.message).toBe(
      `V2000 properties: line 12 ("${line}"), the text line of the A record on line 11, looks like ${shape}; it was read as text and not applied.`);
  });

  it("caps a long record field or shape label where V, G, text-line and skip messages quote it", () => {
    const capped = `${"9".repeat(80)}… (100 characters)`;
    const long = "9".repeat(100);
    // V and G name their atom in the record's second field, which the record name quotes.
    expect(refused([`V  ${long} note`]).message).toBe(
      `${P}V2000 properties: V  ${capped} field "aaa" has invalid value "${capped}"; it must be an atom number from 1 to 3.`);
    expect(refused([`G  ${long}  2`, "Ph"]).message).toBe(
      `${P}V2000 properties: G  ${capped} field "aaa" has invalid value "${capped}"; it must be an atom number from 1 to 3.`);
    // A text line, or a skip span line, shaped as a record with a long name: the label is capped too.
    const shaped = `M  ${"X".repeat(100)}`;
    const label = `M  ${"X".repeat(77)}… (103 characters)`;
    expect(read(["A    1", shaped]).graph.warnings).toEqual([{
      code: "clipboard.text_line_not_applied",
      message: `V2000 properties: line 12 ("${label}"), the text line of the A record on line 11, looks like the ${label} record; ` +
        "it was read as text and not applied."
    }]);
    expect(refused(["S  SKP  1", shaped]).message)
      .toBe(`${P}S  SKP at line 11 claims a span containing ${label} on line 12; a structural record cannot be hidden in a skip span.`);
  });

  it("(control) gives a plain alias text line no warning", () => {
    expect(read(["A    1", "Me"]).graph.warnings).toEqual([]);
  });

  it("refuses an alias of a missing atom or without its text line", () => {
    expectRefusal(refused(["A    4", "Me"]), "clipboard.record_unknown",
      `${P}line 11 ("A    4") is not a listed V2000 property record; the paste was refused rather than dropping it.`);
    expectRefusal(refused(["A    1"]), "clipboard.record_unknown",
      `${P}line 11 ("A    1") is not a listed V2000 property record; the paste was refused rather than dropping it.`);
  });

  it("warns on V by name and checks its atom", () => {
    const record = read(["V    2 hydroxyl"]);
    expect(chemistry(record).atoms).toEqual(PLAIN);
    expect(record.graph.warnings).toEqual([{
      code: "clipboard.presentation_field_not_kept",
      message: "V2000 properties: atom 2 field V=hydroxyl is not kept in the editable molecule."
    }]);
    expect(refused(["V    9 x"]).code).toBe("clipboard.field_invalid");
  });

  it("warns on G by name and reads its text line as data", () => {
    const record = read(["G    1  2", "M  CHG  1   1   1"]);
    expect(chemistry(record).atoms).toEqual(PLAIN);
    expect(record.graph.warnings).toEqual([
      {
        code: "clipboard.presentation_field_not_kept",
        message: "V2000 properties: atom 1 field G=M  CHG  1   1   1 is not kept in the editable molecule."
      },
      {
        code: "clipboard.text_line_not_applied",
        message: 'V2000 properties: line 12 ("M  CHG  1   1   1"), the text line of the G record on line 11, looks like the M  CHG record; ' +
          "it was read as text and not applied."
      }
    ]);
    expect(refused(["G    1  5", "OMe"]).code).toBe("clipboard.field_invalid");
    expect(refused(["G    1  2"]).code).toBe("clipboard.record_unknown");
  });
});

describe("S  SKP", () => {
  it("reads a span of free text as opaque", () => {
    expect(chemistry(read(["S  SKP  1", "free comment", "M  CHG  1   3   1"])).atoms)
      .toEqual(atoms({ element: "C" }, { element: "O" }, { element: "N", formalCharge: 1 }));
    expect(chemistry(read(["S  SKP  0"])).atoms).toEqual(PLAIN);
  });

  it("refuses a span holding a record", () => {
    expectRefusal(refused(["S  SKP  1", "M  CHG  1   1   1"]), "clipboard.v2000_skip_structural",
      `${P}S  SKP at line 11 claims a span containing M  CHG on line 12; a structural record cannot be hidden in a skip span.`);
    expect(refused(["S  SKP  2", "text", "A    1"]).message)
      .toBe(`${P}S  SKP at line 11 claims a span containing A  1 on line 13; a structural record cannot be hidden in a skip span.`);
  });

  it.each([
    [N_ROW, "an atom row"],
    ["  1  3  1  0  0  0  0", "a bond row"],
    ["    9.0000    8.0000    0.0000", "an atom row"],
    ["V    1 x", "V  1"],
    ["G    1  2", "G  1"],
    ["S  SKP  0", "S  SKP"]
  ])("refuses a span holding %j as %s, never dropping it", (line, what) => {
    expectRefusal(refused(["S  SKP  1", line]), "clipboard.v2000_skip_structural",
      `${P}S  SKP at line 11 claims a span containing ${what} on line 12; a structural record cannot be hidden in a skip span.`);
  });

  it("refuses an atom row standing in a span after free text", () => {
    expect(refused(["S  SKP  2", "free comment", N_ROW]).message)
      .toBe(`${P}S  SKP at line 11 claims a span containing an atom row on line 13; a structural record cannot be hidden in a skip span.`);
  });

  it("refuses a count that is not an integer of 0 or more, or longer than the block", () => {
    expectRefusal(refused(["S  SKP  x"]), "clipboard.v2000_skip_invalid",
      `${P}V2000 properties: S  SKP field "nnn" has invalid value "x"; it must be an integer of 0 or more.`);
    expectRefusal(refused(["S  SKP  2", "text"]), "clipboard.v2000_skip_invalid",
      `${P}S  SKP declares 2 lines but 1 remain before M  END; the skip payload cannot be read safely.`);
    expect(refused(["S  SKP  1"]).message)
      .toBe(`${P}S  SKP declares 1 line but 0 remain before M  END; the skip payload cannot be read safely.`);
  });
});

describe("Stext", () => {
  /** The fixture with the counts line's sss set to `sss` and `properties` after the bond rows. */
  const withStext = (sss: number, properties: readonly string[]) =>
    readOutsideMolText(textOf(properties).replace("  3  3  0  0  0  0", `  3  3  0  0  0${String(sss).padStart(3)}`));
  const stextWarning = (entries: number) => ({
    code: "clipboard.presentation_field_not_kept",
    message: `V2000 Stext block: counts line field sss=${entries} (${entries} Stext ${entries === 1 ? "entry" : "entries"}) ` +
      "is not kept in the editable molecule."
  });
  const textWarning = (line: number, text: string, entry: number, shape: string) => ({
    code: "clipboard.text_line_not_applied",
    message: `V2000 properties: line ${line} ("${text}"), the text line of Stext entry ${entry}, looks like ${shape}; it was read as text and not applied.`
  });
  const coordinates = (line: number, text: string, entry: number, entries: number, place: string) =>
    `${P}line ${line} ("${text}") is not the coordinate line of Stext entry ${entry} of ${entries}: it is out of place at ${place}; ` +
    "an Stext entry's first line holds only x and y, as fixed decimals in columns 1-10 and 11-20.";

  it("reads each Stext entry as two lines (coordinates, then text), warns once, then reads the property block", () => {
    const record = recordOf(withStext(1, ["    1.0000    2.0000", "a note", "M  CHG  1   3   1"]));
    expect(chemistry(record).atoms).toEqual(atoms({ element: "C" }, { element: "O" }, { element: "N", formalCharge: 1 }));
    expect(record.graph.bonds).toHaveLength(3);
    expect(record.graph.warnings).toEqual([stextWarning(1)]);
    const two = recordOf(withStext(2, ["    1.0000    2.0000", "a note", "   -3.5000   12.2500", "another", "M  CHG  1   1  -1"]));
    expect(chemistry(two).atoms).toEqual(atoms({ element: "C", formalCharge: -1 }, { element: "O" }, { element: "N" }));
    expect(two.graph.warnings).toEqual([stextWarning(2)]);
  });

  it("reads an Stext block with no property line after it", () => {
    const record = recordOf(withStext(1, ["    1.0000    2.0000", "a note"]));
    expect(chemistry(record).atoms).toEqual(PLAIN);
    expect(record.graph.warnings).toEqual([stextWarning(1)]);
  });

  it("keeps an M  CHG-shaped text line as text, never applying it, with a warning", () => {
    const record = recordOf(withStext(1, ["    1.0000    2.0000", "M  CHG  1   3   1"]));
    expect(chemistry(record).atoms).toEqual(PLAIN);
    expect(record.graph.warnings).toEqual([stextWarning(1), textWarning(12, "M  CHG  1   3   1", 1, "the M  CHG record")]);
  });

  it("applies a real M  CHG after an M  CHG-shaped text line, and only it", () => {
    const record = recordOf(withStext(1, ["    1.0000    2.0000", "M  CHG  1   3   1", "M  CHG  1   1  -1"]));
    expect(chemistry(record).atoms).toEqual(atoms({ element: "C", formalCharge: -1 }, { element: "O" }, { element: "N" }));
    expect(record.graph.warnings).toEqual([stextWarning(1), textWarning(12, "M  CHG  1   3   1", 1, "the M  CHG record")]);
  });

  it.each([
    [N_ROW, "an atom row"],
    ["  1  3  1  0  0  0  0", "a bond row"]
  ])("keeps a text line shaped as %j as text, warning that it looks like %s", (line, shape) => {
    const record = recordOf(withStext(1, ["    1.0000    2.0000", line]));
    expect(chemistry(record)).toEqual({ atoms: PLAIN, bonds: 3, warnings: ["clipboard.presentation_field_not_kept", "clipboard.text_line_not_applied"] });
    expect(record.graph.warnings[1]).toEqual(textWarning(12, line, 1, shape));
  });

  it("refuses a property record standing on the coordinate line, never dropping the charge", () => {
    const issue = issueOf(withStext(1, ["M  CHG  1   3   1", "a note"]));
    expectRefusal(issue, "clipboard.v2000_stext_coordinates_invalid", coordinates(11, "M  CHG  1   3   1", 1, 1, 'field "x" (columns 1-10)'));
    expect(issueField(issue)).toBe("x");
  });

  it("refuses the second entry's coordinate line, naming it", () => {
    const issue = issueOf(withStext(2, ["    1.0000    2.0000", "a note", "free text", "more", "M  CHG  1   3   1"]));
    expectRefusal(issue, "clipboard.v2000_stext_coordinates_invalid", coordinates(13, "free text", 2, 2, 'field "x" (columns 1-10)'), 13);
  });

  it("refuses a shifted coordinate line, naming the field", () => {
    const issue = issueOf(withStext(1, ["    1.0000     2.0000", "a note"]));
    expect(issue.code).toBe("clipboard.v2000_stext_coordinates_invalid");
    expect(issue.line).toBe(11);
    expect(issueField(issue)).toBe("y");
  });

  it.each([
    [N_ROW, "clipboard.v2000_undeclared_atom", "atom"],
    ["    0.8660   -0.5000    0.0000", "clipboard.v2000_undeclared_atom", "atom"],
    ["  1  3  1  0  0  0  0", "clipboard.v2000_undeclared_bond", "bond"]
  ])("refuses %j on the coordinate line as an undeclared row, as without Stext", (line, code, kind) => {
    const issue = issueOf(withStext(1, [line, "a note"]));
    expectRefusal(issue, code, `V2000 counts line (line 4, "  3  3  0  0  0  1            999 V2000") declares 3 atoms and 3 bonds, ` +
      `but an undeclared ${kind} record follows them (line 11); refusing to drop it.`);
  });

  it("refuses an x, y, z line after a one-atom, zero-bond table with sss=1 as an undeclared atom row", () => {
    const text = ["one", "  ChemDraft", "", "  1  0  0  0  0  1            999 V2000",
      "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "    9.0000    8.0000    0.0000", "a note", "M  END"].join("\n");
    const issue = issueOf(readOutsideMolText(text));
    expect(issue.code).toBe("clipboard.v2000_undeclared_atom");
    expect(issue.line).toBe(6);
  });

  it("refuses an undeclared atom row after the Stext entries", () => {
    const issue = issueOf(withStext(1, ["    1.0000    2.0000", "a note", N_ROW]));
    expect(issue.code).toBe("clipboard.v2000_undeclared_atom");
    expect(issue.line).toBe(13);
  });

  it("refuses fewer than two lines per declared entry before M  END, naming the counts line", () => {
    const issue = issueOf(withStext(2, ["    1.0000    2.0000", "a note"]));
    expectRefusal(issue, "clipboard.count_entries",
      "V2000 header: counts line field sss declares 2 Stext entries (4 lines, two per entry) but only 2 lines remain before M  END; " +
      "the counts must agree.", 4);
    expect(issueOf(withStext(1, ["    1.0000    2.0000"])).message)
      .toBe("V2000 header: counts line field sss declares 1 Stext entry (2 lines, two per entry) but only 1 line remains before M  END; " +
        "the counts must agree.");
  });

  it("refuses a negative sss by name", () => {
    const issue = issueOf(withStext(-1, ["    1.0000    2.0000", "a note"]));
    expectRefusal(issue, "clipboard.field_invalid",
      `${P}V2000 header: counts line field "sss" has invalid value "-1"; it counts the Stext entries after the bond rows, so it cannot be negative.`, 4);
    expect(issueField(issue)).toBe("sss");
  });
});

describe("S-groups", () => {
  const sruWarning = { code: "clipboard.sgroup_not_kept", message: "V2000 S-group 1 has type SRU; its annotation is not kept in the editable molecule." };

  it("keeps the atoms and bonds of an SRU group and warns once", () => {
    const record = read(["M  STY  1   1 SRU", "M  SAL   1  2   1   2"]);
    expect(chemistry(record)).toEqual({ atoms: PLAIN, bonds: 3, warnings: ["clipboard.sgroup_not_kept"] });
    expect(record.graph.warnings).toEqual([sruWarning]);
    expect(record.frame.groupTypes).toEqual(["SRU"]);
  });

  it("lists every type in order and warns per group", () => {
    const record = read(["M  STY  3   1 SUP   2 DAT   3 GEN"]);
    expect(record.frame.groupTypes).toEqual(["SUP", "DAT", "GEN"]);
    expect(record.graph.warnings.map((warning) => warning.message)).toEqual([
      "V2000 S-group 1 has type SUP; its annotation is not kept in the editable molecule.",
      "V2000 S-group 2 has type DAT; its annotation is not kept in the editable molecule.",
      "V2000 S-group 3 has type GEN; its annotation is not kept in the editable molecule."
    ]);
    expect(chemistry(record).atoms).toEqual(PLAIN);
  });

  it("refuses another type, listing the types read so far", () => {
    const issue = refused(["M  STY  2   1 SRU   2 MUL"]);
    expectRefusal(issue, "clipboard.sgroup_unsupported", `${P}V2000 S-group 2 has type MUL, which ChemDraft cannot represent.`);
    expect(issue.frame?.groupTypes).toEqual(["SRU", "MUL"]);
  });

  it("refuses an id outside 1 to 999 or repeated", () => {
    expect(refused(["M  STY  1   0 SRU"]).message)
      .toBe(`${P}V2000 properties: M  STY field "sss" has invalid value "0"; it must be an integer from 1 to 999.`);
    expect(refused(["M  STY  1   1 SRU", "M  STY  1   1 SUP"]).code).toBe("clipboard.field_invalid");
    expect(refused(["M  STY  2   1 SRU"]).code).toBe("clipboard.count_entries");
  });

  it("reads every group record naming a declared group, adding no warning of its own", () => {
    const record = read([
      "M  STY  2   1 SRU   2 DAT",
      "M  SLB  1   1   1",
      "M  SST  1   1 ALT",
      "M  SCN  1   1 HT ",
      "M  SPL  1   2   1",
      "M  SAL   1  3   1   2   3",
      "M  SBL   1  2   1   3",
      "M  SPA   1  1   2",
      "M  SMT   1 n",
      "M  SCL   1 class",
      "M  SDS EXP  1   1",
      "M  SAP   1  1   1   0  1",
      "M  SBV   1   1    0.5000    0.0000",
      "M  SDI   1  4    0.0000    0.0000    0.0000    1.0000",
      "M  SDT   2 note                           F",
      "M  SDD   2     0.0000    0.0000    DA    ALL  1       5",
      "M  SCD   2 first part",
      "M  SED   2 second part"
    ]);
    expect(chemistry(record)).toEqual({ atoms: PLAIN, bonds: 3, warnings: ["clipboard.sgroup_not_kept", "clipboard.sgroup_not_kept"] });
    expect(record.frame.groupTypes).toEqual(["SRU", "DAT"]);
  });

  it("refuses a group record naming an undeclared group", () => {
    expectRefusal(refused(["M  SAL   1  1   1"]), "clipboard.record_unknown",
      `${P}line 11 ("M  SAL   1  1   1") names S-group "1", which no M  STY line before it declares; the paste was refused rather than dropping it.`);
    expect(refused(["M  STY  1   1 SRU", "M  SMT   2 n"]).code).toBe("clipboard.record_unknown");
    expect(refused(["M  STY  1   1 SRU", "M  SPL  1   1   3"]).code).toBe("clipboard.record_unknown");
  });

  it("refuses a bad connectivity, a parent cycle, missing members and bad counts", () => {
    expectRefusal(refused(["M  STY  1   1 SRU", "M  SCN  1   1 XX "]), "clipboard.field_invalid",
      `${P}V2000 properties: M  SCN field "ttt" has invalid value "XX"; it must be EU, HT or HH.`, 12);
    expect(refused(["M  STY  1   1 SRU", "M  SPL  1   1   1"]).code).toBe("clipboard.field_invalid");
    expect(refused(["M  STY  2   1 SRU   2 SRU", "M  SPL  1   1   2", "M  SPL  1   2   1"]).message)
      .toBe(`${P}V2000 properties: M  SPL field "ppp" has invalid value "1"; S-group 2 cannot be its own ancestor.`);
    expectRefusal(refused(["M  STY  1   1 SRU", "M  SAL   1  1   4"]), "clipboard.field_invalid",
      `${P}V2000 properties: M  SAL field "aaa" has invalid value "4"; it must be an atom number from 1 to 3.`, 12);
    expect(refused(["M  STY  1   1 SRU", "M  SBL   1  1   4"]).message)
      .toBe(`${P}V2000 properties: M  SBL field "bbb" has invalid value "4"; it must be a bond number from 1 to 3.`);
    expect(refused(["M  STY  1   1 SRU", "M  SAL   1  2   1"]).code).toBe("clipboard.count_entries");
    expect(refused(["M  STY  1   1 SRU", "M  SAL   1 16   1"]).code).toBe("clipboard.field_invalid");
  });

  it("refuses DAT records, M  SCD and M  SED included, on a group that is not DAT or not declared", () => {
    expectRefusal(refused(["M  STY  1   1 SRU", "M  SDT   1 note"]), "clipboard.sgroup_unsupported",
      `${P}line 12 ("M  SDT   1 note") is a DAT S-group record, but S-group 1 has type SRU; the paste was refused rather than dropping it.`, 12);
    expectRefusal(refused(["M  STY  1   1 SRU", "M  SED   1 value"]), "clipboard.sgroup_unsupported",
      `${P}line 12 ("M  SED   1 value") is a DAT S-group record, but S-group 1 has type SRU; the paste was refused rather than dropping it.`, 12);
    expect(refused(["M  STY  1   1 SUP", "M  SCD   1 part"]).code).toBe("clipboard.sgroup_unsupported");
    expectRefusal(refused(["M  STY  1   1 DAT", "M  SED   2 value"]), "clipboard.record_unknown",
      `${P}line 12 ("M  SED   2 value") names S-group "2", which no M  STY line before it declares; the paste was refused rather than dropping it.`, 12);
    expect(refused(["M  SCD   1 part"]).code).toBe("clipboard.record_unknown");
  });

  it("reads an RDKit-style DAT group (M  SDT, M  SDD, M  SED with no M  SCD), warning that its annotation is not kept", () => {
    const record = read([
      "M  STY  1   1 DAT",
      "M  SAL   1  1   3",
      "M  SDT   1 pKa                                                   ",
      "M  SDD   1     0.0000    0.0000    DR    ALL  1       6",
      "M  SED   1 4.2"
    ]);
    expect(chemistry(record)).toEqual({ atoms: PLAIN, bonds: 3, warnings: ["clipboard.sgroup_not_kept"] });
    expect(record.graph.warnings).toEqual([
      { code: "clipboard.sgroup_not_kept", message: "V2000 S-group 1 has type DAT; its annotation is not kept in the editable molecule." }
    ]);
    expect(record.frame.groupTypes).toEqual(["DAT"]);
  });
});
