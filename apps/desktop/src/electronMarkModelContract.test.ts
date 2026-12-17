// The parser belongs to cdx-compat, not the desktop app; this path follows per-package module folders.
import { XMLParser } from "../../../packages/cdx-compat/node_modules/fast-xml-parser";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  admitParsedDocument,
  applyPatch,
  createEmptyDocument,
  moleculeToMolfileV3000,
  type ChemDraftDocument,
  type DocumentObject,
  type DocumentPage,
  type ElectronMarkObject,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject,
  type TextObject
} from "@chemdraft/chem-core";
import {
  createNativeTextObject,
  nativeElectronMarkAssignments,
  nativeElectronMarkAtomKey,
  nativeSingleBondGraphMetadata,
  nativeSingleBondGraphSmiles,
  phase4Timestamp,
  type NativeElectronMarkAssignments
} from "@chemdraft/document-workflow-core";
import { resetIsoSpecForTesting } from "@chemdraft/isospec-adapter";
import { nativeBondOrderResolution, transformPointForObject } from "@chemdraft/layout-engine";
import { compositionFromRdkitJson, ensureRdkit, resetRdkitForTesting, type RdkitJson } from "@chemdraft/rdkit-adapter";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import {
  bocGlycineTerminalCarbonRadicalIonDrawing,
  electronMarkDrawing,
  isolatedMethylRadicalDrawing,
  legacyOwnerCases,
  storedMarkView,
  stereocenterDrawing,
  type ElectronMarkAngle,
  type LegacyOwnerCase
} from "../../../packages/document-workflow-core/test/electronMarkContractFixtures";
import { cdxElementFromOrderedTree, type CdxElement } from "../../../packages/cdx-compat/src/cdxBinary";
import {
  CHEMISTRY_EDIT,
  PRESERVE_CHEMISTRY,
  policyChemistryRefusals,
  type CommitChemistryPolicy
} from "./commitChemistryGuard";
import * as workflow from "./documentWorkflow";
import { applyEraserSweep } from "./documentWindow/selection/regionSelection";

const angles = [0, 37, 90, 180] as const;
const o = { objectId: "A", atomId: "o" };
const oKey = nativeElectronMarkAtomKey("A", "o");
const cKey = nativeElectronMarkAtomKey("A", "c");
type Point = { x: number; y: number };
type Operation = "click delete" | "eraser sweep" | "parts delete";
type StereoTags = { CIP_atoms?: [number, string][]; CIP_bonds?: [number, number, string][] };

const electronMarkCenter = (mark: ElectronMarkObject) => ({ x: mark.x + mark.width / 2, y: mark.y + mark.height / 2 });
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const closeMeasurement = (actual: number, expected: number) =>
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(0.000001);

let rdkit: Awaited<ReturnType<typeof ensureRdkit>>;
beforeAll(async () => {
  installNodeRdkitModuleLoader();
  rdkit = await ensureRdkit();
}, 60_000);
afterAll(() => {
  resetRdkitForTesting();
  resetIsoSpecForTesting();
});

function identity(molecule: MoleculeObject) {
  const molfile = moleculeToMolfileV3000(molecule, {
    fromDocFrame: true,
    kekuleBondOrders: nativeBondOrderResolution(molecule.atoms, molecule.bonds).kekuleOrders
  }).contents;
  const parsed = rdkit.get_mol(molfile)!;
  expect(parsed).toBeTruthy();
  try {
    const tags = (parsed as typeof parsed & { get_stereo_tags(): string }).get_stereo_tags();
    const composition = compositionFromRdkitJson(JSON.parse(parsed.get_json!()) as RdkitJson);
    return {
      smiles: parsed.get_smiles!(), formula: composition.formula, charge: composition.formalCharge,
      radicals: composition.radicalElectronCount, stereo: JSON.parse(tags) as StereoTags,
      atoms: composition.atomCount, bonds: composition.bondCount
    };
  } finally { parsed.delete(); }
}

function smilesIdentity(smiles: string) {
  const parsed = rdkit.get_mol(smiles)!;
  expect(parsed).toBeTruthy();
  try {
    const tags = (parsed as typeof parsed & { get_stereo_tags(): string }).get_stereo_tags();
    const composition = compositionFromRdkitJson(JSON.parse(parsed.get_json!()) as RdkitJson);
    return {
      smiles: parsed.get_smiles!(), formula: composition.formula, charge: composition.formalCharge,
      radicals: composition.radicalElectronCount, stereo: JSON.parse(tags) as StereoTags,
      atoms: composition.atomCount, bonds: composition.bondCount
    };
  } finally { parsed.delete(); }
}

function expectIdentity(molecule: MoleculeObject, smiles: string) {
  expect(identity(molecule)).toStrictEqual(smilesIdentity(smiles));
}

function moleculeRecords(molecule: MoleculeObject) {
  return {
    atoms: molecule.atoms.map(atom => ({
      id: atom.id, element: atom.element, isotope: atom.isotope,
      formalCharge: atom.formalCharge, markCharge: atom.markCharge, markRadicals: atom.markRadicals,
      baseCharge: atom.formalCharge - (atom.markCharge ?? 0)
    })),
    bonds: molecule.bonds.map(bond => ({
      id: bond.id, fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, order: bond.order, stereo: bond.stereo
    }))
  };
}

function expectMoleculePreserved(before: MoleculeObject, after: MoleculeObject, smiles: string) {
  expect(moleculeRecords(after)).toStrictEqual(moleculeRecords(before));
  expectIdentity(after, smiles);
}

function documentOf(objects: DocumentObject[], pageId = "p"): ChemDraftDocument {
  const document = createEmptyDocument({ pageId, now: new Date("2026-01-01T00:00:00.000Z") });
  document.pages[0]!.objects = objects;
  return document;
}

function objectOf<T extends DocumentObject>(document: ChemDraftDocument, id: string): T {
  return document.pages[0]!.objects.find(object => object.id === id) as T;
}

function nativeMolecule(id: string, atoms: MoleculeAtom[], bonds: MoleculeBond[], rotation = 0): MoleculeObject {
  const xs = atoms.map(atom => atom.x), ys = atoms.map(atom => atom.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return {
    id, type: "molecule", x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y,
    rotation, style: {}, atoms, bonds, structureFormat: "smiles",
    structure: nativeSingleBondGraphSmiles(atoms, bonds), chemistry: nativeSingleBondGraphMetadata(atoms, bonds),
    superatoms: [], rGroups: []
  };
}

function markAt(id: string, center: Point, fields: Partial<ElectronMarkObject> = {}): ElectronMarkObject {
  return {
    id, type: "electron-mark", x: center.x - 4, y: center.y - 4, width: 8, height: 8, rotation: 0,
    style: {}, markKind: "charge", charge: 1, anchor: { kind: "point", point: center }, ...fields
  };
}

function commit(before: ChemDraftDocument, next: ChemDraftDocument, policy: CommitChemistryPolicy) {
  const after = workflow.normalizeCommittedDocument(workflow.carryElectronMarksWithMovedAtoms(before, next, policy));
  const refusals = policyChemistryRefusals(policy, {
    before, next, after, normalize: workflow.committedNormalForm, markAtoms: workflow.committedElectronMarkAtoms
  });
  return { after, refusals };
}

function expectAssignments(actual: NativeElectronMarkAssignments, expected: NativeElectronMarkAssignments) {
  expect(actual.anchorByMarkId).toStrictEqual(expected.anchorByMarkId);
  expect(actual.assignedChargeByAtomKey).toStrictEqual(expected.assignedChargeByAtomKey);
  expect(actual.assignedRadicalsByAtomKey).toStrictEqual(expected.assignedRadicalsByAtomKey);
  for (const id of expected.anchorByMarkId.keys()) {
    expect(actual.anchorByMarkId.has(id), `${id}: map membership`).toBe(true);
    expect(actual.anchorByMarkId.get(id), `${id}: owner, including an explicit undefined`).toEqual(expected.anchorByMarkId.get(id));
  }
}

const turn = (point: Point, pivot: Point, angle: number): Point => {
  const radians = angle * Math.PI / 180;
  const x = point.x - pivot.x, y = point.y - pivot.y;
  return {
    x: pivot.x + x * Math.cos(radians) - y * Math.sin(radians),
    y: pivot.y + x * Math.sin(radians) + y * Math.cos(radians)
  };
};

function deletionFixture(angle: ElectronMarkAngle) {
  const nitrogen = { x: 200, y: 200 };
  const atom = (id: string, element: string, point: Point, charge = 0): MoleculeAtom => ({
    id, element, x: point.x, y: point.y, formalCharge: charge,
    ...(charge === 0 ? {} : { markCharge: charge })
  });
  const atoms = [
    atom("n", "N", nitrogen, 1),
    ...([90, 210, 330] as const).map((degrees, index) => atom(`c${index}`, "C", turn({
      x: nitrogen.x + 22 * Math.cos(degrees * Math.PI / 180),
      y: nitrogen.y + 22 * Math.sin(degrees * Math.PI / 180)
    }, nitrogen, angle)))
  ];
  const bonds: MoleculeBond[] = [0, 1, 2].map(index => ({
    id: `nc${index}`, fromAtomId: "n", toAtomId: `c${index}`, order: "single"
  }));
  const A = nativeMolecule("A", atoms, bonds);
  const B = nativeMolecule("B", [
    atom("b0", "C", { x: 600, y: 500 }), atom("b1", "C", { x: 622, y: 500 })
  ], [{ id: "bb", fromAtomId: "b0", toAtomId: "b1", order: "single" }]);
  const markCenter = turn({
    x: nitrogen.x + 8 * Math.cos(333 * Math.PI / 180),
    y: nitrogen.y + 8 * Math.sin(333 * Math.PI / 180)
  }, nitrogen, angle);
  const m = markAt("m", markCenter, {
    charge: 1, anchor: { kind: "atom", objectId: "A", atomId: "n" }, atomAssociation: "explicit"
  });
  return { before: documentOf([A, B, m]), markCenter };
}

function deleteNitrogen(before: ChemDraftDocument, operation: Operation): ChemDraftDocument {
  if (operation === "click delete") {
    const target: workflow.NativeMoleculeDeleteTarget = {
      kind: "atom", objectId: "A", atomId: "n", distanceToPointer: 0
    };
    return workflow.applyNativeMoleculeDeleteTarget(before, target);
  }
  const target = { kind: "parts", objectId: "A", atomIds: ["n"], bondIds: [] } as const;
  return operation === "eraser sweep"
    ? applyEraserSweep(before, { objectIds: [], moleculeParts: [target] })
    : workflow.applyNativeMoleculePartDeleteTarget(before, target);
}

function deletionOutcome(angle: ElectronMarkAngle, operation: Operation) {
  const { before, markCenter } = deletionFixture(angle);
  const next = deleteNitrogen(before, operation);
  const { after, refusals } = commit(before, next, CHEMISTRY_EDIT);
  return { before, next, after, refusals, markCenter };
}

function deletionObservation(result: ReturnType<typeof deletionOutcome>) {
  const A = objectOf<MoleculeObject>(result.after, "A");
  const BBefore = objectOf<MoleculeObject>(result.before, "B");
  const BAfter = objectOf<MoleculeObject>(result.after, "B");
  return {
    oldMarkIds: result.after.pages[0]!.objects.filter(object => object.type === "electron-mark" && object.id === "m").map(object => object.id),
    carbonAtoms: A.atoms.map(atom => ({
      id: atom.id, element: atom.element, isotope: atom.isotope,
      formalCharge: atom.formalCharge, baseCharge: atom.formalCharge - (atom.markCharge ?? 0),
      markCharge: atom.markCharge ?? 0, markRadicals: atom.markRadicals ?? 0
    })),
    bonds: A.bonds.map(bond => ({
      id: bond.id, fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, order: bond.order, stereo: bond.stereo
    })),
    fragmentIdentity: identity(A),
    ethaneUnchanged: JSON.stringify(storedMarkView(documentOf([BAfter]))) === JSON.stringify(storedMarkView(documentOf([BBefore])))
  };
}

function expectedDeletionObservation(smiles: string, captured: boolean): ReturnType<typeof deletionObservation> {
  return {
    oldMarkIds: captured ? ["m"] : [],
    carbonAtoms: [
      { id: "c0", element: "C", isotope: undefined, formalCharge: 0, baseCharge: 0, markCharge: 0, markRadicals: 0 },
      { id: "c1", element: "C", isotope: undefined, formalCharge: 0, baseCharge: 0, markCharge: 0, markRadicals: 0 },
      {
        id: "c2", element: "C", isotope: undefined, formalCharge: captured ? 1 : 0, baseCharge: 0,
        markCharge: captured ? 1 : 0, markRadicals: 0
      }
    ],
    bonds: [],
    fragmentIdentity: smilesIdentity(smiles),
    ethaneUnchanged: true
  };
}

interface DeletionCase {
  angle: ElectronMarkAngle;
  operation: Operation;
  result: ReturnType<typeof deletionOutcome>;
  observation?: ReturnType<typeof deletionObservation>;
}

describe("delete-leaves-charge-mark: command observation and stage 3 contract", () => {
  const deletionCases: DeletionCase[] = angles.flatMap(angle =>
    (["click delete", "eraser sweep", "parts delete"] as const).map(operation => ({
      angle, operation, result: deletionOutcome(angle, operation)
    }))
  );
  let neutralDeletion: ReturnType<typeof deletionObservation>;
  beforeAll(() => {
    for (const item of deletionCases) item.observation = deletionObservation(item.result);
    neutralDeletion = expectedDeletionObservation("C.C.C", false);
  });

  for (const item of deletionCases) {
    const { angle, operation, result } = item;
    it(`${operation} at ${angle}° removes N and all three bonds`, () => {
      const observation = item.observation!;
      const nextA = objectOf<MoleculeObject>(result.next, "A");
      expect(nextA.atoms.map(atom => atom.id)).toStrictEqual(["c0", "c1", "c2"]);
      expect(nextA.bonds).toStrictEqual([]);
      expect(nextA.atoms.some(atom => atom.id === "n")).toBe(false);
      expect(Math.hypot(result.markCenter.x - nextA.atoms[2]!.x, result.markCenter.y - nextA.atoms[2]!.y))
        .toBeCloseTo(14.017218, 5);
      for (const atom of nextA.atoms.slice(0, 2)) {
        expect(Math.hypot(result.markCenter.x - atom.x, result.markCenter.y - atom.y)).toBeGreaterThan(22 * 1.15);
      }
      expect(observation.bonds).toStrictEqual([]);
      expect(observation.ethaneUnchanged).toBe(true);
      expectMoleculePreserved(objectOf<MoleculeObject>(result.before, "B"), objectOf<MoleculeObject>(result.after, "B"), "CC");
      expect(result.refusals).toStrictEqual([]);
    });

    it(`delete-leaves-charge-mark | ${operation} | ${angle}° | removes N's mark, the fragment stays neutral`, () => {
      expect(item.observation!).toStrictEqual(neutralDeletion);
    });
  }

  function isolatedSodiumOutcome() {
    const A = nativeMolecule("A", [
      { id: "na", element: "Na", x: 200, y: 200, formalCharge: 1, markCharge: 1 }
    ], []);
    const B = nativeMolecule("B", [{ id: "c", element: "C", x: 400, y: 200, formalCharge: 0 }], []);
    const before = documentOf([A, B, markAt("m", { x: 208, y: 200 }, {
      anchor: { kind: "atom", objectId: "A", atomId: "na" }, atomAssociation: "explicit"
    })]);
    const target: workflow.NativeMoleculeDeleteTarget = {
      kind: "atom", objectId: "A", atomId: "na", distanceToPointer: 0
    };
    const next = workflow.applyNativeMoleculeDeleteTarget(before, target);
    return { before, next, ...commit(before, next, CHEMISTRY_EDIT) };
  }

  const isolatedNa = isolatedSodiumOutcome();
  const isolatedNaAssignments = workflow.committedElectronMarkAssignments(isolatedNa.after.pages[0]!);
  const isolatedNaObservation = {
    moleculeRemoved: !isolatedNa.next.pages[0]!.objects.some(object => object.id === "A"),
    markSurvives: isolatedNa.after.pages[0]!.objects.some(object => object.type === "electron-mark" && object.id === "m"),
    markOwnerPresent: isolatedNaAssignments.anchorByMarkId.has("m"),
    markOwner: isolatedNaAssignments.anchorByMarkId.get("m")
  };

  it("isolated Na deletion removes its molecule", () => {
    expect(isolatedNaObservation.moleculeRemoved).toBe(true);
    expectMoleculePreserved(objectOf<MoleculeObject>(isolatedNa.before, "B"), objectOf<MoleculeObject>(isolatedNa.after, "B"), "C");
    expect(isolatedNa.refusals).toStrictEqual([]);
  });

  it("delete-leaves-charge-mark | isolated Na click delete | removes Na's mark", () => {
    expect(isolatedNaObservation.markSurvives).toBe(false);
    expect(isolatedNaObservation.markOwnerPresent).toBe(false);
  });
});

function addDistantText(before: ChemDraftDocument) {
  const text = { ...createNativeTextObject(before, { x: 60, y: 60 }, "unrelated"), id: "contract-text" };
  return applyPatch(before, { op: "addObject", pageId: before.pages[0]!.id, object: text }, { now: phase4Timestamp });
}

function literalTotals(page: DocumentPage, objectId: string, atomId: string) {
  return page.objects.filter((object): object is ElectronMarkObject => object.type === "electron-mark")
    .filter(mark => mark.anchor.kind === "atom" && mark.anchor.objectId === objectId && mark.anchor.atomId === atomId)
    .reduce((sum, mark) => ({
      charge: sum.charge + (mark.markKind === "charge" ? mark.charge ?? 0 : 0),
      radicals: sum.radicals + (mark.markKind === "radical-dot" || mark.radical === true ? 1 : 0)
    }), { charge: 0, radicals: 0 });
}

function ownershipObservation(after: ChemDraftDocument) {
  const page = after.pages[0]!;
  const mark = page.objects.find((object): object is ElectronMarkObject => object.type === "electron-mark" && object.id === "m")!;
  const atom = objectOf<MoleculeObject>(after, "A").atoms.find(candidate => candidate.id === "o")!;
  const literal = literalTotals(page, "A", "o");
  return {
    anchorKind: mark.anchor.kind,
    anchorObjectId: mark.anchor.kind === "atom" ? mark.anchor.objectId : undefined,
    anchorAtomId: mark.anchor.kind === "atom" ? mark.anchor.atomId : undefined,
    atomAssociation: mark.atomAssociation,
    storedCharge: atom.markCharge ?? 0,
    storedRadicals: atom.markRadicals ?? 0,
    literalCharge: literal.charge,
    literalRadicals: literal.radicals
  };
}

function stage4Outcome(item: LegacyOwnerCase) {
  const before = admitParsedDocument(documentOf([...item.page.objects]));
  const next = addDistantText(before);
  return { before, next, ...commit(before, next, PRESERVE_CHEMISTRY) };
}

function stage4Observation(result: ReturnType<typeof stage4Outcome>) {
  return {
    textInstalled: result.after.pages[0]!.objects.some(object => object.type === "text" && object.id === "contract-text"),
    ownership: ownershipObservation(result.after)
  };
}

const expectedOwnershipObservation = () => ({
  anchorKind: "atom", anchorObjectId: "A", anchorAtomId: "o", atomAssociation: "explicit",
  storedCharge: -1, storedRadicals: 0, literalCharge: -1, literalRadicals: 0
});

describe("marks-one-ownership-rule: stage 4 literal-link contract", () => {
  const stage4Cases = angles.flatMap(angle => legacyOwnerCases(angle)
    .filter(candidate => /^(bond|object)-far-proven$/.test(candidate.id))
    .map(item => {
      const result = stage4Outcome(item);
      return { angle, item, result, observation: stage4Observation(result) };
    }));

  for (const { angle, item, result, observation } of stage4Cases) {
    it(`${item.id} at ${angle}° installs distant text without changing molecule chemistry`, () => {
      expect(observation.textInstalled).toBe(true);
      expectMoleculePreserved(objectOf<MoleculeObject>(result.before, "A"), objectOf<MoleculeObject>(result.after, "A"), "C[O-]");
      expectMoleculePreserved(objectOf<MoleculeObject>(result.before, "B"), objectOf<MoleculeObject>(result.after, "B"), "CC");
      expect(result.refusals).toStrictEqual([]);
    });

    // The stage 4 flip removes this temporary defect pin.
    it(`marks-one-ownership-rule | distant text insertion | ${item.id} | ${angle}° | stage 4 defect, pinned`, () => {
      expect(observation.ownership.anchorKind).toBe(item.id.startsWith("bond") ? "bond" : "object");
    });

    it.fails(`marks-one-ownership-rule | distant text insertion | flip stage 4 | ${item.id} | ${angle}°`, () => {
      expect(observation.ownership).toStrictEqual(expectedOwnershipObservation());
    });
  }

  for (const angle of angles) {
    it(`current-format explicit atom controls remain literal at ${angle}°`, () => {
      for (const kind of ["bond", "object"] as const) {
        const item = legacyOwnerCases(angle).find(candidate => candidate.id === `${kind}-far-proven`)!;
        const objects: DocumentObject[] = [...item.page.objects];
        const index = objects.findIndex(object => object.id === "m");
        const existing = objects[index];
        if (existing?.type !== "electron-mark") throw new TypeError("The explicit control requires mark m");
        const changedMark: ElectronMarkObject = {
          ...existing, anchor: { kind: "atom", objectId: "A", atomId: "o" }, atomAssociation: "explicit"
        };
        objects[index] = changedMark;
        const before = admitParsedDocument(documentOf(objects));
        const next = addDistantText(before);
        const result = commit(before, next, PRESERVE_CHEMISTRY);
        expect(ownershipObservation(result.after)).toStrictEqual(expectedOwnershipObservation());
        expectMoleculePreserved(objectOf<MoleculeObject>(before, "A"), objectOf<MoleculeObject>(result.after, "A"), "C[O-]");
        expectMoleculePreserved(objectOf<MoleculeObject>(before, "B"), objectOf<MoleculeObject>(result.after, "B"), "CC");
        expect(result.refusals).toStrictEqual([]);
      }
    });
  }
});

const measurements: Record<string, { raw: number; drawn: number[] }> = {
  far: { raw: Math.sqrt(29), drawn: [5.385165, 30.762163, 61.554854, 82.152298] },
  near: { raw: Math.sqrt(5), drawn: [2.236068, 23.853781, 54.451814, 78.006410] },
  long: { raw: Math.sqrt(450), drawn: [21.213203, 11.425890, 35.355339, 66.708320] },
  "moved-before": { raw: 26.019224, drawn: [NaN, 42.288884, 77.698134, NaN] },
  "moved-after": { raw: 24.020824, drawn: [NaN, 40.695594, 76.006579, NaN] }
};

function expectActualCaseMeasurement(item: LegacyOwnerCase, angle: ElectronMarkAngle) {
  const entry = Object.entries(measurements).find(([name]) => item.id.includes(name));
  if (!entry) throw new Error(`No distance row for ${item.id}`);
  const A = item.page.objects.find((object): object is MoleculeObject => object.type === "molecule" && object.id === "A");
  const m = item.page.objects.find((object): object is ElectronMarkObject => object.type === "electron-mark" && object.id === "m");
  const oxygen = A?.atoms.find(atom => atom.id === "o");
  if (!A || !m || !oxygen) throw new Error(`Incomplete measurement page for ${item.id}`);
  closeMeasurement(distance(electronMarkCenter(m), oxygen), entry[1].raw);
  const expected = entry[1].drawn[angles.indexOf(angle)]!;
  if (!Number.isNaN(expected)) {
    closeMeasurement(distance(electronMarkCenter(m), transformPointForObject(A, oxygen)), expected);
  }
}

function positiveRadicalIonPage(item: LegacyOwnerCase, charge: number, radicals: number): DocumentPage {
  const objects: DocumentObject[] = item.page.objects.map(object => {
    if (object.id === "m") {
      if (object.type !== "electron-mark") throw new TypeError("The proof-budget row requires mark m");
      const changedMark: ElectronMarkObject = { ...object, charge: 1, radical: true };
      return changedMark;
    }
    if (object.id !== "A") return object;
    if (object.type !== "molecule") throw new TypeError("The proof-budget row requires molecule A");
    const changedMolecule: MoleculeObject = {
      ...object,
      atoms: object.atoms.map(atom => atom.id === "o" ? {
        ...atom, formalCharge: charge,
        ...(charge === 0 ? { markCharge: undefined } : { markCharge: charge }),
        ...(radicals === 0 ? { markRadicals: undefined } : { markRadicals: radicals })
      } : atom)
    };
    return changedMolecule;
  });
  return { ...item.page, objects };
}

function lonePairPage(item: LegacyOwnerCase): DocumentPage {
  const original = item.page.objects.find(object => object.id === "m");
  if (original?.type !== "electron-mark") throw new TypeError("The lone-pair row requires mark m");
  const pair: ElectronMarkObject = { ...original, markKind: "lone-pair", charge: undefined };
  const objects: DocumentObject[] = item.page.objects.map(object => object.id === "m" ? pair : object);
  return { ...item.page, objects };
}

describe("committed four-angle truth table", () => {
  for (const angle of angles) {
    describe(`${angle}°`, () => {
      for (const item of legacyOwnerCases(angle)) {
        it(`${item.id}: committed map and both totals`, () => {
          const before = structuredClone(item.page);
          expectActualCaseMeasurement(item, angle);
          expectAssignments(workflow.committedElectronMarkAssignments(item.page), item.expectedCommitted);
          expect(item.page).toEqual(before);
          expect(workflow.committedElectronMarkAssignments(item.page).assignedChargeByAtomKey.has(cKey)).toBe(false);
          expect(workflow.committedElectronMarkAssignments(item.page).assignedRadicalsByAtomKey.has(cKey)).toBe(false);
        });
      }
    });
  }

  it("per-call suppression records undefined and no totals, then the unsuppressed committed owner returns", () => {
    const item = legacyOwnerCases(37).find(candidate => candidate.id === "bond-far-proven")!;
    const suppressed = workflow.committedElectronMarkAssignments(item.page, { floatingElectronMarkIds: new Set(["m"]) });
    expect(suppressed.anchorByMarkId.has("m")).toBe(true);
    expect(suppressed.anchorByMarkId).toStrictEqual(new Map([["m", undefined]]));
    expect(suppressed.assignedChargeByAtomKey.size).toBe(0);
    expect(suppressed.assignedRadicalsByAtomKey.size).toBe(0);
    expectAssignments(workflow.committedElectronMarkAssignments(item.page), item.expectedCommitted);
  });

  it("two turned legacy charges with one stored share admit only the first in page order", () => {
    const item = legacyOwnerCases(37).find(candidate => candidate.id === "bond-far-proven")!;
    const second = { ...objectOf<ElectronMarkObject>(documentOf([...item.page.objects]), "m"), id: "m2" };
    const page = { ...item.page, objects: [...item.page.objects, second] };
    const result = workflow.committedElectronMarkAssignments(page);
    expect(result.anchorByMarkId).toStrictEqual(new Map([["m", o], ["m2", undefined]]));
    expect(result.assignedChargeByAtomKey).toStrictEqual(new Map([[oKey, -1]]));
    expect(result.assignedRadicalsByAtomKey).toStrictEqual(new Map([[oKey, 0]]));
  });

  it("a separate explicit charge consumes the stored share before the legacy mark", () => {
    const item = legacyOwnerCases(37).find(candidate => candidate.id === "bond-far-proven")!;
    const explicit = markAt("explicit", { x: 230, y: 201 }, {
      charge: -1, anchor: { kind: "atom", objectId: "A", atomId: "o" }, atomAssociation: "explicit"
    });
    const page = { ...item.page, objects: [...item.page.objects, explicit] };
    const result = workflow.committedElectronMarkAssignments(page);
    expect(result.anchorByMarkId.has("explicit")).toBe(true);
    expect(result.anchorByMarkId.get("explicit")).toEqual(o);
    expect(result.anchorByMarkId.has("m")).toBe(true);
    expect(result.anchorByMarkId.get("m")).toBeUndefined();
    expect(result.anchorByMarkId).toStrictEqual(new Map([["m", undefined], ["explicit", o]]));
    expect(result.assignedChargeByAtomKey).toStrictEqual(new Map([[oKey, -1]]));
    expect(result.assignedRadicalsByAtomKey).toStrictEqual(new Map([[oKey, 0]]));
  });

  it.each([
    { charge: 1, radicals: 1, proven: true },
    { charge: 2, radicals: 2, proven: true },
    { charge: 1, radicals: 0, proven: false },
    { charge: 0, radicals: 1, proven: false },
    { charge: -1, radicals: 1, proven: false }
  ])("positive radical ion requires both remainders: stored $charge/$radicals", ({ charge, radicals, proven }) => {
    const item = legacyOwnerCases(37).find(candidate => candidate.id === "bond-far-unproven")!;
    const result = workflow.committedElectronMarkAssignments(positiveRadicalIonPage(item, charge, radicals));
    expect(result.anchorByMarkId).toStrictEqual(new Map([["m", proven ? o : undefined]]));
    expect(result.assignedChargeByAtomKey).toStrictEqual(new Map([[oKey, proven ? 1 : 0]]));
    expect(result.assignedRadicalsByAtomKey).toStrictEqual(new Map([[oKey, proven ? 1 : 0]]));
  });

  it("an unproven positive radical ion inside the drawn radius uses the drawn fallback at 37°", () => {
    const item = legacyOwnerCases(37).find(candidate => candidate.id === "bond-near-unproven")!;
    const result = workflow.committedElectronMarkAssignments(positiveRadicalIonPage(item, 1, 0));
    // "Apply the drawn-radius fallback in the unproven cases" gives A/o inside the radius even without both proof remainders.
    expect(result.anchorByMarkId).toStrictEqual(new Map([["m", o]]));
    expect(result.assignedChargeByAtomKey).toStrictEqual(new Map([[oKey, 1]]));
    expect(result.assignedRadicalsByAtomKey).toStrictEqual(new Map([[oKey, 1]]));
  });

  it("a lone pair needs no stored proof when it can reach the drawn atom", () => {
    const item = legacyOwnerCases(37).find(candidate => candidate.id === "bond-near-unproven")!;
    const result = workflow.committedElectronMarkAssignments(lonePairPage(item));
    expect(result.anchorByMarkId).toStrictEqual(new Map([["m", o]]));
    expect(result.assignedChargeByAtomKey).toStrictEqual(new Map([[oKey, 0]]));
    expect(result.assignedRadicalsByAtomKey).toStrictEqual(new Map([[oKey, 0]]));
  });

  it("a lone pair outside the drawn radius gets no proof from zero stored fields", () => {
    const item = legacyOwnerCases(180).find(candidate => candidate.id === "bond-far-unproven")!;
    const result = workflow.committedElectronMarkAssignments(lonePairPage(item));
    // "A lone pair gets no proof from zero fields but can still reach the drawn atom" leaves this out-of-radius pair unowned.
    expect(result.anchorByMarkId).toStrictEqual(new Map([["m", undefined]]));
    expect(result.assignedChargeByAtomKey).toStrictEqual(new Map([[oKey, 0]]));
    expect(result.assignedRadicalsByAtomKey).toStrictEqual(new Map([[oKey, 0]]));
    expect(result.assignedChargeByAtomKey.has(cKey)).toBe(false);
    expect(result.assignedRadicalsByAtomKey.has(cKey)).toBe(false);
  });

  it("a veto at 180° does not start a second search at the drawn carbon", () => {
    const item = legacyOwnerCases(180).find(candidate => candidate.id === "bond-far-unproven")!;
    const result = workflow.committedElectronMarkAssignments(item.page);
    expect(result.anchorByMarkId.has("m")).toBe(true);
    expect(result.anchorByMarkId.get("m")).toBeUndefined();
    expect(result.anchorByMarkId).toStrictEqual(new Map([["m", undefined]]));
    expect(result.assignedChargeByAtomKey).toStrictEqual(new Map([[oKey, 0]]));
    expect(result.assignedRadicalsByAtomKey).toStrictEqual(new Map([[oKey, 0]]));
    expect(result.assignedChargeByAtomKey.has(cKey)).toBe(false);
    expect(result.assignedRadicalsByAtomKey.has(cKey)).toBe(false);
  });
});

function cachePage(angle: ElectronMarkAngle, pageId: string, options: { pointM?: boolean; zeroProof?: boolean } = {}): DocumentPage {
  const stored = options.pointM || options.zeroProof ? 0 : -1;
  const A = nativeMolecule("A", [
    { id: "c", element: "C", x: 160, y: 200, formalCharge: 0 },
    { id: "o", element: "O", x: 240, y: 200, formalCharge: stored, ...(stored === 0 ? {} : { markCharge: stored }) }
  ], [{ id: "co", fromAtomId: "c", toAtomId: "o", order: "single" }], angle);
  A.style = { bondLengthPx: 22 };
  const B = nativeMolecule("B", [
    { id: "b0", element: "C", x: 600, y: 500, formalCharge: 0 },
    { id: "b1", element: "C", x: 622, y: 500, formalCharge: 0 }
  ], [{ id: "bb", fromAtomId: "b0", toAtomId: "b1", order: "single" }]);
  const m = options.pointM
    ? markAt("m", { x: 540, y: 430 }, {
      charge: -1, anchor: { kind: "point", point: { x: 540, y: 430 } }, atomAssociation: "explicit" })
    : markAt("m", { x: 242, y: 195 }, { charge: -1, anchor: { kind: "bond", objectId: "A", bondId: "co" } });
  const lp = markAt("lp", { x: 230, y: 201 }, {
    markKind: "lone-pair", charge: undefined, anchor: { kind: "atom", objectId: "A", atomId: "o" }
  });
  const free = markAt("free", { x: 540, y: 430 }, {
    charge: 1, anchor: { kind: "point", point: { x: 540, y: 430 } }, atomAssociation: "explicit"
  });
  return { ...documentOf([A, B, m, lp, free], pageId).pages[0]! };
}

describe("page-identity cache control", () => {
  for (const angle of angles) {
    it(`A/B/A reused ids cannot leak an owner at ${angle}°`, () => {
      const A = cachePage(angle, "page-A"), B = cachePage(angle, "page-B", { pointM: true });
      const copies = structuredClone([A, B]);
      const owner = (page: DocumentPage) => workflow.committedElectronMarkAssignments(page).anchorByMarkId.get("m");
      const ownerPresent = (page: DocumentPage) => workflow.committedElectronMarkAssignments(page).anchorByMarkId.has("m");
      const rawOwner = (page: DocumentPage) => nativeElectronMarkAssignments(page).anchorByMarkId.get("m");
      const rawOwnerPresent = (page: DocumentPage) => nativeElectronMarkAssignments(page).anchorByMarkId.has("m");
      expect([rawOwner(A), rawOwner(B), rawOwner(A)]).toEqual([o, undefined, o]);
      expect([rawOwnerPresent(A), rawOwnerPresent(B), rawOwnerPresent(A)]).toStrictEqual([true, true, true]);
      expect([owner(A), owner(B), owner(A)]).toEqual([o, undefined, o]);
      expect([ownerPresent(A), ownerPresent(B), ownerPresent(A)]).toStrictEqual([true, true, true]);
      const cachedAtoms = [A, B, A].map(page => workflow.committedElectronMarkAtoms(page,
        page.objects.find((object): object is ElectronMarkObject => object.type === "electron-mark" && object.id === "m")!));
      expect(cachedAtoms).toEqual([[o], [], [o]]);
      expect([A, B]).toEqual(copies);

      const zero = cachePage(angle, "zero-proof-A", { zeroProof: true });
      const zeroCopy = structuredClone(zero);
      expect(rawOwnerPresent(zero)).toBe(true);
      expect(rawOwner(zero)).toEqual(o);
      expect(ownerPresent(zero)).toBe(true);
      expect(owner(zero)).toEqual(angle === 0 ? o : undefined);
      expect(zero).toEqual(zeroCopy);
    });
  }
});

function expectLiteralAccounting(document: ChemDraftDocument) {
  for (const page of document.pages) {
    for (const mark of page.objects.filter((object): object is ElectronMarkObject => object.type === "electron-mark")) {
      if (mark.anchor.kind !== "atom") continue;
      const host = page.objects.find((object): object is MoleculeObject => object.type === "molecule" && object.id === mark.anchor.objectId);
      expect(host?.atoms.some(atom => atom.id === mark.anchor.atomId), `${mark.id} references a live atom`).toBe(true);
    }
    for (const molecule of page.objects.filter((object): object is MoleculeObject => object.type === "molecule")) {
      for (const atom of molecule.atoms) {
        const totals = literalTotals(page, molecule.id, atom.id);
        expect(atom.markCharge ?? 0, `${molecule.id}/${atom.id} charge`).toBe(totals.charge);
        expect(atom.markRadicals ?? 0, `${molecule.id}/${atom.id} radicals`).toBe(totals.radicals);
        expect(atom.formalCharge - (atom.markCharge ?? 0), `${molecule.id}/${atom.id} base charge`).toBe(0);
      }
      for (const bond of molecule.bonds) {
        expect(molecule.atoms.some(atom => atom.id === bond.fromAtomId)).toBe(true);
        expect(molecule.atoms.some(atom => atom.id === bond.toAtomId)).toBe(true);
      }
    }
  }
}

function descendants(node: CdxElement): CdxElement[] {
  return [node, ...node.kids.flatMap(descendants)];
}

function expectVisibleLonePair(payload: string) {
  const root: CdxElement = cdxElementFromOrderedTree(new XMLParser({
    preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: "", trimValues: false
  }).parse(payload));
  const graphics = descendants(root).filter(node => node.name === "graphic" && node.attrs.SymbolType === "LonePair");
  expect(graphics).toHaveLength(1);
  const represents = graphics[0]!.kids.filter(node => node.name === "represent");
  expect(represents).toHaveLength(1);
  const represent = represents[0]!.attrs;
  expect(represent.attribute).toBe("Radical");
  expect(represent.object).toBeDefined();
  const node = descendants(root).find(candidate => candidate.name === "n" && candidate.attrs.id === represent.object);
  expect(node).toBeDefined();
  expect(node!.attrs.Element).toBe("8");
}

function objectInventory(document: ChemDraftDocument) {
  return document.pages[0]!.objects.map(object => ({ id: object.id, type: object.type }));
}

function texts(document: ChemDraftDocument) {
  return document.pages[0]!.objects.filter((object): object is TextObject => object.type === "text")
    .map(object => ({ id: object.id, text: object.text, x: object.x, y: object.y }));
}

function storedMarkRecord(document: ChemDraftDocument, id: string): Record<string, unknown> {
  const record = storedMarkView(document)[0]!.objects.find(object => "id" in object && object.id === id);
  if (!record || record.kind !== "mark") throw new TypeError(`Missing stored mark ${id}`);
  return record;
}

function withoutStoredAnchor(record: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(record).filter(([key]) => key !== "anchor"));
}

function withoutStoredLonePair(view: ReturnType<typeof storedMarkView>) {
  return view.map(page => ({
    ...page,
    objects: page.objects.filter(object => !(object.kind === "mark" && "id" in object && object.id === "lp"))
  }));
}

function storedMarkAnchor(document: ChemDraftDocument, id: string): { kind: unknown; objectId: unknown; atomId: unknown } {
  const anchor: unknown = storedMarkRecord(document, id).anchor;
  if (typeof anchor !== "object" || anchor === null || !("kind" in anchor)) throw new TypeError(`Missing anchor for ${id}`);
  return { kind: anchor.kind, objectId: "objectId" in anchor ? anchor.objectId : undefined,
    atomId: "atomId" in anchor ? anchor.atomId : undefined };
}

function roundTripOutcome(angle: ElectronMarkAngle) {
  const before = admitParsedDocument(electronMarkDrawing(angle));
  const payload = workflow.createNativeSavePayload(before);
  const opened = workflow.normalizeCommittedDocument(admitParsedDocument(workflow.openNativeDocument(payload.contents).document!), {
    preserveElectronMarks: true
  });
  const next = addDistantText(opened);
  const result = commit(opened, next, PRESERVE_CHEMISTRY);
  return {
    angle, before, payload, opened, result,
    beforeView: storedMarkView(before), openedView: storedMarkView(opened), editedView: storedMarkView(result.after)
  };
}

describe("explicit native save/open/edit and independent chemistry read-back", () => {
  const roundTrips = angles.map(roundTripOutcome);

  for (const observation of roundTrips) {
    const { angle, before, payload, opened, result, beforeView, openedView, editedView } = observation;
    it(`native save, preserving open and a distant text commit keep original data at ${angle}°`, () => {
      expectVisibleLonePair(payload.contents);
      expect(openedView).toStrictEqual(beforeView);
      expectLiteralAccounting(opened);
      expect(result.refusals).toStrictEqual([]);
      expectLiteralAccounting(result.after);
      expect(objectInventory(result.after)).toStrictEqual([
        ...objectInventory(opened), { id: "contract-text", type: "text" }
      ]);
      expect(texts(result.after)).toStrictEqual([
        ...texts(opened), { id: "contract-text", text: "unrelated", x: 60, y: 60 }
      ]);
      expectMoleculePreserved(objectOf<MoleculeObject>(before, "A"), objectOf<MoleculeObject>(opened, "A"), "C[O-]");
      expectMoleculePreserved(objectOf<MoleculeObject>(before, "B"), objectOf<MoleculeObject>(opened, "B"), "CC");
      expectMoleculePreserved(objectOf<MoleculeObject>(opened, "A"), objectOf<MoleculeObject>(result.after, "A"), "C[O-]");
      expectMoleculePreserved(objectOf<MoleculeObject>(opened, "B"), objectOf<MoleculeObject>(result.after, "B"), "CC");
      expect(withoutStoredLonePair(editedView)).toStrictEqual(withoutStoredLonePair(openedView));
      expect(withoutStoredAnchor(storedMarkRecord(result.after, "lp")))
        .toStrictEqual(withoutStoredAnchor(storedMarkRecord(opened, "lp")));
      expect(storedMarkAnchor(result.after, "lp").kind).toStrictEqual(storedMarkAnchor(opened, "lp").kind);
      expect(storedMarkAnchor(result.after, "lp").objectId).toStrictEqual(storedMarkAnchor(opened, "lp").objectId);
      if (angle === 0 || angle === 37) expect(editedView).toStrictEqual(openedView);
    });
  }

  // Used to pin ledger entry lone-pair-link-moves-on-rotated-molecule (at 90° and 180° this commit moved the lone pair's
  // stored atom link from O to C). The stored link wins: the commit keeps lp on O.
  for (const observation of roundTrips.filter(candidate => candidate.angle === 90 || candidate.angle === 180)) {
    const editedAtomId: unknown = storedMarkAnchor(observation.result.after, "lp").atomId;
    const openedAtomId: unknown = storedMarkAnchor(observation.opened, "lp").atomId;
    it(`lone-pair-link-moves-on-rotated-molecule (fixed) | distant text commit keeps the lone pair on O | ${observation.angle}°`, () => {
      expect(openedAtomId).toStrictEqual("o");
      expect(editedAtomId).toStrictEqual(openedAtomId);
    });
  }

  it.each([
    { name: "isolated methyl radical", document: isolatedMethylRadicalDrawing, smiles: "[CH3]", radical: true, stereo: false },
    { name: "Boc-glycine terminal-carbon negative radical ion", document: bocGlycineTerminalCarbonRadicalIonDrawing,
      smiles: "[CH-]C(C)(C)OC(=O)NCC(=O)O", radical: true, stereo: false },
    { name: "defined alanine stereocenter", document: stereocenterDrawing, smiles: "N[C@@H](C)C(=O)O", radical: false, stereo: true }
  ])("regenerates $name molfile and reads identity independently", ({ document, smiles, radical, stereo }) => {
    const source = admitParsedDocument(document());
    const normalized = workflow.normalizeCommittedDocument(source);
    const sourceMolecule = source.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
    const molecule = normalized.pages[0]!.objects.find((object): object is MoleculeObject => object.type === "molecule")!;
    expect(moleculeRecords(molecule)).toStrictEqual(moleculeRecords(sourceMolecule));
    const actual = identity(molecule);
    const expected = smilesIdentity(smiles);
    expect(actual).toStrictEqual(expected);
    if (radical) {
      expect(molecule.atoms.some(atom => (atom.markRadicals ?? 0) > 0)).toBe(true);
      expect(actual.radicals).toBeGreaterThan(0);
    }
    if (stereo) {
      const alphaIndex = molecule.atoms.findIndex(atom => atom.id === "alpha");
      expect(actual.stereo.CIP_atoms).toHaveLength(1);
      expect(actual.stereo.CIP_atoms?.[0]).toStrictEqual([alphaIndex, "(S)"]);
      expect(actual.stereo.CIP_atoms).toStrictEqual(expected.stereo.CIP_atoms);
    }
  });
});
