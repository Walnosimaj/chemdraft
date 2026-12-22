import { atomicNumberForElementSymbol, isMetalSymbol } from "@chemdraft/chem-core";
import type { PluginLinkedFigureStructure, PluginPanelReport } from "@chemdraft/plugin-api";

import type { HostLinkedFigureBond, HostLinkedFigureStructure } from "./types";

/**
 * Puts a plugin's reported `linkedFigure` structure back on the positions the user drew.
 *
 * The app hands a plugin a V2000 molfile of the drawing. A plugin may lay that structure out again,
 * and in doing so move ordinary drawn hydrogens to the end of its atom list (swapping each with the
 * last atom that is not one), delete them, and still report the deleted slots as bondless "H" atoms
 * at raw page positions. Dative bonds reach it as plain single bonds. Its picture of a molecule with
 * drawn hydrogens or a metal complex is then unreadable.
 *
 * {@link redrawReportedStructure} recovers which drawn atom each reported atom is, proves it, and
 * returns the reported structure on the drawn positions. Every reported atom keeps its `index` and
 * `element` label; peaks are never read or changed. Anything it cannot prove returns undefined, and
 * the caller shows the plugin's own picture. Pure: no document, no engine.
 */

/** One atom as handed to the plugin, in handed order, page coordinates (y down). */
export interface HandedAtom {
  /** The drawn atom id (an expanded label group's atoms carry their generated ids). */
  id: string;
  /** Element symbol as the molfile wrote it ("C", "D", "R#", ...). */
  symbol: string;
  isotope?: number;
  charge: number;
  /** Unpaired-electron marks the molfile carries: 0, 1 (doublet) or 2 (singlet or triplet). */
  radical: number;
  x: number;
  y: number;
}

/** One bond as handed: 0-based handed atom indices, the molfile's bond code, and the host's dative flag. */
export interface HandedBond {
  from: number;
  to: number;
  order: number;
  dative: boolean;
}

/** The drawing exactly as handed to a plugin: after label-group expansion, in handed atom order. */
export interface HandedDrawing {
  atoms: readonly HandedAtom[];
  bonds: readonly HandedBond[];
}

interface AtomIdentity {
  element: string;
  mass?: number;
  charge: number;
  radical: number;
}

/** How a reported atom label reads: `[mass]Element[•|••][n](+|−)`, with D and T as hydrogen isotopes. */
export function parseReportedAtomLabel(label: string): AtomIdentity | undefined {
  const match = /^(\d+)?([A-Z][a-z]{0,2})(\u2022{1,2})?(?:(\d*)([+\u2212-]))?$/.exec(label);
  if (!match) return undefined;
  const [, massText, symbol, dots, countText, sign] = match;
  let element = symbol!;
  let mass = massText === undefined ? undefined : Number(massText);
  if (element === "D" || element === "T") {
    if (mass !== undefined) return undefined;
    mass = element === "D" ? 2 : 3;
    element = "H";
  }
  if (atomicNumberForElementSymbol(element) === undefined) return undefined;
  if (mass !== undefined && (!Number.isSafeInteger(mass) || mass <= 0)) return undefined;
  if (countText === "0" || countText?.startsWith("0")) return undefined;
  const magnitude = countText ? Number(countText) : 1;
  const charge = sign === undefined ? 0 : sign === "+" ? magnitude : -magnitude;
  return { element, mass, charge, radical: dots?.length ?? 0 };
}

function handedIdentity(atom: HandedAtom): AtomIdentity | undefined {
  let element = atom.symbol;
  let mass = atom.isotope;
  if (element === "D" || element === "T") {
    if (mass !== undefined) return undefined;
    mass = element === "D" ? 2 : 3;
    element = "H";
  }
  if (atomicNumberForElementSymbol(element) === undefined) return undefined; // R#, *, A, Q, L, ...
  return { element, mass, charge: atom.charge, radical: atom.radical };
}

function sameIdentity(a: AtomIdentity, b: AtomIdentity): boolean {
  return a.element === b.element && a.mass === b.mass && a.charge === b.charge && a.radical === b.radical;
}

const isPlainHydrogen = (identity: AtomIdentity): boolean =>
  identity.element === "H" && identity.mass === undefined && identity.charge === 0 && identity.radical === 0;

/** Reported index → handed atom index. Undefined entries are reported atoms this guess cannot place. */
type Hypothesis = (index: number) => number | undefined;

/**
 * The plugin's hydrogen move: walk the atom list from the front; each atom in `moved` is exchanged
 * with the last atom that is not in `moved`, so those atoms end up last.
 */
function swapOrder(count: number, moved: ReadonlySet<number>): number[] {
  const order = Array.from({ length: count }, (_, index) => index);
  let last = count - 1;
  while (last >= 0 && moved.has(order[last]!)) last -= 1;
  for (let index = 0; index < last; index += 1) {
    if (!moved.has(order[index]!)) continue;
    [order[index], order[last]] = [order[last]!, order[index]!];
    do last -= 1; while (last >= 0 && moved.has(order[last]!));
  }
  return order;
}

/** The atoms in `moved` taken out, the rest keeping their order (a plugin that omits hydrogens). */
function removalOrder(count: number, moved: ReadonlySet<number>): number[] {
  const kept = Array.from({ length: count }, (_, index) => index).filter(index => !moved.has(index));
  return [...kept, ...[...moved].sort((a, b) => a - b)];
}

const POSITION_TOLERANCE = 0.01;
/** Two drawn atoms closer than this fraction of the median drawn bond length count as one place. */
const COINCIDENT_FRACTION = 0.1;

export interface ReportedStructureMapping {
  /** Reported atom index → handed atom index, for every reported atom. */
  handedIndexByReported: ReadonlyMap<number, number>;
  /** Handed atoms the report dropped (bondless "H" or missing), whose position and bond come back. */
  restoredHydrogens: readonly number[];
}

/**
 * Prove which handed atom each reported atom is, or return undefined. The guesses fit the report's
 * size: a report as long as the drawing keeps the handed order or makes the plugin's hydrogen swap;
 * a shorter one removes the hydrogens, in handed order or after the swap, or keeps the handed atom
 * numbers and leaves the hydrogens out (sparse indices). The hydrogens moved are the
 * ordinary ones without and with those on metals, and those whose ghost slots sit on their drawn
 * positions. A guess passes only when every reported atom's element, isotope, charge and radical
 * equal its drawn atom's, every reported bond joins the mapped pair with the same order, and every
 * drawn bond is reported, except the single bond of a hydrogen the report dropped. When more than one
 * drawn hydrogen could be meant, a bondless reported H must sit on its own drawn position. Every guess
 * that passes must agree on every atom; drawn atoms on top of each other are refused.
 */
export function mapReportedStructure(
  drawing: HandedDrawing,
  reported: PluginLinkedFigureStructure
): ReportedStructureMapping | undefined {
  const count = drawing.atoms.length;
  if (count === 0 || reported.atoms.length === 0 || reported.atoms.length > count) return undefined;

  const handed: AtomIdentity[] = [];
  for (const atom of drawing.atoms) {
    const identity = handedIdentity(atom);
    if (!identity || !Number.isFinite(atom.x) || !Number.isFinite(atom.y)) return undefined;
    handed.push(identity);
  }
  const neighbors = drawing.atoms.map(() => [] as number[]);
  const drawnBonds = new Map<string, HandedBond>();
  for (const bond of drawing.bonds) {
    const { from, to } = bond;
    if (!Number.isInteger(from) || !Number.isInteger(to) || from === to || from < 0 || to < 0 || from >= count || to >= count) return undefined;
    if (!(bond.order === 1 || bond.order === 2 || bond.order === 3)) return undefined;
    const key = pairKey(from, to);
    if (drawnBonds.has(key)) return undefined;
    drawnBonds.set(key, bond);
    neighbors[from]!.push(to);
    neighbors[to]!.push(from);
  }
  if (hasCoincidentAtoms(drawing)) return undefined;
  // A hydrogen the plugin may drop: plain H with exactly one plain single bond.
  const droppable = (index: number): boolean => {
    if (!isPlainHydrogen(handed[index]!) || neighbors[index]!.length !== 1) return false;
    const bond = drawnBonds.get(pairKey(index, neighbors[index]![0]!))!;
    return bond.order === 1 && !bond.dative;
  };
  const atDrawn = (index: number, x: number, y: number): boolean =>
    Math.abs(drawing.atoms[index]!.x - x) <= POSITION_TOLERANCE && Math.abs(drawing.atoms[index]!.y - y) <= POSITION_TOLERANCE;

  const reportedIdentity = new Map<number, AtomIdentity>();
  for (const atom of reported.atoms) {
    const identity = parseReportedAtomLabel(atom.element);
    if (!identity || !Number.isInteger(atom.index) || reportedIdentity.has(atom.index)) return undefined;
    reportedIdentity.set(atom.index, identity);
  }
  const reportedBonded = new Set<number>();
  for (const bond of reported.bonds) {
    if (!reportedIdentity.has(bond.from) || !reportedIdentity.has(bond.to) || bond.from === bond.to) return undefined;
    reportedBonded.add(bond.from);
    reportedBonded.add(bond.to);
  }

  const allDroppable = new Set(drawing.atoms.flatMap((_, index) => droppable(index) ? [index] : []));
  const offMetal = new Set([...allDroppable].filter(index => !isMetalSymbol(handed[neighbors[index]![0]!]!.element)));
  // The plugin reports a hydrogen it deleted as a bondless "H" left at its raw page position.
  const ghostPositions = reported.atoms.filter(atom => !reportedBonded.has(atom.index) && atom.element === "H");
  const atGhost = new Set([...allDroppable].filter(index => ghostPositions.some(ghost => atDrawn(index, ghost.x, ghost.y))));
  // Drawn hydrogens a bondless reported H could name. Unless they all hang on one atom (and so are
  // interchangeable), such an H must sit on its own drawn position.
  const hydrogenCandidates = drawing.atoms.flatMap((_, index) =>
    isPlainHydrogen(handed[index]!) && (allDroppable.has(index) || neighbors[index]!.length === 0) ? [index] : []);
  const onOneAtom = hydrogenCandidates.every(index =>
    allDroppable.has(index) && neighbors[index]![0] === neighbors[hydrogenCandidates[0]!]![0]);
  const needsPosition = hydrogenCandidates.length > 1 && !onOneAtom;
  const candidateSet = new Set(hydrogenCandidates);

  const kept = reported.atoms.length;
  const orders: number[][] = [];
  if (kept === count) orders.push(Array.from({ length: count }, (_, index) => index));
  const movedSets: ReadonlySet<number>[] = [];
  for (const moved of [offMetal, allDroppable, atGhost]) {
    if (moved.size > 0 && !movedSets.some(seen => seen.size === moved.size && [...moved].every(index => seen.has(index)))) movedSets.push(moved);
  }
  for (const moved of movedSets) {
    if (kept === count) orders.push(swapOrder(count, moved));
    else if (kept === count - moved.size) orders.push(removalOrder(count, moved), swapOrder(count, moved));
  }

  const hypotheses: Hypothesis[] = orders.map(order => index => index < kept ? order[index] : undefined);
  // A shorter report may keep the drawing's own atom numbers and simply leave the hydrogens out.
  if (kept < count) hypotheses.push(index => index);
  let proven: ReportedStructureMapping | undefined;
  for (const hypothesis of hypotheses) {
    const mapping = verify(hypothesis);
    if (!mapping) continue;
    if (proven && [...proven.handedIndexByReported].some(([index, at]) => mapping.handedIndexByReported.get(index) !== at)) return undefined;
    proven ??= mapping;
  }
  return proven;

  function verify(hypothesis: Hypothesis): ReportedStructureMapping | undefined {
    const handedByReported = new Map<number, number>();
    const used = new Set<number>();
    const ghosts: Array<{ reported: (typeof reported.atoms)[number]; handed: number }> = [];
    const bare: number[] = [];
    for (const atom of reported.atoms) {
      const target = hypothesis(atom.index);
      if (target === undefined || !Number.isInteger(target) || target < 0 || target >= count || used.has(target)) return undefined;
      const identity = reportedIdentity.get(atom.index)!;
      if (!sameIdentity(identity, handed[target]!)) return undefined;
      used.add(target);
      handedByReported.set(atom.index, target);
      if (reportedBonded.has(atom.index)) continue;
      // A bondless reported H: positive evidence that it is this drawn hydrogen.
      if (needsPosition && isPlainHydrogen(identity) && candidateSet.has(target) && !atDrawn(target, atom.x, atom.y)) return undefined;
      if (neighbors[target]!.length === 0) continue;
      // A bondless reported atom whose drawn atom has bonds: a dropped hydrogen, or a heavy atom
      // whose every neighbor is one.
      if (droppable(target)) ghosts.push({ reported: atom, handed: target });
      else if (handed[target]!.element !== "H") bare.push(target);
      else return undefined;
    }
    // Every drawn atom left out of the report must be a droppable hydrogen.
    const restored: number[] = [];
    for (let index = 0; index < count; index += 1) {
      if (used.has(index)) continue;
      if (!droppable(index)) return undefined;
      restored.push(index);
    }
    const dropped = new Set([...restored, ...ghosts.map(ghost => ghost.handed)]);
    // Two dropped hydrogens bonded to each other would leave nothing to prove where either belongs.
    for (const index of dropped) if (dropped.has(neighbors[index]![0]!)) return undefined;
    for (const index of bare) if (!neighbors[index]!.every(neighbor => dropped.has(neighbor))) return undefined;

    const matched = new Set<string>();
    for (const bond of reported.bonds) {
      const from = handedByReported.get(bond.from)!;
      const to = handedByReported.get(bond.to)!;
      const key = pairKey(from, to);
      const drawn = drawnBonds.get(key);
      if (!drawn || drawn.order !== bond.order || matched.has(key)) return undefined;
      matched.add(key);
    }
    for (const [key, bond] of drawnBonds) {
      if (matched.has(key)) continue;
      if (!dropped.has(bond.from) && !dropped.has(bond.to)) return undefined;
    }
    // A ghost kept at a drawn hydrogen's position names that hydrogen; it must not name another.
    for (const ghost of ghosts) {
      for (const other of allDroppable) {
        if (other !== ghost.handed && atDrawn(other, ghost.reported.x, ghost.reported.y)) return undefined;
      }
    }
    return { handedIndexByReported: handedByReported, restoredHydrogens: [...dropped].sort((a, b) => a - b) };
  }
}

/** True when two drawn atoms sit closer than {@link COINCIDENT_FRACTION} of the median bond length. */
function hasCoincidentAtoms(drawing: HandedDrawing): boolean {
  const lengths = drawing.bonds.map(bond => Math.hypot(
    drawing.atoms[bond.to]!.x - drawing.atoms[bond.from]!.x, drawing.atoms[bond.to]!.y - drawing.atoms[bond.from]!.y)).sort((a, b) => a - b);
  const median = lengths.length === 0 ? 0 : lengths[Math.floor(lengths.length / 2)]!;
  const limit = Math.max(COINCIDENT_FRACTION * median, POSITION_TOLERANCE);
  // Grid cells of the limit's size: a close pair is in the same or a neighboring cell.
  const cells = new Map<string, number[]>();
  for (const [index, atom] of drawing.atoms.entries()) {
    const cx = Math.floor(atom.x / limit);
    const cy = Math.floor(atom.y / limit);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (const other of cells.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (Math.hypot(drawing.atoms[other]!.x - atom.x, drawing.atoms[other]!.y - atom.y) < limit) return true;
        }
      }
    }
    const key = `${cx},${cy}`;
    const cell = cells.get(key);
    if (cell) cell.push(index);
    else cells.set(key, [index]);
  }
  return false;
}

function pairKey(a: number, b: number): string {
  return a < b ? `${a}-${b}` : `${b}-${a}`;
}

/**
 * The reported structure on the drawn positions, or undefined when the mapping is not proven.
 * Reported atoms keep their `index` and `element`; a dropped hydrogen gets its drawn position and its
 * bond back (a fresh unused index when the report left it out), and dative bonds carry `dative`.
 */
export function redrawReportedStructure(
  drawing: HandedDrawing,
  reported: PluginLinkedFigureStructure
): HostLinkedFigureStructure | undefined {
  const mapping = mapReportedStructure(drawing, reported);
  if (!mapping) return undefined;
  const reportedByHanded = new Map<number, number>();
  for (const [index, handed] of mapping.handedIndexByReported) reportedByHanded.set(handed, index);
  let nextIndex = Math.max(...reported.atoms.map(atom => atom.index)) + 1;
  const atoms = reported.atoms.map(atom => {
    const drawn = drawing.atoms[mapping.handedIndexByReported.get(atom.index)!]!;
    return { index: atom.index, x: drawn.x, y: drawn.y, element: atom.element };
  });
  for (const handed of mapping.restoredHydrogens) {
    if (reportedByHanded.has(handed)) continue;
    const drawn = drawing.atoms[handed]!;
    reportedByHanded.set(handed, nextIndex);
    atoms.push({ index: nextIndex, x: drawn.x, y: drawn.y, element: "H" });
    nextIndex += 1;
  }
  const drawnByKey = new Map(drawing.bonds.map(bond => [pairKey(bond.from, bond.to), bond]));
  const reportedKeys = new Set<string>();
  const bonds: HostLinkedFigureBond[] = reported.bonds.map(bond => {
    const key = pairKey(mapping.handedIndexByReported.get(bond.from)!, mapping.handedIndexByReported.get(bond.to)!);
    reportedKeys.add(key);
    return drawnByKey.get(key)!.dative ? { from: bond.from, to: bond.to, order: bond.order, dative: true } : { ...bond };
  });
  for (const bond of drawing.bonds) {
    if (reportedKeys.has(pairKey(bond.from, bond.to))) continue;
    bonds.push({ from: reportedByHanded.get(bond.from)!, to: reportedByHanded.get(bond.to)!, order: bond.order });
  }
  return { atoms, bonds };
}

/**
 * A copy of `report` whose `linkedFigure` structures sit on the drawn positions, or undefined when
 * there is nothing to redraw or any structure cannot be proven. Only those structures change; every
 * other section, every peak and the report's source are the same values. The report is not mutated.
 */
export function redrawReportStructures(report: PluginPanelReport, drawing: HandedDrawing): PluginPanelReport | undefined {
  let changed = false;
  const sections: PluginPanelReport["sections"] = [];
  for (const section of report.sections) {
    if (section.kind !== "linkedFigure" || !section.structure) {
      sections.push(section);
      continue;
    }
    const structure = redrawReportedStructure(drawing, section.structure);
    if (!structure) return undefined;
    sections.push({ ...section, structure });
    changed = true;
  }
  return changed ? { ...report, sections } : undefined;
}

/**
 * Read the handed V2000 molfile's atoms and bonds: symbols, charges, isotopes, radicals and bond
 * codes are what the plugin read. `atomIds` and `positions` come from the handed (expanded) molecule
 * in the same order, `dative` from its written bonds in the same order. Undefined when the file is
 * not one this app wrote for these atoms and bonds.
 */
export function handedDrawingFromMolfile(
  molfile: string,
  atoms: readonly { id: string; x: number; y: number }[],
  bonds: readonly { from: number; to: number; dative: boolean }[]
): HandedDrawing | undefined {
  const lines = molfile.split(/\r?\n/);
  const counts = lines[3];
  if (!counts || !counts.trimEnd().endsWith("V2000")) return undefined;
  const atomCount = Number(counts.slice(0, 3));
  const bondCount = Number(counts.slice(3, 6));
  if (!Number.isInteger(atomCount) || !Number.isInteger(bondCount) || atomCount !== atoms.length || bondCount !== bonds.length) return undefined;
  const handedAtoms: HandedAtom[] = [];
  for (let index = 0; index < atomCount; index += 1) {
    const line = lines[4 + index];
    if (line === undefined) return undefined;
    const atom = atoms[index]!;
    handedAtoms.push({ id: atom.id, symbol: line.slice(31, 34).trim(), charge: 0, radical: 0, x: atom.x, y: atom.y });
  }
  const handedBonds: HandedBond[] = [];
  for (let index = 0; index < bondCount; index += 1) {
    const line = lines[4 + atomCount + index];
    if (line === undefined) return undefined;
    const from = Number(line.slice(0, 3)) - 1;
    const to = Number(line.slice(3, 6)) - 1;
    const order = Number(line.slice(6, 9));
    const bond = bonds[index]!;
    if (from !== bond.from || to !== bond.to || !Number.isInteger(order)) return undefined;
    handedBonds.push({ from, to, order, dative: bond.dative });
  }
  for (const line of lines.slice(4 + atomCount + bondCount)) {
    if (line.startsWith("M  END")) break;
    const property = line.slice(0, 6);
    if (property === "M  RGP") return undefined;
    if (property !== "M  CHG" && property !== "M  ISO" && property !== "M  RAD") continue;
    const values = line.slice(9).trim().split(/\s+/).map(Number);
    if (values.length !== 2 * Number(line.slice(6, 9)) || !values.every(Number.isInteger)) return undefined;
    for (let offset = 0; offset < values.length; offset += 2) {
      const atom = handedAtoms[values[offset]! - 1];
      const value = values[offset + 1]!;
      if (!atom) return undefined;
      if (property === "M  CHG") atom.charge = value;
      else if (property === "M  ISO") atom.isotope = value;
      else atom.radical = value === 2 ? 1 : value === 1 || value === 3 ? 2 : 0;
    }
  }
  return { atoms: handedAtoms, bonds: handedBonds };
}
