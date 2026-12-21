// @vitest-environment jsdom
// label-edit-undo-keeps-loose-charge: benzene (total charge 0) with a loose + sign about 22 px above its top carbon.
// The Text tool opens that carbon's label editor and OMe is typed, then Enter. The known rule attaches the loose sign
// to the relabelled atom (it becomes +1; that rule stays). The bug: one Undo put back label C but kept the +1, and a
// second Undo said "Nothing to undo", because the editor took the drawing it had written while typing, with the sign
// already attached, as the Undo step's "before" state. One Undo must give back the drawing as it was when the edit
// began: label C, charge 0, and the sign loose where it was; Redo gives back exactly the committed OMe and +1.
// Events go through the mounted main window (sessionDrivers), on every platform's Undo and Redo keys.
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { applyPatches, type ChemDraftDocument, type DocumentObject, type ElectronMarkObject, type MoleculeObject } from "@chemdraft/chem-core";
import { phase4Timestamp } from "@chemdraft/document-workflow-core";
import {
  applyChargeToolAtPoint, createNativeSavePayload, createPhase4Document, insertNativeTemplateMolecule, selectDocumentObjects
} from "./documentWorkflow";
import { mountSessionHost, SESSION_PLATFORMS, type SessionHost, type SessionPlatform } from "./testSupport/sessionDrivers";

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
/** How far above the top carbon the loose + sign sits, in page px. */
const SIGN_RISE = 22;

/**
 * The tester's drawing, as a saved file: benzene, and a + sign anchored to a point 22 px above the top carbon, with
 * no atom owning it (total charge 0). An opened file keeps its marks as stored (`preserveElectronMarks`); the next
 * commit that touches the ring attaches the sign by distance (the known rule).
 */
function looseSignFile(): { contents: string; moleculeId: string } {
  const withRing = insertNativeTemplateMolecule(createPhase4Document("Loose sign"), { x: 300, y: 300 }, "benzene");
  const molecule = ring(withRing);
  const top = topAtom(withRing);
  // Placed far from the ring, so it starts unowned, then moved over the top carbon as a stored point anchor.
  const placed = applyChargeToolAtPoint(withRing, 1, { x: 700, y: 80 });
  const plus = placed.pages[0].objects.find((object): object is ElectronMarkObject => object.type === "electron-mark")!;
  const center = { x: top.x, y: top.y - SIGN_RISE };
  const document = applyPatches(placed, [{ op: "updateObject", objectId: plus.id, changes: {
    x: center.x - plus.width / 2, y: center.y - plus.height / 2, anchor: { kind: "point", point: center }, atomAssociation: undefined
  } }], { now: phase4Timestamp });
  return { contents: createNativeSavePayload(selectDocumentObjects(document, document.pages[0].id, [])).contents,
    moleculeId: molecule.id };
}

async function openFile(host: SessionHost, platform: SessionPlatform, file: { contents: string; moleculeId: string }) {
  const displayName = `loose-sign-${platform}.chemdraft`;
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

function ring(document: ChemDraftDocument): MoleculeObject {
  const object = document.pages[0].objects.find(candidate => candidate.type === "molecule");
  if (object?.type !== "molecule") throw new Error("Expected the benzene ring.");
  return object;
}

function topAtom(document: ChemDraftDocument) {
  return ring(document).atoms.reduce((highest, atom) => atom.y < highest.y ? atom : highest);
}

function sign(document: ChemDraftDocument): DocumentObject {
  const mark = document.pages[0].objects.find(object => object.type === "electron-mark");
  if (!mark) throw new Error("Expected the + sign.");
  return mark;
}

function totalCharge(document: ChemDraftDocument): number {
  return ring(document).atoms.reduce((total, atom) => total + atom.formalCharge, 0);
}

function editor(host: SessionHost): HTMLInputElement | null {
  return host.container.querySelector<HTMLInputElement>('[data-atom-label-editor="true"]');
}

/** Types into the label editor one character at a time, as a keyboard does: "O", "OM", "OMe". */
async function typeLabel(host: SessionHost, value: string) {
  for (let length = 1; length <= value.length; length += 1) {
    const input = editor(host);
    if (!input) throw new Error("Expected the atom label editor.");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value.slice(0, length));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
}

describe.each(SESSION_PLATFORMS)("one Undo of a label edit that attached a loose sign (%s)", platform => {
  it("restores label C, charge 0 and the loose sign; Redo gives back OMe and +1", async () => {
    const file = looseSignFile();
    const host = await mountSessionHost({ document: createPhase4Document("Start"), platform, nativePalette: false });
    try {
      await openFile(host, platform, file);
      await host.command("tool.text");
      const start = host.document();
      const carbon = topAtom(start);
      expect(carbon).toMatchObject({ element: "C", formalCharge: 0 });
      expect(totalCharge(start)).toBe(0);
      const looseSign = sign(start);
      expect(looseSign).toMatchObject({ markKind: "charge", charge: 1, anchor: { kind: "point" } });

      await host.pointer(host.objectElement(ring(start).id), "pointerdown", { x: carbon.x, y: carbon.y }, MOUSE);
      await host.pointerToOwner("pointerup", { x: carbon.x, y: carbon.y }, MOUSE);
      expect(editor(host)?.getAttribute("data-atom-id")).toBe(carbon.id);
      await typeLabel(host, "OMe");
      await host.key("Enter");
      expect(editor(host)).toBeNull();

      // The committed edit: OMe, and the sign attached to it by the known rule (+1).
      const committed = host.document();
      expect(topAtom(committed)).toMatchObject({ id: carbon.id, element: "OMe", formalCharge: 1 });
      expect(totalCharge(committed)).toBe(1);
      await host.historyStacks({ past: 1, future: 0 });

      // One Undo: the drawing from before the edit began.
      await host.commandKey("z");
      const undone = host.document();
      expect(topAtom(undone)).toEqual(carbon);
      expect(totalCharge(undone)).toBe(0);
      expect(sign(undone)).toEqual(looseSign);
      expect(ring(undone)).toEqual(ring(start));
      expect(undone.pages[0].objects.map(object => object.id)).toEqual(start.pages[0].objects.map(object => object.id));
      expect(host.canUndo()).toBe(false);
      await host.historyStacks({ past: 0, future: 1 });

      // Redo: exactly the committed state, never a re-derived one.
      await host.redoKey();
      expect(host.document().pages).toEqual(committed.pages);
      expect(topAtom(host.document())).toMatchObject({ element: "OMe", formalCharge: 1 });
      if (platform !== "macos") {
        await host.commandKey("z");
        expect(topAtom(host.document())).toEqual(carbon);
        await host.redoKey("y");
        expect(host.document().pages).toEqual(committed.pages);
      }
    } finally { await host.dispose(); }
  });
});
