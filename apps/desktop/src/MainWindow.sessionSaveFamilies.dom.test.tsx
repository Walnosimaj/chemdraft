// @vitest-environment jsdom
// Which document File > Save writes while each preview family the session drivers can hold is held (the start
// document or the live preview), and what release, Escape and pointercancel then leave: the drawing, the unsaved
// flag, the status, the capture and the history. F-save-during-preview: every family writes the start document,
// and the dirty rule (unsaved exactly when the flush base differs from the file) leaves the tab clean after it. Rows pin today's behavior, defects
// included: F-arrow-edit-cancel flips the mechanism-handle pointercancel row to a restore with no history. Real gestures and the command event, on macOS:
// the Save command has no key and no platform branch, and Escape is the same key everywhere. The molecule rotate
// and resize on three platforms, and Save by key, are MainWindow.sessionSave.dom.test.tsx's.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ChemDraftDocument, MoleculeObject } from "@chemdraft/chem-core";
import { openChemDraftPayload } from "@chemdraft/cdx-compat";
import { stereoPerceptionMolfile } from "@chemdraft/document-workflow-core";
import { ensureOclResources } from "@chemdraft/ocl-adapter";
import { ensureRdkit, resetRdkitForTesting, setRdkitModuleLoader } from "@chemdraft/rdkit-adapter";
import { inspectStructureInWorker } from "./depiction2d/identityInspect";
import { createDocumentFileSave } from "./documentFileFormats";
import type { DocumentSessionEnvelope } from "./documentSession";
import type { QuitFlushPhase } from "./window-manager";
import { RUNTIME_BUILD_STATUS_FILE } from "./runtimeBuildStatus";
import { installDomRdkitLoader } from "./testSupport/rdkitIdentity";
import { sessionDriver, type SessionHost, type SessionPlatform } from "./testSupport/sessionDrivers";
import { expectHeld, expectHistory, expectQuiet, expectReleased, expectSameChemistry, keyWitnessed, readState,
  sendToOwnerWitnessed, withSessionHost } from "./testSupport/sessionAssertions";

const SAVE_PATH = "/tmp/session-save.chemdraft";
const SAVED = "Saved session-save.chemdraft";
const SAVED_WARNED = "Saved session-save.chemdraft with 1 compatibility warning(s)";
const PLATFORM: SessionPlatform = "macos";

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
async function seedSave(host: SessionHost, status = SAVED) {
  await host.command("document.save");
  await awaitWrite(host, 1, status);
  expect(host.dirty()).toBe(false);
  native.writeFile.mockClear();
}

/** The canonical SMILES RDKit derives from the molecule's graph, never its stored `structure`. */
async function canonicalSmiles(molecule: MoleculeObject): Promise<string> {
  const identity = inspectStructureInWorker(await ensureRdkit(), stereoPerceptionMolfile(molecule));
  expect(identity.valid).toBe(true);
  if (!identity.valid) throw new Error(identity.reason);
  expect(identity.canonicalSmiles).not.toBe("");
  return identity.canonicalSmiles;
}

function molecules(document: ChemDraftDocument): MoleculeObject[] {
  return document.pages.flatMap(page => page.objects.filter((object): object is MoleculeObject => object.type === "molecule"));
}

function moleculeIn(document: ChemDraftDocument, id: string): MoleculeObject {
  const molecule = molecules(document).find(candidate => candidate.id === id);
  expect(molecule, `molecule ${id}`).toBeDefined();
  if (!molecule) throw new Error(`Expected molecule ${id}.`);
  return molecule;
}

type Written = "start" | "live";
type Ending = "release" | "escape" | "pointercancel";
type Delta = Parameters<typeof expectSameChemistry>[2];

interface FamilyRow {
  id: string;
  written: Written;
  /** The ledger id of a LIVE row, where one exists. */
  ledger?: string;
  seedStatus?: string;
  /** The status a Save of the live preview would report (its warnings); a START row's held Save reports the seed's. */
  heldStatus?: string;
  /** The one compatibility warning a Save that reports one names. */
  warning?: string;
  escapeStatus?: string;
  /** The pointercancel status when it is not the held Save's. */
  cancelStatus?: string;
  placement?: "chain" | "bond";
}

const ROWS: readonly FamilyRow[] = [
  { id: "part-drag", written: "start", escapeStatus: "Move canceled" },
  { id: "resize-molecule", written: "start" },
  { id: "resize-graphic", written: "start", escapeStatus: "Resize canceled" },
  { id: "rotate-graphic", written: "start", escapeStatus: "Rotate canceled" },
  { id: "object-drag-molecule", written: "start", escapeStatus: "Move canceled" },
  { id: "rotate-molecule", written: "start" },
  { id: "mechanism-handle", written: "start", seedStatus: SAVED_WARNED, heldStatus: SAVED_WARNED,
    warning: "cdxml.mechanism_payload_only", escapeStatus: "Electron push arrow edit canceled",
    cancelStatus: "Adjusted electron push arrow" },
  { id: "tilt-graphic", written: "start", heldStatus: SAVED_WARNED, warning: "cdxml.graphic_tilt_payload_only",
    escapeStatus: "3D rotate canceled", cancelStatus: "3D rotate canceled" },
  { id: "corner-radius", written: "start", seedStatus: SAVED_WARNED, heldStatus: SAVED_WARNED,
    warning: "cdxml.graphic_single_color", escapeStatus: "Corner radius canceled" },
  { id: "path-edit", written: "start", escapeStatus: "Path edit canceled" },
  { id: "bond-edit", written: "start", escapeStatus: "Bond edit canceled" },
  { id: "marker", written: "start", escapeStatus: "Arrowhead edit canceled" },
  { id: "gradient", written: "start", heldStatus: SAVED_WARNED, warning: "cdxml.graphic_single_color",
    escapeStatus: "Gradient edit canceled" },
  { id: "text-resize", written: "start", seedStatus: SAVED_WARNED, heldStatus: SAVED_WARNED,
    warning: "cdxml.text_format_native_only", escapeStatus: "Resize canceled" },
  { id: "group-resize", written: "start", escapeStatus: "Transform canceled" },
  { id: "group-rotate", written: "start", escapeStatus: "Transform canceled" },
  { id: "group-tilt", written: "start", escapeStatus: "Transform canceled", cancelStatus: "3D rotate canceled" },
  { id: "placement-chain-on-atom", written: "start", escapeStatus: "Carbon chain canceled", placement: "chain" },
  { id: "placement-bond-on-page", written: "start", escapeStatus: "Single bond molecule canceled", placement: "bond" }
];

/** The rows T-07a-save-during-preview holds on three platforms; they have only the release row here. */
const ESCAPE_ROWS = ROWS.filter(row => row.id !== "rotate-molecule" && row.id !== "resize-molecule");

function deltaFor(row: FamilyRow, baseline: ChemDraftDocument): Delta {
  if (row.placement === "chain") return { changed: [molecules(baseline)[0].id] };
  if (row.placement === "bond") return { added: 1 };
  return {};
}

/** The written placement, atom by atom and bond by bond; returns the placed molecule's id. */
function expectWrittenPlacement(row: FamilyRow, written: ChemDraftDocument, baseline: ChemDraftDocument): string | undefined {
  if (row.placement === "chain") {
    const before = molecules(baseline)[0];
    const after = moleculeIn(written, before.id);
    const atom = (id: string) => after.atoms.find(item => item.id === id);
    const bond = (id: string) => after.bonds.find(item => item.id === id);
    for (const record of before.atoms) expect(atom(record.id), record.id).toEqual(record);
    for (const record of before.bonds) expect(bond(record.id), record.id).toEqual(record);
    expect(after.atoms.map(item => item.id).sort()).toEqual(
      Array.from({ length: 12 }, (_, index) => `atom_${String(index + 1).padStart(3, "0")}`));
    expect(after.bonds.map(item => item.id).sort()).toEqual(
      Array.from({ length: 12 }, (_, index) => `bond_${String(index + 1).padStart(3, "0")}`));
    for (let index = 7; index <= 12; index += 1) {
      const id = String(index).padStart(3, "0");
      const previous = index === 7 ? "002" : String(index - 1).padStart(3, "0");
      const added = atom(`atom_${id}`);
      expect(added, `atom_${id}`).toMatchObject({ element: "C", formalCharge: 0 });
      expect(added?.isotope, `atom_${id} isotope`).toBeUndefined();
      expect(added?.markRadicals ?? 0, `atom_${id} radicals`).toBe(0);
      expect(bond(`bond_${id}`), `bond_${id}`).toMatchObject({ fromAtomId: `atom_${previous}`, toAtomId: `atom_${id}`, order: "single" });
    }
    return before.id;
  }
  if (row.placement === "bond") {
    const baselineIds = molecules(baseline).map(molecule => molecule.id);
    const added = molecules(written).filter(molecule => !baselineIds.includes(molecule.id));
    expect(added).toHaveLength(1);
    const [molecule] = added;
    expect(molecule.atoms.map(item => item.id).sort()).toEqual(["atom_001", "atom_002"]);
    for (const atom of molecule.atoms) {
      expect(atom, atom.id).toMatchObject({ element: "C", formalCharge: 0 });
      expect(atom.isotope, `${atom.id} isotope`).toBeUndefined();
      expect(atom.markRadicals ?? 0, `${atom.id} radicals`).toBe(0);
    }
    expect(molecule.bonds).toHaveLength(1);
    expect(molecule.bonds[0]).toMatchObject({ id: "bond_001", fromAtomId: "atom_001", toAtomId: "atom_002", order: "single" });
    return molecule.id;
  }
  return undefined;
}

function titleOf(row: FamilyRow, ending: Ending): string {
  if (ending === "release") {
    if (row.ledger) return `${row.id}: Save writes the live preview (${row.ledger}, defect, pinned)`;
    return row.written === "start" ? `${row.id}: Save writes the start document` : `${row.id}: Save writes the live preview, defect, pinned`;
  }
  const way = ending === "escape" ? "Escape" : "pointercancel";
  if (row.id === "mechanism-handle" && ending === "pointercancel") {
    return "mechanism-handle: Save then pointercancel commits the handle edit (arrow-handle-cancel-commits-curve, defect, pinned)";
  }
  return row.written === "start" ? `${row.id}: Save then ${way} leaves the file and the tab at the start document`
    : `${row.id}: Save then ${way} leaves the file holding the preview and the tab saved, defect, pinned`;
}

/** The row skeleton: seed, begin, prove held, Save by command during the hold, then one way out. */
async function familyRow(row: FamilyRow, ending: Ending) {
  resetNative();
  const driver = sessionDriver(row.id);
  const fixture = driver.document();
  const baseline = structuredClone(fixture);
  const delta = deltaFor(row, baseline);
  const heldStatus = row.heldStatus ?? SAVED;
  // The held Save reports the warnings of the document it writes.
  const savedStatus = row.written === "start" ? row.seedStatus ?? SAVED : heldStatus;
  await withSessionHost({ document: fixture, platform: PLATFORM, tool: driver.tool }, async host => {
    await seedSave(host, row.seedStatus ?? SAVED);
    await driver.prepare?.(host);
    const doc0 = host.document();
    const gesture = await driver.begin(host);

    // Held: the driver's owner, tab initial, an observable preview, a clean tab, no undo or redo, no write.
    expect(expectHeld(host, gesture.pointerId, driver.captureOwnerKind)).toBe(gesture.ownerAtStart);
    expect(gesture.tabId).toBe("initial");
    expect(host.activeTabId()).toBe("initial");
    if (driver.previewsInDocument) expect(host.document().pages).not.toEqual(doc0.pages);
    else expect(host.document().pages).toEqual(doc0.pages);
    if (driver.previewSelector) expect(host.container.querySelector(driver.previewSelector), driver.previewSelector).not.toBeNull();
    expect(driver.previewsInDocument || driver.previewSelector !== undefined).toBe(true);
    expect(readState(host)).toMatchObject({ tabId: "initial", dirty: false, canUndo: false, canRedo: false });
    await expectNoWrite(host, 0);

    // Save during the hold.
    const live = host.document();
    await host.command("document.save");
    const written = await awaitWrite(host, 1, savedStatus);
    // The dirty rule: the file holds the flush base, so the tab is clean while the preview is held.
    expect(host.dirty()).toBe(false);
    expect(expectHeld(host, gesture.pointerId, driver.captureOwnerKind)).toBe(gesture.ownerAtStart);
    if (driver.previewsInDocument) expect(host.document().pages).not.toEqual(doc0.pages);
    if (driver.previewSelector) expect(host.container.querySelector(driver.previewSelector), driver.previewSelector).not.toBeNull();
    // The seed and held statuses count the warnings Save reports for the start and the live document.
    expect(createDocumentFileSave(doc0, SAVE_PATH).warnings.map(warning => warning.code))
      .toEqual(row.seedStatus === SAVED_WARNED ? [row.warning] : []);
    expect(createDocumentFileSave(live, SAVE_PATH).warnings.map(warning => warning.code))
      .toEqual(heldStatus === SAVED_WARNED ? [row.warning] : []);
    const savedStart = asSaved(doc0);
    const savedLive = asSaved(live);
    // Told apart where the preview is in the document; a preview outside it leaves the two the same.
    if (driver.previewsInDocument) expect(savedStart.pages).not.toEqual(savedLive.pages);
    else expect(savedStart.pages).toEqual(savedLive.pages);
    expect(written.pages).toEqual(row.written === "start" ? savedStart.pages : savedLive.pages);
    // A START row's file holds no unreleased placement: the drawing from before the press.
    const writtenDelta: Delta = row.written === "start" ? {} : delta;
    expectSameChemistry(written, baseline, writtenDelta);
    const placedId = row.written === "live" ? expectWrittenPlacement(row, written, baseline) : undefined;

    if (ending === "release") {
      await gesture.release();
      expectReleased(host, gesture.pointerId, "any");
      expect(readState(host).dirty).toBe(true);
      if (row.id === "object-drag-molecule") {
        expect(host.status()).toBe(`${SAVED}; Moved selected object`);
        const before = moleculeIn(doc0, molecules(doc0)[0].id);
        const after = moleculeIn(host.document(), before.id);
        expect(after.atoms.map(atom => atom.id)).toEqual(before.atoms.map(atom => atom.id));
        before.atoms.forEach((atom, index) => {
          expect(after.atoms[index].x, `${atom.id} x`).toBeCloseTo(atom.x + 80, 6);
          expect(after.atoms[index].y, `${atom.id} y`).toBeCloseTo(atom.y + 50, 6);
        });
      } else {
        driver.checkRelease(host, doc0, gesture);
      }
      await expectNoWrite(host, 1);
      expectQuiet(host, { absent: driver.previewSelector ? [driver.previewSelector] : [], readouts: "ignore" });
      expectSameChemistry(host.document(), baseline, delta);
      if (placedId) {
        expect(await canonicalSmiles(moleculeIn(written, placedId)))
          .toBe(await canonicalSmiles(moleculeIn(host.document(), placedId)));
      }
      // The release commits the placement the Save left out.
      if (row.written === "start") expectWrittenPlacement(row, host.document(), baseline);
      expect(typeof driver.undoStatus).toBe("string");
      expect(typeof driver.redoStatus).toBe("string");
      await expectHistory(host, { past: driver.undoEntriesOnRelease ?? 1, future: 0,
        undo: [driver.undoStatus as string], redo: [driver.redoStatus as string] });
      return;
    }

    const commits = row.id === "mechanism-handle" && ending === "pointercancel";
    if (ending === "escape") {
      expect((await keyWitnessed(host, "Escape")).defaultPrevented).toBe(true);
      expect(host.status()).toBe(row.escapeStatus);
      expectReleased(host, gesture.pointerId, "release");
      expect(host.document().pages).toEqual(doc0.pages);
      expect(host.dirty()).toBe(false);
      await expectNoWrite(host, 1);
      expectQuiet(host, { absent: driver.previewSelector ? [driver.previewSelector] : [] });
    } else if (commits) {
      await gesture.cancel();
      expect(host.status()).toBe("Adjusted electron push arrow");
      expectReleased(host, gesture.pointerId, "pointercancel");
      // The file holds the start document; the committed handle edit is unsaved.
      expect(written.pages).not.toEqual(asSaved(host.document()).pages);
      expect(host.dirty()).toBe(true);
      await expectNoWrite(host, 1);
      expectQuiet(host, { absent: driver.previewSelector ? [driver.previewSelector] : [], readouts: "ignore" });
    } else {
      await gesture.cancel();
      expectReleased(host, gesture.pointerId, driver.cancelCapture === "implicit" ? "pointercancel" : "release");
      expect(host.status()).toBe(row.cancelStatus ?? savedStatus);
      expect(host.document().pages).toEqual(doc0.pages);
      expect(host.dirty()).toBe(false);
      await expectNoWrite(host, 1);
      expectQuiet(host, { absent: driver.previewSelector ? [driver.previewSelector] : [], readouts: "ignore" });
    }

    // Disarmed, not armed: a late pointerup reaches the page and changes nothing. An armed drag would commit
    // and mark the tab unsaved.
    const pages = host.document().pages;
    const status = host.status();
    const dirty = host.dirty();
    const { target } = await sendToOwnerWitnessed(host, "pointerup", gesture.end, gesture.pointerId);
    expect(target).toBe(host.page());
    await host.flushFrames();
    expect(host.document().pages).toEqual(pages);
    expect(host.status()).toBe(status);
    expect(host.dirty()).toBe(dirty);
    await expectNoWrite(host, 1);

    expectSameChemistry(host.document(), baseline);
    expectSameChemistry(written, baseline, writtenDelta);
    if (row.written === "live") expectWrittenPlacement(row, written, baseline);
    await expectHistory(host, commits
      ? { past: 1, future: 0, undo: ["Undid last document change"], redo: ["Redid document change"] }
      : { past: 0, future: 0 });
  });
}

describe("Save during a held preview, then release (macos)", () => {
  for (const row of ROWS) it(titleOf(row, "release"), () => familyRow(row, "release"));
});

describe("Save during a held preview, then Escape (macos)", () => {
  for (const row of ESCAPE_ROWS) it(titleOf(row, "escape"), () => familyRow(row, "escape"));
});

describe("Save during a held preview, then pointercancel (macos)", () => {
  for (const row of ESCAPE_ROWS) it(titleOf(row, "pointercancel"), () => familyRow(row, "pointercancel"));
});
