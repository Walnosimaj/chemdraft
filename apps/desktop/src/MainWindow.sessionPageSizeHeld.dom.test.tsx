// @vitest-environment jsdom
// Pins what a desktop Page Size apply on the showing tab does while a retained move or a rotate drag
// is held: it is refused (accepted, then error, no close) and the gesture, its capture owner and its
// preview are kept; after the pointer-up a fresh apply lands with one close, above the gesture's own
// undo entry. Also proves the session host's opt-in desktop mode: a smoke row with nothing held and
// both drivers' contracts. The dialog window is this file's transport mock; nothing reads source text.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { moleculeToMolfileV2000, type ChemDraftDocument, type MoleculeObject } from "@chemdraft/chem-core";
import { Molecule } from "openchemlib";
import type { QuitFlushPhase } from "./window-manager";
import type { DocumentSessionEnvelope } from "./documentSession";
import type { DialogCloseReason, DialogMessage } from "./dialogs/dialogProtocol";
import type { DialogDelivery } from "./dialogs/dialogTransport";
import { SESSION_PLATFORMS, moleculeIdentity, runSessionDriverContract, sessionDriver, type SessionCaptureOwnerKind,
  type SessionDesktopDialogs, type SessionHost, type SessionPlatform } from "./testSupport/sessionDrivers";
import { expectHeld, expectHistory, expectQuiet, expectReleased, expectSameChemistry, readState,
  sendToOwnerWitnessed, withSessionHost } from "./testSupport/sessionAssertions";

const native = vi.hoisted(() => ({
  saveSession: vi.fn<(value: DocumentSessionEnvelope, options?: { strict?: boolean }) => Promise<void>>(),
  writeFile: vi.fn<(path: string, contents: string) => Promise<void>>(),
  quitFlush: undefined as undefined | ((phase: QuitFlushPhase, requestId: number) => Promise<void>),
  promptQuit: undefined as undefined | ((id: number) => Promise<void>),
  quit: vi.fn()
}));
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));
vi.mock("@scena/react-ruler", () => ({ default: () => <canvas /> }));
vi.mock("./window-manager", async original => ({
  ...await original<typeof import("./window-manager")>(),
  isDesktopRuntime: () => true,
  loadDocumentSession: async () => undefined,
  saveDocumentSession: native.saveSession,
  loadToolsetLayoutState: async () => undefined,
  listToolsetWindowStates: async () => [],
  setToolbarsMenu: async () => {},
  listenForQuitFlushRequest: async (handler: NonNullable<typeof native.quitFlush>) => {
    native.quitFlush = handler; return () => { native.quitFlush = undefined; };
  },
  listenForQuitPromptRequest: async (handler: (id: number) => Promise<void>) => {
    native.promptQuit = handler; return () => { native.promptQuit = undefined; };
  },
  listenForQuitSettings: async () => () => {},
  setQuitPromptEnabled: async () => {},
  prepareQuitPrompt: async () => true,
  resumeQuitAfterPrompt: async () => true,
  reportQuitPromptShowing: async () => true,
  cancelQuit: async () => "cancelled",
  confirmQuitAfterFlush: native.quit,
  confirmPromptedQuit: native.quit
}));
vi.mock("@tauri-apps/api/core", async original => {
  const real = await original<typeof import("@tauri-apps/api/core")>();
  return { ...real, invoke: (async (cmd: string, args?: unknown, options?: unknown) =>
    cmd === "plugin:window|set_title" ? undefined : (real.invoke as (c: string, a?: unknown, o?: unknown) => Promise<unknown>)(cmd, args, options)
  ) as typeof real.invoke };
});
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: async () => "session-flush.chemdraft" }));
vi.mock("@tauri-apps/plugin-fs", async original => ({
  ...await original<typeof import("@tauri-apps/plugin-fs")>(), writeTextFile: native.writeFile
}));

const dialogs = vi.hoisted(() => ({
  snapshot: undefined as DialogMessage | undefined,
  listener: undefined as ((delivery: DialogDelivery) => void) | undefined,
  windowLabel: undefined as string | undefined,
  publish: vi.fn<(hostId: string, message: DialogMessage) => Promise<void>>(),
  close: vi.fn<(hostId: string, reason: DialogCloseReason) => Promise<void>>()
}));
vi.mock("./dialogs/dialogTransport", () => ({ nativeDialogTransport: {
  subscribe: async (handler: (delivery: DialogDelivery) => void) => {
    dialogs.listener = handler; return () => { dialogs.listener = undefined; };
  },
  open: async (snapshot: DialogMessage) => {
    dialogs.snapshot = snapshot; dialogs.windowLabel = "fixture-window";
    return { hostId: "opaque", windowLabel: dialogs.windowLabel };
  },
  publish: dialogs.publish, close: dialogs.close
} }));

const DESKTOP: SessionDesktopDialogs = {
  snapshot: () => dialogs.snapshot,
  listener: () => dialogs.listener,
  windowLabel: () => dialogs.windowLabel,
  publish: dialogs.publish,
  close: dialogs.close
};

beforeEach(() => {
  vi.clearAllMocks();
  dialogs.snapshot = undefined;
  dialogs.listener = undefined;
  dialogs.windowLabel = undefined;
  dialogs.publish.mockReset().mockResolvedValue(undefined);
  // The close forgets the window, as the native transport does; the call log stays, and the
  // coordinator's subscription stays until its dispose.
  dialogs.close.mockReset().mockImplementation(async hostId => {
    if (hostId === "opaque") {
      dialogs.snapshot = undefined;
      dialogs.windowLabel = undefined;
    }
  });
});

const APPLY = { action: "apply", width: 200, height: 300, unit: "mm" } as const;
const REFUSED = "Error: Finish the current drawing gesture, then apply the page size again.";
const APPLIED = "Page size: custom 200 × 300 mm";
const CUSTOM = { presetId: "custom", sourceWidth: 200, sourceHeight: 300, sourceUnit: "mm" };
const W = (200 / 25.4) * 96;
const H = (300 / 25.4) * 96;

/** True once the request has a final result: an error or applied. */
function terminal(host: SessionHost, id: string): boolean {
  return host.dialogs().results(id).some(data => typeof data === "object" && data !== null && "status" in data &&
    (data.status === "error" || data.status === "applied"));
}

/** Opens the Page Size window for the showing tab and reports it ready. */
async function openPageSize(host: SessionHost) {
  await host.command("page.setSizeCustom");
  expect(host.dialogs().snapshot()).toMatchObject({ dialogKind: "pageSize", documentTabId: "initial" });
  expect(dialogs.listener).toBeDefined();
  await host.dialogs().send("initial", "ready", {});
}

function canonicalSmiles(smiles: string): string {
  // Canonicalize atom order first: the SMILES writer alone can choose different ring starts.
  return Molecule.fromIDCode(Molecule.fromSmiles(smiles).getIDCode()).toIsomericSmiles();
}

/** The drawn graph read back through the shared molfile writer and the chemistry engine's reader. */
function canonicalGraph(molecule: MoleculeObject): string {
  const read = Molecule.fromMolfile(moleculeToMolfileV2000(molecule, { kekuleBondOrders: new Map() }).contents);
  return canonicalSmiles(read.toIsomericSmiles());
}

function molecules(document: ChemDraftDocument): MoleculeObject[] {
  return document.pages.flatMap(page => page.objects).filter((object): object is MoleculeObject => object.type === "molecule");
}

function moleculeById(document: ChemDraftDocument, id: string): MoleculeObject {
  const found = molecules(document).find(object => object.id === id);
  expect(found, `molecule ${id}`).toBeDefined();
  if (!found) throw new Error(`Expected molecule ${id}.`);
  return found;
}

/** The clone's only molecule is benzene, read back canonically, in the clone and in each document, by id. */
function expectBenzene(clone: ChemDraftDocument, documents: readonly ChemDraftDocument[]) {
  const all = molecules(clone);
  expect(all).toHaveLength(1);
  const id = all[0].id;
  const benzene = canonicalSmiles("c1ccccc1");
  for (const document of [clone, ...documents]) {
    expect(canonicalGraph(moleculeById(document, id))).toBe(benzene);
    expect(moleculeIdentity(document, id)).toEqual(moleculeIdentity(clone, id));
  }
}

/** After an apply published accepted then applied: one close, the custom size, and nothing else changed. */
async function expectApplied(host: SessionHost, before: ChemDraftDocument, clone: ChemDraftDocument) {
  const dialog = host.dialogs();
  await dialog.drain(() => dialog.closes().length > 0);
  expect(dialog.closes()).toEqual([["opaque", "apply"]]);
  const written = readState(host);
  const page = written.document.pages[0];
  const margins = before.pages[0].layout;
  expect(page.layout).toMatchObject(CUSTOM);
  expect(page.layout).toMatchObject({ orientation: "portrait", widthPx: W, heightPx: H });
  expect(page.layout.widthPx).toBe(W);
  expect(page.layout.heightPx).toBe(H);
  expect({ top: page.layout.marginTopPx, right: page.layout.marginRightPx, bottom: page.layout.marginBottomPx, left: page.layout.marginLeftPx })
    .toEqual({ top: margins.marginTopPx, right: margins.marginRightPx, bottom: margins.marginBottomPx, left: margins.marginLeftPx });
  expect(page.width).toBe(W);
  expect(page.height).toBe(H);
  expect(page.margin).toEqual({ top: margins.marginTopPx, right: margins.marginRightPx, bottom: margins.marginBottomPx, left: margins.marginLeftPx });
  expect(written.status).toBe(APPLIED);
  expect(written.dirty).toBe(true);
  expect(written.canUndo).toBe(true);
  expect(written.canRedo).toBe(false);
  // Nothing else in the drawing changed: only page 0's size fields and the document's updatedAt.
  const expected = structuredClone(before);
  expected.pages[0] = { ...expected.pages[0], layout: page.layout, width: page.width, height: page.height, margin: page.margin };
  expected.updatedAt = written.document.updatedAt;
  expect(written.document).toEqual(expected);
  expectSameChemistry(written.document, clone);
  expectBenzene(clone, [written.document]);
  return written;
}

describe.each(SESSION_PLATFORMS)("desktop Page Size during a held pointer gesture (%s)", platform => {
  it("desktop mode: the window mounts on tab initial and Page Size applies at once with nothing held", async () => {
    const driver = sessionDriver("object-drag-molecule");
    const fixture = driver.document();
    const clone = structuredClone(fixture);
    await withSessionHost({ document: fixture, platform, tool: driver.tool, desktop: DESKTOP }, async host => {
      expect(host.activeTabId()).toBe("initial");
      const doc0 = host.document();
      expect(host.dialogs().snapshot()).toBeUndefined();
      await openPageSize(host);
      await expect(host.dialogs().send("other", "ready", {})).rejects.toThrow(new Error("The open dialog belongs to tab initial, not other"));
      const id = await host.dialogs().send("initial", "action", APPLY);
      await host.dialogs().drain(() => terminal(host, id));
      expect(host.dialogs().results(id)).toEqual([{ status: "accepted" }, { status: "applied" }]);
      await expectApplied(host, doc0, clone);
      await expect(host.dialogs().send("initial", "action", APPLY)).rejects.toThrow(new Error("No dialog is open in the session host"));
      const { stacks } = await expectHistory(host, { past: 1, future: 0,
        undo: ["Undid Set Custom Page Size"], redo: ["Redid Set Custom Page Size"] });
      expect(stacks.past[0]).toEqual(doc0);
    });
  });

  async function contractRow(driverId: string, platformId: SessionPlatform) {
    const driver = sessionDriver(driverId);
    const fixture = driver.document();
    const clone = structuredClone(fixture);
    let mountedSeen = false;
    const mounted = (host: SessionHost) => {
      expect(host.activeTabId()).toBe("initial");
      expect(host.dialogs().snapshot()).toBeUndefined();
      mountedSeen = true;
    };
    const result = await runSessionDriverContract(driver, platformId, { desktop: DESKTOP, document: fixture, tabId: "initial", mounted });
    expect(mountedSeen).toBe(true);
    expectBenzene(clone, [result.doc0, result.released]);
    expect(dialogs.snapshot).toBeUndefined();
    return result;
  }

  it("desktop mode: object-drag-molecule passes the driver contract", async () => {
    const result = await contractRow("object-drag-molecule", platform);
    expect(result).toMatchObject({ driverId: "object-drag-molecule", platform, preview: '[data-object-move-preview="true"]',
      releaseStatus: "Moved selected object", undoStatus: "Undid last document change", redoStatus: "Redid document change" });
    expect(result.ownerAtStart.startsWith("object ")).toBe(true);
    expect(result.ownerAtStart).toBe(result.ownerAtRelease);
  });

  it("desktop mode: rotate-molecule passes the driver contract", async () => {
    const result = await contractRow("rotate-molecule", platform);
    expect(result).toMatchObject({ driverId: "rotate-molecule", platform, preview: "document",
      releaseStatus: "Rotated selected molecule", undoStatus: "Undid last document change", redoStatus: "Redid document change" });
    expect(result.ownerAtStart).toBe("page");
    expect(result.ownerAtRelease).toBe("page");
  });

  async function heldRow(driverId: "object-drag-molecule" | "rotate-molecule", kind: SessionCaptureOwnerKind) {
    const driver = sessionDriver(driverId);
    const fixture = driver.document();
    const clone = structuredClone(fixture);
    await withSessionHost({ document: fixture, platform, tool: driver.tool, desktop: DESKTOP }, async host => {
      // a. The window is open and ready; nothing is written yet.
      await openPageSize(host);
      await driver.prepare?.(host);
      const doc0 = host.document();
      const start = readState(host);
      expect(start.dirty).toBe(false);
      expect(start.canUndo).toBe(false);
      expect(start.canRedo).toBe(false);
      expectSameChemistry(doc0, clone);

      // b. The gesture is held on tab initial, with its preview.
      const gesture = await driver.begin(host, { tabId: "initial" });
      const owner = expectHeld(host, gesture.pointerId, kind);
      expect(owner).toBe(gesture.ownerAtStart);
      const all = molecules(doc0);
      expect(all).toHaveLength(1);
      const id = all[0].id;
      const expectPreview = () => {
        if (driverId === "object-drag-molecule") {
          // The retained move previews outside the document.
          expect(host.document()).toEqual(doc0);
          const element = host.objectElement(id);
          expect(element.getAttribute("data-object-move-preview")).toBe("true");
          expect(element.style.translate).toBe("calc(80px * var(--page-scale)) calc(50px * var(--page-scale))");
        } else {
          expect(moleculeById(doc0, id).transform?.rotationDegrees ?? 0).toBe(0);
          expect(moleculeById(host.document(), id).transform).toEqual({ scaleX: 1, scaleY: 1, rotationDegrees: 90 });
          expect(host.status()).toBe("Rotate selected molecule");
        }
      };
      expectPreview();
      const held = readState(host);
      expect(held.dirty).toBe(false);
      expect(held.canUndo).toBe(false);
      const heldCopy = structuredClone(held);

      // c. The apply is refused and changes nothing.
      const dialog = host.dialogs();
      const refused = await dialog.send("initial", "action", APPLY);
      await dialog.drain(() => terminal(host, refused));
      expect(dialog.results(refused)).toEqual([{ status: "accepted" }, { status: "error", error: REFUSED }]);
      expect(dialog.closes()).toEqual([]);
      expect(readState(host)).toEqual(heldCopy);
      expect(host.document()).toBe(held.document);
      expect(host.document().pages[0].layout).toEqual(doc0.pages[0].layout);
      expect(expectHeld(host, gesture.pointerId, kind)).toBe(owner);
      expectPreview();
      expectSameChemistry(host.document(), clone);

      // d. The release reaches the owner and commits the gesture.
      const delivered = await sendToOwnerWitnessed(host, "pointerup", gesture.end, gesture.pointerId);
      expect(delivered.target).toBe(owner);
      await host.flushFrames();
      expect(expectReleased(host, gesture.pointerId, "release")).toBe(owner);
      driver.checkRelease(host, doc0, gesture);
      expectQuiet(host, { readouts: "ignore", absent: [driverId === "object-drag-molecule"
        ? '[data-object-move-preview="true"]' : '[data-object-resize-readout="true"]'] });
      const released = readState(host);
      expect(released.dirty).toBe(true);
      expect(released.canUndo).toBe(true);
      expect(released.canRedo).toBe(false);
      expect(released.document.pages[0].layout).toEqual(doc0.pages[0].layout);
      expectSameChemistry(released.document, clone);
      expectBenzene(clone, [released.document]);

      // e. A fresh apply lands above the gesture.
      const applied = await dialog.send("initial", "action", APPLY);
      expect(applied).not.toBe(refused);
      await dialog.drain(() => terminal(host, applied));
      expect(dialog.results(applied)).toEqual([{ status: "accepted" }, { status: "applied" }]);
      const written = await expectApplied(host, released.document, clone);
      expect(written.document.pages[0].objects).toEqual(released.document.pages[0].objects);

      // f. Two entries: the page size above the gesture's unlabeled entry.
      const { stacks } = await expectHistory(host, { past: 2, future: 0,
        undo: ["Undid Set Custom Page Size", "Undid last document change"],
        redo: ["Redid document change", "Redid Set Custom Page Size"] });
      expect(stacks.past[0]).toEqual(released.document);
      expect(stacks.past[1]).toEqual(doc0);
      expect(written.document.pages[0].objects).toEqual(stacks.past[0].pages[0].objects);
      for (const snapshot of stacks.past) expectSameChemistry(snapshot, clone);
      expect(dialog.closes()).toEqual([["opaque", "apply"]]);
    });
  }

  it("retained move: Page Size is refused while held, then applies after release", async () => {
    await heldRow("object-drag-molecule", "object");
  });

  it("rotate drag: Page Size is refused while held, then applies after release", async () => {
    await heldRow("rotate-molecule", "page");
  });
});
