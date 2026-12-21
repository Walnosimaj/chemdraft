// @vitest-environment jsdom
// label-editor-reopens-blank (owner design decision 2026-12-18: "the label editor reopens showing the current label,
// selected"). An atom labelled OH with the Text tool used to reopen its label editor with an empty field, on purpose,
// on every platform. It now opens showing the atom's label with all of it selected, so typing replaces it, Enter with
// nothing typed keeps it, and Escape keeps it. A plain carbon with no label still opens empty, and the editor is sized
// to the text it shows (atomLabelEditorWidth). Events go through the mounted main window (sessionDrivers).
import { act } from "react";
import { describe, expect, it } from "vitest";
import { nativeDrawingStyleFromObjectStyle, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { atomLabelEditorWidth } from "./atomLabelEditorWidth";
import { applyNativeAtomElementTarget, createPhase4Document, insertNativeSingleBondMolecule, selectDocumentObjects } from "./documentWorkflow";
import { mountSessionHost, SESSION_PLATFORMS, type SessionHost } from "./testSupport/sessionDrivers";

const MOUSE = 1;

/** One C-C bond: each carbon is terminal, so OH and N are both ordinary labels on it. */
function bondDocument(): ChemDraftDocument {
  const withBond = insertNativeSingleBondMolecule(createPhase4Document("Reopen label"), { x: 300, y: 300 });
  return selectDocumentObjects(withBond, withBond.pages[0].id, []);
}

function molecule(host: SessionHost): MoleculeObject {
  const object = host.document().pages[0].objects.find(candidate => candidate.type === "molecule");
  if (object?.type !== "molecule") throw new Error("Expected the molecule.");
  return object;
}

function atom(host: SessionHost, atomId: string) {
  const found = molecule(host).atoms.find(candidate => candidate.id === atomId);
  if (!found) throw new Error(`Expected atom ${atomId}.`);
  return found;
}

function editor(host: SessionHost): HTMLInputElement | null {
  return host.container.querySelector<HTMLInputElement>('[data-atom-label-editor="true"]');
}

/** Opens the label editor on `atomId` with a real press of `tool` (the Text tool, or the Atom Label tool). */
async function openEditor(host: SessionHost, atomId: string, tool = "tool.text"): Promise<HTMLInputElement> {
  await host.command(tool);
  const target = atom(host, atomId);
  host.separatePresses();
  await host.pointer(host.objectElement(molecule(host).id), "pointerdown", { x: target.x, y: target.y }, MOUSE);
  await host.pointerToOwner("pointerup", { x: target.x, y: target.y }, MOUSE);
  const input = editor(host);
  expect(input, "the label editor opens").not.toBeNull();
  expect(input!.getAttribute("data-atom-id")).toBe(atomId);
  expect(window.document.activeElement).toBe(input);
  return input!;
}

/** Types into the label editor one character at a time, as a keyboard does over a selection: "O", then "OH". */
async function typeLabel(host: SessionHost, value: string) {
  for (let length = 1; length <= value.length; length += 1) {
    const input = editor(host)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value.slice(0, length));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
}

/** Labels `atomId` OH with the Text tool from its empty editor, and returns the document that commit left. */
async function labelOH(host: SessionHost, atomId: string): Promise<ChemDraftDocument> {
  const input = await openEditor(host, atomId);
  expect(input.value).toBe("");
  await typeLabel(host, "OH");
  await host.key("Enter");
  expect(editor(host)).toBeNull();
  expect(atom(host, atomId)).toMatchObject({ element: "OH", labelLiteral: true });
  await host.historyStacks({ past: 1, future: 0 });
  return host.document();
}

/** The editor shows exactly `text`, all of it selected, at the width the shared width code gives that text. */
function expectShowsSelected(host: SessionHost, input: HTMLInputElement, text: string) {
  expect(input.value).toBe(text);
  expect([input.selectionStart, input.selectionEnd]).toEqual([0, text.length]);
  expect(input.hasAttribute("data-atom-label-draft-empty")).toBe(false);
  const style = nativeDrawingStyleFromObjectStyle(molecule(host).style);
  expect(input.style.width).toBe(atomLabelEditorWidth(text, style));
  expect(input.style.width).not.toBe(atomLabelEditorWidth("", style));
}

describe.each(SESSION_PLATFORMS)("the label editor reopens showing the current label, selected (%s)", platform => {
  const mount = () => mountSessionHost({ document: bondDocument(), platform, tool: "tool.select" });

  it("reopening a typed OH shows OH selected; Escape keeps OH and records nothing", async () => {
    const host = await mount();
    try {
      const atomId = molecule(host).atoms[0]!.id;
      const labelled = await labelOH(host, atomId);
      const input = await openEditor(host, atomId);
      expectShowsSelected(host, input, "OH");
      await host.key("Escape");
      expect(editor(host)).toBeNull();
      expect(atom(host, atomId)).toEqual(labelled.pages[0].objects
        .find((object): object is MoleculeObject => object.type === "molecule")!.atoms.find(item => item.id === atomId));
      expect(host.document().pages).toEqual(labelled.pages);
      await host.historyStacks({ past: 1, future: 0 });
    } finally { await host.dispose(); }
  });

  it("Enter with nothing typed keeps OH exactly, with no new Undo entry", async () => {
    const host = await mount();
    try {
      const atomId = molecule(host).atoms[0]!.id;
      const labelled = await labelOH(host, atomId);
      const input = await openEditor(host, atomId);
      expectShowsSelected(host, input, "OH");
      await host.key("Enter");
      expect(editor(host)).toBeNull();
      expect(host.document().pages).toEqual(labelled.pages);
      await host.historyStacks({ past: 1, future: 0 });
    } finally { await host.dispose(); }
  });

  it("typing replaces the shown label: N over the selected OH labels the atom N, one Undo puts OH back", async () => {
    const host = await mount();
    try {
      const atomId = molecule(host).atoms[0]!.id;
      const labelled = await labelOH(host, atomId);
      const input = await openEditor(host, atomId);
      expectShowsSelected(host, input, "OH");
      // A key typed over a full selection leaves the input holding only that key.
      await typeLabel(host, "N");
      expect(editor(host)?.value).toBe("N");
      await host.key("Enter");
      expect(atom(host, atomId)).toMatchObject({ element: "N", labelLiteral: true });
      await host.historyStacks({ past: 2, future: 0 });
      await host.commandKey("z");
      expect(host.document().pages).toEqual(labelled.pages);
    } finally { await host.dispose(); }
  });

  it("the Atom Label tool reopens OH the same way", async () => {
    const host = await mount();
    try {
      const atomId = molecule(host).atoms[0]!.id;
      const labelled = await labelOH(host, atomId);
      const input = await openEditor(host, atomId, "tool.atom");
      expectShowsSelected(host, input, "OH");
      await host.key("Escape");
      expect(host.document().pages).toEqual(labelled.pages);
    } finally { await host.dispose(); }
  });

  it("an element label drawn with a hotkey reopens showing it; Enter with nothing typed leaves the atom as it was", async () => {
    const start = bondDocument();
    const bond = start.pages[0].objects[0] as MoleculeObject;
    const target = { objectId: bond.id, kind: "atom" as const, atomId: bond.atoms[0]!.id, distanceToPointer: 0 };
    const host = await mountSessionHost({ document: applyNativeAtomElementTarget(start, target, "N"), platform });
    try {
      const nitrogen = atom(host, target.atomId);
      expect(nitrogen.labelLiteral).toBeUndefined();
      const input = await openEditor(host, target.atomId);
      expectShowsSelected(host, input, "N");
      await host.key("Enter");
      expect(atom(host, target.atomId)).toEqual(nitrogen);
      await host.historyStacks({ past: 0, future: 0 });
      // N typed over the selected N is typing, as in the empty editor before: the atom becomes a typed (literal) N.
      await openEditor(host, target.atomId);
      await typeLabel(host, "N");
      await host.key("Enter");
      expect(atom(host, target.atomId)).toMatchObject({ element: "N", labelLiteral: true });
      await host.historyStacks({ past: 1, future: 0 });
    } finally { await host.dispose(); }
  });

  it("a plain carbon with no label still opens empty", async () => {
    const host = await mount();
    try {
      const plain = molecule(host).atoms[1]!;
      expect(plain.element).toBe("C");
      const input = await openEditor(host, plain.id);
      expect(input.value).toBe("");
      expect(input.getAttribute("data-atom-label-draft-empty")).toBe("true");
      expect(input.style.width).toBe(atomLabelEditorWidth("", nativeDrawingStyleFromObjectStyle(molecule(host).style)));
      await host.key("Escape");
      await host.historyStacks({ past: 0, future: 0 });
    } finally { await host.dispose(); }
  });
});
