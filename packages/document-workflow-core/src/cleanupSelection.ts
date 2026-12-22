import { applyPatches, nativeDrawingStyleFromObjectStyle, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { atomPairOverlaps, distance, evaluateLayoutContacts, reconcileRingDoubleBondSides, transformPointForObject } from "@chemdraft/layout-engine";
import { moleculeGeometryFromAtoms, stereoPerceptionMolfile, type PastedStructureDepiction } from "./molecule";
import { phase4Timestamp } from "./shared";

export interface CleanupMoleculeSelection {
  atomIds: readonly string[];
  bondIds: readonly string[];
}

export interface ConstrainedCleanupEngines {
  relayout(molfile: string, options: { fixedAtomIndices: readonly number[] }): PastedStructureDepiction;
  assertIdentity(before: string, after: string): void;
}

/** A selected bond includes both endpoints; unrelated metals/high-degree atoms are never added. */
export function cleanupSelectionAtomIds(molecule: MoleculeObject, selection: CleanupMoleculeSelection): Set<string> {
  const ids = new Set(selection.atomIds);
  const bonds = new Set(selection.bondIds);
  for (const bond of molecule.bonds) {
    if (bonds.has(bond.id)) {
      ids.add(bond.fromAtomId);
      ids.add(bond.toAtomId);
    }
  }
  return new Set(molecule.atoms.filter(atom => ids.has(atom.id)).map(atom => atom.id));
}

/** Lay out only selected connected parts. Unselected atoms and bond topology are retained.
 * Isolated selected atoms are deliberately no-ops. Full selections use the caller's existing
 * whole-molecule path. Wedges are retained and any stereo change refuses the operation,
 * including changes at fixed centers with a moving ligand or across an alkene.
 * Engines are injected so the same pure operation is available to desktop and headless callers.
 */
export function cleanUpMoleculeSelection2d(
  molecule: MoleculeObject, selection: CleanupMoleculeSelection, engines: ConstrainedCleanupEngines
): MoleculeObject {
  const selected = cleanupSelectionAtomIds(molecule, selection);
  if (!selected.size || selected.size === molecule.atoms.length) return molecule;
  const index = new Map(molecule.atoms.map((atom, i) => [atom.id, i]));
  const edges = molecule.bonds.map(bond => [index.get(bond.fromAtomId)!, index.get(bond.toAtomId)!] as const);
  const adjacency = molecule.atoms.map(() => [] as number[]);
  for (const [a, b] of edges) { adjacency[a]!.push(b); adjacency[b]!.push(a); }
  // The permitted single-atom no-op also applies to isolated atoms in a disjoint selection.
  const movable = new Set(molecule.atoms.flatMap((atom, i) => selected.has(atom.id) &&
    adjacency[i]!.some(j => selected.has(molecule.atoms[j]!.id)) ? [i] : []));
  if (!movable.size) return molecule;

  const source = stereoPerceptionMolfile(molecule);
  const screen = (layout: PastedStructureDepiction) => {
    if (layout.atoms.length !== molecule.atoms.length || layout.atoms.some(atom =>
      !Number.isFinite(atom.x) || !Number.isFinite(atom.y))) throw new Error(INCOMPLETE_LAYOUT);
    return layout.atoms.map(atom => ({ x: atom.x, y: -atom.y }));
  };
  const returned = screen(engines.relayout(source, {
    fixedAtomIndices: molecule.atoms.flatMap((_, i) => movable.has(i) ? [] : [i])
  }));
  // The unconstrained template is mirror-independent: fetch it once, only if a check needs it.
  let idealBoundary: Point[] | undefined;
  const ideal = () => (idealBoundary ??= screen(engines.relayout(source, { fixedAtomIndices: [] })));
  const finish = (generated: readonly Point[], points: Point[]) =>
    finishSelectionCleanup(molecule, movable, adjacency, edges, generated, points, source, engines, ideal);
  // A refusal that another image of the same layout might pass: geometry or stereo, never an
  // incomplete engine result or an unexpected failure.
  const retryable = (error: unknown) => error instanceof Error &&
    error.message.startsWith("Clean Up Selection") && error.message !== INCOMPLETE_LAYOUT;

  // The layout exactly as the engine returned it comes first; if accepted, it is final.
  const placedReturned = placeSelectedFragments(molecule, movable, adjacency, edges, returned);
  let firstRefusal: unknown;
  try {
    return finish(returned, [...placedReturned]);
  } catch (error) {
    if (!retryable(error)) throw error;
    firstRefusal = error;
  }

  // The engine may return a connected component as the mirror image of the drawing; rotation
  // and scale cannot undo that, so a re-laid ring can fold back over the fixed ring. Reflecting
  // a component's generated coordinates is safe: every check runs again on the final coordinates.
  const mirrored = returned.map(point => ({ x: -point.x, y: point.y }));
  const placedMirrored = placeSelectedFragments(molecule, movable, adjacency, edges, mirrored);
  const component = molecule.atoms.map(() => -1);
  for (let seed = 0; seed < component.length; seed++) {
    for (const stack = component[seed] === -1 ? [seed] : []; stack.length;) {
      const atom = stack.pop()!;
      if (component[atom] === -1) { component[atom] = seed; stack.push(...adjacency[atom]!); }
    }
  }
  const ids = [...new Set([...movable].map(i => component[i]!))];
  // Each component prefers the image whose fixed atoms fit the drawing better. One or two fixed
  // atoms, or a straight line of them, fit both equally: then prefer the image whose re-laid atoms
  // stay nearest the drawing. The fit only orders the candidates; none is excluded by it.
  const preference = ids.map(id => {
    const fixed = molecule.atoms.flatMap((_, i) => component[i] === id && !movable.has(i) ? [i] : []);
    const gain = similarityFit(fixed, mirrored, molecule.atoms) - similarityFit(fixed, returned, molecule.atoms);
    if (Math.abs(gain) > 1e-9) return { mirror: gain > 0, loss: Math.abs(gain) };
    const members = [...movable].filter(i => component[i] === id);
    return { mirror: displacement(members, placedMirrored, molecule.atoms) <
      displacement(members, placedReturned, molecule.atoms), loss: 0 };
  });
  const disagreements = (mask: readonly boolean[]) => mask.filter((m, k) => m !== preference[k]!.mirror).length;
  const loss = (mask: readonly boolean[]) =>
    mask.reduce((sum, m, k) => sum + (m !== preference[k]!.mirror ? preference[k]!.loss : 0), 0);
  // Up to four components: every combination (at most 15 more layouts). Beyond that, the
  // preferred combination and those differing from it in one component. Never more than 16.
  const masks = ids.length <= 4
    ? Array.from({ length: 2 ** ids.length }, (_, bits) => ids.map((_, k) => (bits >> k & 1) === 1))
    : [preference.map(p => p.mirror), ...ids.map((_, j) => preference.map((p, k) => p.mirror !== (k === j)))];
  const candidates = masks.filter(mask => mask.some(Boolean))
    .sort((a, b) => disagreements(a) - disagreements(b) || loss(a) - loss(b)).slice(0, 16);
  for (const mask of candidates) {
    const mirrorAtom = (i: number) => mask[ids.indexOf(component[i]!)] === true;
    try {
      return finish(returned.map((point, i) => mirrorAtom(i) ? mirrored[i]! : point),
        placedReturned.map((point, i) => mirrorAtom(i) ? placedMirrored[i]! : point));
    } catch (error) {
      if (!retryable(error)) throw error;
    }
  }
  throw firstRefusal;
}

const INCOMPLETE_LAYOUT = "Clean Up Selection refused: the layout engine returned incomplete coordinates.";

type Point = { x: number; y: number };

/** Best rotation-and-scale agreement (0..1) of `from` onto `to` over `indices`, after centring. */
function similarityFit(indices: readonly number[], from: readonly Point[], to: readonly Point[]): number {
  if (indices.length < 2) return 0;
  const centre = (coords: readonly Point[]) => ({
    x: indices.reduce((sum, i) => sum + coords[i]!.x, 0) / indices.length,
    y: indices.reduce((sum, i) => sum + coords[i]!.y, 0) / indices.length
  });
  const a = centre(from), b = centre(to);
  let dot = 0, cross = 0, fromNorm = 0, toNorm = 0;
  for (const i of indices) {
    const ex = from[i]!.x - a.x, ey = from[i]!.y - a.y, dx = to[i]!.x - b.x, dy = to[i]!.y - b.y;
    dot += ex * dx + ey * dy;
    cross += ex * dy - ey * dx;
    fromNorm += ex * ex + ey * ey;
    toNorm += dx * dx + dy * dy;
  }
  return fromNorm > 1e-12 && toNorm > 1e-12 ? Math.hypot(dot, cross) / Math.sqrt(fromNorm * toNorm) : 0;
}

function displacement(indices: readonly number[], points: readonly Point[], drawn: readonly Point[]): number {
  return indices.reduce((sum, i) => sum + (points[i]!.x - drawn[i]!.x) ** 2 + (points[i]!.y - drawn[i]!.y) ** 2, 0);
}

/** Fit each connected selected fragment, scaled to the standard bond length, onto the drawing. */
function placeSelectedFragments(
  molecule: MoleculeObject, movable: ReadonlySet<number>, adjacency: readonly (readonly number[])[],
  edges: readonly (readonly [number, number])[], generated: readonly Point[]
): Point[] {
  const target = nativeDrawingStyleFromObjectStyle(molecule.style).bondLengthPx;
  const points = molecule.atoms.map(atom => ({ x: atom.x, y: atom.y }));
  const remaining = new Set(movable);
  const placed = new Set<number>();

  while (remaining.size) {
    const start = remaining.values().next().value!;
    const members = [start];
    remaining.delete(start);
    for (let k = 0; k < members.length; k++) {
      for (const next of adjacency[members[k]!]!) {
        if (remaining.delete(next)) members.push(next);
      }
    }
    const memberSet = new Set(members);
    const anchors = [...new Set(members.flatMap(i => adjacency[i]!.filter(j => !movable.has(j))))];
    const internal = edges.filter(([a, b]) => memberSet.has(a) && memberSet.has(b));
    const lengths = internal.map(([a, b]) => Math.hypot(generated[a]!.x - generated[b]!.x,
      generated[a]!.y - generated[b]!.y)).filter(length => length > 1e-8).sort((a, b) => a - b);
    if (!lengths.length) throw new Error("Clean Up Selection refused: the selected bonds have no usable layout.");
    const scale = target / lengths[Math.floor(lengths.length / 2)]!;
    const centre = (indices: readonly number[], coords: readonly Point[]) => ({
      x: indices.reduce((sum, i) => sum + coords[i]!.x, 0) / indices.length,
      y: indices.reduce((sum, i) => sum + coords[i]!.y, 0) / indices.length
    });
    const origin = centre(anchors.length ? anchors : members, generated);
    const destination = centre(anchors.length ? anchors : members, molecule.atoms);
    // A single attachment uses the fixed anchor's other neighbours as orientation references.
    // Already fitted fragments share that reference too: independently fitting two fragments
    // against their old positions would distort the angle between them at their fixed centre.
    // A metal with no fixed neighbours instead retains the drawn metal-to-donor direction.
    const references = anchors.length === 1
      ? adjacency[anchors[0]!]!.filter(i => !movable.has(i) || placed.has(i)) : anchors;
    const orientation = references.length ? references : members;
    let dot = 0, cross = 0;
    for (const i of orientation) {
      const ex = generated[i]!.x - origin.x, ey = generated[i]!.y - origin.y;
      const dx = points[i]!.x - destination.x, dy = points[i]!.y - destination.y;
      dot += ex * dx + ey * dy;
      cross += ex * dy - ey * dx;
    }
    const angle = Math.atan2(cross, dot), cos = Math.cos(angle), sin = Math.sin(angle);
    for (const i of members) {
      const x = (generated[i]!.x - origin.x) * scale, y = (generated[i]!.y - origin.y) * scale;
      points[i] = { x: destination.x + cos * x - sin * y, y: destination.y + sin * x + cos * y };
    }
    if (anchors.length === 1) {
      const anchor = anchors[0]!, root = members.find(i => adjacency[i]!.includes(anchor))!;
      // Translate the clean fragment to exactly one standard attachment length, preserving
      // all its internal angles and lengths (the engine may use a different metal bond length).
      const dx = points[root]!.x - points[anchor]!.x, dy = points[root]!.y - points[anchor]!.y;
      const length = Math.hypot(dx, dy);
      if (length > 1e-8) {
        const tx = dx * (target / length - 1), ty = dy * (target / length - 1);
        for (const i of members) points[i] = { x: points[i]!.x + tx, y: points[i]!.y + ty };
      }
    }
    for (const i of members) placed.add(i);
  }
  return points;
}

/** Project, check and commit one placed candidate. Refuses rather than relaxing any fixed atom. */
function finishSelectionCleanup(
  molecule: MoleculeObject, movable: ReadonlySet<number>, adjacency: readonly (readonly number[])[],
  edges: readonly (readonly [number, number])[], generated: readonly Point[], points: Point[],
  source: string, engines: ConstrainedCleanupEngines, ideal: () => readonly Point[]
): MoleculeObject {
  const target = nativeDrawingStyleFromObjectStyle(molecule.style).bondLengthPx;
  // Several fixed attachments may not admit an ideal template. Project affected bond lengths
  // onto the fixed boundary without ever writing to a fixed point. Refuse incompatible anchors
  // instead of relaxing them, stretching attachment bonds, or changing the rest of the molecule.
  const affected = edges.filter(([a, b]) => movable.has(a) || movable.has(b));
  for (let pass = 0; pass < 400; pass++) {
    let maxError = 0;
    for (const [a, b] of affected) {
      const dx = points[b]!.x - points[a]!.x, dy = points[b]!.y - points[a]!.y;
      const length = Math.hypot(dx, dy);
      maxError = Math.max(maxError, Math.abs(length - target) / target);
      if (length < 1e-8) continue;
      const weight = movable.has(a) && movable.has(b) ? 0.5 : 1;
      const correction = (length - target) / length * weight;
      if (movable.has(a)) points[a] = { x: points[a]!.x + dx * correction, y: points[a]!.y + dy * correction };
      if (movable.has(b)) points[b] = { x: points[b]!.x - dx * correction, y: points[b]!.y - dy * correction };
    }
    if (maxError < 0.0001) break;
  }
  if (affected.some(([a, b]) => Math.abs(Math.hypot(points[b]!.x - points[a]!.x,
    points[b]!.y - points[a]!.y) / target - 1) > 0.01)) {
    throw new Error("Clean Up Selection refused: standard bond lengths cannot be reached while keeping the unselected atoms fixed.");
  }
  // Length projection alone could straighten a zigzag to span incompatible fixed ends.
  // Keep the inventor's chemical/ring angles (within five degrees) rather than calling that
  // a tidy layout. The engine owns the angle choice; this does not re-decide hybridisation.
  const angleAt = (coords: readonly Point[], centre: number, a: number, b: number) => {
    const ax = coords[a]!.x - coords[centre]!.x, ay = coords[a]!.y - coords[centre]!.y;
    const bx = coords[b]!.x - coords[centre]!.x, by = coords[b]!.y - coords[centre]!.y;
    return Math.atan2(Math.abs(ax * by - ay * bx), ax * bx + ay * by);
  };
  for (let i = 0; i < adjacency.length; i++) {
    const neighbours = adjacency[i]!;
    // High-coordinate fixed centres retain their established coordination drawing. For the
    // ordinary fixed boundary, every angle touched by a moving ligand must match the inventor
    // within one degree; angles between two fixed neighbours are outside the cleanup scope.
    if (!movable.has(i) && neighbours.length > 4) continue;
    for (let a = 0; a < neighbours.length; a++) {
      for (let b = a + 1; b < neighbours.length; b++) {
        if (!movable.has(i) && !movable.has(neighbours[a]!) && !movable.has(neighbours[b]!)) continue;
        // The marked inventor may preserve an already distorted angle between fixed atoms.
        // Judge the fixed centre against an unconstrained template, never that distortion.
        const tolerance = movable.has(i) ? Math.PI / 36 : Math.PI / 180;
        if (Math.abs(angleAt(points, i, neighbours[a]!, neighbours[b]!) -
          angleAt(movable.has(i) ? generated : ideal(), i, neighbours[a]!, neighbours[b]!)) > tolerance) {
          throw new Error("Clean Up Selection refused: standard bond angles cannot be reached while keeping the unselected atoms fixed.");
        }
      }
    }
  }
  const atoms = molecule.atoms.map((atom, i) => movable.has(i) ? { ...atom, ...points[i] } : atom);
  if (atoms.every((atom, i) => atom.x === molecule.atoms[i]!.x && atom.y === molecule.atoms[i]!.y)) return molecule;
  const layoutBonds = edges.map(([from, to]) => ({ from, to }));
  const { overlappingAtoms } = evaluateLayoutContacts(atoms, layoutBonds, target);
  if (overlappingAtoms.length) {
    const before = evaluateLayoutContacts(molecule.atoms, layoutBonds, target);
    const existingPairs = new Set(before.overlappingAtoms.map(pair => pair.join(",")));
    if (overlappingAtoms.some(pair => !existingPairs.has(pair.join(",")))) {
      throw new Error("Clean Up Selection: the fitted layout would create overlapping atoms.");
    }
  }
  // Rotation uses the stored frame's centre as its SVG pivot. Keep that frame for a rotated
  // partial edit so unchanged native coordinates also keep their exact rendered positions.
  const result = { ...molecule, atoms, ...(molecule.rotation === 0 ? moleculeGeometryFromAtoms(atoms) : {}) };
  result.bonds = reconcileRingDoubleBondSides(molecule, result);
  // The native records, not the engine's rebuilt graph, are the chemistry source of truth.
  engines.assertIdentity(source, stereoPerceptionMolfile(result));
  return result;
}

/** Prepare every partial target before applying any patch; callers commit once with one label. */
export function cleanUpMoleculeSelections2d(
  document: ChemDraftDocument, selections: readonly (CleanupMoleculeSelection & { objectId: string })[],
  engines: ConstrainedCleanupEngines, options: { deferPageOverlapCheck?: boolean } = {}
): ChemDraftDocument {
  const movedAtoms = new Map<string, Map<string, { x: number; y: number }>>();
  const patches = selections.flatMap(selection => {
    const molecule = document.pages.flatMap(page => page.objects).find(object => object.id === selection.objectId);
    if (molecule?.type !== "molecule") return [];
    const cleaned = cleanUpMoleculeSelection2d(molecule, selection, engines);
    if (cleaned !== molecule) {
      const offsets = new Map<string, { x: number; y: number }>();
      for (let i = 0; i < molecule.atoms.length; i++) {
        const before = molecule.atoms[i]!, after = cleaned.atoms[i]!;
        if (before.x !== after.x || before.y !== after.y) {
          offsets.set(before.id, { x: after.x - before.x, y: after.y - before.y });
        }
      }
      const transform = molecule.transform;
      const transformed = molecule.rotation !== 0 || (transform !== undefined && (
        transform.scaleX !== 1 || transform.scaleY !== 1 || transform.rotationDegrees !== 0 ||
        (transform.tiltXDegrees ?? 0) !== 0 || (transform.tiltYDegrees ?? 0) !== 0));
      // Released documents associate marks in native coordinates. Moving a marked atom in a
      // transformed frame cannot safely preserve that convention, so refuse before any patch.
      if (transformed && document.pages.some(page => page.objects.some(object =>
        object.type === "electron-mark" && object.anchor.kind === "atom" &&
        object.anchor.objectId === molecule.id && object.anchor.atomId !== undefined &&
        offsets.has(object.anchor.atomId)))) {
        throw new Error("Clean Up Selection: can't move atoms with electron marks in a rotated or transformed structure yet. Clean up the whole structure, or remove the transform first.");
      }
      movedAtoms.set(molecule.id, offsets);
    }
    return cleaned === molecule ? [] : [{ op: "updateObject" as const, objectId: molecule.id, changes: cleaned }];
  });
  // Marks render from their own stored frame. Carry every atom-anchored mark by its atom's
  // native offset before the caller reconciles charges/radicals during commit normalization.
  const markPatches = document.pages.flatMap(page => page.objects.flatMap(object => {
    if (object.type !== "electron-mark" || object.anchor.kind !== "atom" ||
      !object.anchor.objectId || !object.anchor.atomId) return [];
    const offset = movedAtoms.get(object.anchor.objectId)?.get(object.anchor.atomId);
    return offset ? [{ op: "updateObject" as const, objectId: object.id,
      changes: { x: object.x + offset.x, y: object.y + offset.y } }] : [];
  }));
  if (!patches.length) return document;
  const candidate = applyPatches(document, [...patches, ...markPatches], { now: phase4Timestamp });
  if (!options.deferPageOverlapCheck) assertNoNewCleanupMoleculeOverlaps(document, candidate);
  return candidate;
}

/** Compare rendered atom positions once all molecules in the cleanup have been laid out. */
export function assertNoNewCleanupMoleculeOverlaps(
  original: ChemDraftDocument, candidate: ChemDraftDocument, commandLabel = "Clean Up Selection"
): void {
  for (const page of original.pages) {
    const finalPage = candidate.pages.find(other => other.id === page.id);
    if (!finalPage || finalPage === page) continue;
    // Cleanup updates objects in place, so the page position identifies each occurrence.
    const molecules = page.objects.flatMap((molecule, index) => {
      if (molecule.type !== "molecule") return [];
      const next = finalPage.objects[index];
      const cleaned = next?.type === "molecule" && next.id === molecule.id ? next : molecule;
      return [{ molecule, cleaned }];
    });
    if (molecules.length < 2) continue;
    checkOverlapsBetweenMolecules(molecules, commandLabel);
  }
}

function checkOverlapsBetweenMolecules(
  molecules: { molecule: MoleculeObject; cleaned: MoleculeObject }[], commandLabel: string
): void {
  const pageAtoms = molecules.map(({ molecule, cleaned }) => {
    const before = molecule.atoms.map(atom => transformPointForObject(molecule, atom));
    const after = cleaned !== molecule ? cleaned.atoms.map(atom => transformPointForObject(cleaned, atom)) : before;
    return { molecule, before, after };
  });
  for (const entry of pageAtoms) {
    if (entry.after === entry.before) continue;
    const { bondLengthPx } = nativeDrawingStyleFromObjectStyle(entry.molecule.style);
    for (const [i, after] of entry.after.entries()) {
      const before = entry.before[i]!;
      if (after.x === before.x && after.y === before.y) continue;
      for (const other of pageAtoms) {
        if (other === entry) continue;
        const introducedOverlap = other.after.some((otherAfter, j) => {
          const otherBefore = other.before[j]!;
          return atomPairOverlaps(distance(after, otherAfter), bondLengthPx) &&
            !atomPairOverlaps(distance(before, otherBefore), bondLengthPx);
        });
        if (introducedOverlap) throw new Error(`${commandLabel}: the fitted layout would create overlapping atoms.`);
      }
    }
  }
}
