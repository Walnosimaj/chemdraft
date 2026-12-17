// @vitest-environment jsdom
// Keys and commands while a gesture is held (owner decisions 2, 3 and 3b of 2026-12-04, F-undo-write-mid-drag),
// mounted, with real key and pointer events, on macOS and Windows (passed in as the shortcutPlatform prop: the
// command modifier is Meta on macOS and Ctrl on Windows).
// - Decision 2: a key or menu command that changes the drawing or the selection is refused with "Finish or
//   cancel the current drag first" and changes nothing; the release then commits exactly the gesture as one
//   Undo step. Escape still cancels, Shift still steers, zoom still works.
// - Decision 3: a write that still lands during a held drag by another route keeps the drag as its own Undo step.
// - Decision 3b, by refusal: a press that was never released never becomes chemistry, and a write that reaches
//   it is refused whole; the press stays held and its release commits it as one Undo step.
// Ledger: write-during-held-bond-commits-preview (must-fix), undo-write-mid-drag.
import { describe, expect, it } from "vitest";
import { applyPatch, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { getAssistantHistoryPort, guardWithWriteBase } from "./assistant/historyPort";
import { HeldPressWriteRefusal, heldPressWriteRefusalMessage } from "./interaction/heldDragWrite";
import { commitUserEditForTests } from "./testing/userEditCommit";
import {
  HELD_GESTURE_UNDO_STATUS,
  moleculeIdentity,
  sessionDriver,
  type SessionGesture,
  type SessionHost
} from "./testSupport/sessionDrivers";
import { expectSameChemistry, readState, withSessionHost } from "./testSupport/sessionAssertions";

const PLATFORMS = ["macos", "windows"] as const;
type Platform = typeof PLATFORMS[number];
const HELD = HELD_GESTURE_UNDO_STATUS;
const DRAG_KEPT = "Drag stopped by another edit. Undo steps back through it";

function molecules(document: ChemDraftDocument): MoleculeObject[] {
  return document.pages.flatMap(page => page.objects).filter((object): object is MoleculeObject => object.type === "molecule");
}

function bondCount(document: ChemDraftDocument): number {
  return molecules(document).reduce((count, molecule) => count + molecule.bonds.length, 0);
}

async function mount(driverId: string, platform: Platform, run: (host: SessionHost, doc0: ChemDraftDocument) => Promise<void>) {
  const driver = sessionDriver(driverId);
  await withSessionHost({ document: driver.document(), platform, tool: driver.tool }, async host => {
    await driver.prepare?.(host);
    await run(host, host.document());
  });
}

/** Dispatches a clipboard event at the focused element, as the browser does after the clipboard key. */
async function clipboardEvent(host: SessionHost, type: "copy" | "cut" | "paste") {
  const target = window.document.activeElement ?? window.document.body;
  const event = new Event(type, { bubbles: true, cancelable: true });
  await host.flushFrames();
  target.dispatchEvent(event);
  await host.flushFrames();
  return event;
}

interface Family { name: string; press(host: SessionHost): Promise<void> }

/** Every family of decision 2, by the route the user takes: the key where it has one, else the menu command. */
const FAMILIES: readonly Family[] = [
  { name: "Select All key", press: host => host.commandKey("a") },
  { name: "Select All menu", press: host => host.command("edit.selectAll") },
  { name: "Backspace", press: host => host.key("Backspace") },
  { name: "Delete", press: host => host.key("Delete") },
  { name: "Cut key and its cut event", press: async host => { await host.commandKey("x"); await clipboardEvent(host, "cut"); } },
  { name: "Cut menu", press: host => host.command("clipboard.cut") },
  { name: "Copy key and its copy event", press: async host => { await host.commandKey("c"); await clipboardEvent(host, "copy"); } },
  { name: "Copy menu", press: host => host.command("clipboard.copy") },
  { name: "Copy As SMILES", press: host => host.command("clipboard.copyAs.smiles") },
  { name: "Paste key and its paste event", press: async host => { await host.commandKey("v"); await clipboardEvent(host, "paste"); } },
  { name: "Paste menu", press: host => host.command("clipboard.paste") },
  { name: "Group", press: host => host.command("layout.group") },
  { name: "Bring Forward", press: host => host.command("layout.bringForward") },
  { name: "Clean Up", press: host => host.command("structure.cleanup2d") },
  { name: "Rotate 90", press: host => host.command("layout.rotate90") },
  { name: "Flip Horizontal", press: host => host.command("layout.flipHorizontal") },
  { name: "tool key T", press: host => host.key("t", { code: "KeyT" }) },
  { name: "tool key Space", press: host => host.key(" ", { code: "Space" }) },
  { name: "hover key N", press: host => host.key("n", { code: "KeyN" }) },
  { name: "hover key +", press: host => host.key("+", { code: "Equal", shiftKey: true }) },
  { name: "hover key -", press: host => host.key("-", { code: "Minus" }) },
  { name: "Right arrow", press: host => host.key("ArrowRight", { code: "ArrowRight" }) },
  { name: "Shift+Right arrow", press: host => host.key("ArrowRight", { code: "ArrowRight", shiftKey: true }) }
];

interface Held { gesture: SessionGesture; held: ChemDraftDocument; canUndo: boolean; canRedo: boolean; tool: string | null }

function activeTool(host: SessionHost): string | null {
  return host.container.querySelector("[data-active-tool]")?.getAttribute("data-active-tool") ?? null;
}

async function hold(host: SessionHost, driverId: string): Promise<Held> {
  const gesture = await sessionDriver(driverId).begin(host);
  const state = readState(host);
  return { gesture, held: state.document, canUndo: state.canUndo, canRedo: state.canRedo, tool: activeTool(host) };
}

/** The refusal: the status, the document and both stacks exactly as they were, the gesture still held. */
function expectRefused(host: SessionHost, held: Held, label: string) {
  const state = readState(host);
  expect(state.status, label).toBe(HELD);
  expect(state.document, label).toBe(held.held);
  expect(state.canUndo, label).toBe(held.canUndo);
  expect(state.canRedo, label).toBe(held.canRedo);
  expect(activeTool(host), label).toBe(held.tool);
  expect(host.captures.owner(held.gesture.pointerId), label).toBeDefined();
}

/** The release commits exactly the gesture, as one Undo step back to `doc0`. */
async function expectReleaseIsOneStep(host: SessionHost, driverId: string, doc0: ChemDraftDocument, held: Held) {
  await held.gesture.release();
  sessionDriver(driverId).checkRelease(host, doc0, held.gesture);
  expect(host.canUndo()).toBe(true);
  await host.command("edit.undo");
  expect(host.document()).toEqual(doc0);
  expect(host.canUndo()).toBe(false);
}

describe.each(PLATFORMS)("held gesture keys on %s", platform => {
  describe("the held Bond press on the empty page (write-during-held-bond-commits-preview)", () => {
    it("Select All then Rotate 90 are refused, and a cancel leaves one bond and no Undo step", () =>
      mount("placement-bond-on-page", platform, async (host, doc0) => {
        expect(bondCount(doc0)).toBe(1);
        const held = await hold(host, "placement-bond-on-page");
        expect(bondCount(held.held)).toBe(2);
        await host.commandKey("a");
        expectRefused(host, held, "Select All");
        await host.command("layout.rotate90");
        expectRefused(host, held, "Rotate 90");
        await held.gesture.cancel();
        expect(bondCount(host.document())).toBe(1);
        expect(host.document()).toEqual(doc0);
        expect(host.canUndo()).toBe(false);
        expect(host.canRedo()).toBe(false);
      }));

    it("Select All then Rotate 90 are refused, and the release adds the bond as one Undo step", () =>
      mount("placement-bond-on-page", platform, async (host, doc0) => {
        const held = await hold(host, "placement-bond-on-page");
        await host.commandKey("a");
        expectRefused(host, held, "Select All");
        await host.command("layout.rotate90");
        expectRefused(host, held, "Rotate 90");
        await held.gesture.release();
        sessionDriver("placement-bond-on-page").checkRelease(host, doc0, held.gesture);
        expect(bondCount(host.document())).toBe(2);
        await host.command("edit.undo");
        expect(host.status()).toBe("Undid Add Bond");
        expect(bondCount(host.document())).toBe(1);
        expect(host.document()).toEqual(doc0);
        expect(host.canUndo()).toBe(false);
      }));
  });

  describe.each(["placement-bond-on-page", "object-drag-molecule"])("refused during a held %s", driverId => {
    it.each(FAMILIES)("$name", family =>
      mount(driverId, platform, async (host, doc0) => {
        if (driverId === "object-drag-molecule") {
          // A selection, so that a nudge, a copy or a delete would have something to act on.
          await host.command("edit.selectAll");
          doc0 = host.document();
          expect(doc0.selection.objectIds).toHaveLength(1);
        }
        const held = await hold(host, driverId);
        await family.press(host);
        expectRefused(host, held, family.name);
        await expectReleaseIsOneStep(host, driverId, doc0, held);
      }));
  });

  describe.each(["marquee", "lasso"])("a %s hold with a selection", driverId => {
    it("refuses an arrow nudge, and the selection does not move", () =>
      mount(driverId, platform, async host => {
        await host.command("edit.selectAll");
        const selected = host.document();
        expect(selected.selection.objectIds).toHaveLength(1);
        host.separatePresses();
        // Shift adds to the selection, so the drag keeps the selected rectangle selected while it is held.
        const page = host.page();
        await host.pointer(page, "pointerdown", { x: 100, y: 100 }, 1, { shiftKey: true });
        for (const point of driverId === "marquee" ? [{ x: 350, y: 250 }, { x: 600, y: 400 }] : [{ x: 650, y: 100 }, { x: 650, y: 450 }, { x: 100, y: 450 }]) {
          await host.pointerToOwner("pointermove", point, 1, { shiftKey: true });
          await host.flushFrames();
        }
        const before = readState(host);
        expect(before.document.pages).toEqual(selected.pages);
        await host.key("ArrowRight", { code: "ArrowRight" });
        const after = readState(host);
        expect(after.status).toBe(HELD);
        expect(after.document).toBe(before.document);
        expect(after.canUndo).toBe(before.canUndo);
        await host.pointerToOwner("pointerup", driverId === "marquee" ? { x: 600, y: 400 } : { x: 100, y: 450 }, 1, { shiftKey: true });
        await host.flushFrames();
        expect(host.document().pages).toEqual(selected.pages);
        expect(host.canUndo()).toBe(before.canUndo);
      }));
  });

  describe("a hover key over a hovered atom", () => {
    async function hoverFirstAtom(host: SessionHost) {
      const molecule = molecules(host.document())[0];
      const atom = molecule.atoms[0];
      await host.pointer(host.objectElement(molecule.id), "pointermove", { x: atom.x, y: atom.y }, 1, { buttons: 0 });
      await host.flushFrames();
      return { molecule, atom };
    }

    it("edits the atom with no button down (the control)", () =>
      mount("object-drag-molecule", platform, async host => {
        const { molecule, atom } = await hoverFirstAtom(host);
        await host.key("n", { code: "KeyN" });
        const edited = molecules(host.document())[0].atoms.find(candidate => candidate.id === atom.id);
        expect(edited?.element).toBe("N");
        expect(molecule.atoms[0].element).toBe("C");
      }));

    // Ruling 2026-12-11: a Select press that has not crossed the drag threshold and shows no preview is not a
    // hold, so the hover key edits the atom as in 1.2.2 (this row used to pin the refusal).
    it("edits the atom during a bare press on it below the drag threshold, and the release adds nothing", () =>
      mount("object-drag-molecule", platform, async host => {
        const { molecule, atom } = await hoverFirstAtom(host);
        host.separatePresses();
        await host.pointer(host.objectElement(molecule.id), "pointerdown", { x: atom.x, y: atom.y }, 1);
        const pressed = host.document();
        await host.key("n", { code: "KeyN" });
        expect(host.status()).not.toBe(HELD);
        const edited = host.document();
        expect(molecules(edited)[0].atoms.find(candidate => candidate.id === atom.id)?.element).toBe("N");
        await host.pointerToOwner("pointerup", { x: atom.x, y: atom.y }, 1);
        await host.flushFrames();
        expect(host.document().pages).toEqual(edited.pages);
        await host.command("edit.undo");
        expect(host.document().pages).toEqual(pressed.pages);
        expect(host.canUndo()).toBe(false);
      }));
  });

  describe("a Select press on an atom (ruling 2026-12-11: below the drag threshold is not a hold)", () => {
    async function pressFirstAtom(host: SessionHost) {
      const molecule = molecules(host.document())[0];
      const atom = { x: molecule.atoms[0].x, y: molecule.atoms[0].y };
      host.separatePresses();
      await host.pointer(host.objectElement(molecule.id), "pointerdown", atom, 1);
      await host.flushFrames();
      return { molecule, atom };
    }

    it("below the threshold, Delete is not refused and deletes", () =>
      mount("object-drag-molecule", platform, async host => {
        const { molecule, atom } = await pressFirstAtom(host);
        const pressed = readState(host);
        // A move inside the threshold keeps it a press.
        await host.pointerToOwner("pointermove", { x: atom.x + 1, y: atom.y + 1 }, 1);
        await host.flushFrames();
        expect(host.document()).toBe(pressed.document);
        await host.key("Delete");
        const state = readState(host);
        expect(state.status).not.toBe(HELD);
        expect(state.document).not.toBe(pressed.document);
        expect(molecules(state.document).find(candidate => candidate.id === molecule.id)).toBeUndefined();
        expect(state.canUndo).toBe(true);
        await host.pointerToOwner("pointerup", { x: atom.x + 1, y: atom.y + 1 }, 1);
        await host.flushFrames();
        expect(host.document().pages).toEqual(state.document.pages);
      }));

    it("once it crosses the threshold, the next edit key is refused with the status and the release is one step", () =>
      mount("object-drag-molecule", platform, async (host, doc0) => {
        const { molecule, atom } = await pressFirstAtom(host);
        await host.pointerToOwner("pointermove", { x: atom.x + 40, y: atom.y + 25 }, 1);
        await host.flushFrames();
        const held = readState(host);
        for (const press of [() => host.key("Delete"), () => host.key("o", { code: "KeyO" }), () => host.key("Backspace")]) {
          await press();
          const state = readState(host);
          expect(state.status).toBe(HELD);
          expect(state.document).toBe(held.document);
          expect(state.canUndo).toBe(held.canUndo);
          expect(host.captures.owner(1)).toBeDefined();
        }
        await host.pointerToOwner("pointerup", { x: atom.x + 40, y: atom.y + 25 }, 1);
        await host.flushFrames();
        const moved = molecules(host.document()).find(candidate => candidate.id === molecule.id)!;
        expect(moved.x).toBeCloseTo(molecule.x + 40, 6);
        expect(moved.atoms).toHaveLength(molecule.atoms.length);
        await host.command("edit.undo");
        expect(host.document().pages).toEqual(doc0.pages);
        expect(host.canUndo()).toBe(false);
      }));
  });

  it("zoom keeps working during a held Bond press, and the release still adds the bond", () =>
    mount("placement-bond-on-page", platform, async (host, doc0) => {
      const held = await hold(host, "placement-bond-on-page");
      const scale = (host.snapshot().viewport as { scale: number }).scale;
      await host.command("view.zoomIn");
      expect((host.snapshot().viewport as { scale: number }).scale).toBeGreaterThan(scale);
      expect(host.status()).not.toBe(HELD);
      expect(host.document()).toBe(held.held);
      await expectReleaseIsOneStep(host, "placement-bond-on-page", doc0, held);
    }));

  // The allow-list is by exact id (round 3 ruling): a document-editing command whose id starts with
  // "document." (the planned Add Page) and an unknown "view." command are refused like any edit; a zoom
  // preset, a listed view command, still runs.
  it("a document.* editing command and an unlisted view.* command are refused during a hold; a zoom preset still runs", () =>
    mount("placement-bond-on-page", platform, async (host, doc0) => {
      const held = await hold(host, "placement-bond-on-page");
      for (const command of ["document.addPageAfter", "document.addPage", "view.someFutureEdit"]) {
        await host.command(command);
        expectRefused(host, held, command);
      }
      const scale = (host.snapshot().viewport as { scale: number }).scale;
      // Zoom sets no status of its own; it ran because the view changed.
      await host.command("view.zoomPercent.200");
      expect((host.snapshot().viewport as { scale: number }).scale).not.toBe(scale);
      expect((host.snapshot().viewport as { scale: number }).scale).toBeCloseTo(2, 6);
      expect(host.document()).toBe(held.held);
      await expectReleaseIsOneStep(host, "placement-bond-on-page", doc0, held);
    }));

  it("a tool chosen from the palette or a menu during a hold still runs (only tool keys are refused)", () =>
    mount("placement-bond-on-page", platform, async host => {
      const held = await hold(host, "placement-bond-on-page");
      expect(held.tool).toBe("tool.bond");
      await host.command("tool.select");
      expect(activeTool(host)).toBe("tool.select");
      expect(host.status()).not.toBe(HELD);
      expect(host.document()).toBe(held.held);
      await held.gesture.cancel();
    }));


  // Choosing a tool changes no chemistry, so the palette's choice still runs during a hold (only tool keys
  // are refused); host.command is the palette's own route, the native command event. It must not change the
  // document or commit the preview: the press stays held, and its own release commits exactly the bond.
  it("a tool chosen from the palette during a held Bond press changes no document and commits no preview", () =>
    mount("placement-bond-on-page", platform, async (host, doc0) => {
      const held = await hold(host, "placement-bond-on-page");
      for (const tool of ["tool.chain", "tool.select"]) {
        await host.command(tool);
        await host.flushFrames();
        expect(activeTool(host), tool).toBe(tool);
        expect(host.status(), tool).not.toBe(HELD);
        expect(host.document(), tool).toBe(held.held);
        expect(host.canUndo(), tool).toBe(false);
        expect(host.canRedo(), tool).toBe(false);
        expect(host.dirty(), tool).toBe(false);
        expect(host.captures.owner(held.gesture.pointerId), tool).toBeDefined();
      }
      await expectReleaseIsOneStep(host, "placement-bond-on-page", doc0, held);
    }));

  it("Shift during a held move is not refused", () =>
    mount("object-drag-molecule", platform, async (host, doc0) => {
      const held = await hold(host, "object-drag-molecule");
      const status = host.status();
      await host.key("Shift", { code: "ShiftLeft", shiftKey: true });
      await host.keyUp("Shift", { code: "ShiftLeft" });
      expect(host.status()).toBe(status);
      await expectReleaseIsOneStep(host, "object-drag-molecule", doc0, held);
    }));

  it("Escape still cancels a held Bond press", () =>
    mount("placement-bond-on-page", platform, async (host, doc0) => {
      await hold(host, "placement-bond-on-page");
      await host.key("Escape", { code: "Escape" });
      expect(host.status()).toBe("Single bond molecule canceled");
      expect(host.document()).toEqual(doc0);
      expect(host.canUndo()).toBe(false);
    }));

  describe("a write that lands during a hold by another route", () => {
    it("a held rotate is kept as its own Undo step under the write (decision 3)", () =>
      mount("rotate-molecule", platform, async (host, seeded) => {
        // A labeled entry before the drag: the drag's own step must not take its name.
        await host.command("layout.flipHorizontal");
        const doc0 = host.document();
        expect(doc0).not.toBe(seeded);
        await host.command("edit.undo");
        const flipUndo = host.status();
        expect(flipUndo).not.toBe("Undid last document change");
        await host.command("edit.redo");
        expect(host.document()).toEqual(doc0);
        const held = await hold(host, "rotate-molecule");
        const preview = held.held;
        expect(preview).not.toEqual(doc0);
        const molecule = molecules(preview)[0];
        const written = applyPatch(preview, { op: "moveObject", objectId: molecule.id, x: molecule.x + 100, y: molecule.y });
        expect(commitUserEditForTests(written, "Move")).toBe(true);
        await host.flushFrames();
        expect(host.status()).toBe(DRAG_KEPT);
        const landed = host.document();
        expect(molecules(landed)[0].x).toBeCloseTo(molecule.x + 100, 6);
        await held.gesture.release();
        expect(host.document()).toBe(landed);
        expectSameChemistry(landed, doc0);
        await host.command("edit.undo");
        expect(molecules(host.document())[0].transform).toEqual(molecule.transform);
        expect(molecules(host.document())[0].x).toBeCloseTo(molecule.x, 6);
        expect(host.canUndo()).toBe(true);
        await host.command("edit.undo");
        // The drag's own step is named as the gesture (round 3 ruling), never after the entry before it.
        expect(host.status()).toBe("Undid Rotate");
        expect(host.document().pages).toEqual(doc0.pages);
        await host.command("edit.undo");
        expect(host.status()).toBe(flipUndo);
        expect(host.canUndo()).toBe(false);
        await host.command("edit.redo");
        await host.command("edit.redo");
        await host.command("edit.redo");
        expect(host.document().pages).toEqual(landed.pages);
      }));

    it("a held part move is kept as its own Undo step named Move under the write (decision 3, round 3 label)", () =>
      mount("part-drag", platform, async (host, doc0) => {
        const held = await hold(host, "part-drag");
        const preview = held.held;
        expect(preview).not.toEqual(doc0);
        const molecule = molecules(preview)[0];
        const written = applyPatch(preview, { op: "moveObject", objectId: molecule.id, x: molecule.x, y: molecule.y + 80 });
        expect(commitUserEditForTests(written, "Outside move")).toBe(true);
        await host.flushFrames();
        expect(host.status()).toBe(DRAG_KEPT);
        const landed = host.document();
        await held.gesture.release();
        expect(host.document()).toBe(landed);
        await host.command("edit.undo");
        expect(host.status()).toBe("Undid Outside move");
        expect(host.document().pages).toEqual(preview.pages);
        await host.command("edit.undo");
        expect(host.status()).toBe("Undid Move");
        expect(host.document().pages).toEqual(doc0.pages);
        expect(host.canUndo()).toBe(false);
        await host.command("edit.redo");
        expect(host.status()).toBe("Redid Move");
        await host.command("edit.redo");
        expect(host.document().pages).toEqual(landed.pages);
      }));

    it("a write that changes nothing during a held part move records nothing, and the move goes on to land as one step", () =>
      mount("part-drag", platform, async (host, doc0) => {
        const held = await hold(host, "part-drag");
        expect(commitUserEditForTests(structuredClone(held.held), "Outside edit")).toBe(false);
        await host.flushFrames();
        expect(host.document()).toBe(held.held);
        expect(host.canUndo()).toBe(false);
        expect(host.status()).not.toBe(DRAG_KEPT);
        expect(host.captures.owner(held.gesture.pointerId)).toBeDefined();
        await expectReleaseIsOneStep(host, "part-drag", doc0, held);
      }));

    it("an assistant write equal to a held part move's preview records nothing and sets no dirty flag", () =>
      mount("part-drag", platform, async (host, doc0) => {
        const held = await hold(host, "part-drag");
        const port = getAssistantHistoryPort();
        const tabId = host.activeTabId();
        port.push(tabId, held.held, structuredClone(held.held), "Assistant edit", guardWithWriteBase(port.writeBase?.(tabId)));
        port.amend(tabId, structuredClone(held.held), "Assistant edit", guardWithWriteBase(port.writeBase?.(tabId)));
        await host.flushFrames();
        expect(host.document()).toBe(held.held);
        expect(host.canUndo()).toBe(false);
        expect(host.dirty()).toBe(false);
        expect(host.status()).not.toBe(DRAG_KEPT);
        expect(host.captures.owner(held.gesture.pointerId)).toBeDefined();
        await expectReleaseIsOneStep(host, "part-drag", doc0, held);
      }));

    // Flipped in round 4 of this job (3b by refusal): this write used to land and drop the press.
    it("a write that reaches a held Bond press is refused whole, and the press lands (decision 3b by refusal)", () =>
      mount("placement-bond-on-page", platform, async (host, doc0) => {
        const held = await hold(host, "placement-bond-on-page");
        expect(bondCount(held.held)).toBe(2);
        const original = molecules(doc0)[0];
        // Computed from the preview, as a write that read the live document would be.
        const written = applyPatch(held.held, { op: "moveObject", objectId: original.id, x: original.x + 50, y: original.y });
        expect(bondCount(written)).toBe(2);
        expect(() => commitUserEditForTests(written, "Move")).toThrow(HeldPressWriteRefusal);
        await host.flushFrames();
        const state = readState(host);
        expect(state.status).toBe(heldPressWriteRefusalMessage("Another edit"));
        expect(state.document).toBe(held.held);
        expect(state.canUndo).toBe(held.canUndo);
        expect(state.canRedo).toBe(held.canRedo);
        expect(state.dirty).toBe(false);
        expect(host.captures.owner(held.gesture.pointerId)).toBeDefined();
        expect(molecules(host.document())[0].x).toBeCloseTo(original.x, 6);
        await expectReleaseIsOneStep(host, "placement-bond-on-page", doc0, held);
        await host.command("edit.redo");
        expect(bondCount(host.document())).toBe(2);
        expect(moleculeIdentity(host.document(), original.id)).toEqual(moleculeIdentity(doc0, original.id));
      }));
  });
});
