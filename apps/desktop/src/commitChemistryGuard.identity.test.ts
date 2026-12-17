import { beforeAll, describe, expect, it } from "vitest";
import { applyPatch, createEmptyDocument, moleculeToMolfileV3000, type ChemDraftDocument, type MoleculeAtom, type MoleculeBond,
  type MoleculeObject } from "@chemdraft/chem-core";
import { nativeAtomLabelContext, phase4Timestamp } from "@chemdraft/document-workflow-core";
import { nativeAtomLabelReading } from "@chemdraft/layout-engine";
import {
  CHEMISTRY_EDIT, PRESERVE_CHEMISTRY, chemistryEditOf, commitChemistryRefusals, loadCommitStereoEngine, policyChemistryRefusals,
  preserveChemistry, structureEditorChemistry, type CommitChemistryPolicy, type CommitStereoEngine, type CommitStereoEngineOption
} from "./commitChemistryGuard";
import { moleculeGroupChanges } from "./commitChemistryGroups";
import * as workflow from "./documentWorkflow";

// Lane G (1.2.5), G-02: a preserving commit compared neither a dative bond's direction (H3), an
// atom's scheme abbreviation (M1), nor a molecule's superatom and R-group records (M2), so a move
// could reverse a donor and acceptor, turn sodium hydroxide into a bare formula, or lose an imported
// abbreviation's expansion or an R-group's attachment silently. Each case proves the change is
// chemistry with the app's own readers: the V3000 writer (type-9 bonds are donor first) and the
// label grammar. Positions (anchor points) and file notes (warnings) are never compared.

const OTHER = "other_mol";

/** A molecule at its first atom, sized to its atoms' box. */
function molecule(id: string, atoms: MoleculeAtom[], bonds: MoleculeBond[],
  groups: Partial<Pick<MoleculeObject, "superatoms" | "rGroups">> = {}): MoleculeObject {
  const xs = atoms.map((atom) => atom.x);
  const ys = atoms.map((atom) => atom.y);
  return { id, type: "molecule", x: atoms[0].x, y: atoms[0].y, width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys), rotation: 0, style: {}, atoms, bonds, structureFormat: "smiles", structure: "",
    superatoms: [], rGroups: [], ...groups } as MoleculeObject;
}

/** An ethane far from the molecule under test: the bystander every scoped policy must still guard. */
const otherMolecule = () => molecule(OTHER,
  [{ id: "o1", element: "C", x: 100, y: 500, formalCharge: 0 }, { id: "o2", element: "C", x: 122, y: 500, formalCharge: 0 }],
  [{ id: "ob", fromAtomId: "o1", toAtomId: "o2", order: "single" }]);

function fixture(object: MoleculeObject): ChemDraftDocument {
  const empty = createEmptyDocument();
  const withMolecule = applyPatch(empty, { op: "addObject", pageId: empty.pages[0].id, object }, { now: phase4Timestamp });
  return applyPatch(withMolecule, { op: "addObject", pageId: empty.pages[0].id, object: otherMolecule() }, { now: phase4Timestamp });
}

const moleculeById = (document: ChemDraftDocument, id: string) =>
  document.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule" && object.id === id)!;

function update(document: ChemDraftDocument, id: string, changes: Partial<MoleculeObject>): ChemDraftDocument {
  return applyPatch(document, { op: "updateObject", objectId: id, changes }, { now: phase4Timestamp });
}

let engine: CommitStereoEngine;
beforeAll(async () => {
  engine = (await loadCommitStereoEngine())!;
  expect(engine).toBeDefined();
});

const identity = (document: ChemDraftDocument) => document;

/** The commit funnel's check under `policy`, with commit normalization (as MainWindow runs it). */
function funnel(before: ChemDraftDocument, next: ChemDraftDocument, policy: CommitChemistryPolicy = PRESERVE_CHEMISTRY,
  stereoEngine: CommitStereoEngineOption = engine): string[] {
  return policyChemistryRefusals(policy, {
    before, next, after: workflow.committedNormalForm(next), normalize: workflow.committedNormalForm,
    markAtoms: workflow.committedElectronMarkAtoms, stereoEngine
  });
}

/** The same check without normalization: exactly the edit, nothing settled around it. */
const exact = (before: ChemDraftDocument, after: ChemDraftDocument, stereoEngine: CommitStereoEngineOption = engine) =>
  commitChemistryRefusals({ before, next: after, after, normalize: identity, markAtoms: workflow.committedElectronMarkAtoms,
    operation: "move", stereoEngine });

const refusal = (id: string, detail: string) => `Cannot move without changing the chemistry of molecule "${id}": ${detail}.`;

// --- H3: a dative bond's direction -------------------------------------------------------------

const DATIVE = "dative_mol";

/** H3N→BH3: a dashed single bond from the donor N to the acceptor B. */
function dativeMolecule(order: MoleculeBond["order"] = "single", dashed = true): MoleculeObject {
  return molecule(DATIVE,
    [{ id: "n", element: "N", x: 100, y: 100, formalCharge: 0 }, { id: "b", element: "B", x: 122, y: 100, formalCharge: 0 }],
    [{ id: "d1", fromAtomId: "n", toAtomId: "b", order, ...(dashed ? { display: { bondStyle: "dashed" as const } } : {}) }]);
}

const reverseBond = (document: ChemDraftDocument) => update(document, DATIVE,
  { bonds: moleculeById(document, DATIVE).bonds.map((bond) => ({ ...bond, fromAtomId: bond.toAtomId, toAtomId: bond.fromAtomId })) });

/** The stored dative-test bond `d1`: its id, both endpoints, order and display style. */
const bondShape = (document: ChemDraftDocument) => {
  const bond = moleculeById(document, DATIVE).bonds[0];
  return { id: bond.id, fromAtomId: bond.fromAtomId, toAtomId: bond.toAtomId, order: bond.order, bondStyle: bond.display?.bondStyle };
};

const v3000 = (document: ChemDraftDocument) =>
  moleculeToMolfileV3000(moleculeById(document, DATIVE), { kekuleBondOrders: new Map() }).contents;

const REVERSED = refusal(DATIVE, `its dative bond "d1" would point from atom "b" to atom "n" instead of from atom "n" to atom "b"`);

// --- M1: a scheme abbreviation -----------------------------------------------------------------

const SCHEME = "scheme_mol";

/** The reagent NaOH as a reaction scheme writes it: one atom, read as a group only with the field. */
function schemeMolecule(abbreviated: boolean): MoleculeObject {
  return molecule(SCHEME, [{ id: "s", element: "NaOH", ...(abbreviated ? { schemeAbbreviation: "NaOH" as const } : {}),
    labelVisible: true, x: 100, y: 100, formalCharge: 0 }], []);
}

const withoutAbbreviation = (atom: MoleculeAtom): MoleculeAtom => {
  const { schemeAbbreviation: _dropped, ...rest } = atom;
  return rest;
};

const setAbbreviation = (document: ChemDraftDocument, abbreviated: boolean) => update(document, SCHEME, {
  atoms: moleculeById(document, SCHEME).atoms.map((atom) => abbreviated ? { ...atom, schemeAbbreviation: "NaOH" as const }
    : withoutAbbreviation(atom))
});

const labelReading = (document: ChemDraftDocument) => {
  const atom = moleculeById(document, SCHEME).atoms[0];
  return nativeAtomLabelReading("NaOH", nativeAtomLabelContext(atom, [], [atom], false)).kind;
};

const DROPPED = refusal(SCHEME, `its atom "s" would have scheme abbreviation none instead of NaOH`);
const GAINED = refusal(SCHEME, `its atom "s" would have scheme abbreviation NaOH instead of none`);

// --- M2: superatom and R-group records ---------------------------------------------------------

const GROUP = "group_mol";
type Superatom = MoleculeObject["superatoms"][number];
type RGroup = MoleculeObject["rGroups"][number];

function phSuperatom(): Superatom {
  return { label: "Ph", atomIds: ["c2"], expandedStructureFormat: "smiles", expandedStructure: "c1ccccc1",
    attachmentPoints: [{ kind: "atom", objectId: GROUP, atomId: "c2", point: { x: 122, y: 100 } }], warnings: [] };
}

function r1Group(): RGroup {
  return { label: "R1", querySemantics: "query",
    attachmentPoints: [{ kind: "atom", objectId: GROUP, atomId: "c1", point: { x: 100, y: 100 } }], warnings: [] };
}

function groupMolecule(): MoleculeObject {
  return molecule(GROUP,
    [{ id: "c1", element: "C", x: 100, y: 100, formalCharge: 0 }, { id: "c2", element: "C", x: 122, y: 100, formalCharge: 0 }],
    [{ id: "b1", fromAtomId: "c1", toAtomId: "c2", order: "single" }],
    { superatoms: [phSuperatom()], rGroups: [r1Group()] });
}

const PH_DETAIL = `its superatom "Ph" would lose or change its expansion, its atoms or its attachment points`;
const R1_DETAIL = `its R-group "R1" would lose or change its attachment points or its query meaning`;
const CO2ET_DETAIL = `it would gain superatom "CO2Et"`;

const withoutExpansion = (superatom: Superatom): Superatom => {
  const { expandedStructureFormat: _format, expandedStructure: _structure, ...rest } = superatom;
  return rest as Superatom;
};

/** Each change to `group_mol`'s records alone, as the superatom and R-group lists it leaves. */
const groupEdits: readonly { name: string; superatoms?: Superatom[]; rGroups?: RGroup[]; detail: string }[] = [
  { name: "a superatom that loses its expansion", superatoms: [withoutExpansion(phSuperatom())], detail: PH_DETAIL },
  { name: "a superatom whose atoms change", superatoms: [{ ...phSuperatom(), atomIds: ["c1", "c2"] }], detail: PH_DETAIL },
  { name: "a superatom whose anchor moves to another atom", detail: PH_DETAIL,
    superatoms: [{ ...phSuperatom(), attachmentPoints: [{ ...phSuperatom().attachmentPoints[0], atomId: "c1" }] }] },
  { name: "a superatom removed", superatoms: [], detail: PH_DETAIL },
  { name: "an R-group that loses its attachment point", rGroups: [{ ...r1Group(), attachmentPoints: [] }], detail: R1_DETAIL },
  { name: "an R-group anchor retargeted to a bond", detail: R1_DETAIL,
    rGroups: [{ ...r1Group(), attachmentPoints: [{ kind: "bond", objectId: GROUP, bondId: "b1" }] }] },
  { name: "an R-group that becomes display-only", rGroups: [{ ...r1Group(), querySemantics: "display-only" }], detail: R1_DETAIL },
  { name: "a superatom added", superatoms: [phSuperatom(), { label: "CO2Et", attachmentPoints: [], warnings: [] }],
    detail: CO2ET_DETAIL }
];

const groupChanges = (edit: (typeof groupEdits)[number]) => ({
  ...(edit.superatoms ? { superatoms: edit.superatoms } : {}),
  ...(edit.rGroups ? { rGroups: edit.rGroups } : {})
});

const deepCopy = <T extends object>(value: T) => JSON.parse(JSON.stringify(value)) as T;

describe("H3: a preserving commit refuses a reversed dative bond", () => {
  it("refuses reversing the dashed bond of H3N→BH3, whose V3000 donor-first type-9 line reverses", () => {
    const before = fixture(dativeMolecule());
    const reversed = reverseBond(before);
    const bond = moleculeById(reversed, DATIVE).bonds[0];
    expect([bond.fromAtomId, bond.toAtomId, bond.order, bond.display?.bondStyle]).toEqual(["b", "n", "single", "dashed"]);
    expect(v3000(before)).toContain("M  V30 1 9 1 2");
    expect(v3000(reversed)).toContain("M  V30 1 9 2 1");
    expect(exact(before, reversed)).toEqual([REVERSED]);
    expect(funnel(before, reversed, preserveChemistry("move"))).toEqual(exact(before, reversed));
  });

  it("commits reversing a plain single bond", () => {
    const before = fixture(dativeMolecule("single", false));
    const reversed = reverseBond(before);
    expect(bondShape(before)).toEqual({ id: "d1", fromAtomId: "n", toAtomId: "b", order: "single", bondStyle: undefined });
    expect(bondShape(reversed)).toEqual({ id: "d1", fromAtomId: "b", toAtomId: "n", order: "single", bondStyle: undefined });
    expect(exact(before, reversed)).toEqual([]);
    expect(funnel(before, reversed, preserveChemistry("move"))).toEqual([]);
  });

  it("commits reversing a dashed double bond (not dative)", () => {
    const before = fixture(dativeMolecule("double"));
    const reversed = reverseBond(before);
    expect(bondShape(before)).toEqual({ id: "d1", fromAtomId: "n", toAtomId: "b", order: "double", bondStyle: "dashed" });
    expect(bondShape(reversed)).toEqual({ id: "d1", fromAtomId: "b", toAtomId: "n", order: "double", bondStyle: "dashed" });
    expect(exact(before, reversed)).toEqual([]);
    expect(funnel(before, reversed, preserveChemistry("move"))).toEqual([]);
  });
});

describe("M1: a preserving commit refuses a lost or added scheme abbreviation", () => {
  it("refuses dropping NaOH's scheme abbreviation, which turns the group into a bare formula", () => {
    const before = fixture(schemeMolecule(true));
    const dropped = setAbbreviation(before, false);
    expect(moleculeById(dropped, SCHEME).atoms[0].schemeAbbreviation).toBeUndefined();
    expect(labelReading(before)).toBe("group");
    expect(labelReading(dropped)).toBe("formula");
    expect(exact(before, dropped)).toEqual([DROPPED]);
    expect(funnel(before, dropped, preserveChemistry("move"))).toEqual(exact(before, dropped));
  });

  it("refuses adding a scheme abbreviation, which turns a formula into the group", () => {
    const before = fixture(schemeMolecule(false));
    const gained = setAbbreviation(before, true);
    expect(moleculeById(gained, SCHEME).atoms[0].schemeAbbreviation).toBe("NaOH");
    expect(labelReading(before)).toBe("formula");
    expect(labelReading(gained)).toBe("group");
    expect(exact(before, gained)).toEqual([GAINED]);
    expect(funnel(before, gained, preserveChemistry("move"))).toEqual(exact(before, gained));
  });
});

describe("M2: a preserving commit refuses a lost or changed superatom or R-group record", () => {
  for (const edit of groupEdits) {
    it(`refuses ${edit.name}`, () => {
      const before = fixture(groupMolecule());
      const after = update(before, GROUP, groupChanges(edit));
      const was = moleculeById(before, GROUP);
      const now = moleculeById(after, GROUP);
      // `applyPatch` recreates the graph arrays: the atoms and bonds keep their content, not their identity.
      expect(now.atoms).toEqual(was.atoms);
      expect(now.bonds).toEqual(was.bonds);
      expect(now.superatoms).toEqual(edit.superatoms ?? was.superatoms);
      expect(now.rGroups).toEqual(edit.rGroups ?? was.rGroups);
      expect(exact(before, after)).toEqual([refusal(GROUP, edit.detail)]);
      expect(funnel(before, after, preserveChemistry("move"))).toEqual(exact(before, after));
    });
  }

  it("refuses a removed superatom when the atoms and bonds arrays are the very same ones", () => {
    const before = fixture(groupMolecule());
    const shared: ChemDraftDocument = { ...before, pages: [{ ...before.pages[0],
      objects: before.pages[0].objects.map((o) => o.type === "molecule" && o.id === GROUP ? { ...o, superatoms: [] } : o) }] };
    const was = moleculeById(before, GROUP);
    const now = moleculeById(shared, GROUP);
    expect(now.atoms).toBe(was.atoms);
    expect(now.bonds).toBe(was.bonds);
    expect(now.superatoms).toEqual([]);
    expect(exact(before, shared)).toEqual([refusal(GROUP, PH_DETAIL)]);
  });

  it("commits a page translation, which moves every anchor point", () => {
    const before = fixture(groupMolecule());
    const moved = workflow.translateDocumentPage(before, before.pages[0].id, 40, 0);
    const now = moleculeById(moved, GROUP);
    expect(now.superatoms[0].attachmentPoints[0].point).toEqual({ x: 162, y: 100 });
    expect(now.rGroups[0].attachmentPoints[0].point).toEqual({ x: 140, y: 100 });
    expect(now.atoms.map((atom) => [atom.x, atom.y])).toEqual([[140, 100], [162, 100]]);
    expect(exact(before, moved)).toEqual([]);
    expect(funnel(before, moved, preserveChemistry("move"))).toEqual([]);
  });

  it("commits a change of only the superatom and R-group warnings", () => {
    const before = fixture(groupMolecule());
    const was = moleculeById(before, GROUP);
    const warnings = [{ code: "note", message: "moved" }];
    const noted = update(before, GROUP, {
      superatoms: was.superatoms.map((superatom) => ({ ...superatom, warnings })),
      rGroups: was.rGroups.map((group) => ({ ...group, warnings }))
    });
    expect(moleculeById(noted, GROUP).superatoms[0].warnings).toEqual(warnings);
    expect(moleculeById(noted, GROUP).rGroups[0].warnings).toEqual(warnings);
    expect(exact(before, noted)).toEqual([]);
    expect(funnel(before, noted, preserveChemistry("move"))).toEqual([]);
  });
});

describe("moleculeGroupChanges compares superatom and R-group records without positions or notes", () => {
  const base = groupMolecule();
  const ester: Superatom = { label: "CO2Et", attachmentPoints: [{ kind: "atom", objectId: GROUP, atomId: "c1" }], warnings: [] };

  it("is empty for the same lists", () => {
    expect(moleculeGroupChanges(base, { ...base })).toEqual([]);
    expect(moleculeGroupChanges(base, deepCopy(base))).toEqual([]);
  });

  it("is empty when only an anchor's point moves or is dropped", () => {
    const moved = { ...base,
      superatoms: base.superatoms.map((superatom) => ({ ...superatom,
        attachmentPoints: superatom.attachmentPoints.map((anchor) => ({ ...anchor, point: { x: 500, y: -7 } })) })),
      rGroups: base.rGroups.map((group) => ({ ...group, attachmentPoints: group.attachmentPoints.map(({ point: _point, ...anchor }) => anchor) }))
    };
    expect(moleculeGroupChanges(base, moved)).toEqual([]);
  });

  it("is empty when only the warnings change", () => {
    const warnings = [{ code: "note", message: "moved" }];
    const noted = { ...base, superatoms: base.superatoms.map((superatom) => ({ ...superatom, warnings })),
      rGroups: base.rGroups.map((group) => ({ ...group, warnings })) };
    expect(moleculeGroupChanges(base, noted)).toEqual([]);
  });

  it("is empty for two superatoms in swapped order", () => {
    const two = { ...base, superatoms: [phSuperatom(), ester] };
    expect(moleculeGroupChanges(two, { ...base, superatoms: [ester, phSuperatom()] })).toEqual([]);
  });

  for (const edit of groupEdits) {
    it(`names ${edit.name}`, () => {
      expect(moleculeGroupChanges(base, { ...base, ...groupChanges(edit) })).toEqual([edit.detail]);
    });
  }

  it("matches equal records as a multiset: one of two equal superatoms lost is one change", () => {
    const two = { ...base, superatoms: [phSuperatom(), phSuperatom()] };
    expect(moleculeGroupChanges(two, base)).toEqual([PH_DETAIL]);
    expect(moleculeGroupChanges(base, two)).toEqual([`it would gain superatom "Ph"`]);
  });

  it("names superatoms before R-groups, and a gained R-group", () => {
    const after = { ...base, superatoms: [], rGroups: [r1Group(), { ...r1Group(), label: "R2" }] };
    expect(moleculeGroupChanges(base, after)).toEqual([PH_DETAIL, `it would gain R-group "R2"`]);
    const both = { ...base, superatoms: [], rGroups: [] };
    expect(moleculeGroupChanges(base, both)).toEqual([PH_DETAIL, R1_DETAIL]);
  });
});

describe("the edits meant to make these changes still commit, and only for their molecule", () => {
  const cases: readonly { name: string; id: string; before: () => ChemDraftDocument; edit: (document: ChemDraftDocument) => ChemDraftDocument }[] = [
    { name: "a reversed dative bond", id: DATIVE, before: () => fixture(dativeMolecule()), edit: reverseBond },
    { name: "a dropped scheme abbreviation", id: SCHEME, before: () => fixture(schemeMolecule(true)),
      edit: (document) => setAbbreviation(document, false) },
    { name: "a gained scheme abbreviation", id: SCHEME, before: () => fixture(schemeMolecule(false)),
      edit: (document) => setAbbreviation(document, true) },
    ...groupEdits.map((groupEdit) => ({ name: groupEdit.name, id: GROUP, before: () => fixture(groupMolecule()),
      edit: (document: ChemDraftDocument) => update(document, GROUP, groupChanges(groupEdit)) }))
  ];
  const otherToNitrogen = (document: ChemDraftDocument) => update(document, OTHER,
    { atoms: moleculeById(document, OTHER).atoms.map((atom) => atom.id === "o1" ? { ...atom, element: "N" } : atom) });
  const bystanderDetail = `its atom "o1" would be N instead of C`;

  for (const { name, id, before: start, edit } of cases) {
    it(`commits ${name} under CHEMISTRY_EDIT and the policies scoped to its molecule, and still guards the bystander`, () => {
      const before = start();
      const after = edit(before);
      expect(moleculeById(after, id)).not.toEqual(moleculeById(before, id));
      expect(exact(before, after)).toHaveLength(1);
      expect(funnel(before, after, CHEMISTRY_EDIT)).toEqual([]);
      expect(funnel(before, after, chemistryEditOf([id]))).toEqual([]);
      expect(funnel(before, after, structureEditorChemistry(id))).toEqual([]);
      const bystander = otherToNitrogen(after);
      expect(moleculeById(bystander, id)).toEqual(moleculeById(after, id));
      expect(moleculeById(bystander, OTHER).atoms[0].element).toBe("N");
      expect(funnel(before, bystander, chemistryEditOf([id])))
        .toEqual([`Cannot complete this edit without changing the chemistry of molecule "${OTHER}": ${bystanderDetail}.`]);
      expect(funnel(before, bystander, structureEditorChemistry(id)))
        .toEqual([`Cannot apply this structure edit without changing the chemistry of molecule "${OTHER}": ${bystanderDetail}.`]);
    });
  }
});
