// The Interactive 3D request builder spells a condensed label that names one heavy element and its
// hydrogens ("OH", "NH2") as that element, exactly as every other molfile reader in the app does, and
// leaves every other label as the dummy "*" with the writer's warning. Spelling never adds an atom:
// molfile index i is still molecule.atoms[i], so atomIdByMolfileIndex stays one-to-one.
import { UnknownBondOrderError, type MoleculeAtom, type MoleculeBond, type MoleculeObject } from "@chemdraft/chem-core";
import { ensureOclResources, generate3DConformerProgressive as oclGenerate } from "@chemdraft/ocl-adapter";
import { ensureRdkit, generate3DConformerProgressive as rdkitGenerate, resetRdkitForTesting } from "@chemdraft/rdkit-adapter";
import { installNodeRdkitModuleLoader } from "@chemdraft/rdkit-adapter/node";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEngine3dSessionInputFromMolecule, serializeEngine3dMolfile } from "./engine3dSidecar";
import { serializeSpin3dStoredMolfile } from "./interaction/spin3dStereo";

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

// ---------------------------------------------------------------------------------------------
// Both 3D views send the storage spelling a flatten keeps (`serializeEngine3dMolfile`)
// ---------------------------------------------------------------------------------------------

describe("Interactive 3D sends the molfile Spin 3D sends", () => {
  beforeAll(async () => {
    installNodeRdkitModuleLoader();
    await ensureRdkit();
    await ensureOclResources();
  });
  afterAll(() => resetRdkitForTesting());

  const typed = (id: string, element: string, x: number, y: number, extra: Partial<MoleculeAtom> = {}): MoleculeAtom =>
    ({ ...atom(id, element, x, y), labelLiteral: true, ...extra });
  /** CH3-CH2-X, X typed. */
  const ethaneWith = (label: string, extra: Partial<MoleculeAtom> = {}, order: MoleculeBond["order"] = "single") => molecule(
    [atom("c1", "C", 0, 0), atom("c2", "C", 40, 0), typed("x", label, 80, 0, extra)],
    [bond("b1", "c1", "c2"), bond("b2", "c2", "x", order)]
  );

  async function rdkitReads(molfile: string): Promise<boolean> {
    const mol = (await ensureRdkit()).get_mol(molfile, JSON.stringify({ removeHs: false }));
    if (!mol) return false;
    mol.delete();
    return true;
  }

  it("writes a typed Me as its carbon (not the dummy) and names no label, like Spin 3D", () => {
    const methyl = ethaneWith("Me");
    const warnings: string[] = [];
    const input = createEngine3dSessionInputFromMolecule(methyl, { warnings });
    expect(molfileAtomRows(input.molfile).map(row => row.symbol)).toEqual(["C", "C", "C"]);
    expect(input.atomIdByMolfileIndex).toEqual(["c1", "c2", "x"]);
    expect(warnings).toEqual([]);
    expect(input.molfile).toBe(serializeEngine3dMolfile(methyl));
    expect(input.molfile).toBe(serializeSpin3dStoredMolfile(methyl));
    expect(input.format).toBe("molfile-v2000");
  });

  it.each([["Ac", "acetyl"], ["Pr", "n-propyl"], ["Ts", "p-toluenesulfonyl (tosyl)"]])(
    "writes a bonded typed %s as the dummy atom (%s), never the element, and names it", (label, group) => {
      const warnings: string[] = [];
      const input = createEngine3dSessionInputFromMolecule(ethaneWith(label), { warnings });
      expect(molfileAtomRows(input.molfile).map(row => row.symbol)).toEqual(["C", "C", "*"]);
      expect(input.atomIdByMolfileIndex).toEqual(["c1", "c2", "x"]);
      expect(warnings).toEqual([expect.stringContaining(
        `Atom label "${label}" stands for a group here (the live structure reads it as the ${group} group, not the element ${label})`)]);
    });

  it("still writes an Ac from a structure file (no labelLiteral) as actinium", () => {
    const fromFile = molecule([atom("c1", "C", 0, 0), atom("c2", "C", 40, 0), atom("x", "Ac", 80, 0)],
      [bond("b1", "c1", "c2"), bond("b2", "c2", "x")]);
    expect(molfileAtomRows(createEngine3dSessionInputFromMolecule(fromFile).molfile).map(row => row.symbol)).toEqual(["C", "C", "Ac"]);
  });

  // Each overfills its one heavy element. Spelled, the explicit valence would be one RDKit refuses (so RDKit's
  // embed would fail and the conformer worker would re-embed on OpenChemLib without a word); sent as "*", with a warning.
  const overfilled: [string, MoleculeObject, string][] = [
    ["NH3 on one bond", ethaneWith("NH3"), "Atom label \"NH3\" puts 4 bonds on N (1 to other atoms + 3 H), more than a neutral N can hold"],
    ["OH2 on one bond", ethaneWith("OH2"), "Atom label \"OH2\" puts 3 bonds on O (1 to other atoms + 2 H), more than a neutral O can hold"],
    ["NH2 with charge -1", ethaneWith("NH2", { formalCharge: -1 }), "Atom label \"NH2\" puts 3 bonds on N (1 to other atoms + 2 H), more than N with charge -1 can hold"],
    ["OH on a double bond", ethaneWith("OH", {}, "double"), "Atom label \"OH\" puts 3 bonds on O (2 to other atoms + 1 H), more than a neutral O can hold"]
  ];

  it.each(overfilled)("sends an overfilled typed label (%s) as the dummy atom with an honest warning", async (_name, drawn, message) => {
    const warnings: string[] = [];
    const input = createEngine3dSessionInputFromMolecule(drawn, { warnings });
    const rows = molfileAtomRows(input.molfile);
    // One molfile atom per drawn atom, in drawn order; the label is the dummy, its neighbours unchanged.
    expect(rows.map(row => row.symbol)).toEqual(["C", "C", "*"]);
    expect(input.atomIdByMolfileIndex).toEqual(drawn.atoms.map(a => a.id));
    expect(warnings).toEqual([expect.stringContaining(message)]);
    expect(warnings[0]).toContain("written as a dummy atom (*)");
    expect(warnings[0]).toContain("Flatten remains blocked until the label is fixed.");
    expect(warnings.join(" ")).not.toMatch(/RDKit|unavailable|OpenChemLib/i);
    // Spin 3D writes the very same text.
    expect(serializeEngine3dMolfile(drawn)).toBe(input.molfile);
    // RDKit reads it (no fallback), and RDKit and the OpenChemLib fallback the conformer worker uses both embed it.
    expect(await rdkitReads(input.molfile)).toBe(true);
    const rdkit = await rdkitGenerate({ molfile: input.molfile, originalAtomCount: drawn.atoms.length }, { seed: 42, optimize: "none" });
    expect(rdkit.embedded.embed.status).toBe("ok");
    expect(rdkit.embedded.mapping.coords3dByOriginalAtom).toHaveLength(3 * drawn.atoms.length);
    const ocl = await oclGenerate({ molfile: input.molfile, originalAtomCount: drawn.atoms.length }, { seed: 42, optimize: "none" });
    expect(ocl.embedded.embed.status).toBe("ok");
    expect(ocl.embedded.mapping.coords3dByOriginalAtom).toHaveLength(3 * drawn.atoms.length);
  });

  it("counts a radical as a radical, never as a bond to another atom, and tells the user to fix a label the canvas flags too", async () => {
    const warnings: string[] = [];
    const radical = ethaneWith("CH3", { markRadicals: 1 });
    const molfile = serializeEngine3dMolfile(radical, warnings);
    expect(molfileAtomRows(molfile).map(row => row.symbol)).toEqual(["C", "C", "*"]);
    expect(await rdkitReads(molfile)).toBe(true);
    expect(warnings).toEqual(['Atom label "CH3" puts 4 bonds on C (1 to other atoms + 3 H) and carries 1 radical, more than a neutral C ' +
      "can hold; written as a dummy atom (*), so the 3D engine places it without its hydrogens. Fix the label or its charge to model it. " +
      "Flatten remains blocked until the label is fixed."]);
    // Two radicals: still one bond to another atom.
    const two: string[] = [];
    serializeEngine3dMolfile(ethaneWith("NH2", { markRadicals: 2 }), two);
    expect(two).toEqual([expect.stringMatching(/^Atom label "NH2" puts 3 bonds on N \(1 to other atoms \+ 2 H\) and carries 2 radicals, more than a neutral N can hold;/)]);
  });

  it("the overfilled labels' storage spelling alone is a molfile RDKit refuses (why they go as the dummy)", async () => {
    for (const [, drawn] of overfilled) {
      expect(await rdkitReads(serializeSpin3dStoredMolfile(drawn))).toBe(false);
    }
  });

  it("leaves a typed label that fits its element spelled: OH, NH2, NH3 with charge +1", async () => {
    const cases: [MoleculeObject, string][] = [
      [ethaneWith("OH"), "O"], [ethaneWith("NH2"), "N"], [ethaneWith("NH3", { formalCharge: 1 }), "N"]
    ];
    for (const [drawn, symbol] of cases) {
      const warnings: string[] = [];
      const molfile = serializeEngine3dMolfile(drawn, warnings);
      expect(molfileAtomRows(molfile).map(row => row.symbol)).toEqual(["C", "C", symbol]);
      expect(warnings).toEqual([]);
      expect(await rdkitReads(molfile)).toBe(true);
    }
  });

  it("gives the OpenChemLib fallback each new spelling without error, one coordinate per drawn atom", async () => {
    for (const label of ["Me", "Ac", "Pr", "Ts", "OH"]) {
      const drawn = ethaneWith(label);
      const molfile = serializeEngine3dMolfile(drawn);
      const result = await oclGenerate({ molfile, originalAtomCount: drawn.atoms.length }, { seed: 42, optimize: "none" });
      expect(result.embedded.embed.status, label).toBe("ok");
      expect(result.embedded.mapping.coords3dByOriginalAtom, label).toHaveLength(3 * drawn.atoms.length);
      expect(Array.from(result.embedded.mapping.coords3dByOriginalAtom).every(Number.isFinite), label).toBe(true);
    }
  });

  // ---------------------------------------------------------------------------------------------
  // A dative (dashed) bond: V2000 writes it as single, so it counts 1 toward the spelled valence
  // ---------------------------------------------------------------------------------------------

  const dashed = (id: string, fromAtomId: string, toAtomId: string): MoleculeBond =>
    ({ ...bond(id, fromAtomId, toAtomId), display: { bondStyle: "dashed" } } as MoleculeBond);
  /** CH3-CH2→X, X typed, the C-X bond dative (dashed). */
  const ethaneDativeTo = (label: string) => molecule(
    [atom("c1", "C", 0, 0), atom("c2", "C", 40, 0), typed("x", label, 80, 0)],
    [bond("b1", "c1", "c2"), dashed("b2", "c2", "x")]
  );
  /** CH3-B←NH3: a typed NH3 on a dative bond to boron, a partner that is neither carbon nor a metal. */
  const methylboraneAmmonia = () => molecule([atom("c1", "C", 0, 0), atom("b", "B", 40, 0), typed("x", "NH3", 80, 0)],
    [bond("b1", "c1", "b"), dashed("b2", "b", "x")]);

  /** RDKit embeds `molfile` itself (no OpenChemLib), one coordinate triple per drawn atom. */
  async function rdkitEmbeds(molfile: string, atomCount: number) {
    expect(await rdkitReads(molfile)).toBe(true);
    const rdkit = await rdkitGenerate({ molfile, originalAtomCount: atomCount }, { seed: 42, optimize: "none" });
    expect(rdkit.embedded.embed.status).toBe("ok");
    expect(rdkit.embedded.engine.name).toBe("rdkit-wasm");
    expect(rdkit.embedded.mapping.coords3dByOriginalAtom).toHaveLength(3 * atomCount);
  }

  it("sends a typed NH3 on a dative bond to a carbon as the dummy atom, named, in a molfile RDKit reads and embeds", async () => {
    const drawn = ethaneDativeTo("NH3");
    const warnings: string[] = [];
    const molfile = serializeEngine3dMolfile(drawn, warnings);
    // Spelled, N would carry valence 4 (3 H + the dative bond written as single): RDKit refuses that file.
    expect(molfileAtomRows(serializeSpin3dStoredMolfile(drawn))[2]).toEqual({ symbol: "N", valence: 4 });
    expect(await rdkitReads(serializeSpin3dStoredMolfile(drawn))).toBe(false);
    expect(molfileAtomRows(molfile).map(row => row.symbol)).toEqual(["C", "C", "*"]);
    expect(warnings).toContain('Atom label "NH3" puts 4 bonds on N (1 dative bond + 3 H), more than a neutral N can hold once the ' +
      "3D engine's molfile writes its dative bond as single; written as a dummy atom (*), so the 3D engine places it without its hydrogens.");
    // Spin 3D can flatten this drawing (`supportedDativeContact`), so nothing says it is blocked.
    expect(warnings.join(" ")).not.toContain("Flatten remains blocked");
    // The canvas does not flag a dative NH3, so the warning gives no "fix the label" advice; the writer's dative note stays.
    expect(warnings.join(" ")).not.toContain("Fix the label");
    expect(warnings).toContainEqual(expect.stringContaining("V2000 has no coordination bond type"));
    expect(createEngine3dSessionInputFromMolecule(drawn).molfile).toBe(molfile);
    await rdkitEmbeds(molfile, drawn.atoms.length);
  });

  it("sends a typed NH3 on a dative bond to boron (no metal) as the dummy atom, named, in a molfile RDKit reads and embeds", async () => {
    const drawn = methylboraneAmmonia();
    const warnings: string[] = [];
    const molfile = serializeEngine3dMolfile(drawn, warnings);
    expect(await rdkitReads(serializeSpin3dStoredMolfile(drawn))).toBe(false);
    expect(molfileAtomRows(molfile).map(row => row.symbol)).toEqual(["C", "B", "*"]);
    expect(warnings).toContain('Atom label "NH3" puts 4 bonds on N (1 dative bond + 3 H), more than a neutral N can hold once the ' +
      "3D engine's molfile writes its dative bond as single; written as a dummy atom (*), so the 3D engine places it without its hydrogens.");
    // Spin 3D can flatten this drawing (`supportedDativeContact`), so nothing says it is blocked.
    expect(warnings.join(" ")).not.toContain("Flatten remains blocked");
    expect(createEngine3dSessionInputFromMolecule(drawn).molfile).toBe(molfile);
    await rdkitEmbeds(molfile, drawn.atoms.length);
  });

  it("keeps a typed label that fits with its dative bond spelled (NH2 on a dative bond is N, valence 3)", async () => {
    const drawn = ethaneDativeTo("NH2");
    const warnings: string[] = [];
    const molfile = serializeEngine3dMolfile(drawn, warnings);
    expect(molfileAtomRows(molfile)[2]).toEqual({ symbol: "N", valence: 3 });
    expect(warnings.join(" ")).not.toMatch(/Atom label/);
    await rdkitEmbeds(molfile, drawn.atoms.length);
  });

  // The exact text sent before Spin 3D could flatten these drawings (e9aa2cd3), written out: V2000, the label "*",
  // the dashed bond a plain single. Leaving the bond out of the stored copy must never reach the engine.
  it.each<[string, string, boolean, boolean, string[]]>([
    ["NH3", "C", true, false, [
      "",
      "  ChemDraft",
      "",
      "  5  4  0  0  0  0  0  0  0  0999 V2000",
      "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "   40.0000  -20.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "   80.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "  120.0000  -20.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "  160.0000    0.0000    0.0000 *   0  0  0  0  0  0  0  0  0  0  0  0",
      "  1  2  1  0  0  0  0",
      "  2  3  2  0  0  0  0",
      "  3  4  1  0  0  0  0",
      "  5  4  1  0  0  0  0",
      "M  END",
      ""
    ]],
    ["NH3", "C", false, false, [
      "",
      "  ChemDraft",
      "",
      "  5  4  0  0  0  0  0  0  0  0999 V2000",
      "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "   40.0000  -20.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "   80.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "  120.0000  -20.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "  160.0000    0.0000    0.0000 *   0  0  0  0  0  0  0  0  0  0  0  0",
      "  1  2  1  0  0  0  0",
      "  2  3  2  0  0  0  0",
      "  3  4  1  0  0  0  0",
      "  4  5  1  0  0  0  0",
      "M  END",
      ""
    ]],
    ["OH2", "B", true, false, [
      "",
      "  ChemDraft",
      "",
      "  5  4  0  0  0  0  0  0  0  0999 V2000",
      "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "   40.0000  -20.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "   80.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "  120.0000  -20.0000    0.0000 B   0  0  0  0  0  0  0  0  0  0  0  0",
      "  160.0000    0.0000    0.0000 *   0  0  0  0  0  0  0  0  0  0  0  0",
      "  1  2  1  0  0  0  0",
      "  2  3  2  0  0  0  0",
      "  3  4  1  0  0  0  0",
      "  5  4  1  0  0  0  0",
      "M  END",
      ""
    ]],
    ["BH3", "N", false, false, [
      "",
      "  ChemDraft",
      "",
      "  5  4  0  0  0  0  0  0  0  0999 V2000",
      "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "   40.0000  -20.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "   80.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "  120.0000  -20.0000    0.0000 N   0  0  0  0  0  0  0  0  0  0  0  0",
      "  160.0000    0.0000    0.0000 *   0  0  0  0  0  0  0  0  0  0  0  0",
      "  1  2  1  0  0  0  0",
      "  2  3  2  0  0  0  0",
      "  3  4  1  0  0  0  0",
      "  4  5  1  0  0  0  0",
      "M  END",
      ""
    ]],
    ["NH3", "O", true, true, [
      "",
      "  ChemDraft",
      "",
      "  6  5  0  0  0  0  0  0  0  0999 V2000",
      "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "   40.0000  -20.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "   80.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0",
      "  120.0000  -20.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0",
      "  160.0000    0.0000    0.0000 *   0  0  0  0  0  0  0  0  0  0  0  0",
      "    0.0000  -40.0000    0.0000 *   0  0  0  0  0  0  0  0  0  0  0  0",
      "  1  2  1  0  0  0  0",
      "  2  3  2  0  0  0  0",
      "  3  4  1  0  0  0  0",
      "  5  4  1  0  0  0  0",
      "  6  1  1  0  0  0  0",
      "M  END",
      ""
    ]]
  ])("sends CH3-CH=CH-P with a typed %s on P=%s byte for byte as before (donor %s, second label %s)", (label, partner, donor, second, golden) => {
    const drawn = molecule(
      [atom("c1", "C", 0, 0), atom("c2", "C", 40, 20), atom("c3", "C", 80, 0), atom("p", partner, 120, 20), typed("x", label, 160, 0),
        ...(second ? [typed("y", "NH3", 0, 40)] : [])],
      [bond("b1", "c1", "c2"), bond("b2", "c2", "c3", "double"), bond("b3", "c3", "p"),
        donor ? dashed("b4", "x", "p") : dashed("b4", "p", "x"), ...(second ? [dashed("b5", "y", "c1")] : [])]
    );
    const warnings: string[] = [];
    const input = createEngine3dSessionInputFromMolecule(drawn, { warnings });
    expect(input.molfile).toBe(golden.join("\n"));
    expect(input.format).toBe("molfile-v2000");
    expect(molfileAtomRows(input.molfile).filter(row => row.symbol === "*")).toHaveLength(second ? 2 : 1);
    // Only a drawing Spin 3D can flatten drops the "blocked" sentence.
    expect(warnings.join(" ").includes("Flatten remains blocked until the label is fixed.")).toBe(second);
  });

  it("refuses an unknown-order bond, as before", () => {
    const unknown = molecule([atom("c1", "C", 0, 0), atom("c2", "C", 40, 0)], [bond("b1", "c1", "c2", "unknown")]);
    expect(() => createEngine3dSessionInputFromMolecule(unknown)).toThrow(UnknownBondOrderError);
  });
});
