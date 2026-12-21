// text-close-attaches-charge: the document an open text box's close (and each checkpoint of its edit, the guarded
// plugin-write checkpoint included) records is the present its steps installed, with commit normalization of the whole
// drawing kept only where it changes the edited box alone. The real commit normalization attaches a loose + sign lying
// beside an atom, which a formatting step kept loose: the close must never record that.
import { describe, expect, it } from "vitest";
import { applyPatches, type ChemDraftDocument, type MoleculeObject, type TextObject } from "@chemdraft/chem-core";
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
