// @vitest-environment jsdom
/**
 * An assistant request writes from outside the gesture. These rows pin what its write does while a
 * canvas session is open in the request's tab: a retained move, a rotate drag, a typed entry and a
 * palette preview make it wait (status `<plugin>: finish the current edit to insert the result`) and
 * it lands after the session ends, as one labeled undo entry above the session's own; an open text
 * box does not make it wait. Two defects of the request route are pinned as they are today, and a
 * second command of the requesting plugin is refused in a new tab while the request is open.
 */
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { applyPatches, type ChemDraftDocument, type DocumentObject, type MoleculeObject, type TextObject } from "@chemdraft/chem-core";
import { AssistantCapabilityPermissions, type PluginCommandContext } from "@chemdraft/plugin-api";
import { getAssistantTransactions } from "./assistant/assistantTransaction";
import { getAssistantHistoryPort } from "./assistant/historyPort";
import { moleculeStructureBondColorCommandId } from "./commands";
import { createNativeSingleBondMolecule, createPhase4Document, selectDocumentObjects } from "./documentWorkflow";
import type { DesktopPluginRuntime } from "./plugins/createPluginRuntime";
import { deferred } from "./testSupport/deferred";
import { SESSION_PLATFORMS, sessionDriver, moleculeIdentity, type SessionHost, type SessionPlatform } from "./testSupport/sessionDrivers";
import { withSessionHost, expectHeld, expectReleased, readState, expectHistory, expectQuiet, chemistryOf,
  expectSameChemistry } from "./testSupport/sessionAssertions";
import { PALETTE_COMMAND_COMMIT_EVENT, PALETTE_COMMAND_PREVIEW_EVENT } from "./window-manager";

vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
const captured = vi.hoisted(() => ({ runtime: undefined as DesktopPluginRuntime | undefined }));
vi.mock("./plugins/createPluginRuntime", async original => {
  const actual = await original<typeof import("./plugins/createPluginRuntime")>();
  return { ...actual, createPluginRuntime: (options: import("./plugins/createPluginRuntime").DesktopPluginRuntimeOptions) => {
    captured.runtime = actual.createPluginRuntime(options);
    return captured.runtime;
  } };
});

const WAIT = "Assistant: finish the current edit to insert the result";
const LANDED = "Assistant: inserted text";
const REQUEST = "Undid ChemDraft Assistant: Add a caption";
const REDO_REQUEST = "Redid ChemDraft Assistant: Add a caption";
const CAPTION = "assistant_caption";

type Handler = (context: PluginCommandContext) => Promise<unknown>;
type Gesture = Awaited<ReturnType<ReturnType<typeof sessionDriver>["begin"]>>;
type HostState = ReturnType<typeof readState>;

/** A handled invocation: `invocation` never rejects; its handlers set the other fields. */
interface Run { invocation: Promise<void>; settled: boolean; result?: unknown; failure?: unknown }

function text(id: string, y = 900): TextObject {
  return { id, type: "text", x: 600, y, width: 100, height: 20, rotation: 0, style: {}, text: "caption", spans: [] };
}

function objectById(document: ChemDraftDocument, id: string): DocumentObject | undefined {
  return document.pages.flatMap(page => page.objects).find(object => object.id === id);
}

function onlyMolecule(document: ChemDraftDocument): MoleculeObject {
  const molecules = document.pages.flatMap(page => page.objects).filter((object): object is MoleculeObject => object.type === "molecule");
  expect(molecules).toHaveLength(1);
  return molecules[0]!;
}

function onlyText(document: ChemDraftDocument, id: string): TextObject {
  const object = objectById(document, id);
  if (object?.type !== "text") throw new Error(`Expected text ${id}.`);
  return object;
}

async function registerAssistant(handlers: Record<string, Handler>, extraCommands: Array<{ id: string; title: string }> = []) {
  await act(async () => {
    captured.runtime!.registerPlugin({ id: "org.chemdraft.assistant", name: "Assistant", version: "0.1.0",
      apiVersion: "^0.1.21", entry: "test.js", permissions: [...AssistantCapabilityPermissions],
      contributes: { commands: [{ id: "plugin.assistant.submit", title: "Send" }, ...extraCommands] }
    }, { commandHandlers: handlers });
  });
}

/** Writes one caption into the page read when the write is made. */
function writeCaption(host: SessionHost, context: PluginCommandContext, object: TextObject) {
  return context.documents.applyPatch!({ reason: "Insert caption", warnings: [], requiresUserApproval: true,
    patch: { op: "addObject", pageId: host.document().pages[0]!.id, object } });
}

/** The Send handler of the waiting rows: one request, one write. */
function captionRequest(host: SessionHost, input: { prompt: string; label?: string } = { prompt: "Add a caption" }): Handler {
  return async context => {
    const tx = await context.assistant!.beginRequest(input);
    await writeCaption(host, context, text(CAPTION));
    return context.assistant!.endRequest(tx);
  };
}

/** Starts the command with both handlers attached at once; returns the record, never the promise. */
async function invoke(runs: Run[], commandId: string): Promise<Run> {
  const run: Run = { invocation: Promise.resolve(), settled: false };
  runs.push(run);
  await act(async () => {
    run.invocation = captured.runtime!.invokeCommand(commandId).then(
      value => { run.result = value; run.settled = true; },
      error => { run.failure = error; run.settled = true; });
  });
  return run;
}

async function settle(run: Run) {
  await act(async () => { await run.invocation; });
  expect(run.settled).toBe(true);
}

async function drain(done: () => boolean) {
  for (let round = 0; round < 50 && !done(); round += 1) await act(async () => { await Promise.resolve(); });
  expect(done()).toBe(true);
}

/** Disposes the host, then waits for every invocation (a queued write is refused when the gate closes). */
async function mountRow(options: { document: ChemDraftDocument; platform: SessionPlatform; tool?: string; nativePalette?: boolean },
  run: (host: SessionHost, runs: Run[], clone: ChemDraftDocument) => Promise<void>, deferreds: Array<{ resolve: () => void }> = []) {
  const clone = structuredClone(options.document);
  const runs: Run[] = [];
  try {
    await withSessionHost(options, async host => {
      try { await run(host, runs, clone); }
      finally { for (const pending of deferreds) pending.resolve(); }
    });
  } finally {
    await Promise.all(runs.map(item => item.invocation));
  }
}

interface Held { gesture?: Gesture; owner?: Element; kind?: "object" | "page"; previewSelector?: string }

interface WaitingRow {
  document: () => ChemDraftDocument;
  tool: string;
  nativePalette?: boolean;
  prepare?: (host: SessionHost) => Promise<void>;
  /** Opens the session and proves its own state. */
  open: (host: SessionHost, doc0: ChemDraftDocument) => Promise<Held>;
  /** Ends the session and proves it ended. */
  close: (host: SessionHost, held: Held) => Promise<void>;
  flushKey: "Shift" | "Enter";
  sessionUndo: string;
  sessionRedo: string;
  /** The first past snapshot holds the session alone. */
  checkSession: (sessionOnly: ChemDraftDocument, doc0: ChemDraftDocument) => void;
}

/** `readout`: the timed angle readout a rotate drag leaves showing after its release, by design. */
function pointerRow(driverId: string, kind: "object" | "page", proveOpen: (host: SessionHost, doc0: ChemDraftDocument) => void,
  checkSession: WaitingRow["checkSession"], readout?: { selector: string; label: string }): WaitingRow {
  const driver = sessionDriver(driverId);
  return {
    document: driver.document, tool: driver.tool, prepare: driver.prepare?.bind(driver), flushKey: "Shift",
    sessionUndo: driver.undoStatus!, sessionRedo: driver.redoStatus!, checkSession,
    async open(host, doc0) {
      const gesture = await driver.begin(host, { tabId: "initial" });
      expect(expectHeld(host, gesture.pointerId, kind)).toBe(gesture.ownerAtStart);
      proveOpen(host, doc0);
      return { gesture, owner: gesture.ownerAtStart, kind, previewSelector: driver.previewSelector };
    },
    async close(host, held) {
      await held.gesture!.release();
      expectReleased(host, held.gesture!.pointerId, "any");
      const absent = held.previewSelector ? [held.previewSelector] : [];
      if (!readout) expectQuiet(host, { absent });
      // The readout's own presence is not asserted: a real timer removes it after release.
      else expectQuiet(host, { readouts: "ignore", absent: [...absent, '[data-object-resize-readout="true"]'] });
    }
  };
}

function pinWaitingWrite(platform: SessionPlatform, row: WaitingRow) {
  const fixture = row.document();
  return mountRow({ document: fixture, platform, tool: row.tool, nativePalette: row.nativePalette }, async (host, runs, clone) => {
    await registerAssistant({ "plugin.assistant.submit": captionRequest(host) });
    await row.prepare?.(host);
    const doc0 = readState(host).document;
    expect(host.activeTabId()).toBe("initial");
    const session = await row.open(host, doc0);
    const held: HostState = readState(host);
    expect(objectById(held.document, CAPTION)).toBeUndefined();
    expectSameChemistry(host.document(), clone);

    const run = await invoke(runs, "plugin.assistant.submit");
    await drain(() => host.status() === WAIT);
    // The write waits: nothing settled, nothing written, the session still open.
    expect(run.settled).toBe(false);
    expect(objectById(host.document(), CAPTION)).toBeUndefined();
    expect(readState(host)).toEqual({ ...held, status: WAIT });
    if (session.gesture) expect(expectHeld(host, session.gesture.pointerId, session.kind!)).toBe(session.owner);
    expectSameChemistry(host.document(), clone);

    await row.close(host, session);
    expectSameChemistry(host.document(), clone);
    await host.keyUp(row.flushKey);
    await settle(run);
    expect(run.failure).toBeUndefined();
    expect(run.result).toMatchObject({ split: false });
    const written = readState(host);
    expect(objectById(written.document, CAPTION)).toBeDefined();
    expect(written.document.selection.objectIds).toEqual([CAPTION]);
    expect(written.status).toBe(LANDED);
    expect(written.dirty).toBe(true);
    if (session.gesture) expect(host.captures.owner(session.gesture.pointerId)).toBeUndefined();
    else expectHeld(host, 1, "none");
    expectSameChemistry(host.document(), clone);

    const { stacks } = await expectHistory(host, { past: 2, future: 0, undo: [REQUEST, row.sessionUndo],
      redo: [row.sessionRedo, REDO_REQUEST] });
    expect(host.document()).toEqual(written.document);
    expect(objectById(stacks.past[0]!, CAPTION)).toBeUndefined();
    row.checkSession(stacks.past[0]!, doc0);
    expect(stacks.past[1]).toEqual(doc0);
    for (const snapshot of stacks.past) expectSameChemistry(snapshot, clone);
  });
}

function bondColorDocument(): ChemDraftDocument {
  let drawing = createPhase4Document("Palette color transaction");
  const molecule = createNativeSingleBondMolecule(drawing, { x: 100, y: 100 });
  molecule.style.bondColor = "#000000";
  drawing = applyPatches(drawing, [{ op: "addObject", pageId: drawing.pages[0]!.id, object: molecule }]);
  return selectDocumentObjects(drawing, drawing.pages[0]!.id, [molecule.id]);
}

async function palette(event: string, color: string) {
  await act(async () => window.dispatchEvent(new CustomEvent(event, { detail: { commandId: moleculeStructureBondColorCommandId(color) } })));
}

describe.each(SESSION_PLATFORMS)("assistant request write during an open session (%s)", platform => {
  it("retained move: the request write waits and lands after release", async () => {
    await pinWaitingWrite(platform, pointerRow("object-drag-molecule", "object", host => {
      expect(host.container.querySelector('[data-object-move-preview="true"]')).not.toBeNull();
    }, (sessionOnly, doc0) => {
      const before = onlyMolecule(doc0);
      const moved = onlyMolecule(sessionOnly);
      expect(moved.id).toBe(before.id);
      expect({ x: moved.x, y: moved.y }).toEqual({ x: before.x + 80, y: before.y + 50 });
      expect(moved.atoms.map(atom => atom.id)).toEqual(before.atoms.map(atom => atom.id));
      moved.atoms.forEach((atom, index) => {
        expect(atom.x).toBeCloseTo(before.atoms[index]!.x + 80, 6);
        expect(atom.y).toBeCloseTo(before.atoms[index]!.y + 50, 6);
      });
      expect(moleculeIdentity(sessionOnly, moved.id)).toEqual(moleculeIdentity(doc0, before.id));
    }));
  });

  it("rotate drag: the request write waits and lands after release", async () => {
    await pinWaitingWrite(platform, pointerRow("rotate-molecule", "page", (host, doc0) => {
      expect(host.document()).not.toEqual(doc0);
    }, (sessionOnly, doc0) => {
      expect(onlyMolecule(doc0).transform?.rotationDegrees ?? 0).toBe(0);
      expect(onlyMolecule(sessionOnly).transform).toEqual({ scaleX: 1, scaleY: 1, rotationDegrees: 90 });
    }, { selector: '[data-rotate-readout="true"]', label: "Rotation 90 degrees" }));
  });

  it("typed entry: the request write waits and lands after the entry is submitted", async () => {
    const popover = "[data-rotation-input-popover]";
    await pinWaitingWrite(platform, {
      document: sessionDriver("object-drag-molecule").document, tool: "tool.select", flushKey: "Enter",
      sessionUndo: "Undid Rotate molecule", sessionRedo: "Redid Rotate molecule",
      async open(host, doc0) {
        await host.command("layout.rotateMolecule");
        const input = host.container.querySelector<HTMLInputElement>('[aria-label="Z rotation degrees"]');
        expect(input).not.toBeNull();
        await act(async () => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "45");
          input!.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(host.container.querySelector(popover)).not.toBeNull();
        expect(host.document()).not.toEqual(doc0);
        return {};
      },
      async close(host) {
        const form = host.container.querySelector(popover);
        expect(form).not.toBeNull();
        await act(async () => form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
        expectQuiet(host, { absent: [popover] });
      },
      checkSession(sessionOnly, doc0) {
        expect(onlyMolecule(doc0).transform?.rotationDegrees ?? 0).toBe(0);
        expect(onlyMolecule(sessionOnly).transform?.rotationDegrees).toBe(45);
      }
    });
  });

  it("palette preview: the request write waits and lands after the commit", async () => {
    const bondColor = (document: ChemDraftDocument) => onlyMolecule(document).style.bondColor;
    await pinWaitingWrite(platform, {
      document: bondColorDocument, tool: "tool.bond", nativePalette: false, flushKey: "Shift",
      sessionUndo: "Undid Updated bond color for 1 molecule", sessionRedo: "Redid Updated bond color for 1 molecule",
      async open(host) {
        const status = host.status();
        await palette(PALETTE_COMMAND_PREVIEW_EVENT, "#0000ff");
        expect(bondColor(host.document())).toBe("#0000ff");
        expect(host.status()).toBe(status);
        return {};
      },
      async close(host) {
        await palette(PALETTE_COMMAND_COMMIT_EVENT, "#0000ff");
        expect(bondColor(host.document())).toBe("#0000ff");
        // The queued write may land before this read, so the status is not read here: the commit is proved
        // by the bond color and the Undo now available; the walk pins its label under the request's, and
        // the final status is read after the write has landed.
        expect(host.canUndo()).toBe(true);
      },
      checkSession(sessionOnly, doc0) {
        expect(bondColor(sessionOnly)).toBe("#0000ff");
        expect(bondColor(doc0)).toBe("#000000");
      }
    });
  });

  it("open text box: the request write lands at once and keeps the editor", async () => {
    const fixture = sessionDriver("text-resize").document();
    await mountRow({ document: fixture, platform, tool: "tool.select" }, async (host, runs, clone) => {
      await registerAssistant({ "plugin.assistant.submit": captionRequest(host) });
      const doc0 = readState(host).document;
      const textId = fixture.pages[0]!.objects.find(object => object.type === "text")!.id;
      expect(onlyText(doc0, textId).text).toBe("Resize me");
      expect(host.activeTabId()).toBe("initial");
      await host.command("tool.text");
      const glyph = host.container.querySelector(`[data-page-svg-object-visual="${textId}"] text`);
      expect(glyph).not.toBeNull();
      await act(async () => glyph!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2 })));
      const editor = host.container.querySelector<HTMLTextAreaElement>(".text-object-editor");
      expect(editor).not.toBeNull();
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(editor, "Resize me 2");
        editor!.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const typed = readState(host).document;
      expect(onlyText(typed, textId).text).toBe("Resize me 2");
      expect(chemistryOf(typed).moleculeIds).toEqual([]);
      expectSameChemistry(host.document(), clone);

      const run = await invoke(runs, "plugin.assistant.submit");
      await drain(() => run.settled);
      expect(run.failure).toBeUndefined();
      expect(run.result).toMatchObject({ split: false });
      expect(host.status()).toBe(LANDED);
      expect(objectById(host.document(), CAPTION)).toBeDefined();
      const kept = host.container.querySelector<HTMLTextAreaElement>(".text-object-editor");
      expect(kept).not.toBeNull();
      expect(kept!.value).toBe("Resize me 2");
      expectSameChemistry(host.document(), clone);

      await host.command("tool.select");
      expect(host.container.querySelector(".text-object-editor")).toBeNull();
      const written = readState(host);
      expect(objectById(written.document, CAPTION)).toBeDefined();
      expect(written.document.selection.objectIds).toEqual([CAPTION]);
      expect(written.dirty).toBe(true);
      expectHeld(host, 1, "none");
      const { stacks } = await expectHistory(host, { past: 2, future: 0, undo: [REQUEST, "Undid Edit Text"],
        redo: ["Redid Edit Text", REDO_REQUEST] });
      expect(host.document()).toEqual(written.document);
      expect(stacks.past[0]).toEqual(typed);
      expect(objectById(stacks.past[0]!, CAPTION)).toBeUndefined();
      expect(stacks.past[1]).toEqual(doc0);
      for (const snapshot of stacks.past) expectSameChemistry(snapshot, clone);
    });
  });

  it("request across a selected-atom change records two entries (assistant-request-two-undo-entries, defect, pinned)", async () => {
    const driver = sessionDriver("part-drag");
    const second = deferred<void>();
    await mountRow({ document: driver.document(), platform, tool: driver.tool }, async (host, runs, clone) => {
      await registerAssistant({ "plugin.assistant.submit": async context => {
        const tx = await context.assistant!.beginRequest({ prompt: "Label the ring" });
        await writeCaption(host, context, text("assistant_one"));
        await second.promise;
        await writeCaption(host, context, text("assistant_two", 950));
        return context.assistant!.endRequest(tx);
      } });
      await driver.prepare!(host);
      const doc0 = readState(host).document;
      expect(host.activeTabId()).toBe("initial");
      const benzene = onlyMolecule(doc0);
      expect(host.snapshot().selectedNativeMoleculePart).toEqual({ kind: "atom", objectId: benzene.id, atomId: "atom_001" });
      const portAtSend = getAssistantHistoryPort();
      expectSameChemistry(host.document(), clone);

      const run = await invoke(runs, "plugin.assistant.submit");
      await drain(() => objectById(host.document(), "assistant_one") !== undefined);
      expect(getAssistantHistoryPort()).not.toBe(portAtSend);
      expect(host.snapshot().selectedNativeMoleculePart).toBeUndefined();
      second.resolve();
      await settle(run);
      expect(run.failure).toBeUndefined();
      // PINS BUG assistant-request-two-undo-entries: two entries for one request; fixing package not yet assigned
      expect(run.result).toMatchObject({ split: true });
      const written = readState(host);
      expect(objectById(written.document, "assistant_one")).toBeDefined();
      expect(objectById(written.document, "assistant_two")).toBeDefined();
      expectSameChemistry(host.document(), clone);
      const { stacks } = await expectHistory(host, { past: 2, future: 0,
        undo: ["Undid Assistant: Send", "Undid ChemDraft Assistant: Label the ring"],
        redo: ["Redid ChemDraft Assistant: Label the ring", "Redid Assistant: Send"] });
      expect(host.document()).toEqual(written.document);
      expect(objectById(stacks.past[0]!, "assistant_one")).toBeDefined();
      expect(objectById(stacks.past[0]!, "assistant_two")).toBeUndefined();
      expect(stacks.past[1]).toEqual(doc0);
      for (const snapshot of stacks.past) expectSameChemistry(snapshot, clone);
    }, [second]);
  });

  it("another command of the requesting plugin is refused in a new tab while the request is open", async () => {
    const second = deferred<void>();
    const fixture = sessionDriver("object-drag-molecule").document();
    const page = fixture.pages[0]!;
    const unselected = selectDocumentObjects(fixture, page.id, []);
    const request = { open: false };
    await mountRow({ document: unselected, platform, tool: "tool.select" }, async (host, runs, clone) => {
      await registerAssistant({
        "plugin.assistant.submit": async context => {
          const tx = await context.assistant!.beginRequest({ prompt: "Add a caption" });
          request.open = true;
          try { await second.promise; }
          finally { await context.assistant!.endRequest(tx); }
        },
        "plugin.assistant.caption": context => writeCaption(host, context, text(CAPTION))
      }, [{ id: "plugin.assistant.caption", title: "Caption" }]);
      const doc0 = readState(host).document;
      expect(doc0.selection.objectIds).toEqual([]);
      expect(host.activeTabId()).toBe("initial");

      const send = await invoke(runs, "plugin.assistant.submit");
      try {
        await drain(() => request.open || send.settled);
        expect(send.settled).toBe(false);
        const portAtSend = getAssistantHistoryPort();
        expect(getAssistantTransactions(portAtSend).activeTransactionForPlugin("org.chemdraft.assistant", "initial")).toBeDefined();
        await host.command("document.new");
        const tabBId = host.activeTabId();
        expect(tabBId).not.toBe("initial");
        expect(getAssistantHistoryPort()).toBe(portAtSend);
        expect(host.status()).toBe("Blank native document");
        const tabB = readState(host);

        const caption = await invoke(runs, "plugin.assistant.caption");
        await drain(() => caption.settled);
        expect(caption.failure).toBeInstanceOf(Error);
        expect((caption.failure as Error).message).toBe("The assistant request belongs to another document tab; write refused.");
        expect(host.status()).toBe("Blank native document");
        expect(readState(host)).toEqual(tabB);
        expect(objectById(host.document(), CAPTION)).toBeUndefined();
        await expectHistory(host, { past: 0, future: 0 });
      } finally {
        second.resolve();
        await settle(send);
      }
      expect(send.failure).toBeUndefined();
      await host.command("document.previousTab");
      expect(host.activeTabId()).toBe("initial");
      expect(host.document()).toEqual(doc0);
      expect(objectById(host.document(), CAPTION)).toBeUndefined();
      await expectHistory(host, { past: 0, future: 0 });
      expectSameChemistry(host.document(), clone);
    }, [second]);
  });

  it("a label that already names the assistant is not prefixed again (assistant-undo-label-name-twice, fixed in 3ec1ed4fe)", async () => {
    const fixture = sessionDriver("object-drag-molecule").document();
    await mountRow({ document: fixture, platform, tool: "tool.select" }, async (host, runs, clone) => {
      await registerAssistant({ "plugin.assistant.submit":
        captionRequest(host, { prompt: "draw caffeine", label: "ChemDraft Assistant: draw caffeine" }) });
      const doc0 = readState(host).document;
      expect(host.activeTabId()).toBe("initial");
      const run = await invoke(runs, "plugin.assistant.submit");
      await settle(run);
      expect(run.failure).toBeUndefined();
      const written = readState(host);
      expect(written.document.pages.flatMap(page => page.objects).filter(object => object.type === "text").map(object => object.id))
        .toEqual([CAPTION]);
      expectSameChemistry(host.document(), clone);
      // assistant-undo-label-name-twice: fixed by 3ec1ed4fe; the plugin name appears once
      const { stacks } = await expectHistory(host, { past: 1, future: 0,
        undo: ["Undid ChemDraft Assistant: draw caffeine"],
        redo: ["Redid ChemDraft Assistant: draw caffeine"] });
      expect(host.document()).toEqual(written.document);
      expect(stacks.past[0]).toEqual(doc0);
      expectSameChemistry(stacks.past[0]!, clone);
    });
  });
});
