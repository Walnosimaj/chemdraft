// electronMarksKeptOffRelabelledAtom with a very large number of blocked marks: the reach bound is a plain
// loop, never a spread into Math.max, which threw RangeError past the engine's argument limit; at most
// ELECTRON_MARK_RELABEL_MAX_CORRECTED marks are corrected, and the memo is per mark, so distinct ink radii
// enclosed in another molecule's ring cannot grow it past V8's Map limit.

import { describe, expect, it } from "vitest";
import type { ElectronMarkObject, MoleculeObject } from "@chemdraft/chem-core";

import { ELECTRON_MARK_RELABEL_MAX_CORRECTED, electronMarksKeptOffRelabelledAtom } from "./index";

function carbon(label?: string): MoleculeObject {
  return {
    id: "m", type: "molecule", x: 280, y: 280, width: 40, height: 40, rotation: 0,
    style: {}, structureFormat: "smiles", structure: "C", superatoms: [], rGroups: [],
    atoms: [label
      ? { id: "a", element: label, x: 300, y: 300, formalCharge: 0, labelLiteral: true }
      : { id: "a", element: "C", x: 300, y: 300, formalCharge: 0 }],
    bonds: []
  };
}

/** A six-membered carbon ring of radius 80 centred on (300,300): its interior encloses the atom's marks. */
function enclosingRing(): MoleculeObject {
  const atoms = Array.from({ length: 6 }, (_, i) => ({
    id: `r${i}`, element: "C", x: 300 + 80 * Math.cos(i * Math.PI / 3), y: 300 + 80 * Math.sin(i * Math.PI / 3), formalCharge: 0
  }));
  const bonds = atoms.map((atom, i) => ({ id: `rb${i}`, beginAtomId: atom.id, endAtomId: atoms[(i + 1) % 6]!.id, order: 1 }));
  return {
    id: "ring", type: "molecule", x: 220, y: 220, width: 160, height: 160, rotation: 0,
    style: {}, structureFormat: "smiles", structure: "C1CCCCC1", superatoms: [], rGroups: [], atoms, bonds
  } as unknown as MoleculeObject;
}

function lonePairs(distinctRadii: boolean): ElectronMarkObject[] {
  return Array.from({ length: 150_000 }, (_, i) => ({
    id: `lp${i}`, type: "electron-mark", markKind: "lone-pair",
    anchor: { kind: "atom", objectId: "m", atomId: "a" }, atomAssociation: "explicit",
    x: 324, y: 297, width: distinctRadii ? 12 + i * 1e-6 : 12, height: 6, rotation: 0, style: {}
  }) as ElectronMarkObject);
}

describe("electronMarksKeptOffRelabelledAtom with 150,000 marks", () => {
  it("relabels a carbon to MMMMMMMMMM with 150,000 owned lone pairs at (330,300) without throwing", () => {
    const before = carbon(), after = carbon("MMMMMMMMMM");
    const marks = lonePairs(false);
    let placements: ReturnType<typeof electronMarksKeptOffRelabelledAtom> | undefined;
    expect(() => {
      placements = electronMarksKeptOffRelabelledAtom({ before, after, atomId: "a", marks, objects: [after, ...marks],
        pageWidth: 800, pageHeight: 600 });
    }).not.toThrow();
    expect(placements).toBeInstanceOf(Map);
    expect(placements!.size).toBeLessThanOrEqual(ELECTRON_MARK_RELABEL_MAX_CORRECTED);
  }, 30_000);

  it("does not throw with distinct ink radii enclosed in another molecule's ring", () => {
    const before = carbon(), after = carbon("MMMMMMMMMM"), ring = enclosingRing();
    const marks = lonePairs(true);
    let placements: ReturnType<typeof electronMarksKeptOffRelabelledAtom> | undefined;
    expect(() => {
      placements = electronMarksKeptOffRelabelledAtom({ before, after, atomId: "a", marks, objects: [after, ring, ...marks],
        pageWidth: 800, pageHeight: 600 });
    }).not.toThrow();
    expect(placements).toBeInstanceOf(Map);
    expect(placements!.size).toBeLessThanOrEqual(ELECTRON_MARK_RELABEL_MAX_CORRECTED);
  }, 30_000);
});
