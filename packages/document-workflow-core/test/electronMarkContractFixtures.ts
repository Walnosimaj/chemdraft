import {
  createEmptyDocument,
  type ChemDraftDocument,
  type DocumentObject,
  type DocumentPage,
  type ElectronMarkObject,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { testMoleculeFromSmiles } from "@chemdraft/layout-engine/testing";
import { nativeSingleBondGraphMetadata } from "../src/atoms";
import { nativeElectronMarkAtomKey, type NativeElectronMarkAssignments } from "../src/electronMarks";
import { nativeSingleBondGraphSmiles } from "../src/smiles";

export type ElectronMarkAngle = 0 | 37 | 90 | 180;
type Point = { x: number; y: number };
type StoredContribution = { charge: number; radicals: number };

export interface LegacyOwnerCase {
  readonly id: string;
  readonly page: DocumentPage;
  readonly expectedRaw: NativeElectronMarkAssignments;
  readonly expectedCommitted: NativeElectronMarkAssignments;
}

const turn = (point: Point, pivot: Point, angle: number): Point => {
  const radians = angle * Math.PI / 180;
  const x = point.x - pivot.x, y = point.y - pivot.y;
  return {
    x: pivot.x + x * Math.cos(radians) - y * Math.sin(radians),
    y: pivot.y + x * Math.sin(radians) + y * Math.cos(radians)
  };
};

const documentOf = (objects: DocumentObject[], pageId = "p"): ChemDraftDocument => {
  const document = createEmptyDocument({ pageId, now: new Date("2026-01-01T00:00:00.000Z") });
  document.pages[0]!.objects = objects;
  return document;
};

const molecule = (
  id: string,
  atoms: MoleculeAtom[],
  bonds: MoleculeBond[],
  rotation = 0,
  style: MoleculeObject["style"] = {}
): MoleculeObject => {
  const xs = atoms.map(atom => atom.x), ys = atoms.map(atom => atom.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return {
    id, type: "molecule", x, y,
    width: Math.max(...xs) - x, height: Math.max(...ys) - y,
    rotation, style, atoms, bonds, structureFormat: "smiles",
    structure: nativeSingleBondGraphSmiles(atoms, bonds),
    chemistry: nativeSingleBondGraphMetadata(atoms, bonds),
    superatoms: [], rGroups: []
  };
};

const markAt = (
  id: string,
  center: Point,
  fields: Pick<ElectronMarkObject, "markKind" | "anchor"> &
    Partial<Pick<ElectronMarkObject, "charge" | "radical" | "atomAssociation" | "chargeStyle">>
): ElectronMarkObject => ({
  id, type: "electron-mark", x: center.x - 4, y: center.y - 4,
  width: 8, height: 8, rotation: 0, style: {}, ...fields
});

const oxygen = (stored: StoredContribution): MoleculeAtom => ({
  id: "o", element: "O", x: 240, y: 200, formalCharge: stored.charge,
  ...(stored.charge === 0 ? {} : { markCharge: stored.charge }),
  ...(stored.radicals === 0 ? {} : { markRadicals: stored.radicals })
});

const wideHost = (
  angle: ElectronMarkAngle,
  stored: StoredContribution,
  bondLengthPx = 22
): { A: MoleculeObject; B: MoleculeObject } => ({
  A: molecule("A", [
    { id: "c", element: "C", x: 160, y: 200, formalCharge: 0 },
    oxygen(stored)
  ], [{ id: "co", fromAtomId: "c", toAtomId: "o", order: "single" }], angle, { bondLengthPx }),
  B: molecule("B", [
    { id: "b0", element: "C", x: 600, y: 500, formalCharge: 0 },
    { id: "b1", element: "C", x: 622, y: 500, formalCharge: 0 }
  ], [{ id: "bb", fromAtomId: "b0", toAtomId: "b1", order: "single" }])
});

const expectedAssignments = (
  owner: { objectId: string; atomId: string } | undefined,
  contribution = { charge: -1, radicals: 0 },
  vetoed = false
): NativeElectronMarkAssignments => {
  const assignedChargeByAtomKey = new Map<string, number>();
  const assignedRadicalsByAtomKey = new Map<string, number>();
  if (owner || vetoed) {
    const key = nativeElectronMarkAtomKey("A", "o");
    assignedChargeByAtomKey.set(key, owner ? contribution.charge : 0);
    assignedRadicalsByAtomKey.set(key, owner ? contribution.radicals : 0);
  }
  return { anchorByMarkId: new Map([["m", owner]]), assignedChargeByAtomKey, assignedRadicalsByAtomKey };
};

const legacyCase = (
  id: string,
  angle: ElectronMarkAngle,
  anchorKind: "bond" | "object",
  center: Point,
  stored: StoredContribution,
  rawOwner: { objectId: string; atomId: string } | undefined,
  committedOwner: { objectId: string; atomId: string } | undefined,
  bondLengthPx = 22
): LegacyOwnerCase => {
  const { A, B } = wideHost(angle, stored, bondLengthPx);
  const m = markAt("m", center, {
    markKind: "charge", charge: -1,
    anchor: anchorKind === "bond"
      ? { kind: "bond", objectId: "A", bondId: "co" }
      : { kind: "object", objectId: "A" }
  });
  return {
    id, page: documentOf([A, B, m]).pages[0]!,
    expectedRaw: expectedAssignments(rawOwner),
    expectedCommitted: expectedAssignments(committedOwner, { charge: -1, radicals: 0 }, rawOwner !== undefined && committedOwner === undefined)
  };
};

/** A committed-format drawing with one explicit atom charge, one literal lone pair and one free point. */
export function electronMarkDrawing(angle: ElectronMarkAngle): ChemDraftDocument {
  const A = molecule("A", [
    { id: "c", element: "C", x: 180, y: 200, formalCharge: 0 },
    { id: "o", element: "O", x: 220, y: 200, formalCharge: -1, markCharge: -1 }
  ], [{ id: "co", fromAtomId: "c", toAtomId: "o", order: "single" }], angle);
  const B = molecule("B", [
    { id: "b0", element: "C", x: 400, y: 380, formalCharge: 0 },
    { id: "b1", element: "C", x: 422, y: 380, formalCharge: 0 }
  ], [{ id: "bb", fromAtomId: "b0", toAtomId: "b1", order: "single" }], angle);
  const pivot = { x: 200, y: 200 };
  const m = markAt("m", turn({ x: 226, y: 203 }, pivot, angle), {
    markKind: "charge", charge: -1,
    anchor: { kind: "atom", objectId: "A", atomId: "o" }, atomAssociation: "explicit"
  });
  const lp = markAt("lp", turn({ x: 217, y: 207 }, pivot, angle), {
    markKind: "lone-pair", anchor: { kind: "atom", objectId: "A", atomId: "o" }
  });
  const free = markAt("free", { x: 540, y: 430 }, {
    markKind: "charge", charge: 1,
    anchor: { kind: "point", point: { x: 540, y: 430 } }, atomAssociation: "explicit"
  });
  return documentOf([A, B, m, lp, free]);
}

/** Raw and committed expectations are separately written; neither column calls an assignment reader. */
export function legacyOwnerCases(angle: ElectronMarkAngle): readonly LegacyOwnerCase[] {
  const o = { objectId: "A", atomId: "o" };
  const farCommitted = angle === 0 ? o : undefined;
  const nearCommitted = angle === 0 || angle === 37 ? o : undefined;
  const longCommitted = angle === 180 ? undefined : o;
  const cases: LegacyOwnerCase[] = [];
  const rows = [
    { name: "far-unproven", center: { x: 242, y: 195 }, stored: { charge: 0, radicals: 0 }, committed: farCommitted, bondLengthPx: 22 },
    { name: "far-proven", center: { x: 242, y: 195 }, stored: { charge: -1, radicals: 0 }, committed: o, bondLengthPx: 22 },
    { name: "near-unproven", center: { x: 238, y: 201 }, stored: { charge: 0, radicals: 0 }, committed: nearCommitted, bondLengthPx: 22 },
    { name: "long-style-unproven", center: { x: 225, y: 215 }, stored: { charge: 0, radicals: 0 }, committed: longCommitted, bondLengthPx: 40 }
  ];
  for (const row of rows) {
    for (const kind of ["bond", "object"] as const) {
      cases.push(legacyCase(`${kind}-${row.name}`, angle, kind, row.center, row.stored, o, row.committed, row.bondLengthPx));
    }
  }
  if (angle === 37 || angle === 90) {
    cases.push(
      legacyCase("bond-moved-before-unproven", angle, "bond", { x: 266, y: 199 }, { charge: 0, radicals: 0 }, undefined, undefined),
      legacyCase("bond-moved-after-unproven", angle, "bond", { x: 264, y: 199 }, { charge: 0, radicals: 0 }, o, undefined),
      legacyCase("bond-moved-before-proven", angle, "bond", { x: 266, y: 199 }, { charge: -1, radicals: 0 }, undefined, undefined),
      legacyCase("bond-moved-after-proven", angle, "bond", { x: 264, y: 199 }, { charge: -1, radicals: 0 }, o, o)
    );
  }
  return cases;
}

const copyFields = <T extends object>(source: T, fields: readonly (keyof T)[]): Record<string, unknown> => {
  const result: Record<string, unknown> = {};
  for (const field of fields) {
    if (Object.prototype.hasOwnProperty.call(source, field)) result[field as string] = structuredClone(source[field]);
  }
  return result;
};

/** Literal native data only: selection, timestamps, derived object identity and engine caches are excluded. */
export function storedMarkView(document: ChemDraftDocument) {
  return document.pages.map(page => ({
    pageId: page.id,
    objects: page.objects.flatMap(object => {
      if (object.type === "electron-mark") {
        return [{
          kind: "mark",
          ...copyFields(object, ["id", "markKind", "charge", "radical", "anchor", "atomAssociation", "chargeStyle",
            "x", "y", "width", "height", "rotation", "style"])
        }];
      }
      if (object.type === "molecule") {
        return [{
          kind: "molecule",
          ...copyFields(object, ["id", "x", "y", "width", "height", "rotation", "transform", "style",
            "structureFormat", "structure", "chemistry", "superatoms", "rGroups"]),
          atoms: object.atoms.map(atom => copyFields(atom, ["id", "cdxmlSourceId", "element", "isotope", "x", "y", "z",
            "formalCharge", "markCharge", "markRadicals", "schemeAbbreviation", "labelVisible", "labelLiteral",
            "hydrogenCount", "warningSuppressed", "labelBondSide", "labelOffset"])),
          bonds: object.bonds.map(bond => copyFields(bond, ["id", "cdxmlSourceId", "fromAtomId", "toAtomId", "order", "stereo", "display"]))
        }];
      }
      return [];
    })
  }));
}

/** Valid native methyl radical with its one explicit dot. */
export function isolatedMethylRadicalDrawing(): ChemDraftDocument {
  const A = molecule("A", [
    { id: "c", element: "C", x: 200, y: 200, formalCharge: 0, markRadicals: 1 }
  ], []);
  const dot = markAt("dot", { x: 214, y: 200 }, {
    markKind: "radical-dot", anchor: { kind: "atom", objectId: "A", atomId: "c" }, atomAssociation: "explicit"
  });
  return documentOf([A, dot]);
}

/** The terminal-carbon negative radical-ion variant of the Boc-glycine drop drawing. */
export function bocGlycineTerminalCarbonRadicalIonDrawing(): ChemDraftDocument {
  const graph = testMoleculeFromSmiles("CC(C)(C)OC(=O)NCC(=O)O");
  const points = [[140, 250], [162, 250], [162, 228], [162, 272], [184, 250], [206, 250],
    [206, 228], [228, 250], [250, 250], [272, 250], [272, 228], [294, 250]];
  const atoms = graph.atoms.map((atom, index) => ({
    ...atom, x: points[index]![0]!, y: points[index]![1]!,
    ...(index === 0 ? { formalCharge: -1, markCharge: -1, markRadicals: 1 } : {})
  }));
  const A = molecule("boc_glycine", atoms, graph.bonds);
  const m = markAt("m", { x: 132, y: 242 }, {
    markKind: "charge", charge: -1, radical: true,
    anchor: { kind: "atom", objectId: "boc_glycine", atomId: atoms[0]!.id }, atomAssociation: "explicit"
  });
  return documentOf([A, m]);
}

/** N[C@@H](C)C(=O)O with a native wedge defining its only stereocenter. */
export function stereocenterDrawing(): ChemDraftDocument {
  const atoms: MoleculeAtom[] = [
    { id: "n", element: "N", x: 160, y: 200, formalCharge: 0 },
    { id: "alpha", element: "C", x: 200, y: 200, formalCharge: 0 },
    { id: "methyl", element: "C", x: 220, y: 234.6410161514, formalCharge: 0 },
    { id: "carbonyl", element: "C", x: 220, y: 165.3589838486, formalCharge: 0 },
    { id: "o-double", element: "O", x: 240, y: 130.7179676972, formalCharge: 0 },
    { id: "o-single", element: "O", x: 260, y: 188.3205080757, formalCharge: 0 }
  ];
  const bonds: MoleculeBond[] = [
    { id: "n-alpha", fromAtomId: "n", toAtomId: "alpha", order: "single" },
    { id: "alpha-methyl", fromAtomId: "alpha", toAtomId: "methyl", order: "single", display: { bondStyle: "hashed" } },
    { id: "alpha-carbonyl", fromAtomId: "alpha", toAtomId: "carbonyl", order: "single" },
    { id: "carbonyl-o-double", fromAtomId: "carbonyl", toAtomId: "o-double", order: "double" },
    { id: "carbonyl-o-single", fromAtomId: "carbonyl", toAtomId: "o-single", order: "single" }
  ];
  return documentOf([molecule("stereo", atoms, bonds)]);
}

/** Synthetic accounting only: valence is deliberately not an ownership rule. */
export function mixedElectronMarkAccountingDrawing(radicalOnPositive = false): ChemDraftDocument {
  const A = molecule("A", [{
    id: "c", element: "C", x: 200, y: 200, formalCharge: 1, markCharge: 1,
    markRadicals: radicalOnPositive ? 2 : 1
  }], []);
  const anchor = { kind: "atom", objectId: "A", atomId: "c" } as const;
  return documentOf([A,
    markAt("plus", { x: 214, y: 200 }, { markKind: "charge", charge: 2, radical: radicalOnPositive || undefined, anchor, atomAssociation: "explicit" }),
    markAt("minus", { x: 214, y: 214 }, { markKind: "charge", charge: -1, anchor, atomAssociation: "explicit" }),
    markAt("dot", { x: 200, y: 214 }, { markKind: "radical-dot", anchor, atomAssociation: "explicit" }),
    markAt("pair", { x: 186, y: 214 }, { markKind: "lone-pair", anchor, atomAssociation: "explicit" })
  ]);
}
