// A charge mark beside a ring or a crowded atom must say which atom is charged: its centre is nearer its
// own atom than any other atom by `electronMarkOwnLeadMarginPx` (a quarter of the bond length, 5.5 px at
// the default 22 px bond), and its drawn ink keeps clear of every bond's drawn ink (every line of a double
// or triple bond, a wedge, a bold band) and every atom label. That holds for the charge tool
// (`nativeChargePlacementPointForAtom`) and for a mark moved clear of a new bond
// (`electronMarksClearingNewNeighbors`). Placement on a bare atom is unchanged except at a page edge, where
// the old sign met the atom's label. Every spot stays within the association reach (`electronMarkPlacementReachPx`).
//
// The charge tool places its sign on the molecule as it is before the charge: the sign then makes a ring
// carbon draw its "C". The sign's ink keeps clear of that label too, and of every other label. Where no
// spot both clears it and leads by the margin, the clear spot with the largest lead is taken, never a tie.
//
// The oracle for drawn bonds is the page render plan (`planPageSvgRender`), read independently of the
// placement code; labels are read from their glyph ink boxes (`atomLabelInkBoxes`).
import { describe, expect, it } from "vitest";
import { createEmptyDocument, type DocumentObject, type ElectronMarkObject, type MoleculeAtom, type MoleculeBond,
  type MoleculeObject } from "@chemdraft/chem-core";
import {
  atomIdsOnRingsClosedByNewBonds, atomLabelInkBoxes, distanceToSegment, electronMarkInkRadius, electronMarkOwnLeadBondFraction, electronMarkPlacementReachPx,
  electronMarkOwnLeadMarginPx, electronMarksClearingNewNeighbors, ElectronMarkPlacementIndex, nativeChargePlacementPointForAtom,
  nativeLegacyChargeSlotPointForAtom, nativeRadicalPlacementPointForAtom, planMoleculeAtomLabels, planPageSvgRender,
  pointInsideRingsClosedByNewBonds, ringsClosedByNewBondsStorage, type LayoutBounds, type LayoutPoint, type NativeChargePlacementSign,
  type PageSvgFragment
} from "./index";
import { chargedByMark, signLabelGlyphInkGap, signMeetsLabelGlyphInk } from "./chargeSignLabelGlyphInk.fixture";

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

/** Leads within this many px count as a tie: the placement never settles on one. */
const tieTolerance = 0.5;

/** `target` as drawn once the charge tool's sign is on `atomId`: the mark carries the atom's +1 (a ring carbon then draws "C"). */
function chargedAt(target: MoleculeObject, atomId: string): MoleculeObject {
  return { ...target, atoms: target.atoms.map(atom => atom.id === atomId ? { ...atom, formalCharge: 1, markCharge: 1 } : atom) };
}

/**
 * Whether any spot of the placement's documented search (the bisectors of the gaps between the atom's
 * bonds and every 15° from straight up; 0.5 px steps from the placement radius, 24 px, in to a quarter
 * bond) leads `atomId` by the margin among every atom of `page`, with a sign's ink a pixel clear of
 * every drawn bond, label and atom of `page` and outside the ring `ringIds`.
 */
function marginSpotExists(page: readonly MoleculeObject[], ownerId: string, atomId: string, ringIds: readonly string[]): boolean {
  const owner = page.find(candidate => candidate.id === ownerId)!;
  const origin = owner.atoms.find(atom => atom.id === atomId)!;
  const reach = electronMarkInkRadius(chargeMark("probe", origin, { objectId: ownerId, atomId }));
  const parts = drawnBonds(page), boxes = labelBoxes(page);
  const ring = ringIds.map(id => owner.atoms.find(atom => atom.id === id)!);
  const neighbours = owner.bonds.flatMap(bond => bond.fromAtomId === atomId ? [bond.toAtomId] : bond.toAtomId === atomId ? [bond.fromAtomId] : [])
    .map(id => owner.atoms.find(atom => atom.id === id)!).map(atom => Math.atan2(atom.y - origin.y, atom.x - origin.x)).sort((a, b) => a - b);
  const bisectors = neighbours.map((angle, index) => {
    const next = index === neighbours.length - 1 ? neighbours[0]! + 2 * Math.PI : neighbours[index + 1]!;
    return (angle + next) / 2;
  });
  const directions = [...bisectors, ...Array.from({ length: 24 }, (_, index) => -Math.PI / 2 + index * Math.PI / 12)];
  for (const angle of directions) for (let index = 48; index >= 11; index--) {
    const centre = { x: origin.x + Math.cos(angle) * index * 0.5, y: origin.y + Math.sin(angle) * index * 0.5 };
    if (lead(page, ownerId, atomId, centre).lead < margin || inside(centre, ring)) continue;
    if (parts.some(part => inkDistance(centre, part) < reach + 1) || boxes.some(box => boxDistance(centre, box) < reach + 1)) continue;
    if (page.some(candidate => candidate.atoms.some(atom => distance(centre, atom) < reach))) continue;
    return true;
  }
  return false;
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
    it(`${kind.name} with ${group.name}: every position leads its own atom (by the margin where a clear spot does), clear of bonds and labels`, () => {
      const ringIds = Array.from({ length: kind.size }, (_, index) => `r${index}`);
      for (let index = 0; index < kind.size; index++) {
        const target = withGroup(ring(kind), kind, index, group);
        const atomId = `r${index}`;
        const context = `${kind.name} ${group.name} r${index}`;
        expect(electronMarkOwnLeadMarginPx(target, atomId)).toBeCloseTo(margin, 9);
        const point = nativeChargePlacementPointForAtom(target, atomId, [target], page.width, page.height)!;
        // Drawn with the sign on it: the charged ring carbon draws its "C".
        const drawn = chargedAt(target, atomId);
        expect(planMoleculeAtomLabels(drawn).some(plan => plan.atom.id === atomId)).toBe(true);
        const { own, other } = lead([target], target.id, atomId, point);
        expect(other - own, `${context}: ${own.toFixed(1)} / ${other.toFixed(1)}`)
          .toBeGreaterThanOrEqual(marginSpotExists([drawn], target.id, atomId, ringIds) ? margin : tieTolerance + 1e-9);
        const mark = chargeMark("charge", point, { objectId: target.id, atomId });
        expectInkClear(mark, [drawn], context);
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

describe("the charge tool keeps clear of the label its own sign brings", () => {
  // Benzene, OMe typed on ring atom k, then the charge tool on that carbon: the sign makes it draw "C". The
  // sign was placed 13.5 px out, leading by the margin, with its ink on that "C" (k = 0, 1, 3, 5).
  const kind = rings[0]!, group = groups[0]!;
  for (let index = 0; index < kind.size; index++) {
    it(`benzene with OMe on r${index}: the circled sign's ink meets no label, and it leads its own atom clearly`, () => {
      const target = withGroup(ring(kind), kind, index, group);
      const atomId = `r${index}`;
      const point = nativeChargePlacementPointForAtom(target, atomId, [target], page.width, page.height)!;
      const drawn = chargedAt(target, atomId);
      expect(planMoleculeAtomLabels(drawn).find(plan => plan.atom.id === atomId)?.label).toBe("C");
      const mark = { ...chargeMark("charge", point, { objectId: target.id, atomId }), chargeStyle: "circled" as const };
      const reach = electronMarkInkRadius(mark);
      // Glyph ink of every label as drawn (the "C" and the OMe), each by more than the sign's reach.
      for (const box of labelBoxes([drawn])) expect(boxDistance(point, box), `r${index}: ink meets a label`).toBeGreaterThan(reach);
      expectInkClear(mark, [drawn], `r${index}`);
      expect(lead([target], target.id, atomId, point).lead).toBeGreaterThan(tieTolerance);
      // The page index gives the same point, bit for bit.
      expect(nativeChargePlacementPointForAtom(target, atomId, ElectronMarkPlacementIndex.of([target]), page.width, page.height)).toStrictEqual(point);
      // A radical dot's first spot is the scored slot, unchanged.
      expect(nativeRadicalPlacementPointForAtom(target, atomId, [target], page.width, page.height))
        .toStrictEqual(nativeLegacyChargeSlotPointForAtom(target, atomId, [target], page.width, page.height));
    });
  }
});

/** An atom of `element` at `centre` with 22 px single bonds to carbons at `degrees` (page angles, y down). */
function star(element: string, centre: LayoutPoint, degrees: readonly number[]): MoleculeObject {
  return molecule([{ id: "a", element, formalCharge: 0, ...centre }, ...degrees.map((angle, index) => ({ id: `n${index}`, element: "C",
    formalCharge: 0, x: centre.x + bondLength * Math.cos(angle * Math.PI / 180), y: centre.y + bondLength * Math.sin(angle * Math.PI / 180) }))],
  degrees.map((_, index) => ({ id: `b${index}`, fromAtomId: "a", toAtomId: `n${index}`, order: "single" as const })));
}

/** The sign the tool places for `sign`, centred on `centre` (as drawn: its frame kept on the page). */
function toolSign(sign: NativeChargePlacementSign, centre: LayoutPoint): ElectronMarkObject {
  const shown = { x: Math.min(Math.max(centre.x, 9), page.width - 9), y: Math.min(Math.max(centre.y, 9), page.height - 9) };
  return { ...chargeMark("sign", shown, { objectId: "molecule", atomId: "a" }), charge: sign.charge,
    ...(sign.radical ? { radical: true } : {}), ...(sign.chargeStyle ? { chargeStyle: sign.chargeStyle } : {}) };
}

/**
 * Whether some spot round atom `a` of `target` (every 5° from straight up; 0.5 px steps from a quarter bond out
 * to three bonds) leads it by more than the tie tolerance with the sign's ink clear of every drawn bond, label
 * (by its box) and atom of `drawn`, outside every ring of `ringIds`, and on the page.
 */
function clearLeadingSpotExists(target: MoleculeObject, drawn: MoleculeObject, sign: NativeChargePlacementSign, ringIds: readonly string[] = []): boolean {
  const origin = target.atoms.find(atom => atom.id === "a")!;
  const reach = electronMarkInkRadius(toolSign(sign, origin));
  const parts = drawnBonds([drawn]), boxes = labelBoxes([drawn]);
  const ring = ringIds.map(id => target.atoms.find(atom => atom.id === id)!);
  for (let step = 0; step < 72; step++) for (let index = 11; index <= 132; index++) {
    const angle = -Math.PI / 2 + step * Math.PI / 36;
    const centre = { x: origin.x + Math.cos(angle) * index * 0.5, y: origin.y + Math.sin(angle) * index * 0.5 };
    if (centre.x < 9 || centre.y < 9 || centre.x > page.width - 9 || centre.y > page.height - 9) continue;
    if (lead([target], target.id, "a", centre).lead <= tieTolerance || (ring.length && inside(centre, ring))) continue;
    if (parts.some(part => inkDistance(centre, part) < reach + 1) || boxes.some(box => boxDistance(centre, box) < reach + 1)) continue;
    if (drawn.atoms.some(atom => distance(centre, atom) < reach)) continue;
    return true;
  }
  return false;
}

const signs: { name: string; sign: NativeChargePlacementSign }[] = [
  { name: "+1", sign: { charge: 1 } }, { name: "-1", sign: { charge: -1 } },
  { name: "2+", sign: { charge: 2 } }, { name: "2-", sign: { charge: -2 } },
  { name: "radical cation", sign: { charge: 1, radical: true } }, { name: "radical anion", sign: { charge: -1, radical: true } },
  { name: "plain +1", sign: { charge: 1, chargeStyle: "plain" } }
];

describe("the charge tool keeps every spot clear of its own atom's label as drawn with the charge", () => {
  it("a terminal C, N, O or S with its one bond at 285°: the old open slot put the sign on H2C, H3N, H2O, H2S, HN", () => {
    for (const element of ["C", "N", "O", "S"]) for (const { name, sign } of signs) {
      const target = star(element, { x: 200, y: 200 }, [285]);
      const drawn = chargedByMark(target, "a", sign.charge, sign.radical === true);
      const context = `${element} ${name}`;
      const point = nativeChargePlacementPointForAtom(target, "a", [target], page.width, page.height, undefined, sign)!;
      const mark = toolSign(sign, point);
      const reach = electronMarkInkRadius(mark);
      expect(signLabelGlyphInkGap([drawn], centreOf(mark), reach), `${context}: glyph ink`).toBeGreaterThanOrEqual(1);
      expectInkClear(mark, [drawn], context);
      // A terminal atom has room: the sign leads its own atom by the margin.
      expect(lead([target], target.id, "a", point).lead, context).toBeGreaterThanOrEqual(margin);
      expect(nativeChargePlacementPointForAtom(target, "a", ElectronMarkPlacementIndex.of([target]), page.width, page.height, undefined, sign))
        .toStrictEqual(point);
      // A radical dot's first spot is the scored slot, unchanged.
      expect(nativeRadicalPlacementPointForAtom(target, "a", [target], page.width, page.height))
        .toStrictEqual(nativeLegacyChargeSlotPointForAtom(target, "a", [target], page.width, page.height));
    }
    // The +1 of the report: the old slot (the radical dot's spot) is the one whose ink met the label.
    const ammonium = star("N", { x: 200, y: 200 }, [285]);
    const slot = nativeLegacyChargeSlotPointForAtom(ammonium, "a", [ammonium], page.width, page.height)!;
    expect(signMeetsLabelGlyphInk([chargedByMark(ammonium, "a", 1)], slot, electronMarkInkRadius(toolSign({ charge: 1 }, slot)))).toBe(true);
    expect(nativeChargePlacementPointForAtom(ammonium, "a", [ammonium], page.width, page.height)).not.toEqual(slot);
  });

  it("every bond angle and every sign: a terminal C, N, O or S keeps the sign's ink off every label", () => {
    for (const element of ["C", "N", "O", "S"]) for (let angle = 0; angle < 360; angle += 15) for (const { name, sign } of signs) {
      const target = star(element, { x: 200, y: 200 }, [angle]);
      const drawn = chargedByMark(target, "a", sign.charge, sign.radical === true);
      const point = nativeChargePlacementPointForAtom(target, "a", [target], page.width, page.height, undefined, sign)!;
      const mark = toolSign(sign, point);
      expect(signLabelGlyphInkGap([drawn], centreOf(mark), electronMarkInkRadius(mark)), `${element} ${angle}° ${name}`).toBeGreaterThanOrEqual(1);
      expect(lead([target], target.id, "a", point).lead, `${element} ${angle}° ${name}`).toBeGreaterThanOrEqual(margin);
    }
  });

  it("at the page's top edge (C at y = 9, bonds at 0° and 120°): the sign is not drawn inside its own CH", () => {
    const target = star("C", { x: 200, y: 9 }, [0, 120]);
    const drawn = chargedByMark(target, "a", 1);
    const slot = nativeLegacyChargeSlotPointForAtom(target, "a", [target], page.width, page.height)!;
    const reach = electronMarkInkRadius(toolSign({ charge: 1 }, slot));
    // The old slot, drawn clamped onto the page, sat 11 px from the atom, inside the label.
    expect(distance(centreOf(toolSign({ charge: 1 }, slot)), { x: 200, y: 9 })).toBeCloseTo(11, 6);
    expect(signMeetsLabelGlyphInk([drawn], centreOf(toolSign({ charge: 1 }, slot)), reach)).toBe(true);
    const point = nativeChargePlacementPointForAtom(target, "a", [target], page.width, page.height)!;
    const mark = toolSign({ charge: 1 }, point);
    expect(centreOf(mark)).toEqual(point);
    expect(signLabelGlyphInkGap([drawn], point, reach)).toBeGreaterThanOrEqual(1);
    expectInkClear(mark, [drawn], "top edge");
    expect(lead([target], target.id, "a", point).lead).toBeGreaterThan(tieTolerance);
    expect(nativeChargePlacementPointForAtom(target, "a", ElectronMarkPlacementIndex.of([target]), page.width, page.height)).toStrictEqual(point);
  });
});

describe("the charge tool sizes the sign and predicts the label by the charge it applies", () => {
  it("a circled 2+ on O with bonds at 0°, 135° and 270° clears the OH it draws at its own 8.31 px reach", () => {
    const target = star("O", { x: 200, y: 200 }, [0, 135, 270]);
    const sign: NativeChargePlacementSign = { charge: 2 };
    const mark = toolSign(sign, { x: 0, y: 0 });
    expect(electronMarkInkRadius(mark)).toBeCloseTo(8.31, 2);
    const drawn = chargedByMark(target, "a", 2);
    expect(planMoleculeAtomLabels(drawn).find(plan => plan.atom.id === "a")?.label).toBe("OH");
    const point = nativeChargePlacementPointForAtom(target, "a", [target], page.width, page.height, undefined, sign)!;
    const placed = toolSign(sign, point);
    expectInkClear(placed, [drawn], "O 2+");
    expect(signLabelGlyphInkGap([drawn], point, electronMarkInkRadius(placed))).toBeGreaterThanOrEqual(1);
    expect(lead([target], target.id, "a", point).lead).toBeGreaterThan(tieTolerance);
    // The spot a +1 takes is too near the OH for the 2+ (before, the tool placed every sign there).
    const asSingle = nativeChargePlacementPointForAtom(target, "a", [target], page.width, page.height)!;
    expect(labelBoxes([drawn]).some(box => boxDistance(asSingle, box) <= electronMarkInkRadius(placed))).toBe(true);
    expect(nativeChargePlacementPointForAtom(target, "a", ElectronMarkPlacementIndex.of([target]), page.width, page.height, undefined, sign))
      .toStrictEqual(point);
  });

  it("an omitted sign is a +1 in the default style", () => {
    for (const element of ["C", "N", "O"]) {
      const target = star(element, { x: 200, y: 200 }, [90, 210, 330]);
      expect(nativeChargePlacementPointForAtom(target, "a", [target], page.width, page.height, undefined, { charge: 1 }))
        .toStrictEqual(nativeChargePlacementPointForAtom(target, "a", [target], page.width, page.height));
    }
  });
});

describe("the charge tool returns a tie only when no clear spot round the atom leads", () => {
  it("Et3NH+ (N with three bonds at 90°, 210° and 330°): the sign leads N, not 22 / 22 / 22 px", () => {
    const target = star("N", { x: 200, y: 200 }, [90, 210, 330]);
    const point = nativeChargePlacementPointForAtom(target, "a", [target], page.width, page.height)!;
    expect(point).not.toEqual({ x: 200, y: 178 });
    expect(lead([target], target.id, "a", point).lead).toBeGreaterThan(tieTolerance);
    const drawn = chargedByMark(target, "a", 1);
    expectInkClear(toolSign({ charge: 1 }, point), [drawn], "Et3NH+");
    expect(signLabelGlyphInkGap([drawn], point, electronMarkInkRadius(toolSign({ charge: 1 }, point)))).toBeGreaterThanOrEqual(1);
    expect(nativeChargePlacementPointForAtom(target, "a", ElectronMarkPlacementIndex.of([target]), page.width, page.height)).toStrictEqual(point);
    // The radical dot keeps the scored slot (the tie).
    expect(nativeRadicalPlacementPointForAtom(target, "a", [target], page.width, page.height)).toEqual({ x: 200, y: 178 });
  });

  it("crowded atoms of three, four and five bonds: a lead of more than 0.5 px wherever any clear spot gives one", () => {
    const layouts = [[90, 210, 330], [0, 90, 180, 270], [30, 120, 210, 300], [0, 72, 144, 216, 288], [0, 60, 120, 180, 240]];
    for (const element of ["C", "N", "O", "Si"]) for (const degrees of layouts) for (const sign of [{ charge: 1 }, { charge: -1 }, { charge: 2 }]) {
      const target = star(element, { x: 200, y: 200 }, degrees);
      const drawn = chargedByMark(target, "a", sign.charge);
      const context = `${element} ${degrees.join("/")} ${sign.charge}`;
      const point = nativeChargePlacementPointForAtom(target, "a", [target], page.width, page.height, undefined, sign)!;
      const placedLead = lead([target], target.id, "a", point).lead;
      if (placedLead <= tieTolerance) expect(clearLeadingSpotExists(target, drawn, sign), `${context}: a clear spot leads`).toBe(false);
      // Never on a label while a clear spot exists.
      const mark = toolSign(sign, point);
      if (signMeetsLabelGlyphInk([drawn], point, electronMarkInkRadius(mark))) {
        expect(clearLeadingSpotExists(target, drawn, sign), `${context}: on a label`).toBe(false);
      }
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

describe("a mark on a spiro centre leaves the new ring for a gap between the rings, within the reach", () => {
  /** A cyclohexane of 22 px bonds centred on `centre`, its first atom `first` (given its id), the rest `prefix`1..5. */
  const hexagon = (centre: LayoutPoint, start: number, first: string, prefix: string): MoleculeAtom[] => Array.from({ length: 6 }, (_, index) => ({
    id: index === 0 ? first : `${prefix}${index}`, element: "C", formalCharge: 0,
    x: centre.x + bondLength * Math.cos(start + index * Math.PI / 3), y: centre.y + bondLength * Math.sin(start + index * Math.PI / 3) }));
  const closed = (ids: readonly string[], prefix: string): MoleculeBond[] => ids.map((id, index) => ({
    id: `${prefix}${index}`, fromAtomId: id, toAtomId: ids[(index + 1) % ids.length]!, order: "single" as const }));
  /** `before`, and a second cyclohexane drawn on its atom `spiro` at `at`, centred one bond length out along `outward`. */
  function spiro(before: MoleculeObject, spiroId: string, at: LayoutPoint, outward: number) {
    const added = hexagon({ x: at.x + bondLength * Math.cos(outward), y: at.y + bondLength * Math.sin(outward) }, outward + Math.PI, spiroId, "s").slice(1);
    const after = { ...molecule([...before.atoms, ...added], [...before.bonds, ...closed([spiroId, ...added.map(atom => atom.id)], "sb")]), style: before.style };
    const rings = [before.atoms.slice(0, 6), [at, ...added]];
    return { after, rings };
  }
  const expectInGap = (moved: ElectronMarkObject | undefined, after: MoleculeObject, rings: LayoutPoint[][], atomId: string, at: LayoutPoint, context: string) => {
    expect(moved, context).toBeDefined();
    const centre = centreOf(moved!);
    for (const ring of rings) expect(inside(centre, ring), `${context}: inside a ring`).toBe(false);
    expect(distance(centre, at), context).toBeLessThanOrEqual(electronMarkPlacementReachPx(after));
    // Beside the spiro centre, level with it, in one of the two 60° gaps between the rings.
    expect(Math.abs(centre.y - at.y), context).toBeLessThan(1e-3);
    expect(Math.abs(centre.x - at.x), context).toBeGreaterThan(bondLength / 2);
    expectInkClear(moved!, [after], context);
    // Kept on its atom: every spot there is nearer a ring neighbour, so the owner is stored.
    expect(moved!.anchor, context).toEqual({ kind: "atom", objectId: after.id, atomId });
    expect(moved!.atomAssociation, context).toBe("explicit");
  };

  it("a circled 2+ with 5.6 px bond strokes: the ink-only search reaches the 24.8 px reach, out of both rings", () => {
    // The old ring below the spiro centre at (300, 300), the new one above it. Clearing's ink-only search once
    // stopped at 24 px, short of every ink-clear spot in the gaps, and left the sign inside the old ring at (300, 322).
    const style = { bondStrokeWidthPx: 5.6 };
    const at = { x: 300, y: 300 };
    const before = { ...molecule(hexagon({ x: 300, y: 322 }, -Math.PI / 2, "c", "l"), closed(["c", "l1", "l2", "l3", "l4", "l5"], "lb")), style };
    const { after, rings } = spiro(before, "c", at, -Math.PI / 2);
    const point = nativeChargePlacementPointForAtom(before, "c", [before], page.width, page.height, undefined, { charge: 2, chargeStyle: "circled" })!;
    expect(inside(point, rings[1]!)).toBe(true);
    const mark: ElectronMarkObject = { ...chargeMark("charge", point, { objectId: before.id, atomId: "c" }), charge: 2, chargeStyle: "circled" };
    const { moved } = clear(before, after, "c", mark);
    expectInGap(moved, after, rings, "c", at, "circled 2+");
    // Only past 24 px does a spot clear the 5.6 px strokes of both bonds of a gap.
    expect(distance(centreOf(moved!), at)).toBeGreaterThan(24);
  });

  it("a circled 2+ with 6 px bond strokes: the ink-only search reaches the full 24.8 px bound, not the 24.5 px grid point", () => {
    // With 6 px strokes no spot of the 0.5 px grid within the reach clears the ink of both bonds of a gap; the
    // bound itself (24.8 px, at (324.8, 300)) does, as (324.75, 300) does by 1.065 px. Searched only to 24.5 px,
    // the sign stayed inside the old ring at (300, 322).
    const style = { bondStrokeWidthPx: 6 };
    const at = { x: 300, y: 300 };
    const before = { ...molecule(hexagon({ x: 300, y: 322 }, -Math.PI / 2, "c", "l"), closed(["c", "l1", "l2", "l3", "l4", "l5"], "lb")), style };
    const { after, rings } = spiro(before, "c", at, -Math.PI / 2);
    const point = nativeChargePlacementPointForAtom(before, "c", [before], page.width, page.height, undefined, { charge: 2, chargeStyle: "circled" })!;
    const mark: ElectronMarkObject = { ...chargeMark("charge", point, { objectId: before.id, atomId: "c" }), charge: 2, chargeStyle: "circled" };
    const { moved } = clear(before, after, "c", mark);
    expectInGap(moved, after, rings, "c", at, "circled 2+, 6 px strokes");
    const centre = centreOf(moved!);
    expect(distance(centre, at)).toBeGreaterThan(24.5);
    expect(Math.abs(centre.x - at.x)).toBeCloseTo(24.8, 4);
  });

  it("the 6 px case turned 7.5° with bondLengthPx 25.5 / 1.15: a bound on the half-pixel grid is searched, out of both rings", () => {
    // J3 round 10. The association radius is 25.5 px, the reach 25 px: on the half-pixel grid. Turned 7.5°, a spot
    // searched at 25 px reads 25.00000000000003 px from the spiro centre, and a strict check refused every spot in
    // the gaps: the sign stayed inside the old ring. The bound is searched less `electronMarkReachRoundingPx`
    // (1e-6 px), and the reach is checked with that tolerance, well under the 0.5 px safety margin.
    const style = { bondStrokeWidthPx: 6, bondLengthPx: 25.5 / 1.15 };
    const at = { x: 300, y: 300 };
    const turn = 7.5 * Math.PI / 180;
    const turned = (point: LayoutPoint) => ({ x: at.x + (point.x - at.x) * Math.cos(turn) - (point.y - at.y) * Math.sin(turn),
      y: at.y + (point.x - at.x) * Math.sin(turn) + (point.y - at.y) * Math.cos(turn) });
    const turnAtoms = (object: MoleculeObject): MoleculeObject => ({ ...object, atoms: object.atoms.map(atom => ({ ...atom, ...turned(atom) })) });
    const upright = { ...molecule(hexagon({ x: 300, y: 322 }, -Math.PI / 2, "c", "l"), closed(["c", "l1", "l2", "l3", "l4", "l5"], "lb")), style };
    const { after: uprightAfter, rings: uprightRings } = spiro(upright, "c", at, -Math.PI / 2);
    const before = turnAtoms(upright), after = turnAtoms(uprightAfter);
    const rings = uprightRings.map(ring => ring.map(turned));
    expect(electronMarkPlacementReachPx(after)).toBeCloseTo(25, 12);
    const point = nativeChargePlacementPointForAtom(before, "c", [before], page.width, page.height, undefined, { charge: 2, chargeStyle: "circled" })!;
    expect(inside(point, rings[1]!)).toBe(true);
    const mark: ElectronMarkObject = { ...chargeMark("charge", point, { objectId: before.id, atomId: "c" }), charge: 2, chargeStyle: "circled" };
    const { moved } = clear(before, after, "c", mark);
    expect(moved).toBeDefined();
    const centre = centreOf(moved!);
    for (const ring of rings) expect(inside(centre, ring), "inside a ring").toBe(false);
    // At the bound, less the tolerance: within the reach, and well within the radius commit reads.
    expect(distance(centre, at)).toBeGreaterThan(24.5);
    expect(distance(centre, at)).toBeLessThanOrEqual(electronMarkPlacementReachPx(after));
    expectInkClear(moved!, [after], "turned 7.5°");
    expect(moved!.anchor).toEqual({ kind: "atom", objectId: after.id, atomId: "c" });
    expect(moved!.atomAssociation).toBe("explicit");
  });

  it.each(["radical-dot", "lone-pair"] as const)("a %s on the top atom of a cyclohexane, a spiro ring drawn there", kind => {
    // The app's cyclohexane at (300, 300), its top atom at (300, 278) carrying the mark the tool puts above it;
    // a ring is then attached there (spiro placement or the ring hotkey). Bounded by the reach, the mark once
    // fell back into the original ring at (300, 300); it goes into a gap, as at 1ba1883c, now within the reach.
    const before = ring(rings[1]!);
    const at = before.atoms[0]!;
    expect(at.x).toBeCloseTo(300, 9);
    expect(at.y).toBeCloseTo(278, 9);
    const { after, rings: drawn } = spiro(before, "r0", at, -Math.PI / 2);
    // Where the app's tool puts the mark above the atom (an 18 px frame either way), anchored to it.
    const centre = { x: 300, y: kind === "lone-pair" ? 253.7 : 256 };
    const mark: ElectronMarkObject = { id: "mark", type: "electron-mark", markKind: kind, x: centre.x - 9, y: centre.y - 9, width: 18, height: 18,
      rotation: 0, style: {}, anchor: { kind: "atom", objectId: before.id, atomId: "r0" },
      ...(kind === "lone-pair" ? { atomAssociation: "explicit" as const } : {}) };
    const { moved } = clear(before, after, "r0", mark);
    expectInGap(moved, after, drawn, "r0", at, kind);
    expect(moved!.markKind).toBe(kind);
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
      // Drawn with the sign on it, the ring carbon draws its "C": by the margin where a spot clear of it does.
      const drawn = chargedAt(target, atomId);
      const ringIds = Array.from({ length: kind.size }, (_, ring) => `r${ring}`);
      expect(other - own, `${context}: ${own.toFixed(1)} / ${other.toFixed(1)}`)
        .toBeGreaterThanOrEqual(marginSpotExists([drawn, chlorine], target.id, atomId, ringIds) ? margin : tieTolerance + 1e-9);
      expectInkClear(chargeMark("charge", point, { objectId: target.id, atomId }), [drawn, chlorine], context);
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

  it("keeps the sign off another molecule's label, within the association reach, even where the spot already leads by the margin", () => {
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
    // Every spot that leads clear of the label lies 36 px or more out, past the association reach (25.3 px
    // less 0.5 px), where the sign would float and leave the carbon neutral: the sign stays within the
    // reach, at the clear spot with the largest lead there (one a little nearer a neighbour, which the
    // tool's atom anchor still gives to the clicked carbon).
    expect(distance(point, target.atoms[0]!)).toBeLessThanOrEqual(electronMarkPlacementReachPx(target));
    expect(lead([target, label], target.id, "r0", point).lead).toBeGreaterThan(-margin);
    expectInkClear(chargeMark("charge", point, { objectId: target.id, atomId: "r0" }), [chargedAt(target, "r0"), label], "beside a long label");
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

  /**
   * Closes a chain of `length` atoms round a circle into one ring with a new bond, and checks the ring is
   * judged whole: every atom is on it, and a mark of the atom farthest from the new bond, well outside the
   * ring, stays (its parity carried round every bond). Returns how many times the atoms and bonds of the
   * edited molecule were read.
   */
  function closeChain(length: number): number {
    const radius = length * 22 / (2 * Math.PI), offset = radius + 200;
    const atoms: MoleculeAtom[] = Array.from({ length }, (_, index) => ({ id: `c${index}`, element: "C", formalCharge: 0,
      x: offset + Math.cos(2 * Math.PI * index / length) * radius, y: offset + Math.sin(2 * Math.PI * index / length) * radius }));
    const bonds: MoleculeBond[] = atoms.slice(1).map((atom, index) => ({ id: `b${index}`, fromAtomId: atoms[index]!.id, toAtomId: atom.id, order: "single" }));
    const before = molecule(atoms, bonds);
    let reads = 0;
    const counted = <T extends object>(items: T[]) => new Proxy(items, { get(target, property, receiver) {
      if (typeof property === "string" && /^\d+$/.test(property)) reads += 1;
      return Reflect.get(target, property, receiver);
    } });
    const closed = molecule(atoms, [...bonds, { id: "close", fromAtomId: atoms[length - 1]!.id, toAtomId: atoms[0]!.id, order: "single" }]);
    const after = { ...closed, atoms: counted([...closed.atoms]), bonds: counted([...closed.bonds]) };
    // The ring's atoms were found by a walk one stack frame per atom, which overflowed at 16,000.
    expect(atomIdsOnRingsClosedByNewBonds(before, after)).toHaveLength(length);
    const far = atoms[length / 2]!, bigPage = 2 * offset;
    const outside = chargeMark("outside", { x: far.x - 120, y: far.y }, { objectId: before.id, atomId: far.id });
    expect(electronMarksClearingNewNeighbors(before, after, far.id, [after, outside], bigPage, bigPage, new Set([outside.id]))).toEqual([]);
    return reads;
  }

  it("closes a 16,000-atom chain into one ring without recursion, in work proportional to the chain", () => {
    const small = closeChain(8000), large = closeChain(16000);
    expect(small).toBeGreaterThan(8000);
    // Twice the chain, about twice the reads (a quadratic pass would read four times as many).
    expect(large).toBeLessThan(small * 2 * 1.25);
  });
});

describe("each distinct ring's shortest-path graph is stored once", () => {
  /** A ring of `length` atoms whose odd bonds are added in one edit. */
  function halfClosedRing(length: number) {
    const radius = length * 22 / (2 * Math.PI), offset = radius + 200;
    const atoms: MoleculeAtom[] = Array.from({ length }, (_, index) => ({ id: `c${index}`, element: "C", formalCharge: 0,
      x: offset + Math.cos(2 * Math.PI * index / length) * radius, y: offset + Math.sin(2 * Math.PI * index / length) * radius }));
    const bonds: MoleculeBond[] = atoms.map((atom, index) => ({ id: `b${index}`, fromAtomId: atom.id,
      toAtomId: atoms[(index + 1) % length]!.id, order: "single" }));
    return { before: molecule(atoms, bonds.filter((_, index) => index % 2 === 0)), after: molecule(atoms, bonds), offset };
  }

  it("a 1,024-atom ring with 512 bonds added keeps one graph of its 1,024 bonds, and twice the ring twice that", () => {
    const small = halfClosedRing(1024), large = halfClosedRing(2048);
    // One graph per added bond kept 512 × 1,023 edge entries here, four times as many at twice the ring.
    expect(ringsClosedByNewBondsStorage(small.before, small.after)).toEqual({ graphs: 1, closings: 1, edges: 1024 });
    expect(ringsClosedByNewBondsStorage(large.before, large.after)).toEqual({ graphs: 1, closings: 1, edges: 2048 });
    expect(atomIdsOnRingsClosedByNewBonds(small.before, small.after)).toHaveLength(1024);
    // Still judged as the ring: its centre is inside, a point beyond it is not.
    expect(pointInsideRingsClosedByNewBonds(small.before, small.after, { x: small.offset, y: small.offset })).toBe(true);
    expect(pointInsideRingsClosedByNewBonds(small.before, small.after, { x: 10, y: 10 })).toBe(false);
  });

  it("ring keys hold any atom id: ids with '|' in them do not make two rings one", () => {
    // New bonds a|b–c and a–b|c each close a triangle with d. Joined with "|", both pairs read "a|b|c" (and
    // both triangles "a|b|c|d"), and the second triangle was never judged.
    const at = (id: string, x: number, y: number): MoleculeAtom => ({ id, element: "C", formalCharge: 0, x, y });
    const atoms = [at("a|b", 200, 200), at("c", 260, 200), at("a", 340, 200), at("b|c", 400, 200), at("d", 300, 300)];
    const bond = (id: string, from: string, to: string): MoleculeBond => ({ id, fromAtomId: from, toAtomId: to, order: "single" });
    const open = [bond("o1", "c", "d"), bond("o2", "d", "a|b"), bond("o3", "b|c", "d"), bond("o4", "d", "a")];
    const before = molecule(atoms, open);
    const after = molecule(atoms, [...open, bond("n1", "a|b", "c"), bond("n2", "a", "b|c")]);
    expect(ringsClosedByNewBondsStorage(before, after)).toEqual({ graphs: 2, closings: 2, edges: 6 });
    expect(atomIdsOnRingsClosedByNewBonds(before, after)).toEqual(["a|b", "c", "a", "b|c", "d"]);
    expect(pointInsideRingsClosedByNewBonds(before, after, { x: 253, y: 233 })).toBe(true);
    expect(pointInsideRingsClosedByNewBonds(before, after, { x: 347, y: 233 })).toBe(true);
    expect(pointInsideRingsClosedByNewBonds(before, after, { x: 300, y: 210 })).toBe(false);
  });

  it("judges every smallest ring of every added bond, where bonds share one graph but close different rings of it", () => {
    // Seeded small graphs at random coordinates, checked against every shortest ring through each added
    // bond listed outright. Two added bonds can share one graph and close different rings of it.
    let seed = 12345;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    let shared = 0;
    for (let trial = 0; trial < 400; trial++) {
      const count = 4 + Math.floor(random() * 5);
      const atoms: MoleculeAtom[] = Array.from({ length: count }, (_, index) => ({ id: `v${index}`, element: "C", formalCharge: 0,
        x: 100 + random() * 300, y: 100 + random() * 300 }));
      const pairs: [number, number][] = [];
      for (let i = 0; i < count; i++) for (let j = i + 1; j < count; j++) pairs.push([i, j]);
      pairs.sort(() => random() - 0.5);
      const chosen = pairs.slice(0, Math.min(pairs.length, count + Math.floor(random() * 6)));
      const bonds: MoleculeBond[] = chosen.map(([i, j], index) => ({ id: `e${index}`, fromAtomId: `v${i}`, toAtomId: `v${j}`, order: "single" }));
      const added = new Set(bonds.filter(() => random() < 0.5).map(bond => bond.id));
      const before = molecule(atoms, bonds.filter(bond => !added.has(bond.id)));
      const after = molecule(atoms, bonds);
      const storage = ringsClosedByNewBondsStorage(before, after);
      if (storage.closings > storage.graphs) shared += 1;
      // Every shortest ring through each added bond, as polygons.
      const point = (id: string) => atoms.find(atom => atom.id === id)!;
      const neighbours = (id: string, excluded: string) => bonds.filter(bond => bond.id !== excluded && (bond.fromAtomId === id || bond.toAtomId === id))
        .map(bond => bond.fromAtomId === id ? bond.toAtomId : bond.fromAtomId);
      const distancesFrom = (start: string, excluded: string) => {
        const distances = new Map([[start, 0]]), queue = [start];
        for (let index = 0; index < queue.length; index++) for (const next of neighbours(queue[index]!, excluded)) {
          if (!distances.has(next)) { distances.set(next, distances.get(queue[index]!)! + 1); queue.push(next); }
        }
        return distances;
      };
      const polygons: LayoutPoint[][] = [];
      for (const bond of bonds.filter(candidate => added.has(candidate.id))) {
        const fromStart = distancesFrom(bond.fromAtomId, bond.id), fromEnd = distancesFrom(bond.toAtomId, bond.id);
        const length = fromStart.get(bond.toAtomId);
        if (length === undefined || length < 2) continue;
        const walk = (path: string[]) => {
          const last = path[path.length - 1]!;
          if (last === bond.toAtomId) { polygons.push(path.map(point)); return; }
          for (const next of neighbours(last, bond.id)) {
            if (fromStart.get(next) === path.length && fromStart.get(next)! + (fromEnd.get(next) ?? Infinity) === length) walk([...path, next]);
          }
        };
        walk([bond.fromAtomId]);
      }
      for (let probe = 0; probe < 12; probe++) {
        const at = { x: 100 + random() * 300, y: 100 + random() * 300 };
        expect(pointInsideRingsClosedByNewBonds(before, after, at), `trial ${trial} probe ${probe}`)
          .toBe(polygons.some(polygon => inside(at, polygon)));
      }
    }
    // The shared graphs were met, and judged bond by bond.
    expect(shared).toBeGreaterThan(0);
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
