// The Interactive 3D request builder spells a condensed label that names one heavy element and its
// hydrogens ("OH", "NH2") as that element, exactly as every other molfile reader in the app does, and
// leaves every other label as the dummy "*" with the writer's warning. Spelling never adds an atom:
// molfile index i is still molecule.atoms[i], so atomIdByMolfileIndex stays one-to-one.
import type { MoleculeAtom, MoleculeBond, MoleculeObject } from "@chemdraft/chem-core";
import { describe, expect, it } from "vitest";
import { createEngine3dSessionInputFromMolecule } from "./engine3dSidecar";

function atom(id: string, element: string, x: number, y: number): MoleculeAtom {
  return { id, element, x, y, formalCharge: 0 } as MoleculeAtom;
}

function bond(id: string, fromAtomId: string, toAtomId: string, order: MoleculeBond["order"] = "single"): MoleculeBond {
  return { id, fromAtomId, toAtomId, order } as MoleculeBond;
}

function molecule(atoms: MoleculeAtom[], bonds: MoleculeBond[]): MoleculeObject {
  return {
    id: "m1", type: "molecule", atoms, bonds, x: 0, y: 0, width: 200, height: 200,
    structureFormat: "molfile-v2000", structure: "", style: {}
  } as unknown as MoleculeObject;
}

/** The V2000 atom block: one row per molfile atom, in order, with its symbol and valence field. */
export function molfileAtomRows(molfile: string): { symbol: string; valence: number }[] {
  const lines = molfile.split("\n");
  const count = Number(lines[3].slice(0, 3));
  return lines.slice(4, 4 + count).map(line => ({ symbol: line.slice(31, 34).trim(), valence: Number(line.slice(48, 51)) }));
}

describe("createEngine3dSessionInputFromMolecule spells condensed labels", () => {
  // HO-C-C(-NH2)-C-C(-Xyz)-C-CO2H, the labels interleaved with carbons in atom order, so a shifted
  // index would put the wrong symbol at every later position.
  const atoms = [
    atom("a-oh", "OH", 0, 0),
    atom("a-c1", "C", 40, 0),
    atom("a-c2", "C", 80, 0),
    atom("a-nh2", "NH2", 80, 40),
    atom("a-c3", "C", 120, 0),
    atom("a-c4", "C", 160, 0),
    atom("a-xyz", "Xyz", 160, 40),
    atom("a-c5", "C", 200, 0),
    atom("a-co2h", "CO2H", 240, 0)
  ];
  const bonds = [
    bond("b1", "a-oh", "a-c1"), bond("b2", "a-c1", "a-c2"), bond("b3", "a-c2", "a-nh2"),
    bond("b4", "a-c2", "a-c3"), bond("b5", "a-c3", "a-c4"), bond("b6", "a-c4", "a-xyz"),
    bond("b7", "a-c4", "a-c5"), bond("b8", "a-c5", "a-co2h")
  ];

  it("writes OH as O and NH2 as N with their hydrogens, keeps one molfile atom per drawn atom, and maps each back", () => {
    const warnings: string[] = [];
    const input = createEngine3dSessionInputFromMolecule(molecule(atoms, bonds), { warnings });
    const rows = molfileAtomRows(input.molfile);
    // One molfile atom per drawn atom: spelling adds no explicit hydrogen atom and no heavy atom.
    expect(rows).toHaveLength(atoms.length);
    expect(input.atomIdByMolfileIndex).toEqual(atoms.map(a => a.id));
    expect(new Set(input.atomIdByMolfileIndex).size).toBe(atoms.length);
    // Each index carries its own atom's symbol, so no later atom shifted.
    expect(rows.map(row => row.symbol)).toEqual(["O", "C", "C", "N", "C", "C", "*", "C", "*"]);
    // The hydrogens ride on the explicit valence: bond orders plus the stated hydrogens.
    expect(rows[0].valence).toBe(2); // O: one bond + 1 H
    expect(rows[3].valence).toBe(3); // N: one bond + 2 H
    // Plain carbons are written as before, with no valence field.
    expect(rows[1].valence).toBe(0);
    expect(rows[2].valence).toBe(0);
    // OH and NH2 draw no warning; the unknown label and the multi-atom group still do, as today.
    expect(warnings.filter(message => /"OH"|"NH2"/.test(message))).toEqual([]);
    expect(warnings).toContainEqual(expect.stringMatching(/^Atom label "Xyz" is not an element symbol; written as a dummy atom \(\*\)/));
    expect(warnings).toContainEqual(expect.stringMatching(/^Atom label "CO2H" is not an element symbol; written as a dummy atom \(\*\)/));
    // The graph signature still reads the drawn labels, so the session's identity is unchanged.
    expect(input.graphSignature).toContain("OH");
  });

  it("writes a typed OH just as an 'o'-hotkey O is read: O with one hydrogen", () => {
    const ethanol = (oxygen: string) => molecule(
      [atom("c1", "C", 0, 0), atom("c2", "C", 40, 0), atom("o", oxygen, 80, 0)],
      [bond("b1", "c1", "c2"), bond("b2", "c2", "o")]
    );
    const typed = molfileAtomRows(createEngine3dSessionInputFromMolecule(ethanol("OH")).molfile);
    const hotkey = molfileAtomRows(createEngine3dSessionInputFromMolecule(ethanol("O")).molfile);
    expect(typed[2].symbol).toBe("O");
    expect(hotkey[2].symbol).toBe("O");
    // The hotkey O has no valence field, so a reader gives it its default valence of 2: one bond and
    // one implicit H. The typed OH states that valence explicitly, with the same one hydrogen.
    expect(hotkey[2].valence).toBe(0);
    expect(typed[2].valence).toBe(2);
  });

  it("gives the engine the same atoms, bonds and order for a typed label as for the hotkey element", () => {
    const blocks = (molfile: string) => {
      const lines = molfile.split("\n");
      const atomCount = Number(lines[3].slice(0, 3));
      const bondCount = Number(lines[3].slice(3, 6));
      return {
        // Coordinates and symbol, ignoring the valence column the writer sets only for a label.
        atoms: lines.slice(4, 4 + atomCount).map(line => line.slice(0, 34)),
        bonds: lines.slice(4 + atomCount, 4 + atomCount + bondCount)
      };
    };
    for (const [label, element] of [["OH", "O"], ["NH2", "N"]]) {
      const ethanolLike = (endAtom: string) => molecule(
        [atom("c1", "C", 0, 0), atom("c2", "C", 40, 0), atom("x", endAtom, 80, 0)],
        [bond("b1", "c1", "c2"), bond("b2", "c2", "x")]
      );
      const typed = createEngine3dSessionInputFromMolecule(ethanolLike(label));
      const hotkey = createEngine3dSessionInputFromMolecule(ethanolLike(element));
      const t = blocks(typed.molfile);
      const h = blocks(hotkey.molfile);
      expect(t.atoms.map(line => line.slice(31, 34).trim())).toEqual(["C", "C", element]);
      expect(t.atoms).toEqual(h.atoms);
      expect(t.bonds).toEqual(h.bonds);
      expect(t.bonds).toHaveLength(2);
      expect(typed.atomIdByMolfileIndex).toEqual(hotkey.atomIdByMolfileIndex);
    }
  });
});
