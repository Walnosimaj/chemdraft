// Both 3D views send their engines one V2000 molfile (`serializeEngine3dMolfile`), and V2000 holds at most 999
// atoms and 999 bonds. Up to 5d193436 the V2000 writer refused a larger molecule, so Spin 3D said
// "3D spin unavailable: V2000 supports at most 999 atoms and 999 bonds (got N atoms, M bonds)." before any embed.
// The engine molfile then switched to V3000 past 999, which let such a molecule through to a slow embed whose
// typed-label dummies cannot be numbered apart (RDKit's V3000 reader drops `MASS=` on a "*"), so the conformer
// engine could again place two different typed groups either way round. The limit is back: the engine molfile
// refuses it with the writer's own wording, and both views decline it up front (MainWindow; the window-level
// wording is pinned in MainWindow.interactive3dRefusal.dom.test.tsx).
import type { MoleculeAtom, MoleculeBond, MoleculeObject } from "@chemdraft/chem-core";
import { describe, expect, it } from "vitest";
import {
  createEngine3dSessionInputFromMolecule, ENGINE3D_MOLFILE_MAX_COUNT, engine3dMoleculeSizeLimitReason, serializeEngine3dMolfile
} from "./engine3dSidecar";
import { serializeSpin3dStoredMolfile } from "./interaction/spin3dStereo";
import { spin3dPrefetchMolfile } from "./MainWindow";

function atom(id: string, element: string, x: number, y: number): MoleculeAtom {
  return { id, element, x, y, formalCharge: 0 } as MoleculeAtom;
}

function bond(id: string, fromAtomId: string, toAtomId: string): MoleculeBond {
  return { id, fromAtomId, toAtomId, order: "single" } as MoleculeBond;
}

function molecule(atoms: MoleculeAtom[], bonds: MoleculeBond[]): MoleculeObject {
  return {
    id: "m1", type: "molecule", atoms, bonds, x: 0, y: 0, width: 200, height: 200,
    structureFormat: "molfile-v2000", structure: "", style: {}
  } as unknown as MoleculeObject;
}

/** A chain of `count` carbons, `count - 1` bonds. */
function chain(count: number): MoleculeObject {
  const atoms = Array.from({ length: count }, (_, i) => atom(`c${i}`, "C", (i % 40) * 30, Math.floor(i / 40) * 30));
  return molecule(atoms, atoms.slice(1).map((a, i) => bond(`b${i}`, `c${i}`, a.id)));
}

/** A ring of `count` carbons: `count` bonds. */
function ring(count: number): MoleculeObject {
  const open = chain(count);
  return { ...open, bonds: [...open.bonds, bond("close", `c${count - 1}`, "c0")] };
}

const limit = (atoms: number, bonds: number) =>
  `V2000 supports at most 999 atoms and 999 bonds (got ${atoms} atoms, ${bonds} bonds).`;

describe("the 3D views' size limit", () => {
  it("is V2000's 999 atoms and 999 bonds", () => {
    expect(ENGINE3D_MOLFILE_MAX_COUNT).toBe(999);
  });

  it("lets 999 atoms and 999 bonds through, written as V2000 with one atom per drawn atom", () => {
    for (const fits of [chain(999), ring(999)]) {
      expect(engine3dMoleculeSizeLimitReason(fits)).toBeUndefined();
      const molfile = serializeEngine3dMolfile(fits);
      const counts = molfile.split("\n")[3]!;
      expect(counts.endsWith(" V2000")).toBe(true);
      expect(Number(counts.slice(0, 3))).toBe(999);
      expect(Number(counts.slice(3, 6))).toBe(fits.bonds.length);
      expect(createEngine3dSessionInputFromMolecule(fits).format).toBe("molfile-v2000");
    }
  });

  it("names the limit and the counts past 999 atoms, and past 999 bonds alone", () => {
    expect(engine3dMoleculeSizeLimitReason(chain(1000))).toBe(limit(1000, 999));
    // 999 atoms, 1000 bonds: a ring of 999 with one bond across it.
    const crossed = ring(999);
    const tooManyBonds = { ...crossed, bonds: [...crossed.bonds, bond("across", "c0", "c500")] };
    expect(engine3dMoleculeSizeLimitReason(tooManyBonds)).toBe(limit(999, 1000));
  });

  it("counts only the bonds the writer would write (a bond to a missing atom is not one)", () => {
    const fits = ring(999);
    const dangling = { ...fits, bonds: [...fits.bonds, bond("dangling", "c0", "gone")] };
    expect(engine3dMoleculeSizeLimitReason(dangling)).toBeUndefined();
  });

  it("refuses the engine molfile past the limit, for Spin 3D's request and prefetch and Interactive 3D's session, never writing V3000", () => {
    const large = chain(1001);
    const reason = limit(1001, 1000);
    expect(() => serializeEngine3dMolfile(large)).toThrow(reason);
    expect(() => createEngine3dSessionInputFromMolecule(large)).toThrow(reason);
    // The speculative prefetch throws the same; the window's prefetch timer catches it and sends nothing.
    expect(() => spin3dPrefetchMolfile(large)).toThrow(reason);
    // The warnings a caller passes stay empty: nothing was written.
    const warnings: string[] = [];
    expect(() => serializeEngine3dMolfile(large, warnings)).toThrow(reason);
    expect(warnings).toEqual([]);
  });

  it("leaves what a flatten stores alone: the storage spelling still writes a large molecule as V3000", () => {
    expect(serializeSpin3dStoredMolfile(chain(1001)).split("\n")[3]).toContain("V3000");
  });
});
