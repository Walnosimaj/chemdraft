// @vitest-environment jsdom
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { graphicPathEditPoints } from "@chemdraft/art-engine";
import type { ChemDraftDocument, DocumentObject, TextObject } from "@chemdraft/chem-core";
import type { DesktopPluginRuntime } from "./plugins/createPluginRuntime";
import { ANALYSIS_WINDOW_ACTION_EVENT } from "./plugins/panelBridge";
import { textSelectionFrame } from "./documentWindow/canvas/objectProjection";
import { SESSION_PLATFORMS, sessionDriver, moleculeIdentity, type SessionHost, type SessionPlatform } from "./testSupport/sessionDrivers";
import { withSessionHost, expectHeld, expectReleased, sendToOwnerWitnessed, readState, expectHistory, expectQuiet,
  chemistryOf, expectSameChemistry } from "./testSupport/sessionAssertions";

const HELD_GESTURE_EDIT_STATUS = "Finish or cancel the current drag first";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
const captured = vi.hoisted(() => ({ runtime: undefined as DesktopPluginRuntime | undefined }));
vi.mock("./plugins/createPluginRuntime", async original => {
  const actual = await original<typeof import("./plugins/createPluginRuntime")>();
  return { ...actual, createPluginRuntime: (options: import("./plugins/createPluginRuntime").DesktopPluginRuntimeOptions) => {
    captured.runtime = actual.createPluginRuntime(options);
    return captured.runtime;
  } };
});

const CAPTION: TextObject = { id: "session_caption", type: "text", x: 600, y: 900, width: 100, height: 20,
  rotation: 0, style: {}, text: "caption", spans: [] };
const WRITE_COMMAND = "plugin.sessionWriteFixture.insert";
const WAIT = "Session Write Fixture: finish the current edit to insert the result";
const LANDED = "Session Write Fixture: inserted text";
const UNDO_WRITE = "Undid Session Write Fixture: Insert Caption";
const REDO_WRITE = "Redid Session Write Fixture: Insert Caption";
const REFUSED = "The canvas stayed busy with another edit; nothing was inserted. Try again.";
const PROPOSAL_WAIT = "Finish the current edit on the canvas, then accept the proposal again.";
const PROPOSAL_LANDED = "Session Proposal Fixture: applied proposal";
const UNDO_PROPOSAL = "Undid Session Proposal Fixture: Apply Proposal";
const REDO_PROPOSAL = "Redid Session Proposal Fixture: Apply Proposal";

const TABLE_A = [
  "bond-draw", "placement-bond-on-page", "bond-edit", "part-drag", "object-drag-molecule", "corner-radius",
  "path-edit", "marker", "gradient", "freehand", "mechanism-arrow-draw", "mechanism-handle", "polyline-draw",
  "pen-draw", "rotate-molecule", "tilt-graphic", "resize-molecule", "group-rotate", "text-resize"
] as const;
const IMMEDIATE = ["tape-measure", "marquee", "lasso"] as const;

type Driver = ReturnType<typeof sessionDriver>;
type Gesture = Awaited<ReturnType<Driver["begin"]>>;
type SessionState = ReturnType<typeof readState>;

interface PendingWrite {
  invocation: Promise<unknown>;
  settled: boolean;
  receipt: unknown;
  failure: unknown;
}

interface Row {
  host: SessionHost;
  driver: Driver;
  clone: ChemDraftDocument;
  doc0: ChemDraftDocument;
  gesture: Gesture;
  held: SessionState;
  proposalId?: string;
  ended: boolean;
  startWrite(): Promise<PendingWrite>;
  finish(): Promise<void>;
}

function registerWriter(host: SessionHost): void {
  act(() => {
    captured.runtime!.registerPlugin({
      id: "org.chemdraft.test.sessionWrite", name: "Session Write Fixture", version: "0.0.1",
      apiVersion: "^0.1.6", entry: "test:session-write", permissions: ["document.write"],
      contributes: { commands: [{ id: WRITE_COMMAND, title: "Insert Caption", requiredPermissions: ["document.write"] }] }
    }, { commandHandlers: {
      [WRITE_COMMAND]: context => context.documents.applyPatch!({ reason: "Add generated label",
        patch: { op: "addObject", pageId: host.document().pages[0]!.id, object: CAPTION } })
    } });
  });
}

function registerProposal(host: SessionHost): string {
  let proposalId = "";
  act(() => {
    const runtime = captured.runtime!;
    runtime.registerPlugin({ id: "org.chemdraft.test.sessionProposal", name: "Session Proposal Fixture",
      version: "0.1.0", apiVersion: "^0.1.14", entry: "test.js", permissions: ["document.proposePatch"] });
    proposalId = runtime.host.proposePatch("org.chemdraft.test.sessionProposal", { reason: "Insert caption",
      patch: { op: "addObject", pageId: host.document().pages[0]!.id, object: CAPTION } }).id;
  });
  return proposalId;
}

async function startWrite(): Promise<PendingWrite> {
  const write: PendingWrite = { invocation: undefined as unknown as Promise<unknown>, settled: false,
    receipt: undefined, failure: undefined };
  await act(async () => {
    write.invocation = captured.runtime!.host.invokeCommand(WRITE_COMMAND);
    void write.invocation.then(value => {
      write.receipt = value;
      write.settled = true;
    }, error => {
      write.failure = error;
      write.settled = true;
    });
  });
  return write;
}

async function drain(done: () => boolean): Promise<void> {
  for (let round = 0; round < 50 && !done(); round += 1) {
    await act(async () => { await Promise.resolve(); });
  }
  expect(done()).toBe(true);
}

function captionIn(document: ChemDraftDocument): TextObject | undefined {
  const object = document.pages.flatMap(page => page.objects).find(candidate => candidate.id === CAPTION.id);
  return object?.type === "text" ? object : undefined;
}

function onlyObject<T extends DocumentObject["type"]>(document: ChemDraftDocument,
  type: T): Extract<DocumentObject, { type: T }> {
  const objects = document.pages.flatMap(page => page.objects).filter(object => object.type === type);
  expect(objects).toHaveLength(1);
  return objects[0] as Extract<DocumentObject, { type: T }>;
}

function expectCaptionLanded(host: SessionHost, write: PendingWrite): void {
  expect(write.receipt).toEqual({ applied: true, objectIds: [CAPTION.id] });
  expect(write.failure).toBeUndefined();
  expect(captionIn(host.document())).toMatchObject({ id: CAPTION.id, text: "caption", x: 600, y: 900 });
  expect(host.document().selection.objectIds).toEqual([CAPTION.id]);
  expect(host.snapshot().selectedNativeMoleculePart).toBeUndefined();
  expect(host.status()).toBe(LANDED);
  expect(host.dirty()).toBe(true);
}

function chemistryDelta(driver: Driver, clone: ChemDraftDocument, changed: boolean): { added?: number; changed?: string[] } {
  if (!changed) return {};
  if (driver.id === "placement-bond-on-page") return { added: 1 };
  if (driver.id === "bond-draw") return { changed: chemistryOf(clone).moleculeIds };
  return {};
}

function expectRowChemistry(row: Row, document: ChemDraftDocument, changed: boolean): void {
  expectSameChemistry(document, row.clone, chemistryDelta(row.driver, row.clone, changed));
}

function expectReleasedCapture(row: Row): void {
  if (row.driver.captureOwnerKind === "none") {
    expectHeld(row.host, row.gesture.pointerId, "none");
    return;
  }
  expect(expectReleased(row.host, row.gesture.pointerId, "any")).toBe(row.gesture.ownerAtStart);
}

function expectMovedAtoms(before: ChemDraftDocument, after: ChemDraftDocument, moleculeId: string,
  place: (point: { x: number; y: number }) => { x: number; y: number }): void {
  const original = onlyObject(before, "molecule");
  const moved = onlyObject(after, "molecule");
  expect(moleculeIdentity(after, moleculeId)).toEqual(moleculeIdentity(before, moleculeId));
  expect(moved.atoms.map(atom => atom.id)).toEqual(original.atoms.map(atom => atom.id));
  original.atoms.forEach((atom, index) => {
    const expected = place(atom);
    expect(moved.atoms[index]!.x).toBeCloseTo(expected.x, 6);
    expect(moved.atoms[index]!.y).toBeCloseTo(expected.y, 6);
  });
  expect(moved.bonds).toEqual(original.bonds);
}

/** The release document, without the driver's status-line and DOM assertions. */
function expectGestureOnlyDocument(driver: Driver, doc0: ChemDraftDocument, document: ChemDraftDocument,
  gesture: Gesture): void {
  expect(captionIn(document)).toBeUndefined();
  const id = driver.id;
  if (id === "bond-draw") {
    const before = onlyObject(doc0, "molecule");
    const after = onlyObject(document, "molecule");
    expect(after.id).toBe(before.id);
    expect(after.atoms.slice(0, 6)).toEqual(before.atoms);
    expect(after.bonds.slice(0, 6)).toEqual(before.bonds);
    expect(after.atoms).toHaveLength(7);
    expect(after.bonds).toHaveLength(7);
    expect(after.atoms[6]).toMatchObject({ id: "atom_007", element: "C", formalCharge: 0,
      x: before.atoms[0]!.x, y: before.atoms[0]!.y - 40 });
    expect(after.atoms[6]!.isotope).toBeUndefined();
    expect(after.atoms[6]!.markRadicals ?? 0).toBe(0);
    expect(after.bonds[6]).toMatchObject({ id: "bond_007", fromAtomId: "atom_001", toAtomId: "atom_007", order: "single" });
    return;
  }
  if (id === "placement-bond-on-page") {
    const original = onlyObject(doc0, "molecule");
    expect(document.pages[0]!.objects).toHaveLength(2);
    expect(document.pages[0]!.objects[0]).toEqual(original);
    const added = document.pages[0]!.objects[1]!;
    expect(added.type).toBe("molecule");
    if (added.type !== "molecule") throw new Error("Expected the placed molecule.");
    expect(document.selection.objectIds).toEqual([added.id]);
    expect(added.atoms).toHaveLength(2);
    expect(added.bonds).toHaveLength(1);
    expect(added.atoms[0]).toMatchObject({ id: "atom_001", element: "C", formalCharge: 0, x: 500, y: 400 });
    expect(added.atoms[1]).toMatchObject({ id: "atom_002", element: "C", formalCharge: 0 });
    expect(added.atoms[1]!.x).toBeCloseTo(500 + 22 * Math.cos(Math.PI / 6), 6);
    expect(added.atoms[1]!.y).toBeCloseTo(411, 6);
    for (const atom of added.atoms) {
      expect(atom.isotope).toBeUndefined();
      expect(atom.markRadicals ?? 0).toBe(0);
    }
    expect(added.bonds[0]).toMatchObject({ id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" });
    return;
  }
  if (id === "bond-edit") {
    const before = onlyObject(doc0, "molecule");
    const after = onlyObject(document, "molecule");
    expect(moleculeIdentity(document, before.id)).toEqual(moleculeIdentity(doc0, before.id));
    expect(after.atoms).toEqual(before.atoms);
    expect(after.bonds[0]).toEqual({ ...before.bonds[0]!, display: { ...before.bonds[0]!.display,
      doubleBondSide: "right", doubleBondSideSource: "user" } });
    expect(after.bonds.slice(1)).toEqual(before.bonds.slice(1));
    expect(document.selection).toEqual(doc0.selection);
    return;
  }
  if (id === "part-drag") {
    const before = onlyObject(doc0, "molecule");
    const after = onlyObject(document, "molecule");
    const q = before.atoms[1]!;
    const a = before.atoms[0]!;
    const length = Math.hypot(a.x + 80 - q.x, a.y + 50 - q.y);
    expect(moleculeIdentity(document, before.id)).toEqual(moleculeIdentity(doc0, before.id));
    expect(after.atoms[0]!.x).toBeCloseTo(q.x + length * Math.cos(Math.PI / 6), 3);
    expect(after.atoms[0]!.y).toBeCloseTo(q.y + length * 0.5, 3);
    expect(after.atoms.slice(1)).toEqual(before.atoms.slice(1));
    return;
  }
  if (id === "object-drag-molecule") {
    const before = onlyObject(doc0, "molecule");
    const after = onlyObject(document, "molecule");
    expectMovedAtoms(doc0, document, before.id, point => ({ x: point.x + 80, y: point.y + 50 }));
    expect({ x: after.x, y: after.y }).toEqual({ x: before.x + 80, y: before.y + 50 });
    expect({ width: after.width, height: after.height }).toEqual({ width: before.width, height: before.height });
    expect(document.selection).toEqual(doc0.selection);
    return;
  }
  if (id === "corner-radius" || id === "marker" || id === "tilt-graphic") {
    const graphic = onlyObject(document, "graphic");
    if (id === "corner-radius") expect(graphic.data.cornerRadiusPx).toBe(20);
    if (id === "marker") {
      expect(graphic.data.markerEnd?.sizePx).toBe(28);
      expect(graphic.data.markerStart?.sizePx).toBe(28);
    }
    if (id === "tilt-graphic") {
      expect(graphic.style.tiltXDegrees).toBe(-50);
      expect(graphic.style.tiltYDegrees).toBe(80);
    }
    expect(document.selection).toEqual(doc0.selection);
    return;
  }
  if (id === "path-edit") {
    const before = onlyObject(doc0, "graphic");
    const after = onlyObject(document, "graphic");
    const points = graphicPathEditPoints(before);
    expect(after.data.artPathKind).toBe("quadratic");
    expect(after.data.pathControlPoint).toEqual({ x: gesture.start.x + 80, y: gesture.start.y + 50 });
    expect(after.data.lineStart).toEqual(points?.start);
    expect(after.data.lineEnd).toEqual(points?.end);
    expect(document.selection).toEqual(doc0.selection);
    return;
  }
  if (id === "gradient") {
    const before = onlyObject(doc0, "graphic");
    const after = onlyObject(document, "graphic");
    const fill = after.style.fillPaint;
    const original = before.style.fillPaint;
    expect(fill?.kind).toBe("linear-gradient");
    expect(original?.kind).toBe("linear-gradient");
    if (fill?.kind !== "linear-gradient" || original?.kind !== "linear-gradient") throw new Error("Expected linear gradients.");
    expect(fill.stops).toEqual(original.stops);
    expect(fill.x1).toBeCloseTo(0, 6);
    expect(fill.y1).toBeCloseTo(0, 6);
    expect(fill.x2).toBeCloseTo(0.2, 6);
    expect(fill.y2).toBeCloseTo(0.8, 6);
    expect(document.selection).toEqual(doc0.selection);
    return;
  }
  if (id === "freehand" || id === "polyline-draw" || id === "pen-draw") {
    expect(document.pages[0]!.objects).toHaveLength(doc0.pages[0]!.objects.length + 1);
    const graphic = onlyObject(document, "graphic");
    expect(document.selection.objectIds).toEqual([graphic.id]);
    if (id === "freehand") {
      expect(graphic.data.artPathKind).toBe("freehand");
      expect(graphic.data.freehandPoints).toEqual([
        { x: 180, y: 180, pressure: 0.2 }, { x: 214, y: 196, pressure: 0.9 }, { x: 252, y: 178, pressure: 0.45 }
      ]);
    } else if (id === "polyline-draw") {
      expect(graphic.data.artPathKind).toBe("polyline");
      expect(graphic.data.pathClosed).toBe(false);
      expect(graphic.data.pathNodes).toEqual([{ point: { x: 160, y: 140 } }, { point: { x: 220, y: 168 } }]);
    } else {
      expect(graphic.data.artPathKind).toBe("bezier");
      expect(graphic.data.pathClosed).toBe(false);
      expect(graphic.data.pathNodes).toEqual([
        { point: { x: 160, y: 140 } },
        { point: { x: 220, y: 168 }, inControl: { x: 200, y: 156 }, outControl: { x: 240, y: 180 } },
        { point: { x: 284, y: 150 } }
      ]);
    }
    return;
  }
  if (id === "mechanism-arrow-draw") {
    const before = onlyObject(doc0, "molecule");
    expect(onlyObject(document, "molecule")).toEqual(before);
    const arrow = onlyObject(document, "mechanism-arrow");
    expect(arrow).toMatchObject({ arrowKind: "full-headed",
      source: { kind: "atom", objectId: before.id, atomId: "atom_001" },
      target: { kind: "atom", objectId: before.id, atomId: "atom_004" } });
    expect(document.selection.objectIds).toEqual([arrow.id]);
    return;
  }
  if (id === "mechanism-handle") {
    const before = onlyObject(doc0, "mechanism-arrow");
    const after = onlyObject(document, "mechanism-arrow");
    expect(before.controlPoints[0]).toEqual({ x: 236, y: 260 });
    expect(after.source).toEqual(before.source);
    expect(after.target).toEqual(before.target);
    expect(after.arrowKind).toBe(before.arrowKind);
    expect(after.x).toBeCloseTo(241.87249108133813, 6);
    expect(after.y).toBeCloseTo(233.000272339342, 6);
    expect(after.width).toBeCloseTo(86.12750891866187, 6);
    expect(after.height).toBeCloseTo(88.99972766065801, 6);
    expect(after.controlPoints[0]).toEqual({ x: 316, y: 310 });
    expect(after.controlPoints.slice(1)).toEqual(before.controlPoints.slice(1));
    expect(document.selection).toEqual(doc0.selection);
    return;
  }
  if (id === "rotate-molecule") {
    const before = onlyObject(doc0, "molecule");
    const after = onlyObject(document, "molecule");
    const center = before.atoms.reduce((sum, atom) => ({ x: sum.x + atom.x / before.atoms.length,
      y: sum.y + atom.y / before.atoms.length }), { x: 0, y: 0 });
    expectMovedAtoms(doc0, document, before.id, point => ({
      x: center.x - (point.y - center.y), y: center.y + (point.x - center.x)
    }));
    expect(after.transform).toEqual({ scaleX: 1, scaleY: 1, rotationDegrees: 90 });
    expect(after.rotation).toBe(0);
    expect(after.x).toBeCloseTo(170, 6);
    expect(after.y).toBeCloseTo(224.94744111674234, 6);
    expect(after.width).toBeCloseTo(60, 6);
    expect(after.height).toBeCloseTo(70.10511776651535, 6);
    expect(document.selection).toEqual(doc0.selection);
    return;
  }
  if (id === "resize-molecule") {
    const before = onlyObject(doc0, "molecule");
    const after = onlyObject(document, "molecule");
    const center = before.atoms.reduce((sum, atom) => ({ x: sum.x + atom.x / before.atoms.length,
      y: sum.y + atom.y / before.atoms.length }), { x: 0, y: 0 });
    expectMovedAtoms(doc0, document, before.id, point => ({
      x: center.x + 1.75 * (point.x - center.x), y: center.y + 1.75 * (point.y - center.y)
    }));
    expect(after.transform?.scaleX).toBeCloseTo(1.75, 6);
    expect(after.transform?.scaleY).toBeCloseTo(1.75, 6);
    expect(document.selection).toEqual(doc0.selection);
    return;
  }
  if (id === "group-rotate") {
    const beforeObjects = doc0.pages[0]!.objects;
    const afterObjects = document.pages[0]!.objects;
    expect(afterObjects.map(object => object.id)).toEqual(beforeObjects.map(object => object.id));
    const angle = 110.95 * Math.PI / 180;
    beforeObjects.forEach((before, index) => {
      const after = afterObjects[index]!;
      expect(before.type).toBe("graphic");
      expect(after.type).toBe("graphic");
      if (before.type !== "graphic" || after.type !== "graphic") throw new Error("Expected graphics.");
      const center = { x: before.x + before.width / 2, y: before.y + before.height / 2 };
      const u = center.x - 310;
      const v = center.y - 240;
      expect(after.rotation).toBeCloseTo(110.95, 3);
      expect(after.x + after.width / 2).toBeCloseTo(310 + Math.cos(angle) * u - Math.sin(angle) * v, 3);
      expect(after.y + after.height / 2).toBeCloseTo(240 + Math.sin(angle) * u + Math.cos(angle) * v, 3);
      expect(after.width).toBe(before.width);
      expect(after.height).toBe(before.height);
    });
    expect(document.selection).toEqual(doc0.selection);
    return;
  }
  if (id === "text-resize") {
    const before = onlyObject(doc0, "text");
    const after = onlyObject(document, "text");
    const frame = textSelectionFrame(before);
    expect(after.x).toBeCloseTo(frame.x, 6);
    expect(after.width).toBeCloseTo(frame.width + 80, 6);
    expect(after.style.textBoxSizingMode).toBe("fixed-width");
    expect(after.text).toBe(before.text);
    expect(document.selection).toEqual(doc0.selection);
    return;
  }
  throw new Error(`No release-document assertions for ${id}.`);
}

async function mountRow(id: string, platform: SessionPlatform, proposal: boolean,
  run: (row: Row) => Promise<void>): Promise<void> {
  const driver = sessionDriver(id);
  const fixture = driver.document();
  const clone = structuredClone(fixture);
  let write: PendingWrite | undefined;
  try {
    await withSessionHost({ document: fixture, platform, tool: driver.tool }, async host => {
      let gesture: Gesture | undefined;
      let row: Row | undefined;
      try {
        await driver.prepare?.(host);
        const doc0 = readState(host).document;
        registerWriter(host);
        const proposalId = proposal ? registerProposal(host) : undefined;
        gesture = await driver.begin(host, { tabId: "initial" });
        expect(host.activeTabId()).toBe("initial");
        expect(expectHeld(host, gesture.pointerId, driver.captureOwnerKind)).toBe(gesture.ownerAtStart);
        if (driver.previewSelector) expect(host.container.querySelector(driver.previewSelector), driver.previewSelector).not.toBeNull();
        if (id === "table-column-drag") {
          const resizer = host.container.querySelector<HTMLElement>("[data-table-column-resizer]");
          expect(resizer?.style.left).toBe("137px");
          expect(resizer?.style.left).not.toBe("97px");
        }
        if (driver.previewsInDocument) expect(host.document()).not.toBe(doc0);
        const held = readState(host);
        row = {
          host, driver, clone, doc0, gesture, held, proposalId, ended: false,
          async startWrite() {
            write = await startWrite();
            return write;
          },
          async finish() {
            await gesture!.release();
            row!.ended = true;
            await host.keyUp("Shift");
          }
        };
        expectRowChemistry(row, held.document, driver.previewsInDocument);
        await run(row);
      } finally {
        if (gesture && row && !row.ended) {
          try {
            await gesture.release();
            row.ended = true;
            await host.keyUp("Shift");
          } catch {
            try { await gesture.cancel(); } catch { /* Disposal below is the final cleanup. */ }
          }
        }
      }
    });
  } finally {
    if (write && !write.settled) {
      await act(async () => { await write!.invocation.catch(() => undefined); });
    }
  }
}

async function expectTwoEntryHistory(row: Row, written: SessionState, proposal = false): Promise<void> {
  const undo = proposal ? UNDO_PROPOSAL : UNDO_WRITE;
  const redo = proposal ? REDO_PROPOSAL : REDO_WRITE;
  expect(row.driver.undoStatus).toBeDefined();
  expect(row.driver.redoStatus).toBeDefined();
  const { stacks } = await expectHistory(row.host, { past: 2, future: 0,
    undo: [undo, row.driver.undoStatus!], redo: [row.driver.redoStatus!, redo] });
  expect(stacks.past).toHaveLength(2);
  expectGestureOnlyDocument(row.driver, row.doc0, stacks.past[0]!, row.gesture);
  expectRowChemistry(row, stacks.past[0]!, true);
  expect(stacks.past[1]).toEqual(row.doc0);
  expectRowChemistry(row, stacks.past[1]!, false);
  expect(stacks.future).toEqual([]);
  expect(row.host.document()).toEqual(written.document);
  expectRowChemistry(row, row.host.document(), true);
}

async function expectOneEntryHistory(row: Row, written: SessionState, proposal = false): Promise<void> {
  const { stacks } = await expectHistory(row.host, { past: 1, future: 0,
    undo: [proposal ? UNDO_PROPOSAL : UNDO_WRITE], redo: [proposal ? REDO_PROPOSAL : REDO_WRITE] });
  expect(stacks.past).toEqual([row.doc0]);
  expectRowChemistry(row, stacks.past[0]!, false);
  expect(stacks.future).toEqual([]);
  expect(row.host.document()).toEqual(written.document);
  expectRowChemistry(row, row.host.document(), row.driver.previewsInDocument);
}

async function acceptProposal(row: Row, previousStatus: string): Promise<void> {
  await act(async () => {
    window.dispatchEvent(new CustomEvent(ANALYSIS_WINDOW_ACTION_EVENT,
      { detail: { kind: "acceptPluginProposal", proposalId: row.proposalId } }));
  });
  await drain(() => row.host.status() !== previousStatus);
}

function proposalPending(row: Row): boolean {
  return captured.runtime!.host.listProposedPatches("pending").some(candidate => candidate.id === row.proposalId);
}

describe("plugin writes and proposal accepts during canvas sessions", () => {
  TABLE_A.forEach((id, index) => {
    const platform = SESSION_PLATFORMS[index % 3]!;
    it(`${id}: plugin write waits for the session and lands after it`, async () => {
      await mountRow(id, platform, false, async row => {
        const { host, driver, gesture, held } = row;
        const write = await row.startWrite();
        await drain(() => host.status() === WAIT);
        expect(write.settled).toBe(false);
        expect(write.receipt).toBeUndefined();
        expect(write.failure).toBeUndefined();
        expect(readState(host)).toEqual({ ...held, status: WAIT });
        expect(captionIn(host.document())).toBeUndefined();
        expect(expectHeld(host, gesture.pointerId, driver.captureOwnerKind)).toBe(gesture.ownerAtStart);
        expectRowChemistry(row, host.document(), driver.previewsInDocument);

        await row.finish();
        await act(async () => { await write.invocation; });
        expectCaptionLanded(host, write);
        expectReleasedCapture(row);
        expectQuiet(host, { absent: driver.previewSelector ? [driver.previewSelector] : [] });
        const written = readState(host);
        expectRowChemistry(row, written.document, true);
        await expectTwoEntryHistory(row, written);
      });
    });
  });

  it("polyline-draw: plugin write refused after 60 s while the path stays open", async () => {
    await mountRow("polyline-draw", SESSION_PLATFORMS[TABLE_A.length % 3]!, false, async row => {
      const { host, gesture, held } = row;
      const write = await row.startWrite();
      await drain(() => host.status() === WAIT);
      expect(write.settled).toBe(false);
      expect(readState(host)).toEqual({ ...held, status: WAIT });
      expect(captionIn(host.document())).toBeUndefined();
      expectHeld(host, gesture.pointerId, "none");
      for (let index = 0; index < 6; index += 1) host.separatePresses();
      await host.keyUp("Shift");
      await drain(() => write.settled);
      expect(String(write.failure)).toContain(REFUSED);
      expect(write.receipt).toBeUndefined();
      expect(readState(host)).toEqual({ ...held, status: WAIT });
      expect(host.container.querySelector('[data-polyline-art-preview-layer="true"]')).not.toBeNull();
      expect(captionIn(host.document())).toBeUndefined();
      expectHeld(host, gesture.pointerId, "none");
      expectRowChemistry(row, host.document(), false);

      await row.finish();
      expectGestureOnlyDocument(row.driver, row.doc0, host.document(), gesture);
      expect(captionIn(host.document())).toBeUndefined();
      expectHeld(host, gesture.pointerId, "none");
      const written = readState(host);
      expectRowChemistry(row, written.document, false);
      const { stacks } = await expectHistory(host, { past: 1, future: 0,
        undo: ["Undid last document change"], redo: ["Redid document change"] });
      expect(stacks.past).toEqual([row.doc0]);
      expectRowChemistry(row, stacks.past[0]!, false);
      expect(stacks.future).toEqual([]);
      expect(host.document()).toEqual(written.document);
      expectRowChemistry(row, host.document(), false);
    });
  });

  IMMEDIATE.forEach((id, offset) => {
    const index = TABLE_A.length + 1 + offset;
    const platform = SESSION_PLATFORMS[index % 3]!;
    it(`${id}: plugin write lands at once and the session goes on`, async () => {
      await mountRow(id, platform, false, async row => {
        const { host, driver, gesture } = row;
        const write = await row.startWrite();
        await drain(() => write.settled);
        expectCaptionLanded(host, write);
        expect(expectHeld(host, gesture.pointerId, driver.captureOwnerKind)).toBe(gesture.ownerAtStart);
        expect(host.container.querySelector(driver.previewSelector!)).not.toBeNull();
        expectRowChemistry(row, host.document(), false);

        await row.finish();
        expectReleasedCapture(row);
        if (id === "tape-measure") {
          expect(host.status()).toBe("Measure: 2.43 in");
          const overlay = host.container.querySelector(".tape-measure-overlay");
          expect(overlay?.hasAttribute("data-tape-measure-dragging")).toBe(false);
          const line = overlay?.querySelector(".tape-measure-line");
          for (const [name, value] of [["x1", "100"], ["y1", "100"], ["x2", "300"], ["y2", "220"]]) {
            expect(line?.getAttribute(name)).toBe(value);
          }
          expect(host.document().selection.objectIds).toEqual([CAPTION.id]);
        } else {
          expect(host.status()).toBe("Selected object");
          const rectangle = onlyObject(row.clone, "graphic");
          expect(host.document().selection.objectIds).toEqual([rectangle.id]);
        }
        expectQuiet(host, { absent: [driver.previewSelector!] });
        const written = readState(host);
        expectRowChemistry(row, written.document, false);
        await expectOneEntryHistory(row, written);
      });
    });
  });

  it("table-column-drag: plugin write lands at once and ends the column drag", async () => {
    const index = TABLE_A.length + 1 + IMMEDIATE.length;
    await mountRow("table-column-drag", SESSION_PLATFORMS[index % 3]!, false, async row => {
      const { host, gesture } = row;
      const write = await row.startWrite();
      await drain(() => write.settled);
      expectCaptionLanded(host, write);
      expect(host.container.querySelector("[data-table-column-resizer]")).toBeNull();
      expect(host.captures.owner(gesture.pointerId)?.isConnected ?? false).toBe(false);
      const table = onlyObject(host.document(), "table");
      expect(table.columns[0]!.width).toEqual({ mode: "fixed", px: 100 });
      expect(table.columns[1]!.width).toEqual({ mode: "fixed", px: 110 });
      expectRowChemistry(row, host.document(), false);

      const beforeLate = readState(host);
      const delivered = await sendToOwnerWitnessed(host, "pointerup", gesture.end, gesture.pointerId);
      expect(delivered.target).toBe(host.page());
      row.ended = true;
      await host.flushFrames();
      await host.keyUp("Shift");
      expect(readState(host)).toEqual(beforeLate);
      expect(host.document()).toBe(beforeLate.document);
      const lateTable = onlyObject(host.document(), "table");
      expect(lateTable.columns[0]!.width).toEqual({ mode: "fixed", px: 100 });
      expect(lateTable.columns[1]!.width).toEqual({ mode: "fixed", px: 110 });
      expectRowChemistry(row, host.document(), false);
      await expectOneEntryHistory(row, beforeLate);
    });
  });

  SESSION_PLATFORMS.forEach(platform => {
    // Was the pinned defect write-during-held-bond-commits-preview (Select All then Rotate 90 committed the
    // preview bond). Owner decision 2 (2026-12-04, F-undo-write-mid-drag): both menu commands are refused
    // during the held press and change nothing; the release then adds exactly the bond as one Undo step.
    it(`placement-bond-on-page on ${platform}: menu commands during a held Bond press are refused and the release adds only the bond (write-during-held-bond-commits-preview, fixed)`, async () => {
      await mountRow("placement-bond-on-page", platform, false, async row => {
        const { host, gesture, driver } = row;
        const initial = chemistryOf(row.clone);
        expect(initial.moleculeIds).toHaveLength(1);
        const initialMolecule = initial.molecules[initial.moleculeIds[0]!]!;
        expect(initialMolecule.atomCount).toBe(2);
        expect(initialMolecule.bondCount).toBe(1);
        expect(initialMolecule.bondOrders).toEqual(["single"]);
        const previewed = host.document();
        expect(readState(host).dirty).toBe(false);
        expect(chemistryOf(previewed).moleculeIds).toHaveLength(2);
        const expectTwoNeutralMolecules = (document: ChemDraftDocument) => {
          expectSameChemistry(document, row.clone, { added: 1 });
          const chemistry = chemistryOf(document);
          expect(chemistry.moleculeIds).toHaveLength(2);
          expect(Object.values(chemistry.molecules).reduce((sum, molecule) => sum + molecule.atomCount, 0)).toBe(4);
          expect(Object.values(chemistry.molecules).reduce((sum, molecule) => sum + molecule.bondCount, 0)).toBe(2);
          for (const id of chemistry.moleculeIds) {
            const molecule = moleculeIdentity(document, id);
            expect(molecule.atomCount).toBe(2);
            expect(molecule.bondCount).toBe(1);
            expect(molecule.elements).toEqual(["C", "C"]);
            expect(molecule.formalCharges).toEqual([0, 0]);
            expect(molecule.bondOrders).toEqual(["single"]);
            expect(molecule.atoms.every(atom => atom.markRadicals === 0)).toBe(true);
          }
        };
        expectTwoNeutralMolecules(previewed);

        for (const command of ["edit.selectAll", "layout.rotate90"]) {
          await host.command(command);
          const state = readState(host);
          expect(state.status, command).toBe(HELD_GESTURE_EDIT_STATUS);
          expect(state.document, command).toBe(previewed);
          expect(state.dirty, command).toBe(false);
          expect(state.canUndo, command).toBe(false);
          expect(state.canRedo, command).toBe(false);
          expect(expectHeld(host, gesture.pointerId, "page"), command).toBe(gesture.ownerAtStart);
        }

        await row.finish();
        expectReleasedCapture(row);
        const released = readState(host);
        expect(released.status).toBe("Inserted rotated single bond molecule");
        expect(released.dirty).toBe(true);
        expectGestureOnlyDocument(driver, row.doc0, released.document, gesture);
        expectTwoNeutralMolecules(released.document);
        const { stacks } = await expectHistory(host, { past: 1, future: 0,
          undo: [driver.undoStatus!], redo: [driver.redoStatus!] });
        expect(stacks.past).toEqual([row.doc0]);
        expect(stacks.future).toEqual([]);
        expect(host.document()).toEqual(released.document);
        expectTwoNeutralMolecules(host.document());
      });
    });
  });

  ["object-drag-molecule", "polyline-draw"].forEach((id, offset) => {
    const index = TABLE_A.length + 1 + IMMEDIATE.length + 1 + offset;
    const platform = SESSION_PLATFORMS[index % 3]!;
    it(`${id}: proposal accept waits for the session and lands after a second accept`, async () => {
      await mountRow(id, platform, true, async row => {
        const { host, driver, gesture, held } = row;
        await acceptProposal(row, held.status);
        expect(host.status()).toBe(PROPOSAL_WAIT);
        expect(proposalPending(row)).toBe(true);
        expect(host.document()).toBe(held.document);
        expect(expectHeld(host, gesture.pointerId, driver.captureOwnerKind)).toBe(gesture.ownerAtStart);
        expect(captionIn(host.document())).toBeUndefined();
        expectRowChemistry(row, host.document(), driver.previewsInDocument);

        await row.finish();
        expect(proposalPending(row)).toBe(true);
        expect(captionIn(host.document())).toBeUndefined();
        expectGestureOnlyDocument(driver, row.doc0, host.document(), gesture);
        expectReleasedCapture(row);
        await acceptProposal(row, host.status());
        expect(host.status()).toBe(PROPOSAL_LANDED);
        expect(proposalPending(row)).toBe(false);
        expect(captionIn(host.document())).toMatchObject({ text: "caption", x: 600, y: 900 });
        expect(host.document().selection.objectIds).toEqual([CAPTION.id]);
        expect(host.snapshot().selectedNativeMoleculePart).toBeUndefined();
        expect(host.dirty()).toBe(true);
        const written = readState(host);
        expectRowChemistry(row, written.document, true);
        await expectTwoEntryHistory(row, written, true);
      });
    });
  });

  it("marquee: proposal accept lands at once and the session goes on", async () => {
    const index = TABLE_A.length + 1 + IMMEDIATE.length + 1 + 2;
    await mountRow("marquee", SESSION_PLATFORMS[index % 3]!, true, async row => {
      const { host, gesture } = row;
      await acceptProposal(row, row.held.status);
      expect(host.status()).toBe(PROPOSAL_LANDED);
      expect(proposalPending(row)).toBe(false);
      expect(captionIn(host.document())).toMatchObject({ text: "caption", x: 600, y: 900 });
      expect(host.document().selection.objectIds).toEqual([CAPTION.id]);
      expect(host.dirty()).toBe(true);
      expect(expectHeld(host, gesture.pointerId, "page")).toBe(gesture.ownerAtStart);
      expect(host.container.querySelector(row.driver.previewSelector!)).not.toBeNull();
      expectRowChemistry(row, host.document(), false);

      await row.finish();
      expectReleasedCapture(row);
      expect(host.status()).toBe("Selected object");
      expect(host.document().selection.objectIds).toEqual([onlyObject(row.clone, "graphic").id]);
      const written = readState(host);
      expectRowChemistry(row, written.document, false);
      await expectOneEntryHistory(row, written, true);
    });
  });
});
