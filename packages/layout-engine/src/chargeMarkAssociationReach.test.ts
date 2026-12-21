// Commit normalization gives a charge mark to an atom only while its centre lies within
// `electronMarkAssociationRadiusPx` of it (25.3 px at the default 22 px bond); farther out the mark floats
// and the atom is left neutral, which silently changes the chemistry (AGENTS.md section 7). So no
// charge-tool spot and no clearing spot lies farther from its owning atom than that radius less
// `electronMarkAssociationSafetyMarginPx` (`electronMarkPlacementReachPx`), page edges and corners
// included, where the wider search once reached three bond lengths out.
//
// The commit rule is read from document-workflow-core itself (`committedElectronMarkAssignments`, the
// function the app's commit normalization calls), so a change to either side fails here.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createEmptyDocument, type DocumentObject, type ElectronMarkObject, type MoleculeAtom, type MoleculeBond,
  type MoleculeObject } from "@chemdraft/chem-core";
import {
  committedElectronMarkAssignments, nativeChargeAssociationRadiusPx, nativeElectronMarkAtomKey
} from "../../document-workflow-core/src/electronMarks";
import {
  electronMarkAssociationRadiusPx, electronMarkAssociationSafetyMarginPx, electronMarkFrameOnPage, electronMarkInkRadius, electronMarkPlacementReachPx,
  electronMarksClearingNewNeighbors, nativeChargeMarkSizePx, nativeChargePlacementPointForAtom, transformPointForObject, type LayoutPoint
} from "./index";
import { chargedByMark, signMeetsLabelGlyphInk } from "./chargeSignLabelGlyphInk.fixture";

const page = { width: 792, height: 612 };
const bondLength = 22;

function molecule(atoms: MoleculeAtom[], bonds: MoleculeBond[], style: MoleculeObject["style"] = {}): MoleculeObject {
  const xs = atoms.map(atom => atom.x), ys = atoms.map(atom => atom.y);
  return { id: "molecule", type: "molecule", x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys), rotation: 0, style, structureFormat: "smiles", structure: "",
    atoms, bonds, superatoms: [], rGroups: [] };
}

const carbon = (id: string, point: LayoutPoint): MoleculeAtom => ({ id, element: "C", formalCharge: 0, x: point.x, y: point.y });
const single = (id: string, from: string, to: string): MoleculeBond => ({ id, fromAtomId: from, toAtomId: to, order: "single" });

/** A cyclohexane of 22 px bonds whose atom `a0` sits at `at`, the ring centred `bondLength` out along `inward` (radians). */
function cyclohexane(at: LayoutPoint, inward: number): MoleculeObject {
  const centre = { x: at.x + bondLength * Math.cos(inward), y: at.y + bondLength * Math.sin(inward) };
  const atoms = Array.from({ length: 6 }, (_, index) => {
    const angle = inward + Math.PI + index * Math.PI / 3;
    return carbon(`a${index}`, { x: centre.x + bondLength * Math.cos(angle), y: centre.y + bondLength * Math.sin(angle) });
  });
  atoms[0] = carbon("a0", at);
  return molecule(atoms, atoms.map((atom, index) => single(`b${index}`, atom.id, atoms[(index + 1) % 6]!.id)));
}

/**
 * The charge mark the app's charge tool commits at `point` (`addChargeMarkAtPoint`): its frame kept on the
 * page by the one clamp the app stores through (`electronMarkFrameOnPage`), anchored to the atom.
 */
function toolMark(point: LayoutPoint, charge: number, atomId: string, sheet: { width: number; height: number } = page): ElectronMarkObject {
  const { x, y } = electronMarkFrameOnPage(point, sheet.width, sheet.height);
  return { id: "charge", type: "electron-mark", markKind: "charge", charge, x, y,
    width: nativeChargeMarkSizePx, height: nativeChargeMarkSizePx, rotation: 0,
    style: { source: "chemdraft-native-charge" }, anchor: { kind: "atom", objectId: "molecule", atomId } };
}

const centreOf = (mark: ElectronMarkObject) => ({ x: mark.x + mark.width / 2, y: mark.y + mark.height / 2 });
const distance = (a: LayoutPoint, b: LayoutPoint) => Math.hypot(a.x - b.x, a.y - b.y);

/** What commit normalization assigns `atomId`: its charge from the page's marks. */
function committedCharge(objects: DocumentObject[], atomId: string): number | undefined {
  const sheet = { ...createEmptyDocument({ title: "reach" }).pages[0]!, width: page.width, height: page.height, objects };
  return committedElectronMarkAssignments(sheet).assignedChargeByAtomKey.get(nativeElectronMarkAtomKey("molecule", atomId));
}

/** Places a charge with the charge tool and asserts it stays its atom's, by distance and through the real commit rule. */
function expectToolSignStaysWithAtom(target: MoleculeObject, atomId: string, charge: number, context: string) {
  const point = nativeChargePlacementPointForAtom(target, atomId, [target], page.width, page.height, undefined, { charge });
  expect(point, context).toBeDefined();
  const mark = toolMark(point!, charge, atomId);
  const atom = target.atoms.find(candidate => candidate.id === atomId)!;
  const separation = distance(centreOf(mark), atom);
  expect(separation, `${context}: ${separation.toFixed(2)} px out`).toBeLessThanOrEqual(electronMarkPlacementReachPx(target));
  expect(committedCharge([target, mark], atomId), context).toBe(charge);
  return { point: point!, separation };
}

describe("the association radius is the commit rule's", () => {
  it("is the one radius commit normalization reads, at the default style and for a molecule drawn with longer bonds", () => {
    // document-workflow-core imports the radius from here rather than keeping its own factor.
    const source = readFileSync(fileURLToPath(new URL("../../document-workflow-core/src/electronMarks.ts", import.meta.url)), "utf8");
    expect(source).toMatch(/import \{[^}]*\belectronMarkAssociationRadiusPx\b[^}]*\} from "@chemdraft\/layout-engine"/);
    expect(source).not.toMatch(/\*\s*1\.15\b/);
    expect(nativeChargeAssociationRadiusPx).toBe(electronMarkAssociationRadiusPx());
    expect(electronMarkAssociationRadiusPx()).toBeCloseTo(25.3, 9);
    expect(electronMarkAssociationSafetyMarginPx).toBe(0.5);
    expect(electronMarkPlacementReachPx(molecule([carbon("c", { x: 0, y: 0 })], []))).toBeCloseTo(24.8, 9);
    // At the radius the commit rule still gives a mark to its atom; just beyond it, the mark floats.
    for (const style of [{}, { bondLengthPx: 40 }, { bondLengthPx: 10 }] as MoleculeObject["style"][]) {
      const bare = molecule([carbon("c", { x: 300, y: 300 })], [], style);
      const radius = electronMarkAssociationRadiusPx(bare);
      const at = (offset: number) => committedCharge([bare, toolMark({ x: 300 + offset, y: 300 }, 1, "c")], "c");
      expect(at(radius - 1e-6), JSON.stringify(style)).toBe(1);
      expect(at(radius + 1e-3), JSON.stringify(style)).toBeUndefined();
    }
  });
});

describe("no charge-tool spot leaves its atom's charge to float", () => {
  it("keeps +1 on the leftmost carbon of a cyclohexane at the left page edge", () => {
    // The leftmost carbon at (0, 300), its two 22 px bonds running right. The wider search once took
    // (9.03, 248.79), 52 px out, where the commit rule left the carbon neutral.
    const target = cyclohexane({ x: 0, y: 300 }, 0);
    expect(target.atoms.filter(atom => atom.x === Math.min(...target.atoms.map(other => other.x))).map(atom => atom.id)).toEqual(["a0"]);
    expect(target.bonds.filter(bond => bond.fromAtomId === "a0" || bond.toAtomId === "a0")
      .map(bond => target.atoms.find(atom => atom.id === (bond.fromAtomId === "a0" ? bond.toAtomId : bond.fromAtomId))!)
      .every(neighbour => neighbour.x > 0 && Math.abs(distance(neighbour, { x: 0, y: 300 }) - bondLength) < 1e-9)).toBe(true);
    const { point } = expectToolSignStaysWithAtom(target, "a0", 1, "cyclohexane at (0, 300)");
    expect(distance(point, { x: 9.03, y: 248.79 })).toBeGreaterThan(1);
  });

  it("keeps every sign within reach at page edges and corners: bare, terminal and ring atoms, +1 and -1", () => {
    const { width, height } = page;
    // Each spot on or by the page edge, with the direction pointing into the page.
    const spots: { at: LayoutPoint; inward: number }[] = [
      { at: { x: 0, y: 0 }, inward: Math.PI / 4 },
      { at: { x: width, y: height }, inward: -3 * Math.PI / 4 },
      { at: { x: 0, y: 300 }, inward: 0 },
      { at: { x: 300, y: 4 }, inward: Math.PI / 2 },
      { at: { x: width - 3, y: 120 }, inward: Math.PI }
    ];
    const kinds = {
      bare: (at: LayoutPoint) => molecule([carbon("a0", at)], []),
      terminal: (at: LayoutPoint, inward: number) => molecule([carbon("a0", at),
        carbon("a1", { x: at.x + bondLength * Math.cos(inward), y: at.y + bondLength * Math.sin(inward) })], [single("b0", "a0", "a1")]),
      ring: (at: LayoutPoint, inward: number) => cyclohexane(at, inward)
    };
    let cases = 0, farthest = 0;
    for (const { at, inward } of spots) for (const [kind, build] of Object.entries(kinds)) for (const charge of [1, -1]) {
      const { separation } = expectToolSignStaysWithAtom(build(at, inward), "a0", charge, `${kind} at (${at.x}, ${at.y}), ${charge}`);
      farthest = Math.max(farthest, separation);
      cases++;
    }
    expect(cases).toBe(30);
    expect(farthest).toBeLessThanOrEqual(electronMarkAssociationRadiusPx() - electronMarkAssociationSafetyMarginPx);
  });

  it("takes the best spot within reach, touching the drawing, when nothing clear lies within it", () => {
    // A long label of another molecule over every clear spot of a cyclohexane carbon at the top page edge.
    const target = cyclohexane({ x: 300, y: 4 }, Math.PI / 2);
    const label = { ...molecule([{ id: "far", element: "CH2CH2CH2CH2CH2OH", formalCharge: 0, x: 255, y: 16 }], []), id: "other" };
    const point = nativeChargePlacementPointForAtom(target, "a0", [target, label], page.width, page.height)!;
    expect(point).toBeDefined();
    const mark = toolMark(point, 1, "a0");
    const reach = electronMarkPlacementReachPx(target), ink = electronMarkInkRadius(mark);
    const drawn = [chargedByMark(target, "a0", 1), label];
    // Every spot on the page within the reach meets a label's glyph ink (sampled every half pixel).
    const origin = target.atoms[0]!;
    for (let dx = -reach; dx <= reach; dx += 0.5) for (let dy = -reach; dy <= reach; dy += 0.5) {
      const at = { x: origin.x + dx, y: origin.y + dy };
      if (Math.hypot(dx, dy) > reach || at.x < 9 || at.y < 9) continue;
      expect(signMeetsLabelGlyphInk(drawn, at, ink), JSON.stringify(at)).toBe(true);
    }
    // So the sign touches a label, but stays within the reach, and the carbon keeps its charge.
    expect(signMeetsLabelGlyphInk(drawn, centreOf(mark), ink)).toBe(true);
    expect(distance(centreOf(mark), origin)).toBeLessThanOrEqual(reach);
    expect(committedCharge([target, label, mark], "a0")).toBe(1);
  });
});

describe("a spot the app's page clamp carries out of reach is never returned", () => {
  // The app keeps the sign's 18 px frame on the page (`addChargeMarkAtPoint`, mirrored by `toolMark`). An
  // unrotated carbon at (-17, 300) has no on-page spot within the reach: its own centre is drawn at
  // (9, 300), 26 px out, where an isolated carbon's sign would float and a bonded neighbour at (5, 300),
  // 4 px from it, would take the sign (and a radical ion's radical). So the tool returns nothing and refuses.
  const signs: { name: string; sign: { charge: number; radical?: boolean } }[] = [
    { name: "+1", sign: { charge: 1 } },
    { name: "radical-ion 2+", sign: { charge: 2, radical: true } }
  ];
  const cases = [
    { name: "isolated", build: (at: LayoutPoint) => molecule([carbon("a0", at)], []) },
    { name: "bonded to a carbon at (5, 300)", build: (at: LayoutPoint) =>
      molecule([carbon("a0", at), carbon("a1", { x: 5, y: 300 })], [single("b0", "a0", "a1")]) }
  ];
  /** What commit normalization gives each atom from the sign the app would draw at `point`: charge and radicals. */
  function committed(target: MoleculeObject, point: LayoutPoint, sign: { charge: number; radical?: boolean }) {
    const mark = { ...toolMark(point, sign.charge, "a0"), ...(sign.radical ? { radical: true } : {}) };
    const sheet = { ...createEmptyDocument({ title: "reach" }).pages[0]!, width: page.width, height: page.height, objects: [target, mark] };
    const assignments = committedElectronMarkAssignments(sheet);
    return Object.fromEntries(target.atoms.map(atom => {
      const key = nativeElectronMarkAtomKey("molecule", atom.id);
      return [atom.id, { charge: assignments.assignedChargeByAtomKey.get(key) ?? 0, radicals: assignments.assignedRadicalsByAtomKey.get(key) ?? 0 }];
    }));
  }

  for (const { name, build } of cases) for (const { name: signName, sign } of signs) {
    it(`${name}, ${signName}: an unrotated carbon at (-17, 300) on a 792 x 612 page gets no spot`, () => {
      const target = build({ x: -17, y: 300 });
      const atom = target.atoms[0]!;
      // The atom's own centre, as the app would draw a sign there: clamped 26 px out, past the reach.
      const clamped = centreOf(toolMark(atom, sign.charge, "a0"));
      expect(clamped).toEqual({ x: 9, y: 300 });
      expect(distance(clamped, atom)).toBeGreaterThan(electronMarkAssociationRadiusPx(target));
      // There the commit rule leaves the carbon without the sign: floating, or on the neighbour.
      const there = committed(target, atom, sign);
      expect(there.a0).toEqual({ charge: 0, radicals: 0 });
      if (there.a1) expect(there.a1).toEqual({ charge: sign.charge, radicals: sign.radical ? 1 : 0 });
      // So the tool refuses: no spot at all.
      expect(nativeChargePlacementPointForAtom(target, "a0", [target], page.width, page.height, undefined, sign)).toBeUndefined();
    });

    it(`${name}, ${signName}: a carbon at (-12, 300), its clamped spot within reach, keeps the sign`, () => {
      const target = build({ x: -12, y: 300 });
      const point = nativeChargePlacementPointForAtom(target, "a0", [target], page.width, page.height, undefined, sign);
      expect(point).toBeDefined();
      expect(distance(centreOf(toolMark(point!, sign.charge, "a0")), target.atoms[0]!)).toBeLessThanOrEqual(electronMarkPlacementReachPx(target));
      const after = committed(target, point!, sign);
      expect(after.a0).toEqual({ charge: sign.charge, radicals: sign.radical ? 1 : 0 });
      if (after.a1) expect(after.a1).toEqual({ charge: 0, radicals: 0 });
    });
  }
});

describe("one page clamp: placement judges the spot the app stores, on a page so wide it rounds to 4 px", () => {
  // 18014398509482004 px wide: past 2^54, every page coordinate there is a whole multiple of 4 px. A carbon at
  // (page width, 300): judged at the clamped centre itself, a spot read 24.52 px from the carbon, but the app
  // stores the frame corner and commit reads the centre back from it, 26.10 px out, past the 25.3 px radius,
  // where the sign floated and the carbon was left neutral. Placement now judges the read-back centre
  // (`electronMarkFrameOnPage`, the clamp the app stores through), so it returns a spot that reads within the
  // reach once stored, or none.
  const wide = { width: 18014398509482004, height: 612 };
  it("the stored corner and the centre commit reads back from it", () => {
    const stored = electronMarkFrameOnPage({ x: wide.width, y: 300 }, wide.width, wide.height);
    expect(stored.x).toBe(Math.max(0, wide.width - nativeChargeMarkSizePx));
    expect(stored.center).toEqual({ x: stored.x + nativeChargeMarkSizePx / 2, y: 300 });
    // The read-back centre is the stored mark's centre, bit for bit.
    expect(centreOf(toolMark({ x: wide.width, y: 300 }, 1, "a0", wide))).toEqual(stored.center);
    // On an ordinary page it is the same clamp as ever: the frame kept within [0, page - 18].
    expect(electronMarkFrameOnPage({ x: -17, y: 700 }, page.width, page.height)).toEqual({ x: 0, y: page.height - 18, center: { x: 9, y: page.height - 9 } });
  });

  for (const sign of [{ charge: 1 }, { charge: 2, radical: true }]) for (const bonded of [false, true]) {
    it(`${bonded ? "bonded" : "isolated"} carbon at (page width, 300), charge ${sign.charge}${sign.radical ? " radical" : ""}: within the reach once stored, or no spot`, () => {
      const at = { x: wide.width, y: 300 };
      const target = bonded ? molecule([carbon("a0", at), carbon("a1", { x: wide.width - 22, y: 300 })], [single("b0", "a0", "a1")])
        : molecule([carbon("a0", at)], []);
      const point = nativeChargePlacementPointForAtom(target, "a0", [target], wide.width, wide.height, undefined, sign);
      if (!point) return;
      const stored = centreOf(toolMark(point, sign.charge, "a0", wide));
      expect(distance(stored, at)).toBeLessThanOrEqual(electronMarkPlacementReachPx(target) + 1e-6);
      expect(distance(stored, at)).toBeLessThan(electronMarkAssociationRadiusPx(target));
    });
  }
});

describe("the reach is compared after the turn back onto the page, within a rounding allowance", () => {
  it("a 40 px-bond ring turned 220° at the left page edge keeps a spot read 3e-14 px past the reach", () => {
    // The reach (45.5 px at 40 px bonds) lies on the search's half-pixel grid, so the chosen spot sits on it
    // exactly in page coordinates; turned into the molecule's frame and back, it reads a few 1e-14 px past.
    // That rounding (far under the 0.5 px safety margin) must not make the tool refuse the atom.
    const bl = 40;
    const atoms = Array.from({ length: 6 }, (_, index) => carbon(`r${index}`, {
      x: bl * Math.cos(-Math.PI / 2 + index * Math.PI / 3), y: 300 + bl + bl * Math.sin(-Math.PI / 2 + index * Math.PI / 3) }));
    const target = { ...molecule(atoms, atoms.map((atom, index) => single(`b${index}`, atom.id, atoms[(index + 1) % 6]!.id)), { bondLengthPx: bl }),
      rotation: 220 };
    const reach = electronMarkPlacementReachPx(target);
    expect(reach).toBe(45.5);
    const point = nativeChargePlacementPointForAtom(target, "r0", [target], page.width, page.height, undefined, { charge: 1 });
    expect(point).toBeDefined();
    const excess = distance(centreOf(toolMark(point!, 1, "r0")), transformPointForObject(target, target.atoms[0]!)) - reach;
    expect(excess).toBeGreaterThan(0);
    expect(excess).toBeLessThan(1e-6);
    expect(committedCharge([target, toolMark(point!, 1, "r0")], "r0")).toBe(1);
  });
});

describe("no clearing spot leaves its atom's charge to float", () => {
  it("moves a charge covered by a new bond only within reach, at page edges and corners", () => {
    let moved = 0;
    for (const [at, inward] of [[{ x: 0, y: 300 }, 0], [{ x: 0, y: 0 }, Math.PI / 4], [{ x: 300, y: 4 }, Math.PI / 2]] as const) {
      const before = cyclohexane(at, inward);
      const point = nativeChargePlacementPointForAtom(before, "a0", [before], page.width, page.height)!;
      const mark = toolMark(point, 1, "a0");
      // A new bond from the carbon straight through the sign, to a new atom one bond length out.
      const angle = Math.atan2(centreOf(mark).y - at.y, centreOf(mark).x - at.x);
      const after = molecule([...before.atoms, carbon("n", { x: at.x + bondLength * Math.cos(angle), y: at.y + bondLength * Math.sin(angle) })],
        [...before.bonds, single("nb", "a0", "n")]);
      const cleared = electronMarksClearingNewNeighbors(before, after, "a0", [after, mark], page.width, page.height, new Set([mark.id]));
      for (const next of cleared) {
        expect(distance(centreOf(next), at), JSON.stringify(at)).toBeLessThanOrEqual(electronMarkPlacementReachPx(after));
        expect(committedCharge([after, next], "a0"), JSON.stringify(at)).toBe(1);
        moved++;
      }
    }
    expect(moved).toBeGreaterThan(0);
  });

  it("moves a charge out of a spiro ring into a gap between the rings, within reach, its ink clear", () => {
    // A cyclohexane with r0 on top, its sign above it; a second ring is then drawn up from r0.
    const centre = { x: 300, y: 300 };
    const before = molecule(Array.from({ length: 6 }, (_, index) => carbon(`a${index}`, {
      x: centre.x + bondLength * Math.cos(-Math.PI / 2 + index * Math.PI / 3), y: centre.y + bondLength * Math.sin(-Math.PI / 2 + index * Math.PI / 3)
    })), Array.from({ length: 6 }, (_, index) => single(`b${index}`, `a${index}`, `a${(index + 1) % 6}`)));
    const top = before.atoms[0]!, upper = { x: top.x, y: top.y - bondLength };
    const added = Array.from({ length: 5 }, (_, index) => carbon(`s${index}`, {
      x: upper.x + bondLength * Math.cos(Math.PI / 2 + (index + 1) * Math.PI / 3), y: upper.y + bondLength * Math.sin(Math.PI / 2 + (index + 1) * Math.PI / 3)
    }));
    const ring = ["a0", ...added.map(atom => atom.id)];
    const after = molecule([...before.atoms, ...added],
      [...before.bonds, ...ring.map((id, index) => single(`sb${index}`, id, ring[(index + 1) % 6]!))]);
    const mark = toolMark(nativeChargePlacementPointForAtom(before, "a0", [before], page.width, page.height)!, 1, "a0");
    const [next] = electronMarksClearingNewNeighbors(before, after, "a0", [after, mark], page.width, page.height, new Set([mark.id]));
    expect(next).toBeDefined();
    const at = centreOf(next!);
    expect(distance(at, top)).toBeLessThanOrEqual(electronMarkPlacementReachPx(after));
    // In one of the two 60° gaps between the rings (beside r0, level with it), not in either ring.
    expect(Math.abs(at.y - top.y)).toBeLessThan(1e-9);
    expect(Math.abs(at.x - top.x)).toBeGreaterThan(bondLength / 2);
    // Every spot there is nearer a ring neighbour than r0, so it is stored on r0 explicitly.
    expect(next!.atomAssociation).toBe("explicit");
    expect(committedCharge([after, next!], "a0")).toBe(1);
  });
});
