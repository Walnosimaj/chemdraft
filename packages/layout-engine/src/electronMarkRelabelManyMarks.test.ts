// electronMarksKeptOffRelabelledAtom with a very large number of blocked marks: the reach bound is a plain
// loop, never a spread into Math.max, which threw RangeError past the engine's argument limit.

import { describe, expect, it } from "vitest";
import type { ElectronMarkObject, MoleculeObject } from "@chemdraft/chem-core";

import { electronMarksKeptOffRelabelledAtom } from "./index";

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

describe("electronMarksKeptOffRelabelledAtom with 150,000 marks", () => {
  it("relabels a carbon to MMMMMMMMMM with 150,000 owned lone pairs at (330,300) without throwing", () => {
    const before = carbon(), after = carbon("MMMMMMMMMM");
    const marks: ElectronMarkObject[] = Array.from({ length: 150_000 }, (_, i) => ({
      id: `lp${i}`, type: "electron-mark", markKind: "lone-pair",
      anchor: { kind: "atom", objectId: "m", atomId: "a" }, atomAssociation: "explicit",
      x: 324, y: 297, width: 12, height: 6, rotation: 0, style: {}
    }) as ElectronMarkObject);
    const started = performance.now();
    let placements: ReturnType<typeof electronMarksKeptOffRelabelledAtom> | undefined;
    expect(() => {
      placements = electronMarksKeptOffRelabelledAtom({ before, after, atomId: "a", marks, objects: [after, ...marks],
        pageWidth: 800, pageHeight: 600 });
    }).not.toThrow();
    expect(placements).toBeInstanceOf(Map);
    expect(performance.now() - started).toBeLessThan(20_000);
  }, 30_000);
});
