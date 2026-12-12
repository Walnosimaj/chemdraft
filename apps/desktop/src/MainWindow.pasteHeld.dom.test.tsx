// @vitest-environment jsdom
// A paste whose clipboard read resolves while a gesture is held (owner decision 2 at the paste's apply step;
// decision 3b by refusal, F-undo-write-mid-drag), mounted, on macOS and Windows (passed in as the
// shortcutPlatform prop). The paste starts before the press, so nothing refuses it then; its read resolves
// during the hold and is refused with "Finish or cancel the current drag first": nothing is applied, the
// document, both stacks, the dirty flag and the selection stay as they were, and the press keeps its
// pointer. The release then commits the press as one Undo step; Escape leaves none. A paste is not queued.
import { act } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChemDraftDocument, ElectronMarkObject, MoleculeObject } from "@chemdraft/chem-core";
import { ensureOclResources } from "@chemdraft/ocl-adapter";
import type { ClipboardReadPayload } from "@chemdraft/clipboard-adapter";
import { readClipboardPayload } from "./clipboard";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { readState, withSessionHost } from "./testSupport/sessionAssertions";
import { sessionDriver, type SessionHost } from "./testSupport/sessionDrivers";

vi.mock("./clipboard", async original => ({ ...await original<typeof import("./clipboard")>(), readClipboardPayload: vi.fn() }));
vi.mock("./rdkitWasmLoader", () => ({ registerRdkitWasmLoader: vi.fn() }));

const PLATFORMS = ["macos", "windows"] as const;
type Platform = typeof PLATFORMS[number];
const HELD = "Finish or cancel the current drag first";
const TEXT = "Pasted caption words";
const PAYLOAD: ClipboardReadPayload = { types: ["text/plain"], textItems: [{ type: "text/plain", text: TEXT }] };

/** The clipboard read, held open until the test resolves it. */
let resolveRead: (payload: ClipboardReadPayload) => void = () => undefined;

// The radical paste below runs the real depiction worker and identity check, as MainWindow.radicalPasteWarning does.
beforeAll(async () => { installDomRdkitLoader(); await ensureOclResources(); }, 20_000);

beforeEach(() => {
  vi.mocked(readClipboardPayload).mockReset().mockImplementation(() =>
    new Promise<ClipboardReadPayload>(resolve => { resolveRead = resolve; }));
});

afterEach(() => { resolveRead = () => undefined; });

function texts(document: ChemDraftDocument): string[] {
  return document.pages.flatMap(page => page.objects).flatMap(object => object.type === "text" ? [object.text] : []);
}

async function mount(driverId: string, platform: Platform, run: (host: SessionHost, doc0: ChemDraftDocument) => Promise<void>) {
  const driver = sessionDriver(driverId);
  await withSessionHost({ document: driver.document(), platform, tool: driver.tool }, async host => {
    await driver.prepare?.(host);
    await run(host, host.document());
  });
}

/** The Paste menu command: its clipboard read starts now and resolves when the test says. */
async function startPaste(host: SessionHost) {
  await host.command("clipboard.paste");
  expect(readClipboardPayload).toHaveBeenCalledTimes(1);
}

/** Resolves the read and lets every step after it run. */
async function resolvePaste(host: SessionHost) {
  await act(async () => { resolveRead(PAYLOAD); });
  for (let round = 0; round < 20; round += 1) await act(async () => { await Promise.resolve(); });
  await host.flushFrames();
}

describe.each(PLATFORMS)("a paste whose read resolves during a hold on %s", platform => {
  it("the control: with nothing held, the paste lands", () =>
    mount("placement-bond-on-page", platform, async (host, doc0) => {
      await startPaste(host);
      await resolvePaste(host);
      expect(texts(host.document())).toEqual([TEXT]);
      expect(host.canUndo()).toBe(true);
      expect(host.dirty()).toBe(true);
      expect(texts(doc0)).toEqual([]);
    }));

  for (const driverId of ["placement-bond-on-page", "rotate-molecule"] as const) {
    it(`${driverId}: the paste is refused and applies nothing, and the release lands the gesture as one step`, () =>
      mount(driverId, platform, async (host, doc0) => {
        const driver = sessionDriver(driverId);
        await startPaste(host);
        const gesture = await driver.begin(host);
        const held = readState(host);
        expect(held.document).not.toBe(doc0);
        await resolvePaste(host);
        const state = readState(host);
        expect(state.status).toBe(HELD);
        expect(state.document).toBe(held.document);
        expect(state.canUndo).toBe(held.canUndo);
        expect(state.canRedo).toBe(held.canRedo);
        expect(state.dirty).toBe(false);
        expect(texts(state.document)).toEqual([]);
        expect(host.captures.owner(gesture.pointerId)).toBeDefined();
        await gesture.release();
        driver.checkRelease(host, doc0, gesture);
        expect(texts(host.document())).toEqual([]);
        await host.command("edit.undo");
        expect(host.document()).toEqual(doc0);
        expect(host.canUndo()).toBe(false);
      }));
  }

  it("Escape after the refused paste cancels the Bond press and leaves no Undo step", () =>
    mount("placement-bond-on-page", platform, async (host, doc0) => {
      await startPaste(host);
      const gesture = await sessionDriver("placement-bond-on-page").begin(host);
      await resolvePaste(host);
      expect(host.status()).toBe(HELD);
      expect(host.captures.owner(gesture.pointerId)).toBeDefined();
      await host.key("Escape", { code: "Escape" });
      expect(host.document()).toEqual(doc0);
      expect(host.canUndo()).toBe(false);
      expect(host.canRedo()).toBe(false);
      expect(host.dirty()).toBe(false);
      expect(texts(host.document())).toEqual([]);
    }));
});

const TEMPO = "CC1(C)CCCC(C)(C)N1[O]";
const TEMPO_PAYLOAD: ClipboardReadPayload = { types: ["text/plain"], textItems: [{ type: "text/plain", text: TEMPO }] };

function radicalDots(document: ChemDraftDocument): ElectronMarkObject[] {
  return document.pages.flatMap(page => page.objects).filter((object): object is ElectronMarkObject =>
    object.type === "electron-mark" && object.markKind === "radical-dot");
}

function molecules(document: ChemDraftDocument): MoleculeObject[] {
  return document.pages.flatMap(page => page.objects).filter((object): object is MoleculeObject => object.type === "molecule");
}

// The single-SMILES radical paste (the replaceRadicalDots path) is a paste like any other: while a gesture is held
// it is refused with the same status, applying no molecule and no dot, and after the release the same paste lands.
describe.each(PLATFORMS)("a single SMILES radical paste during a hold on %s", platform => {
  it("is refused while the gesture is held, and the same paste lands with its dot after the release", () =>
    mount("placement-bond-on-page", platform, async (host, doc0) => {
      const driver = sessionDriver("placement-bond-on-page");
      await startPaste(host);
      const gesture = await driver.begin(host);
      const held = readState(host);
      await act(async () => { resolveRead(TEMPO_PAYLOAD); });
      for (let round = 0; round < 20; round += 1) await act(async () => { await Promise.resolve(); });
      await host.flushFrames();
      const refused = readState(host);
      expect(refused.status).toBe(HELD);
      expect(refused.document).toBe(held.document);
      expect(refused.canUndo).toBe(held.canUndo);
      expect(refused.canRedo).toBe(held.canRedo);
      expect(refused.dirty).toBe(false);
      expect(radicalDots(refused.document)).toHaveLength(0);
      expect(molecules(refused.document)).toHaveLength(molecules(held.document).length);
      expect(host.captures.owner(gesture.pointerId)).toBeDefined();
      await gesture.release();
      driver.checkRelease(host, doc0, gesture);
      const released = host.document();
      expect(radicalDots(released)).toHaveLength(0);
      const releasedMolecules = molecules(released).length;

      // Nothing is held now: the same paste is not refused and brings its dot, in one Undo step.
      await host.command("clipboard.paste");
      expect(readClipboardPayload).toHaveBeenCalledTimes(2);
      await act(async () => { resolveRead(TEMPO_PAYLOAD); });
      await vi.waitFor(async () => {
        await act(async () => { await Promise.resolve(); });
        expect(host.status()).toContain("Pasted SMILES structure");
      }, { timeout: 15_000, interval: 50 });
      await host.flushFrames();
      const pasted = host.document();
      expect(molecules(pasted)).toHaveLength(releasedMolecules + 1);
      expect(radicalDots(pasted)).toHaveLength(1);
      await host.command("edit.undo");
      expect(host.document()).toEqual(released);
      expect(radicalDots(host.document())).toHaveLength(0);
    }), 30_000);
});
