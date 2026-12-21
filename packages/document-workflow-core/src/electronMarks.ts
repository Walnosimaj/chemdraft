// `committedElectronMarkAssignments` is the commit rule. `nativeElectronMarkAssignments` is its raw first pass.
import { type DocumentObject, type DocumentPage, type ElectronMarkObject,
  type MoleculeAtom, type MoleculeObject, type MoleculeBond } from "@chemdraft/chem-core";
import { electronMarkAssociationRadiusPx, transformPointForObject } from "@chemdraft/layout-engine";
import { distance, type PagePoint } from "./shared";

/**
 * The commit rule's association radius at the default style (25.3 px at the 22 px bond). The radius and
 * its per-molecule form live once, in layout-engine (`electronMarkAssociationRadiusPx`), so placement
 * and commit normalization cannot drift apart.
 */
export const nativeChargeAssociationRadiusPx = electronMarkAssociationRadiusPx();
/** Stacking the charge tool tops out here — beyond ±9 is a typo, not chemistry. */
export const nativeChargeMarkMaxMagnitude = 9;
export const nativeElectronMarkAtomKey = (moleculeId: string, atomId: string) => `${moleculeId}\n${atomId}`;

export interface NativeElectronMarkAssignments {
  anchorByMarkId: Map<string, { objectId: string; atomId: string } | undefined>;
  assignedChargeByAtomKey: Map<string, number>;
  assignedRadicalsByAtomKey: Map<string, number>;
}

export interface NativeElectronMarkAssignmentOptions {
  /** Per-call assignment-query override only. Persist floating drops with an explicit point anchor. */
  floatingElectronMarkIds?: ReadonlySet<string>;
}

/** The atom fields contributed by each mark kind; display-only marks contribute nothing. */
export function electronMarkAtomContribution(mark: ElectronMarkObject): { charge: number; radicals: number } {
  if (mark.markKind === "charge") {
    return { charge: nativeChargeValue(mark.charge) ?? 0, radicals: mark.radical === true ? 1 : 0 };
  }
  return { charge: 0, radicals: mark.markKind === "radical-dot" ? 1 : 0 };
}

/** Explicit point anchors stay floating; explicit atom anchors stay bound at any distance.
 * Legacy anchors are sticky within radius.
 * Other marks use the nearest atom in radius without valence-based reassignment.
 * Evaluate on the original page before any geometry changes. Point marks outside the radius float. */
export function nativeElectronMarkAssignments(
  page: DocumentPage, options: NativeElectronMarkAssignmentOptions = {}
): NativeElectronMarkAssignments {
  const electronMarks = page.objects.filter((object): object is ElectronMarkObject =>
    object.type === "electron-mark" &&
    (object.markKind === "lone-pair" ||
      object.markKind === "radical-dot" ||
      (object.markKind === "charge" && nativeChargeValue(object.charge) !== undefined))
  );
  const molecules = page.objects.filter((object): object is MoleculeObject =>
    object.type === "molecule" && isEditableNativeMoleculeGraph(object)
  );
  const hasMarkContributions = molecules.some((molecule) =>
    molecule.atoms.some((atom) => (atom.markCharge ?? 0) !== 0 || (atom.markRadicals ?? 0) !== 0)
  );
  if (electronMarks.length === 0 && !hasMarkContributions) {
    return { anchorByMarkId: new Map(), assignedChargeByAtomKey: new Map(), assignedRadicalsByAtomKey: new Map() };
  }

  const moleculeById = new Map(molecules.map((molecule) => [molecule.id, molecule] as const));
  // The atom-targeted tool drops the mark one bond length out (the chain-growth slot), so a
  // molecule drawn or pasted with longer bonds needs its radius to scale with its own bonds.
  const associationRadiusByMoleculeId = new Map(molecules.map((molecule) => [
    molecule.id,
    electronMarkAssociationRadiusPx(molecule)
  ] as const));
  const assignedChargeByAtomKey = new Map<string, number>();
  const assignedRadicalsByAtomKey = new Map<string, number>();
  const anchorByMarkId = new Map<string, { objectId: string; atomId: string } | undefined>();
  // A direct drop already made this decision with its own capture radius. Never reinterpret
  // the user's floating placement during an unrelated edit, layout operation or file open.
  for (const mark of electronMarks) {
    if (mark.atomAssociation === "explicit" && mark.anchor.kind === "point") anchorByMarkId.set(mark.id, undefined);
  }
  // Recording an unassigned result also blocks pass 2 from applying the wider legacy radius.
  for (const id of options.floatingElectronMarkIds ?? []) anchorByMarkId.set(id, undefined);

  const markCanAssociate = (
    moleculeId: string,
    atomId: string,
    center: PagePoint,
    explicit = false
  ): boolean => {
    const atom = moleculeById.get(moleculeId)?.atoms.find((candidate) => candidate.id === atomId);
    return atom !== undefined &&
      (explicit || distance(center, atom) <= (associationRadiusByMoleculeId.get(moleculeId) ?? nativeChargeAssociationRadiusPx));
  };

  const assign = (moleculeId: string, atomId: string, contribution: { charge: number; radicals: number }) => {
    const key = nativeElectronMarkAtomKey(moleculeId, atomId);
    assignedChargeByAtomKey.set(key, (assignedChargeByAtomKey.get(key) ?? 0) + contribution.charge);
    assignedRadicalsByAtomKey.set(key, (assignedRadicalsByAtomKey.get(key) ?? 0) + contribution.radicals);
  };

  // Pass 1 — sticky anchors. A mark that is already bound to an atom (by the charge tool or an
  // earlier pass) keeps that atom while it stays in radius, or at any distance if explicit, so
  // dragging a mark between two nearby atoms doesn't flicker and a crowded placement can't be
  // stolen by whichever neighbor happens to sit marginally closer.
  // A molecule with a stored frame rotation draws its atoms turned while their stored coordinates
  // stay unturned, so a mark's distance to the stored atom says nothing about the drawing. Its
  // atom-linked marks keep their stored link at any distance, explicit or not, and are never
  // re-matched by geometry (AGENTS.md section 7). Rotation 0 or absent: unchanged.
  electronMarks.forEach((mark) => {
    if (anchorByMarkId.has(mark.id) || mark.anchor.kind !== "atom" || !mark.anchor.objectId || !mark.anchor.atomId) {
      return;
    }

    const contribution = electronMarkAtomContribution(mark);
    const center = nativeChargeMarkCenter(mark);
    const pinnedByFrame = Boolean(moleculeById.get(mark.anchor.objectId)?.rotation);
    if (markCanAssociate(mark.anchor.objectId, mark.anchor.atomId, center, mark.atomAssociation === "explicit" || pinnedByFrame)) {
      assign(mark.anchor.objectId, mark.anchor.atomId, contribution);
      anchorByMarkId.set(mark.id, { objectId: mark.anchor.objectId, atomId: mark.anchor.atomId });
    }
  });

  // Pass 2 — everything else associates with its nearest atom in radius, or floats.
  electronMarks.forEach((mark) => {
    if (anchorByMarkId.has(mark.id)) {
      return;
    }

    const contribution = electronMarkAtomContribution(mark);
    const center = nativeChargeMarkCenter(mark);
    let nearest: { objectId: string; atomId: string; distance: number } | undefined;
    molecules.forEach((molecule) => {
      const associationRadius = associationRadiusByMoleculeId.get(molecule.id) ?? nativeChargeAssociationRadiusPx;
      molecule.atoms.forEach((atom) => {
        const separation = distance(center, atom);
        if (
          separation <= associationRadius &&
          (!nearest || separation < nearest.distance) &&
          markCanAssociate(molecule.id, atom.id, center)
        ) {
          nearest = { objectId: molecule.id, atomId: atom.id, distance: separation };
        }
      });
    });

    if (nearest) {
      assign(nearest.objectId, nearest.atomId, contribution);
      anchorByMarkId.set(mark.id, { objectId: nearest.objectId, atomId: nearest.atomId });
    } else {
      anchorByMarkId.set(mark.id, undefined);
    }
  });

  return { anchorByMarkId, assignedChargeByAtomKey, assignedRadicalsByAtomKey };
}

/** The commit rule: the raw pass, then a proof for each legacy (bond- or object-anchored) mark whose
 * raw owner sits on a turned molecule. Such a mark keeps its owner when the atom's stored
 * contribution covers it, or when it reaches the atom's drawn position; otherwise it floats.
 * Returns a fresh result; the page is not changed. */
export function committedElectronMarkAssignments(
  page: DocumentPage, options: NativeElectronMarkAssignmentOptions = {}
): NativeElectronMarkAssignments {
  const assignments = nativeElectronMarkAssignments(page, options);
  const legacyMarks = page.objects.filter((object): object is ElectronMarkObject =>
    object.type === "electron-mark" && (object.anchor.kind === "bond" || object.anchor.kind === "object"));
  if (!legacyMarks.length) return assignments;

  // First object of each id, as the app's object index and the patch engine resolve an id. Built
  // per call: documents change by replacement, so no cache is needed to match the app's index.
  const objects = new Map<string, DocumentObject>();
  for (const object of page.objects) {
    if (!objects.has(object.id)) objects.set(object.id, object);
  }
  // What each atom's stored contribution leaves for its legacy marks: `markCharge`/`markRadicals`
  // less what the atom's other (atom- or point-anchored) assigned marks contribute. Only that
  // remainder can be a legacy mark's own stored contribution; an explicit + on the same atom is
  // not evidence that a different, legacy + was ever attributed to it.
  const legacyMarkIds = new Set(legacyMarks.map(mark => mark.id));
  const storedForLegacy = new Map<string, { charge: number; radicals: number }>();
  const storedRemainder = (objectId: string, atom: MoleculeAtom) => {
    const key = nativeElectronMarkAtomKey(objectId, atom.id);
    let remainder = storedForLegacy.get(key);
    if (!remainder) {
      remainder = { charge: atom.markCharge ?? 0, radicals: atom.markRadicals ?? 0 };
      for (const [markId, other] of assignments.anchorByMarkId) {
        if (legacyMarkIds.has(markId) || other?.objectId !== objectId || other.atomId !== atom.id) continue;
        const otherMark = objects.get(markId);
        if (otherMark?.type !== "electron-mark") continue;
        const contribution = electronMarkAtomContribution(otherMark);
        remainder.charge -= contribution.charge;
        remainder.radicals -= contribution.radicals;
      }
      storedForLegacy.set(key, remainder);
    }
    return remainder;
  };
  for (const mark of legacyMarks) {
    const owner = assignments.anchorByMarkId.get(mark.id);
    const molecule = owner && objects.get(owner.objectId);
    if (!owner || molecule?.type !== "molecule" || !molecule.rotation) continue;
    const atom = molecule.atoms.find(candidate => candidate.id === owner.atomId);
    if (!atom) continue;
    const { charge, radicals } = electronMarkAtomContribution(mark);
    // Honor stored contributions attributed by the legacy raw-coordinate matcher, each legacy mark
    // consuming its own share of what the atom stores for them. Every nonzero component is proven on
    // its own: a radical-ion mark (+1 and a radical) is kept only when the atom stores both its
    // charge and its radical, so a stored radical never admits an unproven charge, nor the reverse.
    // An unproven mark has to reach the drawn atom, including after a rotated part drag.
    const remainder = storedRemainder(owner.objectId, atom);
    const chargeProven = charge === 0 || (Math.sign(remainder.charge) === Math.sign(charge) &&
      Math.abs(remainder.charge) >= Math.abs(charge));
    const radicalsProven = radicals === 0 || remainder.radicals >= radicals;
    if ((charge !== 0 || radicals !== 0) && chargeProven && radicalsProven) {
      remainder.charge -= charge;
      remainder.radicals -= radicals;
      continue;
    }
    const radius = electronMarkAssociationRadiusPx(molecule);
    if (distance(nativeChargeMarkCenter(mark), transformPointForObject(molecule, atom)) <= radius) continue;

    assignments.anchorByMarkId.set(mark.id, undefined);
    const key = nativeElectronMarkAtomKey(owner.objectId, owner.atomId);
    assignments.assignedChargeByAtomKey.set(key, (assignments.assignedChargeByAtomKey.get(key) ?? 0) - charge);
    assignments.assignedRadicalsByAtomKey.set(key, (assignments.assignedRadicalsByAtomKey.get(key) ?? 0) - radicals);
  }
  return assignments;
}

/** The commit owner of one mark of `page`, or `undefined` when it has none or is not a member of
 * `page` (by identity: a copy, or a mark of another page reusing the id, has no owner here).
 * Computes the whole page's batch on every call and keeps nothing; a caller asking about several
 * marks of one page should call `committedElectronMarkAssignments` once instead. Two members of one
 * page that share a mark id both get the batch's one entry for that id. */
export function electronMarkOwner(
  page: DocumentPage, mark: ElectronMarkObject
): { objectId: string; atomId: string } | undefined {
  if (!page.objects.includes(mark)) return undefined;
  return committedElectronMarkAssignments(page).anchorByMarkId.get(mark.id);
}

/** Compare effective owners, including legacy proximity associations and floating marks. */
export function changedElectronMarkAssignments(before: DocumentPage, after: DocumentPage) {
  const isMark = (object: DocumentPage["objects"][number]) => object.type === "electron-mark";
  if (!before.objects.some(isMark) && !after.objects.some(isMark)) return [];
  const previous = nativeElectronMarkAssignments(before).anchorByMarkId;
  const next = nativeElectronMarkAssignments(after).anchorByMarkId;
  return [...new Set([...previous.keys(), ...next.keys()])].flatMap(markId => {
    const from = previous.get(markId), to = next.get(markId);
    return from?.objectId === to?.objectId && from?.atomId === to?.atomId ? [] : [{ markId, from, to }];
  });
}

/** `changedElectronMarkAssignments` by the commit rule: each mark whose commit owner differs between the pages. */
export function changedElectronMarkOwners(before: DocumentPage, after: DocumentPage) {
  const isMark = (object: DocumentPage["objects"][number]) => object.type === "electron-mark";
  if (!before.objects.some(isMark) && !after.objects.some(isMark)) return [];
  const previous = committedElectronMarkAssignments(before).anchorByMarkId;
  const next = committedElectronMarkAssignments(after).anchorByMarkId;
  return [...new Set([...previous.keys(), ...next.keys()])].flatMap(markId => {
    const from = previous.get(markId), to = next.get(markId);
    return from?.objectId === to?.objectId && from?.atomId === to?.atomId ? [] : [{ markId, from, to }];
  });
}

export function isEditableNativeMoleculeGraph(molecule: MoleculeObject): boolean {
  const atomIds = new Set(molecule.atoms.map((atom) => atom.id));
  const supportedBondOrders = new Set<MoleculeBond["order"]>(["single", "double", "triple", "aromatic", "unknown"]);

  return (
    molecule.atoms.length >= 1 &&
    molecule.atoms.every((atom) =>
      atom.id.trim().length > 0 &&
      atom.element.trim().length > 0 &&
      Number.isFinite(atom.x) &&
      Number.isFinite(atom.y)
    ) &&
    molecule.bonds.every((bond) =>
      bond.id.trim().length > 0 &&
      bond.fromAtomId !== bond.toAtomId &&
      atomIds.has(bond.fromAtomId) &&
      atomIds.has(bond.toAtomId) &&
      supportedBondOrders.has(bond.order)
    )
  );
}

export function nativeChargeMarkCenter(mark: ElectronMarkObject): PagePoint {
  return {
    x: mark.x + mark.width / 2,
    y: mark.y + mark.height / 2
  };
}

/** A drawable mark charge: any nonzero integer up to |9| — 2+ zincs, 3- phosphates. */
export function nativeChargeValue(charge: number | undefined): number | undefined {
  return typeof charge === "number" && Number.isInteger(charge) && charge !== 0 && Math.abs(charge) <= nativeChargeMarkMaxMagnitude
    ? charge
    : undefined;
}
