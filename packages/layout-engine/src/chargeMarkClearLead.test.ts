// A charge mark beside a ring or a crowded atom must say which atom is charged: its centre is nearer its
// own atom than any other atom by `electronMarkOwnLeadMarginPx` (a quarter of the bond length, 5.5 px at
// the default 22 px bond), and its drawn ink keeps clear of every bond's drawn ink (every line of a double
// or triple bond, a wedge, a bold band) and every atom label. That holds for the charge tool
// (`nativeChargePlacementPointForAtom`) and for a mark moved clear of a new bond
// (`electronMarksClearingNewNeighbors`). Placement on a bare atom is unchanged.
//
// The oracle for drawn bonds is the page render plan (`planPageSvgRender`), read independently of the
// placement code; labels are read from their ink boxes (`atomLabelInkBoxes`).
import { describe, expect, it } from "vitest";
import { createEmptyDocument, type DocumentObject, type ElectronMarkObject, type MoleculeAtom, type MoleculeBond,
  type MoleculeObject } from "@chemdraft/chem-core";
import {
  atomIdsOnRingsClosedByNewBonds, atomLabelInkBoxes, distanceToSegment, electronMarkInkRadius, electronMarkOwnLeadBondFraction,
  electronMarkOwnLeadMarginPx, electronMarksClearingNewNeighbors, ElectronMarkPlacementIndex, nativeChargePlacementPointForAtom,
  nativeRadicalPlacementPointForAtom, planMoleculeAtomLabels, planPageSvgRender, type LayoutBounds, type LayoutPoint, type PageSvgFragment
} from "./index";

const bondLength = 22;
const page = { width: 792, height: 612 };
const margin = electronMarkOwnLeadBondFraction * bondLength;

type Group = { name: string; element: string; order: "single" | "double" };
const groups: Group[] = [
  { name: "OMe", element: "OMe", order: "single" },
  { name: "a single bond", element: "C", order: "single" },
  { name: "C=O", element: "O", order: "double" }
];
type RingKind = { name: string; size: number; aromatic: boolean };
const rings: RingKind[] = [
  { name: "benzene", size: 6, aromatic: true },
  { name: "cyclohexane", size: 6, aromatic: false },
  { name: "cyclopentane", size: 5, aromatic: false }
];

function molecule(atoms: MoleculeAtom[], bonds: MoleculeBond[], id = "molecule"): MoleculeObject {
  const xs = atoms.map(atom => atom.x), ys = atoms.map(atom => atom.y);
  return { id, type: "molecule", x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys), rotation: 0, style: {}, structureFormat: "smiles", structure: "",
    atoms, bonds, superatoms: [], rGroups: [] };
}

const ringAngle = (size: number, index: number) => -Math.PI / 2 + index * 2 * Math.PI / size;

/** A regular ring of 22 px bonds centred on `centre`; a benzene alternates double bonds. */
function ring(kind: RingKind, centre: LayoutPoint = { x: 300, y: 300 }): MoleculeObject {
  const radius = bondLength / (2 * Math.sin(Math.PI / kind.size));
  const atoms = Array.from({ length: kind.size }, (_, index) => ({ id: `r${index}`, element: "C", formalCharge: 0,
    x: centre.x + radius * Math.cos(ringAngle(kind.size, index)), y: centre.y + radius * Math.sin(ringAngle(kind.size, index)) }));
  const bonds = atoms.map((atom, index) => ({ id: `rb${index}`, fromAtomId: atom.id, toAtomId: atoms[(index + 1) % kind.size]!.id,
    order: kind.aromatic && index % 2 === 0 ? "double" as const : "single" as const }));
  return molecule(atoms, bonds);
}

/** `base` with `group` bonded to ring atom `index`, pointing straight out of the ring. */
function withGroup(base: MoleculeObject, kind: RingKind, index: number, group: Group, centre: LayoutPoint = { x: 300, y: 300 }): MoleculeObject {
  const atom = base.atoms[index]!;
  const angle = Math.atan2(atom.y - centre.y, atom.x - centre.x);
  const added = { id: "g", element: group.element, formalCharge: 0,
    x: atom.x + bondLength * Math.cos(angle), y: atom.y + bondLength * Math.sin(angle) };
  return molecule([...base.atoms, added], [...base.bonds, { id: "gb", fromAtomId: atom.id, toAtomId: "g", order: group.order }], base.id);
}

function chargeMark(id: string, centre: LayoutPoint, owner: { objectId: string; atomId: string }): ElectronMarkObject {
  return { id, type: "electron-mark", markKind: "charge", charge: 1, x: centre.x - 9, y: centre.y - 9, width: 18, height: 18,
    rotation: 0, style: {}, anchor: { kind: "atom", ...owner } };
}

const centreOf = (mark: Pick<ElectronMarkObject, "x" | "y" | "width" | "height">) => ({ x: mark.x + mark.width / 2, y: mark.y + mark.height / 2 });
const distance = (a: LayoutPoint, b: LayoutPoint) => Math.hypot(a.x - b.x, a.y - b.y);

/** Distance from `centre` to its own atom and to the nearest other atom of every molecule (all unrotated). */
function lead(molecules: readonly MoleculeObject[], ownerId: string, atomId: string, centre: LayoutPoint) {
  const owner = molecules.find(candidate => candidate.id === ownerId)!;
  const own = distance(centre, owner.atoms.find(atom => atom.id === atomId)!);
  const other = Math.min(...molecules.flatMap(candidate => candidate.atoms
    .filter(atom => candidate.id !== ownerId || atom.id !== atomId).map(atom => distance(centre, atom))));
  return { own, other, lead: other - own };
}

interface DrawnPart { bondId: string; points: LayoutPoint[]; closed: boolean; halfWidth: number }

/** Every drawn bond part on the page, as the page renderer plans it (molecules here are unrotated). */
function drawnBonds(objects: readonly DocumentObject[]): DrawnPart[] {
  const plan = planPageSvgRender({ ...createEmptyDocument({ title: "lead" }).pages[0]!, objects: [...objects] });
  const parts: DrawnPart[] = [];
  const walk = (fragment: PageSvgFragment) => {
    if (fragment.kind !== "element") return;
    const attrs = fragment.attrs;
    if (String(attrs.class ?? "").split(" ").includes("native-bond-line")) {
      const bondId = String(attrs["data-bond-id"]);
      const halfWidth = attrs.stroke === undefined || attrs.stroke === "none" ? 0 : Number(attrs["stroke-width"]) / 2;
      if (fragment.tag === "line") {
        parts.push({ bondId, closed: false, halfWidth,
          points: [{ x: Number(attrs.x1), y: Number(attrs.y1) }, { x: Number(attrs.x2), y: Number(attrs.y2) }] });
      } else if (fragment.tag === "polygon") {
        parts.push({ bondId, closed: true, halfWidth, points: String(attrs.points).trim().split(/\s+/).map(pair => {
          const [x, y] = pair.split(",").map(Number);
          return { x: x!, y: y! };
        }) });
      } else {
        throw new Error(`unexpected bond fragment ${fragment.tag}`);
      }
    }
    fragment.children.forEach(walk);
  };
  plan.fragments.forEach(walk);
  return parts;
}

function inside(point: LayoutPoint, polygon: readonly LayoutPoint[]): boolean {
  let result = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!, b = polygon[j]!;
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) result = !result;
  }
  return result;
}

/** How far `centre` is from a drawn part's ink (negative inside a filled part). */
function inkDistance(centre: LayoutPoint, part: DrawnPart): number {
  if (part.closed && inside(centre, part.points)) return -1;
  const count = part.closed ? part.points.length : part.points.length - 1;
  let least = Infinity;
  for (let index = 0; index < count; index++) {
    least = Math.min(least, distanceToSegment(centre, part.points[index]!, part.points[(index + 1) % part.points.length]!));
  }
  return least - part.halfWidth;
}

function labelBoxes(molecules: readonly MoleculeObject[]): LayoutBounds[] {
  return molecules.flatMap(candidate => planMoleculeAtomLabels(candidate).flatMap(plan => atomLabelInkBoxes(plan).map(box => ({
    x: plan.anchor.x + box.x, y: plan.anchor.y + box.y, width: box.width, height: box.height }))));
}

const boxDistance = (point: LayoutPoint, box: LayoutBounds) => Math.hypot(
  Math.max(box.x - point.x, 0, point.x - box.x - box.width), Math.max(box.y - point.y, 0, point.y - box.y - box.height));

/** The mark's drawn ink (every part within `electronMarkInkRadius` of its centre) meets no bond's drawn ink and no label. */
function expectInkClear(mark: ElectronMarkObject, objects: readonly DocumentObject[], context: string) {
  const centre = centreOf(mark), reach = electronMarkInkRadius(mark);
  for (const part of drawnBonds(objects)) {
    expect(inkDistance(centre, part), `${context}: mark ink meets bond ${part.bondId}`).toBeGreaterThan(reach);
  }
  const molecules = objects.filter((object): object is MoleculeObject => object.type === "molecule");
  for (const box of labelBoxes(molecules)) expect(boxDistance(centre, box), `${context}: mark ink meets a label`).toBeGreaterThan(reach);
}

/** The frame of `mark` crosses the path between two atoms (the contract the clearing always kept, a pixel to spare). */
function frameMeetsPath(mark: ElectronMarkObject, a: LayoutPoint, b: LayoutPoint): boolean {
  const box = { left: mark.x - 1, right: mark.x + mark.width + 1, top: mark.y - 1, bottom: mark.y + mark.height + 1 };
  let lo = 0, hi = 1;
  for (const [start, delta, min, max] of [[a.x, b.x - a.x, box.left, box.right], [a.y, b.y - a.y, box.top, box.bottom]] as const) {
    if (Math.abs(delta) < 1e-10) { if (start < min || start > max) return false; continue; }
    const t1 = (min - start) / delta, t2 = (max - start) / delta;
    lo = Math.max(lo, Math.min(t1, t2)); hi = Math.min(hi, Math.max(t1, t2));
    if (lo > hi) return false;
  }
  return true;
}

/** Clear `mark`'s owner's marks for the edit from `before` to `after` on a page holding `extra` too. */
function clear(before: MoleculeObject, after: MoleculeObject, atomId: string, mark: ElectronMarkObject, extra: DocumentObject[] = []) {
  const objects: DocumentObject[] = [after, ...extra, mark];
  const moved = electronMarksClearingNewNeighbors(before, after, atomId, objects, page.width, page.height, new Set([mark.id]));
  return { moved: moved[0], objects };
}

describe("charge tool on a ring atom that already has a group", () => {
  for (const kind of rings) for (const group of groups) {
    it(`${kind.name} with ${group.name}: every position leads its own atom by the margin, clear of bonds and labels`, () => {
      for (let index = 0; index < kind.size; index++) {
        const target = withGroup(ring(kind), kind, index, group);
        const atomId = `r${index}`;
        expect(electronMarkOwnLeadMarginPx(target, atomId)).toBeCloseTo(margin, 9);
        const point = nativeChargePlacementPointForAtom(target, atomId, [target], page.width, page.height)!;
        const { own, other } = lead([target], target.id, atomId, point);
        expect(other - own, `${kind.name} ${group.name} r${index}: ${own.toFixed(1)} / ${other.toFixed(1)}`).toBeGreaterThanOrEqual(margin);
        const mark = chargeMark("charge", point, { objectId: target.id, atomId });
        expectInkClear(mark, [target], `${kind.name} ${group.name} r${index}`);
        // The page index gives the same point, bit for bit.
        expect(nativeChargePlacementPointForAtom(target, atomId, ElectronMarkPlacementIndex.of([target]), page.width, page.height)).toEqual(point);
      }
    });
  }

  it("leaves a bare ring atom and a bare or terminal atom where they always were", () => {
    for (const kind of rings) {
      const bare = ring(kind);
      for (let index = 0; index < kind.size; index++) {
        const point = nativeChargePlacementPointForAtom(bare, `r${index}`, [bare], page.width, page.height)!;
        // The bond tool's open slot, straight out of the ring (22.0 / 38.1 on a six-membered ring).
        const { own, other } = lead([bare], bare.id, `r${index}`, point);
        expect(own).toBeCloseTo(22, 6);
        if (kind.size === 6) expect(other).toBeCloseTo(38.1, 1);
      }
    }
    // A radical dot's first spot is the charge tool's spot without the lead check: equal where the slot leads.
    const isolated = molecule([{ id: "a", element: "N", formalCharge: 0, x: 200, y: 200 }], []);
    const terminal = molecule([{ id: "a", element: "C", formalCharge: 0, x: 200, y: 200 }, { id: "b", element: "C", formalCharge: 0, x: 178, y: 200 }],
      [{ id: "ab", fromAtomId: "a", toAtomId: "b", order: "single" }]);
    for (const target of [isolated, terminal]) {
      expect(nativeChargePlacementPointForAtom(target, "a", [target], page.width, page.height))
        .toEqual(nativeRadicalPlacementPointForAtom(target, "a", [target], page.width, page.height));
    }
  });
});

describe("a charge placed first, then a group added at its atom", () => {
  for (const kind of rings) for (const group of groups) {
    it(`${kind.name}, then ${group.name}: the moved charge leads by the margin and clears the drawing`, () => {
      const before = ring(kind);
      for (let index = 0; index < kind.size; index++) {
        const atomId = `r${index}`;
        const point = nativeChargePlacementPointForAtom(before, atomId, [before], page.width, page.height)!;
        const mark = chargeMark("charge", point, { objectId: before.id, atomId });
        const after = withGroup(before, kind, index, group);
        const { moved, objects } = clear(before, after, atomId, mark);
        const context = `${kind.name} ${group.name} r${index}`;
        expect(moved, `${context}: the group covers the charge`).toBeDefined();
        const { own, other } = lead([after], after.id, atomId, centreOf(moved!));
        expect(other - own, `${context}: ${own.toFixed(1)} / ${other.toFixed(1)}`).toBeGreaterThanOrEqual(margin);
        // A clear lead needs no stored owner.
        expect(moved!.atomAssociation).toBeUndefined();
        expect(moved!.anchor).toEqual(mark.anchor);
        expectInkClear(moved!, objects.map(object => object.id === mark.id ? moved! : object).filter(object => object.type === "molecule"), context);
        // Where it lands it stays: clearing the same edit again moves nothing (in a 120° gap the frame, unlike
        // the ink, can reach over a bond, so a mark that leads by the margin is not moved for its frame).
        expect(clear(before, after, atomId, moved!).moved, `${context}: cleared twice`).toBeUndefined();
      }
    });
  }
});

describe("a charge dragged close to its atom, then a bond added there", () => {
  it.each([[9.9, 12.1], [5.5, 16.5]])("keeps the margin from %s / %s px on a benzene and on a chain", (ownDistance, otherDistance) => {
    expect(ownDistance + otherDistance).toBeCloseTo(bondLength, 9);
    // Benzene: dragged along a ring bond toward its neighbour; then a methyl on that atom.
    const kind = rings[0]!;
    const before = ring(kind);
    for (const index of [0, 2, 3]) {
      const atomId = `r${index}`;
      const atom = before.atoms[index]!, neighbour = before.atoms[(index + 1) % kind.size]!;
      const t = ownDistance / bondLength;
      const mark = chargeMark("charge", { x: atom.x + (neighbour.x - atom.x) * t, y: atom.y + (neighbour.y - atom.y) * t },
        { objectId: before.id, atomId });
      const dragged = lead([before], before.id, atomId, centreOf(mark));
      expect(dragged.own).toBeCloseTo(ownDistance, 6);
      expect(dragged.other).toBeCloseTo(otherDistance, 6);
      const after = withGroup(before, kind, index, groups[1]!);
      const { moved, objects } = clear(before, after, atomId, mark);
      expect(moved).toBeDefined();
      const { own, other } = lead([after], after.id, atomId, centreOf(moved!));
      expect(other - own, `benzene r${index}: ${own.toFixed(1)} / ${other.toFixed(1)}`).toBeGreaterThanOrEqual(margin);
      expectInkClear(moved!, objects.filter(object => object.type === "molecule"), `benzene r${index}`);
    }
    // A chain: the middle carbon of propane, dragged toward one end; then a branch at the middle carbon.
    const chain = molecule([
      { id: "a", element: "C", formalCharge: 0, x: 300 - 19.05, y: 311 },
      { id: "b", element: "C", formalCharge: 0, x: 300, y: 300 },
      { id: "c", element: "C", formalCharge: 0, x: 300 + 19.05, y: 311 }
    ], [{ id: "ab", fromAtomId: "a", toAtomId: "b", order: "single" }, { id: "bc", fromAtomId: "b", toAtomId: "c", order: "single" }]);
    const b = chain.atoms[1]!, a = chain.atoms[0]!;
    const t = ownDistance / distance(a, b);
    const mark = chargeMark("charge", { x: b.x + (a.x - b.x) * t, y: b.y + (a.y - b.y) * t }, { objectId: chain.id, atomId: "b" });
    const branched = molecule([...chain.atoms, { id: "d", element: "C", formalCharge: 0, x: 300, y: 278 }],
      [...chain.bonds, { id: "bd", fromAtomId: "b", toAtomId: "d", order: "single" }]);
    const { moved, objects } = clear(chain, { ...branched, id: chain.id }, "b", mark);
    expect(moved).toBeDefined();
    const { own, other } = lead([{ ...branched, id: chain.id }], chain.id, "b", centreOf(moved!));
    expect(other - own, `chain: ${own.toFixed(1)} / ${other.toFixed(1)}`).toBeGreaterThanOrEqual(margin);
    expectInkClear(moved!, objects.filter(object => object.type === "molecule"), "chain");
  });
});

describe("clearing tests a bond's whole drawn width", () => {
  const styles = [
    { name: "double", order: "double", display: undefined },
    { name: "triple", order: "triple", display: undefined },
    { name: "wedge", order: "single", display: { bondStyle: "wedge" } },
    { name: "bold", order: "single", display: { bondStyle: "bold" } }
  ] as const;
  it.each(styles)("moves a mark whose ink meets only an outer edge of a new $name bond, and leaves it clear", style => {
    // A terminal carbon at (300, 300) with its old bond to the left; the new bond runs right to (322, 300).
    const atoms: MoleculeAtom[] = [
      { id: "a", element: "C", formalCharge: 0, x: 300, y: 300 },
      { id: "c", element: "C", formalCharge: 0, x: 278, y: 300 }
    ];
    const before = molecule(atoms, [{ id: "ac", fromAtomId: "a", toAtomId: "c", order: "single" }]);
    const after = molecule([...atoms, { id: "b", element: "C", formalCharge: 0, x: 322, y: 300 }], [...before.bonds,
      { id: "ab", fromAtomId: "a", toAtomId: "b", order: style.order, ...(style.display ? { display: style.display } : {}) }]);
    // Where the new bond's drawn ink reaches farthest below its path, read off the render plan.
    const newParts = drawnBonds([after]).filter(part => part.bondId === "ab");
    const edge = newParts.flatMap(part => part.points.map(point => ({ x: point.x, below: point.y - 300 + part.halfWidth })))
      .reduce((best, point) => point.below > best.below ? point : best);
    const below = edge.below;
    const probe = chargeMark("probe", { x: 0, y: 0 }, { objectId: after.id, atomId: "a" });
    const reach = electronMarkInkRadius(probe);
    // Beside that point: the frame clear of the path by more than the pixel the old test spared, the ink
    // within the 1 px clearance of the drawn edge.
    const offset = Math.max(10.05, below + reach + 0.5);
    const mark = chargeMark("charge", { x: edge.x, y: 300 + offset }, { objectId: after.id, atomId: "a" });
    const { moved, objects } = clear(before, after, "a", mark);
    const molecules = objects.filter(object => object.type === "molecule");
    // Where the frame test alone cannot see it (a bold band is narrow enough that the frame finds it first).
    const onlyTheInkMeets = offset < below + reach + 1;
    if (style.name !== "bold") expect(onlyTheInkMeets, `${style.name}: a probe the frame misses`).toBe(true);
    if (onlyTheInkMeets) {
      expect(frameMeetsPath(mark, after.atoms[0]!, after.atoms[2]!), `${style.name}: the frame meets the path`).toBe(false);
      expect(moved, `${style.name}: the ink meets the drawn ${style.name} bond`).toBeDefined();
    } else {
      // Clear by both tests: it stays.
      expect(moved).toBeUndefined();
      expectInkClear(mark, molecules, `${style.name} (unmoved)`);
    }
    if (moved) {
      expectInkClear(moved, molecules, style.name);
      const { own, other } = lead([after], after.id, "a", centreOf(moved));
      expect(other - own).toBeGreaterThanOrEqual(margin);
    }
  });
});

describe("a moved mark never lands on an existing label or another molecule", () => {
  it("steps off another molecule's label and an existing label of its own molecule", () => {
    const kind = rings[0]!;
    const before = ring(kind);
    const atomId = "r1";
    const point = nativeChargePlacementPointForAtom(before, atomId, [before], page.width, page.height)!;
    const mark = chargeMark("charge", point, { objectId: before.id, atomId });
    const after = withGroup(before, kind, 1, groups[1]!);
    const first = clear(before, after, atomId, mark).moved!;
    const spot = centreOf(first);
    // Another molecule's chlorine where the mark went.
    const chlorine = molecule([{ id: "cl", element: "Cl", formalCharge: 0, x: spot.x, y: spot.y }], [], "other");
    const second = clear(before, after, atomId, mark, [chlorine]);
    expect(second.moved).toBeDefined();
    expect(centreOf(second.moved!)).not.toEqual(spot);
    expectInkClear(second.moved!, second.objects.filter(object => object.type === "molecule"), "beside another molecule");
    expect(distance(centreOf(second.moved!), spot)).toBeGreaterThan(electronMarkInkRadius(first));
    expect(lead([after, chlorine], after.id, atomId, centreOf(second.moved!)).lead).toBeGreaterThanOrEqual(margin);
    // A bromine of the same molecule (drawn before the edit, bonded to nothing) where the mark went.
    const bromine: MoleculeAtom = { id: "br", element: "Br", formalCharge: 0, x: spot.x, y: spot.y };
    const beforeWithBr = molecule([...before.atoms, bromine], before.bonds);
    const afterWithBr = molecule([...after.atoms, bromine], after.bonds);
    const third = clear(beforeWithBr, afterWithBr, atomId, mark);
    expect(third.moved).toBeDefined();
    expectInkClear(third.moved!, third.objects.filter(object => object.type === "molecule"), "beside its own molecule's label");
    expect(lead([afterWithBr], after.id, atomId, centreOf(third.moved!)).lead).toBeGreaterThanOrEqual(margin);
  });
});

describe("a ring closed around a charged atom that gained no bond", () => {
  it("names every atom on the new ring, and clearing for that atom takes its mark out with the margin", () => {
    // Five bonds of a six-membered ring, then the sixth (r5–r0) closes it; r2 gains no bond.
    const closed = ring(rings[1]!);
    const before = molecule(closed.atoms, closed.bonds.filter(bond => bond.id !== "rb5"));
    const owner = { objectId: before.id, atomId: "r2" };
    // The sign sits on the side the ring closes, at the ring's centre: 22.0 / 22.0 from every ring atom.
    const mark = chargeMark("charge", { x: 300, y: 300 }, owner);
    expect(lead([closed], closed.id, "r2", centreOf(mark)).lead).toBeCloseTo(0, 9);
    const gainedBond = new Set(["r5", "r0"]);
    const onRing = atomIdsOnRingsClosedByNewBonds(before, closed);
    expect(onRing).toEqual(["r0", "r1", "r2", "r3", "r4", "r5"]);
    expect(onRing.filter(atomId => !gainedBond.has(atomId))).toContain("r2");
    expect(atomIdsOnRingsClosedByNewBonds(before, before)).toEqual([]);
    const { moved, objects } = clear(before, closed, "r2", mark);
    expect(moved).toBeDefined();
    const { own, other } = lead([closed], closed.id, "r2", centreOf(moved!));
    expect(other - own, `${own.toFixed(1)} / ${other.toFixed(1)}`).toBeGreaterThanOrEqual(margin);
    expect(inside(centreOf(moved!), closed.atoms)).toBe(false);
    expectInkClear(moved!, objects.filter(object => object.type === "molecule"), "closed ring");
    // A bond that closes no ring names no atom.
    const opened = molecule([...before.atoms, { id: "x", element: "C", formalCharge: 0, x: 400, y: 400 }],
      [...before.bonds, { id: "rx", fromAtomId: "r3", toAtomId: "x", order: "single" }]);
    expect(atomIdsOnRingsClosedByNewBonds(before, opened)).toEqual([]);
  });
});

describe("the charge tool measures its lead against every molecule on the page", () => {
  it("methylcyclohexane beside a separate chlorine at its spot: leads every atom on the page, off the chlorine's label", () => {
    const kind = rings[1]!;
    const target = withGroup(ring(kind), kind, 0, groups[1]!);
    for (let index = 0; index < kind.size; index++) {
      const atomId = `r${index}`;
      const alone = nativeChargePlacementPointForAtom(target, atomId, [target], page.width, page.height)!;
      // A chlorine of another molecule drawn exactly where the sign would go (read against its own molecule
      // only, the spot stayed on the chlorine's centre: lead -13.5 px on r1).
      const chlorine = molecule([{ id: "cl", element: "Cl", formalCharge: 0, x: alone.x, y: alone.y }], [], "other");
      const objects: DocumentObject[] = [target, chlorine];
      const point = nativeChargePlacementPointForAtom(target, atomId, objects, page.width, page.height)!;
      const context = `methylcyclohexane r${index}`;
      expect(point, context).toBeDefined();
      const { own, other } = lead([target, chlorine], target.id, atomId, point);
      expect(other - own, `${context}: ${own.toFixed(1)} / ${other.toFixed(1)}`).toBeGreaterThanOrEqual(margin);
      expectInkClear(chargeMark("charge", point, { objectId: target.id, atomId }), objects, context);
      // The page index gives the same point, bit for bit, in either page order.
      expect(nativeChargePlacementPointForAtom(target, atomId, ElectronMarkPlacementIndex.of(objects), page.width, page.height)).toStrictEqual(point);
      const reversed: DocumentObject[] = [chlorine, target];
      expect(nativeChargePlacementPointForAtom(target, atomId, reversed, page.width, page.height)).toStrictEqual(point);
      expect(nativeChargePlacementPointForAtom(target, atomId, ElectronMarkPlacementIndex.of(reversed), page.width, page.height)).toStrictEqual(point);
      // An index cut before the chlorine reads the page without it.
      expect(nativeChargePlacementPointForAtom(target, atomId, ElectronMarkPlacementIndex.of(objects).before(1), page.width, page.height))
        .toStrictEqual(alone);
    }
  });

  it("keeps the sign off another molecule's label even where the spot already leads by the margin", () => {
    const kind = rings[1]!;
    const target = ring(kind);
    const alone = nativeChargePlacementPointForAtom(target, "r0", [target], page.width, page.height)!;
    // A long label whose atom, 40 px to the left, is far from the spot (it leads by 18 px) but whose ink,
    // running right, covers it.
    const label = molecule([{ id: "far", element: "CH2CH2CH2OH", formalCharge: 0, x: alone.x - 40, y: alone.y }], [], "other");
    expect(lead([target, label], target.id, "r0", alone).lead).toBeGreaterThanOrEqual(margin);
    const objects: DocumentObject[] = [target, label];
    const boxes = labelBoxes([label]);
    const probe = chargeMark("probe", alone, { objectId: target.id, atomId: "r0" });
    const covered = boxes.some(box => boxDistance(alone, box) <= electronMarkInkRadius(probe));
    const point = nativeChargePlacementPointForAtom(target, "r0", objects, page.width, page.height)!;
    expect(covered, "the long label covers the scored spot").toBe(true);
    expect(point).not.toEqual(alone);
    expectInkClear(chargeMark("charge", point, { objectId: target.id, atomId: "r0" }), objects, "beside a long label");
    expect(nativeChargePlacementPointForAtom(target, "r0", ElectronMarkPlacementIndex.of(objects), page.width, page.height)).toStrictEqual(point);
  });
});

describe("every smallest ring a new bond closes", () => {
  // A square of 66 px bonds a–b–c–d; the diagonal a–c closes two triangles, a–b–c and a–c–d.
  const side = 66;
  const corners: MoleculeAtom[] = [
    { id: "a", element: "C", formalCharge: 0, x: 200, y: 200 },
    { id: "b", element: "C", formalCharge: 0, x: 200 + side, y: 200 },
    { id: "c", element: "C", formalCharge: 0, x: 200 + side, y: 200 + side },
    { id: "d", element: "C", formalCharge: 0, x: 200, y: 200 + side }
  ];
  const square = molecule(corners, [["a", "b"], ["b", "c"], ["c", "d"], ["d", "a"]]
    .map(([from, to]) => ({ id: `${from}${to}`, fromAtomId: from!, toAtomId: to!, order: "single" as const })));
  const diagonal = molecule(corners, [...square.bonds, { id: "ac", fromAtomId: "a", toAtomId: "c", order: "single" }]);

  it("names the atoms of both triangles", () => {
    expect(atomIdsOnRingsClosedByNewBonds(square, diagonal)).toEqual(["a", "b", "c", "d"]);
    // Both diagonals of an open chain a–b–c–d close one triangle each, and together every atom.
    const chain = molecule(corners, square.bonds.filter(bond => bond.id !== "da"));
    expect(atomIdsOnRingsClosedByNewBonds(chain, molecule(corners, [...chain.bonds, { id: "ac", fromAtomId: "a", toAtomId: "c", order: "single" }])))
      .toEqual(["a", "b", "c"]);
  });

  it.each([["a–b–c", ["a", "b", "c"]], ["a–c–d", ["a", "c", "d"]]] as const)("moves a mark of a out of the new triangle %s", (_, ids) => {
    const triangle = ids.map(id => corners.find(atom => atom.id === id)!);
    const centroid = { x: triangle.reduce((sum, atom) => sum + atom.x, 0) / 3, y: triangle.reduce((sum, atom) => sum + atom.y, 0) / 3 };
    const mark = chargeMark("charge", centroid, { objectId: diagonal.id, atomId: "a" });
    // Neither the frame nor the ink reaches the new bond: only the new ring covers the mark.
    expect(frameMeetsPath(mark, corners[0]!, corners[2]!)).toBe(false);
    for (const part of drawnBonds([diagonal]).filter(part => part.bondId === "ac")) {
      expect(inkDistance(centroid, part)).toBeGreaterThan(electronMarkInkRadius(mark) + 1);
    }
    const { moved, objects } = clear(square, diagonal, "a", mark);
    expect(moved).toBeDefined();
    for (const [p, q, r] of [["a", "b", "c"], ["a", "c", "d"]]) {
      expect(inside(centreOf(moved!), [p, q, r].map(id => corners.find(atom => atom.id === id)!))).toBe(false);
    }
    expectInkClear(moved!, objects.filter(object => object.type === "molecule"), `out of ${ids.join("–")}`);
  });
});

describe("rings closed by a new bond: every tied smallest ring, whatever the atom ids", () => {
  /**
   * Five diamonds in a row along an arc, closed end to end by a new bond j5–j0 across it: the new bond
   * closes 2^5 = 32 tied smallest rings (each diamond's outer or inner branch). A point inside the first
   * diamond lies inside exactly the 16 rings that take its outer branch. `outerId`/`innerId` name that
   * diamond's branches, so swapping them changes which comes first in atom id order.
   */
  function diamondChain(outerId: string, innerId: string, reversed: boolean) {
    const centre = { x: 400, y: 330 }, radius = 150, count = 5;
    const at = (angle: number, r: number) => ({ x: centre.x + Math.cos(angle) * r, y: centre.y + Math.sin(angle) * r });
    const joints = Array.from({ length: count + 1 }, (_, k) => ({ id: `j${k}`, element: "C", formalCharge: 0, ...at(Math.PI + k * Math.PI / count, radius) }));
    const atoms: MoleculeAtom[] = [...joints];
    const bonds: MoleculeBond[] = [];
    const outer: string[] = [], inner: string[] = [];
    for (let k = 1; k <= count; k++) {
      const middle = Math.PI + (k - 0.5) * Math.PI / count, chordRadius = radius * Math.cos(Math.PI / (2 * count));
      const o = k === 1 ? outerId : `o${k}`, i = k === 1 ? innerId : `i${k}`;
      outer.push(o); inner.push(i);
      atoms.push({ id: o, element: "C", formalCharge: 0, ...at(middle, radius + 30) }, { id: i, element: "C", formalCharge: 0, ...at(middle, chordRadius - 30) });
      for (const branch of [o, i]) for (const joint of [`j${k - 1}`, `j${k}`]) {
        bonds.push({ id: `${joint}-${branch}`, fromAtomId: joint, toAtomId: branch, order: "single" });
      }
    }
    const before = molecule(atoms, bonds);
    const closing: MoleculeBond = reversed ? { id: "close", fromAtomId: "j0", toAtomId: "j5", order: "single" }
      : { id: "close", fromAtomId: "j5", toAtomId: "j0", order: "single" };
    const after = molecule(atoms, [...bonds, closing]);
    const point = (id: string) => atoms.find(atom => atom.id === id)!;
    // Every one of the 32 rings, as polygons (the test's own oracle).
    const everyRing = Array.from({ length: 1 << count }, (_, choice) => {
      const ids = ["j0"];
      for (let k = 1; k <= count; k++) ids.push((choice >> (k - 1)) & 1 ? outer[k - 1]! : inner[k - 1]!, `j${k}`);
      return ids.map(point);
    });
    const firstDiamond = [point("j0"), point(outerId), point("j1"), point(innerId)];
    const inFirst = { x: firstDiamond.reduce((sum, p) => sum + p.x, 0) / 4, y: firstDiamond.reduce((sum, p) => sum + p.y, 0) / 4 };
    return { before, after, everyRing, inFirst, joints };
  }

  for (const [outerId, innerId] of [["a1", "b1"], ["b1", "a1"]] as const) for (const reversed of [false, true]) {
    it(`moves a charge out of the first diamond (outer ${outerId}, inner ${innerId}, new bond ${reversed ? "j0→j5" : "j5→j0"})`, () => {
      const { before, after, everyRing, inFirst, joints } = diamondChain(outerId, innerId, reversed);
      expect(everyRing.filter(ring => inside(inFirst, ring))).toHaveLength(16);
      const mark = chargeMark("charge", inFirst, { objectId: before.id, atomId: "j0" });
      // Nothing of the new bond reaches the mark: only the rings it closed cover it.
      expect(frameMeetsPath(mark, joints[0]!, joints[5]!)).toBe(false);
      expect(atomIdsOnRingsClosedByNewBonds(before, after)).toEqual(after.atoms.map(atom => atom.id));
      const { moved } = clear(before, after, "j0", mark);
      expect(moved, "the charge inside a ring the new bond closed is moved").toBeDefined();
      for (const ring of everyRing) expect(inside(centreOf(moved!), ring)).toBe(false);
    });
  }

  it("closes a 16,000-atom chain into one ring without recursion, quickly", () => {
    const length = 16000, radius = length * 22 / (2 * Math.PI), offset = radius + 200;
    const atoms: MoleculeAtom[] = Array.from({ length }, (_, index) => ({ id: `c${index}`, element: "C", formalCharge: 0,
      x: offset + Math.cos(2 * Math.PI * index / length) * radius, y: offset + Math.sin(2 * Math.PI * index / length) * radius }));
    const bonds: MoleculeBond[] = atoms.slice(1).map((atom, index) => ({ id: `b${index}`, fromAtomId: atoms[index]!.id, toAtomId: atom.id, order: "single" }));
    const before = molecule(atoms, bonds);
    const after = molecule(atoms, [...bonds, { id: "close", fromAtomId: atoms[length - 1]!.id, toAtomId: atoms[0]!.id, order: "single" }]);
    const started = performance.now();
    // The ring's atoms were found by a walk one stack frame per atom, which overflowed here.
    expect(atomIdsOnRingsClosedByNewBonds(before, after)).toHaveLength(length);
    // A mark of the atom farthest from the new bond, well outside the ring: judged against the whole new
    // ring (its parity carried round all 16,000 bonds), it stays.
    const far = atoms[length / 2]!, bigPage = 2 * offset;
    const outside = chargeMark("outside", { x: far.x - 120, y: far.y }, { objectId: before.id, atomId: far.id });
    expect(electronMarksClearingNewNeighbors(before, after, far.id, [after, outside], bigPage, bigPage, new Set([outside.id]))).toEqual([]);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe("clearing stays linear in the molecule", () => {
  /**
   * A chain of `length` labelled nitrogens packed 1.5 px apart in a block about 75 px across, so every label
   * is within reach of the mark; its last atom is charged, and a new bond off that atom covers the sign.
   * Returns how many times the clearing read an atom of the edited molecule.
   */
  function atomReads(length: number): number {
    const columns = 50;
    const atoms: MoleculeAtom[] = Array.from({ length }, (_, index) => {
      const row = Math.floor(index / columns), column = row % 2 ? columns - 1 - index % columns : index % columns;
      return { id: `n${String(index).padStart(5, "0")}`, element: "N", formalCharge: 0, x: 200 + column * 1.5, y: 200 + row * 1.5 };
    });
    const bonds: MoleculeBond[] = atoms.slice(1).map((atom, index) => ({ id: `b${index}`, fromAtomId: atoms[index]!.id, toAtomId: atom.id, order: "single" }));
    const before = molecule(atoms, bonds);
    const last = atoms[0]!;
    const tip: MoleculeAtom = { id: "tip", element: "C", formalCharge: 0, x: last.x - 22, y: last.y };
    let count = 0;
    const counted = new Proxy([...atoms, tip], { get(target, property, receiver) {
      if (typeof property === "string" && /^\d+$/.test(property)) count += 1;
      return Reflect.get(target, property, receiver);
    } });
    const after = { ...molecule([...atoms, tip], [...bonds, { id: "tipBond", fromAtomId: last.id, toAtomId: "tip", order: "single" }]), atoms: counted };
    const mark = chargeMark("charge", { x: last.x - 11, y: last.y }, { objectId: before.id, atomId: last.id });
    const moved = electronMarksClearingNewNeighbors(before, after, last.id, [after, mark], page.width, page.height, new Set([mark.id]));
    expect(moved).toHaveLength(1);
    return count;
  }

  it("reads the atoms a number of times in proportion to a compact 2000-atom chain, not its square", () => {
    const small = atomReads(500), large = atomReads(2000);
    // Planning one label at a time (a pass over the molecule per label near the mark) read 2000² atoms.
    expect(large).toBeLessThan(small * 4 * 1.5);
    expect(large).toBeLessThan(2000 * 400);
  });
});

describe("coordinates too large to grid exactly", () => {
  it("places and clears a charge on a molecule near 1e18 px without looping", () => {
    // At 1e18 a grid cell index is past 2^53: adding one leaves it unchanged.
    const base = 1e18, step = 4096;
    const atoms: MoleculeAtom[] = [
      { id: "a", element: "C", formalCharge: 0, x: base, y: base },
      { id: "b", element: "N", formalCharge: 0, x: base + step, y: base },
      { id: "c", element: "C", formalCharge: 0, x: base, y: base + step }
    ];
    const before = molecule(atoms, [{ id: "ab", fromAtomId: "a", toAtomId: "b", order: "single" }]);
    const after = molecule(atoms, [...before.bonds, { id: "ac", fromAtomId: "a", toAtomId: "c", order: "double" }]);
    const huge = 4e18;
    for (const target of [before, after]) {
      const point = nativeChargePlacementPointForAtom(target, "a", [target], huge, huge);
      if (point) expect(Number.isFinite(point.x) && Number.isFinite(point.y)).toBe(true);
      expect(nativeChargePlacementPointForAtom(target, "a", ElectronMarkPlacementIndex.of([target]), huge, huge)).toStrictEqual(point);
    }
    const mark = chargeMark("charge", { x: base + step / 2, y: base }, { objectId: before.id, atomId: "a" });
    const moved = electronMarksClearingNewNeighbors(before, after, "a", [after, mark], huge, huge, new Set([mark.id]));
    expect(moved.length).toBeLessThanOrEqual(1);
    expect(atomIdsOnRingsClosedByNewBonds(before, after)).toEqual([]);
  });
});
