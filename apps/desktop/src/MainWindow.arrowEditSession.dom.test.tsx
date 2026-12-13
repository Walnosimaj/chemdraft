// @vitest-environment jsdom
// The arrow-edit session: dragging an electron push arrow's round handle through the mounted main
// window, on macOS, Windows and Linux (passed in as the shortcutPlatform prop). The rows pin what the
// drag does (preview, one unlabeled commit, Undo and Redo, Escape, lost capture and the capture owner
// at each step). Pointercancel, like Escape and lost capture, restores the starting curve without history.
import type { ChemDraftDocument, MechanismArrowObject, MoleculeObject } from "@chemdraft/chem-core";
import { describe, expect, it } from "vitest";
import { createMechanismArrowBetween, createPhase4Document, insertNativeSingleBondMolecule } from "./documentWorkflow";
import { SESSION_PLATFORMS, sessionDriver, type SessionGesture, type SessionHost, type SessionPlatform,
  type SessionPoint } from "./testSupport/sessionDrivers";
import { expectHeld, expectHistory, expectReleased, expectSameChemistry, readState, sendToOwnerWitnessed,
  sendWitnessed, withSessionHost } from "./testSupport/sessionAssertions";

const ADJUSTED = "Adjusted electron push arrow";
const CANCELED = "Electron push arrow edit canceled";
const UNDO_STATUS = "Undid last document change";
const REDO_STATUS = "Redid document change";
const MOVED: SessionPoint = { x: 316, y: 310 };
const H0_SELECTOR = '[data-mechanism-handle-index="0"]';
const H1_SELECTOR = '[data-mechanism-handle-index="1"]';
const HANDLE_SELECTOR = "[data-mechanism-handle-index]";

interface ArrowSession {
  host: SessionHost;
  clone: ChemDraftDocument;
  arrowId: string;
  D0: ChemDraftDocument;
  dirty0: boolean;
  C0: SessionPoint;
  begin(pointerId: number): Promise<SessionGesture>;
}

const at = (point: SessionPoint, dx: number, dy: number): SessionPoint => ({ x: point.x + dx, y: point.y + dy });

function objectIds(document: ChemDraftDocument): string[] {
  return document.pages.flatMap(page => page.objects.map(object => object.id)).sort();
}

function arrowOf(document: ChemDraftDocument, arrowId: string): MechanismArrowObject {
  const object = document.pages.flatMap(page => page.objects).find(candidate => candidate.id === arrowId);
  if (!object || object.type !== "mechanism-arrow") throw new Error(`Expected electron push arrow ${arrowId}.`);
  return object;
}

function controls(document: ChemDraftDocument, arrowId: string): MechanismArrowObject["controlPoints"] {
  return arrowOf(document, arrowId).controlPoints;
}

function arrowIdOf(clone: ChemDraftDocument): string {
  const arrow = clone.pages.flatMap(page => page.objects).find(object => object.type === "mechanism-arrow");
  if (!arrow) throw new Error("Expected an electron push arrow in the fixture.");
  return arrow.id;
}

function handle(host: SessionHost, selector: string): Element {
  const element = host.container.querySelector(selector);
  if (!element) throw new Error(`Expected ${selector}.`);
  return element;
}

function focusCanvas(host: SessionHost) {
  const canvas = host.container.querySelector<HTMLElement>(".canvas-region");
  if (!canvas) throw new Error("Expected .canvas-region.");
  canvas.focus();
  expect(window.document.activeElement).toBe(canvas);
}

/** At every ending: the fixture's molecules are the clone's, and no object was added or removed. */
function expectFixtureChemistry(host: SessionHost, clone: ChemDraftDocument) {
  expectSameChemistry(host.document(), clone);
  expect(objectIds(host.document())).toEqual(objectIds(clone));
}

/** W, before any history command: the written document, its control points, anchors, unsaved flag and availability. */
function expectWritten(host: SessionHost, arrowId: string, start: ChemDraftDocument, points: SessionPoint[]): ChemDraftDocument {
  const written = host.document();
  expect(controls(written, arrowId)).toEqual(points);
  expect(arrowOf(written, arrowId).source).toEqual(arrowOf(start, arrowId).source);
  expect(arrowOf(written, arrowId).target).toEqual(arrowOf(start, arrowId).target);
  expect(host.dirty()).toBe(true);
  expect(host.canUndo()).toBe(true);
  expect(host.canRedo()).toBe(false);
  return written;
}

/** W, the history part: one unlabeled entry; Undo restores the start document and Redo the written one. */
async function expectOneEntry(host: SessionHost, start: ChemDraftDocument, written: ChemDraftDocument) {
  await expectHistory(host, { past: 1, future: 0, undo: [UNDO_STATUS], redo: [REDO_STATUS] });
  await host.command("edit.undo");
  expect(host.document()).toEqual(start);
  await host.command("edit.redo");
  expect(host.document()).toEqual(written);
}

/** W in full, after a writing ending of fixture A. */
async function expectWrite(session: ArrowSession, point: SessionPoint) {
  const { host, arrowId, D0 } = session;
  const points = controls(D0, arrowId).map((control, index) => (index === 0 ? point : control));
  const written = expectWritten(host, arrowId, D0, points);
  await expectOneEntry(host, D0, written);
}

/** E, after an ending that writes nothing. */
async function expectNoEntry(host: SessionHost) {
  await expectHistory(host, { past: 0, future: 0 });
}

async function mountA(platform: SessionPlatform, tool: string, run: (session: ArrowSession) => Promise<void>) {
  const driver = sessionDriver("mechanism-handle");
  const fixture = driver.document();
  const clone = structuredClone(fixture);
  const arrowId = arrowIdOf(clone);
  await withSessionHost({ document: fixture, platform, tool }, async host => {
    expect(readState(host).tabId).toBe("initial");
    expect(objectIds(host.document())).toEqual(objectIds(clone));
    expect(host.container.querySelectorAll(HANDLE_SELECTOR)).toHaveLength(1);
    const D0 = host.document();
    const dirty0 = host.dirty();
    const C0 = controls(D0, arrowId)[0];
    expect(C0).toEqual({ x: 236, y: 260 });
    const session: ArrowSession = {
      host, clone, arrowId, D0, dirty0, C0,
      // S: right after every begin, the handle holds capture, the curve previews, and nothing is written.
      async begin(pointerId) {
        const gesture = await driver.begin(host, { tabId: "initial", pointerId });
        const H0 = expectHeld(host, pointerId, "handle");
        expect(H0).toBe(gesture.ownerAtStart);
        expect(H0).toBe(handle(host, H0_SELECTOR));
        expect(gesture.end).toEqual(MOVED);
        expect(controls(host.document(), arrowId)[0]).toEqual(MOVED);
        const state = readState(host);
        expect(state.dirty).toEqual(dirty0);
        expect(state.canUndo).toBe(false);
        expect(state.canRedo).toBe(false);
        return gesture;
      }
    };
    await run(session);
    expect(host.captures.foreignReleases).toEqual([]);
  });
}

describe.each(SESSION_PLATFORMS)("arrow-edit session (%s)", platform => {
  it("drag and release commits one unlabeled entry", async () => {
    await mountA(platform, "tool.select", async session => {
      const { host, clone, arrowId, D0, dirty0, C0 } = session;
      expect(host.captures.owner(31)).toBeUndefined();
      const H0 = handle(host, H0_SELECTOR);
      host.separatePresses();
      await host.pointer(H0, "pointerdown", C0, 31);
      expect(expectHeld(host, 31, "handle")).toBe(H0);
      expect(host.captures.sets.filter(record => record.pointerId === 31)).toHaveLength(1);
      expect(host.container.querySelector(".selection-marquee")).toBeNull();
      expect(host.document()).toBe(D0);

      const first = await sendToOwnerWitnessed(host, "pointermove", at(C0, 40, 25), 31);
      expect(first.target).toBe(H0);
      await host.flushFrames();
      expect(controls(host.document(), arrowId)[0]).toEqual({ x: 276, y: 285 });
      expectFixtureChemistry(host, clone);
      expect(host.canUndo()).toBe(false);
      expect(host.canRedo()).toBe(false);
      expect(host.dirty()).toEqual(dirty0);

      const second = await sendToOwnerWitnessed(host, "pointermove", at(C0, 80, 50), 31);
      expect(second.target).toBe(H0);
      await host.flushFrames();
      expect(controls(host.document(), arrowId)[0]).toEqual(MOVED);
      expectFixtureChemistry(host, clone);
      expect(host.canUndo()).toBe(false);
      expect(host.canRedo()).toBe(false);
      expect(host.dirty()).toEqual(dirty0);

      const up = await sendToOwnerWitnessed(host, "pointerup", MOVED, 31);
      expect(up.target).toBe(H0);
      expect(expectReleased(host, 31, "pointerup")).toBe(H0);
      expect(host.captures.releases.filter(record => record.pointerId === 31)).toEqual([]);
      expect(host.status()).toBe(ADJUSTED);
      expect(host.canUndo()).toBe(true);
      expect(host.dirty()).toBe(true);
      expectFixtureChemistry(host, clone);
      const points = controls(D0, arrowId).map((control, index) => (index === 0 ? MOVED : control));
      const written = expectWritten(host, arrowId, D0, points);

      focusCanvas(host);
      await host.commandKey("z");
      expect(host.status()).toBe(UNDO_STATUS);
      expect(host.document()).toEqual(D0);
      focusCanvas(host);
      await host.redoKey();
      expect(host.status()).toBe(REDO_STATUS);
      expect(host.document()).toEqual(written);

      await expectWrite(session, MOVED);
      expectFixtureChemistry(host, clone);
    });
  });

  it("press and release without a move commits nothing", async () => {
    await mountA(platform, "tool.select", async ({ host, clone, D0, dirty0, C0 }) => {
      const H0 = handle(host, H0_SELECTOR);
      host.separatePresses();
      await host.pointer(H0, "pointerdown", C0, 32);
      expect(expectHeld(host, 32, "handle")).toBe(H0);
      expect(host.document()).toBe(D0);
      const s = host.status();

      const up = await sendToOwnerWitnessed(host, "pointerup", C0, 32);
      expect(up.target).toBe(H0);
      expect(expectReleased(host, 32, "pointerup")).toBe(H0);
      expect(host.captures.releases.filter(record => record.pointerId === 32)).toEqual([]);
      const state = readState(host);
      expect(state.document).toBe(D0);
      expect(state.canUndo).toBe(false);
      expect(state.dirty).toEqual(dirty0);
      expect(state.status).toBe(s);
      expect(state.status).not.toBe(ADJUSTED);
      expectFixtureChemistry(host, clone);
      await expectNoEntry(host);

      await host.command("edit.undo");
      expect(host.status()).toBe("Nothing to undo");
      expect(host.document()).toBe(D0);
      expectFixtureChemistry(host, clone);
    });
  });

  it("a one-pixel move sets the control point with no threshold or grab offset", async () => {
    await mountA(platform, "tool.select", async session => {
      const { host, clone, arrowId, D0, C0 } = session;
      const H0 = handle(host, H0_SELECTOR);
      host.separatePresses();
      await host.pointer(H0, "pointerdown", at(C0, 3, 3), 33);
      expect(expectHeld(host, 33, "handle")).toBe(H0);
      expect(host.document()).toBe(D0);

      const move = await sendToOwnerWitnessed(host, "pointermove", at(C0, 4, 3), 33);
      expect(move.target).toBe(H0);
      await host.flushFrames();
      expect(controls(host.document(), arrowId)[0]).toEqual({ x: 240, y: 263 });

      const up = await sendToOwnerWitnessed(host, "pointerup", at(C0, 4, 3), 33);
      expect(up.target).toBe(H0);
      expect(expectReleased(host, 33, "pointerup")).toBe(H0);
      expect(host.captures.releases.filter(record => record.pointerId === 33)).toEqual([]);
      expect(host.status()).toBe(ADJUSTED);
      expect(host.canUndo()).toBe(true);
      expectFixtureChemistry(host, clone);
      await expectWrite(session, { x: 240, y: 263 });
      expectFixtureChemistry(host, clone);
    });
  });

  it("Escape restores the starting curve and releases capture", async () => {
    await mountA(platform, "tool.select", async session => {
      const { host, clone, D0, dirty0 } = session;
      const first = await session.begin(35);
      const H0 = first.ownerAtStart;
      focusCanvas(host);
      await host.key("Escape");
      expect(expectReleased(host, 35, "release")).toBe(H0);
      expect(host.captures.releases.filter(record => record.pointerId === 35)).toEqual([{ element: H0, pointerId: 35 }]);
      expect(host.captures.implicitDrops.filter(record => record.pointerId === 35)).toEqual([]);
      const state = readState(host);
      expect(state.document).toEqual(D0);
      expect(state.status).toBe(CANCELED);
      expect(state.canUndo).toBe(false);
      expect(state.dirty).toEqual(dirty0);
      expectFixtureChemistry(host, clone);
      await expectNoEntry(host);

      const second = await session.begin(39);
      await second.release();
      expect(expectReleased(host, 39, "pointerup")).toBe(second.ownerAtStart);
      expect(host.captures.releases.filter(record => record.pointerId === 39)).toEqual([]);
      expect(host.status()).toBe(ADJUSTED);
      expectFixtureChemistry(host, clone);
      await expectWrite(session, MOVED);
      expectFixtureChemistry(host, clone);
    });
  });

  it("lost capture restores the starting curve", async () => {
    await mountA(platform, "tool.select", async session => {
      const { host, clone, D0, dirty0 } = session;
      const gesture = await session.begin(36);
      const H0 = gesture.ownerAtStart;
      const seen: Array<{ target: EventTarget | null; pointerId: unknown }> = [];
      const listener = (event: Event) => { seen.push({ target: event.target, pointerId: "pointerId" in event ? event.pointerId : undefined }); };
      window.addEventListener("lostpointercapture", listener, true);
      try {
        await host.loseCapture(36);
      } finally {
        window.removeEventListener("lostpointercapture", listener, true);
      }
      expect(seen).toEqual([{ target: H0, pointerId: 36 }]);
      expect(expectReleased(host, 36, "lost")).toBe(H0);
      expect(host.captures.releases.filter(record => record.pointerId === 36)).toEqual([]);
      const state = readState(host);
      expect(state.document).toEqual(D0);
      expect(state.status).toBe(CANCELED);
      expect(state.canUndo).toBe(false);
      expect(state.dirty).toEqual(dirty0);
      expectFixtureChemistry(host, clone);
      await expectNoEntry(host);
    });
  });

  it("pointercancel on the handle restores the starting curve without an Undo step (arrow-handle-cancel-commits-curve, fixed)", async () => {
    await mountA(platform, "tool.select", async session => {
      const { host, clone, arrowId, D0, dirty0, C0 } = session;
      const gesture = await session.begin(37);
      await gesture.cancel();
      // Regression for arrow-handle-cancel-commits-curve: cancel restores, rather than commits, the preview.
      expect(expectReleased(host, 37, "pointercancel")).toBe(gesture.ownerAtStart);
      expect(host.captures.releases.filter(record => record.pointerId === 37)).toEqual([]);
      expect(host.document()).toEqual(D0);
      expect(controls(host.document(), arrowId)[0]).toEqual(C0);
      expect(host.status()).toBe(CANCELED);
      expect(host.canUndo()).toBe(false);
      expect(host.canRedo()).toBe(false);
      expect(host.dirty()).toBe(dirty0);
      expectFixtureChemistry(host, clone);
      await expectNoEntry(host);

      await host.command("edit.undo");
      expect(host.status()).toBe("Nothing to undo");
      expect(host.document()).toBe(D0);
      expectFixtureChemistry(host, clone);
    });
  });

  // Round 3: the handle's pointercancel ends the edit through the same cleanup as Escape and lost capture,
  // which clears the hover state and arrowEditTargetId. The atom hovered before the press is no longer
  // Delete's target after any of the three endings: Delete takes the arrow under the pointer's last
  // position instead, identically for each. The control row shows that hover would otherwise be live.
  it.each(["control: no drag", "Escape", "lost capture", "pointercancel"] as const)(
    "a hovered atom does not outlive a handle edit ended by %s", async ending => {
    await mountA(platform, "tool.select", async session => {
      const { host, clone, arrowId, D0 } = session;
      const molecule = D0.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule")!;
      const atom = molecule.atoms[2]!;
      await host.pointer(host.objectElement(molecule.id), "pointermove", atom, 7, { buttons: 0 });
      if (ending !== "control: no drag") {
        const gesture = await session.begin(41);
        if (ending === "Escape") {
          focusCanvas(host);
          await host.key("Escape");
        } else if (ending === "lost capture") await host.loseCapture(41);
        else await gesture.cancel();
        expect(host.status()).toBe(CANCELED);
        expect(host.document()).toEqual(D0);
      }
      focusCanvas(host);
      await host.key("Delete");
      if (ending === "control: no drag") {
        const after = host.document().pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
        expect(after?.atoms.some(candidate => candidate.id === atom.id) ?? false).toBe(false);
        return;
      }
      expect(objectIds(host.document())).toEqual(objectIds(D0).filter(id => id !== arrowId));
      expectSameChemistry(host.document(), clone);
    });
  });

  it("another pointer leaves the arrow and its capture alone during a drag", async () => {
    await mountA(platform, "tool.select", async session => {
      const { host, clone, arrowId } = session;
      const gesture = await session.begin(31);
      const H0 = gesture.ownerAtStart;
      if (!H0) throw new Error("Expected the handle to hold capture.");
      const arrow = arrowOf(host.document(), arrowId);
      const expectUntouched = () => {
        expect(arrowOf(host.document(), arrowId)).toEqual(arrow);
        expect(expectHeld(host, 31, "handle")).toBe(H0);
        expectHeld(host, 44, "none");
        expect(host.canUndo()).toBe(false);
        expect(host.canRedo()).toBe(false);
      };
      await sendWitnessed(host, H0, "pointermove", { x: 200, y: 200 }, 44);
      expectUntouched();
      await sendWitnessed(host, H0, "pointerup", { x: 200, y: 200 }, 44);
      expectUntouched();

      const move = await sendToOwnerWitnessed(host, "pointermove", { x: 330, y: 320 }, 31);
      expect(move.target).toBe(H0);
      await host.flushFrames();
      expect(controls(host.document(), arrowId)[0]).toEqual({ x: 330, y: 320 });
      await gesture.release();
      expect(expectReleased(host, 31, "pointerup")).toBe(H0);
      expect(host.captures.releases.filter(record => record.pointerId === 31)).toEqual([]);
      expect(controls(host.document(), arrowId)[0]).toEqual({ x: 330, y: 320 });
      expect(host.status()).toBe(ADJUSTED);
      expectFixtureChemistry(host, clone);
      await expectWrite(session, { x: 330, y: 320 });
      expectFixtureChemistry(host, clone);
    });
  });

  it("the handle drags with the electron push arrow tool active", async () => {
    await mountA(platform, "tool.mechanismArrow", async session => {
      const { host, clone } = session;
      const toolSelector = "[data-active-tool='tool.mechanismArrow']";
      expect(handle(host, H0_SELECTOR).isConnected).toBe(true);
      expect(host.container.querySelector(toolSelector)).not.toBeNull();
      const gesture = await session.begin(38);
      expect(host.container.querySelector(".mechanism-arrow-preview-overlay")).toBeNull();
      await gesture.release();
      expect(expectReleased(host, 38, "pointerup")).toBe(gesture.ownerAtStart);
      expect(host.captures.releases.filter(record => record.pointerId === 38)).toEqual([]);
      expect(host.status()).toBe(ADJUSTED);
      expect(host.container.querySelector(toolSelector)).not.toBeNull();
      expectFixtureChemistry(host, clone);
      expect(host.container.querySelector(".mechanism-arrow-preview-overlay")).toBeNull();
      expect(host.canUndo()).toBe(true);
      await expectWrite(session, MOVED);
      expectFixtureChemistry(host, clone);
    });
  });

  it("fixture B: the second handle moves only its own control point", async () => {
    let b = insertNativeSingleBondMolecule(createPhase4Document("Arrow edit B"), { x: 150, y: 150 });
    const source = b.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule");
    if (!source) throw new Error("Expected the source molecule.");
    b = insertNativeSingleBondMolecule(b, { x: 350, y: 150 });
    const target = b.pages[0].objects.find((object): object is MoleculeObject => object.type === "molecule" && object.id !== source.id);
    if (!target) throw new Error("Expected the target molecule.");
    b = createMechanismArrowBetween(b, "full-headed",
      { kind: "atom", objectId: source.id, atomId: source.atoms[0].id },
      { kind: "atom", objectId: target.id, atomId: target.atoms[0].id });
    const clone = structuredClone(b);
    const arrowId = arrowIdOf(clone);
    await withSessionHost({ document: b, platform, tool: "tool.select" }, async host => {
      expect(readState(host).tabId).toBe("initial");
      expect(objectIds(host.document())).toEqual(objectIds(clone));
      expect(host.container.querySelectorAll(HANDLE_SELECTOR)).toHaveLength(2);
      const mounted = host.document();
      const [P0, P1] = controls(mounted, arrowId);
      const H1 = handle(host, H1_SELECTOR);

      host.separatePresses();
      await host.pointer(H1, "pointerdown", P1, 34);
      expect(expectHeld(host, 34, "handle")).toBe(H1);
      expect(host.document()).toBe(mounted);

      const move = await sendToOwnerWitnessed(host, "pointermove", { x: 300, y: 90 }, 34);
      expect(move.target).toBe(H1);
      await host.flushFrames();
      expect(controls(host.document(), arrowId)[1]).toEqual({ x: 300, y: 90 });
      expect(controls(host.document(), arrowId)[0]).toEqual(P0);

      const up = await sendToOwnerWitnessed(host, "pointerup", { x: 300, y: 90 }, 34);
      expect(up.target).toBe(H1);
      expect(expectReleased(host, 34, "pointerup")).toBe(H1);
      expect(host.captures.releases.filter(record => record.pointerId === 34)).toEqual([]);
      expect(controls(host.document(), arrowId)).toEqual([P0, { x: 300, y: 90 }]);
      expect(host.status()).toBe(ADJUSTED);
      expectFixtureChemistry(host, clone);
      const written = expectWritten(host, arrowId, mounted, [P0, { x: 300, y: 90 }]);
      await expectOneEntry(host, mounted, written);
      expectFixtureChemistry(host, clone);
      expect(host.captures.foreignReleases).toEqual([]);
    });
  });
});
