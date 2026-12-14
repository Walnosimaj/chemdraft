// @vitest-environment jsdom
// Redo and the Undo and Redo keys while a gesture is held, on macOS, Windows and Linux (passed in as
// the shortcutPlatform prop): refused for the guarded families, with both history entries proved by
// a cancel and a Redo of the seeded future. The table column hold is guarded from its press through
// its release; an empty-history defect remains pinned under its own ledger id.
import { describe, expect, it } from "vitest";
import { moleculeToMolfileV2000, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { Molecule } from "openchemlib";
import { HELD_GESTURE_UNDO_STATUS, SESSION_PLATFORMS, moleculeIdentity, sessionDriver } from "./testSupport/sessionDrivers";
import {
  expectHeld,
  expectHistory,
  expectQuiet,
  expectReleased,
  expectSameChemistry,
  keyWitnessed,
  readState,
  sendToOwnerWitnessed,
  withSessionHost
} from "./testSupport/sessionAssertions";

type Platform = typeof SESSION_PLATFORMS[number];
type Driver = ReturnType<typeof sessionDriver>;
type Host = Parameters<Driver["begin"]>[0];
type Gesture = Awaited<ReturnType<Driver["begin"]>>;
type Trigger = (host: Host) => Promise<void>;

interface Seeded { landscape: ChemDraftDocument; portrait: ChemDraftDocument }
interface Armed { before: ChemDraftDocument; gesture: Gesture; owner: Element | undefined; held: ChemDraftDocument }
interface Mounted { host: Host; driver: Driver; clone: ChemDraftDocument }

const SEED_UNDO_STATUS = "Undid last document change";
const SEED_REDO_STATUS = "Redid document change";
const RESIZE_READOUT = '[data-object-resize-readout="true"]';

function canonical(smiles: string): string {
  return Molecule.fromIDCode(Molecule.fromSmiles(smiles).getIDCode()).toIsomericSmiles();
}

function graph(mol: MoleculeObject): string {
  const read = Molecule.fromMolfile(moleculeToMolfileV2000(mol, { kekuleBondOrders: new Map() }).contents);
  return canonical(read.toIsomericSmiles());
}

function objectIds(document: ChemDraftDocument): string[] {
  return document.pages.flatMap(page => page.objects.map(object => object.id)).sort();
}

function onlyMolecule(document: ChemDraftDocument): MoleculeObject {
  const found = document.pages.flatMap(page => page.objects).filter(object => object.type === "molecule");
  expect(found).toHaveLength(1);
  const molecule = found[0];
  if (molecule?.type !== "molecule") throw new Error("Expected one molecule.");
  return molecule;
}

function tableColumns(document: ChemDraftDocument) {
  const table = document.pages[0].objects.find(object => object.type === "table");
  if (table?.type !== "table") throw new Error("Expected a table.");
  return table.columns;
}

function columnResizer(host: Host): HTMLElement {
  const resizer = host.container.querySelector<HTMLElement>(`[data-table-column-resizer='${tableColumns(host.document())[0].id}']`);
  if (!resizer) throw new Error("Expected the first column's resizer.");
  return resizer;
}

function focusCanvas(host: Host) {
  const canvas = host.container.querySelector<HTMLElement>(".canvas-region");
  if (!canvas) throw new Error("Expected the canvas region.");
  canvas.focus();
  expect(window.document.activeElement).toBe(canvas);
}

async function mount(id: string, platform: Platform, run: (mounted: Mounted) => Promise<void>) {
  const driver = sessionDriver(id);
  const fixture = driver.document();
  const clone = structuredClone(fixture);
  await withSessionHost({ document: fixture, platform, tool: driver.tool }, async host => {
    expect(host.platform).toBe(platform);
    expect(readState(host).tabId).toBe("initial");
    expect(objectIds(host.document())).toEqual(objectIds(clone));
    await run({ host, driver, clone });
    expect(host.captures.foreignReleases).toEqual([]);
  });
}

async function seed(host: Host): Promise<Seeded> {
  await host.command("page.setOrientation.landscape");
  const landscape = host.document();
  await host.command("page.setOrientation.portrait");
  const portrait = host.document();
  await host.command("edit.undo");
  const state = readState(host);
  expect(state.status).toBe(SEED_UNDO_STATUS);
  expect(state.document).toEqual(landscape);
  expect(state.document.pages[0].layout.orientation).toBe("landscape");
  expect(state.canUndo).toBe(true);
  expect(state.canRedo).toBe(true);
  expect(state.dirty).toBe(true);
  return { landscape, portrait };
}

async function arm(host: Host, driver: Driver): Promise<Armed> {
  await driver.prepare?.(host);
  const before = host.document();
  const gesture = await driver.begin(host, { tabId: "initial", pointerId: 1 });
  const owner = expectHeld(host, 1, driver.captureOwnerKind);
  if (driver.previewSelector) expect(host.container.querySelector(driver.previewSelector)).not.toBeNull();
  if (driver.previewsInDocument) expect(host.document()).not.toEqual(before);
  else expect(host.document()).toEqual(before);
  if (driver.id === "resize-molecule") expect(host.container.querySelector(RESIZE_READOUT)).not.toBeNull();
  return { before, gesture, owner, held: host.document() };
}

const redoCommand: Trigger = host => host.command("edit.redo");
const undoKey: Trigger = async host => { focusCanvas(host); await host.commandKey("z"); };
const redoKey: Trigger = async host => { focusCanvas(host); await host.redoKey(); };
const ctrlY: Trigger = async host => { focusCanvas(host); await host.redoKey("y"); };

/** R: the trigger was refused and the hold, its preview and both stacks' flags are as they were. */
async function triggerRefused(host: Host, driver: Driver, armed: Armed, trigger: Trigger) {
  const prior = readState(host);
  await trigger(host);
  const state = readState(host);
  expect(state.status).toBe(HELD_GESTURE_UNDO_STATUS);
  expect(state.document).toBe(armed.held);
  expect(state.canUndo).toBe(prior.canUndo);
  expect(state.canRedo).toBe(prior.canRedo);
  expect(state.dirty).toBe(prior.dirty);
  expect(expectHeld(host, 1, driver.captureOwnerKind)).toBe(armed.owner);
  if (driver.previewSelector) expect(host.container.querySelector(driver.previewSelector)).not.toBeNull();
  if (driver.id === "resize-molecule") expect(host.container.querySelector(RESIZE_READOUT)).not.toBeNull();
}

/** F: the seeded portrait write is still the future entry, and Undo returns to the present. */
async function seededFuture(host: Host, seeded: Seeded) {
  const present = host.document();
  await host.command("edit.redo");
  expect(host.status()).toBe(SEED_REDO_STATUS);
  expect(host.document()).toEqual(seeded.portrait);
  await host.command("edit.undo");
  expect(host.status()).toBe(SEED_UNDO_STATUS);
  expect(host.document()).toEqual(present);
}

/** A: the release writes once and clears the seeded future. */
async function releaseEnding({ host, driver, clone }: Mounted, armed: Armed) {
  const undoStatus = driver.undoStatus;
  const redoStatus = driver.redoStatus;
  if (!undoStatus || !redoStatus) throw new Error(`${driver.id} has no write statuses.`);
  await armed.gesture.release();
  expectReleased(host, 1, "release");
  driver.checkRelease(host, armed.before, armed.gesture);
  const state = readState(host);
  expect(state.dirty).toBe(true);
  expect(state.canUndo).toBe(true);
  expect(state.canRedo).toBe(false);
  if (driver.id === "resize-molecule") expect(host.container.querySelector(RESIZE_READOUT)).not.toBeNull();
  expectQuiet(host, { absent: driver.previewSelector ? [driver.previewSelector] : [], readouts: "ignore" });
  expectSameChemistry(host.document(), clone);
  await expectHistory(host, { past: 2, future: 0, undo: [undoStatus, SEED_UNDO_STATUS], redo: [SEED_REDO_STATUS, redoStatus] });
  await host.command("edit.undo");
  expect(host.status()).toBe(undoStatus);
  expect(host.document()).toEqual(armed.before);
}

/** C: the cancel restores the present and keeps both seeded entries. */
async function cancelEnding({ host, driver, clone }: Mounted, armed: Armed, seeded: Seeded) {
  await armed.gesture.cancel();
  expectReleased(host, 1, "release");
  const state = readState(host);
  expect(state.document).toEqual(armed.before);
  expect(state.dirty).toBe(true);
  expect(state.canUndo).toBe(true);
  expect(state.canRedo).toBe(true);
  // A cancel clears the resize readout at once; only a release leaves it on its timer.
  if (driver.id === "resize-molecule") expect(host.container.querySelector(RESIZE_READOUT)).toBeNull();
  expectSameChemistry(host.document(), clone);
  await expectHistory(host, { past: 1, future: 1, undo: [SEED_UNDO_STATUS], redo: [SEED_REDO_STATUS] });
  await seededFuture(host, seeded);
}

/** R then A for a seeded resize-molecule hold. */
function refusedThenReleased(platform: Platform, trigger: Trigger) {
  return mount("resize-molecule", platform, async mounted => {
    await seed(mounted.host);
    const armed = await arm(mounted.host, mounted.driver);
    await triggerRefused(mounted.host, mounted.driver, armed, trigger);
    await releaseEnding(mounted, armed);
  });
}

/** R then C for a seeded resize-molecule hold. */
function refusedThenCanceled(platform: Platform, trigger: Trigger) {
  return mount("resize-molecule", platform, async mounted => {
    const seeded = await seed(mounted.host);
    const armed = await arm(mounted.host, mounted.driver);
    await triggerRefused(mounted.host, mounted.driver, armed, trigger);
    await cancelEnding(mounted, armed, seeded);
  });
}

/** Proves the held resizer at its preview before the trigger; returns it. */
function heldResizer(host: Host, armed: Armed): HTMLElement {
  const resizer = columnResizer(host);
  expect(armed.owner).toBe(resizer);
  expect(resizer.style.left).toBe("137px");
  expect(tableColumns(host.document())[0].width).toEqual({ mode: "fixed", px: 100 });
  return resizer;
}

/**
 * The table ending: the resizer still holds the pointer, and its pointerup commits from the table it
 * started on. The pointerup goes through the driver's release (to the owner at x 240, then a frame
 * flush): the resizer's own window capture-phase pointerup listener stops propagation, so a witness
 * on the host container never sees it; the implicit drop on the resizer shows where it landed.
 */
async function tableEnding({ host, clone }: Mounted, armed: Armed, resizer: HTMLElement, past: number) {
  expect(resizer.style.left).toBe("137px");
  expect(expectHeld(host, 1, "handle")).toBe(resizer);
  expect(armed.gesture.end).toEqual({ x: 240, y: 100 });
  await armed.gesture.release();
  expect(expectReleased(host, 1, "pointerup")).toBe(resizer);
  const state = readState(host);
  expect(state.status).toBe("Resize column");
  const columns = tableColumns(state.document);
  expect(columns[0].width).toEqual({ mode: "fixed", px: 140 });
  expect(columns[1].width).toEqual({ mode: "fixed", px: 110 });
  expect(state.document.pages[0].layout).toEqual(armed.before.pages[0].layout);
  expect(state.canRedo).toBe(false);
  expect(state.dirty).toBe(true);
  expectSameChemistry(state.document, clone);
  await expectHistory(host, { past, future: 0, undo: ["Undid Resize column"], redo: ["Redid Resize column"] });
}

/** The table column drag under a Redo trigger: Redo is refused, then the release commits. */
function tableRedoRefused(platform: Platform, trigger: Trigger) {
  return mount("table-column-drag", platform, async mounted => {
    const { host, driver } = mounted;
    await seed(host);
    const armed = await arm(host, driver);
    const resizer = heldResizer(host, armed);
    // Regression for undo-drag-guard-coverage-gaps: Redo leaves the live table hold and both stacks intact.
    await triggerRefused(host, driver, armed, trigger);
    await tableEnding(mounted, armed, resizer, 2);
  });
}

describe("held Redo by command", () => {
  it("held Redo is refused and both stacks stay: resize-molecule on macos", () => refusedThenReleased("macos", redoCommand));

  it("held Redo is refused and both entries survive a cancel: resize-molecule on linux", () => refusedThenCanceled("linux", redoCommand));

  it("held Redo is refused and both stacks stay: marquee on windows", () => mount("marquee", "windows", async mounted => {
    const { host, driver, clone } = mounted;
    const seeded = await seed(host);
    const armed = await arm(host, driver);
    await triggerRefused(host, driver, armed, redoCommand);
    await armed.gesture.release();
    expectReleased(host, 1, "release");
    driver.checkRelease(host, armed.before, armed.gesture);
    expect(readState(host).canRedo).toBe(true);
    expectSameChemistry(host.document(), clone);
    await expectHistory(host, { past: 1, future: 1, undo: [SEED_UNDO_STATUS], redo: [SEED_REDO_STATUS] });
    await seededFuture(host, seeded);
  }));

  it("table-column-drag: Redo is refused during the drag (undo-drag-guard-coverage-gaps, fixed)", () => tableRedoRefused("linux", redoCommand));
});

describe.each(SESSION_PLATFORMS)("on %s", platform => {
  describe("held Undo key", () => {
    it("held Undo key is refused: resize-molecule", () => refusedThenReleased(platform, undoKey));

    it("held Undo key is refused and both entries survive a cancel: resize-molecule", () => refusedThenCanceled(platform, undoKey));

    it("table-column-drag: the Undo key is refused during the drag (undo-drag-guard-coverage-gaps, fixed)", () =>
      mount("table-column-drag", platform, async mounted => {
        const { host, driver } = mounted;
        await seed(host);
        const armed = await arm(host, driver);
        const resizer = heldResizer(host, armed);
        // Regression for undo-drag-guard-coverage-gaps on the platform's Undo key path.
        await triggerRefused(host, driver, armed, undoKey);
        await tableEnding(mounted, armed, resizer, 2);
      }));

    it("polyline-draw: the live path finish clears Redo and Undo removes the path in one step (polyline-finish-restores-undone-object, fixed)", () =>
      mount("polyline-draw", platform, async ({ host, driver }) => {
        await seed(host);
        const armed = await arm(host, driver);
        // Regression for polyline-finish-restores-undone-object on macOS and Windows key paths.
        await undoKey(host);
        expect(host.status()).toBe(SEED_UNDO_STATUS);
        expect(host.document().pages[0].layout.orientation).toBe("portrait");
        expect(host.canRedo()).toBe(true);
        await armed.gesture.release();
        const finished = host.document();
        expect(finished.pages[0].layout.orientation).toBe("portrait");
        expect(finished.pages[0].objects).toHaveLength(1);
        expect(host.canRedo()).toBe(false);
        await redoKey(host);
        expect(host.status()).toBe("Selection: click object or canvas; drag moves or selects; choose another tool");
        expect(host.document()).toBe(finished);
        expect(host.document().pages[0].objects).toHaveLength(1);
        await undoKey(host);
        expect(host.status()).toBe(SEED_UNDO_STATUS);
        expect(host.document().pages[0].objects).toEqual([]);
        expect(host.document().pages[0].layout.orientation).toBe("portrait");
        expect(host.canUndo()).toBe(false);
        expect(host.canRedo()).toBe(true);
      }));

    it("bond-draw on an empty history: the Undo and Redo keys are unclaimed and show nothing (undo-drag-guard-coverage-gaps, defect, pinned)", () =>
      mount("bond-draw", platform, async ({ host, driver, clone }) => {
        const armed = await arm(host, driver);
        const r = readState(host);
        const chord: KeyboardEventInit = platform === "macos" ? { metaKey: true } : { ctrlKey: true };
        const keys: Array<[string, KeyboardEventInit]> = [["z", chord], ["z", { ...chord, shiftKey: true }]];
        if (platform !== "macos") keys.push(["y", { ctrlKey: true }]);
        // Pinned defect undo-drag-guard-coverage-gaps: fixing package not yet assigned flips this on purpose.
        for (const [key, init] of keys) {
          focusCanvas(host);
          expect(await keyWitnessed(host, key, init)).toEqual({ defaultPrevented: false });
          const state = readState(host);
          expect(state).toEqual(r);
          expect(state.document).toBe(r.document);
          expect(expectHeld(host, 1, "object")).toBe(armed.owner);
        }
        await host.command("edit.undo");
        expect(host.status()).toBe(HELD_GESTURE_UNDO_STATUS);
        await armed.gesture.release();
        expect(host.status()).toBe("Placed freeform carbon bond; molecule has 7 atoms");
        expectReleased(host, 1, "release");
        const benzene = onlyMolecule(clone);
        expectSameChemistry(host.document(), clone, { changed: [benzene.id] });
        const baseline = moleculeIdentity(clone, benzene.id);
        const after = moleculeIdentity(host.document(), benzene.id);
        expect(after.atoms).toEqual([...baseline.atoms,
          { id: "atom_007", element: "C", formalCharge: 0, isotope: undefined, markRadicals: 0 }]);
        expect(after.bonds).toEqual([...baseline.bonds,
          { id: "bond_007", order: "single", fromAtomId: "atom_001", toAtomId: "atom_007" }]);
        expect(graph(onlyMolecule(host.document()))).toBe(canonical("Cc1ccccc1"));
        await expectHistory(host, { past: 1, future: 0, undo: ["Undid Add Bond"], redo: ["Redid Add Bond"] });
      }));
  });

  describe("held Redo key", () => {
    it("held Redo key is refused: resize-molecule", () => refusedThenReleased(platform, redoKey));

    it("held Redo key is refused and both entries survive a cancel: resize-molecule", () => refusedThenCanceled(platform, redoKey));

    if (platform !== "macos") {
      it("held Ctrl+Y is refused: resize-molecule", () => refusedThenReleased(platform, ctrlY));

      it("held Ctrl+Y is refused and both entries survive a cancel: resize-molecule", () => refusedThenCanceled(platform, ctrlY));
    }

    it("table-column-drag: the Redo key is refused during the drag (undo-drag-guard-coverage-gaps, fixed)", () => tableRedoRefused(platform, redoKey));
  });
});

// A menu write while a gesture is held: File > Page Setup > Orientation > Landscape. Owner decision 2
// (2026-12-04, F-undo-write-mid-drag) refuses it during every held gesture with "Finish or cancel the
// current drag first": the drawing, both stacks and the hold stay as they were, and the release then
// commits exactly the gesture as one Undo step. (A write that still lands by another route, a plugin or
// the assistant, is decision 3's, in heldGestureKeys.dom.test.tsx and MainWindow.heldPressWrite.dom.test.tsx.)
// The polyline path is not a held gesture and has its own live-document finish row.

type State = ReturnType<typeof readState>;

const LANDSCAPE_STATUS = "Page orientation: Landscape";
const ROTATE_READOUT = '[data-rotate-readout="true"]';
const FREEHAND_PATH = "[data-freehand-art-preview-path]";
const CORNER_READOUT = '[data-graphic-corner-radius-readout="true"]';

function objectsOf(document: ChemDraftDocument) {
  return document.pages.map(page => page.objects);
}

/** Decision 2: the menu write during the hold is refused, and the drawing, both stacks and the hold are as they were. */
async function landscapeRefusedDuringHold(host: Host, driver: Driver, armed: Armed): Promise<State> {
  const prior = readState(host);
  await host.command("page.setOrientation.landscape");
  const state = readState(host);
  expect(state.status).toBe(HELD_GESTURE_UNDO_STATUS);
  expect(state.document).toBe(prior.document);
  expect(state.document.pages[0].layout.orientation).toBe("portrait");
  expect(state.canUndo).toBe(prior.canUndo);
  expect(state.canRedo).toBe(prior.canRedo);
  expect(state.dirty).toBe(prior.dirty);
  expect(expectHeld(host, 1, driver.captureOwnerKind)).toBe(armed.owner);
  return state;
}

/**
 * After a refused menu write, the release commits exactly the gesture, still portrait: one Undo step back
 * to the drawing before the hold for a gesture that writes, none for one that does not.
 */
async function releaseIsTheGestureOnly({ host, driver }: Mounted, armed: Armed, check = true): Promise<State> {
  await armed.gesture.release();
  expectReleased(host, 1, "release");
  if (check) driver.checkRelease(host, armed.before, armed.gesture);
  const released = readState(host);
  expect(released.document.pages[0].layout.orientation).toBe("portrait");
  expect(released.canRedo).toBe(false);
  if (!driver.writesOnRelease) {
    expect(released.canUndo).toBe(false);
    return released;
  }
  const undoStatus = driver.undoStatus;
  const redoStatus = driver.redoStatus;
  if (!undoStatus || !redoStatus) throw new Error(`${driver.id} has no write statuses.`);
  expect(released.dirty).toBe(true);
  await expectHistory(host, { past: 1, future: 0, undo: [undoStatus], redo: [redoStatus] });
  await host.command("edit.undo");
  expect(host.status()).toBe(undoStatus);
  expect(host.document()).toEqual(armed.before);
  expect(host.document().pages[0].layout.orientation).toBe("portrait");
  expect(host.canUndo()).toBe(false);
  return released;
}

/** The menu write during the hold: one unlabeled entry, landscape and unsaved; returns the state right after it. */
async function landscapeDuringHold(host: Host): Promise<State> {
  await host.command("page.setOrientation.landscape");
  const w = readState(host);
  expect(w.status).toBe(LANDSCAPE_STATUS);
  expect(w.document.pages[0].layout.orientation).toBe("landscape");
  expect(w.canUndo).toBe(true);
  expect(w.canRedo).toBe(false);
  expect(w.dirty).toBe(true);
  return w;
}

function freehandPath(host: Host): Element {
  const paths = host.container.querySelectorAll(FREEHAND_PATH);
  expect(paths).toHaveLength(1);
  return paths[0];
}

function cornerRadius(document: ChemDraftDocument) {
  const graphic = document.pages[0].objects.find(object => object.type === "graphic");
  if (graphic?.type !== "graphic") throw new Error("Expected a graphic.");
  return graphic.data.cornerRadiusPx;
}

function cornerReadout(host: Host): string | null {
  const readout = host.container.querySelector(CORNER_READOUT);
  expect(readout).not.toBeNull();
  return readout?.textContent ?? null;
}

describe("menu command during a hold", () => {
  it("rotate-molecule: a menu command is refused and the release records only the rotation (undo-write-mid-drag, fixed by decision 2)", () =>
    mount("rotate-molecule", "macos", async mounted => {
      const { host, driver, clone } = mounted;
      const armed = await arm(host, driver);
      expect(host.container.querySelector(ROTATE_READOUT)).not.toBeNull();
      await landscapeRefusedDuringHold(host, driver, armed);
      expect(objectsOf(host.document())).toEqual(objectsOf(armed.held));
      expect(objectsOf(host.document())).not.toEqual(objectsOf(armed.before));
      expect(host.container.querySelector(ROTATE_READOUT)).not.toBeNull();
      expectSameChemistry(host.document(), clone);
      const released = await releaseIsTheGestureOnly(mounted, armed);
      expectSameChemistry(released.document, clone);
      expectSameChemistry(host.document(), clone);
    }));

  it("placement-bond-on-page: a menu command is refused and the release adds the bond as one step (write-during-held-bond-commits-preview, fixed by decision 2)", () =>
    mount("placement-bond-on-page", "windows", async mounted => {
      const { host, driver, clone } = mounted;
      const armed = await arm(host, driver);
      const original = onlyMolecule(clone);
      await landscapeRefusedDuringHold(host, driver, armed);
      expect(objectsOf(host.document())).toEqual(objectsOf(armed.held));
      const released = await releaseIsTheGestureOnly(mounted, armed);
      const placements: Array<[string, ChemDraftDocument]> = [["release", released.document]];
      await host.command("edit.redo");
      expect(host.status()).toBe(driver.redoStatus);
      placements.push(["redo", host.document()]);
      for (const [label, document] of placements) {
        expect(document.pages[0].layout.orientation, label).toBe("portrait");
        const added = expectSameChemistry(document, clone, { added: 1 });
        const objects = document.pages[0].objects;
        expect(objects, label).toHaveLength(2);
        expect(objects[0], label).toEqual(original);
        const molecule = objects[1];
        if (molecule.type !== "molecule") throw new Error(`Expected the placed molecule at ${label}.`);
        expect(added, label).toEqual([molecule.id]);
        expect(document.selection.objectIds, label).toEqual([molecule.id]);
        const identity = moleculeIdentity(document, molecule.id);
        expect(identity.atoms, label).toEqual([
          { id: "atom_001", element: "C", formalCharge: 0, isotope: undefined, markRadicals: 0 },
          { id: "atom_002", element: "C", formalCharge: 0, isotope: undefined, markRadicals: 0 }]);
        expect(identity.bonds, label).toEqual([{ id: "bond_001", order: "single", fromAtomId: "atom_001", toAtomId: "atom_002" }]);
        expect(molecule.atoms[0].x, label).toBeCloseTo(500, 6);
        expect(molecule.atoms[0].y, label).toBeCloseTo(400, 6);
        expect(molecule.atoms[1].x, label).toBeCloseTo(500 + 22 * Math.cos(Math.PI / 6), 6);
        expect(molecule.atoms[1].y, label).toBeCloseTo(411, 6);
        expect(graph(molecule), label).toBe(canonical("CC"));
      }
    }));

  it("object-drag-graphic: a menu command is refused and the move goes on (undo-write-mid-drag, fixed by decision 2)", () =>
    mount("object-drag-graphic", "linux", async mounted => {
      const { host, driver, clone } = mounted;
      const armed = await arm(host, driver);
      await landscapeRefusedDuringHold(host, driver, armed);
      expect(objectsOf(host.document())).toEqual(objectsOf(armed.before));
      expectSameChemistry(host.document(), clone);
      await releaseIsTheGestureOnly(mounted, armed);
      expectQuiet(host, { absent: ['[data-art-transform-preview="true"]'] });
      expectSameChemistry(host.document(), clone);
    }));

  it("bond-draw: a menu command is refused and the release adds only the bond (undo-write-mid-drag, fixed by decision 2)", () =>
    mount("bond-draw", "macos", async mounted => {
      const { host, driver, clone } = mounted;
      const armed = await arm(host, driver);
      await landscapeRefusedDuringHold(host, driver, armed);
      expect(objectsOf(host.document())).toEqual(objectsOf(armed.held));
      expectSameChemistry(host.document(), clone);
      await armed.gesture.release();
      const released = readState(host);
      expect(released.status).toBe("Placed freeform carbon bond; molecule has 7 atoms");
      expect(released.document.pages[0].layout.orientation).toBe("portrait");
      expectReleased(host, 1, "release");
      const benzene = onlyMolecule(clone);
      expectSameChemistry(released.document, clone, { changed: [benzene.id] });
      const baseline = moleculeIdentity(clone, benzene.id);
      const after = moleculeIdentity(released.document, benzene.id);
      expect(after.atoms).toEqual([...baseline.atoms,
        { id: "atom_007", element: "C", formalCharge: 0, isotope: undefined, markRadicals: 0 }]);
      expect(after.bonds).toEqual([...baseline.bonds,
        { id: "bond_007", order: "single", fromAtomId: "atom_001", toAtomId: "atom_007" }]);
      expect(graph(onlyMolecule(released.document))).toBe(canonical("Cc1ccccc1"));
      await expectHistory(host, { past: 1, future: 0, undo: ["Undid Add Bond"], redo: ["Redid Add Bond"] });
      await host.command("edit.undo");
      const undone = readState(host);
      expect(undone.status).toBe("Undid Add Bond");
      expect(undone.document).toEqual(armed.before);
      expect(undone.document.pages[0].layout.orientation).toBe("portrait");
      expect(undone.canUndo).toBe(false);
      expectSameChemistry(undone.document, clone);
    }));

  it("polyline-draw: the finish keeps a menu command made during the path (polyline-finish-restores-undone-object, fixed)", () =>
    mount("polyline-draw", "windows", async ({ host, driver, clone }) => {
      const armed = await arm(host, driver);
      // Regression for polyline-finish-restores-undone-object: the path is added to the menu command's document.
      const w = await landscapeDuringHold(host);
      expectHeld(host, 1, "none");
      expect(host.container.querySelector('[data-polyline-art-preview-layer="true"]')).not.toBeNull();
      expectSameChemistry(w.document, clone);
      await armed.gesture.release();
      expectHeld(host, 1, "none");
      const released = readState(host);
      const objects = released.document.pages[0].objects;
      expect(objects).toHaveLength(1);
      const polyline = objects[0];
      if (polyline.type !== "graphic") throw new Error("Expected the polyline.");
      expect(polyline.data.artPathKind).toBe("polyline");
      expect(released.document.pages[0].layout.orientation).toBe("landscape");
      expect(released.canUndo).toBe(true);
      expect(released.canRedo).toBe(false);
      expectSameChemistry(released.document, clone);
      await expectHistory(host, { past: 2, future: 0, undo: [SEED_UNDO_STATUS, SEED_UNDO_STATUS], redo: [SEED_REDO_STATUS, SEED_REDO_STATUS] });
      await host.command("edit.undo");
      expect(host.status()).toBe(SEED_UNDO_STATUS);
      expect(objectsOf(host.document())).toEqual([[]]);
      expect(host.document().pages[0].layout.orientation).toBe("landscape");
      await host.command("edit.undo");
      const undone = readState(host);
      expect(undone.document.pages[0].layout.orientation).toBe("portrait");
      expect(undone.canUndo).toBe(false);
      expectSameChemistry(undone.document, clone);
    }));

  it("marquee: a menu command is refused and the drag goes on (undo-write-mid-drag, fixed by decision 2)", () =>
    mount("marquee", "linux", async mounted => {
      const { host, driver, clone } = mounted;
      const armed = await arm(host, driver);
      await landscapeRefusedDuringHold(host, driver, armed);
      expect(host.document()).toBe(armed.held);
      expectSameChemistry(host.document(), clone);
      const released = await releaseIsTheGestureOnly(mounted, armed);
      expectSameChemistry(released.document, clone);
    }));
});

describe("a refused menu command leaves the held drag painting", () => {
  it("freehand: a menu command is refused and the stroke goes on (undo-write-mid-drag, fixed by decision 2)", () =>
    mount("freehand", "macos", async mounted => {
      const { host, driver, clone } = mounted;
      const armed = await arm(host, driver);
      const path = freehandPath(host);
      expect(path.getAttribute("d")).toBe("M 180 180 L 214 196 L 252 178");
      expect(path.getAttribute("data-active")).toBe("true");
      const painted = await sendToOwnerWitnessed(host, "pointermove", { x: 266, y: 190 }, 1, { pressure: 0.5 });
      expect(painted.target).toBe(host.page());
      await host.flushFrames();
      const extended = "M 180 180 L 214 196 L 252 178 L 266 190";
      expect(freehandPath(host).getAttribute("d")).toBe(extended);
      await landscapeRefusedDuringHold(host, driver, armed);
      expect(freehandPath(host).getAttribute("d")).toBe(extended);
      expect(freehandPath(host).getAttribute("data-active")).toBe("true");
      expectSameChemistry(host.document(), clone);
      const more = await sendToOwnerWitnessed(host, "pointermove", { x: 280, y: 200 }, 1, { pressure: 0.5 });
      expect(more.target).toBe(host.page());
      await host.flushFrames();
      expect(freehandPath(host).getAttribute("d")).toBe(`${extended} L 280 200`);
      const released = await releaseIsTheGestureOnly(mounted, armed, false);
      const graphic = released.document.pages[0].objects[0];
      expect(released.document.pages[0].objects).toHaveLength(1);
      if (graphic?.type !== "graphic") throw new Error("Expected the stroke.");
      expect(graphic.data.artPathKind).toBe("freehand");
      expect(graphic.data.freehandPoints?.slice(0, 5)).toEqual([
        { x: 180, y: 180, pressure: 0.2 }, { x: 214, y: 196, pressure: 0.9 }, { x: 252, y: 178, pressure: 0.45 },
        { x: 266, y: 190, pressure: 0.5 }, { x: 280, y: 200, pressure: 0.5 }]);
      expectSameChemistry(released.document, clone);
    }));

  it("corner-radius: a menu command is refused and the release records the radius (undo-write-mid-drag, fixed by decision 2)", () =>
    mount("corner-radius", "windows", async mounted => {
      const { host, driver, clone } = mounted;
      const armed = await arm(host, driver);
      expect(cornerRadius(armed.held)).toBe(20);
      expect(cornerReadout(host)).toBe("Radius: 20 px");
      await landscapeRefusedDuringHold(host, driver, armed);
      expect(cornerRadius(host.document())).toBe(20);
      expect(cornerReadout(host)).toBe("Radius: 20 px");
      expectSameChemistry(host.document(), clone);
      const released = await releaseIsTheGestureOnly(mounted, armed);
      expect(cornerRadius(released.document)).toBe(20);
      expectSameChemistry(released.document, clone);
      expect(cornerRadius(host.document())).toBe(cornerRadius(armed.before));
    }));
});
