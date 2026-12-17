// @vitest-environment jsdom
// Session flush during a held molecule rotate or resize. Pins which document and unsaved flag the
// session autosave, the committed-quit flush and the prompted quit write while the gesture is held,
// that the prompted quit runs the tab cleanup before its write and the committed quit does not, and
// what a late pointer-up or pointercancel does after the quit lock. F-save-during-preview: every flush
// during the hold writes the start document, never the live preview. Defect rows pin today's behavior;
// a fix flips them on purpose. Nothing here reads source text.
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ChemDraftDocument } from "@chemdraft/chem-core";
import { openChemDraftPayload } from "@chemdraft/cdx-compat";
import type { QuitFlushPhase } from "./window-manager";
import { createDocumentSessionSource, DOCUMENT_SESSION_SAVE_DEBOUNCE_MS, type DocumentSessionEnvelope } from "./documentSession";
import { setNativePromptProvider } from "./nativePrompt";
import { RUNTIME_BUILD_STATUS_FILE } from "./runtimeBuildStatus";
import { SESSION_PLATFORMS, sessionDriver, type SessionDriver, type SessionGesture, type SessionHost,
  type SessionPlatform } from "./testSupport/sessionDrivers";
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
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: async () => "/tmp/session-flush.chemdraft" }));
vi.mock("@tauri-apps/plugin-fs", async original => ({
  ...await original<typeof import("@tauri-apps/plugin-fs")>(), writeTextFile: native.writeFile
}));

const SEED_PATH = "/tmp/session-flush.chemdraft";
const QUIT_LOCK_ERROR = "Quit is completing; the pending edit was not applied.";
const CRASH_PROMPT = "Send a crash report?";
const ROTATE_READOUT = '[data-rotate-readout="true"]';
const RESIZE_READOUT = '[data-object-resize-readout="true"]';

type DriverId = "rotate-molecule" | "resize-molecule";
type Which = "START" | "LIVE";

/** What each driver's press shows, and what its release and history say. */
const EXPECTED: Readonly<Record<DriverId, {
  readout: string; pressStatus: string; releaseStatus: string; undo: string; redo: string;
  /** Which document the autosave and the committed quit write while the gesture is held. */
  heldWrite: Which;
}>> = {
  "rotate-molecule": { readout: ROTATE_READOUT, pressStatus: "Rotate selected molecule", releaseStatus: "Rotated selected molecule",
    undo: "Undid last document change", redo: "Redid document change", heldWrite: "START" },
  "resize-molecule": { readout: RESIZE_READOUT, pressStatus: "Resize selected molecule", releaseStatus: "Resized selected molecule",
    undo: "Undid Resize molecule", redo: "Redid Resize molecule", heldWrite: "START" }
};

interface Row {
  readonly id: DriverId;
  readonly host: SessionHost;
  readonly driver: SessionDriver;
  readonly gesture: SessionGesture;
  readonly baseline: ChemDraftDocument;
  readonly doc0: ChemDraftDocument;
  readonly live: ChemDraftDocument;
  readonly startStatus: string;
  readonly errors: unknown[];
  readonly prompts: string[];
  readonly ownerAtWrite: Array<Element | null>;
}

/** The document a session write of `document` reopens as. */
function asSession(document: ChemDraftDocument): ChemDraftDocument {
  const reopened = openChemDraftPayload(createDocumentSessionSource(document).contents).document;
  expect(reopened).toBeDefined();
  if (!reopened) throw new Error("The session contents did not reopen.");
  return reopened;
}

/** Reads one session write: one tab, active index 0, its unsaved flag, and which document it holds. */
function expectWrite(row: Row, call: [DocumentSessionEnvelope, { strict?: boolean }?] | undefined,
  expected: { which: Which | ChemDraftDocument; dirty: boolean; strict: boolean }) {
  expect(call).toBeDefined();
  if (!call) throw new Error("Expected a session write.");
  const [envelope, options] = call;
  expect(envelope.tabs).toBeDefined();
  expect(envelope.activeTabIndex).toBeDefined();
  if (!envelope.tabs || envelope.activeTabIndex === undefined) throw new Error("Expected the session's tab list.");
  expect(envelope.tabs).toHaveLength(1);
  expect(envelope.activeTabIndex).toBe(0);
  expect(envelope.tabs[0].dirty).toBe(expected.dirty);
  const reopened = openChemDraftPayload(envelope.tabs[0].contents).document;
  expect(reopened).toBeDefined();
  if (!reopened) throw new Error("The written tab did not reopen.");
  const start = asSession(row.doc0).pages;
  const live = asSession(row.live).pages;
  expect(live).not.toEqual(start);
  const wanted = expected.which === "START" ? start : expected.which === "LIVE" ? live : asSession(expected.which).pages;
  expect(reopened.pages).toEqual(wanted);
  expectSameChemistry(reopened, row.baseline);
  if (expected.strict) expect(options).toEqual({ strict: true });
  else expect(options?.strict).not.toBe(true);
}

/** The document files written, without the build status file the window publishes on load. */
function documentWrites(): string[] {
  return native.writeFile.mock.calls.map(([path]) => path).filter(path => path !== RUNTIME_BUILD_STATUS_FILE);
}

/** Lets a dispatched Save run to its end: every pending import, the mocked file plugin (which
 *  vi.dynamicImportSettled does not see), and the work queued behind them, on the faked clock. */
async function settleSave() {
  await act(async () => {
    await vi.dynamicImportSettled();
    await import("@tauri-apps/plugin-fs");
    await vi.advanceTimersByTimeAsync(0);
    await vi.dynamicImportSettled();
  });
}

async function advanceAutosave() {
  await act(async () => { await vi.advanceTimersByTimeAsync(DOCUMENT_SESSION_SAVE_DEBOUNCE_MS + 100); });
}

/** Mounts, optionally seeds a saved baseline, begins the held gesture and proves it held. */
async function runRow(id: DriverId, platform: SessionPlatform, seed: boolean, body: (row: Row) => Promise<void>) {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const prompts: string[] = [];
  const restorePrompt = setNativePromptProvider(async prompt => { prompts.push(prompt.title); return "cancel"; });
  const errors: unknown[] = [];
  const record = (event: ErrorEvent) => { errors.push(event.error ?? event.message); };
  window.addEventListener("error", record);
  try {
    const driver = sessionDriver(id);
    const fixture = driver.document();
    const baseline = structuredClone(fixture);
    await withSessionHost({ document: fixture, platform, tool: driver.tool }, async host => {
      const ownerAtWrite: Array<Element | null> = [];
      const recordWrites = () => {
        native.saveSession.mockReset();
        native.saveSession.mockImplementation(async () => { ownerAtWrite.push(host.captures.owner(1) ?? null); });
      };
      if (seed) {
        await host.command("document.save");
        await vi.waitFor(() => {
          // The mount also writes the window's build status file on load; every other write is the seed.
          expect(documentWrites()).toEqual([SEED_PATH]);
          expect(host.status()).toBe("Saved session-flush.chemdraft");
        });
        expect(host.dirty()).toBe(false);
      } else {
        expect(host.dirty()).toBe(false);
      }
      recordWrites();
      native.writeFile.mockClear();

      await driver.prepare?.(host);
      const doc0 = host.document();
      const gesture = await driver.begin(host);
      const expected = EXPECTED[id];
      expect(expectHeld(host, 1, "page")).toBe(gesture.ownerAtStart);
      expect(gesture.tabId).toBe("initial");
      expect(host.activeTabId()).toBe("initial");
      expect(host.document().pages).not.toEqual(doc0.pages);
      expect(host.container.querySelector(expected.readout)).not.toBeNull();
      const held = readState(host);
      expect(held.dirty).toBe(false);
      expect(held.canUndo).toBe(false);
      expect(held.canRedo).toBe(false);
      expect(held.status).toBe(expected.pressStatus);
      expect(native.saveSession).not.toHaveBeenCalled();
      const live = host.document();
      const startStatus = host.status();
      await body({ id, host, driver, gesture, baseline, doc0, live, startStatus, errors, prompts, ownerAtWrite });
    });
  } finally {
    window.removeEventListener("error", record);
    restorePrompt();
    vi.useRealTimers();
  }
}

/** After any quit lock: every command is refused, so Save writes no file and leaves the status.
 *  A Save writes and sets its status only after several awaits, so let one settle before reading. */
async function expectSaveRefused(row: Row) {
  const status = row.host.status();
  await row.host.command("document.save");
  await settleSave();
  expect(documentWrites()).toEqual([]);
  expect(row.host.status()).toBe(status);
}

const title = (id: DriverId, name: string) => `${id}: ${name}`;

describe.each(SESSION_PLATFORMS)("session flush during a held rotate or resize (%s)", platform => {
  describe.each(["rotate-molecule", "resize-molecule"] as const)("%s", id => {
    const expected = EXPECTED[id];

    it(title(id, "Autosave, then release"), async () => {
      await runRow(id, platform, true, async row => {
        const { host, gesture } = row;
        await advanceAutosave();
        expect(native.saveSession).toHaveBeenCalledTimes(1);
        expectWrite(row, native.saveSession.mock.calls[0], { which: expected.heldWrite, dirty: false, strict: false });
        expect(row.ownerAtWrite).toEqual([host.page()]);
        expectHeld(host, 1, "page");

        await gesture.release();
        expect(host.status()).toBe(expected.releaseStatus);
        row.driver.checkRelease(host, row.doc0, gesture);
        expectReleased(host, 1, "release");
        expect(host.dirty()).toBe(true);

        native.saveSession.mockClear();
        await advanceAutosave();
        expect(native.saveSession).toHaveBeenCalledTimes(1);
        expectWrite(row, native.saveSession.mock.calls[0], { which: host.document(), dirty: true, strict: false });
        expectSameChemistry(host.document(), row.baseline);
        await expectHistory(host, { past: 1, future: 0, undo: [expected.undo], redo: [expected.redo] });
      });
    });

    it(title(id, "Autosave, then pointercancel"), async () => {
      await runRow(id, platform, true, async row => {
        const { host, gesture } = row;
        await advanceAutosave();
        expect(native.saveSession).toHaveBeenCalledTimes(1);
        expectWrite(row, native.saveSession.mock.calls[0], { which: expected.heldWrite, dirty: false, strict: false });
        expect(row.ownerAtWrite).toEqual([host.page()]);
        expectHeld(host, 1, "page");

        await gesture.cancel();
        expect(host.document().pages).toEqual(row.doc0.pages);
        expect(host.status()).toBe(row.startStatus);
        expect(host.dirty()).toBe(false);
        expectReleased(host, 1, "release");
        expectQuiet(host, { readouts: "ignore" });

        native.saveSession.mockClear();
        await advanceAutosave();
        expect(native.saveSession).toHaveBeenCalledTimes(1);
        expectWrite(row, native.saveSession.mock.calls[0], { which: "START", dirty: false, strict: false });

        native.saveSession.mockClear();
        const late = await sendToOwnerWitnessed(host, "pointerup", gesture.end, 1);
        expect(late.target).toBe(host.page());
        expect(host.document().pages).toEqual(row.doc0.pages);
        expect(host.status()).toBe(row.startStatus);
        expect(host.dirty()).toBe(false);
        expect(native.saveSession).not.toHaveBeenCalled();
        expectSameChemistry(host.document(), row.baseline);
        await expectHistory(host, { past: 0, future: 0 });
      });
    });

    for (const late of ["pointerup", "pointercancel"] as const) {
      const lateName = late === "pointerup" ? "late pointer-up" : "late pointercancel";
      const committedTitle = `${id}: committed quit writes the start document, then a ${lateName} throws, defect, pinned`;

      it(committedTitle, async () => {
        await runRow(id, platform, true, async row => {
          const { host, gesture } = row;
          await act(async () => { await native.quitFlush!("committed", 42); });
          expect(native.quit).toHaveBeenCalledExactlyOnceWith(42);
          expect(native.saveSession).toHaveBeenCalledTimes(1);
          expectWrite(row, native.saveSession.mock.calls[0], { which: expected.heldWrite, dirty: false, strict: true });
          expect(row.ownerAtWrite).toEqual([host.page()]);
          expectHeld(host, 1, "page");
          expect(host.document().pages).toEqual(row.live.pages);
          expect(host.status()).toBe(row.startStatus);
          expect(host.dirty()).toBe(false);

          const sent = await sendToOwnerWitnessed(host, late, gesture.end, 1);
          expect(sent.target).toBe(host.page());
          expect(row.errors).toHaveLength(1);
          expect(row.errors[0]).toBeInstanceOf(Error);
          expect((row.errors[0] as Error).message).toBe(QUIT_LOCK_ERROR);
          expect(row.prompts).toEqual([CRASH_PROMPT]);
          expect(host.document().pages).toEqual(row.live.pages);
          expectReleased(host, 1, late);
          expect(host.status()).toBe(row.startStatus);
          expect(host.dirty()).toBe(false);
          expect(host.container.querySelector(expected.readout)).not.toBeNull();
          expect(native.saveSession).toHaveBeenCalledTimes(1);
          const after = readState(host);
          expect(after.canUndo).toBe(false);
          expect(after.canRedo).toBe(false);
          await expectSaveRefused(row);
        });
      });

      it(title(id, `Prompted quit, then a ${lateName}`), async () => {
        await runRow(id, platform, true, async row => {
          const { host, gesture } = row;
          await act(async () => { await native.promptQuit!(1); });
          expect(native.quit).toHaveBeenCalledExactlyOnceWith(1);
          expect(row.prompts).toEqual([]);
          expect(native.saveSession).toHaveBeenCalledTimes(1);
          expectWrite(row, native.saveSession.mock.calls[0], { which: "START", dirty: false, strict: true });
          expect(row.ownerAtWrite).toEqual([null]);
          expectReleased(host, 1, "release");
          expect(host.document().pages).toEqual(row.doc0.pages);
          expect(host.dirty()).toBe(false);
          expect(host.status()).toBe(row.startStatus);
          expectQuiet(host, {});

          const sent = await sendToOwnerWitnessed(host, late, gesture.end, 1);
          expect(sent.target).toBe(host.page());
          expect(row.errors).toEqual([]);
          expect(row.prompts).toEqual([]);
          expect(host.status()).toBe(row.startStatus);
          expect(host.dirty()).toBe(false);
          expect(host.document().pages).toEqual(row.doc0.pages);
          expectQuiet(host, {});
          const after = readState(host);
          expect(after.canUndo).toBe(false);
          expect(after.canRedo).toBe(false);
          expect(native.saveSession).toHaveBeenCalledTimes(1);
          await expectSaveRefused(row);
        });
      });
    }
  });
});

describe("committed quit without a saved baseline (macos)", () => {
  it("rotate-molecule: committed quit without a saved baseline writes the start document", async () => {
    await runRow("rotate-molecule", "macos", false, async row => {
      await act(async () => { await native.quitFlush!("committed", 42); });
      expect(native.quit).toHaveBeenCalledExactlyOnceWith(42);
      expect(native.saveSession).toHaveBeenCalledTimes(1);
      expectWrite(row, native.saveSession.mock.calls[0], { which: "START", dirty: false, strict: true });
      expect(row.ownerAtWrite).toEqual([row.host.page()]);
      await expectSaveRefused(row);
    });
  });

  it("resize-molecule: committed quit without a saved baseline writes the start document", async () => {
    await runRow("resize-molecule", "macos", false, async row => {
      await act(async () => { await native.quitFlush!("committed", 42); });
      expect(native.quit).toHaveBeenCalledExactlyOnceWith(42);
      expect(native.saveSession).toHaveBeenCalledTimes(1);
      expectWrite(row, native.saveSession.mock.calls[0], { which: "START", dirty: false, strict: true });
      expect(row.ownerAtWrite).toEqual([row.host.page()]);
      await expectSaveRefused(row);
    });
  });
});
