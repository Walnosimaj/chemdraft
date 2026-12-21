import { describe, expect, it } from "vitest";
import {
  MoleculeObjectSchema,
  createCustomPageLayout,
  createEmptyDocument,
  type ChemDraftDocument,
  type DocumentPage,
  type MoleculeObject
} from "@chemdraft/chem-core";
import peptide from "./__fixtures__/peptide-57.chemdraft.json";
import pyridinium from "./fixtures/pyridinium.json";
import blueBox from "./fixtures/blue-box.json";
import oxathiazinane from "./fixtures/oxathiazinane.json";
import toluene from "./fixtures/toluene.json";
import { boldBondFixture } from "./boldBond.fixture";
import {
  isDefaultCenteredDoubleBond,
  planPageSvgRender,
  renderedDoubleBondSide,
  type PageSvgFragment,
  type PageSvgRenderPlan
} from "./index";
import { bondEndsFastPathWorkForTesting, plannedBondStrokes, setBondEndsFastPathForTesting } from "./testing";

// The drawing's exact fast paths (`bondEndsFastPath.ts`) must draw byte for byte what the full computation
// draws: every case below is planned both ways, from fresh copies so no plan cache answers either, and compared
// as geometry (deep-equal plans and bond strokes) and as SVG text.

function svgText(fragment: PageSvgFragment): string {
  if (fragment.kind === "text") return fragment.text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const attrs = Object.entries(fragment.attrs)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([name, value]) => ` ${name}="${String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"`)
    .join("");
  return `<${fragment.tag} data-key="${fragment.key}"${attrs}>${fragment.children.map(svgText).join("")}</${fragment.tag}>`;
}

interface Drawn {
  plan: PageSvgRenderPlan;
  svg: string;
  strokes: ReturnType<typeof plannedBondStrokes>[];
  sides: (string | undefined)[][];
  centred: boolean[][];
}

function draw(page: DocumentPage, fast: boolean): Drawn {
  const restore = setBondEndsFastPathForTesting(fast);
  try {
    // A fresh copy: the molecule plan cache is keyed by object identity, and so are the fast path's indices.
    const copy = structuredClone(page);
    const plan = planPageSvgRender(copy);
    const molecules = copy.objects.filter((object): object is MoleculeObject => object.type === "molecule");
    return {
      plan,
      svg: plan.fragments.map(svgText).join("\n"),
      strokes: molecules.map((molecule) => plannedBondStrokes(molecule)),
      sides: molecules.map((molecule) => molecule.bonds.map((bond) => renderedDoubleBondSide(molecule, bond))),
      centred: molecules.map((molecule) => molecule.bonds.map((bond) => isDefaultCenteredDoubleBond(molecule, bond)))
    };
  } finally {
    restore();
  }
}

function expectSameDrawing(page: DocumentPage): Drawn {
  const full = draw(page, false);
  const fast = draw(page, true);
  expect(fast.svg).toBe(full.svg);
  expect(fast.plan).toEqual(full.plan);
  expect(fast.strokes).toEqual(full.strokes);
  expect(fast.sides).toEqual(full.sides);
  expect(fast.centred).toEqual(full.centred);
  // And the fast path is stable: a second fast drawing is the same again. It is drawn from another fresh copy, so
  // it builds its indices anew rather than reading the first drawing's (they are keyed by object identity).
  expect(draw(page, true).svg).toBe(full.svg);
  return full;
}

function pageOf(...objects: MoleculeObject[]): DocumentPage {
  const document = createEmptyDocument({ now: "2026-12-20T00:00:00.000Z" });
  const page = document.pages[0]!;
  page.width = 600;
  page.height = 400;
  page.layout = createCustomPageLayout(600, 400, "css-px", { top: 0, right: 0, bottom: 0, left: 0 });
  page.objects = objects;
  return page;
}

type AtomSpec = [string, number, number, Record<string, unknown>?];
type BondSpec = [number, number, ("single" | "double" | "triple" | "aromatic" | "unknown")?, Record<string, unknown>?];

function molecule(id: string, atoms: AtomSpec[], bonds: BondSpec[], style: Record<string, unknown> = {}): MoleculeObject {
  return MoleculeObjectSchema.parse({
    id, type: "molecule", x: 0, y: 0, width: 600, height: 400, structureFormat: "smiles", structure: "C",
    style: { bondLengthPx: 30, bondStrokeWidthPx: 1.6, multipleBondGapPx: 5, ...style },
    atoms: atoms.map(([element, x, y, extra], index) => ({ id: `a${index}`, element, x, y, ...extra })),
    bonds: bonds.map(([from, to, order = "single", extra], index) => ({
      id: `b${index}`, fromAtomId: `a${from}`, toAtomId: `a${to}`, order, ...extra
    }))
  });
}

const h = 15 * Math.sqrt(3);
const hexagon = (cx: number, cy: number): [number, number][] =>
  [[cx, cy - 30], [cx + h, cy - 15], [cx + h, cy + 15], [cx, cy + 30], [cx - h, cy + 15], [cx - h, cy - 15]];
const ringBonds = (offset: number, orders: BondSpec[2][] = []): BondSpec[] =>
  [0, 1, 2, 3, 4, 5].map((index) => [offset + index, offset + (index + 1) % 6, orders[index] ?? "single"]);

function labelledMolecules(): Record<string, MoleculeObject> {
  const ring = hexagon(100, 100);
  return {
    // Exocyclic C=O on a ring (a bridge: drawn centred) beside endocyclic C=N (not a bridge).
    ketoPyridine: molecule("keto-pyridine", [
      ...ring.map(([x, y], index): AtomSpec => [index === 3 ? "N" : "C", x, y]),
      ["O", ring[0]![0], ring[0]![1] - 30]
    ], [...ringBonds(0, ["single", "double", "double", "single", "double", "single"]), [0, 6, "double"]]),
    // Charges, isotopes, explicit sides, a group label and an unlabelled carbon chain.
    chargedIsotopes: molecule("charged-isotopes", [
      ["C", 200, 200], ["O", 226, 185, { formalCharge: -1 }], ["O", 226, 215], ["C", 174, 185, { isotope: 13 }],
      ["N", 148, 200, { formalCharge: 1 }], ["C", 122, 185], ["C", 96, 200, { isotope: 14 }],
      ["N", 70, 185, { isotope: 15 }], ["OMe", 70, 155], ["S", 260, 230, { formalCharge: 1 }], ["O", 286, 245]
    ], [[0, 1], [0, 2, "double"], [0, 3], [3, 4], [4, 5], [5, 6, "double", { display: { doubleBondSide: "center" } }],
      [6, 7], [7, 8], [2, 9], [9, 10, "double"]]),
    // Every bond style around labelled and unlabelled ends, with explicit and automatic sides.
    styles: molecule("styles", [
      ["C", 300, 100], ["C", 326, 85], ["C", 352, 100], ["N", 378, 85], ["C", 404, 100], ["O", 430, 85],
      ["C", 300, 130], ["Cl", 274, 145], ["C", 326, 145], ["C", 352, 160], ["N", 352, 190], ["C", 404, 130]
    ], [[0, 1, "single", { display: { bondStyle: "dashed" } }], [1, 2, "double", { display: { doubleBondSide: "left" } }],
      [2, 3, "single", { display: { bondStyle: "hashed" } }], [3, 4, "double", { display: { doubleBondSide: "automatic" } }],
      [4, 5, "single", { display: { bondStyle: "wedge" } }], [0, 6, "single", { display: { bondStyle: "bold" } }],
      [6, 7, "single", { display: { bondStyle: "wavy" } }], [6, 8, "double", { stereo: "either" }],
      [8, 9, "aromatic"], [9, 10, "triple"], [4, 11, "unknown"]]),
    // Two fragments in one object, each with a terminal heteroatom double bond (N=N, S=O) and a C=O.
    fragments: molecule("fragments", [
      ["C", 450, 250], ["O", 476, 235], ["N", 424, 235], ["N", 398, 250], ["C", 372, 235],
      ["S", 450, 320], ["O", 476, 335], ["C", 424, 335], ["O", 424, 365]
    ], [[0, 1, "double"], [0, 2], [2, 3, "double"], [3, 4], [5, 6, "double"], [5, 7], [7, 8, "double"]]),
    // A dashed ring with a centred double and depth weights, as Spin 3D draws it.
    depthRing: molecule("depth-ring", [
      ...hexagon(100, 300).map(([x, y]): AtomSpec => ["C", x, y]), ["O", 100, 240]
    ], [...ringBonds(0, ["double", "single", "double", "single", "double", "single"]).map(([from, to, order], index): BondSpec =>
      [from, to, order, { display: { depthWeight: index / 6, ...(index === 3 ? { bondStyle: "dashed" } : {}) } }]),
    [0, 6, "double", { display: { depthWeight: 0.9 } }]], { bondLineCap: "round" })
  };
}

/** Shapes a valid schema refuses but a page in memory can hold: the fast path must not change what they draw. */
function irregularMolecules(): Record<string, MoleculeObject> {
  const base = () => molecule("irregular", [
    ["C", 100, 100], ["O", 126, 85], ["C", 74, 85], ["C", 48, 100], ["N", 22, 85]
  ], [[0, 1, "double"], [0, 2], [2, 3], [3, 4, "double"]]);
  const parallel = base();
  parallel.bonds = [...parallel.bonds, { id: "b-parallel", fromAtomId: "a0", toAtomId: "a1", order: "single" }];
  const selfLoop = base();
  selfLoop.bonds = [...selfLoop.bonds, { id: "b-loop", fromAtomId: "a2", toAtomId: "a2", order: "single" }];
  const duplicateBondId = base();
  duplicateBondId.bonds = [...duplicateBondId.bonds, { id: "b0", fromAtomId: "a1", toAtomId: "a3", order: "single" }];
  const duplicateAtomId = base();
  duplicateAtomId.atoms = [...duplicateAtomId.atoms, { ...duplicateAtomId.atoms[1]!, element: "S", x: 140, y: 120 }];
  const missingAtom = base();
  missingAtom.bonds = [...missingAtom.bonds, { id: "b-missing", fromAtomId: "a3", toAtomId: "a-gone", order: "double" }];
  const closedRing = base();
  closedRing.bonds = [...closedRing.bonds, { id: "b-close", fromAtomId: "a1", toAtomId: "a4", order: "single" }];
  return { parallel, selfLoop, duplicateBondId, duplicateAtomId, missingAtom, closedRing };
}

function peptidePage(): DocumentPage {
  return structuredClone((peptide as unknown as ChemDraftDocument).pages[0]!);
}

/** The molecule as the Spin 3D overlay plans it mid-drag: turned, stereo styles dropped, depth weights set. */
function spunPeptidePage(turn: number): DocumentPage {
  const page = peptidePage();
  const object = page.objects[0] as MoleculeObject;
  const cx = object.atoms.reduce((sum, atom) => sum + atom.x, 0) / object.atoms.length;
  const cy = object.atoms.reduce((sum, atom) => sum + atom.y, 0) / object.atoms.length;
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  page.objects = [{
    ...object,
    atoms: object.atoms.map((atom) => ({ ...atom, x: cx + (atom.x - cx) * c - (atom.y - cy) * s, y: cy + (atom.x - cx) * s + (atom.y - cy) * c })),
    bonds: object.bonds.map((bond, index) => ({ ...bond, display: { ...bond.display, bondStyle: undefined, depthWeight: ((index * 7) % 10) / 10 } }))
  }];
  return page;
}

describe("the drawing's exact fast paths", () => {
  it("draw the 438-atom peptide exactly as the full computation does, bond by bond", () => {
    const page = peptidePage();
    const object = page.objects[0] as MoleculeObject;
    expect(object.atoms).toHaveLength(438);
    const drawn = expectSameDrawing(page);
    // The shortcuts are exercised: centred carbonyls and unlabelled carbon joins are drawn.
    expect(drawn.centred[0]!.filter(Boolean).length).toBeGreaterThan(20);
    expect(drawn.svg).toContain("native-carbon-junction");
    // Every bond's own layer is drawn, and identically.
    const layers = (plan: PageSvgRenderPlan) => {
      const byBondId = new Map<string, string>();
      const visit = (fragment: PageSvgFragment) => {
        if (fragment.kind !== "element") return;
        const bondId = fragment.attrs["data-bond-layer-id"];
        if (typeof bondId === "string") byBondId.set(bondId, svgText(fragment));
        fragment.children.forEach(visit);
      };
      plan.fragments.forEach(visit);
      return byBondId;
    };
    const fullLayers = layers(drawn.plan);
    const fastLayers = layers(draw(page, true).plan);
    expect(fullLayers.size).toBe(object.bonds.length);
    for (const bond of object.bonds) expect(fastLayers.get(bond.id), bond.id).toBe(fullLayers.get(bond.id));
  }, 30_000);

  it("draw the peptide mid-spin exactly as the full computation does", () => {
    for (const turn of [0.3, 1.7, 3.1]) expectSameDrawing(spunPeptidePage(turn));
  }, 60_000);

  it.each(Object.entries(labelledMolecules()))("draw %s exactly as the full computation does", (_name, object) => {
    expectSameDrawing(pageOf(object));
  });

  it.each(Object.entries(irregularMolecules()))("draw the irregular %s molecule exactly as the full computation does", (_name, object) => {
    expectSameDrawing(pageOf(object));
  });

  it.each(Object.entries({ pyridinium, "blue-box": blueBox, oxathiazinane, toluene }))(
    "draw the %s fixture exactly as the full computation does", (_name, document) => {
      expectSameDrawing((document as unknown as ChemDraftDocument).pages[0]!);
    });

  it.each(["ring", "double", "chain", "ibuprofen"] as const)("draw the bold %s fixture exactly as the full computation does", (kind) => {
    expectSameDrawing(boldBondFixture(kind).document.pages[0]!);
  });

  it("never answers from a stale bond list: closing a ring un-centres the carbonyl in both paths", () => {
    const open = labelledMolecules().fragments;
    const before = expectSameDrawing(pageOf(open));
    const closed: MoleculeObject = { ...open, bonds: [...open.bonds, { id: "b-close", fromAtomId: "a1", toAtomId: "a4", order: "single" }] };
    const after = expectSameDrawing(pageOf(closed));
    expect(before.centred[0]![0]).toBe(true);
    expect(after.centred[0]![0]).toBe(false);
  });

  // #655 b r27 review: the shared bridge set answers `isDefaultCenteredDoubleBond` only for the list's own bond (the
  // bond with that id in the list joining the same two atoms); any other bond takes the walk, both ways alike.
  describe("isDefaultCenteredDoubleBond's bridge set", () => {
    /** Each bond's answer both ways, and how many the bridge set gave in the fast way. */
    const answers = (object: MoleculeObject, bonds: MoleculeObject["bonds"]) => {
      const both = [false, true].map((fast) => {
        const restore = setBondEndsFastPathForTesting(fast);
        try {
          // A fresh copy, so no index built for another list answers.
          const copy = structuredClone(object);
          const before = bondEndsFastPathWorkForTesting().centredByBridgeSet;
          const centred = bonds.map((bond) => isDefaultCenteredDoubleBond(copy, bond));
          return { centred, bySet: bondEndsFastPathWorkForTesting().centredByBridgeSet - before };
        } finally {
          restore();
        }
      });
      return { full: both[0]!, fast: both[1]! };
    };

    /** Two fused six-membered rings sharing the bond a0-a1, drawn double, with `shared` at a1 (C=N or C=O there). */
    const fused = (shared: "N" | "O") => {
      const left = hexagon(100, 100);
      const right = hexagon(100 + 2 * h, 100);
      // The right ring shares the left ring's a1 (its corner 5) and a2 (its corner 4).
      const atoms: AtomSpec[] = [
        ...left.map(([x, y], index): AtomSpec => [index === 1 ? shared : "C", x, y]),
        ...[right[0]!, right[1]!, right[2]!, right[3]!].map(([x, y]): AtomSpec => ["C", x, y])
      ];
      return molecule(`fused-${shared}`, atoms, [
        [1, 2, "double"], [2, 3], [3, 4, "double"], [4, 5], [5, 0, "double"], [0, 1],
        [1, 6], [6, 7, "double"], [7, 8], [8, 9, "double"], [9, 2]
      ]);
    };

    it.each(["N", "O"] as const)("draws a C=%s double on the bond two fused rings share as the walk does: not centred, from the set", (shared) => {
      const object = fused(shared);
      const sharedBond = object.bonds[0]!;
      expect([sharedBond.fromAtomId, sharedBond.toAtomId]).toEqual(["a1", "a2"]);
      expectSameDrawing(pageOf(object));
      const { full, fast } = answers(object, object.bonds);
      expect(fast.centred).toEqual(full.centred);
      // On both rings: another path joins its atoms, so it is not drawn centred.
      expect(full.centred[0]).toBe(false);
      // The fast way answered the C=X double from the set (the shortcut ran; a C=C double is decided before it); the
      // full way never did.
      expect(fast.bySet).toBe(1);
      expect(full.bySet).toBe(0);
    });

    it("answers a bond not in the list, or one whose id the list gives to other atoms, by the walk, as the full way does", () => {
      // Each of the first two is a bond the set, read by id alone, once answered wrongly.
      const fragments = labelledMolecules().fragments;
      const ketoPyridine = labelledMolecules().ketoPyridine;
      const carbonyl = ketoPyridine.bonds.find((bond) => bond.fromAtomId === "a0" && bond.toAtomId === "a6")!;
      expect(carbonyl.order).toBe("double");
      const cases: [MoleculeObject, MoleculeObject["bonds"][number], boolean, number][] = [
        // Not in the list: a C=O from one fragment's carbon to the other's oxygen. No path joins them, so the walk
        // centres it; an unknown id is no bridge in the set, which would not.
        [fragments, { id: "b-not-listed", fromAtomId: "a0", toAtomId: "a6", order: "double" }, true, 0],
        // The ring's C=N between a2 and a3, under the exocyclic carbonyl's id: the ring joins its atoms, so the walk
        // does not centre it; the carbonyl's id is a bridge in the set, which would.
        [ketoPyridine, { ...carbonyl, fromAtomId: "a3", toAtomId: "a2" }, false, 0],
        // Not in the list: the carbonyl again under a new id, beside the listed one, which joins its atoms.
        [ketoPyridine, { ...carbonyl, id: "b-again" }, false, 0],
        // The list's own carbonyl, its ends written the other way round: the same bond, which the set answers.
        [ketoPyridine, { ...carbonyl, fromAtomId: carbonyl.toAtomId, toAtomId: carbonyl.fromAtomId }, true, 1]
      ];
      for (const [object, bond, centred, bySet] of cases) {
        const { full, fast } = answers(object, [bond]);
        expect(full.centred, bond.id).toEqual([centred]);
        expect(fast.centred, bond.id).toEqual([centred]);
        expect(fast.bySet, `${bond.id}: answered by the set`).toBe(bySet);
        expect(full.bySet, bond.id).toBe(0);
      }
    });
  });
});
