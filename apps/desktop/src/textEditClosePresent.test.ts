// text-close-attaches-charge: the document an open text box's close (and each checkpoint of its edit, the guarded
// plugin-write checkpoint included) records is the present its steps installed, with commit normalization of the whole
// drawing kept only where it changes the edited box alone. The real commit normalization attaches a loose + sign lying
// beside an atom, which a formatting step kept loose: the close must never record that.
import { describe, expect, it } from "vitest";
import {
  applyPatches, parseDocument, type ChemDraftDocument, type ElectronMarkObject, type MoleculeObject, type TextObject
} from "@chemdraft/chem-core";
import { phase4Timestamp } from "@chemdraft/document-workflow-core";
import {
  applyChargeToolAtPoint, createPhase4Document, insertNativeTemplateMolecule, insertNativeTextObject, normalizeCommittedDocument
} from "./documentWorkflow";
import { textEditClosePresent } from "./textEditStyleHistory";

function ring(document: ChemDraftDocument): MoleculeObject {
  const object = document.pages[0].objects.find(candidate => candidate.type === "molecule");
  if (object?.type !== "molecule") throw new Error("Expected the molecule.");
  return object;
}

function box(document: ChemDraftDocument): TextObject {
  const object = document.pages[0].objects.find(candidate => candidate.type === "text");
  if (object?.type !== "text") throw new Error("Expected the text box.");
  return object;
}

/** Benzene with a + sign 22 px above its top carbon tied to no atom, and a text box, as an opened file keeps them. */
function looseSignDrawing(): ChemDraftDocument {
  const withRing = insertNativeTemplateMolecule(createPhase4Document("Loose sign"), { x: 300, y: 300 }, "benzene");
  const top = ring(withRing).atoms.reduce((highest, atom) => atom.y < highest.y ? atom : highest);
  const placed = applyChargeToolAtPoint(withRing, 1, { x: 700, y: 80 });
  const plus = placed.pages[0].objects.find(object => object.type === "electron-mark")!;
  const center = { x: top.x, y: top.y - 22 };
  const signed = applyPatches(placed, [{ op: "updateObject", objectId: plus.id, changes: {
    x: center.x - plus.width / 2, y: center.y - plus.height / 2, anchor: { kind: "point", point: center }, atomAssociation: undefined
  } }], { now: phase4Timestamp });
  return normalizeCommittedDocument(insertNativeTextObject(signed, { x: 480, y: 460 }, "Note"), { preserveElectronMarks: true });
}

/** The box at a new font size, installed as a formatting step installs it (stored marks kept). */
function sized(document: ChemDraftDocument): ChemDraftDocument {
  const text = box(document);
  return normalizeCommittedDocument(applyPatches(document, [{ op: "updateObject", objectId: text.id,
    changes: { style: { ...text.style, fontSizePx: 32 } } }], { now: phase4Timestamp }), { preserveElectronMarks: true });
}

describe("textEditClosePresent", () => {
  it("records the installed drawing when normalizing it again would attach a loose charge sign", () => {
    const installed = sized(looseSignDrawing());
    expect(ring(installed).atoms.every(atom => atom.formalCharge === 0)).toBe(true);
    const normalized = normalizeCommittedDocument(installed);
    // The fixture is the hazard: the whole-drawing normalization the close used to record charges the ring.
    expect(ring(normalized).atoms.some(atom => atom.formalCharge === 1)).toBe(true);

    const recorded = textEditClosePresent(installed, normalized, box(installed).id);
    expect(recorded).toBe(installed);
    expect(ring(recorded).atoms.every(atom => atom.formalCharge === 0)).toBe(true);
  });

  it("keeps a normalization that changes the edited box alone", () => {
    const installed = sized(looseSignDrawing());
    const text = box(installed);
    const normalized = applyPatches(installed, [{ op: "updateObject", objectId: text.id, changes: { x: text.x + 1 } }],
      { now: phase4Timestamp });
    expect(textEditClosePresent(installed, normalized, text.id)).toBe(normalized);
    expect(textEditClosePresent(installed, installed, text.id)).toBe(installed);
  });

  it("records the installed drawing when normalization changes another text box, even with the edited one", () => {
    const first = sized(looseSignDrawing());
    const installed = insertNativeTextObject(first, { x: 100, y: 600 }, "Other");
    const edited = box(installed);
    const other = installed.pages[0].objects.find(object => object.type === "text" && object.id !== edited.id)!;
    const normalized = applyPatches(installed, [
      { op: "updateObject", objectId: edited.id, changes: { x: edited.x + 1 } },
      { op: "updateObject", objectId: other.id, changes: { x: other.x + 1 } }
    ], { now: phase4Timestamp });
    expect(textEditClosePresent(installed, normalized, edited.id)).toBe(installed);
  });
});

// text-close-exempts-by-id (review): object ids are unique per page only. The close exempted the edited box by id, so a
// page-two molecule sharing the page-one box's id was exempt too: normalization charging one of its atoms from a legacy
// bond-anchored + sign (the sign itself unchanged) was recorded under "Edit Text". Only the edited text object, at its
// resolved page and position, and still text, is exempt.
const SHARED_ID = "shared";

/** Page 1: a text box with id `shared`. Page 2: a C-C molecule with the same id, and a legacy bond-anchored + sign 18 px
 *  above its neutral atom c1 (as an opened file stores it, the atom not yet charged). */
function twoPageDrawing(): ChemDraftDocument {
  const base = createPhase4Document("Two pages");
  const page = base.pages[0]!;
  const note = box(insertNativeTextObject(base, { x: 480, y: 460 }, "Note"));
  const molecule: MoleculeObject = {
    id: SHARED_ID, type: "molecule", x: 290, y: 290, width: 60, height: 20, rotation: 0, style: {},
    structureFormat: "smiles", structure: "", superatoms: [], rGroups: [],
    atoms: [
      { id: "c1", element: "C", x: 300, y: 300, formalCharge: 0 },
      { id: "c2", element: "C", x: 340, y: 300, formalCharge: 0 }
    ],
    bonds: [{ id: "b1", fromAtomId: "c1", toAtomId: "c2", order: "single" }]
  };
  const tool = applyChargeToolAtPoint(base, 1, { x: 700, y: 80 }).pages[0].objects
    .find((object): object is ElectronMarkObject => object.type === "electron-mark")!;
  const center = { x: 300, y: 282 };
  const plus: ElectronMarkObject = {
    ...tool, x: center.x - tool.width / 2, y: center.y - tool.height / 2,
    anchor: { kind: "bond", objectId: SHARED_ID, bondId: "b1" }, atomAssociation: undefined
  };
  const drawing = parseDocument({
    ...base,
    pages: [{ ...page, objects: [{ ...note, id: SHARED_ID }] }, { ...page, id: "page_002", objects: [molecule, plus] }],
    selection: { pageId: page.id, objectIds: [] }
  });
  return normalizeCommittedDocument(drawing, { preserveElectronMarks: true });
}

function pageTwo(document: ChemDraftDocument) {
  const objects = document.pages[1]!.objects;
  const molecule = objects.find((object): object is MoleculeObject => object.type === "molecule")!;
  const mark = objects.find((object): object is ElectronMarkObject => object.type === "electron-mark")!;
  return { molecule, mark };
}

describe("textEditClosePresent exempts the edited text object at its own page and position", () => {
  it("never records page two's atom charged by normalization when its molecule shares the page-one box's id", () => {
    const opened = twoPageDrawing();
    expect(box(opened).id).toBe(SHARED_ID);
    expect(pageTwo(opened).molecule.atoms.map(atom => atom.formalCharge)).toEqual([0, 0]);
    // A font size on the page-one box, installed as a formatting step installs it (stored marks kept).
    const installed = sized(opened);
    expect(box(installed).style.fontSizePx).toBe(32);
    expect(pageTwo(installed).molecule).toEqual(pageTwo(opened).molecule);

    const normalized = normalizeCommittedDocument(installed);
    // The hazard: the whole-drawing normalization charges page two's atom from the legacy sign, and changes nothing
    // else there (the sign keeps its stored bond anchor), so an id-only exemption let it through.
    expect(pageTwo(normalized).molecule.atoms.some(atom => atom.formalCharge === 1)).toBe(true);
    expect(pageTwo(normalized).mark).toEqual(pageTwo(installed).mark);

    const recorded = textEditClosePresent(installed, normalized, SHARED_ID);
    expect(recorded).toBe(installed);
    expect(pageTwo(recorded).molecule.atoms.map(atom => atom.formalCharge)).toEqual([0, 0]);
    expect(pageTwo(recorded).mark).toEqual(pageTwo(opened).mark);
  });

  it("still keeps a normalization of the page-one box alone", () => {
    const installed = sized(twoPageDrawing());
    const text = box(installed);
    const normalized = applyPatches(installed, [{ op: "updateObject", objectId: SHARED_ID, changes: { x: text.x + 1 } }],
      { now: phase4Timestamp });
    expect(box(normalized).x).toBe(text.x + 1);
    expect(textEditClosePresent(installed, normalized, SHARED_ID)).toBe(normalized);
  });

  it("exempts nothing when the object the id resolves to is not text, or is no longer text", () => {
    const drawing = sized(twoPageDrawing());
    // Page one emptied: `shared` now resolves to page two's molecule, which is no text box.
    const moleculeFirst = { ...drawing, pages: [{ ...drawing.pages[0]!, objects: [] }, drawing.pages[1]!] };
    const charged = normalizeCommittedDocument(moleculeFirst);
    expect(pageTwo(charged).molecule.atoms.some(atom => atom.formalCharge === 1)).toBe(true);
    expect(textEditClosePresent(moleculeFirst, charged, SHARED_ID)).toBe(moleculeFirst);

    // The box's place holds a different object once normalized: nothing there is exempt.
    const text = box(drawing);
    const replaced = { ...drawing, pages: [{ ...drawing.pages[0]!, objects: [{ ...pageTwo(drawing).molecule, x: text.x }] },
      drawing.pages[1]!] };
    expect(textEditClosePresent(drawing, replaced, SHARED_ID)).toBe(drawing);
  });
});
