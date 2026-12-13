// @vitest-environment jsdom
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureRdkit, resetRdkitForTesting } from "../../../packages/rdkit-adapter/src/conformer";
import { stereoPerceptionMolfile } from "@chemdraft/document-workflow-core";
import { inspectStructureInWorker } from "./depiction2d/identityInspect";
import { activateDocumentTabCommandId } from "./commands";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { ALL_SESSION_DRIVERS, HELD_GESTURE_UNDO_STATUS, SESSION_PLATFORMS, sessionDriver,
  type SessionDriver, type SessionGesture, type SessionHost, type SessionPlatform } from "./testSupport/sessionDrivers";
import { expectHeld, expectQuiet, expectReleased, expectSameChemistry, keyWitnessed, readState,
  sendWitnessed, withSessionHost } from "./testSupport/sessionAssertions";

beforeAll(async () => { installDomRdkitLoader(); await ensureRdkit(); });
afterAll(() => resetRdkitForTesting());

type SessionDocument = ReturnType<SessionDriver["document"]>;
type SessionState = ReturnType<typeof readState>;

const PREVIEW_SELECTORS: readonly string[] = [...new Set(ALL_SESSION_DRIVERS.flatMap(driver =>
  driver.previewSelector ? [driver.previewSelector] : []))];
const ROTATE_READOUT = '[data-rotate-readout="true"]';
const RESIZE_READOUT = '[data-object-resize-readout="true"]';
const READOUTS: Readonly<Record<string, { shown: string; other: string }>> = {
  "rotate-molecule": { shown: ROTATE_READOUT, other: RESIZE_READOUT },
  "rotate-graphic": { shown: ROTATE_READOUT, other: RESIZE_READOUT },
  "resize-molecule": { shown: RESIZE_READOUT, other: ROTATE_READOUT },
  "resize-graphic": { shown: RESIZE_READOUT, other: ROTATE_READOUT }
};
const BENZENE = "c1ccccc1";
/** The canonical read-back each driver's own test makes; group-tilt reads each molecule against the fixture. */
const RESTORED_SMILES: Readonly<Record<string, string>> = {
  "object-drag-molecule": BENZENE, "rotate-molecule": BENZENE, "part-drag": BENZENE, "resize-molecule": BENZENE,
  "bond-draw": BENZENE, "placement-chain-on-atom": BENZENE, "mechanism-arrow-draw": BENZENE, "bond-edit": BENZENE,
  "placement-bond-on-page": "CC",
  // Intact: the cancel erased nothing.
  "eraser-sweep": "CCCCCCCCCCCCCCCCCCCCCCCCCC"
};
const PART_ATOM_ID = "atom_001";

interface Row {
  readonly host: SessionHost;
  readonly driver: SessionDriver;
  readonly pristine: SessionDocument;
  readonly resizerColumnId: string | undefined;
  quiet: { absent: string[]; readouts?: "ignore" };
}

interface Armed {
  readonly before: SessionState;
  readonly gesture: SessionGesture;
  readonly heldBy: Element | undefined;
  readonly sets: number;
  readonly foreign: number;
}

async function mountRow(driver: SessionDriver, platform: SessionPlatform, run: (row: Row) => Promise<void>) {
  const fixture = driver.document();
  const pristine = structuredClone(fixture);
  const table = fixture.pages[0].objects.find(object => object.type === "table");
  const resizerColumnId = driver.id === "table-column-drag" && table?.type === "table" ? table.columns[0].id : undefined;
  if (driver.id === "table-column-drag") expect(resizerColumnId).toBeDefined();
  await withSessionHost({ document: fixture, platform, tool: driver.tool }, host =>
    run({ host, driver, pristine, resizerColumnId, quiet: { absent: [...PREVIEW_SELECTORS] } }));
}

async function addOtherTab(host: SessionHost) {
  await host.command("document.new");
  const otherId = host.activeTabId();
  expect(otherId).not.toBe("initial");
  const other = readState(host);
  await host.command(activateDocumentTabCommandId("initial"));
  expect(host.activeTabId()).toBe("initial");
  return { otherId, other };
}

function columnResizer(row: Row): HTMLElement {
  const element = row.host.container.querySelector<HTMLElement>(`[data-table-column-resizer="${row.resizerColumnId}"]`);
  if (!element) throw new Error("Expected the column resizer.");
  return element;
}

function partSelected(host: SessionHost) {
  const part = host.snapshot().selectedNativeMoleculePart;
  return typeof part === "object" && part !== null && "atomId" in part && part.atomId === PART_ATOM_ID;
}

async function arm(row: Row, pointerId: number, prepare: boolean): Promise<Armed> {
  const { host, driver } = row;
  if (!host.container.querySelector(`[data-active-tool="${driver.tool}"]`)) await host.command(driver.tool);
  if (prepare && driver.prepare) await driver.prepare(host);
  const before = readState(host);
  expect(before.tabId).toBe("initial");
  const gesture = await driver.begin(host, { tabId: "initial", pointerId });
  const heldBy = expectHeld(host, pointerId, driver.captureOwnerKind);
  if (driver.captureOwnerKind !== "none") expect(heldBy).toBe(gesture.captureOwner());
  if (driver.previewSelector) expect(host.container.querySelector(driver.previewSelector), driver.previewSelector).not.toBeNull();
  if (driver.previewsInDocument) expect(host.document()).not.toEqual(before.document);
  if (row.resizerColumnId) expect(columnResizer(row).style.left).toBe("137px");
  const readout = READOUTS[driver.id];
  if (readout) expect(host.container.querySelector(readout.shown), readout.shown).not.toBeNull();
  return { before, gesture, heldBy, sets: host.captures.sets.length, foreign: host.captures.foreignReleases.length };
}

function ended(row: Row, armed: Armed, expected: SessionState, capture: () => void, withStatus = false) {
  const { host } = row;
  const state = readState(host);
  expect(state.tabId).toBe(expected.tabId);
  expect(state.document).toEqual(expected.document);
  expect(state.dirty).toBe(expected.dirty);
  expect(state.canUndo).toBe(expected.canUndo);
  expect(state.canRedo).toBe(expected.canRedo);
  if (withStatus) expect(state.status).toBe(expected.status);
  expectQuiet(host, row.quiet);
  capture();
  const pointerId = armed.gesture.pointerId;
  expect(host.captures.sets.slice(armed.sets).filter(record => record.pointerId === pointerId)).toEqual([]);
  expect(host.captures.foreignReleases.slice(armed.foreign)).toEqual([]);
  if (row.resizerColumnId && state.tabId === "initial") expect(columnResizer(row).style.left).toBe("97px");
}

function noOwner(row: Row, pointerId: number) {
  return () => {
    if (row.driver.captureOwnerKind === "none") expectHeld(row.host, pointerId, "none");
    else expectReleased(row.host, pointerId, "any");
  };
}

/** Sends a witnessed late move and up to the former owner, or to the page when it is gone; returns the target. */
async function late(row: Row, armed: Armed, expected: SessionState, afterMove: () => void, afterUp: () => void) {
  const { host } = row;
  const { heldBy, gesture } = armed;
  const target = heldBy?.isConnected ? heldBy : host.page();
  const errors: ErrorEvent[] = [];
  const onError = (event: ErrorEvent) => { errors.push(event); };
  window.addEventListener("error", onError);
  try {
    await sendWitnessed(host, target, "pointermove", { x: gesture.end.x + 30, y: gesture.end.y + 30 }, gesture.pointerId);
    await host.flushFrames();
    ended(row, armed, expected, afterMove);
    await sendWitnessed(host, target, "pointerup", gesture.end, gesture.pointerId);
    await host.flushFrames();
    ended(row, armed, expected, afterUp);
  } finally { window.removeEventListener("error", onError); }
  expect(errors).toEqual([]);
  return target;
}

async function chemistry(row: Row, baseline: SessionDocument, onSource: boolean) {
  const { host, driver } = row;
  const current = host.document();
  expectSameChemistry(current, baseline);
  const smiles = RESTORED_SMILES[driver.id];
  if (smiles === undefined && driver.id !== "group-tilt") return;
  const module = await ensureRdkit();
  const read = (molfile: string) => {
    const result = inspectStructureInWorker(module, molfile);
    if (!result.valid) throw new Error("Expected a valid structure.");
    return result.canonicalSmiles;
  };
  for (const molecule of current.pages.flatMap(page => page.objects)) {
    if (molecule.type !== "molecule") continue;
    const reference = baseline.pages.flatMap(page => page.objects).find(object => object.id === molecule.id);
    if (!reference || reference.type !== "molecule") throw new Error(`Expected molecule ${molecule.id} in the baseline.`);
    const expected = onSource && smiles !== undefined ? read(smiles) : read(stereoPerceptionMolfile(reference));
    expect(read(stereoPerceptionMolfile(molecule)), molecule.id).toBe(expected);
  }
}

function expectNoHistory(host: SessionHost) {
  const state = readState(host);
  expect(state.canUndo).toBe(false);
  expect(state.canRedo).toBe(false);
}

function titleOf(driver: SessionDriver, platform: SessionPlatform) {
  const base = `${driver.id} on ${platform}: late move and up after Escape, a tab switch and pointercancel change nothing`;
  if (READOUTS[driver.id]) return `${base} (readout-stays-after-cancelled-resize, defect, pinned)`;
  return base;
}

describe("late pointer events after a held gesture ends", () => {
  ALL_SESSION_DRIVERS.forEach((driver, index) => {
    const platform = SESSION_PLATFORMS[index % 3];
    // mechanism-handle: R-HD-03b fixes pointercancel to restore the start curve without a history entry.
    // rotate-molecule, rotate-graphic, resize-molecule, resize-graphic: readout-stays-after-cancelled-resize,
    // fixing package not yet assigned.
    it(titleOf(driver, platform), async () => {
      await mountRow(driver, platform, async row => {
        const { host } = row;
        const { otherId, other } = await addOtherTab(host);
        const table = driver.id === "table-column-drag";
        const polyline = driver.captureOwnerKind === "none";
        const isPart = driver.id === "part-drag";

        // a. Escape.
        const a = await arm(row, 51, true);
        const esc = await keyWitnessed(host, "Escape");
        if (table) expect(esc.defaultPrevented).toBe(true);
        // Pinned: the resizer keeps its capture after Escape until the pointer goes up.
        const escCapture = table ? () => { expect(expectHeld(host, 51, driver.captureOwnerKind)).toBe(a.heldBy); } : noOwner(row, 51);
        ended(row, a, a.before, escCapture);
        await chemistry(row, row.pristine, true);
        await late(row, a, a.before, escCapture,
          table ? () => { expect(expectReleased(host, 51, "pointerup")).toBe(a.heldBy); } : noOwner(row, 51));
        expectNoHistory(host);

        // b. Tab switch.
        const b = await arm(row, 52, !isPart || !partSelected(host));
        await host.command(activateDocumentTabCommandId(otherId));
        const switched = table ? () => {
          expect(host.captures.owner(52)).toBe(b.heldBy);
          expect(b.heldBy?.isConnected).toBe(false);
          expect(host.captures.releases.filter(record => record.pointerId === 52)).toEqual([]);
        } : polyline ? noOwner(row, 52) : () => { expect(expectReleased(host, 52, "release")).toBe(b.heldBy); };
        ended(row, b, other, switched, true);
        await chemistry(row, other.document, false);
        const switchedTarget = await late(row, b, other, switched,
          table ? () => { expect(expectReleased(host, 52, "pointerup")).toBe(b.heldBy); } : noOwner(row, 52));
        expect(switchedTarget).toBe(host.page());
        await host.command(activateDocumentTabCommandId("initial"));
        ended(row, b, b.before, noOwner(row, 52));
        await chemistry(row, row.pristine, true);
        expectNoHistory(host);
        if (isPart) expect(partSelected(host)).toBe(true);

        // c. pointercancel.
        const c = await arm(row, 53, !isPart);
        await c.gesture.cancel();
        const cancelCapture = polyline ? noOwner(row, 53) : () => {
          expectReleased(host, 53, driver.cancelCapture === "explicit" ? "release" : "pointercancel");
        };
        const readout = READOUTS[driver.id];
        if (readout) {
          // Pinned (readout-stays-after-cancelled-resize; fixing package not yet assigned): the readout stays after the cancel.
          expect(host.container.querySelector(readout.shown), readout.shown).not.toBeNull();
          expect(host.container.querySelector(readout.other), readout.other).toBeNull();
          row.quiet = { readouts: "ignore", absent: [...PREVIEW_SELECTORS, readout.other] };
        }
        if (driver.id !== "mechanism-handle") {
          ended(row, c, c.before, cancelCapture);
          await chemistry(row, row.pristine, true);
          await late(row, c, c.before, cancelCapture, noOwner(row, 53));
          expectNoHistory(host);
          return;
        }
        // R-HD-03b fix: pointercancel restores the start curve, keeps dirty state unchanged, and adds no Undo step.
        ended(row, c, c.before, cancelCapture);
        await chemistry(row, row.pristine, true);
        await late(row, c, c.before, cancelCapture, noOwner(row, 53));
        expectNoHistory(host);
      });
    });
  });
});

describe.each(SESSION_PLATFORMS)("bond-draw page cancel (%s)", platform => {
  // bond-drag-routed-to-page-preview-stuck: synthetic routing pin; F-bond-drag-page-route makes the page cancel end the drag.
  it(`bond-draw on ${platform}: a pointercancel sent to the page leaves the bond drag armed until lost capture ends it (bond-drag-routed-to-page-preview-stuck, defect, pinned)`, async () => {
    const driver = sessionDriver("bond-draw");
    await mountRow(driver, platform, async row => {
      const { host } = row;
      const armed = await arm(row, 54, true);
      const { heldBy, gesture, before } = armed;
      if (!heldBy) throw new Error("Expected the molecule element to hold capture.");
      expect(heldBy.hasAttribute("data-object-id")).toBe(true);
      const preview = ".native-freeform-bond-preview";
      await sendWitnessed(host, host.page(), "pointercancel", gesture.end, 54);
      expect(expectReleased(host, 54, "pointercancel")).toBe(heldBy);
      // Pinned: the drag stays armed with its preview.
      expect(host.container.querySelector(preview)).not.toBeNull();
      expect(readState(host).document).toEqual(before.document);
      await host.command("edit.undo");
      expect(host.document()).toEqual(before.document);
      expect(host.status()).toBe(HELD_GESTURE_UNDO_STATUS);
      const delivered = host.lostCaptureDeliveries().length;
      await host.loseCapture(54, heldBy);
      expect(host.lostCaptureDeliveries().slice(delivered)).toContainEqual({ pointerId: 54, target: heldBy, connected: true });
      expectReleased(host, 54, "any");
      expect(host.status()).toBe("Bond canceled");
      expect(host.container.querySelector(preview)).toBeNull();
      ended(row, armed, before, noOwner(row, 54));
      await chemistry(row, row.pristine, true);
      await late(row, armed, before, noOwner(row, 54), noOwner(row, 54));
      expectNoHistory(host);
    });
  });
});
