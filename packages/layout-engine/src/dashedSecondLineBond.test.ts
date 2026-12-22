import { describe, expect, it } from "vitest";
import { createEmptyDocument, type DocumentObject, type MoleculeBond, type MoleculeObject } from "@chemdraft/chem-core";
import { planPageSvgRender, type PageSvgElementFragment } from "./index";
import { elementFragments } from "./testing";

type BondStyle = NonNullable<MoleculeBond["display"]>["bondStyle"];
type Side = "left" | "right" | "center" | undefined;
const rise = 30 * Math.sqrt(3);

function render(objects: DocumentObject[]): PageSvgElementFragment[] {
  const page = createEmptyDocument().pages[0]!;
  return planPageSvgRender({ ...page, objects }).fragments.flatMap(elementFragments);
}

function withStyle(molecule: MoleculeObject, bondId: string, bondStyle: BondStyle): MoleculeObject {
  return { ...molecule, bonds: molecule.bonds.map(bond => bond.id !== bondId ? bond
    : { ...bond, display: { ...bond.display, ...(bondStyle ? { bondStyle } : {}) } }) };
}

function base(id: string, atoms: MoleculeObject["atoms"], bonds: MoleculeObject["bonds"]): MoleculeObject {
  return { id, type: "molecule", x: 0, y: 0, width: 200, height: 200, rotation: 0, style: {},
    structureFormat: "unknown", structure: "", superatoms: [], rGroups: [], atoms, bonds };
}

/** But-2-ene drawn as a zigzag; `bc` is the double bond. */
function chain(side: Side): MoleculeObject {
  return base("m", [
    { id: "a", element: "C", x: 30, y: 80 + rise, formalCharge: 0 },
    { id: "b", element: "C", x: 60, y: 80, formalCharge: 0 },
    { id: "c", element: "C", x: 120, y: 80, formalCharge: 0 },
    { id: "d", element: "C", x: 150, y: 80 - rise, formalCharge: 0 }
  ], [
    { id: "ab", fromAtomId: "a", toAtomId: "b", order: "single" },
    { id: "bc", fromAtomId: "b", toAtomId: "c", order: "double", ...(side ? { display: { doubleBondSide: side } } : {}) },
    { id: "cd", fromAtomId: "c", toAtomId: "d", order: "single" }
  ]);
}

/** Cyclohexene; `r0` is the ring double bond. */
function ring(): MoleculeObject {
  const atoms = Array.from({ length: 6 }, (_, i) => ({ id: `r${i}`, element: "C", formalCharge: 0,
    x: 100 + 40 * Math.cos((Math.PI / 3) * i), y: 100 + 40 * Math.sin((Math.PI / 3) * i) }));
  return base("ring", atoms, atoms.map((atom, i) => ({ id: `r${i}`, fromAtomId: atom.id, toAtomId: atoms[(i + 1) % 6]!.id,
    order: i === 0 ? "double" as const : "single" as const })));
}

/** Acetaldehyde: a terminal C=O, centered by default. */
function carbonyl(): MoleculeObject {
  return base("carbonyl", [
    { id: "c1", element: "C", x: 40, y: 100, formalCharge: 0 },
    { id: "c2", element: "C", x: 80, y: 100 - 20, formalCharge: 0 },
    { id: "o", element: "O", x: 120, y: 100, formalCharge: 0 }
  ], [
    { id: "cc", fromAtomId: "c1", toAtomId: "c2", order: "single" },
    { id: "co", fromAtomId: "c2", toAtomId: "o", order: "double" }
  ]);
}

const bondLines = (fragments: PageSvgElementFragment[], bondId: string, segment?: string) => fragments.filter(f =>
  f.tag === "line" && String(f.attrs.class).includes("native-bond-line") && f.attrs["data-bond-id"] === bondId &&
  (segment === undefined || f.attrs["data-bond-segment"] === segment));

/** Everything drawn, except the one line that differs and the attributes that name the style. */
function comparable(fragments: PageSvgElementFragment[], bondId: string): unknown[] {
  return fragments
    .filter(f => !(f.attrs["data-bond-id"] === bondId && f.attrs["data-bond-segment"] === "secondary"))
    .map(({ attrs, children: _children, ...fragment }) => {
      const { class: className, "data-bond-style": _style, ...rest } = attrs;
      return { ...fragment, attrs: { ...rest, class: String(className ?? "").replace(/ native-bond-style-\S+/, "") } };
    });
}

function expectOneLineDashed(molecule: MoleculeObject, bondId: string, expectedSide?: string) {
  const plain = render([molecule]);
  const ours = render([withStyle(molecule, bondId, "dashed-second-line")]);
  const both = render([withStyle(molecule, bondId, "dashed")]);
  const primary = bondLines(ours, bondId, "primary");
  const secondary = bondLines(ours, bondId, "secondary");
  expect(primary.length).toBeGreaterThan(0);
  expect(secondary.length).toBeGreaterThan(0);
  if (expectedSide) expect(secondary[0]!.attrs["data-double-bond-side"]).toBe(expectedSide);
  for (const line of primary) expect(line.attrs["stroke-dasharray"]).toBeUndefined();
  for (const line of secondary) {
    expect(line.attrs["stroke-dasharray"]).toMatch(/^\d/);
    expect(line.attrs["stroke-linecap"]).toBe("butt");
    expect(line.attrs.class).toContain("native-bond-style-dashed-second-line");
    expect(line.attrs["data-bond-style"]).toBe("dashed-second-line");
  }
  // The dashed line is fitted exactly as a both-lines-dashed bond's second line.
  const strip = (lines: PageSvgElementFragment[]) => lines.map(line => ({ ...line.attrs, class: undefined, "data-bond-style": undefined }));
  expect(strip(secondary)).toEqual(strip(bondLines(both, bondId, "secondary")));
  // The solid line, its joins and every other ink are exactly the plain double bond's.
  expect(comparable(ours, bondId)).toEqual(comparable(plain, bondId));
  return { ours, plain };
}

describe("double bond with one dashed line", () => {
  it.each([["left", "left"], ["right", "right"], ["center", "center"], [undefined, "left"]] as const)(
    "dashes only the second line of a %s double bond", (side, drawn) => {
      expectOneLineDashed(chain(side), "bc", drawn);
    });

  it("dashes the inner line of a ring double bond", () => {
    const { ours } = expectOneLineDashed(ring(), "r0");
    const [inner] = bondLines(ours, "r0", "secondary");
    const [outer] = bondLines(ours, "r0", "primary");
    const middle = (line: PageSvgElementFragment) => Math.hypot(
      (Number(line.attrs.x1) + Number(line.attrs.x2)) / 2 - 100, (Number(line.attrs.y1) + Number(line.attrs.y2)) / 2 - 100);
    expect(middle(inner!)).toBeLessThan(middle(outer!));
  });

  it("dashes the second line of a terminal C=O, centered by default, and clears the label as a plain double", () => {
    expectOneLineDashed(carbonyl(), "co", "center");
  });

  it("keeps the dash pattern running through a crossing gap", () => {
    const back = withStyle(chain("left"), "bc", undefined);
    const front = base("front", [
      { id: "p", element: "C", x: 90, y: 40, formalCharge: 0 },
      { id: "q", element: "C", x: 90, y: 130, formalCharge: 0 }
    ], [{ id: "pq", fromAtomId: "p", toAtomId: "q", order: "single" }]);
    const ours = render([withStyle(back, "bc", "dashed-second-line"), front]);
    const both = render([withStyle(back, "bc", "dashed"), front]);
    const plain = render([back, front]);
    const secondary = bondLines(ours, "bc", "secondary").filter(line => line.attrs["data-bond-id"] === "bc");
    expect(secondary.length).toBe(2);
    const dashes = (fragments: PageSvgElementFragment[]) => bondLines(fragments, "bc", "secondary")
      .map(line => [line.attrs.x1, line.attrs.x2, line.attrs["stroke-dasharray"]]);
    expect(dashes(ours)).toEqual(dashes(both));
    const solid = (fragments: PageSvgElementFragment[]) => bondLines(fragments, "bc", "primary")
      .map(line => [line.attrs.x1, line.attrs.x2, line.attrs["stroke-dasharray"], line.attrs["stroke-linecap"]]);
    expect(solid(ours)).toEqual(solid(plain));
    expect(solid(ours)).toHaveLength(2);
  });

  it("is ignored on a crossed or non-double bond, which the schema never stores", () => {
    const crossed = chain("left");
    crossed.bonds[1] = { ...crossed.bonds[1]!, stereo: "either" };
    const lines = bondLines(render([withStyle(crossed, "bc", "dashed-second-line")]), "bc");
    expect(lines.length).toBe(2);
    for (const line of lines) expect(line.attrs["stroke-dasharray"]).toBeUndefined();
  });

  it("traces dashes only for the second line in the sketch effect", () => {
    const sketched = (molecule: MoleculeObject): MoleculeObject => ({ ...molecule,
      style: { visualEffects: [{ kind: "sketch", seed: 7, roughness: 0, bowing: 0 }] } });
    const molecule = sketched(chain("left"));
    const count = (style: BondStyle) => {
      const fragments = render([withStyle(molecule, "bc", style)]);
      const sketch = fragments.filter(f => f.attrs.class === "native-molecule-sketch");
      return { ticks: sketch.reduce((sum, f) => sum + (String(f.attrs.d).match(/M/g)?.length ?? 0), 0),
        ink: bondLines(fragments, "bc").map(line => line.attrs["data-bond-segment"]) };
    };
    const plain = count(undefined), ours = count("dashed-second-line"), both = count("dashed");
    expect(ours.ink).toEqual(["primary"]);
    expect(both.ink).toEqual([]);
    expect(plain.ink).toEqual(["primary", "secondary"]);
    expect(ours.ticks).toBeGreaterThan(plain.ticks);
    expect(ours.ticks).toBeLessThan(both.ticks);
  });
});
