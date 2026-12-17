// @vitest-environment jsdom
// Which document File > Save writes while a molecule rotate or resize is held, the unsaved flag after the Save
// and after each way out (Escape, pointercancel, release), and Save by key during a held rotate, in the typed
// Rotate and stretch boxes and with Spin 3D open. F-save-during-preview: a Save during the hold writes the drawing from before
// the press (the start document, the flush base) and, by the dirty rule, leaves the tab clean while the preview is
// held; Escape or a cancel then leaves it clean, a release leaves its result unsaved for the next Save. Real gestures, keys and
// commands, the platform passed in. The 19 preview families are MainWindow.sessionSaveFamilies.dom.test.tsx's.
import { act } from "react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ChemDraftDocument, MoleculeObject } from "@chemdraft/chem-core";
import { openChemDraftPayload } from "@chemdraft/cdx-compat";
import { depictSmiles2D, ensureOclResources } from "@chemdraft/ocl-adapter";
import { ensureRdkit, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { createDocumentFileSave } from "./documentFileFormats";
import { attachSpin3dModelFromConformer, createPhase4Document, getSelectedMolecule, insertNativeMolfileMolecule } from "./documentWorkflow";
import type { DocumentSessionEnvelope } from "./documentSession";
import { quatFromAxisAngle } from "./interaction/rotation3d";
import type { QuitFlushPhase } from "./window-manager";
import { RUNTIME_BUILD_STATUS_FILE } from "./runtimeBuildStatus";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { SESSION_PLATFORMS, sessionDriver, type SessionHost, type SessionPlatform } from "./testSupport/sessionDrivers";
import { expectHeld, expectHistory, expectQuiet, expectReleased, expectSameChemistry, keyWitnessed, readState,
  sendToOwnerWitnessed, withSessionHost } from "./testSupport/sessionAssertions";

const SAVE_PATH = "/tmp/session-save.chemdraft";
const SAVED = "Saved session-save.chemdraft";

const native = vi.hoisted(() => ({
  saveSession: vi.fn<(value: DocumentSessionEnvelope) => Promise<void>>(),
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
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: async () => "/tmp/session-save.chemdraft" }));
vi.mock("@tauri-apps/plugin-fs", async original => ({
  ...await original<typeof import("@tauri-apps/plugin-fs")>(), writeTextFile: native.writeFile
}));

beforeAll(async () => {
  await ensureOclResources();
  // Spin 3D loads RDKit through the bare package; Copy As through its identifiers entry point.
  installDomRdkitLoader();
  installDomRdkitLoader(setRdkitModuleLoader);
  await ensureRdkit();
});
afterAll(() => resetRdkitForTesting());

function resetNative() {
  native.writeFile.mockReset().mockResolvedValue();
  native.saveSession.mockReset();
}

/** Reopens saved text the way File > Open would. */
function reopen(contents: string): ChemDraftDocument {
  const document = openChemDraftPayload(contents).document;
  expect(document).toBeDefined();
  if (!document) throw new Error("The saved text did not reopen as a document.");
  return document;
}

/** The document as Save would write it, reopened: comparable with a reopened written file. */
function asSaved(document: ChemDraftDocument): ChemDraftDocument {
  const result = createDocumentFileSave(document);
  if (result.kind !== "text") throw new Error("Expected a text save.");
  return reopen(result.contents);
}

/**
 * Writes to the seed path. The desktop window also writes its build-status diagnostic (on load and on focus);
 * that file is the only other one any row may write.
 */
function savedWrites() {
  for (const [path] of native.writeFile.mock.calls) expect([SAVE_PATH, RUNTIME_BUILD_STATUS_FILE]).toContain(path);
  return native.writeFile.mock.calls.filter(([path]) => path === SAVE_PATH);
}

/** Awaits the Save's write to the seed path and its status together; returns the written document. */
async function awaitWrite(host: SessionHost, count: number, status = SAVED): Promise<ChemDraftDocument> {
  await vi.waitFor(() => {
    expect(savedWrites()).toHaveLength(count);
    expect(host.status()).toBe(status);
  });
  return reopen(savedWrites()[count - 1][1]);
}

async function expectNoWrite(host: SessionHost, count: number) {
  await host.flushFrames();
  expect(savedWrites()).toHaveLength(count);
}

/** The seed Save: the tab gets its file, then the spy forgets the write. */
async function seedSave(host: SessionHost) {
  await host.command("document.save");
  await awaitWrite(host, 1);
  expect(host.dirty()).toBe(false);
  native.writeFile.mockClear();
}

function saveChord(platform: SessionPlatform): KeyboardEventInit {
  return { code: "KeyS", metaKey: platform === "macos", ctrlKey: platform !== "macos" };
}

type HeldId = "rotate-molecule" | "resize-molecule";
type Ending = "escape" | "pointercancel" | "release";

const READOUT: Record<HeldId, string> = {
  "rotate-molecule": '[data-rotate-readout="true"]',
  "resize-molecule": '[data-object-resize-readout="true"]'
};

/** The row skeleton: seed, begin, prove held, Save (by command or key) during the hold, then one way out. */
async function heldSaveRow(platform: SessionPlatform, id: HeldId, trigger: "command" | "key", ending: Ending) {
  resetNative();
  const driver = sessionDriver(id);
  const fixture = driver.document();
  const baseline = structuredClone(fixture);
  const rotate = id === "rotate-molecule";
  await withSessionHost({ document: fixture, platform, tool: driver.tool }, async host => {
    await seedSave(host);
    await driver.prepare?.(host);
    const doc0 = host.document();
    const gesture = await driver.begin(host);

    // Held: the driver's owner, tab initial, an observable preview, a clean tab, no undo or redo, no write.
    expect(expectHeld(host, gesture.pointerId, driver.captureOwnerKind)).toBe(gesture.ownerAtStart);
    expect(gesture.tabId).toBe("initial");
    expect(host.activeTabId()).toBe("initial");
    expect(host.document().pages).not.toEqual(doc0.pages);
    if (driver.previewSelector) expect(host.container.querySelector(driver.previewSelector)).not.toBeNull();
    expect(host.container.querySelector(READOUT[id]), READOUT[id]).not.toBeNull();
    expect(readState(host)).toMatchObject({ tabId: "initial", dirty: false, canUndo: false, canRedo: false });
    await expectNoWrite(host, 0);

    // Save during the hold.
    const live = host.document();
    if (trigger === "command") {
      await host.command("document.save");
    } else {
      const chord = saveChord(platform);
      expect((await keyWitnessed(host, "s", chord)).defaultPrevented).toBe(true);
      await host.keyUp("s", chord);
    }
    const written = await awaitWrite(host, 1);
    // The file holds the flush base: clean, though the tab shows the preview.
    expect(host.dirty()).toBe(false);
    expect(expectHeld(host, gesture.pointerId, driver.captureOwnerKind)).toBe(gesture.ownerAtStart);
    expect(host.document().pages).not.toEqual(doc0.pages);
    const savedStart = asSaved(doc0);
    const savedLive = asSaved(live);
    expect(savedStart.pages).not.toEqual(savedLive.pages);
    // Both write the drawing from before the press (START), never the unreleased preview.
    expect(written.pages).toEqual(savedStart.pages);
    expectSameChemistry(written, baseline);

    if (ending === "escape") {
      expect((await keyWitnessed(host, "Escape")).defaultPrevented).toBe(true);
      expect(host.status()).toBe(rotate ? "Rotate canceled" : "Resize canceled");
      expectReleased(host, gesture.pointerId, "release");
      expect(host.document().pages).toEqual(doc0.pages);
      expect(host.dirty()).toBe(false);
      expectQuiet(host, {});
    } else if (ending === "pointercancel") {
      await gesture.cancel();
      expect(host.status()).toBe(SAVED);
      expectReleased(host, gesture.pointerId, "release");
      expect(host.document().pages).toEqual(doc0.pages);
      expect(host.dirty()).toBe(false);
      expectQuiet(host, { readouts: "ignore" });
    } else {
      await gesture.release();
      expect(host.status()).toBe(rotate ? "Rotated selected molecule" : "Resized selected molecule");
      driver.checkRelease(host, doc0, gesture);
      expectReleased(host, gesture.pointerId, "release");
      expect(host.dirty()).toBe(true);
      // The file holds the drawing from before the press; the committed result is unsaved.
      expect(written.pages).not.toEqual(asSaved(host.document()).pages);
    }
    await expectNoWrite(host, 1);

    if (ending === "release") {
      const committed = host.document();
      expectSameChemistry(committed, baseline);
      expectSameChemistry(written, baseline);
      await expectHistory(host, rotate
        ? { past: 1, future: 0, undo: ["Undid last document change"], redo: ["Redid document change"] }
        : { past: 1, future: 0, undo: ["Undid Resize molecule"], redo: ["Redid Resize molecule"] });
      // The released result can be saved: the next Save writes it and cleans the tab.
      const result = asSaved(host.document());
      await host.command("document.save");
      const resaved = await awaitWrite(host, 2);
      expect(resaved.pages).toEqual(result.pages);
      expect(resaved.pages).not.toEqual(savedStart.pages);
      expect(host.dirty()).toBe(false);
      expectSameChemistry(resaved, baseline);
      return;
    }

    // Disarmed, not armed: a late pointerup reaches the page and changes nothing. An armed rotate or resize
    // would commit, report Rotated or Resized and mark the tab unsaved.
    const status = host.status();
    const { target } = await sendToOwnerWitnessed(host, "pointerup", gesture.end, gesture.pointerId);
    expect(target).toBe(host.page());
    await host.flushFrames();
    expect(host.document().pages).toEqual(doc0.pages);
    expect(host.status()).toBe(status);
    expect(host.dirty()).toBe(false);
    await expectNoWrite(host, 1);
    expectSameChemistry(host.document(), baseline);
    expectSameChemistry(written, baseline);
    await expectHistory(host, { past: 0, future: 0 });
  });
}

describe.each(SESSION_PLATFORMS)("Save during a held molecule rotate or resize (%s)", platform => {
  it("rotate-molecule: Save then Escape leaves the file and the tab at the start document",
    () => heldSaveRow(platform, "rotate-molecule", "command", "escape"));
  it("rotate-molecule: Save then pointercancel leaves the file and the tab at the start document",
    () => heldSaveRow(platform, "rotate-molecule", "command", "pointercancel"));
  it("rotate-molecule: Save then release leaves the rotation unsaved",
    () => heldSaveRow(platform, "rotate-molecule", "command", "release"));
  it("resize-molecule: Save then Escape", () => heldSaveRow(platform, "resize-molecule", "command", "escape"));
  it("resize-molecule: Save then pointercancel", () => heldSaveRow(platform, "resize-molecule", "command", "pointercancel"));
  it("resize-molecule: Save then release", () => heldSaveRow(platform, "resize-molecule", "command", "release"));
});

describe.each(SESSION_PLATFORMS)("Cmd/Ctrl+S during a held molecule rotate (%s)", platform => {
  it("rotate-molecule: Cmd/Ctrl+S writes the start document",
    () => heldSaveRow(platform, "rotate-molecule", "key", "release"));
});

describe.each(SESSION_PLATFORMS)("Cmd/Ctrl+S in the typed Rotate box (%s)", platform => {
  it("Cmd/Ctrl+S in the typed Rotate box runs File > Save: it writes the start document once", async () => {
    resetNative();
    const fixture = sessionDriver("rotate-molecule").document();
    const baseline = structuredClone(fixture);
    await withSessionHost({ document: fixture, platform, tool: "tool.select" }, async host => {
      await seedSave(host);
      const doc0 = host.document();
      await host.command("layout.rotateMolecule");
      const popover = () => host.container.querySelector("[data-rotation-input-popover]");
      const input = host.container.querySelector<HTMLInputElement>('[aria-label="Z rotation degrees"]');
      expect(popover()).not.toBeNull();
      expect(input).not.toBeNull();
      if (!input) throw new Error("Expected the Z rotation field.");
      expect(window.document.activeElement).toBe(input);
      expect(host.status()).toBe("Z rotation entry");

      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "30");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(host.document().pages).not.toEqual(doc0.pages);
      // A preview never makes the tab unsaved: its flush base is the saved start document.
      expect(host.dirty()).toBe(false);
      expect(host.status()).toBe("Z rotation entry");
      expectHeld(host, 1, "none");
      expect(readState(host)).toMatchObject({ tabId: "initial", canUndo: false, canRedo: false });

      // The chord is File > Save, exactly once (the native accelerator fallback is cancelled), and writes the
      // drawing from before the entry opened. The box keeps its focus, its value and its preview.
      const live = host.document();
      const chord = saveChord(platform);
      expect((await keyWitnessed(host, "s", chord)).defaultPrevented).toBe(true);
      await host.keyUp("s", chord);
      const written = await awaitWrite(host, 1);
      await expectNoWrite(host, 1);
      const savedStart = asSaved(doc0);
      const savedLive = asSaved(live);
      expect(savedStart.pages).not.toEqual(savedLive.pages);
      expect(written.pages).toEqual(savedStart.pages);
      expect(host.dirty()).toBe(false);
      expect(popover()).not.toBeNull();
      expect(window.document.activeElement).toBe(input);
      expect(input.value).toBe("30");
      expect(host.document().pages).toEqual(live.pages);

      // The command writes the same start document.
      await host.command("document.save");
      const commanded = await awaitWrite(host, 2);
      expect(commanded.pages).toEqual(savedStart.pages);
      expect(host.dirty()).toBe(false);

      expect((await keyWitnessed(host, "Escape")).defaultPrevented).toBe(true);
      expect(host.status()).toBe("Rotation entry canceled");
      expect(host.document().pages).toEqual(doc0.pages);
      // The file holds the drawing the cancel restored.
      expect(host.dirty()).toBe(false);
      await expectNoWrite(host, 2);
      expectQuiet(host, { absent: ["[data-rotation-input-popover]"] });
      expectSameChemistry(host.document(), baseline);
      expectSameChemistry(written, baseline);
      await expectHistory(host, { past: 0, future: 0 });
    });
  });
});

describe.each(SESSION_PLATFORMS)("Cmd/Ctrl+S in the typed stretch box (%s)", platform => {
  it("Cmd/Ctrl+S in the typed stretch box runs File > Save: it writes the start document once", async () => {
    resetNative();
    const fixture = sessionDriver("rotate-molecule").document();
    const baseline = structuredClone(fixture);
    await withSessionHost({ document: fixture, platform, tool: "tool.select" }, async host => {
      await seedSave(host);
      const doc0 = host.document();
      const corner = host.container.querySelector("[data-object-resize-corner]");
      expect(corner).not.toBeNull();
      await act(async () => { corner!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
      const popover = () => host.container.querySelector("[data-scale-input-popover]");
      const input = host.container.querySelector<HTMLInputElement>('[aria-label="X stretch percent"]');
      expect(popover()).not.toBeNull();
      expect(input).not.toBeNull();
      if (!input) throw new Error("Expected the X stretch field.");
      expect(window.document.activeElement).toBe(input);
      expect(host.status()).toBe("Stretch entry");

      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "150");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(host.document().pages).not.toEqual(doc0.pages);
      // A preview never makes the tab unsaved: its flush base is the saved start document.
      expect(host.dirty()).toBe(false);
      expect(host.status()).toBe("Stretch entry");
      expectHeld(host, 1, "none");
      expect(readState(host)).toMatchObject({ tabId: "initial", canUndo: false, canRedo: false });

      // The chord is File > Save, exactly once (the native accelerator fallback is cancelled), and writes the
      // drawing from before the entry opened. The box keeps its focus, its value and its preview.
      const live = host.document();
      const chord = saveChord(platform);
      expect((await keyWitnessed(host, "s", chord)).defaultPrevented).toBe(true);
      await host.keyUp("s", chord);
      const written = await awaitWrite(host, 1);
      await expectNoWrite(host, 1);
      const savedStart = asSaved(doc0);
      const savedLive = asSaved(live);
      expect(savedStart.pages).not.toEqual(savedLive.pages);
      expect(written.pages).toEqual(savedStart.pages);
      expect(host.dirty()).toBe(false);
      expect(popover()).not.toBeNull();
      expect(window.document.activeElement).toBe(input);
      expect(input.value).toBe("150");
      expect(host.document().pages).toEqual(live.pages);

      // The command writes the same start document.
      await host.command("document.save");
      const commanded = await awaitWrite(host, 2);
      expect(commanded.pages).toEqual(savedStart.pages);
      expect(host.dirty()).toBe(false);

      expect((await keyWitnessed(host, "Escape")).defaultPrevented).toBe(true);
      expect(host.status()).toBe("Stretch entry canceled");
      expect(host.document().pages).toEqual(doc0.pages);
      // The file holds the drawing the cancel restored.
      expect(host.dirty()).toBe(false);
      await expectNoWrite(host, 2);
      expectQuiet(host, { absent: ["[data-scale-input-popover]"] });
      expectSameChemistry(host.document(), baseline);
      expectSameChemistry(written, baseline);
      await expectHistory(host, { past: 0, future: 0 });
    });
  });
});

function moleculeCount(document: ChemDraftDocument): number {
  return document.pages.flatMap(page => page.objects.filter(object => object.type === "molecule")).length;
}

describe.each(SESSION_PLATFORMS)("Save during a held Bond press (%s)", platform => {
  for (const trigger of ["command", "key"] as const) {
    it(`Save during a held Bond press writes no bond (${trigger}); release then Save writes the bond`, async () => {
      resetNative();
      const driver = sessionDriver("placement-bond-on-page");
      const fixture = driver.document();
      const baseline = structuredClone(fixture);
      await withSessionHost({ document: fixture, platform, tool: driver.tool }, async host => {
        await seedSave(host);
        const doc0 = host.document();
        expect(moleculeCount(doc0)).toBe(1);
        const gesture = await driver.begin(host);
        expect(expectHeld(host, gesture.pointerId, driver.captureOwnerKind)).toBe(gesture.ownerAtStart);
        // The unreleased bond is in the document, as a preview.
        expect(moleculeCount(host.document())).toBe(2);
        expect(host.dirty()).toBe(false);
        await expectNoWrite(host, 0);

        if (trigger === "command") {
          await host.command("document.save");
        } else {
          const chord = saveChord(platform);
          expect((await keyWitnessed(host, "s", chord)).defaultPrevented).toBe(true);
          await host.keyUp("s", chord);
        }
        const written = await awaitWrite(host, 1);
        // No bond: the file holds the drawing from before the press (the flush base), so the tab is clean.
        expect(moleculeCount(written)).toBe(1);
        expect(written.pages).toEqual(asSaved(doc0).pages);
        expect(host.dirty()).toBe(false);
        expect(expectHeld(host, gesture.pointerId, driver.captureOwnerKind)).toBe(gesture.ownerAtStart);
        expect(moleculeCount(host.document())).toBe(2);
        expectSameChemistry(written, baseline);

        await gesture.release();
        driver.checkRelease(host, doc0, gesture);
        expectReleased(host, gesture.pointerId, "any");
        expect(host.dirty()).toBe(true);
        await expectNoWrite(host, 1);

        await host.command("document.save");
        const resaved = await awaitWrite(host, 2);
        expect(moleculeCount(resaved)).toBe(2);
        expect(resaved.pages).toEqual(asSaved(host.document()).pages);
        expect(host.dirty()).toBe(false);
        expectSameChemistry(resaved, baseline, { added: 1 });
      });
    });
  }
});

/** The modeled cis-2-butene of the C-00 Spin 3D flatten row. */
function modeledButene(): ChemDraftDocument {
  const drawn = insertNativeMolfileMolecule(createPhase4Document("Session Save Spin"), { x: 300, y: 300 },
    depictSmiles2D(String.raw`C/C=C\C`, { openUnspecifiedDoubleBonds: true }).molfile, "molfile-v2000");
  const molecule = getSelectedMolecule(drawn)!;
  return attachSpin3dModelFromConformer(drawn, molecule.id, {
    coords3d: Float64Array.of(-0.7, 1, 0, 0, 0, 0, 1.33, 0, 0, 2, 1, 0), orientation: quatFromAxisAngle([1, 0, 0], 0) });
}

function atomPoints(document: ChemDraftDocument) {
  const molecules = document.pages.flatMap(page => page.objects.filter((object): object is MoleculeObject => object.type === "molecule"));
  return Object.fromEntries(molecules.flatMap(molecule => molecule.atoms.map(atom => [`${molecule.id}/${atom.id}`, { x: atom.x, y: atom.y }])));
}

describe.each(SESSION_PLATFORMS)("Cmd/Ctrl+S with Spin 3D open (%s)", platform => {
  it("Cmd/Ctrl+S with Spin 3D open writes the drawing from before Spin opened (routing)", async () => {
    resetNative();
    const fixture = modeledButene();
    const baseline = structuredClone(fixture);
    await withSessionHost({ document: fixture, platform, tool: "tool.select" }, async host => {
      await seedSave(host);
      const doc0 = host.document();
      await host.command("structure.spin3d");
      const overlay = () => host.container.querySelector("[data-spin3d-overlay]");
      await vi.waitFor(async () => {
        await host.flushFrames();
        expect(overlay()).not.toBeNull();
      });
      expect(host.document().pages).toEqual(doc0.pages);
      expect(host.dirty()).toBe(false);

      const chord = saveChord(platform);
      expect((await keyWitnessed(host, "s", chord)).defaultPrevented).toBe(true);
      await host.keyUp("s", chord);
      const written = await awaitWrite(host, 1);
      const savedStart = asSaved(doc0);
      expect(written.pages).toEqual(savedStart.pages);
      // Every atom by id at its pre-Spin coordinates: flat, at the drawing's own scale.
      expect(Object.keys(atomPoints(written)).length).toBeGreaterThan(0);
      expect(atomPoints(written)).toEqual(atomPoints(savedStart));
      expect(host.dirty()).toBe(false);
      expect(overlay()).not.toBeNull();

      expect((await keyWitnessed(host, "Escape")).defaultPrevented).toBe(true);
      expect(host.status()).toBe("Spin canceled");
      expect(overlay()).toBeNull();
      expect(host.document().pages).toEqual(doc0.pages);
      await expectNoWrite(host, 1);
      await expectHistory(host, { past: 0, future: 0 });
      expectSameChemistry(host.document(), baseline);
      expectSameChemistry(written, baseline);
    });
  });

  // Save leaves the drawing as it is, so it never closes Spin 3D (design C closes it only for a write that
  // replaces the spun molecule): after a drag-rotation, File > Save writes the 2D drawing from before Spin opened, never the
  // rotated view, and the overlay stays open; the click outside then flattens the rotation, unsaved.
  it("File > Save after a drag-rotation in Spin 3D writes the pre-Spin drawing and keeps the overlay open", async () => {
    resetNative();
    const fixture = modeledButene();
    const baseline = structuredClone(fixture);
    await withSessionHost({ document: fixture, platform, tool: "tool.select" }, async host => {
      await seedSave(host);
      const doc0 = host.document();
      await host.command("structure.spin3d");
      const overlay = () => host.container.querySelector<SVGSVGElement>("[data-spin3d-overlay]");
      await vi.waitFor(async () => {
        await host.flushFrames();
        expect(overlay()).not.toBeNull();
      });
      const svg = overlay()!;
      const { width, height } = doc0.pages[0];
      svg.getBoundingClientRect = () => new DOMRect(0, 0, width, height);
      const molecule = getSelectedMolecule(doc0)!;
      const start = { x: molecule.x + molecule.width / 2, y: molecule.y + molecule.height / 2 };
      const paint = svg.innerHTML;
      await host.pointer(svg, "pointerdown", start, 1);
      await host.pointer(svg, "pointermove", { x: start.x + 40, y: start.y + 25 }, 1);
      await host.pointer(svg, "pointermove", { x: start.x + 80, y: start.y + 50 }, 1);
      await host.pointer(svg, "pointerup", { x: start.x + 80, y: start.y + 50 }, 1);
      await host.flushFrames();
      expect(svg.innerHTML).not.toBe(paint);
      expect(host.document().pages).toEqual(doc0.pages);

      await host.command("document.save");
      const written = await awaitWrite(host, 1);
      const savedStart = asSaved(doc0);
      expect(written.pages).toEqual(savedStart.pages);
      expect(Object.keys(atomPoints(written)).length).toBeGreaterThan(0);
      expect(atomPoints(written)).toEqual(atomPoints(savedStart));
      expectSameChemistry(written, baseline);
      expect(host.dirty()).toBe(false);
      expect(overlay()).toBe(svg);

      await host.pointer(svg, "pointerdown", { x: 20, y: 20 }, 2);
      await vi.waitFor(async () => {
        await host.flushFrames();
        expect(host.status()).toMatch(/^Flattened /);
      });
      expect(overlay()).toBeNull();
      expect(atomPoints(host.document())).not.toEqual(atomPoints(doc0));
      expect(host.dirty()).toBe(true);
      await expectNoWrite(host, 1);
    });
  });
});
