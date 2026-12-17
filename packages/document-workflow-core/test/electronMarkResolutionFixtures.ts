// Older-file cases for the one resolution of electron marks against the stored chemistry
// (`resolveElectronMarkOwners`). Each case states its expectation literally; none calls the resolver,
// so later packages (open, paste, the command-line tool) can reuse the same expectations.
import {
  createEmptyDocument,
  type ChemDraftDocument,
  type DocumentObject,
  type DocumentPage,
  type ElectronMarkObject,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculeObject
} from "@chemdraft/chem-core";
import {
  nativeChargeMarkSizePx,
  nativeChargePlacementPointForAtom,
  nativeRadicalPlacementPointForAtom
} from "@chemdraft/layout-engine";
import { nativeSingleBondGraphMetadata } from "../src/atoms";
import { nativeSingleBondGraphSmiles } from "../src/smiles";
import type {
  ElectronMarkResolutionOptions,
  ElectronMarkResolutionWarning,
  ResolvedElectronMark
} from "../src/electronMarkResolution";
import { electronMarkDrawing, legacyOwnerCases, type ElectronMarkAngle } from "./electronMarkContractFixtures";

/** One resolved entry and the record the resolved page holds for it: "same" when the input record is kept by reference. */
export type ExpectedResolvedMark = ResolvedElectronMark & { installed: "same" | ElectronMarkObject };

export interface ElectronMarkResolutionCase {
  readonly id: string;
  readonly page: DocumentPage;
  readonly options?: ElectronMarkResolutionOptions;
  readonly expected: {
    readonly marks: readonly ExpectedResolvedMark[];
    readonly warnings: readonly ElectronMarkResolutionWarning[];
  };
}

export const electronMarkResolutionAngles: readonly ElectronMarkAngle[] = [0, 37, 90, 180];

const UNATTACHED = "document.electron_mark_unattached";
const ADDED = "document.electron_mark_added";

type Point = { x: number; y: number };
type Atom = { objectId: string; atomId: string };

export function resolutionPageOf(objects: DocumentObject[], pageId = "p"): DocumentPage {
  const document = createEmptyDocument({ pageId, now: new Date("2026-01-01T00:00:00.000Z") });
  document.pages[0]!.objects = objects;
  return document.pages[0]!;
}

export function resolutionDocumentOf(objects: DocumentObject[], pageId = "p"): ChemDraftDocument {
  const document = createEmptyDocument({ pageId, now: new Date("2026-01-01T00:00:00.000Z") });
  document.pages[0]!.objects = objects;
  return document;
}

const molecule = (id: string, atoms: MoleculeAtom[], bonds: MoleculeBond[] = []): MoleculeObject => {
  const xs = atoms.map(atom => atom.x), ys = atoms.map(atom => atom.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return {
    id, type: "molecule", x, y,
    width: Math.max(...xs) - x, height: Math.max(...ys) - y,
    rotation: 0, style: {}, atoms, bonds, structureFormat: "smiles",
    structure: nativeSingleBondGraphSmiles(atoms, bonds),
    chemistry: nativeSingleBondGraphMetadata(atoms, bonds),
    superatoms: [], rGroups: []
  };
};

/** A 12 × 12 mark placed by its center. */
const markAt = (
  id: string,
  center: Point,
  fields: Pick<ElectronMarkObject, "markKind" | "anchor"> &
    Partial<Pick<ElectronMarkObject, "charge" | "radical" | "atomAssociation">>
): ElectronMarkObject => ({
  id, type: "electron-mark", x: center.x - 6, y: center.y - 6,
  width: 12, height: 12, rotation: 0, style: {}, ...fields
});

/** Molecule A: c (C, 180, 200) bonded to o (O, 220, 200); `o` and `c` take the given stored fields. */
const moleculeA = (
  o: Partial<MoleculeAtom> = {},
  c: Partial<MoleculeAtom> = {}
): MoleculeObject => molecule("A", [
  { id: "c", element: "C", x: 180, y: 200, formalCharge: 0, ...c },
  { id: "o", element: "O", x: 220, y: 200, formalCharge: 0, ...o }
], [{ id: "co", fromAtomId: "c", toAtomId: "o", order: "single" }]);

const linked = (mark: ElectronMarkObject, owner: Atom): ElectronMarkObject => ({
  ...mark, anchor: { kind: "atom", objectId: owner.objectId, atomId: owner.atomId }, atomAssociation: "explicit"
});

const freed = (mark: ElectronMarkObject, point: Point): ElectronMarkObject => ({
  ...mark, anchor: { kind: "point", point }, atomAssociation: "explicit"
});

const markIn = (page: DocumentPage, id: string): ElectronMarkObject => {
  const mark = page.objects.find(object => object.id === id);
  if (mark?.type !== "electron-mark") throw new Error(`no mark ${id}`);
  return mark;
};

const warning = (code: string, message: string, atom: Atom): ElectronMarkResolutionWarning => ({
  code, message, sourceObjectId: atom.objectId, atomIds: [atom.atomId]
});

const A_o: Atom = { objectId: "A", atomId: "o" };
const A_c: Atom = { objectId: "A", atomId: "c" };

/** The added mark the resolver draws, built as imported radical marks are. */
const drawnMark = (
  page: DocumentPage,
  id: string,
  owner: Atom,
  kind: { markKind: "charge"; charge: number } | { markKind: "radical-dot" }
): ElectronMarkObject => {
  const host = page.objects.find((object): object is MoleculeObject => object.type === "molecule" && object.id === owner.objectId)!;
  const point = kind.markKind === "charge"
    ? nativeChargePlacementPointForAtom(host, owner.atomId, page.objects, page.width, page.height)!
    : nativeRadicalPlacementPointForAtom(host, owner.atomId, page.objects, page.width, page.height)!;
  const size = nativeChargeMarkSizePx;
  return {
    id, type: "electron-mark", ...kind,
    x: Math.max(0, Math.min(point.x - size / 2, page.width - size)),
    y: Math.max(0, Math.min(point.y - size / 2, page.height - size)),
    width: size, height: size, rotation: 0, style: { source: "chemdraft-native-charge" },
    anchor: { kind: "atom", objectId: owner.objectId, atomId: owner.atomId },
    atomAssociation: "explicit"
  };
};

/** (a) A committed-format drawing: its literal lone pair is made explicit; nothing else changes. */
function agreeCase(angle: ElectronMarkAngle): ElectronMarkResolutionCase {
  const page = electronMarkDrawing(angle).pages[0]!;
  return {
    id: `agree-${angle}`, page,
    expected: {
      marks: [
        { markId: "m", outcome: "agree", owner: A_o, installed: "same" },
        { markId: "lp", outcome: "agree", owner: A_o, installed: linked(markIn(page, "lp"), A_o) },
        { markId: "free", outcome: "explicit-free", installed: "same" }
      ],
      warnings: []
    }
  };
}

/** (b) A + linked plainly to X, which stores no charge, 30 px from X and 10 px from Y storing +1. */
function reboundCase(): ElectronMarkResolutionCase {
  const X = molecule("X", [{ id: "x0", element: "C", x: 100, y: 100, formalCharge: 0 }]);
  const Y = molecule("Y", [{ id: "y0", element: "N", x: 140, y: 100, formalCharge: 1, markCharge: 1 }]);
  const plus = markAt("plus", { x: 130, y: 100 }, {
    markKind: "charge", charge: 1, anchor: { kind: "atom", objectId: "X", atomId: "x0" }
  });
  const y0 = { objectId: "Y", atomId: "y0" };
  return {
    id: "rebound", page: resolutionPageOf([X, Y, plus]),
    expected: { marks: [{ markId: "plus", outcome: "rebound", owner: y0, installed: linked(plus, y0) }], warnings: [] }
  };
}

/** (c)(i) A point-anchored + beside an O that stores no charge. */
function unattachedChargeCase(): ElectronMarkResolutionCase {
  const plus = markAt("plus", { x: 232, y: 200 }, { markKind: "charge", charge: 1, anchor: { kind: "point" } });
  const message = "ChemDraft document: the + charge next to O (atom \"o\" of molecule \"A\") was left unattached: " +
    "the saved charges do not count it. The molecule keeps its saved chemistry.";
  const lost = warning(UNATTACHED, message, A_o);
  return {
    id: "unattached-charge", page: resolutionPageOf([moleculeA(), plus]),
    expected: {
      marks: [{ markId: "plus", outcome: "unattached", nearest: A_o, warning: lost, installed: freed(plus, { x: 232, y: 200 }) }],
      warnings: [lost]
    }
  };
}

/** (c)(ii) An explicit radical dot linked to a C that stores no radicals. */
function unattachedRadicalCase(): ElectronMarkResolutionCase {
  const dot = markAt("dot", { x: 168, y: 200 }, {
    markKind: "radical-dot", anchor: { kind: "atom", objectId: "A", atomId: "c" }, atomAssociation: "explicit"
  });
  const message = "ChemDraft document: the radical dot next to C (atom \"c\" of molecule \"A\") was left unattached: " +
    "the saved charges do not count it. The molecule keeps its saved chemistry.";
  const lost = warning(UNATTACHED, message, A_c);
  return {
    id: "unattached-radical", page: resolutionPageOf([moleculeA(), dot]),
    expected: {
      marks: [{ markId: "dot", outcome: "unattached", nearest: A_c, warning: lost, installed: freed(dot, { x: 168, y: 200 }) }],
      warnings: [lost]
    }
  };
}

/** (c)(iii) Two − marks beside an O that stores one −1: the first is admitted, the second left unattached. */
function unattachedSecondChargeCase(): ElectronMarkResolutionCase {
  const m1 = markAt("m1", { x: 232, y: 200 }, { markKind: "charge", charge: -1, anchor: { kind: "point" } });
  const m2 = markAt("m2", { x: 220, y: 212 }, { markKind: "charge", charge: -1, anchor: { kind: "point" } });
  const message = "ChemDraft document: the − charge next to O (atom \"o\" of molecule \"A\") was left unattached: " +
    "the saved charges do not count it. The molecule keeps its saved chemistry.";
  const lost = warning(UNATTACHED, message, A_o);
  return {
    id: "unattached-second-charge", page: resolutionPageOf([moleculeA({ formalCharge: -1, markCharge: -1 }), m1, m2]),
    expected: {
      marks: [
        { markId: "m1", outcome: "agree", owner: A_o, installed: linked(m1, A_o) },
        { markId: "m2", outcome: "unattached", nearest: A_o, warning: lost, installed: freed(m2, { x: 220, y: 212 }) }
      ],
      warnings: [lost]
    }
  };
}

/** (d) Marks with no candidate atom: a far point-anchored + and an explicit + naming a missing atom. */
function noCandidateCase(): ElectronMarkResolutionCase {
  const far = markAt("far", { x: 600, y: 600 }, { markKind: "charge", charge: 1, anchor: { kind: "point" } });
  const missing = markAt("missing", { x: 600, y: 560 }, {
    markKind: "charge", charge: 1, anchor: { kind: "atom", objectId: "A", atomId: "zz" }, atomAssociation: "explicit"
  });
  return {
    id: "no-candidate", page: resolutionPageOf([moleculeA(), far, missing]),
    expected: {
      marks: [
        { markId: "far", outcome: "no-candidate", installed: freed(far, { x: 600, y: 600 }) },
        { markId: "missing", outcome: "no-candidate", installed: freed(missing, { x: 600, y: 560 }) }
      ],
      warnings: []
    }
  };
}

/** (e)(i) An O stores −1 that no mark shows: a − charge mark is drawn and reported. */
function addedChargeCase(): ElectronMarkResolutionCase {
  const page = resolutionPageOf([moleculeA({ formalCharge: -1, markCharge: -1 })]);
  const message = "ChemDraft document: a − charge was drawn on O (atom \"o\" of molecule \"A\"): " +
    "the saved chemistry gives it a charge of −1 that no mark showed. The molecule keeps its saved chemistry.";
  const added = warning(ADDED, message, A_o);
  return {
    id: "added-charge", page,
    expected: {
      marks: [{ markId: "A_o_charge", outcome: "added", owner: A_o, warning: added,
        installed: drawnMark(page, "A_o_charge", A_o, { markKind: "charge", charge: -1 }) }],
      warnings: [added]
    }
  };
}

/** (e)(ii) A C stores one unpaired electron that no mark shows: one radical dot is drawn and reported. */
function addedRadicalCase(): ElectronMarkResolutionCase {
  const page = resolutionPageOf([moleculeA({}, { markRadicals: 1 })]);
  const message = "ChemDraft document: a radical dot was drawn on C (atom \"c\" of molecule \"A\"): " +
    "the saved chemistry gives it an unpaired electron that no mark showed. The molecule keeps its saved chemistry.";
  const added = warning(ADDED, message, A_c);
  return {
    id: "added-radical", page,
    expected: {
      marks: [{ markId: "A_c_radical_1", outcome: "added", owner: A_c, warning: added,
        installed: drawnMark(page, "A_c_radical_1", A_c, { markKind: "radical-dot" }) }],
      warnings: [added]
    }
  };
}

/** (f) A mark of unknown kind and a charge beyond ±9 are left as stored, with no line. */
function unsupportedCase(): ElectronMarkResolutionCase {
  const unknown = markAt("unknown", { x: 232, y: 200 }, { markKind: "unknown", anchor: { kind: "point" } });
  const twelve = markAt("twelve", { x: 220, y: 212 }, { markKind: "charge", charge: 12, anchor: { kind: "point" } });
  return {
    id: "unsupported", page: resolutionPageOf([moleculeA(), unknown, twelve]),
    expected: {
      marks: [
        { markId: "unknown", outcome: "unsupported", unsupportedReason: "kind", installed: "same" },
        { markId: "twelve", outcome: "unsupported", unsupportedReason: "charge", installed: "same" }
      ],
      warnings: []
    }
  };
}

/** (g) A bond-anchored − beyond the radius of a turned molecule whose O stores −1: linked to O. */
function legacyBondCase(angle: ElectronMarkAngle): ElectronMarkResolutionCase {
  const page = legacyOwnerCases(angle).find(candidate => candidate.id === "bond-far-proven")!.page;
  return {
    id: `legacy-bond-far-proven-${angle}`, page,
    expected: { marks: [{ markId: "m", outcome: "agree", owner: A_o, installed: linked(markIn(page, "m"), A_o) }], warnings: [] }
  };
}

/** (h) Only the listed mark is resolved and nothing is drawn, though O stores a −1 no mark shows. */
function listedOnlyCase(): ElectronMarkResolutionCase {
  const q = markAt("q", { x: 600, y: 600 }, { markKind: "charge", charge: 1, anchor: { kind: "bond", objectId: "A", bondId: "co" } });
  const message = "ChemDraft document: the + charge next to C (atom \"c\" of molecule \"A\") was left unattached: " +
    "the saved charges do not count it. The molecule keeps its saved chemistry.";
  const lost = warning(UNATTACHED, message, A_c);
  return {
    id: "listed-only", page: resolutionPageOf([moleculeA({ formalCharge: -1, markCharge: -1 }), q]),
    options: { drawMissing: false, markIds: new Set(["q"]) },
    expected: {
      marks: [{ markId: "q", outcome: "unattached", nearest: A_c, warning: lost, installed: freed(q, { x: 600, y: 600 }) }],
      warnings: [lost]
    }
  };
}

/**
 * A − beside O, anchored to molecule B, which is not an editable graph (it has no atoms): the mark
 * is left as stored, but the commit rule credits it to O (nearest in radius), so it shows O's
 * stored −1 and no second − is drawn.
 */
function unsupportedCreditedCase(): ElectronMarkResolutionCase {
  const B: MoleculeObject = {
    id: "B", type: "molecule", x: 400, y: 400, width: 0, height: 0, rotation: 0, style: {},
    atoms: [], bonds: [], structureFormat: "unknown", structure: "", superatoms: [], rGroups: []
  };
  const minus = markAt("minus", { x: 232, y: 200 }, { markKind: "charge", charge: -1, anchor: { kind: "object", objectId: "B" } });
  return {
    id: "unsupported-credited", page: resolutionPageOf([moleculeA({ formalCharge: -1, markCharge: -1 }), B, minus]),
    expected: {
      marks: [{ markId: "minus", outcome: "unsupported", unsupportedReason: "molecule", installed: "same" }],
      warnings: []
    }
  };
}

/** O stores −1; an explicit + then a plain −, both linked to O: the + does not fit and is skipped, the − agrees. */
function skipAndContinueCase(): ElectronMarkResolutionCase {
  const plus = markAt("plus", { x: 232, y: 200 }, {
    markKind: "charge", charge: 1, anchor: { kind: "atom", objectId: "A", atomId: "o" }, atomAssociation: "explicit"
  });
  const minus = markAt("minus", { x: 220, y: 212 }, {
    markKind: "charge", charge: -1, anchor: { kind: "atom", objectId: "A", atomId: "o" }
  });
  const message = "ChemDraft document: the + charge next to O (atom \"o\" of molecule \"A\") was left unattached: " +
    "the saved charges do not count it. The molecule keeps its saved chemistry.";
  const lost = warning(UNATTACHED, message, A_o);
  return {
    id: "skip-and-continue", page: resolutionPageOf([moleculeA({ formalCharge: -1, markCharge: -1 }), plus, minus]),
    expected: {
      marks: [
        { markId: "plus", outcome: "unattached", nearest: A_o, warning: lost, installed: freed(plus, { x: 232, y: 200 }) },
        { markId: "minus", outcome: "agree", owner: A_o, installed: linked(minus, A_o) }
      ],
      warnings: [lost]
    }
  };
}

/** O stores −1; an explicit −2 and a plain −1 linked to O: the −1 agrees, the −2 is unattached, nothing is drawn. */
function admissionOrderCase(): ElectronMarkResolutionCase {
  const two = markAt("two", { x: 232, y: 200 }, {
    markKind: "charge", charge: -2, anchor: { kind: "atom", objectId: "A", atomId: "o" }, atomAssociation: "explicit"
  });
  const one = markAt("one", { x: 220, y: 212 }, {
    markKind: "charge", charge: -1, anchor: { kind: "atom", objectId: "A", atomId: "o" }
  });
  const message = "ChemDraft document: the −2 charge next to O (atom \"o\" of molecule \"A\") was left unattached: " +
    "the saved charges do not count it. The molecule keeps its saved chemistry.";
  const lost = warning(UNATTACHED, message, A_o);
  return {
    id: "admission-order", page: resolutionPageOf([moleculeA({ formalCharge: -1, markCharge: -1 }), two, one]),
    expected: {
      marks: [
        { markId: "two", outcome: "unattached", nearest: A_o, warning: lost, installed: freed(two, { x: 232, y: 200 }) },
        { markId: "one", outcome: "agree", owner: A_o, installed: linked(one, A_o) }
      ],
      warnings: [lost]
    }
  };
}

/**
 * Only a lone pair on C is listed and drawing is on. O stores −2 and an unlisted − already shows
 * −1 of it: the remaining −1 has the stored sign and is no larger, so it is drawn and reported.
 */
function listedDrawsRemainderCase(): ElectronMarkResolutionCase {
  const fixed = markAt("fixed", { x: 232, y: 200 }, {
    markKind: "charge", charge: -1, anchor: { kind: "atom", objectId: "A", atomId: "o" }, atomAssociation: "explicit"
  });
  const lp = markAt("lp", { x: 168, y: 200 }, { markKind: "lone-pair", anchor: { kind: "atom", objectId: "A", atomId: "c" } });
  const page = resolutionPageOf([moleculeA({ formalCharge: -2, markCharge: -2 }), fixed, lp]);
  const message = "ChemDraft document: a − charge was drawn on O (atom \"o\" of molecule \"A\"): " +
    "the saved chemistry gives it a charge of −1 that no mark showed. The molecule keeps its saved chemistry.";
  const added = warning(ADDED, message, A_o);
  return {
    id: "listed-draws-remainder", page,
    options: { markIds: new Set(["lp"]) },
    expected: {
      marks: [
        { markId: "lp", outcome: "agree", owner: A_c, installed: linked(lp, A_c) },
        { markId: "A_o_charge", outcome: "added", owner: A_o, warning: added,
          installed: drawnMark(page, "A_o_charge", A_o, { markKind: "charge", charge: -1 }) }
      ],
      warnings: [added]
    }
  };
}

/**
 * A C storing two unpaired electrons, one shown by a dot, on a 40 × 40 page the dot fills: the
 * placement finds no free slot, so the drawn dot sits on the atom's drawn position (20, 20), with
 * its explicit link to the atom.
 */
function placementFallbackCase(): ElectronMarkResolutionCase {
  const R = molecule("R", [{ id: "r", element: "C", x: 20, y: 20, formalCharge: 0, markRadicals: 2 }]);
  const dot = markAt("dot", { x: 20, y: 20 }, {
    markKind: "radical-dot", anchor: { kind: "atom", objectId: "R", atomId: "r" }, atomAssociation: "explicit"
  });
  const page = resolutionPageOf([R, dot]);
  page.width = 40;
  page.height = 40;
  const r = { objectId: "R", atomId: "r" };
  const message = "ChemDraft document: a radical dot was drawn on C (atom \"r\" of molecule \"R\"): " +
    "the saved chemistry gives it an unpaired electron that no mark showed. The molecule keeps its saved chemistry.";
  const added = warning(ADDED, message, r);
  return {
    id: "placement-fallback", page,
    expected: {
      marks: [
        { markId: "dot", outcome: "agree", owner: r, installed: "same" },
        { markId: "R_r_radical_1", outcome: "added", owner: r, warning: added, installed: {
          id: "R_r_radical_1", type: "electron-mark", markKind: "radical-dot",
          x: 11, y: 11, width: 18, height: 18, rotation: 0, style: { source: "chemdraft-native-charge" },
          anchor: { kind: "atom", objectId: "R", atomId: "r" }, atomAssociation: "explicit"
        } }
      ],
      warnings: [added]
    }
  };
}

/** Every outcome case, the angle-based ones at 0°, 37°, 90° and 180°. Built fresh on each call. */
export function electronMarkResolutionCases(): ElectronMarkResolutionCase[] {
  return [
    ...electronMarkResolutionAngles.map(agreeCase),
    reboundCase(),
    unattachedChargeCase(),
    unattachedRadicalCase(),
    unattachedSecondChargeCase(),
    noCandidateCase(),
    addedChargeCase(),
    addedRadicalCase(),
    unsupportedCase(),
    ...electronMarkResolutionAngles.map(legacyBondCase),
    listedOnlyCase(),
    unsupportedCreditedCase(),
    skipAndContinueCase(),
    admissionOrderCase(),
    listedDrawsRemainderCase(),
    placementFallbackCase()
  ];
}

const UNDRAWN_MESSAGE = "ChemDraft document: the saved charge on O (atom \"o\" of molecule \"A\") does not match its marks: " +
  "no mark was drawn. The molecule keeps its saved chemistry.";

/**
 * Only a lone pair on C is listed and drawing is on. O stores +1 but an unlisted +2 already sits
 * on it: what is left (−1) has the opposite sign, so nothing is drawn for O and that is reported.
 */
function listedOppositeSignCase(): ElectronMarkResolutionCase {
  const fixed = markAt("fixed", { x: 232, y: 200 }, {
    markKind: "charge", charge: 2, anchor: { kind: "atom", objectId: "A", atomId: "o" }, atomAssociation: "explicit"
  });
  const lp = markAt("lp", { x: 168, y: 200 }, { markKind: "lone-pair", anchor: { kind: "atom", objectId: "A", atomId: "c" } });
  return {
    id: "listed-opposite-sign", page: resolutionPageOf([moleculeA({ formalCharge: 1, markCharge: 1 }), fixed, lp]),
    options: { markIds: new Set(["lp"]) },
    expected: {
      marks: [{ markId: "lp", outcome: "agree", owner: A_c, installed: linked(lp, A_c) }],
      warnings: [warning(UNATTACHED, UNDRAWN_MESSAGE, A_o)]
    }
  };
}

/** O stores a mark charge of −12 that no mark shows: beyond ±9 nothing is drawn, and that is reported. */
function undrawableChargeCase(): ElectronMarkResolutionCase {
  return {
    id: "undrawable-charge", page: resolutionPageOf([moleculeA({ formalCharge: -12, markCharge: -12 })]),
    expected: { marks: [], warnings: [warning(UNATTACHED, UNDRAWN_MESSAGE, A_o)] }
  };
}

/**
 * Cases whose report names a stored charge no mark can show. The stored chemistry is kept, so
 * resolving the result again reports the same lines.
 */
export function electronMarkResolutionUndrawnCases(): ElectronMarkResolutionCase[] {
  return [listedOppositeSignCase(), undrawableChargeCase()];
}

const O_RADICAL_ADDED_MESSAGE = "ChemDraft document: a radical dot was drawn on O (atom \"o\" of molecule \"A\"): " +
  "the saved chemistry gives it an unpaired electron that no mark showed. The molecule keeps its saved chemistry.";

/**
 * As `listed-opposite-sign`, and O also stores one unpaired electron no mark shows: the charge left
 * has the opposite sign and is not drawn, but the radical dot is drawn and reported.
 */
function listedOppositeSignRadicalCase(): ElectronMarkResolutionCase {
  const fixed = markAt("fixed", { x: 232, y: 200 }, {
    markKind: "charge", charge: 2, anchor: { kind: "atom", objectId: "A", atomId: "o" }, atomAssociation: "explicit"
  });
  const lp = markAt("lp", { x: 168, y: 200 }, { markKind: "lone-pair", anchor: { kind: "atom", objectId: "A", atomId: "c" } });
  const page = resolutionPageOf([moleculeA({ formalCharge: 1, markCharge: 1, markRadicals: 1 }), fixed, lp]);
  const added = warning(ADDED, O_RADICAL_ADDED_MESSAGE, A_o);
  return {
    id: "listed-opposite-sign-radical", page,
    options: { markIds: new Set(["lp"]) },
    expected: {
      marks: [
        { markId: "lp", outcome: "agree", owner: A_c, installed: linked(lp, A_c) },
        { markId: "A_o_radical_1", outcome: "added", owner: A_o, warning: added,
          installed: drawnMark(page, "A_o_radical_1", A_o, { markKind: "radical-dot" }) }
      ],
      warnings: [added, warning(UNATTACHED, UNDRAWN_MESSAGE, A_o)]
    }
  };
}

/** O stores a mark charge of −12 and one unpaired electron: the charge is not drawn, the radical dot is. */
function undrawableChargeRadicalCase(): ElectronMarkResolutionCase {
  const page = resolutionPageOf([moleculeA({ formalCharge: -12, markCharge: -12, markRadicals: 1 })]);
  const added = warning(ADDED, O_RADICAL_ADDED_MESSAGE, A_o);
  return {
    id: "undrawable-charge-radical", page,
    expected: {
      marks: [{ markId: "A_o_radical_1", outcome: "added", owner: A_o, warning: added,
        installed: drawnMark(page, "A_o_radical_1", A_o, { markKind: "radical-dot" }) }],
      warnings: [added, warning(UNATTACHED, UNDRAWN_MESSAGE, A_o)]
    }
  };
}

/**
 * Cases where an atom's stored charge cannot be drawn and it also stores a radical no mark shows:
 * the radical dot is drawn and reported all the same. Resolving the result again reports only the
 * charge line, since the drawn dot now shows the radical.
 */
export function electronMarkResolutionUndrawnChargeRadicalCases(): ElectronMarkResolutionCase[] {
  return [listedOppositeSignRadicalCase(), undrawableChargeRadicalCase()];
}

/** (i) A page with no marks and no stored mark fields. */
export function quietResolutionDocument(): ChemDraftDocument {
  return resolutionDocumentOf([moleculeA()]);
}
