// #655 b r15's rule, tested on its own (r16): a letter of a bond's own label that comes within the bond's margin
// shortens the bond (`atomLabelBondEndClearance`), even where the bond's band passes beside the letter rather than
// running into it. So every drawn line, wedge and hash of a bond keeps the margin from the label's glyph ink, and
// the bond is still drawn: a ring bond beside a labelled ring atom, the inner line of a ring double bond, of a chain
// double bond and the side lines of a triple bond next to a label, a wedge and a hashed wedge ending at a label,
// and a bond passing near a neighbouring label that is not its own. One case falls short, a hashed wedge widening
// to a label (half a hash stroke): it is pinned below as a known shortfall until its fix may change a golden. Each case is drawn at every 5 degrees of a
// half turn, so the label's letters meet the bond from every side. ACS 1996 preset: 14.4 pt bonds, 0.6 pt lines,
// 10 pt Arial labels, a 1.6 pt margin; 1 pt is 4/3 document units. Since r17 a line held at its floor (3 pt or 20% of
// the bond since r27; 40% in r18 to r26) may come nearer than the margin, never nearer than half a line width (`expectTrimmed`): a ring
// bond beside a wide "NH" does at r18's floor.

import {
  Acs1996StylePreset,
  createEmptyDocument,
  stylePresetToObjectStyle,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { describe, expect, it } from "vitest";
import {
  atomLabelBondGapPx,
  atomLabelBondMinimumDrawnLength,
  planMoleculeAtomLabels,
  planPageSvgRender,
  type AtomLabelClipShape,
  type LayoutPoint,
  type PageSvgFragment
} from "./index";
import { labelInkShapesOnPage, pointShapeGap, strokeShapesGap, type DrawnBondStroke } from "./chargeSignBondInk.fixture";

const pt = 4 / 3;
const acs = Acs1996StylePreset.drawing;
const L = acs.bondLengthPx;
const margin = atomLabelBondGapPx(acs, acs, acs.atomLabelBondClearancePx);
/** What a measured gap may fall short of the margin by: sampling and rounding, never a real shortfall. */
const tolerance = 0.05 * pt;
const turns = Array.from({ length: 37 }, (_, step) => step * 5);

function molecule(atoms: MoleculeAtom[], bonds: MoleculeBond[]): MoleculeObject {
  return {
    id: "m", type: "molecule", x: 0, y: 0, width: 400, height: 400, rotation: 0,
    structureFormat: "smiles", structure: "", superatoms: [], rGroups: [],
    style: stylePresetToObjectStyle(Acs1996StylePreset), atoms, bonds
  };
}
const atom = (id: string, element: string, point: LayoutPoint, extra: Partial<MoleculeAtom> = {}): MoleculeAtom =>
  ({ id, element, x: point.x, y: point.y, formalCharge: 0, ...extra });
const bond = (id: string, from: string, to: string, order: MoleculeBond["order"] = "single", extra: Partial<MoleculeBond> = {}): MoleculeBond =>
  ({ id, fromAtomId: from, toAtomId: to, order, ...extra });
/** A point `length` from `point` at `degrees` (counter-clockwise from the right, the page's y down). */
const at = (point: LayoutPoint, degrees: number, length = L): LayoutPoint =>
  ({ x: point.x + length * Math.cos((degrees * Math.PI) / 180), y: point.y - length * Math.sin((degrees * Math.PI) / 180) });
const centre = { x: 200, y: 200 };

/** One piece of a bond's drawn ink: a stroked line (butt ends) or a filled polygon. */
type DrawnInk = { bondId: string; stroke: DrawnBondStroke; hash: boolean } | { bondId: string; polygon: LayoutPoint[] };

/** Every piece of ink the page plan draws for each bond: its lines, wedge polygons, and hashes. */
function drawnBondInk(object: MoleculeObject): DrawnInk[] {
  const page = createEmptyDocument({ now: "2026-12-19T00:00:00.000Z" }).pages[0]!;
  const ink: DrawnInk[] = [];
  const visit = (fragment: PageSvgFragment, owner: string | undefined) => {
    if (fragment.kind === "text") return;
    const { attrs } = fragment;
    const classes = String(attrs.class ?? "").split(/\s+/);
    const drawn = classes.includes("native-bond-line") || classes.includes("native-bond-hash");
    const bondId = attrs["data-bond-id"] !== undefined ? String(attrs["data-bond-id"]) : owner;
    if (drawn && bondId !== undefined && fragment.tag === "line") {
      ink.push({ bondId, hash: classes.includes("native-bond-hash"), stroke: {
        bondId, x1: Number(attrs.x1), y1: Number(attrs.y1), x2: Number(attrs.x2), y2: Number(attrs.y2), width: Number(attrs["stroke-width"])
      } });
    } else if (drawn && bondId !== undefined && fragment.tag === "polygon") {
      ink.push({ bondId, polygon: String(attrs.points).trim().split(/\s+/).map((pair) => {
        const [x, y] = pair.split(",").map(Number);
        return { x: x!, y: y! };
      }) });
    }
    fragment.children.forEach((child) => visit(child, bondId));
  };
  planPageSvgRender({ ...page, objects: [object] }).fragments.forEach((fragment) => visit(fragment, undefined));
  return ink;
}

/** The least gap between a filled polygon's outline, sampled every 0.01 px, and a set of shapes. */
function polygonShapesGap(polygon: readonly LayoutPoint[], shapes: readonly AtomLabelClipShape[]): number {
  let least = Number.POSITIVE_INFINITY;
  for (let side = 0; side < polygon.length; side++) {
    const a = polygon[side]!;
    const b = polygon[(side + 1) % polygon.length]!;
    const steps = Math.max(8, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.01));
    for (let step = 0; step <= steps; step++) {
      const point = { x: a.x + ((b.x - a.x) * step) / steps, y: a.y + ((b.y - a.y) * step) / steps };
      for (const shape of shapes) least = Math.min(least, pointShapeGap(point, shape));
    }
  }
  return least;
}

const inkLength = (piece: DrawnInk): number => "stroke" in piece
  ? Math.hypot(piece.stroke.x2 - piece.stroke.x1, piece.stroke.y2 - piece.stroke.y1)
  : Math.max(...piece.polygon.flatMap((a) => piece.polygon.map((b) => Math.hypot(b.x - a.x, b.y - a.y))));

/**
 * For each bond in `bondIds`: how much of it is drawn (its longest piece of ink), and the least gap between its
 * ink and the glyph ink of each label in the drawing, by atom id.
 */
function measure(object: MoleculeObject, bondIds: readonly string[]) {
  const ink = drawnBondInk(object);
  const labels = planMoleculeAtomLabels(object).map((plan) => ({ atomId: plan.atom.id, shapes: labelInkShapesOnPage(plan) }));
  return bondIds.map((bondId) => {
    const pieces = ink.filter((piece) => piece.bondId === bondId);
    return {
      bondId,
      pieces: pieces.length,
      drawn: pieces.length ? Math.max(...pieces.map(inkLength)) : 0,
      gaps: labels.map(({ atomId, shapes }) => ({
        atomId,
        gap: Math.min(...pieces.map((piece) => "stroke" in piece ? strokeShapesGap(piece.stroke, shapes) : polygonShapesGap(piece.polygon, shapes)))
      }))
    };
  });
}

/**
 * Asserts each bond is drawn (at least `drawnAtLeast`) and keeps the margin, less the tolerance, from every label.
 * Since #655 b r17 a stroked line held at its floor (`atomLabelBondMinimumDrawnLength`: 3 pt or 20% of the bond since
 * r27, 40% in r18 to r26) may come nearer, its margin giving way down to half a line width: there each such line is asserted at
 * no more than the floor, and at least half a line width from the label.
 */
function expectTrimmed(object: MoleculeObject, bondIds: readonly string[], context: string, drawnAtLeast = 1 * pt, pieces?: Record<string, number>) {
  const ink = drawnBondInk(object);
  const labels = planMoleculeAtomLabels(object).map((plan) => ({ atomId: plan.atom.id, shapes: labelInkShapesOnPage(plan) }));
  const atomById = new Map(object.atoms.map((item) => [item.id, item]));
  for (const result of measure(object, bondIds)) {
    expect(result.pieces, `${context}: ${result.bondId} drawn`).toBeGreaterThan(0);
    if (pieces?.[result.bondId] !== undefined) expect(result.pieces, `${context}: ${result.bondId} pieces`).toBe(pieces[result.bondId]);
    expect(result.drawn, `${context}: ${result.bondId} drawn length`).toBeGreaterThanOrEqual(drawnAtLeast);
    const drawnBond = object.bonds.find((item) => item.id === result.bondId)!;
    const from = atomById.get(drawnBond.fromAtomId)!;
    const to = atomById.get(drawnBond.toAtomId)!;
    const floor = atomLabelBondMinimumDrawnLength(Math.hypot(to.x - from.x, to.y - from.y));
    for (const { atomId, gap } of result.gaps) {
      if (gap >= margin - tolerance) continue;
      const { shapes } = labels.find((label) => label.atomId === atomId)!;
      for (const piece of ink.filter((item) => item.bondId === result.bondId)) {
        if (!("stroke" in piece) || piece.hash) {
          expect("stroke" in piece ? strokeShapesGap(piece.stroke, shapes) : polygonShapesGap(piece.polygon, shapes),
            `${context}: ${result.bondId}'s ${"stroke" in piece ? "hash" : "polygon"} to the label at ${atomId}`)
            .toBeGreaterThanOrEqual(margin - tolerance);
          continue;
        }
        const pieceGap = strokeShapesGap(piece.stroke, shapes);
        if (pieceGap >= margin - tolerance) continue;
        expect(inkLength(piece), `${context}: ${result.bondId} nearer the label at ${atomId} than its margin, so at its floor`)
          .toBeLessThanOrEqual(floor + tolerance);
        expect(pieceGap, `${context}: ${result.bondId} to the label at ${atomId}`).toBeGreaterThanOrEqual(piece.stroke.width / 2 - tolerance);
      }
    }
  }
}

/** A regular hexagon of `elements` (the first labelled), turned by `turn` degrees, double bonds at `doubles`. */
function ring(elements: readonly string[], turn: number, doubles: readonly number[], extra: Partial<MoleculeAtom> = {}): MoleculeObject {
  const radius = L;
  const atoms = elements.map((element, index) => atom(`r${index}`, element, at(centre, turn + index * 60, radius), index === 0 ? extra : {}));
  const bonds = elements.map((_, index) =>
    bond(`rb${index}`, `r${index}`, `r${(index + 1) % elements.length}`, doubles.includes(index) ? "double" : "single"));
  return molecule(atoms, bonds);
}

describe("a letter within the margin of a bond shortens it (#655 b r15), on its own", () => {
  it("measures at the preset this was reported at", () => {
    expect(acs.atomLabelFontSizePx).toBeCloseTo(10 * pt, 9);
    expect(L).toBeCloseTo(14.4 * pt, 9);
    expect(margin).toBeCloseTo(1.6 * pt, 9);
  });

  it.each(turns)("ring bonds beside a labelled ring atom (N, Si, NH) keep the margin, turned %d degrees", (turn) => {
    // Pyridine's N and a silacyclohexane's Si between two single ring bonds; a pyrrole-like ring's wide "NH".
    expectTrimmed(ring(["N", "C", "C", "C", "C", "C"], turn, [1, 3, 5]), ["rb0", "rb5"], `pyridine N at ${turn}`);
    expectTrimmed(ring(["Si", "C", "C", "C", "C", "C"], turn, [], { hydrogenCount: 0 }), ["rb0", "rb5"], `Si at ${turn}`);
    expectTrimmed(ring(["N", "C", "C", "C", "C", "C"], turn, [], { hydrogenCount: 1 }), ["rb0", "rb5"], `NH at ${turn}`);
  });

  it.each(turns)("the inner line of a ring double bond at a labelled ring atom keeps the margin, turned %d degrees", (turn) => {
    // Pyridine drawn with its N=C bond: two lines, the inner one inside the ring beside the N.
    const object = ring(["N", "C", "C", "C", "C", "C"], turn, [0, 2, 4]);
    expectTrimmed(object, ["rb0", "rb5"], `N=C ring at ${turn}`, 1 * pt, { rb0: 2 });
    // An O+ in a pyrylium ring: the sign as well as the letter.
    expectTrimmed(ring(["O", "C", "C", "C", "C", "C"], turn, [0, 2, 4], { formalCharge: 1 }), ["rb0", "rb5"], `pyrylium at ${turn}`, 1 * pt, { rb0: 2 });
  });

  it.each(turns)("the inner line of a chain double bond next to a label keeps the margin, turned %d degrees", (turn) => {
    // An imine C-C=N-C: the double bond's second line on the inside of the zigzag, ending beside the N.
    const c1 = centre;
    const c2 = at(c1, turn + 30);
    const n = at(c2, turn - 30);
    const c4 = at(n, turn + 30);
    const imine = molecule(
      [atom("c1", "C", c1), atom("c2", "C", c2), atom("n", "N", n), atom("c4", "C", c4)],
      [bond("b1", "c1", "c2"), bond("b2", "c2", "n", "double"), bond("b3", "n", "c4")]
    );
    expectTrimmed(imine, ["b2", "b3"], `imine at ${turn}`, 1 * pt, { b2: 2 });
    // A ketone's C=O: a terminal double bond drawn centred, both lines beside the O.
    const carbon = centre;
    const ketone = molecule(
      [atom("c", "C", carbon), atom("o", "O", at(carbon, turn + 90)), atom("a", "C", at(carbon, turn + 210)), atom("b", "C", at(carbon, turn - 30))],
      [bond("co", "c", "o", "double"), bond("ca", "c", "a"), bond("cb", "c", "b")]
    );
    expectTrimmed(ketone, ["co"], `ketone at ${turn}`, 1 * pt, { co: 2 });
  });

  it.each(turns)("the side lines of a triple bond next to a label keep the margin, turned %d degrees", (turn) => {
    // A nitrile C-C#N, straight, and the N's label at its end.
    const c1 = centre;
    const c2 = at(c1, turn);
    const nitrile = molecule(
      [atom("c1", "C", c1), atom("c2", "C", c2), atom("n", "N", at(c2, turn))],
      [bond("b1", "c1", "c2"), bond("b2", "c2", "n", "triple")]
    );
    expectTrimmed(nitrile, ["b2"], `nitrile at ${turn}`, 1 * pt, { b2: 3 });
  });

  /** A stereocentre with a wedge to an O and a hashed wedge to an N, each widening toward its label (`wideAtLabel`)
   * or narrowing toward it (the bond drawn from the label's atom), and two plain carbons. */
  const stereocentre = (turn: number, wideAtLabel: boolean) => {
    const c = centre;
    const toward = (id: string, label: string, style: "wedge" | "hashed") => wideAtLabel
      ? bond(id, "c", label, "single", { display: { bondStyle: style } })
      : bond(id, label, "c", "single", { display: { bondStyle: style } });
    return molecule(
      [atom("c", "C", c), atom("o", "O", at(c, turn + 60)), atom("n", "N", at(c, turn + 120)),
        atom("a", "C", at(c, turn - 90)), atom("b", "C", at(c, turn + 240))],
      [toward("wedge", "o", "wedge"), toward("hash", "n", "hashed"), bond("ca", "c", "a"), bond("cb", "c", "b")]
    );
  };
  /** How many hashes a hashed wedge is drawn with: each its own piece of ink, so none need be 1 pt long. */
  const hashCount = (object: MoleculeObject) => measure(object, ["hash"])[0]!.pieces;

  it.each(turns)("a wedge widening to a label, and a wedge and a hashed wedge narrowing to one, keep the margin, turned %d degrees", (turn) => {
    const wide = stereocentre(turn, true);
    expectTrimmed(wide, ["wedge"], `wedge widening to O at ${turn}`, 1 * pt, { wedge: 1 });
    const narrow = stereocentre(turn, false);
    expectTrimmed(narrow, ["wedge"], `wedge narrowing to O at ${turn}`, 1 * pt, { wedge: 1 });
    expectTrimmed(narrow, ["hash"], `hashed wedge narrowing to N at ${turn}`, 0);
    expect(hashCount(narrow), `hashed wedge narrowing to N at ${turn}`).toBeGreaterThanOrEqual(3);
  });

  // A hashed wedge widening to a label is clipped as its band (the wedge's width, `bondLineInkOffsets`), but its last
  // hash is centred on the clipped end (`nativeHashedWedgePlan`), so that hash's stroke reaches half its width (0.3 pt
  // here) into the margin: 1.3 pt from the N, not 1.6 pt. Counting that half stroke as the end's cap fixes it, but moves
  // the hashes to cholesterol's stereo H labels in the ring-style golden (tools/agent-skill/fixtures/ring-style,
  // cholesterol-carbon), which r16 may not change. TODO(layout-engine): count a hashed wedge's last hash in its wide
  // end's clearance and update that golden, then make this an ordinary test.
  const hashStrokeHalf = acs.bondStrokeWidthPx / 2;
  it.each(turns)("a hashed wedge widening to a label is drawn and falls short of the margin by at most half a hash stroke, turned %d degrees", (turn) => {
    const wide = stereocentre(turn, true);
    expect(hashCount(wide), `hashed wedge widening to N at ${turn}`).toBeGreaterThanOrEqual(3);
    for (const { atomId, gap } of measure(wide, ["hash"])[0]!.gaps) {
      expect(gap, `hashed wedge widening to N at ${turn}: to the label at ${atomId}`).toBeGreaterThanOrEqual(margin - hashStrokeHalf - tolerance);
    }
  });
  it.fails.each(turns)("KNOWN SHORTFALL: a hashed wedge widening to a label keeps the full margin, turned %d degrees", (turn) => {
    expectTrimmed(stereocentre(turn, true), ["hash"], `hashed wedge widening to N at ${turn}`, 0);
  });

  it.each(turns)("a bond passing near a neighbouring label, not its own, keeps the margin and is drawn, turned %d degrees", (turn) => {
    // An epoxide: its C-C bond passes the O's label, which is not at either of its ends, and each C carries a
    // substituent, one a Cl whose label sits beside the ring's C-O bond.
    const o = centre;
    const c1 = at(o, turn - 120);
    const c2 = at(o, turn - 60);
    const object = molecule(
      [atom("o", "O", o), atom("c1", "C", c1), atom("c2", "C", c2), atom("cl", "Cl", at(c1, turn + 180)), atom("me", "C", at(c2, turn))],
      [bond("oc1", "o", "c1"), bond("oc2", "o", "c2"), bond("cc", "c1", "c2"), bond("c1cl", "c1", "cl"), bond("c2me", "c2", "me")]
    );
    expectTrimmed(object, ["cc", "c2me", "oc1", "oc2", "c1cl"], `epoxide at ${turn}`);
  });
});
