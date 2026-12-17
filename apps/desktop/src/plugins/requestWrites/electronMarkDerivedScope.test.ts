import { describe, expect, it } from "vitest";
import { computeStructureIdentifiers } from "@chemdraft/rdkit-adapter/identifiers";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import { chemicalIdentityMolfile } from "@chemdraft/document-workflow-core";
import {
  applyPatch,
  createEmptyDocument,
  electronMarkDerivedChanges,
  retainObjectIdentity,
  toEngineDocument,
  type ChemDraftDocument,
  type DocumentObject,
  type ElectronMarkObject,
  type MoleculeObject,
  type TextObject
} from "@chemdraft/chem-core";
import { normalizeCommittedDocument } from "../../documentWorkflow";
import { recheckNormalizedAssistantWrite } from "../../assistant/normalizedWrite";
import { assertNormalizedWriteScope } from "./normalizedWrite";

// MK-04 controls: the request-write and assistant checks do not read electronMarkDerivedChanges yet, so a
// derived mark change refuses exactly as today. Letting them skip those entries is MK-03b's.
const na: MoleculeObject = {
  id: "na", type: "molecule", x: 200, y: 200, width: 0, height: 0, rotation: 0, style: {},
  structureFormat: "smiles", structure: "[Na+]",
  atoms: [{ id: "a0", element: "Na", x: 200, y: 200, formalCharge: 1, markCharge: 1 }],
  bonds: [], superatoms: [], rGroups: []
};
const eth: MoleculeObject = {
  id: "eth", type: "molecule", x: 226, y: 200, width: 22, height: 0, rotation: 0, style: {},
  structureFormat: "smiles", structure: "CC",
  atoms: [
    { id: "e0", element: "C", x: 226, y: 200, formalCharge: 0 },
    { id: "e1", element: "C", x: 248, y: 200, formalCharge: 0 }
  ],
  bonds: [{ id: "ee", fromAtomId: "e0", toAtomId: "e1", order: "single" }], superatoms: [], rGroups: []
};
const plus: ElectronMarkObject = {
  id: "plus", type: "electron-mark", markKind: "charge", charge: 1,
  anchor: { kind: "atom", objectId: "na", atomId: "a0" }, atomAssociation: "explicit",
  x: 208, y: 184, width: 12, height: 12, rotation: 0, style: {}
};
const lp: ElectronMarkObject = {
  id: "lp", type: "electron-mark", markKind: "lone-pair",
  anchor: { kind: "atom", objectId: "eth", atomId: "e1" },
  x: 250, y: 186, width: 12, height: 12, rotation: 0, style: {}
};
const t1: TextObject = {
  id: "t1", type: "text", text: "Unrelated", spans: [],
  x: 600, y: 500, width: 60, height: 20, rotation: 0, style: {}
};
const page2Plus: ElectronMarkObject = { ...plus, x: 209 };

function drawing(): ChemDraftDocument {
  const blank = createEmptyDocument({ now: "2026-12-09T00:00:00.000Z" });
  const page = blank.pages[0]!;
  return toEngineDocument({
    ...blank,
    pages: [
      { ...page, objects: [na, eth, plus, lp, t1] },
      { ...page, id: "page-2", objects: [{ ...na }, page2Plus] }
    ]
  });
}

const lpRefusal = "refused: placing eth there would attach the unselected lone-pair mark lp; choose another position.";
const objectOf = (document: ChemDraftDocument, id: string) => document.pages[0]!.objects.find(object => object.id === id);
/** The whole message `run` throws; vitest's string `toThrow` accepts any message that contains it. */
function refusalOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("expected the write to be refused");
}
/** Each molecule's page, id, atom and bond counts, bond orders, charges, radicals and RDKit canonical SMILES. */
async function moleculeChemistry(document: ChemDraftDocument) {
  installNodeRdkitModuleLoader();
  return Promise.all(document.pages.flatMap(page => page.objects.flatMap(object => object.type === "molecule" ? [object] : [])
    .map(async (molecule: MoleculeObject) => ({
      pageId: page.id,
      id: molecule.id,
      atomCount: molecule.atoms.length,
      bondCount: molecule.bonds.length,
      bondOrders: molecule.bonds.map(bond => [bond.id, bond.order]),
      charges: molecule.atoms.map(atom => [atom.id, atom.formalCharge, atom.markCharge]),
      radicals: [molecule.chemistry?.radicalCount, ...molecule.atoms.map(atom => [atom.id, atom.markRadicals])],
      smiles: (await computeStructureIdentifiers(chemicalIdentityMolfile(molecule)))?.smiles
    }))));
}

describe("request-write scope with derived electron-mark changes (MK-04 controls)", () => {
  it("(i) refuses an unselected mark that gains the flag and moves by 1 px", () => {
    const before = drawing();
    const patched = applyPatch(before, { op: "updateObject", objectId: "lp", changes: { atomAssociation: "explicit", x: lp.x + 1 } });
    const normalized = patched;
    expect(objectOf(normalized, "lp")).toMatchObject({ atomAssociation: "explicit", x: lp.x + 1 });
    expect(electronMarkDerivedChanges(before, normalized).representationOnly).toEqual([]);
    expect(refusalOf(() => assertNormalizedWriteScope(before, patched, normalized, new Set(["t1"])))).toBe(lpRefusal);
  });

  it("(ii) refuses an authored mark whose normalized copy names another atom", () => {
    const before = drawing();
    const p: ElectronMarkObject = {
      id: "p", type: "electron-mark", markKind: "charge", charge: 1,
      anchor: { kind: "atom", objectId: "eth", atomId: "e0" },
      x: 222, y: 184, width: 12, height: 12, rotation: 0, style: {}
    };
    const patched = applyPatch(before, { op: "addObject", pageId: before.pages[0]!.id, object: p });
    const authored = objectOf(patched, "p") as ElectronMarkObject;
    const relinked: ElectronMarkObject = { ...authored, anchor: { kind: "atom", objectId: "eth", atomId: "e1" } };
    retainObjectIdentity(authored, relinked);
    const normalized: ChemDraftDocument = {
      ...patched,
      pages: patched.pages.map((page, index) => index === 0
        ? { ...page, objects: page.objects.map((object: DocumentObject) => object === authored ? relinked : object) }
        : page)
    };
    expect(refusalOf(() => assertNormalizedWriteScope(before, patched, normalized, new Set(["p"]))))
      .toBe('Desktop normalization would change the atom associated with electron mark "p".');
  });
});

describe("assistant scope with derived electron-mark changes (MK-04 controls)", () => {
  it("(iii) refuses an unselected mark that gains the flag and is relinked to another atom", async () => {
    const before = drawing();
    const patched = applyPatch(before, { op: "updateObject", objectId: "lp", changes: {
      atomAssociation: "explicit", anchor: { kind: "atom", objectId: "eth", atomId: "e0" }
    } });
    const verified = normalizeCommittedDocument(patched);
    expect(objectOf(verified, "lp")).toMatchObject({ anchor: { kind: "atom", objectId: "eth", atomId: "e0" }, atomAssociation: "explicit" });
    const chemistry = await moleculeChemistry(patched);
    expect(chemistry.map(molecule => molecule.id)).toEqual(["na", "eth", "na"]);
    expect(chemistry.every(molecule => typeof molecule.smiles === "string" && molecule.smiles.length > 0)).toBe(true);
    expect(await moleculeChemistry(verified)).toEqual(chemistry);
    expect(electronMarkDerivedChanges(before, verified).representationOnly).toEqual([]);
    expect(refusalOf(() => recheckNormalizedAssistantWrite(before, patched, new Set(["t1"]), verified, before))).toBe(lpRefusal);
  });
});
