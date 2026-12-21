// @vitest-environment jsdom
// formatting-undo-attaches-charge (review of text-edit-undo-skips-font-size): formatting in an open text box, and its
// in-editor Undo and Redo, is a pure formatting change. It went through commit normalization of the whole drawing,
// which attaches a loose charge sign lying beside an atom (an opened file keeps such a sign as stored): a font size,
// or its Undo, left the atom charged. Formatting now keeps stored marks where they are and is validated on the document
// actually installed: one that would change anything outside the formatted box is refused, with a status message,
// and nothing changes. Events go through the mounted main window (sessionDrivers), on every platform.
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  applyPatches, type ChemDraftDocument, type ElectronMarkObject, type MoleculeObject, type TextObject
} from "@chemdraft/chem-core";
import { phase4Timestamp } from "@chemdraft/document-workflow-core";
import {
  applyChargeToolAtPoint, createNativeSavePayload, createPhase4Document, insertNativeTemplateMolecule, insertNativeTextObject,
  selectDocumentObjects
} from "./documentWorkflow";
import { mountSessionHost, SESSION_PLATFORMS, type SessionHost, type SessionPlatform } from "./testSupport/sessionDrivers";

// A normalization that also reaches past the formatted box (it nudges the + sign), switched on by `disturb`: no real
// drawing makes normalization with stored marks kept do that today, so this is how the refusal backstop is driven.
const normalization = vi.hoisted(() => ({ disturb: false }));
vi.mock("./documentWorkflow", async original => {
  const actual = await original<typeof import("./documentWorkflow")>();
  const { applyPatches: patch } = await import("@chemdraft/chem-core");
  return {
    ...actual,
    normalizeCommittedDocument: (...args: Parameters<typeof actual.normalizeCommittedDocument>) => {
      const normalized = actual.normalizeCommittedDocument(...args);
      const mark = normalized.pages[0]?.objects.find(object => object.type === "electron-mark");
      return normalization.disturb && mark && args[1]?.preserveElectronMarks
        ? patch(normalized, [{ op: "updateObject", objectId: mark.id, changes: { x: mark.x + 5 } }]) : normalized;
    }
  };
});
vi.mock("@scena/react-ruler", () => ({ default: () => null }));
vi.mock("./window-manager", async original => ({
  ...await original<typeof import("./window-manager")>(),
  isDesktopRuntime: () => false,
  loadDocumentSession: async () => undefined,
  saveDocumentSession: async () => {},
  loadToolsetLayoutState: async () => undefined,
  listToolsetWindowStates: async () => [],
  setToolbarsMenu: async () => {}
}));

const MOUSE = 1;
const SIZE_24 = "text.size.24";
const SIZE_24_PX = 32;
/** How far above the ring's top carbon the loose + sign sits, in page px: the next normalization attaches it. */
const SIGN_RISE = 22;
const REFUSED = "Text formatting not applied: it would also change the drawing outside the text box";
const HISTORY_REFUSED = "Text formatting not undone or redone: it would also change the drawing outside the text box";

function ring(document: ChemDraftDocument): MoleculeObject {
  const object = document.pages[0].objects.find(candidate => candidate.type === "molecule");
  if (object?.type !== "molecule") throw new Error("Expected the molecule.");
  return object;
}

function topAtom(document: ChemDraftDocument) {
  return ring(document).atoms.reduce((highest, atom) => atom.y < highest.y ? atom : highest);
}

function marks(document: ChemDraftDocument): ElectronMarkObject[] {
  return document.pages[0].objects.filter((object): object is ElectronMarkObject => object.type === "electron-mark");
}

function textObject(host: SessionHost): TextObject {
  const object = host.document().pages[0].objects.find(candidate => candidate.type === "text");
  if (object?.type !== "text") throw new Error("Expected the text box.");
  return object;
}

/** Benzene, a + sign 22 px above its top carbon tied to no atom (total charge 0), and a text box well away from both. */
function looseSignFile(): { contents: string; moleculeId: string } {
  const withRing = insertNativeTemplateMolecule(createPhase4Document("Loose sign"), { x: 300, y: 300 }, "benzene");
  const top = topAtom(withRing);
  const placed = applyChargeToolAtPoint(withRing, 1, { x: 700, y: 80 });
  const plus = marks(placed)[0]!;
  const center = { x: top.x, y: top.y - SIGN_RISE };
  const signed = applyPatches(placed, [{ op: "updateObject", objectId: plus.id, changes: {
    x: center.x - plus.width / 2, y: center.y - plus.height / 2, anchor: { kind: "point", point: center }, atomAssociation: undefined
  } }], { now: phase4Timestamp });
  const document = insertNativeTextObject(signed, { x: 480, y: 460 }, "Note");
  return { contents: createNativeSavePayload(selectDocumentObjects(document, document.pages[0].id, [])).contents,
    moleculeId: ring(withRing).id };
}

async function openFile(host: SessionHost, platform: SessionPlatform, file: { contents: string; moleculeId: string }) {
  const displayName = `formatting-${platform}.chemdraft`;
  const path = platform === "windows" ? `C:\\Users\\tester\\${displayName}` : `/Users/tester/${displayName}`;
  const params = new URLSearchParams({ openDocumentText: file.contents, path, displayName });
  window.history.replaceState(null, "", `/?agentBridge=1#${params.toString()}`);
  await act(async () => { window.dispatchEvent(new HashChangeEvent("hashchange")); });
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (host.snapshot().file.path === path && host.document().pages[0].objects.some(object => object.id === file.moleculeId)) return;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  }
  throw new Error(`Timed out opening ${displayName}`);
}

/** Opens the text box's editor with a Text tool press on its painted glyphs, typing nothing. */
async function openEditor(host: SessionHost) {
  await host.command("tool.text");
  const object = textObject(host);
  const glyph = host.container.querySelector(`[data-page-svg-object-visual="${object.id}"] text`);
  if (!glyph) throw new Error("Expected the painted text.");
  const point = { x: object.x + 8, y: object.y + object.height / 2 };
  await host.pointer(glyph, "pointerdown", point, MOUSE);
  await host.pointerToOwner("pointerup", point, MOUSE);
  const editor = host.container.querySelector<HTMLTextAreaElement>(".text-object-editor");
  expect(editor).not.toBeNull();
  expect(window.document.activeElement).toBe(editor);
}

/** Everything but the text box: the drawing a formatting step must leave exactly as it was. */
function outsideTheBox(document: ChemDraftDocument) {
  return document.pages.map(page => page.objects.filter(object => object.type !== "text"));
}

describe.each(SESSION_PLATFORMS)("formatting in an open text box never changes charges (%s)", platform => {
  it("a font size, its Undo and its Redo keep a loose charge sign loose and the ring uncharged", async () => {
    const file = looseSignFile();
    const host = await mountSessionHost({ document: createPhase4Document("Start"), platform, nativePalette: false });
    try {
      await openFile(host, platform, file);
      const opened = host.document();
      expect(topAtom(opened)).toMatchObject({ element: "C", formalCharge: 0 });
      expect(marks(opened)[0]).toMatchObject({ markKind: "charge", charge: 1, anchor: { kind: "point" } });
      await openEditor(host);
      expect(outsideTheBox(host.document())).toEqual(outsideTheBox(opened));
      const original = textObject(host);

      await host.command(SIZE_24);
      expect(textObject(host).style.fontSizePx).toBe(SIZE_24_PX);
      expect(outsideTheBox(host.document())).toEqual(outsideTheBox(opened));

      await host.commandKey("z");
      expect(textObject(host)).toEqual(original);
      expect(outsideTheBox(host.document())).toEqual(outsideTheBox(opened));
      expect(topAtom(host.document()).formalCharge).toBe(0);

      await host.redoKey();
      expect(textObject(host).style.fontSizePx).toBe(SIZE_24_PX);
      expect(outsideTheBox(host.document())).toEqual(outsideTheBox(opened));
      expect(ring(host.document()).atoms.every(atom => atom.formalCharge === 0)).toBe(true);
    } finally { await host.dispose(); }
  });

  // text-close-attaches-charge (review of formatting-undo-attaches-charge): the box's close recorded its edit by
  // normalizing the whole drawing again, which attached the loose sign the formatting kept loose. The close now records
  // the drawing the formatting already installed and validated: no close, and neither document Undo nor Redo of the
  // edit, changes a charge or an electron mark.
  it.each(["Escape", "tool switch", "click-away", "new tab"] as const)(
    "closing the box by %s after a font size, then document Undo and Redo, keep the sign loose and the ring uncharged",
    async ending => {
      const file = looseSignFile();
      const host = await mountSessionHost({ document: createPhase4Document("Start"), platform, nativePalette: false });
      try {
        await openFile(host, platform, file);
        const opened = host.document();
        const openedTab = host.activeTabId();
        await openEditor(host);
        const original = textObject(host);
        await host.command(SIZE_24);
        expect(textObject(host).style.fontSizePx).toBe(SIZE_24_PX);
        const objectIds = host.document().pages[0].objects.map(object => object.id);
        const unchangedOutside = (step: string) => {
          const document = host.document();
          expect(document.pages[0].objects.map(object => object.id), step).toEqual(objectIds);
          expect(outsideTheBox(document), step).toEqual(outsideTheBox(opened));
          expect(ring(document).atoms.every(atom => atom.formalCharge === 0), step).toBe(true);
          expect(marks(document)[0], step).toMatchObject({ markKind: "charge", charge: 1, anchor: { kind: "point" } });
          expect(marks(document)[0]?.atomAssociation, step).toBeUndefined();
        };

        if (ending === "Escape") await host.key("Escape");
        else if (ending === "tool switch") await host.command("tool.select");
        else if (ending === "click-away") {
          // A press on bare page, far from the box, the ring and the sign, with the Text tool still active.
          await host.pointer(host.page(), "pointerdown", { x: 60, y: 900 }, MOUSE);
          await host.pointerToOwner("pointerup", { x: 60, y: 900 }, MOUSE);
        } else {
          await host.command("document.new");
          expect(host.activeTabId()).not.toBe(openedTab);
          const tab = host.container.querySelector<HTMLElement>(`[role="tab"][data-tab-id="${openedTab}"]`) ??
            Array.from(host.container.querySelectorAll<HTMLElement>('[role="tab"]'))[0]!;
          await act(async () => { tab.click(); });
          expect(host.activeTabId()).toBe(openedTab);
        }
        expect(host.container.querySelector(".text-object-editor")).toBeNull();
        expect(textObject(host).style.fontSizePx).toBe(SIZE_24_PX);
        unchangedOutside(`closed by ${ending}`);
        const sized = textObject(host);

        await host.command("edit.undo");
        expect(textObject(host)).toEqual(original);
        unchangedOutside("document Undo");

        await host.command("edit.redo");
        expect(textObject(host)).toEqual(sized);
        unchangedOutside("document Redo");
      } finally { await host.dispose(); }
    }
  );

  it("formatting, or its in-editor Undo, that would change the drawing outside the box is refused, and nothing changes", async () => {
    const file = looseSignFile();
    const host = await mountSessionHost({ document: createPhase4Document("Start"), platform, nativePalette: false });
    try {
      await openFile(host, platform, file);
      const opened = host.document();
      await openEditor(host);
      const original = textObject(host);

      normalization.disturb = true;
      await host.command(SIZE_24);
      expect(host.status()).toBe(REFUSED);
      expect(textObject(host)).toEqual(original);
      expect(outsideTheBox(host.document())).toEqual(outsideTheBox(opened));

      // Allowed while normalization leaves the rest alone: a size, then bold. Undo of the bold (to the sized box, not
      // the opened drawing, which is put back as it was opened) is then refused the same way, the key spent on it.
      normalization.disturb = false;
      await host.command(SIZE_24);
      expect(textObject(host).style.fontSizePx).toBe(SIZE_24_PX);
      const sized = textObject(host);
      await host.command("text.bold");
      expect(textObject(host)).not.toEqual(sized);
      const bold = host.document();
      normalization.disturb = true;
      await host.commandKey("z");
      expect(host.status()).toBe(HISTORY_REFUSED);
      expect(host.document()).toBe(bold);
      normalization.disturb = false;
      await host.commandKey("z");
      expect(textObject(host)).toEqual(sized);
      await host.commandKey("z");
      expect(textObject(host)).toEqual(original);
      expect(outsideTheBox(host.document())).toEqual(outsideTheBox(opened));
    } finally {
      normalization.disturb = false;
      await host.dispose();
    }
  });
});
