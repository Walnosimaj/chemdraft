// @vitest-environment jsdom
// hover-preview-committed-by-other-write (1.2.6). No control sends a hover preview today (the owner decision on
// hover rollback is pending), so these lock in today's behaviour for the chooser previews that do exist: a system
// Colors panel pick that arrives as input events only (no change, no commit, no blur) stays in the document and is
// committed as its own Undo entry by the next other edit (a drawn bond, a typed Rotate, a menu command), never
// lost and never merged into that edit's entry; a clicked swatch commits as one entry; and Save while such a
// preview is showing writes the flush base (the document before the preview). Real DOM event sequences with an
// await between pointerdown, moves and pointerup, on macOS, Windows and Linux (passed in as the shortcut platform).
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { applyPatch, type ChemDraftDocument, type GraphicObject, type MoleculeObject } from "@chemdraft/chem-core";
import { openChemDraftPayload } from "@chemdraft/cdx-compat";
import { moleculeStructureBondColorCommandId, objectCustomColorCommandId } from "./commands";
import { createPhase4Document, insertNativeArtGraphicObject, insertNativeSingleBondMolecule,
  selectDocumentObjects } from "./documentWorkflow";
import { withSessionHost } from "./testSupport/sessionAssertions";
import { SESSION_PLATFORMS, type SessionHost } from "./testSupport/sessionDrivers";
import { PALETTE_COMMAND_COMMIT_EVENT, PALETTE_COMMAND_PREVIEW_EVENT } from "./window-manager";

const saved = vi.hoisted(() => ({ downloads: [] as string[] }));
vi.mock("./documentWindow/files/nativeFiles", async original => ({
  ...await original<typeof import("./documentWindow/files/nativeFiles")>(),
  // The browser Save hands its payload here: the serialised document, exactly as it is written.
  downloadExportResult: (_filename: string, result: { kind: string; contents?: string; bytes?: Uint8Array }) => {
    saved.downloads.push(result.kind === "text" ? result.contents! : new TextDecoder().decode(result.bytes));
  }
}));
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@scena/react-ruler", () => ({ default: () => <canvas /> }));

const BLACK = "#000000";
const HOVER = "#0000ff";

function molecules(document: ChemDraftDocument): MoleculeObject[] {
  return document.pages[0]!.objects.filter((object): object is MoleculeObject => object.type === "molecule");
}

/** A single bond at (300, 300) drawn black, selected. */
function selectedBond(): ChemDraftDocument {
  const document = insertNativeSingleBondMolecule(createPhase4Document("Hover then write"), { x: 300, y: 300 });
  const molecule = molecules(document)[0]!;
  const black = applyPatch(document, { op: "updateObject", objectId: molecule.id, changes: { style: { ...molecule.style, bondColor: BLACK } } });
  return selectDocumentObjects(black, black.pages[0]!.id, [molecule.id]);
}

/** A rectangle filled red with a black stroke, selected. */
function selectedRectangle(): ChemDraftDocument {
  const document = insertNativeArtGraphicObject(createPhase4Document("Hover then swap"), { x: 200, y: 200 }, "tool.art.rect");
  const graphic = document.pages[0]!.objects.find((object): object is GraphicObject => object.type === "graphic")!;
  const painted = applyPatch(document, { op: "updateObject", objectId: graphic.id,
    changes: { style: { ...graphic.style, fillColor: "#ff0000", strokeColor: BLACK } } });
  return selectDocumentObjects(painted, painted.pages[0]!.id, [graphic.id]);
}

/** A chooser message as a palette window sends it. */
async function palette(event: string, commandId: string) {
  await act(async () => {
    window.dispatchEvent(new CustomEvent(event, { detail: { commandId } }));
  });
}
const bondColor = (color: string) => moleculeStructureBondColorCommandId(color);

function bondColors(host: SessionHost): string[] {
  return molecules(host.document()).map(molecule => String(molecule.style.bondColor).toLowerCase());
}

function rotationInput(host: SessionHost): HTMLInputElement | null {
  return host.container.querySelector<HTMLInputElement>('[aria-label="Z rotation degrees"]');
}

async function typeRotation(host: SessionHost, value: string) {
  const input = rotationInput(host)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function keepRotation(host: SessionHost) {
  const input = rotationInput(host)!;
  const form = host.container.querySelector<HTMLFormElement>("form[data-rotation-input-popover]") ?? input.form!;
  await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(rotationInput(host), "Keep closed the entry").toBeNull();
}

/** The molecules' bond colours in the last written file, as reopening it reads them. */
function savedBondColors(): string[] {
  const reopened = openChemDraftPayload(saved.downloads.at(-1)!).document;
  expect(reopened, "the saved payload reopens").toBeDefined();
  return molecules(reopened!).map(molecule => String(molecule.style.bondColor).toLowerCase());
}

describe.each(SESSION_PLATFORMS)("an input-only chooser preview is committed as its own entry (%s)", platform => {
  it("a system Colors pick that arrives as input events only is committed by a drawn bond, never lost", async () => {
    await withSessionHost({ document: selectedBond(), platform, tool: "tool.bond" }, async host => {
      // No change/commit and no blur: the macOS Colors panel.
      await palette(PALETTE_COMMAND_PREVIEW_EVENT, bondColor(HOVER));
      expect(bondColors(host)).toEqual([HOVER]);
      host.separatePresses();
      await host.pointer(host.page(), "pointerdown", { x: 500, y: 400 }, 1);
      expect(bondColors(host)[0], "a press does not roll a chooser pick back").toBe(HOVER);
      for (const point of [{ x: 540, y: 425 }, { x: 580, y: 450 }]) {
        await host.pointerToOwner("pointermove", point, 1);
        await host.flushFrames();
      }
      await host.pointerToOwner("pointerup", { x: 580, y: 450 }, 1);
      await host.flushFrames();
      expect(molecules(host.document())).toHaveLength(2);
      expect(bondColors(host)[0], "the pick was committed").toBe(HOVER);
      await host.command("edit.undo");
      expect(molecules(host.document())).toHaveLength(1);
      expect(bondColors(host), "the pick is its own entry").toEqual([HOVER]);
      await host.command("edit.undo");
      expect(bondColors(host)).toEqual([BLACK]);
      expect(host.canUndo()).toBe(false);
    });
  });

  it("a typed Rotate after an input-only pick keeps the pick, each as its own Undo entry", async () => {
    await withSessionHost({ document: selectedBond(), platform }, async host => {
      const start = structuredClone(molecules(host.document())[0]!.atoms);
      await palette(PALETTE_COMMAND_PREVIEW_EVENT, bondColor(HOVER));
      expect(bondColors(host)).toEqual([HOVER]);
      // Rotate... as the menu sends it.
      await host.command("layout.rotateMolecule");
      expect(rotationInput(host), "the typed Rotate box is open").not.toBeNull();
      expect(bondColors(host), "the pick is kept").toEqual([HOVER]);
      await typeRotation(host, "45");
      await keepRotation(host);
      expect(bondColors(host)).toEqual([HOVER]);
      expect(molecules(host.document())[0]!.atoms, "the frame rotated").not.toEqual(start);
      await host.command("edit.undo");
      expect(molecules(host.document())[0]!.atoms, "Undo undid only the rotation").toEqual(start);
      expect(bondColors(host), "the pick is its own entry").toEqual([HOVER]);
      await host.command("edit.undo");
      expect(bondColors(host)).toEqual([BLACK]);
      expect(host.canUndo()).toBe(false);
    });
  });

  it("a menu command (Swap Fill and Stroke) after an input-only pick commits the pick first, as its own entry", async () => {
    await withSessionHost({ document: selectedRectangle(), platform }, async host => {
      const graphic = () => host.document().pages[0]!.objects.find((object): object is GraphicObject => object.type === "graphic")!;
      const paints = () => [String(graphic().style.fillColor).toLowerCase(), String(graphic().style.strokeColor).toLowerCase()];
      await palette(PALETTE_COMMAND_PREVIEW_EVENT, objectCustomColorCommandId(HOVER));
      const picked = paints();
      expect(picked, "the pick shows").toContain(HOVER);
      await host.command("object.style.swapFillStroke");
      expect(paints(), "the swap read the picked paint").toEqual([picked[1], picked[0]]);
      await host.command("edit.undo");
      expect(paints(), "Undo undid only the swap").toEqual(picked);
      await host.command("edit.undo");
      expect(paints(), "the pick was its own entry").toEqual(["#ff0000", BLACK]);
      expect(host.canUndo()).toBe(false);
    });
  });

  it("a click on a swatch commits it as one entry", async () => {
    await withSessionHost({ document: selectedBond(), platform }, async host => {
      await palette(PALETTE_COMMAND_PREVIEW_EVENT, bondColor(HOVER));
      await palette(PALETTE_COMMAND_COMMIT_EVENT, bondColor(HOVER));
      expect(bondColors(host)).toEqual([HOVER]);
      expect(host.dirty()).toBe(true);
      await host.command("edit.undo");
      expect(bondColors(host)).toEqual([BLACK]);
      expect(host.canUndo(), "the colour was one entry").toBe(false);
    });
  });

  it("Save while an input-only pick is showing writes the flush base, and keeps the pick on screen", async () => {
    saved.downloads.length = 0;
    await withSessionHost({ document: selectedBond(), platform }, async host => {
      await palette(PALETTE_COMMAND_PREVIEW_EVENT, bondColor(HOVER));
      expect(bondColors(host)).toEqual([HOVER]);
      await host.command("document.save");
      await act(async () => { await Promise.resolve(); });
      expect(saved.downloads, "one Save").toHaveLength(1);
      expect(savedBondColors(), "the file holds the document before the preview").toEqual([BLACK]);
      expect(bondColors(host), "the pick is still showing").toEqual([HOVER]);
      // Committed, the pick is written by the next Save.
      await palette(PALETTE_COMMAND_COMMIT_EVENT, bondColor(HOVER));
      await host.command("document.save");
      expect(saved.downloads).toHaveLength(2);
      expect(savedBondColors()).toEqual([HOVER]);
    });
  });
});
