import { describe, expect, it } from "vitest";
import { ChemDraftDocumentSchema as Released111DocumentSchema } from "./__fixtures__/v1.1.1/schemas";
import { isDativeBond } from "./bondGraph";
import {
  dashedSecondLineWriterWarning, isDashedSecondLineBond, isDashedSecondLineWriterWarning, keepDashedSecondLineStyles,
  warningsBesideDashedSecondLine
} from "./dashedSecondLineBond";
import { createEmptyDocument, parseDocument, readSerializedDocument, serializeDocument, validateDocument } from "./document";
import { minimumAppVersionForDocument, NativeDocumentFeatureVersions, NativeDocumentReaderVersion } from "./documentFeatures";
import { moleculeToMolfileV2000, moleculeToMolfileV3000 } from "./molfile";
import { applyPatch } from "./patches";
import { MoleculeBondSchema, type MoleculeBond, type MoleculeObject } from "./schemas";

const style = "dashed-second-line" as const;
const atoms = [
  { id: "a", element: "C", x: 0, y: 0, formalCharge: 0 },
  { id: "b", element: "C", x: 22, y: 0, formalCharge: 0 },
  { id: "c", element: "C", x: 33, y: 19, formalCharge: 0 }
];

function moleculeWith(bonds: unknown[]): unknown {
  return {
    id: "molecule", type: "molecule", x: 0, y: 0, width: 33, height: 19, rotation: 0, style: {},
    structureFormat: "unknown", structure: "", atoms, bonds, superatoms: [], rGroups: []
  };
}

function documentWith(bonds: unknown[]) {
  const document = createEmptyDocument({ now: "2026-12-22T00:00:00.000Z" });
  return { ...document, pages: [{ ...document.pages[0], objects: [moleculeWith(bonds)] }] };
}

const bondsOf = (document: { pages: { objects: unknown[] }[] }) => (document.pages[0]!.objects[0] as MoleculeObject).bonds;

describe("double bond with one dashed line (bondStyle dashed-second-line)", () => {
  it("is accepted on a double bond and keeps its side", () => {
    const bond = MoleculeBondSchema.parse({ id: "ab", fromAtomId: "a", toAtomId: "b", order: "double",
      display: { bondStyle: style, doubleBondSide: "right" } });
    expect(bond.display).toEqual({ bondStyle: style, doubleBondSide: "right" });
    expect(isDashedSecondLineBond(bond)).toBe(true);
  });

  it.each([
    ["single", { order: "single" }],
    ["triple", { order: "triple" }],
    ["aromatic", { order: "aromatic" }],
    ["crossed double", { order: "double", stereo: "either" }]
  ])("drops the style from a %s bond, never the bond and never as dashed", (_name, shape) => {
    const plain = MoleculeBondSchema.parse({ id: "ab", fromAtomId: "a", toAtomId: "b", ...shape, display: { bondStyle: style } });
    expect(plain).toEqual({ id: "ab", fromAtomId: "a", toAtomId: "b", ...shape });
    expect(plain).not.toHaveProperty("display");
    const sided = MoleculeBondSchema.parse({ id: "ab", fromAtomId: "a", toAtomId: "b", ...shape,
      display: { bondStyle: style, doubleBondSide: "left" } });
    expect(sided.display).toEqual({ doubleBondSide: "left" });
    expect(isDativeBond(sided)).toBe(false);
  });

  it("is normalized the same way by validateDocument, parseDocument, applyPatch and the file reader", () => {
    const bonds = [{ id: "ab", fromAtomId: "a", toAtomId: "b", order: "single", display: { bondStyle: style } },
      { id: "bc", fromAtomId: "b", toAtomId: "c", order: "double", display: { bondStyle: style } }];
    const expected = [{ id: "ab", fromAtomId: "a", toAtomId: "b", order: "single" },
      { id: "bc", fromAtomId: "b", toAtomId: "c", order: "double", display: { bondStyle: style } }];
    const validated = validateDocument(documentWith(bonds));
    if (!validated.ok) throw new Error(JSON.stringify(validated.issues));
    expect(bondsOf(validated.document)).toEqual(expected);
    expect(bondsOf(parseDocument(documentWith(bonds)))).toEqual(expected);
    const empty = parseDocument(documentWith([]));
    const patched = applyPatch(empty, { op: "updateObject", objectId: "molecule", changes: { bonds } as never });
    expect(bondsOf(patched)).toEqual(expected);
    const saved = JSON.parse(serializeDocument(parseDocument(documentWith(bonds))));
    expect(bondsOf(readSerializedDocument(JSON.stringify(saved)).document)).toEqual(expected);
  });

  it("raises the saved file's minimum version to 1.2.6, which this reader opens without a notice", () => {
    expect(NativeDocumentFeatureVersions['value:pages.*.objects.*[type=molecule].bonds.*.display.bondStyle="dashed-second-line"'])
      .toEqual({ introducedIn: "1.2.6", kind: "feature", ignorable: false });
    expect(NativeDocumentReaderVersion).toBe("1.2.6");
    const document = parseDocument(documentWith([{ id: "ab", fromAtomId: "a", toAtomId: "b", order: "double", display: { bondStyle: style } }]));
    expect(minimumAppVersionForDocument(document)).toBe("1.2.6");
    const contents = serializeDocument(document);
    expect(JSON.parse(contents)).toMatchObject({ formatVersion: "1.2.0", minAppVersion: "1.2.6" });
    expect(JSON.parse(contents)).not.toHaveProperty("ignorableFields");
    const read = readSerializedDocument(contents);
    expect(read.warnings).toEqual([]);
    expect(read.document.pages[0]!.objects).toEqual(document.pages[0]!.objects);
    expect(serializeDocument(read.document)).toBe(contents);
    expect(Released111DocumentSchema.safeParse(JSON.parse(contents)).success).toBe(false);
    // Without the style, the same drawing needs no newer reader.
    const plain = parseDocument(documentWith([{ id: "ab", fromAtomId: "a", toAtomId: "b", order: "double" }]));
    expect(JSON.parse(serializeDocument(plain))).not.toHaveProperty("minAppVersion");
  });

  it("opens a file that 1.2.5 saved with the style written back onto a bond since made single", () => {
    // 1.2.5 reads the value as a plain double bond, keeps it aside and restores it on save,
    // whatever the bond became in between.
    const file = {
      ...documentWith([{ id: "ab", fromAtomId: "a", toAtomId: "b", order: "single", display: { bondStyle: style } },
        { id: "bc", fromAtomId: "b", toAtomId: "c", order: "triple", display: { bondStyle: style, doubleBondSide: "left" } }]),
      formatVersion: "1.2.0", minAppVersion: "1.2.6"
    };
    const read = readSerializedDocument(JSON.stringify(file));
    expect(bondsOf(read.document)).toEqual([
      { id: "ab", fromAtomId: "a", toAtomId: "b", order: "single" },
      { id: "bc", fromAtomId: "b", toAtomId: "c", order: "triple", display: { doubleBondSide: "left" } }
    ]);
    expect(bondsOf(read.document).some(bond => isDativeBond(bond))).toBe(false);
    // Saved again without the style, the file no longer needs 1.2.6.
    expect(JSON.parse(serializeDocument(read.document))).not.toHaveProperty("minAppVersion");
  });

  it("is never a dative bond", () => {
    for (const order of ["single", "double", "triple", "aromatic", "unknown"] as const) {
      expect(isDativeBond({ id: "ab", fromAtomId: "a", toAtomId: "b", order, display: { bondStyle: style } })).toBe(false);
    }
  });

  describe("molfile and SMILES writers", () => {
    const molecule = (bondStyle: NonNullable<MoleculeBond["display"]>["bondStyle"]) =>
      (parseDocument(documentWith([{ id: "ab", fromAtomId: "a", toAtomId: "b", order: "single" },
        { id: "bc", fromAtomId: "b", toAtomId: "c", order: "double", ...(bondStyle ? { display: { bondStyle } } : {}) }]))
        .pages[0]!.objects[0]) as MoleculeObject;

    it.each([["V2000", moleculeToMolfileV2000], ["V3000", moleculeToMolfileV3000]] as const)(
      "writes a plain double bond in %s and warns once with its own sentence", (_version, write) => {
        const warnings: string[] = [];
        const written = write(molecule(style), { warnings, kekuleBondOrders: new Map() });
        const plain = write(molecule(undefined), { kekuleBondOrders: new Map() });
        expect(written.contents).toBe(plain.contents);
        expect(warnings).toEqual([dashedSecondLineWriterWarning()]);
        expect(written.warnings).toEqual(warnings);
        expect(dashedSecondLineWriterWarning()).toBe(
          "A double bond with one dashed line has no molfile form; written as bond type 2 (double), dashed style not preserved.");
      });

    it("words the SMILES variant for SMILES and keeps today's sentence for both lines dashed", () => {
      const warnings: string[] = [];
      moleculeToMolfileV2000(molecule(style), { warnings, messageFormat: "SMILES", kekuleBondOrders: new Map() });
      expect(warnings).toEqual(["A double bond with one dashed line has no SMILES form; written to SMILES as double, dashed style not preserved."]);
      const both: string[] = [];
      moleculeToMolfileV2000(molecule("dashed"), { warnings: both, kekuleBondOrders: new Map() });
      expect(both).toEqual(["Dashed display on a double bond is not a coordination bond; written as bond type 2 (double), dashed style not preserved."]);
    });

    it("lets only its own warning through, and only for a molecule that holds such a bond", () => {
      const own = dashedSecondLineWriterWarning();
      const bonds = molecule(style).bonds;
      expect(isDashedSecondLineWriterWarning(own, bonds)).toBe(true);
      expect(isDashedSecondLineWriterWarning(dashedSecondLineWriterWarning("SMILES"), bonds)).toBe(true);
      expect(isDashedSecondLineWriterWarning(own, molecule(undefined).bonds)).toBe(false);
      expect(isDashedSecondLineWriterWarning(own, molecule("dashed").bonds)).toBe(false);
      const bothDashed = "Dashed display on a double bond is not a coordination bond; written as bond type 2 (double), dashed style not preserved.";
      expect(warningsBesideDashedSecondLine([own, bothDashed, `${own} `], bonds)).toEqual([bothDashed, `${own} `]);
    });
  });
});

describe("a rewrite of a molecule's bonds keeps a one-line-dashed double bond", () => {
  const before: MoleculeBond[] = [
    { id: "b1", fromAtomId: "a", toAtomId: "b", order: "double", display: { bondStyle: style, doubleBondSide: "left" } },
    { id: "b2", fromAtomId: "b", toAtomId: "c", order: "single" }
  ];
  const plain = (bond: MoleculeBond): MoleculeBond => {
    const { bondStyle: _style, ...display } = bond.display ?? {};
    return { ...bond, display };
  };

  it("restores the style a resubmitted bond left out, by id or else by its two atoms", () => {
    const resubmitted = [plain(before[0]!), before[1]!];
    expect(keepDashedSecondLineStyles(before, resubmitted)).toEqual(before);
    const renamed = [{ ...plain(before[0]!), id: "new", fromAtomId: "b", toAtomId: "a" }, before[1]!];
    expect(keepDashedSecondLineStyles(before, renamed)[0]).toMatchObject({ id: "new", display: { bondStyle: style } });
  });

  it("does not let an id reused on other atoms block the matching end atoms", () => {
    const after = [{ ...plain(before[0]!), toAtomId: "c" },
      { ...before[1]!, id: "b3", fromAtomId: "a", toAtomId: "b", order: "double" as const }];
    const kept = keepDashedSecondLineStyles(before, after);
    expect(kept[0]!.display?.bondStyle).toBeUndefined();
    expect(kept[1]).toMatchObject({ id: "b3", fromAtomId: "a", toAtomId: "b", display: { bondStyle: style } });
  });

  it("returns the same array when nothing is kept", () => {
    const unchanged = [...before];
    expect(keepDashedSecondLineStyles(before, unchanged)).toBe(unchanged);
    const cases: MoleculeBond[][] = [
      [{ ...before[0]!, display: { bondStyle: "bold" } }, before[1]!],
      [{ ...plain(before[0]!), order: "single" }, before[1]!],
      [{ ...plain(before[0]!), stereo: "either" }, before[1]!],
      [before[1]!]
    ];
    for (const after of cases) expect(keepDashedSecondLineStyles(before, after)).toBe(after);
    const noStyle = before.map(plain);
    const copy = noStyle.map(bond => ({ ...bond }));
    expect(keepDashedSecondLineStyles(noStyle, copy)).toBe(copy);
  });
});
