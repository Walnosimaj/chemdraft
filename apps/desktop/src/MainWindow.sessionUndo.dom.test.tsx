// @vitest-environment jsdom
// Undo by command while a gesture is held, for every session driver: refused with the held-gesture status
// for the guarded families (both seeded history entries survive the release or the cancel), and carried
// out for the path draw and a lasso press, with what each leaves behind. The table column hold is guarded
// from its press through its release. The platform is passed in as shortcutPlatform; Undo has no platform branch.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Molecule } from "openchemlib";
import {
  moleculeToMolfileV2000,
  type ChemDraftDocument,
  type GraphicObject,
  type MoleculeObject,
  type TableObject
} from "@chemdraft/chem-core";
import { stereoPerceptionMolfile } from "@chemdraft/document-workflow-core";
import { ensureRdkit, resetRdkitForTesting } from "../../../packages/rdkit-adapter/src/conformer";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { inspectStructureInWorker } from "./depiction2d/identityInspect";
import { createPhase4Document, insertNativeArtGraphicObject } from "./documentWorkflow";
import {
  ALL_SESSION_DRIVERS,
  HELD_GESTURE_UNDO_STATUS,
  SESSION_PLATFORMS,
  moleculeIdentity,
  sessionDriver
} from "./testSupport/sessionDrivers";
import {
  expectHeld,
  expectHistory,
  expectQuiet,
  expectReleased,
  expectSameChemistry,
  readState,
  sendToOwnerWitnessed,
  withSessionHost
} from "./testSupport/sessionAssertions";

type Platform = typeof SESSION_PLATFORMS[number];
type Driver = ReturnType<typeof sessionDriver>;
type Host = Parameters<Driver["begin"]>[0];
type Gesture = Awaited<ReturnType<Driver["begin"]>>;
type IdentityAtom = ReturnType<typeof moleculeIdentity>["atoms"][number];
type IdentityBond = ReturnType<typeof moleculeIdentity>["bonds"][number];

interface Seeded { start: ChemDraftDocument; landscape: ChemDraftDocument; portrait: ChemDraftDocument }
interface Armed { before: ChemDraftDocument; gesture: Gesture; owner: Element | undefined; held: ChemDraftDocument }

const UNDID = "Undid last document change";
const REDID = "Redid document change";
const POLYLINE_STATUS = "Selection: click object or canvas; drag moves or selects; choose another tool";
const RESIZE_READOUT = '[data-object-resize-readout="true"]';
const POLYLINE_PREVIEW = '[data-polyline-art-preview-layer="true"]';
const LASSO_SURFACE = ".selection-lasso-surface";

beforeAll(async () => { installDomRdkitLoader(); await ensureRdkit(); });
afterAll(() => resetRdkitForTesting());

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

function moleculeOf(document: ChemDraftDocument, id: string): MoleculeObject {
  const found = document.pages.flatMap(page => page.objects).find(object => object.id === id);
  if (!found || found.type !== "molecule") throw new Error(`Expected molecule ${id}.`);
  return found;
}

function onlyMoleculeId(document: ChemDraftDocument): string {
  const molecules = document.pages.flatMap(page => page.objects).filter(object => object.type === "molecule");
  expect(molecules).toHaveLength(1);
  return molecules[0].id;
}

function graphics(document: ChemDraftDocument): GraphicObject[] {
  return document.pages.flatMap(page => page.objects).filter((object): object is GraphicObject => object.type === "graphic");
}

function tables(document: ChemDraftDocument): TableObject[] {
  return document.pages.flatMap(page => page.objects).filter((object): object is TableObject => object.type === "table");
}

function newCarbon(id: string): IdentityAtom {
  return { id, element: "C", formalCharge: 0, isotope: undefined, markRadicals: 0 };
}

function singleBond(id: string, fromAtomId: string, toAtomId: string): IdentityBond {
  return { id, order: "single", fromAtomId, toAtomId };
}

/** Form Q: an open polyline from (160,140) to (220,168), whose id was not among `previousIds`. */
function expectFormQ(graphic: GraphicObject, previousIds: string[]) {
  expect(previousIds).not.toContain(graphic.id);
  expect(graphic.data.artPathKind).toBe("polyline");
  expect(graphic.data.pathClosed).toBe(false);
  expect(graphic.data.pathNodes).toEqual([{ point: { x: 160, y: 140 } }, { point: { x: 220, y: 168 } }]);
}

async function mount(id: string, platform: Platform,
  run: (host: Host, driver: Driver, clone: ChemDraftDocument) => Promise<void>): Promise<void> {
  const driver = sessionDriver(id);
  const fixture = driver.document();
  const clone = structuredClone(fixture);
  await withSessionHost({ document: fixture, platform, tool: driver.tool }, async host => {
    expect(readState(host).tabId).toBe("initial");
    expect(objectIds(host.document())).toEqual(objectIds(clone));
    await run(host, driver, clone);
    expect(host.captures.foreignReleases).toEqual([]);
  });
}

async function seed(host: Host): Promise<Seeded> {
  const start = host.document();
  await host.command("page.setOrientation.landscape");
  const landscape = host.document();
  await host.command("page.setOrientation.portrait");
  const portrait = host.document();
  await host.command("edit.undo");
  const state = readState(host);
  expect(state.status).toBe(UNDID);
  expect(state.document).toEqual(landscape);
  expect(state.document.pages[0].layout.orientation).toBe("landscape");
  expect(state.canUndo).toBe(true);
  expect(state.canRedo).toBe(true);
  expect(state.dirty).toBe(true);
  return { start, landscape, portrait };
}

/**
 * The seed's start document is present again: portrait, as the seeded portrait write. The two differ only
 * in `updatedAt` when the fixture was built with raw patches, which stamp the real time.
 */
function expectPortraitStart(document: ChemDraftDocument, seeded: Seeded) {
  expect(document).toEqual(seeded.start);
  expect(document.pages[0].layout).toEqual(seeded.portrait.pages[0].layout);
  expect(document.pages[0].layout.orientation).toBe("portrait");
}

async function arm(host: Host, driver: Driver): Promise<Armed> {
  await driver.prepare?.(host);
  const before = host.document();
  const gesture = await driver.begin(host, { tabId: "initial", pointerId: 1 });
  const owner = expectHeld(host, 1, driver.captureOwnerKind);
  if (driver.previewSelector) expect(host.container.querySelector(driver.previewSelector), driver.previewSelector).not.toBeNull();
  if (driver.previewsInDocument) expect(host.document()).not.toEqual(before);
  else expect(host.document()).toEqual(before);
  return { before, gesture, owner, held: host.document() };
}

/** The trigger and R: Undo by command, refused, read before any walk. */
async function undoRefused(host: Host, driver: Driver, armed: Armed) {
  const prior = readState(host);
  await host.command("edit.undo");
  const state = readState(host);
  expect(state.status).toBe(HELD_GESTURE_UNDO_STATUS);
  expect(state.document).toBe(armed.held);
  expect(state.canUndo).toBe(prior.canUndo);
  expect(state.canRedo).toBe(prior.canRedo);
  expect(state.dirty).toBe(prior.dirty);
  expect(expectHeld(host, 1, driver.captureOwnerKind)).toBe(armed.owner);
  if (driver.previewSelector) expect(host.container.querySelector(driver.previewSelector), driver.previewSelector).not.toBeNull();
}

/** Chemistry at a release ending, against the fixture's clone. */
async function releaseChemistry(host: Host, driver: Driver, clone: ChemDraftDocument) {
  const document = host.document();
  if (driver.id === "bond-draw" || driver.id === "placement-chain-on-atom" || driver.id === "eraser-sweep") {
    const id = onlyMoleculeId(clone);
    expectSameChemistry(document, clone, { changed: [id] });
    const original = moleculeIdentity(clone, id);
    const released = moleculeIdentity(document, id);
    if (driver.id === "bond-draw") {
      expect(released.atoms).toEqual([...original.atoms, newCarbon("atom_007")]);
      expect(released.bonds).toEqual([...original.bonds, singleBond("bond_007", "atom_001", "atom_007")]);
      expect(graph(moleculeOf(document, id))).toBe(canonical("Cc1ccccc1"));
    } else if (driver.id === "placement-chain-on-atom") {
      const added = [7, 8, 9, 10, 11, 12].map(n => `${n}`.padStart(3, "0"));
      expect(released.atoms).toEqual([...original.atoms, ...added.map(n => newCarbon(`atom_${n}`))]);
      expect(released.bonds).toEqual([...original.bonds, ...added.map((n, index) =>
        singleBond(`bond_${n}`, index === 0 ? "atom_002" : `atom_${added[index - 1]}`, `atom_${n}`))]);
      expect(graph(moleculeOf(document, id))).toBe(canonical("CCCCCCc1ccccc1"));
    } else {
      expect(original.atoms).toHaveLength(26);
      expect(released.atoms).toEqual(original.atoms);
      expect(original.bonds.find(bond => bond.id === "bond_013")).toEqual(singleBond("bond_013", "atom_013", "atom_014"));
      expect(released.bonds).toEqual(original.bonds.filter(bond => bond.id !== "bond_013"));
      const module = await ensureRdkit();
      const actual = inspectStructureInWorker(module, stereoPerceptionMolfile(moleculeOf(document, id)));
      const expected = inspectStructureInWorker(module, "CCCCCCCCCCCCC.CCCCCCCCCCCCC");
      expect(actual.valid).toBe(true);
      expect(expected.valid).toBe(true);
      if (!actual.valid || !expected.valid) throw new Error("Expected valid structures.");
      expect(actual.canonicalSmiles).toBe(expected.canonicalSmiles);
    }
  } else if (driver.id === "placement-bond-on-page") {
    const added = expectSameChemistry(document, clone, { added: 1 });
    const identity = moleculeIdentity(document, added[0]);
    expect(identity.atoms).toEqual([newCarbon("atom_001"), newCarbon("atom_002")]);
    expect(identity.bonds).toEqual([singleBond("bond_001", "atom_001", "atom_002")]);
    expect(graph(moleculeOf(document, added[0]))).toBe(canonical("CC"));
  } else {
    expectSameChemistry(document, clone);
  }
}

/** F: Redo to the seeded portrait write and Undo back. */
async function redoAndBack(host: Host, seeded: Seeded) {
  const present = host.document();
  await host.command("edit.redo");
  expect(host.status()).toBe(REDID);
  expect(host.document()).toEqual(seeded.portrait);
  await host.command("edit.undo");
  expect(host.status()).toBe(UNDID);
  expect(host.document()).toEqual(present);
}

/** A: the release ending, read before any walk, then the history it leaves. */
async function releaseEnding(host: Host, driver: Driver, armed: Armed, clone: ChemDraftDocument, seeded: Seeded,
  readoutHeld: boolean) {
  await armed.gesture.release();
  if (readoutHeld) expect(host.container.querySelector(RESIZE_READOUT), RESIZE_READOUT).not.toBeNull();
  expectReleased(host, 1, driver.id === "mechanism-handle" ? "pointerup" : "release");
  driver.checkRelease(host, armed.before, armed.gesture);
  const state = readState(host);
  expect(state.dirty).toBe(true);
  expect(state.canUndo).toBe(true);
  expect(state.canRedo).toBe(!driver.writesOnRelease);
  expectQuiet(host, { absent: driver.previewSelector ? [driver.previewSelector] : [], readouts: "ignore" });
  await releaseChemistry(host, driver, clone);
  if (driver.writesOnRelease) {
    await expectHistory(host, { past: 2, future: 0, undo: [driver.undoStatus ?? "", UNDID], redo: [REDID, driver.redoStatus ?? ""] });
  } else {
    await expectHistory(host, { past: 1, future: 1, undo: [UNDID], redo: [REDID] });
    await redoAndBack(host, seeded);
  }
}

/** C: the cancel ending, read before any walk, then the history it leaves. */
async function cancelEnding(host: Host, driver: Driver, armed: Armed, clone: ChemDraftDocument, seeded: Seeded) {
  await armed.gesture.cancel();
  expectReleased(host, 1, driver.cancelCapture === "implicit" ? "pointercancel" : "release");
  const state = readState(host);
  expect(state.document).toEqual(armed.before);
  expect(state.dirty).toBe(true);
  expect(state.canUndo).toBe(true);
  expect(state.canRedo).toBe(true);
  expectQuiet(host, { absent: driver.previewSelector ? [driver.previewSelector] : [], readouts: "ignore" });
  expectSameChemistry(host.document(), clone);
  await expectHistory(host, { past: 1, future: 1, undo: [UNDID], redo: [REDID] });
  await redoAndBack(host, seeded);
}

describe("held Undo by command, per family", () => {
  ALL_SESSION_DRIVERS.forEach((listed, index) => {
    const platform = SESSION_PLATFORMS[index % 3];

    if (listed.holdsUndo) {
      it(`held Undo is refused and both stacks stay: ${listed.id} on ${platform}`, () =>
        mount(listed.id, platform, async (host, driver, clone) => {
          const readoutHeld = driver.id === "resize-molecule" || driver.id === "resize-graphic";
          const seeded = await seed(host);
          const armed = await arm(host, driver);
          if (readoutHeld) expect(host.container.querySelector(RESIZE_READOUT), RESIZE_READOUT).not.toBeNull();
          await undoRefused(host, driver, armed);
          if (readoutHeld) expect(host.container.querySelector(RESIZE_READOUT), RESIZE_READOUT).not.toBeNull();
          await releaseEnding(host, driver, armed, clone, seeded, readoutHeld);
          if (driver.writesOnRelease) {
            await host.command("edit.undo");
            expect(host.status()).toBe(driver.undoStatus);
            expect(host.document()).toEqual(armed.before);
          }
          await host.command("edit.undo");
          const state = readState(host);
          expect(state.status).toBe(UNDID);
          expectPortraitStart(state.document, seeded);
          expect(state.canUndo).toBe(false);
          expect(state.canRedo).toBe(true);
          expectSameChemistry(host.document(), clone);
        }));
    }

    if (listed.id === "polyline-draw") {
      it("polyline-draw: Undo runs during the path and the finish keeps the live page layout but clears Redo (polyline-finish-restores-undone-object, fixed)", () =>
        mount(listed.id, platform, async (host, driver, clone) => {
          const seeded = await seed(host);
          const armed = await arm(host, driver);
          // Regression for polyline-finish-restores-undone-object: finish on the live document as an ordinary commit.
          await host.command("edit.undo");
          const undone = readState(host);
          expect(undone.status).toBe(UNDID);
          expectPortraitStart(undone.document, seeded);
          expect(undone.canUndo).toBe(false);
          expect(undone.canRedo).toBe(true);
          expect(host.container.querySelector(POLYLINE_PREVIEW)).not.toBeNull();
          expectHeld(host, 1, "none");

          await armed.gesture.release();
          expectQuiet(host, { absent: [POLYLINE_PREVIEW], readouts: "ignore" });
          const finished = readState(host);
          const drawn = graphics(finished.document);
          expect(drawn).toHaveLength(1);
          expectFormQ(drawn[0], objectIds(armed.held));
          expect(finished.document.pages[0].layout).toEqual(seeded.portrait.pages[0].layout);
          expect(finished.document.pages[0].layout.orientation).toBe("portrait");
          expect(finished.canUndo).toBe(true);
          expect(finished.canRedo).toBe(false);
          expect(finished.dirty).toBe(true);
          expect(finished.status).toBe(POLYLINE_STATUS);
          expectHeld(host, 1, "none");
          expectSameChemistry(host.document(), clone);
          await expectHistory(host, { past: 1, future: 0, undo: [UNDID], redo: [REDID] });
          await host.command("edit.redo");
          expect(host.status()).toBe("Nothing to redo");
          expect(host.document()).toEqual(finished.document);

          await host.command("edit.undo");
          const last = readState(host);
          expect(last.status).toBe(UNDID);
          expect(objectIds(last.document)).toEqual([]);
          expectPortraitStart(last.document, seeded);
          expect(last.canUndo).toBe(false);
          expect(last.canRedo).toBe(true);
        }));
    }

    if (listed.id === "table-column-drag") {
      it("table-column-drag: Undo is refused during the drag and works after release (undo-drag-guard-coverage-gaps, fixed)", () =>
        mount(listed.id, platform, async (host, driver, clone) => {
          const seeded = await seed(host);
          const armed = await arm(host, driver);
          const column = tables(host.document())[0].columns[0];
          const resizer = host.container.querySelector<HTMLElement>(`[data-table-column-resizer='${column.id}']`);
          if (!resizer) throw new Error("Expected the column resizer.");
          expect(resizer).toBe(armed.owner);
          expect(resizer.style.left).toBe("137px");
          expect(column.width).toEqual({ mode: "fixed", px: 100 });

          // Regression for undo-drag-guard-coverage-gaps: the table hold protects both history stacks.
          await undoRefused(host, driver, armed);
          expect(resizer.style.left).toBe("137px");

          expect(armed.gesture.end).toEqual({ x: 240, y: 100 });
          await armed.gesture.release();
          const committed = readState(host);
          expect(committed.status).toBe("Resize column");
          const table = tables(committed.document)[0];
          expect(table.columns[0].width).toEqual({ mode: "fixed", px: 140 });
          expect(table.columns[1].width).toEqual({ mode: "fixed", px: 110 });
          expect(committed.document.pages[0].layout).toEqual(seeded.landscape.pages[0].layout);
          expect(committed.document.pages[0].layout.orientation).toBe("landscape");
          expect(committed.canRedo).toBe(false);
          expect(committed.dirty).toBe(true);
          expect(expectReleased(host, 1, "pointerup")).toBe(resizer);
          expectSameChemistry(host.document(), clone);
          await expectHistory(host, { past: 2, future: 0,
            undo: ["Undid Resize column", UNDID], redo: [REDID, "Redid Resize column"] });

          await host.command("edit.undo");
          expect(host.status()).toBe("Undid Resize column");
          expect(tables(host.document())[0].columns[0].width).toEqual({ mode: "fixed", px: 100 });
        }));
    }
  });

  ALL_SESSION_DRIVERS.forEach((listed, index) => {
    if (!listed.holdsUndo || !listed.writesOnRelease || listed.id === "mechanism-handle") return;
    const platform = SESSION_PLATFORMS[index % 3];
    it(`held Undo is refused and both entries survive a cancel: ${listed.id} on ${platform}`, () =>
      mount(listed.id, platform, async (host, driver, clone) => {
        const seeded = await seed(host);
        const armed = await arm(host, driver);
        await undoRefused(host, driver, armed);
        await cancelEnding(host, driver, armed, clone, seeded);
      }));
  });

  it("polyline-draw: an object removed by Undo stays removed and the path finish clears Redo (polyline-finish-restores-undone-object, fixed)", () =>
    mount("polyline-draw", "windows", async (host, driver, clone) => {
      const first = await arm(host, driver);
      await first.gesture.release();
      expectQuiet(host, { absent: [POLYLINE_PREVIEW], readouts: "ignore" });
      const drawn = graphics(host.document());
      expect(drawn).toHaveLength(1);
      const p = drawn[0];
      expectFormQ(p, objectIds(first.held));
      expect(host.status()).toBe(POLYLINE_STATUS);

      await host.command("tool.art.polyline");
      const second = await arm(host, driver);
      // Regression for polyline-finish-restores-undone-object: the undone object stays out of the live base.
      await host.command("edit.undo");
      const undone = readState(host);
      expect(undone.status).toBe(UNDID);
      expect(objectIds(undone.document)).toEqual([]);
      expect(undone.canUndo).toBe(false);
      expect(undone.canRedo).toBe(true);
      expect(host.container.querySelector(POLYLINE_PREVIEW)).not.toBeNull();

      await second.gesture.release();
      expectQuiet(host, { absent: [POLYLINE_PREVIEW], readouts: "ignore" });
      const finished = readState(host);
      const drawnAfterFinish = graphics(finished.document);
      expect(drawnAfterFinish).toHaveLength(1);
      expect(drawnAfterFinish[0]).not.toBe(p);
      expectFormQ(drawnAfterFinish[0], []);
      expect(finished.canUndo).toBe(true);
      expect(finished.canRedo).toBe(false);
      expect(finished.dirty).toBe(true);
      expectHeld(host, 1, "none");
      expectSameChemistry(host.document(), clone);
      await expectHistory(host, { past: 1, future: 0, undo: [UNDID], redo: [REDID] });
      await host.command("edit.redo");
      expect(host.status()).toBe("Nothing to redo");
      expect(graphics(host.document())).toEqual(drawnAfterFinish);

      await host.command("edit.undo");
      expect(objectIds(host.document())).toEqual([]);
      expect(host.canUndo()).toBe(false);
    }));

  it("table-column-drag: Undo keeps a duplicated table during the drag and works after release (undo-drag-guard-coverage-gaps, fixed)", () =>
    mount("table-column-drag", "linux", async (host, driver, clone) => {
      expect(driver.tool).toBe("tool.select");
      const original = host.document();
      const [table] = tables(original);
      await host.command("layout.duplicate");
      const duplicated = readState(host);
      expect(duplicated.status).toBe("Duplicate");
      const both = tables(duplicated.document);
      expect(both).toHaveLength(2);
      const copy = both.find(candidate => candidate.id !== table.id);
      if (!copy) throw new Error("Expected the duplicated table.");
      expect(objectIds(clone)).not.toContain(copy.id);
      expect({ x: copy.x, y: copy.y }).toEqual({ x: table.x + 24, y: table.y + 24 });
      expect(duplicated.document.selection.objectIds).toEqual([copy.id]);
      expect(duplicated.canUndo).toBe(true);
      expect(duplicated.canRedo).toBe(false);

      const r0 = host.container.querySelector<HTMLElement>("[data-table-column-resizer]");
      if (!r0) throw new Error("Expected a column resizer.");
      host.separatePresses();
      await host.pointer(r0, "pointerdown", { x: 200, y: 100 }, 1);
      expect(host.captures.owner(1)).toBe(r0);
      await host.pointerToOwner("pointermove", { x: 240, y: 100 }, 1);
      await host.flushFrames();
      expect(expectHeld(host, 1, "handle")).toBe(r0);
      expect(r0.style.left).toBe("137px");
      expect(tables(host.document()).map(candidate => candidate.columns[0].width))
        .toEqual([{ mode: "fixed", px: 100 }, { mode: "fixed", px: 100 }]);

      // Regression for undo-drag-guard-coverage-gaps: Undo cannot remove the table under its live resizer.
      await host.command("edit.undo");
      const refused = readState(host);
      expect(refused.status).toBe(HELD_GESTURE_UNDO_STATUS);
      expect(refused.document).toBe(duplicated.document);
      expect(tables(refused.document).map(candidate => candidate.id)).toEqual([table.id, copy.id]);
      expect(refused.canUndo).toBe(true);
      expect(refused.canRedo).toBe(false);
      expect(r0.isConnected).toBe(true);
      expect(expectHeld(host, 1, "handle")).toBe(r0);

      await host.pointerToOwner("pointerup", { x: 240, y: 100 }, 1);
      await host.flushFrames();
      expect(expectReleased(host, 1, "pointerup")).toBe(r0);
      const committed = readState(host);
      expect(committed.status).toBe("Resize column");
      expect(tables(committed.document).find(candidate => candidate.id === copy.id)?.columns[0].width)
        .toEqual({ mode: "fixed", px: 140 });
      expectSameChemistry(host.document(), clone);
      await expectHistory(host, { past: 2, future: 0,
        undo: ["Undid Resize column", UNDID], redo: [REDID, "Redid Resize column"] });

      await host.command("edit.undo");
      expect(host.status()).toBe("Undid Resize column");
      expect(host.document()).toEqual(duplicated.document);
      expect(tables(host.document())).toHaveLength(2);
    }));

  it("lasso press before the drag threshold: Undo runs and the continued drag still selects (undo-drag-guard-coverage-gaps, defect, pinned)", async () => {
    const withInside = insertNativeArtGraphicObject(createPhase4Document("Lasso"), { x: 400, y: 180 }, "tool.art.rect");
    const doc = insertNativeArtGraphicObject(withInside, { x: 600, y: 480 }, "tool.art.rect");
    const [inside, outside] = graphics(doc);
    const clone = structuredClone(doc);
    await withSessionHost({ document: doc, platform: "macos", tool: "tool.lasso" }, async host => {
      expect(readState(host).tabId).toBe("initial");
      expect(objectIds(host.document())).toEqual(objectIds(clone));
      expect(host.document().selection.objectIds).toEqual([outside.id]);

      await host.command("layout.duplicate");
      const duplicated = readState(host);
      expect(duplicated.status).toBe("Duplicate");
      const copy = graphics(duplicated.document).find(graphic => graphic.id !== inside.id && graphic.id !== outside.id);
      if (!copy) throw new Error("Expected the duplicated rectangle.");
      expect({ x: copy.x, y: copy.y }).toEqual({ x: outside.x + 24, y: outside.y + 24 });
      expect(duplicated.document.selection.objectIds).toEqual([copy.id]);
      expect(duplicated.canUndo).toBe(true);
      expect(duplicated.canRedo).toBe(false);

      host.separatePresses();
      await host.pointer(host.page(), "pointerdown", { x: 100, y: 100 }, 1);
      expect(expectHeld(host, 1, "page")).toBe(host.page());
      expect(host.status()).toBe("Lasso selection");
      expectQuiet(host, { absent: [LASSO_SURFACE] });

      // Pinned defect undo-drag-guard-coverage-gaps: fixing package not yet assigned.
      await host.command("edit.undo");
      const undone = readState(host);
      expect(undone.status).toBe(UNDID);
      expect(objectIds(undone.document)).toEqual([inside.id, outside.id].sort());
      expect(undone.document.selection.objectIds).toEqual([outside.id]);
      expect(undone.canUndo).toBe(false);
      expect(undone.canRedo).toBe(true);
      expect(expectHeld(host, 1, "page")).toBe(host.page());

      for (const point of [{ x: 500, y: 100 }, { x: 500, y: 300 }, { x: 100, y: 300 }]) {
        const moved = await sendToOwnerWitnessed(host, "pointermove", point, 1);
        expect(moved.target).toBe(host.page());
        await host.flushFrames();
        expect(host.container.querySelector(LASSO_SURFACE), LASSO_SURFACE).not.toBeNull();
      }
      const released = await sendToOwnerWitnessed(host, "pointerup", { x: 100, y: 300 }, 1);
      expect(released.target).toBe(host.page());
      await host.flushFrames();
      const selected = readState(host);
      expect(selected.status).toBe("Selected object");
      expect(selected.document.selection.objectIds).toEqual([inside.id]);
      expectQuiet(host, { absent: [LASSO_SURFACE] });
      expect(expectReleased(host, 1, "release")).toBe(host.page());
      expect(selected.document.pages.map(page => page.objects)).toEqual(undone.document.pages.map(page => page.objects));
      expect(selected.dirty).toBe(true);
      expect(selected.canUndo).toBe(false);
      expect(selected.canRedo).toBe(true);
      expectSameChemistry(host.document(), clone);
      await expectHistory(host, { past: 0, future: 1 });
      expect(host.captures.foreignReleases).toEqual([]);
    });
  });
});
