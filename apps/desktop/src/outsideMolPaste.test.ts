import { describe, expect, it, vi } from "vitest";
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { inspectClipboardPayload, type ClipboardDetectedPayload } from "@chemdraft/clipboard-adapter";
import { applyClipboardPastePayload, createPhase4Document, getSelectedMolecule, getSelectedTextObject } from "./documentWorkflow";
import { pasteOutsideMolText, type OutsideMolPasteKit } from "./outsideMolPaste";

const point = { x: 300, y: 250 };
const chlorine = [
  "chlorine",
  "  ChemDraft         2D",
  "",
  "  1  0  0  0  0  0  0  0  0  0999 V2000",
  "    0.0000    0.0000    0.0000 Cl  0  0  0  0  0  0  0  0  0  0  0  0",
  "M  END"
];
const molText = chlorine.join("\n");
const rxnText = ["$RXN", "example", "  ChemDraft", "", "  1  1", "$MOL", ...chlorine, "$MOL", ...chlorine].join("\n");
const refusal = "MOL paste refused: the strict MOL reader cannot read MOL paste yet.";

function payloadOf(text: string): ClipboardDetectedPayload {
  return inspectClipboardPayload({ types: ["text/plain"], textItems: [{ type: "text/plain", text }] });
}

function outsidePayloadOf(text: string, kind: "molfile" | "rxnfile") {
  const payload = payloadOf(text);
  if (payload.kind !== kind) throw new Error(`expected a ${kind} payload, got ${payload.kind}`);
  return payload as Extract<ClipboardDetectedPayload, { kind: "molfile" | "rxnfile" }>;
}

function throwingKit(): OutsideMolPasteKit {
  const refuse = () => {
    throw new Error("the kit must not be called while the strict reader refuses");
  };
  return {
    createNativeMolfileMolecule: vi.fn(refuse),
    createVerified3dMolPaste: vi.fn(refuse),
    insertCreatedMolfileMolecule: vi.fn(refuse),
    getSelectedMolecule: vi.fn(refuse),
    molfileRadicalAndValenceStatus: vi.fn(refuse)
  };
}

function expectKitUnused(kit: OutsideMolPasteKit) {
  for (const member of Object.values(kit)) expect(member).not.toHaveBeenCalled();
}

function pastedChemistry(document: ChemDraftDocument) {
  const molecule = getSelectedMolecule(document);
  return {
    atoms: molecule?.atoms.map(atom => ({
      element: atom.element,
      formalCharge: atom.formalCharge,
      isotope: atom.isotope,
      radical: atom.markRadicals
    })),
    bondCount: molecule?.bonds.length
  };
}

describe("the strict paste seam", () => {
  // Cases a to c pin a temporary refusal: the flat MOL paste package rewrites case a and the MOL half of case c, the RXN paste package case b and the RXN half of c.
  it("a. refuses a MOL payload without calling the kit", () => {
    const document = createPhase4Document();
    const molPayload = outsidePayloadOf(molText, "molfile");
    const kit = throwingKit();
    const result = pasteOutsideMolText(document, molPayload, point, kit);
    expect(result.document).toBe(document);
    expect(result.kind).toBe("molfile");
    expect(result.status).toBe(refusal);
    expect(result.selectedObjectId).toBeUndefined();
    expect(result.warnings).toEqual([...molPayload.warnings, { code: "clipboard.outside_reader_incomplete", message: refusal }]);
    expectKitUnused(kit);
  });

  it("b. refuses an RXN payload without calling the kit, after the payload's own warning", () => {
    const document = createPhase4Document();
    const rxnPayload = outsidePayloadOf(rxnText, "rxnfile");
    const kit = throwingKit();
    const result = pasteOutsideMolText(document, rxnPayload, point, kit);
    expect(result.document).toBe(document);
    expect(result.kind).toBe("rxnfile");
    expect(result.status).toBe(refusal);
    expect(result.selectedObjectId).toBeUndefined();
    expect(result.warnings[0]?.code).toBe("clipboard.rxn_not_implemented");
    expect(result.warnings).toEqual([...rxnPayload.warnings, { code: "clipboard.outside_reader_incomplete", message: refusal }]);
    expectKitUnused(kit);
  });

  it("c. the strict paste entry returns those refusals and keeps the document", () => {
    const document = createPhase4Document();
    const molPayload = outsidePayloadOf(molText, "molfile");
    const rxnPayload = outsidePayloadOf(rxnText, "rxnfile");
    const mol = applyClipboardPastePayload(document, molPayload, point, {}, "strict");
    expect(mol).toEqual({
      document, kind: "molfile", status: refusal,
      warnings: [...molPayload.warnings, { code: "clipboard.outside_reader_incomplete", message: refusal }]
    });
    expect(mol.document).toBe(document);
    const rxn = applyClipboardPastePayload(document, rxnPayload, point, {}, "strict");
    expect(rxn).toEqual({
      document, kind: "rxnfile", status: refusal,
      warnings: [...rxnPayload.warnings, { code: "clipboard.outside_reader_incomplete", message: refusal }]
    });
    expect(rxn.document).toBe(document);
  });

  it("d. the default and \"release\" paste a MOL as before", () => {
    const document = createPhase4Document();
    const molPayload = outsidePayloadOf(molText, "molfile");
    const byDefault = applyClipboardPastePayload(document, molPayload, point);
    const release = applyClipboardPastePayload(document, molPayload, point, {}, "release");
    for (const result of [byDefault, release]) {
      expect(result.status).toBe("Pasted editable MOL V2000 structure");
      expect(result.selectedObjectId).toBe(getSelectedMolecule(result.document)?.id);
      expect(result.selectedObjectId).toBeDefined();
      expect(result.document.selection.objectIds).toEqual([getSelectedMolecule(result.document)?.id]);
      expect(pastedChemistry(result.document)).toEqual({
        atoms: [{ element: "Cl", formalCharge: 0, isotope: undefined, radical: undefined }],
        bondCount: 0
      });
    }
    expect(pastedChemistry(release.document)).toEqual(pastedChemistry(byDefault.document));
  });

  it("e. plain text pastes the same under \"strict\" as under the default", () => {
    const document = createPhase4Document();
    const fixtureText = "reaction conditions: rt, 1 h";
    const textPayload = payloadOf(fixtureText);
    expect(textPayload.kind).toBe("plain-text");
    for (const result of [
      applyClipboardPastePayload(document, textPayload, point),
      applyClipboardPastePayload(document, textPayload, point, {}, "strict")
    ]) {
      expect(result.status).toBe("Pasted editable text");
      const selected = getSelectedTextObject(result.document);
      expect(selected?.text).toBe(fixtureText);
      expect(result.document.selection.objectIds).toEqual([selected?.id]);
      expect(result.selectedObjectId).toBe(selected?.id);
      expect(result.editTextObjectId).toBe(selected?.id);
    }
  });
});
