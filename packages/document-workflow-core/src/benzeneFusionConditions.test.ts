// Job pk-b-02: the pure detection of what keeps a fused ring from being a benzene.
import { describe, expect, it } from "vitest";
import type { MoleculeAtom, MoleculeBond, MoleculeObject } from "@chemdraft/chem-core";
import {
  benzeneFusionConditions,
  benzeneFusionIsBenzene,
  benzeneFusionRingAlternates,
  benzeneFusionStatusText,
  benzeneFusionStatusTexts
} from "./benzeneFusionConditions";

type AtomSpec = [id: string, element?: string, extra?: Partial<MoleculeAtom>];
type BondSpec = [from: string, to: string, order?: MoleculeBond["order"], extra?: Partial<MoleculeBond>];

function graph(atoms: AtomSpec[], bonds: BondSpec[]): MoleculeObject {
  return {
    id: "m",
    type: "molecule",
    atoms: atoms.map(([id, element = "C", extra = {}], index) => ({ id, element, x: index * 10, y: 0, formalCharge: 0, ...extra })),
    bonds: bonds.map(([fromAtomId, toAtomId, order = "single", extra = {}], index) => ({ id: `b${index}`, fromAtomId, toAtomId, order, ...extra }))
  } as unknown as MoleculeObject;
}

const ring = ["r0", "r1", "r2", "r3", "r4", "r5"];
const ringAtoms = (elements: Partial<Record<string, string>> = {}): AtomSpec[] => ring.map((id) => [id, elements[id] ?? "C"]);
/** The six ring bonds in ring order with the given orders. */
const ringBonds = (orders: MoleculeBond["order"][]): BondSpec[] => ring.map((id, index) => [id, ring[(index + 1) % 6]!, orders[index]]);
const kekule: MoleculeBond["order"][] = ["double", "single", "double", "single", "double", "single"];

describe("benzeneFusionConditions", () => {
  it("finds nothing on a Kekulé benzene, which alternates and is a benzene", () => {
    const molecule = graph(ringAtoms(), ringBonds(kekule));
    expect(benzeneFusionConditions(molecule, ring)).toEqual([]);
    expect(benzeneFusionRingAlternates(molecule, ring)).toBe(true);
    expect(benzeneFusionIsBenzene(molecule, ring)).toBe(true);
    expect(benzeneFusionStatusText(molecule, ring)).toBeUndefined();
  });

  it("names an sp3 ring carbon", () => {
    const molecule = graph(ringAtoms(), ringBonds(["double", "single", "double", "single", "single", "single"]));
    expect(benzeneFusionConditions(molecule, ring)).toEqual([
      { kind: "sp3-carbon", atomId: "r4" },
      { kind: "sp3-carbon", atomId: "r5" }
    ]);
    expect(benzeneFusionStatusText(molecule, ring)).toBe(benzeneFusionStatusTexts["sp3-carbon"]);
  });

  it("names a ring heteroatom even when the ring alternates (pyridine)", () => {
    const molecule = graph(ringAtoms({ r3: "N" }), ringBonds(kekule));
    expect(benzeneFusionConditions(molecule, ring)).toEqual([{ kind: "ring-heteroatom", atomId: "r3" }]);
    expect(benzeneFusionIsBenzene(molecule, ring)).toBe(false);
    expect(benzeneFusionStatusText(molecule, ring)).toBe(benzeneFusionStatusTexts["ring-heteroatom"]);
  });

  it("names a dashed (dative) ring bond at both its ends", () => {
    const bonds = ringBonds(kekule);
    bonds[1] = ["r1", "r2", "single", { display: { bondStyle: "dashed" } }];
    const molecule = graph(ringAtoms(), bonds);
    expect(benzeneFusionConditions(molecule, ring)).toEqual([
      { kind: "dashed-ring-bond", atomId: "r1" },
      { kind: "dashed-ring-bond", atomId: "r2" }
    ]);
    expect(benzeneFusionStatusText(molecule, ring)).toBe(benzeneFusionStatusTexts["dashed-ring-bond"]);
  });

  it("names an overfilled ring carbon, counting radical marks and the charge", () => {
    // r0 has its ring double bond and two more bonds: five.
    const overfilled = graph([...ringAtoms(), ["x", "C"], ["y", "C"]], [...ringBonds(kekule), ["r0", "x"], ["r0", "y"]]);
    expect(benzeneFusionConditions(overfilled, ring)).toEqual([{ kind: "overfilled-carbon", atomId: "r0" }]);
    // A carbanion with four bond orders is over its valence of three; so is a radical carbon.
    const marked = (extra: Partial<MoleculeAtom>) => graph(
      [...ringAtoms().map(([id]) => [id, "C", id === "r0" ? extra : {}] as AtomSpec), ["x"]],
      [...ringBonds(kekule), ["r0", "x"]]
    );
    expect(benzeneFusionConditions(marked({ formalCharge: -1 }), ring)).toEqual([{ kind: "overfilled-carbon", atomId: "r0" }]);
    const radicalWithX = marked({ markRadicals: 1 });
    expect(benzeneFusionConditions(radicalWithX, ring)).toEqual([{ kind: "overfilled-carbon", atomId: "r0" }]);
    expect(benzeneFusionStatusText(radicalWithX, ring)).toBe(benzeneFusionStatusTexts["overfilled-carbon"]);
  });

  it("names a charged or radical ring carbon without a double bond", () => {
    const molecule = graph(
      ringAtoms().map(([id]) => [id, "C", id === "r5" ? { formalCharge: 1 } : {}] as AtomSpec),
      ringBonds(["double", "single", "double", "single", "single", "single"])
    );
    expect(benzeneFusionConditions(molecule, ring)).toEqual([
      { kind: "sp3-carbon", atomId: "r4" },
      { kind: "charged-or-radical-carbon", atomId: "r5" }
    ]);
    // The approved order puts the charged string before the sp3 one.
    expect(benzeneFusionStatusText(molecule, ring)).toBe(benzeneFusionStatusTexts["charged-or-radical-carbon"]);
  });

  it("names a double bond pointing out of the ring, also when it lies in a benzenoid ring", () => {
    // r0 and r1 keep their double bonds in a cyclohexadiene (o1..o4): exocyclic.
    const diene = graph(
      [...ringAtoms(), ["o1"], ["o2"], ["o3"], ["o4"]],
      [...ringBonds(["single", "single", "double", "single", "double", "single"]),
        ["r1", "o1", "double"], ["o1", "o2"], ["o2", "o3"], ["o3", "o4"], ["o4", "r0", "double"]]
    );
    expect(benzeneFusionConditions(diene, ring)).toEqual([
      { kind: "exocyclic-double-bond", atomId: "r0" },
      { kind: "exocyclic-double-bond", atomId: "r1" }
    ]);
    // The same with the other ring a benzene (o1=o2, o3=o4 too): naphthalene drawn with the new
    // ring holding two double bonds. Changed in job pk-b-02, master ruling (b): the benzenoid-ring
    // exemption was not intended, so r0 and r1 are exocyclic here too and string 4 shows (was the
    // generic string 7).
    const naphthalene = graph(
      [...ringAtoms(), ["o1"], ["o2"], ["o3"], ["o4"]],
      [...ringBonds(["single", "single", "double", "single", "double", "single"]),
        ["r1", "o1", "double"], ["o1", "o2"], ["o2", "o3", "double"], ["o3", "o4"], ["o4", "r0", "double"]]
    );
    expect(benzeneFusionConditions(naphthalene, ring)).toEqual([
      { kind: "exocyclic-double-bond", atomId: "r0" },
      { kind: "exocyclic-double-bond", atomId: "r1" }
    ]);
    expect(benzeneFusionRingAlternates(naphthalene, ring)).toBe(false);
    expect(benzeneFusionStatusText(naphthalene, ring)).toBe(benzeneFusionStatusTexts["exocyclic-double-bond"]);
    // Job pk-b-02, ruling (b) as narrowed in round 9: the fusion ranking (rank 5) keeps the round-7
    // exemption, so no committed product changes.
    expect(benzeneFusionConditions(naphthalene, ring, { exemptBenzenoidDoubles: true })).toEqual([]);
    expect(benzeneFusionConditions(diene, ring, { exemptBenzenoidDoubles: true })).toHaveLength(2);
  });

  it("names a carbon whose double bond lies in a thiophene ring as exocyclic", () => {
    // Benzo[c]thiophene drawn o-quinoid: r0=t1 and r1=t2 lie in the thiophene ring. Changed in job
    // pk-b-02, master ruling (b): the thiophene exemption was not intended, so both carbons name
    // string 4 (was the generic string 7).
    const molecule = graph(
      [...ringAtoms(), ["t1"], ["s", "S"], ["t2"]],
      [...ringBonds(["single", "single", "double", "single", "double", "single"]),
        ["r0", "t1", "double"], ["t1", "s"], ["s", "t2"], ["t2", "r1", "double"]]
    );
    expect(benzeneFusionConditions(molecule, ring)).toEqual([
      { kind: "exocyclic-double-bond", atomId: "r0" },
      { kind: "exocyclic-double-bond", atomId: "r1" }
    ]);
    expect(benzeneFusionStatusText(molecule, ring)).toBe(benzeneFusionStatusTexts["exocyclic-double-bond"]);
    // Job pk-b-02, ruling (b) as narrowed in round 9: the ranking still exempts the thiophene ring.
    expect(benzeneFusionConditions(molecule, ring, { exemptBenzenoidDoubles: true })).toEqual([]);
  });

  it("never calls a ring with a triple, unknown or cumulated bond a benzene", () => {
    const aryne = graph(ringAtoms(), ringBonds(["triple", "single", "double", "single", "double", "single"]));
    expect(benzeneFusionConditions(aryne, ring)).toEqual([]);
    expect(benzeneFusionIsBenzene(aryne, ring)).toBe(false);
    expect(benzeneFusionStatusText(aryne, ring)).toBe(benzeneFusionStatusTexts["not-benzene"]);
    const unknown = graph(ringAtoms(), ringBonds(["unknown", "single", "double", "single", "double", "single"]));
    expect(benzeneFusionIsBenzene(unknown, ring)).toBe(false);
    const cumulene = graph(ringAtoms(), ringBonds(["double", "double", "single", "double", "single", "single"]));
    expect(benzeneFusionRingAlternates(cumulene, ring)).toBe(false);
  });

  it("shows the first true string in the approved order, whatever the ring order", () => {
    // r1 sp3, r3 nitrogen, r4 overfilled: overfilled wins, then the heteroatom.
    const molecule = graph(
      [...ringAtoms({ r3: "N" }), ["x"], ["y"]],
      [...ringBonds(["single", "single", "double", "single", "double", "double"]), ["r4", "x"], ["r4", "y"]]
    );
    const kinds = benzeneFusionConditions(molecule, ring).map((condition) => condition.kind);
    expect(kinds).toContain("sp3-carbon");
    expect(kinds).toContain("ring-heteroatom");
    expect(kinds).toContain("overfilled-carbon");
    expect(benzeneFusionStatusText(molecule, ring)).toBe(benzeneFusionStatusTexts["overfilled-carbon"]);
  });

  it("has the seven approved strings, exactly", () => {
    expect(Object.values(benzeneFusionStatusTexts)).toEqual([
      "Fused ring is not benzene: a ring carbon has too many bonds. Check the structure.",
      "Fused ring is not benzene: it closes through a dashed (coordination) bond. Check the structure.",
      "Fused ring is not benzene: it passes through an atom that is not carbon. Check the structure.",
      "Fused ring is not benzene: a ring carbon's double bond points out of the ring. Check the structure.",
      "Fused ring is not benzene: a charged or radical ring carbon has no double bond. Check the structure.",
      "Fused ring is not benzene: a ring carbon has no double bond (sp3). Check the structure.",
      "Fused ring is not benzene. Check the structure."
    ]);
  });
});
