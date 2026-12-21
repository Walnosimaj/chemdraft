// One resolution of older electron marks against the stored chemistry. A mark that enters the app
// from an older file or a clipboard payload may sit where the commit rule would credit it to another
// atom than the one whose stored `markCharge`/`markRadicals` count it. This pass decides, once, which
// atom each mark belongs to by what the atoms store, records that decision as an explicit link or an
// explicit free point, draws a mark for stored chemistry no mark shows, and names every mark that
// leaves or enters the chemistry. It changes records, never chemistry: no atom field is written and
// no molecule object is replaced. It reads the commit rule (`committedElectronMarkAssignments`) and
// adds no distance rule of its own. It keeps no state between calls.
import {
  adoptDerivedDocument,
  retainObjectIdentity,
  type ChemDraftDocument,
  type DocumentObject,
  type DocumentPage,
  type ElectronMarkObject,
  type MoleculeAtom,
  type MoleculeObject
} from "@chemdraft/chem-core";
import {
  electronMarkFrameOnPage,
  nativeChargeMarkSizePx,
  nativeChargePlacementPointForAtom,
  nativeRadicalPlacementPointForAtom,
  transformPointForObject
} from "@chemdraft/layout-engine";
import {
  committedElectronMarkAssignments,
  electronMarkAtomContribution,
  isEditableNativeMoleculeGraph,
  nativeChargeMarkCenter,
  nativeChargeValue,
  nativeElectronMarkAtomKey
} from "./electronMarks";

export const ELECTRON_MARK_UNATTACHED_CODE = "document.electron_mark_unattached";
/** The most radical marks the resolver draws for one atom. */
export const MAX_DRAWN_RADICAL_MARKS_PER_ATOM = 4;
export const ELECTRON_MARK_ADDED_CODE = "document.electron_mark_added";

export type ElectronMarkResolutionOutcome =
  | "agree" | "rebound" | "unattached" | "no-candidate" | "added" | "unsupported" | "explicit-free";

/** An open-report line: the molecule and the one atom it names. */
export type ElectronMarkResolutionWarning = {
  code: string;
  message: string;
  sourceObjectId: string;
  atomIds: string[];
};

export type ResolvedElectronMark = {
  markId: string;
  outcome: ElectronMarkResolutionOutcome;
  /** Set for agree, rebound and added. */
  owner?: { objectId: string; atomId: string };
  /** The first candidate of an unattached mark. */
  nearest?: { objectId: string; atomId: string };
  unsupportedReason?: "kind" | "charge" | "molecule";
  warning?: ElectronMarkResolutionWarning;
};

export type ElectronMarkResolutionOptions = {
  /** Draw a mark for stored chemistry no mark shows. Default true. */
  drawMissing?: boolean;
  /** Resolve only these marks; the others are left as stored and keep their commit owner's share. Default every mark. */
  markIds?: ReadonlySet<string>;
  /** Begins each warning message. Default "ChemDraft document". */
  source?: string;
};

type AtomRef = { objectId: string; atomId: string };
type Contribution = { charge: number; radicals: number };

type Entry = {
  mark: ElectronMarkObject;
  group: "unsupported" | "explicit-free" | "live-literal" | "invalid";
  unsupportedReason?: "kind" | "charge" | "molecule";
  candidates: AtomRef[];
  contribution: Contribution;
  chemistry: boolean;
  outcome?: ElectronMarkResolutionOutcome;
  owner?: AtomRef;
};

const DEFAULT_SOURCE = "ChemDraft document";

const atomKey = (atom: AtomRef) => nativeElectronMarkAtomKey(atom.objectId, atom.atomId);

/** The remainder covers a contribution: same sign and at least the charge, and at least the radicals. */
const covers = (remainder: Contribution, contribution: Contribution) =>
  (contribution.charge === 0 || (Math.sign(remainder.charge) === Math.sign(contribution.charge) &&
    Math.abs(remainder.charge) >= Math.abs(contribution.charge))) &&
  (contribution.radicals === 0 || remainder.radicals >= contribution.radicals);

const consume = (remainder: Contribution, contribution: Contribution) => {
  remainder.charge -= contribution.charge;
  remainder.radicals -= contribution.radicals;
};

const sameAnchor = (left: ElectronMarkObject["anchor"], right: ElectronMarkObject["anchor"]) => {
  const leftKeys = Object.keys(left).filter(key => left[key as keyof typeof left] !== undefined);
  const rightKeys = Object.keys(right).filter(key => right[key as keyof typeof right] !== undefined);
  return leftKeys.length === rightKeys.length &&
    left.kind === right.kind && left.objectId === right.objectId && left.atomId === right.atomId &&
    left.bondId === right.bondId &&
    (left.point === right.point ||
      (left.point !== undefined && right.point !== undefined && left.point.x === right.point.x && left.point.y === right.point.y));
};

const signed = (value: number) => `${value > 0 ? "+" : "−"}${Math.abs(value)}`;

const chargeNoun = (charge: number) =>
  Math.abs(charge) === 1 ? `${charge > 0 ? "+" : "−"} charge` : `${signed(charge)} charge`;

const markNoun = (mark: ElectronMarkObject) => {
  if (mark.markKind === "charge") return mark.radical === true ? "radical-ion mark" : chargeNoun(mark.charge ?? 0);
  return "radical dot";
};

const atomPhrase = (element: string, atom: AtomRef) =>
  `${element} (atom "${atom.atomId}" of molecule "${atom.objectId}")`;

/**
 * Resolve each electron mark of `page` (each listed in `options.markIds`, or all) against the stored
 * chemistry: one outcome per mark, the page in which every supported resolved mark is an explicit
 * record, and a warning for every mark that leaves (unattached) or enters (added) the chemistry. No
 * atom field changes and every molecule object is the input's. The input page comes back by reference
 * when nothing changed.
 */
export function resolveElectronMarkOwners(
  page: DocumentPage,
  options: ElectronMarkResolutionOptions = {}
): { page: DocumentPage; marks: ResolvedElectronMark[]; warnings: ElectronMarkResolutionWarning[] } {
  const drawMissing = options.drawMissing ?? true;
  const source = options.source ?? DEFAULT_SOURCE;
  const listed = (mark: ElectronMarkObject) => options.markIds === undefined || options.markIds.has(mark.id);

  const marks: ElectronMarkObject[] = [];
  const molecules: MoleculeObject[] = [];
  for (const object of page.objects) {
    if (object.type === "electron-mark") marks.push(object);
    else if (object.type === "molecule") molecules.push(object);
  }
  const editable = molecules.filter(isEditableNativeMoleculeGraph);
  const storesMarks = editable.some(molecule =>
    molecule.atoms.some(atom => (atom.markCharge ?? 0) !== 0 || (atom.markRadicals ?? 0) !== 0));
  if (!marks.some(listed) && !(drawMissing && storesMarks)) return { page, marks: [], warnings: [] };

  // The same molecule index as the commit rule's raw pass.
  const editableById = new Map(editable.map(molecule => [molecule.id, molecule] as const));
  const moleculeIds = new Set(molecules.map(molecule => molecule.id));
  const atomOf = (objectId: string | undefined, atomId: string | undefined): MoleculeAtom | undefined =>
    objectId === undefined || atomId === undefined
      ? undefined
      : editableById.get(objectId)?.atoms.find(atom => atom.id === atomId);
  const batch = committedElectronMarkAssignments(page).anchorByMarkId;

  // What each atom stores for the resolved marks: its stored mark fields less the shares of the
  // marks left as stored, by their commit owner.
  const remainder = new Map<string, Contribution>();
  // The radical marks credited to each atom, counted directly each time one is consumed for it.
  const credited = new Map<string, number>();
  const credit = (key: string, contribution: Contribution) => {
    if (contribution.radicals > 0) credited.set(key, (credited.get(key) ?? 0) + Math.ceil(contribution.radicals));
  };
  for (const molecule of editable) {
    for (const atom of molecule.atoms) {
      const key = nativeElectronMarkAtomKey(molecule.id, atom.id);
      if (!remainder.has(key)) remainder.set(key, { charge: atom.markCharge ?? 0, radicals: atom.markRadicals ?? 0 });
    }
  }
  for (const mark of marks) {
    if (listed(mark)) continue;
    const owner = batch.get(mark.id);
    const stored = owner && remainder.get(atomKey(owner));
    if (owner && stored) {
      const contribution = electronMarkAtomContribution(mark);
      consume(stored, contribution);
      credit(atomKey(owner), contribution);
    }
  }

  // Classify, in page order.
  const entries: Entry[] = [];
  for (const mark of marks) {
    if (!listed(mark)) continue;
    const contribution = electronMarkAtomContribution(mark);
    const entry: Entry = { mark, group: "invalid", candidates: [], contribution, chemistry: false };
    entries.push(entry);
    const anchor = mark.anchor;
    if (mark.markKind === "unknown") {
      entry.group = "unsupported";
      entry.unsupportedReason = "kind";
      continue;
    }
    if (mark.markKind === "charge" && nativeChargeValue(mark.charge) === undefined) {
      entry.group = "unsupported";
      entry.unsupportedReason = "charge";
      continue;
    }
    if (anchor.objectId !== undefined && moleculeIds.has(anchor.objectId) && !editableById.has(anchor.objectId)) {
      entry.group = "unsupported";
      entry.unsupportedReason = "molecule";
      continue;
    }
    if (mark.atomAssociation === "explicit" && anchor.kind === "point") {
      entry.group = "explicit-free";
      continue;
    }
    entry.chemistry = mark.markKind === "charge" || mark.markKind === "radical-dot";
    const seen = new Set<string>();
    const add = (candidate: AtomRef | undefined) => {
      if (!candidate || !atomOf(candidate.objectId, candidate.atomId)) return;
      const key = atomKey(candidate);
      if (seen.has(key)) return;
      seen.add(key);
      entry.candidates.push({ objectId: candidate.objectId, atomId: candidate.atomId });
    };
    if (anchor.kind === "atom" && atomOf(anchor.objectId, anchor.atomId)) {
      entry.group = "live-literal";
      add({ objectId: anchor.objectId!, atomId: anchor.atomId! });
      add(batch.get(mark.id));
      continue;
    }
    add(batch.get(mark.id));
    const host = anchor.objectId === undefined ? undefined : editableById.get(anchor.objectId);
    if (host && anchor.kind === "bond") {
      const bond = host.bonds.find(candidate => candidate.id === anchor.bondId);
      if (bond) {
        add({ objectId: host.id, atomId: bond.fromAtomId });
        add({ objectId: host.id, atomId: bond.toAtomId });
      }
    } else if (host && anchor.kind === "object") {
      for (const atom of host.atoms) add({ objectId: host.id, atomId: atom.id });
    }
  }

  // A listed mark left as stored because its anchor names a molecule that is not an editable graph
  // still counts at commit when the commit rule credits it to an atom (its nearest in radius): its
  // share is consumed from that atom as a fixed mark's is, so no second mark is drawn for it.
  for (const entry of entries) {
    if (entry.unsupportedReason !== "molecule") continue;
    const owner = batch.get(entry.mark.id);
    const stored = owner && remainder.get(atomKey(owner));
    if (owner && stored) {
      consume(stored, entry.contribution);
      credit(atomKey(owner), entry.contribution);
    }
  }

  // Lone pairs carry nothing: their first candidate, or none.
  for (const entry of entries) {
    if (entry.chemistry || (entry.group !== "live-literal" && entry.group !== "invalid")) continue;
    if (entry.candidates.length) {
      entry.outcome = "agree";
      entry.owner = entry.candidates[0];
    } else {
      entry.outcome = "no-candidate";
    }
  }

  // Admission (1) and (2): each atom against the chemistry marks whose first candidate it is.
  const chemistry = entries.filter(entry => entry.chemistry);
  const byFirst = new Map<string, Entry[]>();
  for (const entry of chemistry) {
    const first = entry.candidates[0];
    if (!first) continue;
    const key = atomKey(first);
    const group = byFirst.get(key);
    if (group) group.push(entry);
    else byFirst.set(key, [entry]);
  }
  const rank = (entry: Entry) =>
    entry.group === "live-literal" ? (entry.mark.atomAssociation === "explicit" ? 0 : 1) : 2;
  for (const [key, group] of byFirst) {
    const stored = remainder.get(key)!;
    const sum = group.reduce((total, entry) => ({
      charge: total.charge + entry.contribution.charge,
      radicals: total.radicals + entry.contribution.radicals
    }), { charge: 0, radicals: 0 });
    if (sum.charge === stored.charge && sum.radicals === stored.radicals) {
      for (const entry of group) {
        entry.outcome = "agree";
        entry.owner = entry.candidates[0];
      }
      consume(stored, sum);
      credit(key, sum);
      continue;
    }
    // Stable: page order inside each rank.
    const ordered = group.map((entry, index) => ({ entry, index }))
      .sort((left, right) => rank(left.entry) - rank(right.entry) || left.index - right.index);
    for (const { entry } of ordered) {
      if (!covers(stored, entry.contribution)) continue;
      consume(stored, entry.contribution);
      credit(key, entry.contribution);
      entry.outcome = "agree";
      entry.owner = entry.candidates[0];
    }
  }

  // (3) A chemistry mark still out tries its later candidates; (4) otherwise it is left unattached.
  for (const entry of chemistry) {
    if (entry.outcome) continue;
    for (const candidate of entry.candidates.slice(1)) {
      const stored = remainder.get(atomKey(candidate))!;
      if (!covers(stored, entry.contribution)) continue;
      consume(stored, entry.contribution);
      credit(atomKey(candidate), entry.contribution);
      entry.outcome = "rebound";
      entry.owner = candidate;
      break;
    }
    if (!entry.outcome) entry.outcome = entry.candidates.length ? "unattached" : "no-candidate";
  }

  // Install.
  const replaced = new Map<DocumentObject, ElectronMarkObject>();
  const resolved: ResolvedElectronMark[] = [];
  const warnings: ElectronMarkResolutionWarning[] = [];
  const elementOf = (atom: AtomRef) => atomOf(atom.objectId, atom.atomId)!.element;
  for (const entry of entries) {
    const { mark } = entry;
    if (entry.group === "unsupported") {
      resolved.push({ markId: mark.id, outcome: "unsupported", unsupportedReason: entry.unsupportedReason });
      continue;
    }
    if (entry.group === "explicit-free") {
      resolved.push({ markId: mark.id, outcome: "explicit-free" });
      continue;
    }
    const outcome = entry.outcome!;
    const anchor: ElectronMarkObject["anchor"] = entry.owner
      ? { kind: "atom", objectId: entry.owner.objectId, atomId: entry.owner.atomId }
      : { kind: "point", point: nativeChargeMarkCenter(mark) };
    if (!sameAnchor(mark.anchor, anchor) || mark.atomAssociation !== "explicit") {
      const rewritten: ElectronMarkObject = { ...mark, anchor, atomAssociation: "explicit" };
      retainObjectIdentity(mark, rewritten);
      replaced.set(mark, rewritten);
    }
    const entryResult: ResolvedElectronMark = { markId: mark.id, outcome };
    if (entry.owner) entryResult.owner = entry.owner;
    if (outcome === "unattached") {
      const nearest = entry.candidates[0]!;
      entryResult.nearest = nearest;
      entryResult.warning = {
        code: ELECTRON_MARK_UNATTACHED_CODE,
        message: `${source}: the ${markNoun(mark)} next to ${atomPhrase(elementOf(nearest), nearest)} was left unattached: ` +
          "the saved charges do not count it. The molecule keeps its saved chemistry.",
        sourceObjectId: nearest.objectId,
        atomIds: [nearest.atomId]
      };
      warnings.push(entryResult.warning);
    }
    resolved.push(entryResult);
  }

  const objects: DocumentObject[] = replaced.size
    ? page.objects.map(object => replaced.get(object) ?? object)
    : [...page.objects];

  // Draw what the stored chemistry gives an atom and no mark shows.
  let drawn = false;
  if (drawMissing) {
    const usedIds = new Set(page.objects.map(object => object.id));
    const freshId = (base: string) => {
      let id = base;
      while (usedIds.has(id)) id += "_";
      usedIds.add(id);
      return id;
    };
    const place = (molecule: MoleculeObject, atom: MoleculeAtom, id: string,
      kind: { markKind: "charge"; charge: number } | { markKind: "radical-dot" }) => {
      const point = (kind.markKind === "charge"
        // Placed for the sign it draws (a 2+ is drawn larger than a +1), on the molecule as it is drawn: the
        // stored chemistry (formalCharge, markCharge) already counts this charge, so it is not added again.
        ? nativeChargePlacementPointForAtom(molecule, atom.id, objects, page.width, page.height, undefined,
          { charge: kind.charge, alreadyCounted: true })
        : nativeRadicalPlacementPointForAtom(molecule, atom.id, objects, page.width, page.height))
        // A visual fallback only: when placement finds no free slot the mark sits on the atom's drawn
        // position; its explicit atom link, not its position, decides its owner.
        ?? transformPointForObject(molecule, atom);
      const size = nativeChargeMarkSizePx;
      // The app's one page clamp, as the charge tool stores a mark.
      const { x, y } = electronMarkFrameOnPage(point, page.width, page.height, { width: size, height: size });
      const mark: ElectronMarkObject = {
        id, type: "electron-mark", ...kind,
        x, y,
        width: size, height: size, rotation: 0, style: { source: "chemdraft-native-charge" },
        anchor: { kind: "atom", objectId: molecule.id, atomId: atom.id },
        atomAssociation: "explicit"
      };
      objects.push(mark);
      drawn = true;
      return mark;
    };
    const added = (mark: ElectronMarkObject, owner: AtomRef, element: string, value: string) => {
      const warning: ElectronMarkResolutionWarning = {
        code: ELECTRON_MARK_ADDED_CODE,
        message: `${source}: a ${markNoun(mark)} was drawn on ${atomPhrase(element, owner)}: ` +
          `the saved chemistry gives it ${value} that no mark showed. The molecule keeps its saved chemistry.`,
        sourceObjectId: owner.objectId,
        atomIds: [owner.atomId]
      };
      resolved.push({ markId: mark.id, outcome: "added", owner, warning });
      warnings.push(warning);
    };
    const visited = new Set<string>();
    for (const molecule of editable) {
      for (const atom of molecule.atoms) {
        const key = nativeElectronMarkAtomKey(molecule.id, atom.id);
        if (visited.has(key)) continue;
        visited.add(key);
        const left = remainder.get(key)!;
        const owner = { objectId: molecule.id, atomId: atom.id };
        // A remaining charge is drawn only when it has the sign of the atom's stored markCharge, is
        // no larger, and is a drawable value. Otherwise (fixed marks pushed it past or across the
        // stored value, or it is beyond ±9) no charge mark is drawn for the atom, and that is reported.
        // Withholding the charge never withholds the atom's remaining radicals: they are drawn and
        // reported as they are when the charge is drawn.
        const storedCharge = atom.markCharge ?? 0;
        const chargeUndrawable = left.charge !== 0 && (Math.sign(left.charge) !== Math.sign(storedCharge) ||
          Math.abs(left.charge) > Math.abs(storedCharge) || nativeChargeValue(left.charge) === undefined);
        // The cap is on the radical marks the atom has after resolution. The marks already credited
        // to it (counted directly, never inferred by subtraction) count toward it, so resolving the
        // result again draws nothing more, whatever value is saved.
        const existing = credited.get(key) ?? 0;
        const room = Math.max(0, MAX_DRAWN_RADICAL_MARKS_PER_ATOM - existing);
        const wanted = Math.floor(Math.min(left.radicals, room));
        const radicalCount = Number.isFinite(wanted) ? Math.max(0, wanted) : 0;
        for (let index = 1; index <= radicalCount; index += 1) {
          const mark = place(molecule, atom, freshId(`${molecule.id}_${atom.id}_radical_${index}`), { markKind: "radical-dot" });
          added(mark, owner, atom.element, "an unpaired electron");
        }
        const shown = existing + radicalCount;
        const saved = atom.markRadicals ?? 0;
        const usable = Number.isSafeInteger(saved) && saved >= 0;
        if (usable ? saved > shown : saved > shown && !Number.isNaN(saved)) {
          const rest = usable ? `the other ${saved - shown} are` : `more than those ${shown} are`;
          warnings.push({
            code: ELECTRON_MARK_UNATTACHED_CODE,
            message: `${source}: ${atomPhrase(atom.element, owner)} has ${saved} unpaired electrons saved ` +
              `but only ${shown} radical marks: ${rest} not drawn. The molecule keeps its saved chemistry.`,
            sourceObjectId: owner.objectId,
            atomIds: [owner.atomId]
          });
        }
        if (chargeUndrawable) {
          warnings.push({
            code: ELECTRON_MARK_UNATTACHED_CODE,
            message: `${source}: the saved charge on ${atomPhrase(atom.element, owner)} does not match its marks: ` +
              "no mark was drawn. The molecule keeps its saved chemistry.",
            sourceObjectId: owner.objectId,
            atomIds: [owner.atomId]
          });
          continue;
        }
        const charge = nativeChargeValue(left.charge);
        if (charge !== undefined) {
          const mark = place(molecule, atom, freshId(`${molecule.id}_${atom.id}_charge`), { markKind: "charge", charge });
          added(mark, owner, atom.element, `a charge of ${signed(charge)}`);
        }
      }
    }
  }

  if (!replaced.size && !drawn) return { page, marks: resolved, warnings };
  return { page: { ...page, objects }, marks: resolved, warnings };
}

/**
 * `resolveElectronMarkOwners` on every page of `document`, each warning beginning with `source`. The
 * document comes back by reference when every page does; otherwise an engine document is re-admitted
 * to the patch engine's sharing (`adoptDerivedDocument`), and any other input is spread.
 */
export function resolveElectronMarkOwnersInDocument(
  document: ChemDraftDocument,
  source = DEFAULT_SOURCE
): { document: ChemDraftDocument; warnings: ElectronMarkResolutionWarning[] } {
  const warnings: ElectronMarkResolutionWarning[] = [];
  let changed = false;
  const pages = document.pages.map(page => {
    const result = resolveElectronMarkOwners(page, { source });
    warnings.push(...result.warnings);
    if (result.page !== page) changed = true;
    return result.page;
  });
  if (!changed) return { document, warnings };
  return { document: adoptDerivedDocument(document, { ...document, pages }), warnings };
}
