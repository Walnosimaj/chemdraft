// @vitest-environment jsdom
// The hold wins (2026-12-11, round 5 of the held-press write job), mounted, on macOS and Windows (passed in
// as the shortcutPlatform prop): during ANY held gesture, a placement press or not, an assistant write that
// replaces the present in place (`port.amend`, an amending `port.commitRequest`) and changes the document's
// content is refused whole, before anything changes, with the same typed refusal and status a held placement
// press gives (`HeldPressWriteRefusal`). Such a write records no Undo entry of its own, so it could not be
// kept under the drag as its own step: it replaced the drag's preview, the next pointer move rebuilt the
// preview from the drag's start document and erased it, and the release recorded only the drag.
// A write equal to the preview records nothing and sets nothing; after the release the same write lands.
import { describe, expect, it } from "vitest";
import { applyPatch, type ChemDraftDocument, type GraphicObject } from "@chemdraft/chem-core";
import { getAssistantHistoryPort, guardWithWriteBase } from "./assistant/historyPort";
import { HeldPressWriteRefusal, heldPressWriteRefusalMessage } from "./interaction/heldDragWrite";
import { insertNativeArtGraphicObject, selectDocumentObjects } from "./documentWorkflow";
import { readState, withSessionHost } from "./testSupport/sessionAssertions";
import { sessionDriver, type SessionGesture, type SessionHost } from "./testSupport/sessionDrivers";

const PLATFORMS = ["macos", "windows"] as const;
type Platform = typeof PLATFORMS[number];
type Route = "amend" | "commitRequest";
const ASSISTANT_REFUSAL = heldPressWriteRefusalMessage("Assistant");
const ASSISTANT_LABEL = "Assistant edit";
const AMENDED_X = 640;

function rectangle(document: ChemDraftDocument): GraphicObject {
  const found = document.pages.flatMap(page => page.objects).find((object): object is GraphicObject => object.type === "graphic");
  if (!found) throw new Error("Expected the assistant's rectangle.");
  return found;
}

/** The assistant's amend: its rectangle moved to `AMENDED_X`, computed from the live document. */
function amended(live: ChemDraftDocument): ChemDraftDocument {
  return applyPatch(live, { op: "updateObject", objectId: rectangle(live).id, changes: { x: AMENDED_X } });
}

/** Writes through the assistant's history port; returns what it threw, if anything. */
function assistantWrite(host: SessionHost, route: Route, after: ChemDraftDocument): unknown {
  const port = getAssistantHistoryPort();
  const tabId = host.activeTabId();
  const guard = guardWithWriteBase(port.writeBase?.(tabId));
  try {
    if (route === "amend") port.amend(tabId, after, ASSISTANT_LABEL, guard);
    else port.commitRequest!(tabId, after, ASSISTANT_LABEL, true, guard, port.writeBase?.(tabId));
  } catch (error) { return error; }
  return undefined;
}

/** The assistant's first write, recorded before the gesture: a rectangle added, the selection kept. */
async function assistantWritesOnce(host: SessionHost): Promise<ChemDraftDocument> {
  const before = host.document();
  const page = before.pages[0]!;
  const added = insertNativeArtGraphicObject(before, { x: 560, y: 140 }, "tool.art.rect");
  const after = selectDocumentObjects(added, before.selection.pageId ?? page.id, [...before.selection.objectIds]);
  const port = getAssistantHistoryPort();
  const tabId = host.activeTabId();
  port.push(tabId, before, after, ASSISTANT_LABEL, guardWithWriteBase(port.writeBase?.(tabId)));
  await host.flushFrames();
  const written = host.document();
  expect(rectangle(written).x).not.toBe(AMENDED_X);
  expect(host.canUndo()).toBe(true);
  return written;
}

/** Moves the held pointer away and back to where the gesture ends: each move rebuilds its preview. */
async function moveAgain(host: SessionHost, gesture: SessionGesture) {
  for (const point of [{ x: gesture.end.x + 7, y: gesture.end.y + 5 }, gesture.end]) {
    await host.pointerToOwner("pointermove", point, gesture.pointerId);
    await host.flushFrames();
  }
}

async function holdGesture(platform: Platform, driverId: "part-drag" | "rotate-molecule", writeFirst: boolean,
  run: (host: SessionHost, start: ChemDraftDocument, held: ChemDraftDocument, gesture: SessionGesture) => Promise<void>) {
  const driver = sessionDriver(driverId);
  await withSessionHost({ document: driver.document(), platform, tool: driver.tool }, async host => {
    const start = writeFirst ? await assistantWritesOnce(host) : host.document();
    await driver.prepare?.(host);
    const gesture = await driver.begin(host);
    const held = host.document();
    expect(held).not.toBe(start);
    expect(host.captures.owner(gesture.pointerId)).toBeDefined();
    await run(host, start, held, gesture);
    if (driverId === "rotate-molecule") await host.keyUp("Shift");
  });
}

/** The amend was refused whole: nothing changed, the gesture is still held, and the status says so. */
function expectRefusedWhole(host: SessionHost, held: ChemDraftDocument, before: ReturnType<typeof readState>,
  part: unknown, gesture: SessionGesture, thrown: unknown) {
  expect(thrown).toBeInstanceOf(HeldPressWriteRefusal);
  expect((thrown as Error).message).toBe(ASSISTANT_REFUSAL);
  const state = readState(host);
  expect(state.document).toBe(held);
  expect(state.canUndo).toBe(before.canUndo);
  expect(state.canRedo).toBe(before.canRedo);
  expect(state.dirty).toBe(before.dirty);
  expect(state.status).toBe(ASSISTANT_REFUSAL);
  expect(host.snapshot().selectedNativeMoleculePart).toEqual(part);
  expect(host.captures.owner(gesture.pointerId)).toBeDefined();
}

/** After the release: exactly the drag landed, as one Undo step on the assistant's write, and nothing of the
 *  refused amend is in the present or in any Undo or Redo entry. */
async function expectOnlyDragLanded(host: SessionHost, driverId: string, start: ChemDraftDocument, gesture: SessionGesture) {
  const driver = sessionDriver(driverId);
  driver.checkRelease(host, start, gesture);
  const released = host.document();
  expect(rectangle(released)).toEqual(rectangle(start));
  const { past, future } = await host.historyStacks({ past: 2, future: 0 });
  expect(future).toHaveLength(0);
  for (const document of [...past, released]) {
    const graphics = document.pages.flatMap(page => page.objects).filter(object => object.type === "graphic") as GraphicObject[];
    expect(graphics.some(graphic => graphic.x === AMENDED_X)).toBe(false);
  }
  await host.command("edit.undo");
  expect(host.status()).toBe(driver.undoStatus);
  expect(host.document().pages).toEqual(start.pages);
  await host.command("edit.redo");
  expect(host.status()).toBe(driver.redoStatus);
  expect(host.document().pages).toEqual(released.pages);
  expect(host.canRedo()).toBe(false);
}

describe.each(PLATFORMS)("an assistant amend that changes the document during a held non-placement gesture on %s", platform => {
  const cases = [
    ["part-drag", "amend"],
    ["part-drag", "commitRequest"],
    ["rotate-molecule", "amend"],
    ["rotate-molecule", "commitRequest"]
  ] as const;
  it.each(cases)("%s, %s: refused whole; after another move and the release only the drag lands", (driverId, route) =>
    holdGesture(platform, driverId, true, async (host, start, held, gesture) => {
      const before = readState(host);
      const part = host.snapshot().selectedNativeMoleculePart;
      const thrown = assistantWrite(host, route, amended(held));
      await host.flushFrames();
      expectRefusedWhole(host, held, before, part, gesture, thrown);
      await moveAgain(host, gesture);
      expect(rectangle(host.document()).x).not.toBe(AMENDED_X);
      await gesture.release();
      await expectOnlyDragLanded(host, driverId, start, gesture);
    }));
});

describe.each(PLATFORMS)("an assistant amend equal to a held part move's preview on %s", platform => {
  it.each(["amend", "commitRequest"] as const)("%s records nothing and sets no dirty flag; the move still lands", route =>
    holdGesture(platform, "part-drag", false, async (host, start, held, gesture) => {
      const before = readState(host);
      expect(before.dirty).toBe(false);
      expect(before.canUndo).toBe(false);
      const same = structuredClone(held);
      expect(assistantWrite(host, route, same)).toBeUndefined();
      await host.flushFrames();
      const state = readState(host);
      expect(state.document).toBe(held);
      expect(state.canUndo).toBe(false);
      expect(state.canRedo).toBe(false);
      expect(state.dirty).toBe(false);
      expect(state.status).toBe(before.status);
      expect(host.captures.owner(gesture.pointerId)).toBeDefined();
      await moveAgain(host, gesture);
      await gesture.release();
      const driver = sessionDriver("part-drag");
      driver.checkRelease(host, start, gesture);
      await host.historyStacks({ past: 1, future: 0 });
      await host.command("edit.undo");
      expect(host.status()).toBe(driver.undoStatus);
      expect(host.document().pages).toEqual(start.pages);
    }));
});

describe.each(PLATFORMS)("the same assistant amend after the release on %s", platform => {
  it.each(["amend", "commitRequest"] as const)("%s, refused while the part move was held, lands once it is released", route =>
    holdGesture(platform, "part-drag", true, async (host, start, held, gesture) => {
      expect(assistantWrite(host, route, amended(held))).toBeInstanceOf(HeldPressWriteRefusal);
      await gesture.release();
      const released = host.document();
      expect(rectangle(released)).toEqual(rectangle(start));
      expect(assistantWrite(host, route, amended(released))).toBeUndefined();
      await host.flushFrames();
      const landed = host.document();
      expect(rectangle(landed).x).toBe(AMENDED_X);
      expect(host.dirty()).toBe(true);
      // An amend replaces the present in place: the drag's own Undo step now ends on it.
      await host.historyStacks({ past: 2, future: 0 });
      expect(host.document()).toEqual(landed);
    }));
});
