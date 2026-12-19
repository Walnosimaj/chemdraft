import { beforeAll, describe, expect, it } from "vitest";
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import {
  applyChargeToolAtNativeAtom,
  createPhase4Document,
  insertNativeSingleBondMolecule,
  normalizeCommittedDocument
} from "./documentWorkflow";
import { electronMarkUndoLabel } from "./electronMarkUndoLabel";

function ethane(element: string, charge: number) {
  const base = insertNativeSingleBondMolecule(createPhase4Document("Undo label"), { x: 300, y: 300 });
  const object = base.pages[0].objects.find(candidate => candidate.type === "molecule")!;
  if (object.type !== "molecule") throw new Error("Expected molecule");
  const atom = object.atoms[0]!;
  const next = { ...object, atoms: object.atoms.map(candidate =>
    candidate.id === atom.id ? { ...candidate, element, formalCharge: charge } : candidate) };
  const document = normalizeCommittedDocument({ ...base, pages: base.pages.map(page => ({ ...page,
    objects: page.objects.map(candidate => candidate.id === next.id ? next : candidate) })) });
  return { document, target: { objectId: object.id, kind: "atom" as const, atomId: atom.id, distanceToPointer: 0 } };
}

function labelFor(element: string, charge: number, key: 1 | -1): string {
  const { document, target } = ethane(element, charge);
  const after: ChemDraftDocument = normalizeCommittedDocument(applyChargeToolAtNativeAtom(document, key, target));
  expect(after).not.toBe(document);
  return electronMarkUndoLabel(document, after, { kind: "charge", charge: key });
}

describe("electronMarkUndoLabel names the direction of an own-charge edit", () => {
  beforeAll(() => installNodeRdkitModuleLoader());

  it("N2+ pressed - lowers the own charge: Remove Charge", () => {
    expect(labelFor("N", 2, -1)).toBe("Remove Charge");
  });

  it("N+ pressed + raises the own charge: Add Charge", () => {
    expect(labelFor("N", 1, 1)).toBe("Add Charge");
  });

  it("O- pressed + lowers the own charge magnitude: Remove Charge", () => {
    expect(labelFor("O", -1, 1)).toBe("Remove Charge");
  });

  it("a plain C pressed + places a mark: Add Charge, as before", () => {
    const { document, target } = ethane("C", 0);
    const after = normalizeCommittedDocument(applyChargeToolAtNativeAtom(document, 1, target));
    expect(after.pages[0].objects.some(object => object.type === "electron-mark")).toBe(true);
    expect(electronMarkUndoLabel(document, after, { kind: "charge", charge: 1 })).toBe("Add Charge");
  });
});
