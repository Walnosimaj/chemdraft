// @vitest-environment jsdom
// The session drivers' own tests: every driver passes the shared contract and ends a cancel with its
// row's capture outcome, on macOS, Windows and Linux (passed in as the shortcutPlatform prop), and the
// host's capture log, owner routing, frame queue, platform keys and teardown behave as documented.
import {
  moleculeToMolfileV2000,
  type ChemDraftDocument,
  type DocumentObject,
  type GraphicObject,
  type MechanismArrowObject,
  type MoleculeObject
} from "@chemdraft/chem-core";
import { Molecule } from "openchemlib";
import { describe, expect, it } from "vitest";
import { DEFAULT_KEYBINDING_SETTINGS, KEYBINDING_STORAGE_KEY } from "../keybindingSettings";
import {
  HELD_GESTURE_UNDO_STATUS,
  PRECEDENT_SESSION_DRIVERS,
  SESSION_PLATFORMS,
  moleculeIdentity,
  mountSessionHost,
  runSessionDriverContract,
  sessionDriver,
  type SessionDriver,
  type SessionHost,
  type SessionPlatform
} from "./sessionDrivers";

function canonicalSmiles(smiles: string): string {
  // Canonicalize atom order first: the SMILES writer alone can choose different ring starts.
  return Molecule.fromIDCode(Molecule.fromSmiles(smiles).getIDCode()).toIsomericSmiles();
}

/** The drawn graph read back through the shared molfile writer and the chemistry engine's reader. */
function canonicalGraph(molecule: MoleculeObject): string {
  const read = Molecule.fromMolfile(moleculeToMolfileV2000(molecule, { kekuleBondOrders: new Map() }).contents);
  return canonicalSmiles(read.toIsomericSmiles());
}

function only<T extends DocumentObject["type"]>(document: ChemDraftDocument, type: T): Extract<DocumentObject, { type: T }> {
  const objects = document.pages.flatMap(page => page.objects).filter(object => object.type === type);
  expect(objects, `exactly one ${type}`).toHaveLength(1);
  return objects[0] as Extract<DocumentObject, { type: T }>;
}

const graphic = (document: ChemDraftDocument): GraphicObject => only(document, "graphic");
const molecule = (document: ChemDraftDocument): MoleculeObject => only(document, "molecule");
const arrow = (document: ChemDraftDocument): MechanismArrowObject => only(document, "mechanism-arrow");

function contractTitle(driver: SessionDriver): string {
  return driver.pinnedDefect ? `${driver.id} (${driver.pinnedDefect}, defect, pinned)` : driver.id;
}

async function mountDriver(driver: SessionDriver, platform: SessionPlatform): Promise<SessionHost> {
  const host = await mountSessionHost({ document: driver.document(), platform, tool: driver.tool });
  try {
    await driver.prepare?.(host);
  } catch (error) {
    await host.dispose();
    throw error;
  }
  return host;
}

describe.each(SESSION_PLATFORMS)("session drivers (%s)", platform => {
  describe("contract", () => {
    for (const driver of PRECEDENT_SESSION_DRIVERS) {
      it(contractTitle(driver), async () => {
        const result = await runSessionDriverContract(driver, platform);
        expect(result.platform).toBe(platform);
        if (driver.id === "object-drag-molecule" || driver.id === "rotate-molecule") {
          const before = molecule(result.doc0);
          const after = molecule(result.released);
          expect(moleculeIdentity(result.released, after.id)).toEqual(moleculeIdentity(result.doc0, before.id));
          const benzene = canonicalSmiles("c1ccccc1");
          expect(canonicalGraph(before)).toBe(benzene);
          expect(canonicalGraph(after)).toBe(benzene);
        }
        if (driver.id === "mechanism-handle") {
          expect(molecule(result.released)).toEqual(molecule(result.doc0));
        }
      });
    }
  });

  describe("cancel", () => {
    for (const driver of PRECEDENT_SESSION_DRIVERS) {
      it(driver.id, async () => {
        const host = await mountDriver(driver, platform);
        try {
          const gesture = await driver.begin(host);
          const pointerId = gesture.pointerId;
          const owner = host.captures.owner(pointerId);
          const target = owner ?? host.page();
          const offsets = {
            releases: host.captures.releases.length,
            foreign: host.captures.foreignReleases.length,
            drops: host.captures.implicitDrops.length
          };
          // React delegates the app's handlers to its root (and to portal containers inside it), so the
          // cancel passes the root on its way to the target. A handler that stops propagation keeps it
          // from bubbling back out to the root.
          const routed: Array<{ target: EventTarget | null; pointerId: number; connected: boolean }> = [];
          const bubbled: EventTarget[] = [];
          const onRoute = (event: Event) => {
            routed.push({
              target: event.target,
              pointerId: (event as PointerEvent).pointerId,
              connected: event.target instanceof Node && event.target.isConnected
            });
          };
          const onBubble = (event: Event) => { if (event.target) bubbled.push(event.target); };
          host.container.addEventListener("pointercancel", onRoute, true);
          host.container.addEventListener("pointercancel", onBubble);
          try {
            await gesture.cancel();
          } finally {
            host.container.removeEventListener("pointercancel", onRoute, true);
            host.container.removeEventListener("pointercancel", onBubble);
          }
          expect(routed).toEqual([{ target, pointerId, connected: true }]);

          const releases = host.captures.releases.slice(offsets.releases).filter(record => record.pointerId === pointerId);
          const drops = host.captures.implicitDrops.slice(offsets.drops).filter(record => record.pointerId === pointerId);
          switch (driver.cancelCapture) {
            case "explicit":
              expect(owner).toBeDefined();
              expect(releases).toEqual([{ element: owner, pointerId }]);
              expect(drops).toEqual([]);
              break;
            case "implicit":
              expect(owner).toBeDefined();
              expect(drops).toEqual([{ element: owner, pointerId, cause: "pointercancel" }]);
              expect(releases).toEqual([]);
              break;
            case "none":
              expect(owner).toBeUndefined();
              expect(releases).toEqual([]);
              expect(drops).toEqual([]);
              break;
          }
          expect(host.captures.owner(pointerId)).toBeUndefined();
          expect(host.captures.foreignReleases.slice(offsets.foreign)).toEqual([]);

          if (driver.id === "mechanism-handle") {
            // The handle handled the cancel itself (it stops propagation), and its edit no longer
            // follows the pointer.
            expect(bubbled).toEqual([]);
            const controlPoint = arrow(host.document()).controlPoints[0];
            const handle = host.container.querySelector<HTMLElement>('[data-mechanism-handle-index="0"]');
            expect(handle?.isConnected).toBe(true);
            const probes: EventTarget[] = [];
            const onProbe = (event: Event) => { if (event.target) probes.push(event.target); };
            host.container.addEventListener("pointermove", onProbe, true);
            try {
              await host.pointer(handle!, "pointermove", { x: 120, y: 120 }, pointerId);
            } finally {
              host.container.removeEventListener("pointermove", onProbe, true);
            }
            await host.flushFrames();
            expect(probes).toEqual([handle]);
            expect(arrow(host.document()).controlPoints[0]).toEqual(controlPoint);
          }
          if (driver.previewSelector) {
            expect(host.container.querySelector(driver.previewSelector), driver.previewSelector).toBeNull();
          }
        } finally {
          await host.dispose();
        }
      });
    }
  });

  it("H1: the capture log records owner, foreign release and implicit drops, and a held loss ends the move", async () => {
    const driver = sessionDriver("object-drag-graphic");
    const host = await mountDriver(driver, platform);
    try {
      const page = host.page();
      const doc0 = host.document();
      const rectangleId = graphic(doc0).id;
      const other = host.objectElement(rectangleId);

      page.setPointerCapture(7);
      expect(host.captures.owner(7)).toBe(page);
      expect(host.captures.sets).toEqual([{ element: page, pointerId: 7 }]);
      expect(page.hasPointerCapture(7)).toBe(true);
      expect(other.hasPointerCapture(7)).toBe(false);
      expect(host.container.hasPointerCapture(7)).toBe(false);

      expect(() => other.releasePointerCapture(7)).not.toThrow();
      expect(host.captures.foreignReleases).toEqual([{ element: other, pointerId: 7, owner: page }]);
      expect(host.captures.owner(7)).toBe(page);
      expect(host.captures.releases).toEqual([]);

      const ups: Array<Pick<PointerEvent, "pointerId" | "pointerType" | "isPrimary" | "pressure" | "buttons" | "button">> = [];
      const onUp = (event: Event) => {
        const { pointerId, pointerType, isPrimary, pressure, buttons, button } = event as PointerEvent;
        ups.push({ pointerId, pointerType, isPrimary, pressure, buttons, button });
      };
      page.addEventListener("pointerup", onUp);
      try {
        await host.pointer(page, "pointerup", { x: 700, y: 500 }, 7, { pressure: 0.5 });
      } finally {
        page.removeEventListener("pointerup", onUp);
      }
      expect(ups).toEqual([{ pointerId: 7, pointerType: "mouse", isPrimary: true, pressure: 0.5, buttons: 0, button: 0 }]);
      expect(host.captures.implicitDrops).toEqual([{ element: page, pointerId: 7, cause: "pointerup" }]);
      expect(host.captures.owner(7)).toBeUndefined();
      expect(host.captures.releases).toEqual([]);

      const reached: EventTarget[] = [];
      const listen = (event: Event) => {
        if ((event as PointerEvent).pointerId === 8 && event.currentTarget) reached.push(event.currentTarget);
      };
      page.addEventListener("lostpointercapture", listen);
      try {
        await host.loseCapture(8);
      } finally {
        page.removeEventListener("lostpointercapture", listen);
      }
      expect(reached).toEqual([page]);
      expect(host.captures.implicitDrops).toHaveLength(1);

      await host.command("layout.rotate90");
      const rotated = host.document();
      expect(graphic(rotated)).not.toEqual(graphic(doc0));
      expect(host.canUndo()).toBe(true);

      host.captures.reset();
      const gesture = await driver.begin(host, { pointerId: 8 });
      const owner = host.captures.owner(8);
      expect(owner).toBe(host.objectElement(rectangleId));
      expect(gesture.ownerAtStart).toBe(owner);
      expect(host.container.querySelector('[data-art-transform-preview="true"]')).not.toBeNull();
      expect(host.document()).toEqual(rotated);

      const deliveries = host.lostCaptureDeliveries().length;
      await host.loseCapture(8);
      expect(host.lostCaptureDeliveries().slice(deliveries)).toContainEqual({ pointerId: 8, target: owner, connected: true });
      expect(host.captures.implicitDrops).toEqual([{ element: owner, pointerId: 8, cause: "lost" }]);
      expect(host.captures.releases).toEqual([]);
      expect(host.captures.owner(8)).toBeUndefined();
      expect(host.container.querySelector('[data-art-transform-preview="true"]')).toBeNull();
      expect(host.document()).toEqual(rotated);
      expect(host.status()).toBe("Move canceled");

      await host.command("edit.undo");
      expect(host.status()).toBe("Undid Rotate 90° Clockwise");
      expect(graphic(host.document())).toEqual(graphic(doc0));
      const undone = host.document();
      await gesture.release();
      expect(host.document()).toBe(undone);
      expect(graphic(host.document())).toEqual(graphic(doc0));
      expect(host.captures.foreignReleases).toEqual([]);
    } finally {
      await host.dispose();
    }
  });

  it("H2: a held arrow handle follows a move sent to its owner and ignores the same move sent to the page", async () => {
    const driver = sessionDriver("mechanism-handle");
    const host = await mountDriver(driver, platform);
    try {
      const gesture = await driver.begin(host);
      expect(gesture.captureOwner()).toBe(gesture.pressTarget);
      const held = host.document();
      await host.pointer(host.page(), "pointermove", { x: 300, y: 200 }, gesture.pointerId);
      await host.flushFrames();
      expect(host.document()).toBe(held);
      await host.pointerToOwner("pointermove", { x: 300, y: 200 }, gesture.pointerId);
      await host.flushFrames();
      expect(arrow(host.document()).controlPoints[0]).toEqual({ x: 300, y: 200 });
      const moved = host.document();
      await host.command("edit.undo");
      expect(host.status()).toBe(HELD_GESTURE_UNDO_STATUS);
      expect(host.document()).toBe(moved);
    } finally {
      await host.dispose();
    }
  });

  it("H3: frames requested through window and the bare global run once, on flushFrames only", async () => {
    const host = await mountDriver(sessionDriver("marquee"), platform);
    try {
      await host.flushFrames();
      const calls: string[] = [];
      window.requestAnimationFrame(() => { calls.push("window"); });
      requestAnimationFrame(() => { calls.push("bare"); });
      const canceled = window.requestAnimationFrame(() => { calls.push("canceled"); });
      cancelAnimationFrame(canceled);
      expect(calls).toEqual([]);
      await host.flushFrames();
      expect(calls).toEqual(["window", "bare"]);
      await host.flushFrames();
      expect(calls).toEqual(["window", "bare"]);
    } finally {
      await host.dispose();
    }
  });

  it("H4: the platform's Undo and Redo keys undo and redo a rotation", async () => {
    const host = await mountDriver(sessionDriver("object-drag-graphic"), platform);
    try {
      expect(localStorage.getItem(KEYBINDING_STORAGE_KEY)).toBe(JSON.stringify(DEFAULT_KEYBINDING_SETTINGS));
      const rotation = () => graphic(host.document()).rotation;
      expect(rotation()).toBe(0);
      await host.command("layout.rotate90");
      expect(rotation()).toBe(90);
      const rotated = host.document();
      const stacks = await host.historyStacks({ past: 1, future: 0 });
      expect(stacks.past).toHaveLength(1);
      expect(stacks.past[0]).not.toEqual(rotated);
      expect(stacks.future).toEqual([]);
      expect(host.document()).toEqual(rotated);

      const canvas = host.container.querySelector<HTMLElement>(".canvas-region");
      expect(canvas).not.toBeNull();
      canvas!.focus();
      expect(document.activeElement).toBe(canvas);
      const keys: Array<Pick<KeyboardEvent, "type" | "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey">> = [];
      const record = (event: KeyboardEvent) => {
        keys.push({ type: event.type, key: event.key, code: event.code, metaKey: event.metaKey, ctrlKey: event.ctrlKey, shiftKey: event.shiftKey });
      };
      window.addEventListener("keydown", record, true);
      window.addEventListener("keyup", record, true);
      const chord = (key: string, code: string, shiftKey: boolean) => ["keydown", "keyup"].map(type => ({
        type, key, code, metaKey: platform === "macos", ctrlKey: platform !== "macos", shiftKey
      }));
      try {
        await host.commandKey("z");
        expect(keys.splice(0)).toEqual(chord("z", "KeyZ", false));
        expect(rotation()).toBe(0);
        expect(host.status()).toBe("Undid Rotate 90° Clockwise");

        await host.redoKey();
        expect(keys.splice(0)).toEqual(chord("z", "KeyZ", true));
        expect(rotation()).toBe(90);
        expect(host.status()).toBe("Redid Rotate 90° Clockwise");

        if (platform === "macos") {
          await expect(host.redoKey("y")).rejects.toMatchObject({ message: "Ctrl+Y is not a redo key on macos" });
          expect(keys).toEqual([]);
          expect(rotation()).toBe(90);
        } else {
          await host.commandKey("z");
          expect(keys.splice(0)).toEqual(chord("z", "KeyZ", false));
          expect(rotation()).toBe(0);
          expect(host.status()).toBe("Undid Rotate 90° Clockwise");
          await host.redoKey("y");
          expect(keys.splice(0)).toEqual(chord("y", "KeyY", false));
          expect(rotation()).toBe(90);
          expect(host.status()).toBe("Redid Rotate 90° Clockwise");
        }
      } finally {
        window.removeEventListener("keydown", record, true);
        window.removeEventListener("keyup", record, true);
      }
    } finally {
      await host.dispose();
    }
  });

  it("H5: two rotate gestures in a row are two rotations and open no number entry", async () => {
    const driver = sessionDriver("rotate-molecule");
    const host = await mountDriver(driver, platform);
    try {
      const doc0 = host.document();
      for (let round = 1; round <= 2; round += 1) {
        const gesture = await driver.begin(host);
        await gesture.release();
        expect(host.container.querySelector("[data-rotation-input-popover]")).toBeNull();
        expect(host.status()).toBe("Rotated selected molecule");
        expect(molecule(host.document()).transform?.rotationDegrees).toBeCloseTo(90 * round, 6);
      }
      const stacks = await host.historyStacks({ past: 2, future: 0 });
      expect(stacks.past[1]).toEqual(doc0);
      expect(molecule(stacks.past[0]).transform?.rotationDegrees).toBeCloseTo(90, 6);
      expect(host.container.querySelector("[data-rotation-input-popover]")).toBeNull();
    } finally {
      await host.dispose();
    }
  });

  it("H6: a gesture begins only in the active tab", async () => {
    const driver = sessionDriver("marquee");
    const host = await mountDriver(driver, platform);
    try {
      expect(host.activeTabId()).toBe("initial");
      await expect(driver.begin(host, { tabId: "other" })).rejects.toMatchObject({ message: "Tab other is not the active tab (initial)" });
      expect(host.captures.sets).toEqual([]);
      expect(host.container.querySelector(".selection-marquee")).toBeNull();
    } finally {
      await host.dispose();
    }
  });

  it("H7: one live host at a time, and every replaced value comes back after disposal and after a failed mount", async () => {
    type Global = { IS_REACT_ACT_ENVIRONMENT?: boolean; CSS?: { escape?: unknown } };
    const global = globalThis as unknown as Global;
    const own = (target: object, key: PropertyKey) => Object.getOwnPropertyDescriptor(target, key);
    const original = {
      href: window.location.href,
      state: window.history.state as unknown,
      act: own(global, "IS_REACT_ACT_ENVIRONMENT"),
      css: own(global, "CSS"),
      rect: own(HTMLElement.prototype, "getBoundingClientRect")
    };
    const targets = [...new Set<object>([globalThis, window])];
    const watched = () => ({
      capture: ["setPointerCapture", "releasePointerCapture", "hasPointerCapture"].map(method => own(Element.prototype, method)),
      frames: targets.map(target => [own(target, "requestAnimationFrame"), own(target, "cancelAnimationFrame")]),
      clock: own(Date, "now"),
      observer: targets.map(target => own(target, "ResizeObserver")),
      storage: targets.map(target => own(target, "localStorage")),
      listeners: targets.map(target => [own(target, "addEventListener"), own(target, "removeEventListener")]),
      bridge: own(window, "__CHEMDRAFT_AGENT__"),
      css: targets.map(target => own(target, "CSS")),
      cssEscape: global.CSS ? own(global.CSS, "escape") : "no CSS",
      act: own(global, "IS_REACT_ACT_ENVIRONMENT"),
      href: window.location.href,
      state: window.history.state as unknown,
      bodyChildren: document.body.childElementCount
    });
    const document0 = sessionDriver("marquee").document();
    const sentinel = (value: string) => `sentinel:${value}`;
    try {
      window.history.replaceState({ keep: 1 }, "", "/session-host-baseline?restore=1#original");
      global.IS_REACT_ACT_ENVIRONMENT = false;

      // Round 1: a pre-existing CSS.escape; a second live mount is refused and the first keeps working.
      Object.defineProperty(global, "CSS", { configurable: true, writable: true, value: { escape: sentinel } });
      const baseline1 = watched();
      expect(baseline1.href).toMatch(/\/session-host-baseline\?restore=1#original$/);
      expect(baseline1.state).toEqual({ keep: 1 });
      const first = await mountSessionHost({ document: document0, platform });
      let leakedCalls = 0;
      window.addEventListener("lostpointercapture", () => { leakedCalls += 1; }, true);
      try {
        expect(global.CSS?.escape).toBe(sentinel);
        expect(window.location.pathname + window.location.search).toBe("/?agentBridge=1&artStyleQa=0");
        const live = watched();
        await expect(mountSessionHost({ document: sessionDriver("marquee").document(), platform }))
          .rejects.toMatchObject({ message: "A session host is already mounted" });
        expect(watched()).toEqual(live);
        first.page().setPointerCapture(3);
        expect(first.captures.owner(3)).toBe(first.page());
        await first.pointer(first.page(), "pointerup", { x: 10, y: 10 }, 3);
        expect(first.captures.implicitDrops).toEqual([{ element: first.page(), pointerId: 3, cause: "pointerup" }]);
        await first.command("edit.selectAll");
        expect(first.document().selection.objectIds).toEqual([graphic(document0).id]);
      } finally {
        await first.dispose();
      }
      const deliveriesAfterDispose = first.lostCaptureDeliveries().length;
      window.dispatchEvent(new Event("lostpointercapture"));
      expect(leakedCalls).toBe(0);
      expect(first.lostCaptureDeliveries()).toHaveLength(deliveriesAfterDispose);
      expect(watched()).toEqual(baseline1);
      expect(global.IS_REACT_ACT_ENVIRONMENT).toBe(false);
      expect(global.CSS?.escape).toBe(sentinel);

      // Round 2: CSS without escape, and the page-rect setup fails after the render.
      Object.defineProperty(global, "CSS", { configurable: true, writable: true, value: {} });
      const baseline2 = watched();
      const mountFailure = new Error("forced page rect failure");
      Object.defineProperty(HTMLElement.prototype, "getBoundingClientRect", {
        configurable: true,
        get: () => Element.prototype.getBoundingClientRect,
        set: () => { throw mountFailure; }
      });
      try {
        await expect(mountSessionHost({ document: sessionDriver("marquee").document(), platform })).rejects.toBe(mountFailure);
      } finally {
        if (original.rect) Object.defineProperty(HTMLElement.prototype, "getBoundingClientRect", original.rect);
        else Reflect.deleteProperty(HTMLElement.prototype, "getBoundingClientRect");
      }
      expect(watched()).toEqual(baseline2);
      expect(global.CSS && "escape" in global.CSS).toBe(false);

      // Round 3: mount again, with no CSS at all, and dispose.
      Reflect.deleteProperty(global, "CSS");
      const baseline3 = watched();
      const again = await mountSessionHost({ document: sessionDriver("marquee").document(), platform });
      try {
        expect(typeof global.CSS?.escape).toBe("function");
        expect(again.activeTabId()).toBe("initial");
      } finally {
        await again.dispose();
      }
      expect(watched()).toEqual(baseline3);
      expect(global.CSS).toBeUndefined();
      expect(window.location.href).toBe(baseline1.href);
      expect(window.history.state).toEqual({ keep: 1 });
    } finally {
      if (original.act) Object.defineProperty(global, "IS_REACT_ACT_ENVIRONMENT", original.act);
      else Reflect.deleteProperty(global, "IS_REACT_ACT_ENVIRONMENT");
      if (original.css) Object.defineProperty(global, "CSS", original.css);
      else Reflect.deleteProperty(global, "CSS");
      window.history.replaceState(original.state, "", original.href);
    }
  });
});
