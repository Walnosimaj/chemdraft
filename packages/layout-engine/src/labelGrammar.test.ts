// The atom-label grammar read from layout-engine itself, with nothing from document-workflow-core:
// every reading kind, the bond-side and typed-label rules, and a group's attachment atom. The full
// coverage (every table entry, composites, valence verdicts) is in document-workflow-core's
// labelReading and abbreviationTable tests, which read the same functions through its re-exports.

import { atomicNumberForElementSymbol, elementSymbols, isTableAbbreviationLabel } from "@chemdraft/chem-core";
import { abbreviationBondedSpellings, abbreviationSpellings } from "@chemdraft/template-library";
import { describe, expect, it } from "vitest";

import {
  nativeAtomLabelReading,
  nativeElementWithChargeLabel,
  nativeHoverAtomLabelCanContinue,
  nativeHoverAtomLabelCompletion,
  nativeLabelGroupAttachment,
  nativeLabelReadingDependsOnBondSide,
  nativeLabelWords,
  nativeRelabelElementAndCharge,
  nativeSingleHeavyElementLabelValence,
  nativeStatedLabelCharge,
  nativeTypedChargedLabel,
  nativeTypedLabelIsAcylium,
  nativeTypedLabelSetsCharge,
  parseCondensedLabelFormula
} from "./index";
import { nativeElementSymbols } from "./valence";

it("requires explicit scheme metadata to read NaOH as an ion-pair group", () => {
  expect(nativeAtomLabelReading("NaOH").kind).toBe("formula");
  expect(nativeAtomLabelReading("NaOH", { typed: true }).kind).toBe("formula");
  expect(nativeAtomLabelReading("NaOH", { schemeAbbreviation: "NaOH" }).kind).toBe("group");
  expect(nativeAtomLabelReading("NaOH", { typed: true, schemeAbbreviation: "NaOH" }).kind).toBe("formula");
  expect(nativeAtomLabelReading("NaCl", { schemeAbbreviation: "NaOH" }).kind).toBe("formula");
});

const groupOf = (label: string, context: Parameters<typeof nativeAtomLabelReading>[1] = {}) => {
  const reading = nativeAtomLabelReading(label, context);
  if (reading.kind !== "group") throw new Error(`"${label}" read as ${reading.kind}, not a group.`);
  return reading.group;
};

describe("the atom-label grammar", () => {
  it.each(["OTBDPS", "OTIPS", "OTES", "OPMB", "OMOM", "OSEM", "OTBS", "OTf"])("reads %s as a composite group", label => {
    expect(groupOf(label)).toMatchObject({ kind: "composite", head: "O" });
  });

  it.each(["No", "Co", "Nh", "Cf"])("declines the implicit hover capital in %s", label => {
    expect(nativeHoverAtomLabelCompletion(label)).toBeUndefined();
    expect(nativeAtomLabelReading(label).kind).toBe("element");
    expect(nativeHoverAtomLabelCanContinue(label)).toBe(true);
  });

  it.each([
    ["No2", "NO2"], ["Ome", "OMe"], ["Obn", "OBn"], ["Nme2", "NMe2"],
    ["Co2me", "CO2Me"], ["Si", "Si"], ["Cl", "Cl"], ["NO", "NO"], ["CONH2", "CONH2"]
  ])("completes hover %s as %s through the existing grammar", (typed, expected) => {
    expect(nativeHoverAtomLabelCompletion(typed)).toBe(expected);
    expect(nativeHoverAtomLabelCanContinue(typed)).toBe(true);
  });

  it.each(["Om", "Ob", "Nm", "Co2m"])("keeps the known hover prefix %s pending", label => {
    expect(nativeHoverAtomLabelCompletion(label)).toBeUndefined();
    expect(nativeHoverAtomLabelCanContinue(label)).toBe(true);
  });

  it.each(["Nq", "OMeq", "NMe0", "not-a-label"])("ends the exhausted hover prefix %s", label => {
    expect(nativeHoverAtomLabelCompletion(label)).toBeUndefined();
    expect(nativeHoverAtomLabelCanContinue(label)).toBe(false);
  });

  it("keeps long complete formulas and their final incomplete token within the same grammar", () => {
    const formula = "CH2".repeat(50);
    expect(nativeHoverAtomLabelCompletion(formula)).toBe(formula);
    expect(nativeHoverAtomLabelCanContinue(formula + "M")).toBe(true);
    expect(nativeHoverAtomLabelCanContinue(formula + "q")).toBe(false);
  });

  it("keeps an emptied editor open for a new label", () => {
    expect(nativeHoverAtomLabelCompletion("")).toBeUndefined();
    expect(nativeHoverAtomLabelCanContinue("")).toBe(true);
  });

  it("reads each kind of label", () => {
    expect(nativeAtomLabelReading("Cl")).toEqual({ kind: "element", element: "Cl" });
    expect(nativeAtomLabelReading("D")).toEqual({ kind: "heavy-hydrogen", element: "D" });
    expect(nativeAtomLabelReading("NH2")).toEqual({ kind: "spelled", element: "N", hydrogens: 2 });
    expect(groupOf("OMe")).toMatchObject({ kind: "abbreviation", label: "OMe" });
    expect(groupOf("NMe2")).toMatchObject({ kind: "composite", head: "N", hydrogens: 0 });
    expect(nativeAtomLabelReading("R")).toEqual({ kind: "generic" });
    expect(nativeAtomLabelReading("CONH2").kind).toBe("formula");
    expect(nativeAtomLabelReading("Ome")).toEqual({ kind: "unrecognized", suggestion: "OMe" });
  });

  it("reads a cyano label by the side its bond comes from", () => {
    expect(groupOf("SCN", { bondSide: "left" })).toMatchObject({ kind: "composite", head: "S" });
    expect(nativeAtomLabelReading("SCN", { bondSide: "right" }).kind).toBe("formula");
    expect(nativeLabelReadingDependsOnBondSide("SCN")).toBe(true);
    expect(nativeLabelReadingDependsOnBondSide("OMe")).toBe(false);
  });

  it("reads a typed bonded Ar or Ac as a group, and the element otherwise", () => {
    expect(nativeAtomLabelReading("Ar", { bonded: true })).toEqual({ kind: "generic" });
    expect(nativeAtomLabelReading("Ar")).toEqual({ kind: "element", element: "Ar" });
    expect(groupOf("Ac", { bonded: true })).toMatchObject({ kind: "abbreviation", label: "Ac" });
    expect(nativeAtomLabelReading("Ac", { bonded: true, typed: false })).toEqual({ kind: "element", element: "Ac" });
  });

  it("names the atom a group's bonds reach", () => {
    expect(nativeLabelGroupAttachment(groupOf("OMe"))).toMatchObject({ element: "O", internalValence: 1, charge: 0 });
    expect(nativeLabelGroupAttachment(groupOf("NMe2"))).toMatchObject({ element: "N", internalValence: 2, charge: 0 });
  });

  it("parses spelled labels and condensed formulas", () => {
    expect(nativeSingleHeavyElementLabelValence("OH")).toEqual({ element: "O", hydrogens: 1 });
    expect(nativeSingleHeavyElementLabelValence("CH2OH")).toBeUndefined();
    expect(Object.fromEntries(parseCondensedLabelFormula("CO2H")!)).toEqual({ C: 1, O: 2, H: 1 });
  });
});

describe("chem-core's abbreviation reading (isTableAbbreviationLabel) is this grammar's", () => {
  // chem-core flags a hydrogen count stated on an abbreviation (OMe, Ph) without importing this
  // grammar, by reading the abbreviation table the grammar reads. It must answer exactly as the
  // grammar's own reading of a stored label (no bond context) does, behind chem-core's element
  // guard, for every label: every table spelling, alias and bonded-only spelling, every element,
  // each of those in folded case, and spelled, composite, generic and blank labels.
  const grammarReadsAsAbbreviation = (label: string) => {
    const reading = nativeAtomLabelReading(label.trim());
    return atomicNumberForElementSymbol(label.trim()) === undefined && reading.kind === "group" && reading.group.kind === "abbreviation";
  };
  const labels = [...new Set([...abbreviationSpellings, ...abbreviationBondedSpellings, ...nativeElementSymbols, ...elementSymbols,
    "NH2", "CH3", "NHMe", "NMe2", "H2N", "OH", "CH2OH", "CO2H", "NaOH", "A", "Q", "M", "X", "R", "R1", "*", "", " ", " OMe ", "Ome", "D", "T"]
    .flatMap(label => [label, label.toLowerCase(), label.toUpperCase()]))];

  it("agrees on every label", () => {
    expect(labels.filter(label => isTableAbbreviationLabel(label) !== grammarReadsAsAbbreviation(label))).toEqual([]);
    // Not vacuous: the table's spellings are abbreviations, elements are not.
    expect(abbreviationSpellings.every(isTableAbbreviationLabel)).toBe(true);
    expect(["Ac", "Pr", "Ts", "C", "O"].some(isTableAbbreviationLabel)).toBe(false);
  });
});

describe("an element symbol with a typed charge (nativeElementWithChargeLabel)", () => {
  it.each([
    ["Zn", "Zn", 0], ["Zn2+", "Zn", 2], ["Zn+2", "Zn", 2], ["Fe3+", "Fe", 3], ["Fe+3", "Fe", 3],
    ["Cl-", "Cl", -1], ["Na+", "Na", 1], ["O2-", "O", -2], ["O-2", "O", -2], ["S2-", "S", -2],
    ["Cu+", "Cu", 1], ["N", "N", 0], ["C", "C", 0], ["O", "O", 0], ["H+", "H", 1], ["H-", "H", -1],
    ["Zn\u00B2\u207A", "Zn", 2], ["Cl\u207B", "Cl", -1], ["Cl\u2212", "Cl", -1], ["Fe\u207A\u00B3", "Fe", 3]
  ] as const)("reads '%s' as %s with charge %d", (label, element, charge) => {
    expect(nativeElementWithChargeLabel(label)).toEqual({ element, charge });
  });

  it.each([
    "", "hello", "H2O", "CO2", "CO", "NH", "OH-", "NH4+", "OMe", "Me", "Ph", "R", "Xx", "Xx2+", "zn", "ZN", "zn2+",
    " Zn", "Zn ", "Zn 2+", "Zn\n", "Zn2+\nZn", "Zn++", "Zn--", "Zn+-", "Zn0+", "Zn+0", "Zn10+", "Zn2", "2+", "+",
    "Zn2+2", "H2+", "C5+", "N6-", "H+2"
  ])("keeps '%s' as not an element with a charge", label => {
    expect(nativeElementWithChargeLabel(label)).toBeUndefined();
  });

  it("names the same element the grammar's element reading does, for every exact symbol", () => {
    for (const symbol of nativeElementSymbols) {
      const reading = nativeAtomLabelReading(symbol);
      expect(nativeElementWithChargeLabel(symbol), symbol)
        .toEqual(reading.kind === "element" && reading.element === symbol ? { element: symbol, charge: 0 } : undefined);
    }
  });
});

describe("a typed label with its own charge (nativeTypedChargedLabel)", () => {
  const spelled = (element: string, hydrogens: number) => ({ kind: "spelled", element, hydrogens });
  const element = (symbol: string) => ({ kind: "element", element: symbol });

  it.each([
    ["NH3+", "NH3", 1, 3, spelled("N", 3)],
    ["NH4+", "NH4", 1, 3, spelled("N", 4)],
    ["OH-", "OH", -1, 2, spelled("O", 1)],
    ["OH\u2212", "OH", -1, 2, spelled("O", 1)],
    ["OH\u207B", "OH", -1, 2, spelled("O", 1)],
    ["NH3\u207A", "NH3", 1, 3, spelled("N", 3)],
    ["H3N+", "H3N", 1, 3, spelled("N", 3)],
    ["HO-", "HO", -1, 2, spelled("O", 1)],
    ["OH2+", "OH2", 1, 3, spelled("O", 2)],
    ["H3O+", "H3O", 1, 3, spelled("O", 3)],
    ["NH2-", "NH2", -1, 3, spelled("N", 2)],
    ["CH3+", "CH3", 1, 3, spelled("C", 3)],
    ["Zn2+", "Zn", 2, 2, element("Zn")],
    ["Zn+2", "Zn", 2, 2, element("Zn")],
    ["Fe\u207A\u00B3", "Fe", 3, 2, element("Fe")],
    ["Cl-", "Cl", -1, 2, element("Cl")],
    ["N+", "N", 1, 1, element("N")],
    ["O2-", "O", -2, 1, element("O")],
    // A typed Ac+ is the acylium ion: the acetyl group read with its marker (owner, 2026-12-08).
    ["Ac+", "Ac", 1, 2, nativeAtomLabelReading("Ac", { typed: true, labelAsGroup: true })],
    ["Ac3+", "Ac", 3, 2, element("Ac")],
    ["Ac-", "Ac", -1, 2, element("Ac")]
  ] as const)("reads '%s' as the label %s with charge %d starting at %d", (text, label, charge, chargeStart, reading) => {
    expect(nativeTypedChargedLabel(text)).toEqual({ label, charge, chargeStart, reading });
  });

  it.each([
    "NH3", "OH", "Zn", "N",
    "OMe-", "NMe3+", "COO-", "Ph-",
    "nh3+", "NH3 +", " NH3+", "NH3++", "NH3+-", "+NH3", "N+H3", "NH\u2084\u207A", "NH3+0", "H2+", "XxH3+",
    "C5+", "N6-", "Zn0+", "Zn10+", "NH9007199254740993+", "2+", "+", "-", ""
  ])("refuses '%s'", text => {
    expect(nativeTypedChargedLabel(text)).toBeUndefined();
  });

  it.each([
    ["Zn2+", "Zn", 2], ["Zn+2", "Zn", 2], ["Fe3+", "Fe", 3], ["Fe+3", "Fe", 3], ["Cl-", "Cl", -1], ["Na+", "Na", 1],
    ["O2-", "O", -2], ["O-2", "O", -2], ["S2-", "S", -2], ["Cu+", "Cu", 1], ["H+", "H", 1], ["H-", "H", -1],
    ["Zn\u00B2\u207A", "Zn", 2], ["Cl\u207B", "Cl", -1], ["Cl\u2212", "Cl", -1], ["Fe\u207A\u00B3", "Fe", 3]
  ] as const)("reads '%s' as an element with charge, as nativeElementWithChargeLabel does", (text, symbol, charge) => {
    expect(nativeElementWithChargeLabel(text)).toEqual({ element: symbol, charge });
    expect(nativeTypedChargedLabel(text)).toMatchObject({ charge, reading: { kind: "element", element: symbol } });
  });
});

describe("a typed Ac+ is the acylium ion; any other Ac keeps its meaning", () => {
  it("reads Ac+ as the acetyl group carrying +1, never an element with a charge", () => {
    const typed = nativeTypedChargedLabel("Ac+");
    expect(typed).toMatchObject({ label: "Ac", charge: 1, chargeStart: 2 });
    expect(typed?.reading).toMatchObject({ kind: "group", group: { kind: "abbreviation", label: "Ac", definition: { name: "acetyl" } } });
    expect(nativeTypedChargedLabel("Ac3+")?.reading).toEqual({ kind: "element", element: "Ac" });
    expect(nativeTypedChargedLabel("Ac-")?.reading).toEqual({ kind: "element", element: "Ac" });
  });

  it("keeps Ac+ out of the element-with-charge reading, and Ac3+ in it", () => {
    expect(nativeElementWithChargeLabel("Ac+")).toBeUndefined();
    expect(nativeElementWithChargeLabel("Ac3+")).toEqual({ element: "Ac", charge: 3 });
  });

  it("relabels with Ac+ as Ac at exactly +1", () => {
    expect(nativeRelabelElementAndCharge("Ac+", 0)).toEqual({ element: "Ac", formalCharge: 1 });
  });

  it.each([
    ["Ac", 1, true], [" Ac", 1, true], ["Ac", 0, false], ["Ac", 3, false], ["Pr", 1, false]
  ] as const)("says whether the typed label '%s' with own charge %d is the acylium: %s", (label, charge, acylium) => {
    expect(nativeTypedLabelIsAcylium(label, charge)).toBe(acylium);
  });
});

describe("the charge an atom label plainly states (nativeStatedLabelCharge)", () => {
  const sup = { plus: "\u207A", minus: "\u207B", two: "\u00B2", dash: "\u2212" };
  const plus = [
    "NH3+", "NH4+", "OH2+", "PH3+", "Ac+", "N+", "H3N+", `NH3${sup.plus}`, " NH3+ "
  ];
  const minus = ["CH3-", "OMe-", "OH-", "Ph-", "O-", "COO-", `OH${sup.minus}`];
  it.each(plus)("reads '%s' as stating +1, which the drawing shows raised", label => {
    expect(nativeStatedLabelCharge(label)).toBe(1);
    expect(nativeAtomLabelReading(label).kind).toBe("unrecognized");
  });
  it.each(minus)("reads '%s' as stating -1, which the drawing shows raised", label => {
    expect(nativeStatedLabelCharge(label)).toBe(-1);
    expect(nativeAtomLabelReading(label).kind).toBe("unrecognized");
  });
  it.each([
    // A raised digit with the sign: a split that only knows the digits 1 to 9 still gives no number.
    "Zn2+", "O2-", "Fe3+", "Zn0+", "Zn12+", "CO2-", "SO3-", "SO42-", "PO43-", "NMe3+", "CH3CO2-", "NH12+", "C5+", "O3-",
    // Superscript forms.
    `Zn${sup.two}${sup.plus}`, `FeOH${sup.two}${sup.plus}`, `SO4${sup.two}${sup.minus}`, `Zn2${sup.plus}`,
    `SO3${sup.minus}`, `Zn${sup.two}+`, `Zn${sup.plus}${sup.plus}`, `${sup.two}Zn${sup.plus}`,
    // The rest.
    "XxH3+", "R+", "Zn+2", "OMe+2", "C+5", "O-3", `Fe3${sup.dash}`, `OH${sup.dash}`, "NH3", "t-Bu", "O", "OMe -",
    "OMe\u2014", "[NH3+]", "[NH3]+", "Zn++", "Zn+0", "", "-"
  ])("reads '%s' as stating no single raised charge", label => {
    expect(nativeStatedLabelCharge(label)).toBeUndefined();
  });
});

describe("what relabelling an atom with typed text sets (nativeRelabelElementAndCharge)", () => {
  it.each([
    ["Zn2+", "Zn", 2], ["Zn+2", "Zn", 2], ["Fe3+", "Fe", 3], ["Cl-", "Cl", -1], ["Na+", "Na", 1],
    ["N+", "N", 1], ["O-", "O", -1], ["Zn\u00B2\u207A", "Zn", 2], ["Cl\u2212", "Cl", -1], [" Zn2+ ", "Zn", 2]
  ] as const)("relabels '%s' as %s with exactly charge %d, whatever the atom had", (label, element, charge) => {
    for (const start of [0, 1, -2]) {
      expect(nativeRelabelElementAndCharge(label, start)).toEqual({ element, formalCharge: charge });
    }
  });

  it.each([
    ["Zn", "Zn"], ["N", "N"], ["n", "N"], ["cl", "Cl"], ["Xx", "Xx"], ["Xx2+", "Xx2+"], ["OMe", "OMe"],
    ["zn2+", "zn2+"], ["Zn++", "Zn++"], ["C5+", "C5+"], ["Zn2", "Zn2"], ["OMe-", "OMe-"]
  ] as const)("keeps today's relabel for '%s' (%s) and the starting charge", (label, element) => {
    expect(nativeRelabelElementAndCharge(label, 0)).toEqual({ element, formalCharge: 0 });
    expect(nativeRelabelElementAndCharge(label, 1)).toEqual({ element, formalCharge: 1 });
  });

  it.each([
    ["NH3+", "NH3", 1], ["NH4+", "NH4", 1], ["OH-", "OH", -1], ["OH\u2212", "OH", -1],
    ["NH3\u207A", "NH3", 1], ["H3N+", "H3N", 1], [" NH3+ ", "NH3", 1]
  ] as const)("relabels the spelled group '%s' as %s with exactly charge %d, whatever the atom had", (label, element, charge) => {
    for (const start of [0, 1, -2]) {
      for (const mark of [0, 2]) {
        expect(nativeRelabelElementAndCharge(label, start, mark)).toEqual({ element, formalCharge: charge });
      }
    }
  });

  it.each([["OH", "OH"], ["NH3", "NH3"], [" OH ", "OH"], ["H3N", "H3N"], ["NH4", "NH4"]] as const)(
    "relabels the uncharged spelled group '%s' as neutral, keeping only a charge mark's share", (label, element) => {
      for (const start of [0, 1, -1, 2]) {
        expect(nativeRelabelElementAndCharge(label, start)).toEqual({ element, formalCharge: 0 });
        expect(nativeRelabelElementAndCharge(label, start, 2)).toEqual({ element, formalCharge: 2 });
      }
    });

  it("keeps the starting charge for an element or a table group, whatever the mark's share", () => {
    expect(nativeRelabelElementAndCharge("O", 1, 0)).toEqual({ element: "O", formalCharge: 1 });
    expect(nativeRelabelElementAndCharge("OMe", -1, 0)).toEqual({ element: "OMe", formalCharge: -1 });
    expect(nativeRelabelElementAndCharge("N", 2, 2)).toEqual({ element: "N", formalCharge: 2 });
  });

  it.each([
    ["NH3+", true], [" OH", true], ["Zn2+", true], ["OH", true], ["NH3", true], ["OH-", true],
    ["N", false], ["OMe", false], ["OMe-", false], ["", false], ["Xx2+", false], ["n", false]
  ] as const)("says whether '%s' sets the atom's own charge (nativeTypedLabelSetsCharge): %s", (label, sets) => {
    expect(nativeTypedLabelSetsCharge(label)).toBe(sets);
  });

  it("reads every charged label the free text box reads, to the same element and charge", () => {
    for (const label of ["Zn2+", "Zn+2", "Fe3+", "Cl-", "Na+", "N+", "H+", "H-", "O2-", "Zn\u00B2\u207A"]) {
      const free = nativeElementWithChargeLabel(label)!;
      expect(nativeRelabelElementAndCharge(label, 0), label).toEqual({ element: free.element, formalCharge: free.charge });
    }
  });
});

describe("nativeLabelWords", () => {
  const read = (text: string, counts?: (index: number) => boolean) =>
    nativeLabelWords(text, counts).map(({ start, end, element }) => [text.slice(start, end), element]);

  it("splits a label into capitalised words, marking those that spell one element in its exact case", () => {
    expect(read("Ag")).toEqual([["Ag", true]]);
    expect(read("OH")).toEqual([["O", true], ["H", true]]);
    expect(read("NMe2")).toEqual([["N", true], ["Me", false]]);
    expect(read("CH2Cl")).toEqual([["C", true], ["H", true], ["Cl", true]]);
    expect(read("Boc")).toEqual([["Boc", false]]);
    expect(read("2+")).toEqual([]);
  });

  it("skips characters that do not count, which also end a word", () => {
    // The "N" set as a superscript is no word, and a subscript "l" ends the "C" before it.
    expect(read("ON", (index) => index !== 1)).toEqual([["O", true]]);
    expect(read("Cl", (index) => index !== 1)).toEqual([["C", true]]);
  });
});
